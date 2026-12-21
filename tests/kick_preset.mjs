// Lowest Recoil's kick term (docs/superpowers/specs/2026-12-07-lowest-recoil-kick-design.md), inside the perceived
// recoil score since 2026-12-21 (tests/perceived_recoil.mjs has its defaults): kick-only weights, kick mixed with
// camera shake, pattern-only weights, and Highest Agility pinned to its legacy recoil term (values captured on the
// pre-change code).
//
//   node tests/kick_preset.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {presets} from '../tools/optimizer_presets.mjs';
import {legacyRecoilWeights, recoilWeightNote} from '../builder/optimizer_weights.mjs';
import {PERCEIVED_REFERENCE} from '../tools/perceived_recoil.mjs';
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

assert.deepEqual({...legacyRecoilWeights}, {pattern: 0.4, camera: 0.2, kick: 0.4});

const akm = load('18010000006');
const minKick = {config: [{slotPath: '2', itemId: '13020000491'}, {slotPath: '2/6', itemId: '13130000202'},
  {slotPath: '3', itemId: '13040000182'}, {slotPath: '4/8', itemId: '13140000040'}, {slotPath: '1', itemId: '13030000170'},
  {slotPath: '4/17', itemId: '13320000001'}, {slotPath: '4/19', itemId: '13160000005'}, {slotPath: '4/34', itemId: '13320000001'},
  {slotPath: '4/35', itemId: '13320000001'}, {slotPath: '11', itemId: '13110000105'}, {slotPath: '5', itemId: '13120000313'},
  {slotPath: '54', itemId: '13430000001'}, {slotPath: '5/44', itemId: '13340000003'}],
tunes: {1: {'authoring:part:13030000170:tune:thickness:0': -20},
  2: {'authoring:part:13020000491:tune:length:0': -10, 'authoring:part:13020000491:tune:weight:1': 50},
  3: {'authoring:part:13040000182:tune:stockPadPosition:1': 98}, '4/8': {'authoring:part:13140000040:tune:position:1': 0}}};

// Kick-only weights: stock scores 100 and the loss is 100 × kick / stock kick.
{
  const recoil = presets.recoil.create(contextOf(akm, {weights: {pattern: 0, camera: 0, kick: 1}}));
  const stock = recoil.raw(curves.o(akm, [], mode), {});
  near(stock.kick, 41.9225, 1e-3, 'AKM stock kick');
  assert.equal(stock.kick_model, 'felt-v1+rows');
  near(recoil.score(stock), 100, 1e-9, 'stock loss is 100');
  const min = recoil.raw(curves.o(akm, minKick.config, mode), minKick.tunes);
  near(recoil.score(min), 100 * min.kick / stock.kick, 1e-9, 'min build loss');
  assert(min.kick < stock.kick);
}

// Mixed weights: kick and camera shake each against the reference scale; the sum is divided by its stock value.
{
  const recoil = presets.recoil.create(contextOf(akm, {weights: {pattern: 0, camera: 1, kick: 1}}));
  const stock = recoil.raw(curves.o(akm, [], mode), {});
  const min = recoil.raw(curves.o(akm, minKick.config, mode), minKick.tunes);
  const sum = c => c.shake2 / PERCEIVED_REFERENCE.shake2 + c.kick * 0.04 / PERCEIVED_REFERENCE.kick2;
  near(recoil.score(min), 100 * sum(min) / sum(stock), 1e-9, 'mixed loss');
}

// Pattern-only weights (captured: pattern 28.30644688687803 with random recoil since 2026-12-20, loss 100).
{
  const recoil = presets.recoil.create(contextOf(akm, {weights: {pattern: 1, camera: 0, kick: 0}}));
  const stock = recoil.raw(curves.o(akm, [], mode), {});
  near(stock.pattern, 28.30644688687803, 1e-9, 'stock pattern');
  near(recoil.score(stock), 100, 1e-9, 'pattern-only loss');
}

// Gun-kick form on a weapon without a firing animation.
{
  const awm = load('18060000011');
  const recoil = presets.recoil.create(contextOf(awm, {}));
  const stock = recoil.raw(curves.o(awm, [], mode), {});
  assert.equal(stock.kick_model, 'gunkick-v1');
  near(stock.kick, 2, 1e-12, 'AWM gun-kick stock kick');
}

// Highest Agility: values captured on the pre-change code (commit 925c3a2).
{
  const agility = presets.agility.create(contextOf(akm, {}));
  const stock = agility.raw(curves.o(akm, [], mode), {});
  near(stock.recoil, 100, 1e-12, 'agility stock recoil');
  near(agility.score(stock), 100, 1e-12, 'agility stock score');
  const min = agility.raw(curves.o(akm, minKick.config, mode), minKick.tunes);
  near(min.recoil, 54.55498712255569, 1e-12, 'agility min recoil');
  near(agility.score(min), 70.72619633272645, 1e-12, 'agility min score');
}
// The weight tooltip must not present kick as a plain share: with kick weighted it explains the felt level.
assert.match(recoilWeightNote({pattern: 0, camera: 0.5, kick: 0.5}), /felt level of 0\.2/);
assert.match(recoilWeightNote({pattern: 0, camera: 0.5, kick: 0.5}), /not a share/);
assert.equal(recoilWeightNote({pattern: 1, camera: 0, kick: 0}), '');
console.log('kick_preset: ok');
