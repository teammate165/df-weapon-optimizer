import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {solveExactOrdinary} from '../tools/exact_ordinary.mjs';
import {createOrdinaryControls, prepareOrdinaryBound, reduceOrdinaryStatControls,
  ordinaryConstrainedTuneTargets} from '../tools/exact_ordinary_bounds.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';
import {nodeNormRuntime, v8NormFloorFor} from '../docs/optimization/v8-norm-floor.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass the data directory of a local Pages export');
const read = filename => JSON.parse(readFileSync(join(data, filename), 'utf8'));
const {shop, prices} = read('catalog.json');
const modules = {curves, kernel, calculate};
const variableNormLower = v8NormFloorFor(nodeNormRuntime(process));
const reports = [];
{
  const pack = read('weapons/18010000052.json');
  const mode = 'bd';
  const config = [{slotPath:'3', itemId:'13040000119'}, {slotPath:'2', itemId:'13020000628'},
    {slotPath:'4/8', itemId:'13140000037'}, {slotPath:'11', itemId:'13110000042'}];
  const build = curves.o(pack, config, mode);
  assert.equal(build.config.length, config.length);
  const create = createOrdinaryControls(pack, {}, curves);
  const controls = create(build, false);
  const size = (rows, target) => rows.find(row => row.functions.some(effect => effect.target === target)).positions.length;
  const limits = {adsTime:300, adsSpeed:3.215};
  const reduce = (rows, limits) => reduceOrdinaryStatControls({pack, build, mode, controls:rows, modules, limits,
    constrainedTargets:ordinaryConstrainedTuneTargets(limits), tableCache:new Map()});
  assert.equal(reduce(controls, limits), 2);
  assert.equal(size(controls, 'GBullet_Velocity'), 1);
  assert.equal(size(controls, 'AimMoveGunSway'), 1);
  const tradeoffs = create(build, false);
  assert.equal(reduce(tradeoffs, {...limits, velocity:900, movementSway:1}), 0);
  assert.equal(size(tradeoffs, 'GBullet_Velocity'), 101);
  assert.equal(size(tradeoffs, 'AimMoveGunSway'), 101);
}
function compare(input, runtime) {
  const {pack, request: {mode, budget, pattern_reduction_percent: cap}} = input;
  const direct = solveExactOrdinary(input, runtime, {pruneCalibration: false});
  const pruned = solveExactOrdinary(input, runtime, {pruneMounts: false, variableNormLower});
  const combined = solveExactOrdinary(input, runtime, {variableNormLower});
  assert(combined.solver.exhausted && pruned.solver.exhausted && direct.solver.exhausted);
  assert.equal(pruned.solver.layouts, direct.solver.layouts);
  assert(combined.solver.layouts <= direct.solver.layouts);
  assert.deepEqual(pruned.pattern_constraint, direct.pattern_constraint);
  // Without calibration pruning every tuning is kept, so an exact tie can report the smaller
  // canonical tuning of a score-invariant control (pruning_proofs.md#exact-ties). Scores,
  // configurations and everything else must still match.
  const untuned = results => results.map(({tunes, recoil_path, ...row}) => row);
  assert.deepEqual(untuned(pruned.results), untuned(direct.results));
  assert.deepEqual(combined.results, pruned.results);
  reports.push({id: pack.weaponId, mode, budget, cap, layouts: pruned.solver.layouts, direct: direct.solver.evaluated,
    pruned: pruned.solver.evaluated, combined: combined.solver.evaluated, proof: pruned.results[0].proof,
    cuts: pruned.solver.pruning, mountCuts: combined.solver.mount_pruning?.cuts});
  return pruned;
}

for (const [id, mode, budget, cap] of [
  ['18010000038', 'bd', 20, 5],
  ['18010000038', 'bd', 20],
  ['18010000001', 'bd', 20, 5],
  ['18010000001', 'bd', 20],
  ['18070000005', 'bd', 20, 5],
  ['18010000038', 'sol', 0, 5],
]) {
  const pack = read(`weapons/${id}.json`);
  const request = {mode, budget, time_limit_seconds: 0, pattern_reduction_percent: cap};
  compare({pack, request, shop, prices}, modules);
}

// Exercise multiple active recoil and kick controls on a tractable native grid.
const pack = read('weapons/18010000038.json');
const parts = new Set(['13030000189', '13040000110', '13140000042']);
for (const [id, display] of Object.entries(pack.display.objects)) {
  if (!parts.has(id)) display.playerSelectable = false;
}
const threePositions = control => {
  const positions = curves.n(control);
  return [...new Set([positions[0], positions.find(value => value === control.range.defaultValue), positions.at(-1)])]
    .filter(Number.isFinite);
};
{
  const scoped = read('weapons/18010000001.json');
  const optic = '13110000052';
  const fixed = [{slotPath: '11', itemId: optic}];
  const build = curves.o(scoped, fixed, 'sol');
  const [eye, zoom] = scoped.parts[optic].tuneIds;
  const mounted = build.mounted.find(({itemId}) => itemId === optic);
  const eyePositions = curves.n(curves.c(scoped, mounted, eye));
  const zoomControl = curves.c(scoped, mounted, zoom);
  const tunes = {'11': {[eye]: eyePositions.at(-1), [zoom]: 1e6}};
  const request = {mode: 'sol', budget: 300000, time_limit_seconds: 0, fixed, tunes};
  const controls = createOrdinaryControls(scoped, request, curves)(build, false);
  assert.deepEqual(controls.find(({id}) => id === eye)?.positions, [eyePositions.at(-1)]);
  assert.deepEqual(controls.find(({id}) => id === zoom)?.positions, [zoomControl.range.defaultValue]);
  for (const [id, display] of Object.entries(scoped.display.objects)) {
    if (id !== optic) display.playerSelectable = false;
  }
  const result = solveExactOrdinary({pack: scoped, request, shop, prices}, modules, {pruneCalibration: false});
  assert(result.solver.exhausted);
  assert.equal(result.solver.layouts, 1);
  assert(result.solver.evaluated <= 2);
  assert.deepEqual(result.results[0].tunes['11'],
    {[eye]: eyePositions.at(-1), [zoom]: zoomControl.range.defaultValue});
}
{
  const ash = read('weapons/18010000012.json');
  const offset = '13020000603';
  const offsetId = ash.parts[offset].tuneIds[0];
  for (const [id, display] of Object.entries(ash.display.objects)) {
    if (![offset, '13040000122', '13140000021'].includes(id)) display.playerSelectable = false;
  }
  const runtime = {...modules, curves: {...curves, n(control) {
    return control.functions.some(({target}) => target === 'ParallelBulletAimOffsetCm')
      ? curves.n(control) : threePositions(control);
  }}};
  const mode = 'bd';
  const request = {mode, budget: shop.weapons[ash.weaponId].gunsmithLimit, time_limit_seconds: 0,
    fixed: [{slotPath: '2', itemId: offset}], tunes: {'2': {[offsetId]: 17}}};
  const optimized = compare({pack: ash, request, shop, prices}, runtime);
  assert.equal(optimized.solver.pruning.fallback_layouts, 0);
  const controls = createOrdinaryControls(ash, request, runtime.curves)(curves.o(ash, request.fixed, mode), false, true);
  assert.deepEqual(controls.find(({id}) => id === offsetId)?.positions, [17]);
  assert.equal(optimized.results[0].tunes['2'][offsetId], 17);
  assert(reports.at(-1).pruned < reports.at(-1).direct);
}
for (const [weapon, model, selected, cases] of [
  ['18010000014', 'burst-trigger-chart-v1', ['13020000347', '13030000115', '13140000041', '13130000224'], [['bd'], ['bd', 5]]],
  ['18020000003', 'ads-chart-speed-tier-v2', ['13020000419', '13020000420', '13040000105'], [['bd'], ['sol']]],
  ['18020000012', 'burst-trigger-chart-v1', ['13020000563', '13030000109', '13040000105'], [['bd'], ['sol']]],
  ['18050000002', 'single-trigger-chart-v1', ['13020000489', '13040000105', '13140000021'], [['bd']]],
  ['18070000006', 'burst-trigger-multiplier-v1', ['13020000464', '13030000131', '13050000427'], [['bd'], ['sol']]],
]) {
  const burst = read(`weapons/${weapon}.json`);
  for (const [id, display] of Object.entries(burst.display.objects)) {
    if (!selected.includes(id)) display.playerSelectable = false;
  }
  for (const [mode, cap] of cases) {
    const budget = mode === 'bd' ? shop.weapons[weapon].gunsmithLimit : 300000;
    const result = compare({pack: burst, shop, prices,
      request: {mode, budget, time_limit_seconds: 0, pattern_reduction_percent: cap}},
      {...modules, curves: {...curves, n: threePositions}});
    assert.equal(result.results[0].components.pattern_model, model);
    assert(result.solver.pruning.bounded_layouts > 0);
    assert.equal(result.solver.pruning.fallback_layouts, 0);
    if (model.includes('-trigger-')) {
      assert.deepEqual(result.weights, {pattern: 0.4, camera: 0.2, kick: 0.4});
      assert(result.results.every(row => row.handling > 0 && row.components.horizontal_speed === undefined));
    }
  }
}
const result = compare({pack, shop, prices,
  request: {mode: 'bd', budget: 2000, time_limit_seconds: 0, pattern_reduction_percent: 5}},
{...modules, curves: {...curves, n: threePositions}});
assert.equal(result.results[0].proof, 'Proven optimal');
assert(result.results[0].components.pattern < result.pattern_constraint.maximum);
for (const id of ['18010000038', '18070000005']) {
  const warfare = read(`weapons/${id}.json`);
  for (const [part, display] of Object.entries(warfare.display.objects)) {
    if (!parts.has(part)) display.playerSelectable = false;
  }
  compare({pack: warfare, shop, prices, request: {mode: 'mp', time_limit_seconds: 0}},
    {...modules, curves: {...curves, n: threePositions}});
}
assert(reports.some(row => row.cuts.pattern_cuts > 0));
assert(reports.some(row => row.cuts.loss_cuts > 0));
assert(reports.some(row => row.cuts.handling_controls > 0));
assert(reports.some(row => row.mountCuts > 0));

// This production CI-19 barrel/stock pair exceeds the original kick-tree limit.
{
  const ci19 = read('weapons/18010000038.json');
  const mode = 'bd';
  const request = {mode};
  const resolve = config => curves.o(ci19, config, mode);
  const build = resolve([{slotPath: '2', itemId: '13020000514'}, {slotPath: '3', itemId: '13040000179'}]);
  const scorer = presets.recoil.create({pack: ci19, mode, request, resolve, ...modules});
  const controls = createOrdinaryControls(ci19, request, curves)(build, false);
  const bound = prepareOrdinaryBound({pack: ci19, build, mode, controls, modules, scorer, tableCache: new Map()});
  assert(bound?.kick);
  const [barrel, stock] = controls.filter(({index}) => bound.kick.indices.has(index));
  assert.equal(barrel.positions.length * stock.positions.length, 10201);
  const kickScales = ci19.handling.weaponBehaviorProfiles?.[ci19.weapon.references.weaponBehaviorProfileId]?.kickScales;
  const prefixMinima = barrel.positions.map(barrelValue => {
    let minimum = Infinity;
    for (const stockValue of stock.positions) {
      const tunes = {[barrel.path]: {[barrel.id]: barrelValue}, [stock.path]: {[stock.id]: stockValue}};
      const state = kernel.u(ci19, build, {mode, tacticalEffective: true, tunes});
      const random = state.value('GGunkickRandom', kickScales?.randomKickScale ?? 1);
      const spring = state.value('GGunkickSpring', kickScales?.springKickScale ?? 1);
      minimum = Math.min(minimum, Math.hypot(random, spring));
    }
    return minimum;
  });
  assert.deepEqual(bound.kick.root.children.map(({minimum}) => minimum), prefixMinima);
  assert.equal(bound.kick.root.minimum, Math.min(...prefixMinima));
  reports.push({id: ci19.weaponId, mode, kickTuples: 10201, kickPrefixes: prefixMinima.length});
}
{
  const aug = read('weapons/18010000015.json');
  const mode = 'bd', request = {mode};
  const resolve = config => curves.o(aug, config, mode);
  const build = resolve([{slotPath: '2', itemId: '13020000364'}, {slotPath: '3', itemId: '13240000005'},
    {slotPath: '29', itemId: '13290000001'}]);
  const scorer = presets.recoil.create({pack: aug, mode, request, resolve, ...modules});
  const controls = createOrdinaryControls(aug, request, curves)(build, false);
  const bound = prepareOrdinaryBound({pack: aug, build, mode, controls, modules, scorer, tableCache: new Map()});
  const kick = bound?.kick;
  assert.equal(typeof kick?.select, 'function');
  assert.equal(kick.root.minimum, 0);
  const writers = controls.filter(({index}) => kick.indices.has(index));
  assert.equal(writers.length, 3);
  for (const a of [0, 1, 100]) for (const b of [0, 1, 100]) {
    const tunes = {};
    const select = (writer, offset) => {
      (tunes[writer.path] ??= {})[writer.id] = writer.positions[offset];
      return kick.select(writer.index, offset)?.minimum;
    };
    assert.equal(select(writers[0], a), undefined);
    const prefix = select(writers[1], b);
    let minimum = Infinity;
    for (let c = 0; c < writers[2].positions.length; c++) {
      const value = select(writers[2], c);
      assert.equal(value, scorer.raw(build, tunes).kick);
      minimum = Math.min(minimum, value);
    }
    assert.equal(prefix, minimum);
  }
  const shorter = controls.map(control => ({...control, positions: control.positions.slice(0, 26)}));
  const cache = new Map();
  const prepare = () => prepareOrdinaryBound({pack: aug, build, mode, controls: shorter, modules, scorer, tableCache: cache}).kick;
  const large = prepare();
  assert.equal(typeof large.select, 'function');
  let minimum = Infinity;
  for (let a = 0; a < 26; a++) for (let b = 0; b < 26; b++) {
    large.select(writers[0].index, a);
    minimum = Math.min(minimum, large.select(writers[1].index, b).minimum);
  }
  assert.equal(large.root.minimum, minimum);
  assert.equal(prepare().root.minimum, minimum);
}
console.log(JSON.stringify(reports, null, 2));
