// Response curves (tools/builder_stat_response.mjs): main-stat curves carry the unit stats the cards show (20-shot
// span, kick and camera shake in units, silent walk speed) in place of their × ratios (flagged `replaced`); calibration-slider curves and
// damage falloff share the same curve shape. At the current x, each curve equals the evaluated build.
//
//   node tests/stat_response_curves.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {executeModel} from '../tools/builder_model.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const modules = {curves, kernel, calculate};
const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
const shop = {hiddenItemIds: [], partCosts: {}, ...catalog.shop}, prices = catalog.prices ?? {};
const evaluate = (weaponId, request) => executeModel({action: 'evaluate', shop, prices,
  pack: JSON.parse(readFileSync(join(data, 'weapons', weaponId + '.json'), 'utf8')),
  request: {mode: 'sol', config: [], tunes: {}, shot_count: 2, ...request}}, modules);
const at = (curve, key) => curve.series.find(s => s.key === key)?.values[curve.xs.indexOf(curve.current_x)];
const close = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// Control: units replace the kick ratios; the 20-shot span is a series.
const m4 = await evaluate('18010000001', {response_stat: '3'});
const control = m4.response_curve, shown = control.series.filter(s => !s.replaced).map(s => s.key);
assert.deepEqual(shown, ['horizontal', 'vertical', 'randomKickHorizontal', 'randomKickVertical', 'springKickHorizontal', 'springKickVertical']
  .map(id => 'detailed:' + id));
assert.deepEqual(control.series.filter(s => s.replaced).map(s => s.key), ['vertical', 'horizontal', 'random_kick', 'spring_kick']);
close(at(control, 'detailed:vertical'), m4.stats.current.recoil.adsVerticalSpan);
close(at(control, 'detailed:springKickVertical'), m4.stats.current.recoil.springKickVertical);
assert.equal(control.x_label, 'Effective Control points');

// Stability: camera shake in units replaces the ratio; every weapon has client shake data (AN-94 since 2026-12-20).
const stability = (await evaluate('18010000001', {response_stat: '6'})).response_curve;
assert(stability.series.some(s => s.key === 'detailed:hipCameraShakeHorizontal') && stability.series.find(s => s.key === 'camera').replaced);
close(at(stability, 'detailed:adsCameraShakeVertical'), m4.stats.current.stability.adsCameraShakeVertical);
const an94 = (await evaluate('18010000052', {response_stat: '6'})).response_curve;
assert(an94.series.find(s => s.key === 'camera').replaced && an94.series.some(s => s.key === 'detailed:adsCameraShakeVertical'));

// Handling: silent walk speed rises with Handling.
const silent = (await evaluate('18010000001', {response_stat: '5'})).response_curve.series.find(s => s.key === 'silent_walk');
assert(silent && silent.unit === 'm/s' && silent.values.every((v, i) => !i || v >= silent.values[i - 1] - 1e-12));

// Calibration slider: MK47 barrel length moves muzzle velocity; the current position matches the build.
const pack = JSON.parse(readFileSync(join(data, 'weapons/18010000043.json'), 'utf8'));
const slot = curves.o(pack, [], 'sol').slots.find(s => s.options.includes('13020000559')).slotPath;
const tuneId = 'authoring:part:13020000559:tune:length:0';
const mk = await evaluate('18010000043', {config: [{slotPath: slot, itemId: '13020000559'}], tunes: {[slot]: {[tuneId]: 4}},
  response_tune: {slot, id: tuneId}});
const tune = mk.response_curve, velocity = tune.series.find(s => s.key === 'weaponStats.muzzleVelocityMps');
assert.equal(tune.current_x, 4);
close(at(tune, 'weaponStats.muzzleVelocityMps'), mk.stats.current.weaponStats.muzzleVelocityMps);
assert(velocity.values[0] < velocity.values.at(-1));
assert(tune.series.every(s => s.values.some(v => Math.abs(v - s.values[0]) > 1e-9)), 'only stats the slider moves');

// Damage falloff: Warfare M4A1 (base 20; full damage to 25 m, then 0.85 / 0.75 / 0.65 / 0.6 bands).
const falloff = (await evaluate('18010000001', {mode: 'mp', response_damage: true})).response_curve;
const damageAt = m => falloff.series[0].values[falloff.xs.indexOf(m)];
assert.deepEqual([0, 25, 30, 50, 70, 90].map(damageAt), [20, 20, 17, 15, 13, 12]);
assert.equal(falloff.current_x, 25);
console.log('Response curves: unit series, ratio fallback, silent walk, calibration slider, damage falloff.');
