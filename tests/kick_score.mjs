// The Lowest Recoil kick score (`tools/kick_score.mjs`): felt-level form equals the registry's unit kicks
// squared against L with sideways doubled, the gun-kick form is 5 at stock and ignores random/spring kick, axis-only parts move one axis,
// a part's firing-animation row picks its coefficients, and the score is monotone.
//
//   node tests/kick_score.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {FIRING_ANIM_TARGET, KICK_FELT_LEVEL, KICK_SIDEWAYS_WEIGHT, kickCoefficients, kickScore, kickScoreLower, steadyClimb} from '../tools/kick_score.mjs';
import {kickScoreTargets} from '../tools/stat_targets.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const modules = {curves, kernel, calculate};
const mode = 'sol';
const load = id => JSON.parse(readFileSync(join(data, 'weapons', `${id}.json`), 'utf8'));
const stateOf = (pack, config = [], tunes = {}) => {
  const build = curves.o(pack, config, mode);
  return {build, tunes, state: kernel.u(pack, build, {tacticalEffective: true, mode, tunes})};
};
const near = (actual, expected, tolerance, message) =>
  assert(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const value = state => (target, fallback) => state.value(target, fallback);

assert.equal(KICK_FELT_LEVEL, 0.2);
assert.equal(KICK_SIDEWAYS_WEIGHT, 2);
assert.deepEqual([...kickScoreTargets], ['GGunkickRandom', 'GGunkickSpring', 'GGunKickH', 'GGunkickH', 'GGunKickV', 'GGunkickV',
  FIRING_ANIM_TARGET]);
const inputs = kickScoreTargets.filter(target => target !== FIRING_ANIM_TARGET);

// Felt form: the registry's unit kicks per axis, squared against L.
const akm = load('18010000006');
const unitIdentity = (config, tunes, expected) => {
  const stock = stateOf(akm);
  const {build, state} = stateOf(akm, config, tunes);
  const coefficients = kickCoefficients(akm, stock.state);
  assert.equal(coefficients.form, 'felt');
  const stats = detailedStatValues(akm, mode, build, tunes, modules, state,
    ['randomKickHorizontal', 'springKickHorizontal', 'randomKickVertical', 'springKickVertical']);
  const h = stats.randomKickHorizontal + stats.springKickHorizontal;
  const v = stats.randomKickVertical + stats.springKickVertical;
  const score = kickScore(coefficients, value(state));
  near(score, (2 * h / 0.2) ** 2 + (v / 0.2) ** 2, 1e-9, 'felt form equals unit kicks squared, sideways doubled');
  near(score, expected, 0.01, 'felt form value');
  // A chart pattern counts the steady upward kick of 19 shots as climb instead.
  const chart = kickCoefficients(akm, stock.state, true);
  near(kickScore(chart, value(state)), (2 * h / 0.2) ** 2 + (stats.randomKickVertical / 0.2) ** 2, 1e-9, 'chart kick leaves out the steady upward kick');
  near(steadyClimb(chart, value(state)), 19 * stats.springKickVertical, 1e-9, 'which counts as climb');
  assert.equal(steadyClimb(coefficients, value(state)), 0);
  return score;
};
unitIdentity([], {}, 100.0025);
const minKick = [{slotPath: '2', itemId: '13020000491'}, {slotPath: '2/6', itemId: '13130000202'}, {slotPath: '3', itemId: '13040000182'},
  {slotPath: '4/8', itemId: '13140000040'}, {slotPath: '1', itemId: '13030000170'}, {slotPath: '4/17', itemId: '13320000001'},
  {slotPath: '4/19', itemId: '13160000005'}, {slotPath: '4/34', itemId: '13320000001'}, {slotPath: '4/35', itemId: '13320000001'},
  {slotPath: '11', itemId: '13110000105'}, {slotPath: '5', itemId: '13120000313'}, {slotPath: '54', itemId: '13430000001'},
  {slotPath: '5/44', itemId: '13340000003'}];
const minTunes = {1: {'authoring:part:13030000170:tune:thickness:0': -20},
  2: {'authoring:part:13020000491:tune:length:0': -10, 'authoring:part:13020000491:tune:weight:1': 50},
  3: {'authoring:part:13040000182:tune:stockPadPosition:1': 98}, '4/8': {'authoring:part:13140000040:tune:position:1': 0}};
unitIdentity(minKick, minTunes, 21.256);

// Gun-kick form: weapons without a firing animation of their own score 5 at stock, and random/spring kick count for
// nothing (the client gives them none).
for (const id of ['18060000011', '18070000004']) {
  const pack = load(id);
  assert.equal(pack.firingKickProfile ?? null, null, `${id} has no firing-kick profile`);
  const {state} = stateOf(pack);
  const coefficients = kickCoefficients(pack, state);
  assert.equal(coefficients.form, 'gunkick');
  near(kickScore(coefficients, value(state)), 5, 1e-12, `${id} gun-kick stock`);
  const scaled = (target, fallback) => ['GGunkickRandom', 'GGunkickSpring'].includes(target) ? 3 * state.value(target, fallback)
    : state.value(target, fallback);
  assert.equal(kickScore(coefficients, scaled), kickScore(coefficients, value(state)), `${id} ignores random/spring kick`);
}

// A part's firing-animation row picks the coefficients: AKM Practical Long Barrel Combo (row 60). The .357 has no
// kick of its own, so its Sniper Rear Grip's row (47) is unmeasured and leaves the score alone.
{
  const stock = stateOf(akm);
  const coefficients = kickCoefficients(akm, stock.state);
  assert.equal(coefficients.row.own, 2);
  const combo = stateOf(akm, [{slotPath: '2', itemId: '13020000357'}]);
  assert.equal(combo.state.value(FIRING_ANIM_TARGET, 2), 60, 'the combo selects row 60');
  const swapped = kickScore(coefficients, value(combo.state));
  const ownRow = kickScore(coefficients, (target, fallback) => target === FIRING_ANIM_TARGET ? 2 : combo.state.value(target, fallback));
  assert.notEqual(swapped, ownRow, 'row 60 scores differently from the own row');
  assert(kickScoreLower(coefficients, (target, fallback) => target === FIRING_ANIM_TARGET ? [2, 60]
    : [combo.state.value(target, fallback), combo.state.value(target, fallback)]) <= Math.min(swapped, ownRow), 'box over both rows');
  assert.equal(kickScoreLower(coefficients, (target, fallback) => target === FIRING_ANIM_TARGET ? [3, 59]
    : [0, 1]), 0, 'a box with no row cuts nothing');

  const revolver = load('18070000003');
  const own = stateOf(revolver);
  const c = kickCoefficients(revolver, own.state);
  assert.equal(c.form, 'gunkick');
  near(kickScore(c, value(own.state)), 5, 1e-12, '.357 stock');
  const grip = stateOf(revolver, [{slotPath: '1', itemId: '13030000060'}]);
  assert.equal(grip.state.value(FIRING_ANIM_TARGET, 0), 47, 'the grip mounts');
  assert.equal(kickScore(c, value(grip.state)), kickScore(c, (target, fallback) => target === FIRING_ANIM_TARGET ? 0
    : grip.state.value(target, fallback)), "the grip's row does not count");
}

// An axis-only part (GGunkickH Mult_C 0.88) moves H and leaves V.
{
  const stock = stateOf(akm);
  const coefficients = kickCoefficients(akm, stock.state);
  const axisPart = stateOf(akm, [{slotPath: '2/6', itemId: '13130000167'}]);
  assert(axisPart.build.some?.(row => row.itemId === '13130000167') ?? JSON.stringify(axisPart.build).includes('13130000167'),
    'axis-only muzzle mounts on the stock AKM');
  const axes = state => {
    const ref = coefficients.reference;
    const gH = (state.value('GGunKickH', ref) * state.value('GGunkickH', 1)) / ref;
    const gV = (state.value('GGunKickV', ref) * state.value('GGunkickV', 1)) / ref;
    return [gH, gV];
  };
  const [h0, v0] = axes(stock.state), [h1, v1] = axes(axisPart.state);
  assert(h1 < h0, 'horizontal axis scale drops');
  assert.equal(v1, v0, 'vertical axis scale unchanged');
  assert(kickScore(coefficients, value(axisPart.state)) < kickScore(coefficients, value(stock.state)), 'score drops');
}

// Monotone in each of the six inputs.
{
  const {state} = stateOf(akm);
  const coefficients = kickCoefficients(akm, state);
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let trial = 0; trial < 200; trial++) {
    const values = Object.fromEntries(inputs.map(target => [target, 0.2 + 1.8 * random()]));
    const at = overrides => (target, fallback) => (overrides[target] ?? values[target] ?? fallback);
    const base = kickScore(coefficients, at({}));
    for (const target of inputs) {
      assert(kickScore(coefficients, at({[target]: values[target] * 1.1})) >= base, `monotone in ${target}`);
    }
  }
}
// Box lower bound (Node Exact ordinary bounds): equal to the score on points, at most the score of every member of a
// box, and 0 (no cut) when a lower end is negative or not finite.
{
  const {state} = stateOf(akm);
  for (const coefficients of [kickCoefficients(akm, state), kickCoefficients(load('18060000011'), stateOf(load('18060000011')).state)]) {
    let seed = 11;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let trial = 0; trial < 2000; trial++) {
      const box = Object.fromEntries(inputs.map(target => {
        const a = 0.05 + 2 * random(), b = 0.05 + 2 * random();
        return [target, trial % 4 === 0 ? [a, a] : [Math.min(a, b), Math.max(a, b)]];
      }));
      const lower = kickScoreLower(coefficients, (target, fallback) => box[target] ?? [fallback, fallback]);
      const point = Object.fromEntries(inputs.map(target => [target, box[target][0] + random() * (box[target][1] - box[target][0])]));
      const score = kickScore(coefficients, (target, fallback) => point[target] ?? fallback);
      assert(lower <= score, `lower ${lower} above member ${score}`);
      if (trial % 4 === 0) assert.equal(lower, score, 'exact on points');
    }
    const negative = kickScoreLower(coefficients, target => target === 'GGunkickH' ? [-0.1, 1] : [1, 1]);
    assert.equal(negative, 0, 'negative lower end gives no cut');
    assert.equal(kickScoreLower(coefficients, () => [NaN, 1]), 0, 'NaN gives no cut');
  }
}
console.log('kick_score: ok');
