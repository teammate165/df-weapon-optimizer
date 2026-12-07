// The Lowest Recoil kick score (`tools/kick_score.mjs`): felt-level form equals the registry's unit kicks
// squared against L, the relative form is 2 at stock, axis-only parts move one axis, and the score is monotone.
//
//   node tests/kick_score.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {KICK_FELT_LEVEL, kickCoefficients, kickScore, kickScoreLower} from '../tools/kick_score.mjs';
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
assert.deepEqual([...kickScoreTargets], ['GGunkickRandom', 'GGunkickSpring', 'GGunKickH', 'GGunkickH', 'GGunKickV', 'GGunkickV']);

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
  near(score, (h / 0.2) ** 2 + (v / 0.2) ** 2, 1e-9, 'felt form equals unit kicks squared');
  near(score, expected, 0.01, 'felt form value');
  return score;
};
unitIdentity([], {}, 41.9225);
const minKick = [{slotPath: '2', itemId: '13020000491'}, {slotPath: '2/6', itemId: '13130000202'}, {slotPath: '3', itemId: '13040000182'},
  {slotPath: '4/8', itemId: '13140000040'}, {slotPath: '1', itemId: '13030000170'}, {slotPath: '4/17', itemId: '13320000001'},
  {slotPath: '4/19', itemId: '13160000005'}, {slotPath: '4/34', itemId: '13320000001'}, {slotPath: '4/35', itemId: '13320000001'},
  {slotPath: '11', itemId: '13110000105'}, {slotPath: '5', itemId: '13120000313'}, {slotPath: '54', itemId: '13430000001'},
  {slotPath: '5/44', itemId: '13340000003'}];
const minTunes = {1: {'authoring:part:13030000170:tune:thickness:0': -20},
  2: {'authoring:part:13020000491:tune:length:0': -10, 'authoring:part:13020000491:tune:weight:1': 50},
  3: {'authoring:part:13040000182:tune:stockPadPosition:1': 98}, '4/8': {'authoring:part:13140000040:tune:position:1': 0}};
unitIdentity(minKick, minTunes, 8.917);

// Relative form: weapons without a firing-kick profile score 2 at stock.
for (const id of ['18060000011', '18070000004']) {
  const pack = load(id);
  assert.equal(pack.firingKickProfile ?? null, null, `${id} has no firing-kick profile`);
  const {state} = stateOf(pack);
  const coefficients = kickCoefficients(pack, state);
  assert.equal(coefficients.form, 'relative');
  near(kickScore(coefficients, value(state)), 2, 1e-12, `${id} relative stock`);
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
    const values = Object.fromEntries(kickScoreTargets.map(target => [target, 0.2 + 1.8 * random()]));
    const at = overrides => (target, fallback) => (overrides[target] ?? values[target] ?? fallback);
    const base = kickScore(coefficients, at({}));
    for (const target of kickScoreTargets) {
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
      const box = Object.fromEntries(kickScoreTargets.map(target => {
        const a = 0.05 + 2 * random(), b = 0.05 + 2 * random();
        return [target, trial % 4 === 0 ? [a, a] : [Math.min(a, b), Math.max(a, b)]];
      }));
      const lower = kickScoreLower(coefficients, (target, fallback) => box[target] ?? [fallback, fallback]);
      const point = Object.fromEntries(kickScoreTargets.map(target => [target, box[target][0] + random() * (box[target][1] - box[target][0])]));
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
