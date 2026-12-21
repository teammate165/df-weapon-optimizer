// Lowest Recoil's perceived recoil score (docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md):
// pattern, camera shake and kick, each squared against a fixed reference scale (the stock AKM, Operations),
// weighted 60/25/15 by default; stock scores 100.
//
//   node tests/perceived_recoil.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {presets} from '../tools/optimizer_presets.mjs';
import {PERCEIVED_REFERENCE, KICK_TO_UNITS2, perceivedSum} from '../tools/perceived_recoil.mjs';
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
assert.deepEqual({...PERCEIVED_REFERENCE}, {pattern: 28.30644688687803, shake2: 0.7274450000000001, kick2: 1.6769});
assert(Object.isFrozen(PERCEIVED_REFERENCE));
assert.equal(KICK_TO_UNITS2, 0.04);
assert.deepEqual({...defaultRecoilWeights}, {pattern: 0.6, camera: 0.25, kick: 0.15});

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
  assert.equal(recoil.score(stock), 100);
  // shake2 is the registry's two ADS shake amplitudes, squared and summed.
  const registry = detailedStatValues(akm, mode, curves.o(akm, [], mode), {}, {curves, kernel, calculate});
  assert.equal(stock.shake2, registry.adsCameraShakeVertical * registry.adsCameraShakeVertical +
    registry.adsCameraShakeHorizontal * registry.adsCameraShakeHorizontal);
  // The AKM Performance Barrel Combo swaps in a recoil row with half the shake.
  const barrel = recoil.raw(curves.o(akm, [{slotPath: '2', itemId: '13020000355'}], mode), {});
  assert(barrel.shake2 < stock.shake2 / 3, `barrel shake2 ${barrel.shake2}`);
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

// A zero pattern scale makes the pattern term 0 (not NaN).
assert.equal(perceivedSum({pattern: 0, shake2: 1, kick: 0}, {pattern: 1, camera: 0, kick: 0}, {patternScale: 0, shakeScale: 1}), 0);
// Zero-weight terms read nothing.
assert.equal(perceivedSum({pattern: NaN, shake2: 2, kick: NaN}, {pattern: 0, camera: 1, kick: 0}, {patternScale: 1, shakeScale: 1}), 2);
console.log('perceived_recoil: ok');
