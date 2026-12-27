// Lowest Recoil's perceived recoil score (docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md):
// pattern, camera shake and kick, each squared against a fixed reference scale (the stock AKM, Operations),
// weighted 60/25/15 by default; stock scores 100.
//
//   node tests/perceived_recoil.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {presets} from '../tools/optimizer_presets.mjs';
import {RECOVERY_DELAY_MS, recoveryFactor, suddenDrop} from '../tools/timed_recoil.mjs';
import {PERCEIVED_REFERENCE, KICK_FADE_RATE, KICK_TO_UNITS2, kickFade, kickTerm, perceivedSum} from '../tools/perceived_recoil.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const mode = 'sol';
const load = id => JSON.parse(readFileSync(join(data, 'weapons', `${id}.json`), 'utf8'));
const near = (actual, expected, tolerance, message) =>
  assert(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const contextOf = (pack, request) => ({pack, kernel, curves, calculate, mode, request, resolve: config => curves.o(pack, config, mode)});

// The reference scale: frozen literals, never recomputed.
assert.deepEqual({...PERCEIVED_REFERENCE}, {pattern: 45.70036596159056, shake2: 0.7274450000000001, kick2: 4.0001});
assert(Object.isFrozen(PERCEIVED_REFERENCE));
assert.equal(KICK_TO_UNITS2, 0.04);
assert.deepEqual({...defaultRecoilWeights}, {pattern: 0.6, camera: 0.25, kick: 0.15});

// Kick term: squared at every size, like pattern and shake.
for (const units of [0.4, 0.8, 1.6]) near(kickTerm(units * units / KICK_TO_UNITS2), units * units / 4.0001, 1e-12, `kick term at ${units}`);

// Stock AKM: the reference itself, so its three terms are the default weights.
const akm = load('18010000006');
{
  const recoil = presets.recoil.create(contextOf(akm, {}));
  const stock = recoil.raw(curves.o(akm, [], mode), {});
  assert.equal(stock.pattern, PERCEIVED_REFERENCE.pattern);
  assert.equal(stock.shake2, PERCEIVED_REFERENCE.shake2);
  near(stock.kick * KICK_TO_UNITS2, PERCEIVED_REFERENCE.kick2, 1e-12, 'AKM stock kick in units²');
  const scale = recoil.solverPlan.perceived;
  assert.equal(scale.patternScale, PERCEIVED_REFERENCE.pattern);
  assert.equal(scale.shakeScale, PERCEIVED_REFERENCE.shake2);
  near(perceivedSum(stock, {pattern: 60, camera: 0, kick: 0}, scale), 60, 1e-12, 'AKM pattern share');
  near(perceivedSum(stock, {pattern: 0, camera: 25, kick: 0}, scale), 25, 1e-12, 'AKM shake share');
  near(perceivedSum(stock, {pattern: 0, camera: 0, kick: 15}, scale), 15, 1e-12, 'AKM kick share');
  near(recoil.score(stock), 100, 1e-9, 'AKM stock loss');
  // shake2 is the registry's two ADS shake amplitudes, squared and summed.
  const registry = detailedStatValues(akm, mode, curves.o(akm, [], mode), {}, {curves, kernel, calculate});
  assert.equal(stock.shake2, registry.adsCameraShakeVertical * registry.adsCameraShakeVertical +
    registry.adsCameraShakeHorizontal * registry.adsCameraShakeHorizontal);
  // The AKM Performance Barrel Combo swaps in a recoil row with half the shake.
  const barrel = recoil.raw(curves.o(akm, [{slotPath: '2', itemId: '13020000355'}], mode), {});
  assert(barrel.shake2 < stock.shake2 / 3, `barrel shake2 ${barrel.shake2}`);
  // It is also the one pattern whose climb falls suddenly, which counts as sideways recoil does. A gentle fall below zero is free.
  const falls = (...climb) => suddenDrop({continuousFire: {verticalValues: climb, horizontalValues: [0]}}, climb.length);
  assert.equal(falls(8, 6, 4, 2, 0, -1), 0);
  near(falls(4, 4, 4, -4, 4, 4), (8 - 1.25 * 16 / 6) / 10, 1e-12, 'sudden fall');
  assert.equal(stock.sudden_drop, 0);
  assert(barrel.sudden_drop > 0);
  near(barrel.pattern, barrel.vertical_excursion * barrel.random_multiplier[1] + 8 * barrel.horizontal_distance * barrel.random_multiplier[0]
    + 8 * barrel.sudden_drop * barrel.random_multiplier[1], 1e-12, 'barrel pattern');
  // Loss is 100 · S(build) / S(stock).
  near(recoil.score(barrel), 100 * perceivedSum(barrel, defaultRecoilWeights, scale) / perceivedSum(stock, defaultRecoilWeights, scale),
    1e-12, 'barrel loss');
}

// Every weapon scores 100 at stock with a finite loss; trigger-pattern weapons scale the pattern by their own stock;
// weapons without ADS shake amplitude (SR9, Desert Eagle) score shake by its multipliers against their own stock.
for (const [id, name, expect] of [
  ['18010000001', 'M4A1', {pattern: 'reference', shake: 'reference'}],
  ['18040000004', 'QJB201', {pattern: 'reference', shake: 'reference'}],
  ['18050000007', 'SR-25', {pattern: 'own', shake: 'reference'}],
  ['18060000009', 'M700', {shake: 'reference'}],
  ['18070000004', 'Desert Eagle', {shake: 'own'}],
  ['18050000008', 'SR9', {shake: 'own'}],
]) {
  const pack = load(id);
  const recoil = presets.recoil.create(contextOf(pack, {}));
  const stock = recoil.raw(curves.o(pack, [], mode), {});
  const scale = recoil.solverPlan.perceived;
  near(recoil.score(stock), 100, 1e-9, `${name} stock loss`);
  for (const key of ['pattern', 'shake2', 'kick']) assert(Number.isFinite(stock[key]), `${name} ${key}`);
  if (expect.pattern === 'reference') assert.equal(scale.patternScale, PERCEIVED_REFERENCE.pattern, `${name} pattern scale`);
  if (expect.pattern === 'own') assert.equal(scale.patternScale, stock.pattern, `${name} pattern scale`);
  if (expect.shake === 'reference') {
    assert.equal(scale.shakeForm, 'amplitude', `${name} shake form`);
    assert.equal(scale.shakeScale, PERCEIVED_REFERENCE.shake2, `${name} shake scale`);
  } else {
    assert.equal(scale.shakeForm, 'multiplier', `${name} shake form`);
    assert.equal(scale.shakeScale, stock.shake2, `${name} shake scale`);
    assert(stock.shake2 > 0, `${name} multiplier shake`);
  }
}

// Fire rate: firing faster than the recoil push raises the pattern term; slower fire recovers within the pattern. CI-19's Rapid Gas Block leaves the
// pattern as it is, so only its extra fire rate makes it score worse.
{
  const pack = load('18010000038'), recoil = presets.recoil.create(contextOf(pack, {}));
  const barrel = {slotPath: '2', itemId: '13020000514'};
  const at = gas => recoil.raw(curves.o(pack, [barrel, ...(gas ? [{slotPath: '2/47', itemId: gas}] : [])], mode), {});
  const none = at(null), rapid = at('13390000002'), stable = at('13390000003');
  assert.equal(none.string_ms, recoil.baseline.string_ms);
  assert.equal(rapid.pattern, none.pattern);
  assert(rapid.string_ms < none.string_ms && none.string_ms < stable.string_ms);
  assert(recoil.score(rapid) > recoil.score(none) && recoil.score(none) > recoil.score(stable));
  const only = {pattern: 1, camera: 0, kick: 0}, scale = recoil.solverPlan.perceived;
  near(perceivedSum(rapid, only, scale) / perceivedSum(none, only, scale), (none.string_ms / rapid.string_ms) ** 2, 1e-12, 'fire-rate factor');
}

// Kick fade: 1 at stock, without a schedule or fade times; the exponential elsewhere; falling in the 20-shot time.
{
  const pack = load('18010000038'), recoil = presets.recoil.create(contextOf(pack, {})), scale = recoil.solverPlan.perceived;
  // CI-19: sideways random 1.05 at 0.45 s, spring 0.1 at 0.3 s; vertical random 0.35 and spring 0.45 at 0.6 s.
  near(scale.fadeMs, 19000 * (1.05 * 0.45 + 0.1 * 0.3 + 0.8 * 0.6) / 1.95, 1e-6, 'CI-19 fade time');
  assert.equal(kickFade(recoil.baseline.string_ms, scale), 1);
  for (const [ms, s] of [[0, scale], [2000, {...scale, fadeMs: 0}]]) assert.equal(kickFade(ms, s), 1);
  let last = Infinity;
  for (let ms = 1200; ms < 3500; ms += 50) {
    const at = kickFade(ms, scale), x = KICK_FADE_RATE * (ms - scale.stockStringMs) / scale.fadeMs;
    near(at, Math.exp(-x), 2e-3, `kick fade at ${ms} ms`);
    assert(at < last && at > 0); last = at;
  }
  assert.equal(kickFade(Infinity, scale), 0);
  const only = {pattern: 0, camera: 0, kick: 1}, c = {pattern: 0, shake2: 0, kick: 10};
  assert(perceivedSum({...c, string_ms: 1500}, only, scale) > perceivedSum({...c, string_ms: 2000}, only, scale));
}

// Recovery between shots: the damped spring's closed form, nothing before the push and the delay are over, never negative.
{
  const closed = (ms, [f, z]) => { const w = 2 * Math.PI * f, d = w * Math.sqrt(1 - z * z), t = ms / 1000;
    return Math.exp(-z * w * t) * (Math.cos(d * t) + z / Math.sqrt(1 - z * z) * Math.sin(d * t)); };
  for (const spring of [[2.3, .8], [6, .8], [1.7, .6]]) {
    for (const ms of [1, 10, 46, 90]) near(recoveryFactor(75 + RECOVERY_DELAY_MS + ms, 75, spring), closed(ms, spring), 1e-6, `recovery ${spring} ${ms} ms`);
    for (let gap = 0; gap < 3000; gap += 7) { const r = recoveryFactor(gap, 75, spring); assert(r >= 0 && r <= 1 && (gap > 77 || r === 1)); }
  }
}

// PTR-32 fires slower than its recoil push at stock, so aim already recovers there; M4A1's push fills its interval.
{
  const at = id => { const r = presets.recoil.create(contextOf(load(id), {})); return r.solverPlan.perceived.stringMs / r.baseline.string_ms; };
  near(at('18010000024'), 0.075 / 0.0949, 1e-3, 'PTR-32 recovery at stock');
  near(at('18010000001'), 1, 1e-3, 'M4A1 recovery at stock');
}

// A zero pattern scale makes the pattern term 0 (not NaN).
assert.equal(perceivedSum({pattern: 0, shake2: 1, kick: 0}, {pattern: 1, camera: 0, kick: 0}, {patternScale: 0, shakeScale: 1}), 0);
// Zero-weight terms read nothing.
assert.equal(perceivedSum({pattern: NaN, shake2: 2, kick: NaN}, {pattern: 0, camera: 1, kick: 0}, {patternScale: 1, shakeScale: 1}), 2);
console.log('perceived_recoil: ok');
