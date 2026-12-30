// Host-neutral Rust core (plan docs/archive/plans/2026-12-07-live-wasm-solver.md, Task 2): the request
// mapping, row replay and result conversion the browser runner shares with the Node CLI. No node:* imports anywhere in
// its import graph, and the mapping equals what `solveRust` sent before the move (captured 2026-12-07).
//
//   node tests/rust_core.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadRuntime, loadWeapon} from '../tools/proof_cli.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const core = fileURLToPath(new URL('../tools/rust_core.mjs', import.meta.url));

// The whole relative import graph is free of node:* imports.
{
  const seen = new Set();
  const walk = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    assert(!/from\s+['"]node:/.test(source) && !/import\(['"]node:/.test(source), `${file} imports node:*`);
    for (const [, spec] of source.matchAll(/(?:import|export)[^'"]*?from\s+['"](\.[^'"]+)['"]/g)) walk(resolve(dirname(file), spec));
  };
  walk(core);
  console.log(`import graph: ${seen.size} modules, no node:*`);
}

const {prepareSolve} = await import('../tools/rust_core.mjs');
const {modules} = await loadRuntime();
const {pack} = loadWeapon(data, '18010000038');
const weights = {pattern: 0, camera: 0, kick: 1};
const prepared = prepareSolve({pack, mode: 'bd', weights, modules,
  request: {pattern_reduction_percent: 10, minimum_stats: {handling: 40}, stat_limits: {adsTime: 400}}});
// Pattern values include random recoil since 2026-12-20 (docs/recoil/random_recoil.md#built-2026-12-20).
assert.deepEqual(prepared.solverRequest, {weights, stat_limits: {adsTime: 400}, minimum_stats: [['handling', 40]],
  pattern_max: 29.698624196456425});
assert.deepEqual(prepared.patternConstraint, {reference: 32.998471329396025, maximum: 29.698624196456425, reduction_percent: 10,
  pattern_model: 'ads-chart-sideways-v3'});
// A minimum typed as the page shows it keeps its build (the M4A1's long barrel: 28.749999999999996 m).
const {effectiveRange} = prepareSolve({pack, mode: 'bd', weights, modules, request: {stat_limits: {effectiveRange: 28.75}}}).limits;
assert(effectiveRange <= 28.749999999999996 && effectiveRange > 28.7499);
assert.throws(() => prepareSolve({pack, mode: 'bd', weights, modules, request: {search_method_unknown: 1}}),
  /does not model request keys: search_method_unknown/);
assert.throws(() => prepareSolve({pack, mode: 'bd', weights, modules, request: {preset: 'agility'}}), /Highest Agility was removed \(2026-12-21\); use Custom/);
// Rows from a stopped run (hook lines) carry no native detailedValues or stats: with nativeValues false the replay still
// checks limits and floors natively but does not compare against values the solver never sent.
{
  const {replayRow} = await import('../tools/rust_core.mjs');
  const {shop, prices} = loadWeapon(data, '18010000038');
  const build = modules.curves.o(pack, [], 'bd');
  const row = {config: build.config.map(({slotPath, itemId}) => ({slotPath, itemId})), tunes: {}};
  const args = {pack, mode: 'bd', weights, modules, shop, prices, limits: {adsTime: 1e9}, minimums: {handling: 0}};
  const first = replayRow({row, ...args, nativeValues: false});
  Object.assign(row, {loss: first.js.loss, handling: first.js.handling, cost: first.js.cost});
  assert.deepEqual(replayRow({row, ...args, nativeValues: false}).problems, []);
  assert.match(replayRow({row, ...args}).problems.join('; '), /adsTime js=/);
  assert.match(replayRow({row, ...args, limits: {adsTime: 1}, nativeValues: false}).problems.join('; '), /violates stat limits/);
  console.log('stopped rows: limits checked natively without native values');
}
console.log('rust_core: ok');
