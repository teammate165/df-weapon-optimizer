import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';
import {solveExactOrdinary} from '../tools/exact_ordinary.mjs';
import {generatePasses} from '../tools/pass_optimizer.mjs';
import {createDetailedStatEvaluator, ignoredStatLimits} from '../tools/detailed_stat_values.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass a Pages export data directory');
const read = path => JSON.parse(readFileSync(join(data, path), 'utf8'));
const {shop, prices} = read('catalog.json');
const pack = read('weapons/18060000011.json');
const config = [
  ['22', '13200000006'], ['5/44', '13340000004'], ['22/19', '13160000005'],
  ['22/34', '13320000010'], ['22/35', '13320000010'],
  ['11', '13210000013'], ['11/50', '13210000012'],
].map(([slotPath, itemId]) => ({slotPath, itemId}));
const allowed = new Set(config.map(({itemId}) => itemId));
for (const [id, row] of Object.entries(pack.display.objects)) {
  if (!allowed.has(id)) row.playerSelectable = false;
}

const nativeBuild = curves.o(pack, config, 'bd');
const witnessStats = kernel.u(pack, nativeBuild, {mode: 'bd', tacticalEffective: true, tunes: {}}).numeric.mainAttr;
assert.equal(witnessStats['5'], 66, 'the legal AWM witness must reach Handling 66');

for (const [name, id] of [['control', '3'], ['accuracy', '4'], ['handling', '5'], ['stability', '6']]) {
  const floor = witnessStats[id];
  const input = {pack, shop, prices, request: {
    mode: 'bd', preset: 'recoil', budget: shop.weapons[pack.weaponId].gunsmithLimit,
    time_limit_seconds: 0, minimum_stats: {[name]: floor},
  }};
  const result = solveExactOrdinary(input, {curves, kernel, calculate});
  assert(!result.solver.infeasible, `${name} floor ${floor}: ${JSON.stringify(result.solver.mount_pruning)}`);
  assert(result.results.some(row => row.status === 'best_found' && row.stats[name] >= floor),
    `${name} floor ${floor}: ${JSON.stringify(result.results)}`);
}

const nativeState = kernel.u(pack, nativeBuild, {mode: 'bd', tacticalEffective: true, tunes: {}});
const detailValues = createDetailedStatEvaluator(pack, 'bd',
  Object.fromEntries(Object.keys(detailedStats).map(id => [id, 0])), {calculate, kernel, curves})(nativeBuild, {}, nativeState).detailedValues;
for (const [id, definition] of Object.entries(detailedStats)) {
  if (ignoredStatLimits(pack, {[id]: 0}).length) {
    // The AWM has no firing-kick data, so Gun Stability RMS cannot be measured: the limit is ignored and reported.
    const result = solveExactOrdinary({pack, shop, prices, request: {
      mode: 'bd', preset: 'recoil', budget: shop.weapons[pack.weaponId].gunsmithLimit,
      time_limit_seconds: 0, stat_limits: {[id]: 0}, search_method: 'exact_ordinary',
    }}, {curves, kernel, calculate});
    assert(!result.solver.infeasible && result.results.some(row => row.status === 'best_found'), `${id} must be ignored`);
    assert.deepEqual(result.ignored_stat_limits, [id]);
    continue;
  }
  const limit = detailValues[id];
  assert(Number.isFinite(limit), `native AWM witness must support ${id}`);
  const input = {pack, shop, prices, request: {
    mode: 'bd', preset: 'recoil', budget: shop.weapons[pack.weaponId].gunsmithLimit,
    time_limit_seconds: 0, stat_limits: {[id]: limit}, search_method: 'exact_ordinary',
  }};
  const result = solveExactOrdinary(input, {curves, kernel, calculate});
  assert(!result.solver.infeasible, `${id} limit ${limit}: ${JSON.stringify(result.solver.mount_pruning)}`);
  const row = result.results.find(candidate => candidate.status === 'best_found');
  assert(row, `${id} limit ${limit}: ${JSON.stringify(result.results)}`);
  assert(definition.direction === 'min' ? row.detailedValues[id] >= limit : row.detailedValues[id] <= limit,
    `${id} returned ${row.detailedValues[id]} outside witness limit ${limit}`);
}

const coordinateInput = {pack, shop, prices, request: {
  mode: 'bd', preset: 'recoil', budget: shop.weapons[pack.weaponId].gunsmithLimit,
  passes: 1, config, fixed: config, minimum_stats: {handling: 66}, search_method: 'coordinate_passes',
}};
const coordinate = await generatePasses(coordinateInput, {curves, kernel, calculate});
const coordinateRow = coordinate.results.find(row => row.status === 'best_found');
assert(coordinateRow, `Coordinate passes rejected the legal Handling-66 AWM witness: ${JSON.stringify(coordinate.results)}`);
assert(coordinateRow.stats.handling >= 66, `Coordinate passes returned Handling ${coordinateRow.stats.handling}`);
assert(coordinateRow.mounted.some(m => m.itemId === '13210000012') &&
  !coordinateRow.mounted.some(m => m.slotPath.startsWith('11/50/') && m.itemId !== '13210000012'),
  'Coordinate passes must retain the resolver-valid empty micro-riser optic socket');

console.log('AWM Handling-66 witness passes all four main-stat floors, all ten detailed-stat limits, and Coordinate passes.');
