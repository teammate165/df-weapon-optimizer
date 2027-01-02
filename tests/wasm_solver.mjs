// The Rust solver as WebAssembly through the browser runner (plan docs/archive/plans/
// 2026-12-07-live-wasm-solver.md, Task 3): builder/wasm-solver.mjs's own WASI shim, not node:wasi. Results and
// per-phase node counts must equal the native binary at one thread, in every mode; a stop keeps the incumbent rows
// as Best found.
//
//   node tests/wasm_solver.mjs --data <export>/data [--binary <exe>] [--wasm <file>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {exportModel} from '../tools/export_rust_model.mjs';
import {loadWeapon, parseFlags, REPO} from '../tools/proof_cli.mjs';
import {prepareSolve, solveAndCheck} from '../tools/rust_core.mjs';
import {compileWasm, runWasm, solveWasm, WASI_IMPORTS} from '../builder/wasm-solver.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/wasm_solver.mjs --data <dir> [--binary <exe>] [--wasm <file>]',
  defaults: {data: undefined, binary: join(REPO, 'solver/target/release', process.platform === 'win32' ? 'solver.exe' : 'solver'),
    wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm')}});
const module = await compileWasm(readFileSync(flags.wasm));

// An import the shim does not provide is refused at load, by name: a module importing only sock_accept.
{
  const text = value => [...new TextEncoder().encode(value)];
  const name = [22, ...text('wasi_snapshot_preview1'), 11, ...text('sock_accept'), 0, 0];
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, name.length + 1, 1, ...name]);
  await assert.rejects(compileWasm(bytes.buffer), /sock_accept/);
}
assert(WASI_IMPORTS.includes('fd_write'));

const native = (model, solverRequest) => {
  const run = spawnSync(flags.binary, ['solve', '--stdin', '--threads', '1'], {input: `${JSON.stringify(model)}\n${JSON.stringify(solverRequest)}\n`,
    encoding: 'utf8', maxBuffer: 1 << 30});
  assert(run.status === 0 || run.status === 2, run.stderr.slice(-500));
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
};
const shape = out => JSON.stringify({results: out.results, nodes: out.phases.map(phase => phase.nodes), proven: out.proven});
const kick = {pattern: 0, camera: 0, kick: 1};
const cases = [['18020000001', 'bd', kick], ['18020000001', 'sol', kick], ['18010000038', 'sol', kick], ['18010000017', 'bd', kick],
  ['18010000006', 'bd', kick], ['18010000001', 'bd', kick], ['18010000012', 'mp', kick], ['18010000038', 'bd', {pattern: 0.5, camera: 0, kick: 0.5}]];
for (const [weapon, mode, weights] of cases) {
  const {model} = await exportModel({weapon, mode, data: flags.data});
  const solverRequest = {weights, stat_limits: {}, minimum_stats: []};
  const expected = native(model, solverRequest);
  const t = performance.now();
  const hooks = [];
  const out = runWasm(module, {model, solverRequest, hookMs: 100, onLine: line => hooks.push(line)});
  assert.equal(shape(out), shape(expected), `${weapon} ${mode}: WebAssembly differs from native`);
  console.log(`${weapon} ${mode}: identical (${((performance.now() - t) / 1e3).toFixed(2)} s, ${hooks.length} hook lines)`);
}

// Kick stats of a weapon with a part that swaps its kick row (found from the packs): a limit and a Custom list.
{
  const kickRow = readdirSync(join(flags.data, 'weapons')).map(f => JSON.parse(readFileSync(join(flags.data, 'weapons', f), 'utf8')))
    .find(pack => pack.firingKickRows).weaponId;
  const objective = [{stat: 'randomKickVertical', direction: 'higher'}];
  for (const request of [{weights: {pattern: 0.6, camera: 0.25, kick: 0.15}, stat_limits: {randomKickVertical: 0.1}, minimum_stats: []},
    {weights: kick, preset: 'custom', objective, stat_limits: {}, minimum_stats: [], max_only: true}]) {
    const {model} = await exportModel({weapon: kickRow, mode: 'bd', data: flags.data, request});
    const {preset: _, ...solverRequest} = request;  // the exporter's key; the solver refuses it
    const expected = native(model, solverRequest);
    assert(expected.results[0]?.status === 'certified', `${kickRow}: native did not certify ${JSON.stringify(request)}`);
    assert.equal(shape(runWasm(module, {model, solverRequest})), shape(expected), `${kickRow} part kick row: WebAssembly differs from native`);
  }
  console.log(`${kickRow} part kick row: identical`);
}

// A lock on a part hidden in Detonation (the M249's HVK kit): proven to have no build.
{
  const {model} = await exportModel({weapon: '18040000002', mode: 'bd', data: flags.data, request: {fixed: [{slotPath: '2', itemId: '13020000590'}]}});
  const out = runWasm(module, {model, solverRequest: {weights: kick, stat_limits: {}, minimum_stats: []}});
  assert(out.search_complete);
  assert.deepEqual(out.results, [], 'hidden lock');
}

// Operations: Max and its alternates, all three proven together, equal native's.
for (const weapon of ['18020000003', '18010000013']) {
  const {model} = await exportModel({weapon, mode: 'sol', request: {budget: 270000}, data: flags.data});
  const solverRequest = {weights: {pattern: 0.6, camera: 0.25, kick: 0.15}, stat_limits: {}, minimum_stats: [], alternates: true};
  const expected = native(model, solverRequest), t = performance.now();
  const out = runWasm(module, {model, solverRequest});
  assert.deepEqual(expected.results.map(row => [row.label, row.status]), ['Max', 'Alternate 1', 'Alternate 2'].map(label => [label, 'certified']));
  assert.equal(shape(out), shape(expected), `${weapon} alternates: WebAssembly differs from native`);
  console.log(`${weapon} sol alternates: identical (${((performance.now() - t) / 1e3).toFixed(2)} s)`);
}

// The quick build's bisection: same row, final limit and proof, and each found build is announced for a stop.
{
  const {model} = await exportModel({weapon: '18010000006', mode: 'sol', request: {budget: 270000}, data: flags.data});
  const solverRequest = {weights: {pattern: 0.6, camera: 0.25, kick: 0.15}, stat_limits: {aimPace: 100}, minimum_stats: [], max_only: true,
    recoil_max: 16, quick: {stat: 'aimPace', precision: 1.003}};
  const expected = native(model, solverRequest), found = [];
  const out = runWasm(module, {model, solverRequest, hookMs: 250, onLine: line => line.found && found.push(line.found)});
  assert.equal(expected.results[0]?.status, 'certified');
  // Native and WebAssembly round exp and ln differently in the 15th digit, so the priced bound may spend a few nodes more or less.
  const nodes = [out, expected].map(x => x.phases.reduce((sum, phase) => sum + phase.nodes, 0));
  assert(Math.abs(nodes[0] / nodes[1] - 1) < 0.01, `quick build: ${nodes.join(' and ')} nodes`);
  assert.equal(shape({...out, phases: expected.phases}), shape(expected), 'quick build: WebAssembly differs from native');
  assert(found.length > 0 && found.at(-1).loss <= 16);
  console.log('AKM quick build: identical');
}

// The site's whole search (Max, Quick, both alternates): the same rows and proofs as native's.
{
  const mode = 'sol', weights = {pattern: 0.6, camera: 0.25, kick: 0.15}, request = {budget: 270000};
  const {model, pack, shop, prices, modules} = await exportModel({weapon: '18010000006', mode, request, data: flags.data});
  const whole = solve => solveAndCheck({pack, mode, weights, modules, shop, prices, ...prepareSolve({pack, mode, weights, request, modules}),
    quick: true, solve: async solverRequest => solve(solverRequest)});
  const expected = await whole(solverRequest => native(model, solverRequest));
  const out = await whole(solverRequest => runWasm(module, {model, solverRequest}));
  assert.deepEqual(expected.results.map(row => [row.label, row.status]), ['Max', 'Quick', 'Alternate 1', 'Alternate 2'].map(label => [label, 'certified']));
  assert.deepEqual(expected.quick_proven, {quick: true, alternates: true});
  assert.deepEqual([out.results, out.quick_proven], [expected.results, expected.quick_proven], 'whole search: WebAssembly differs from native');
  console.log('AKM Quick and alternates: identical');
}

// Live Operations prices are nearly all different; the export's often tie. Without ties the patch packages once kept
// every twin and QBZ95-1 needed gigabytes, which crashed the page (2026-12-22). A made-up offset per part separates them.
{
  const {pack, shop, prices} = loadWeapon(flags.data, '18010000008');
  const distinct = Object.fromEntries(Object.keys(prices).sort().map((id, i) => [id, prices[id] == null ? prices[id] : prices[id] + 7 * i]));
  const {model} = await exportModel({weapon: '18010000008', mode: 'sol', request: {budget: 300000}, inline: {pack, shop, prices: distinct}});
  const Instance = WebAssembly.Instance;
  let memory;
  WebAssembly.Instance = function (...args) {
    const instance = new Instance(...args);
    memory = instance.exports.memory;
    return instance;
  };
  try {
    runWasm(module, {model, solverRequest: {weights: {pattern: 0.6, camera: 0.25, kick: 0.15}, stat_limits: {}, minimum_stats: []}, seconds: 1});
  } finally {
    WebAssembly.Instance = Instance;
  }
  const mb = memory.buffer.byteLength / 1e6;
  assert(mb < 500, `QBZ95-1 with all-different prices used ${mb.toFixed(0)} MB`);
  console.log(`18010000008 sol, all-different prices: ${mb.toFixed(0)} MB`);
}

// In a worker: progress arrives as hook lines, and an abort terminates the worker and resolves with the last hook's
// rows as Best found (QJB 201 kick only: Max runs for tens of seconds).
const createWorker = () => {
  const worker = new Worker(new URL('./fixtures/wasm_solver_node_worker.mjs', import.meta.url));
  const adapter = {postMessage: data => worker.postMessage(data), terminate: () => worker.terminate()};
  worker.on('message', data => adapter.onmessage?.({data}));
  worker.on('error', error => adapter.onerror?.(error));
  return adapter;
};
const solverRequest = {weights: kick, stat_limits: {}, minimum_stats: []};
{
  // M4A1: stopped 50 ms after the first hook with rows; resolves at once with those rows.
  const {model} = await exportModel({weapon: '18010000001', mode: 'bd', data: flags.data});
  const controller = new AbortController();
  const progress = [];
  let aborted = 0;
  const stopped = await solveWasm({module, model, solverRequest, hookMs: 20, signal: controller.signal, createWorker,
    onProgress: line => {
      progress.push(line);
      if (line.results.length && !aborted) aborted = setTimeout(() => {
        aborted = performance.now();
        controller.abort();
      }, 50);
    }});
  const latency = performance.now() - aborted;
  assert.equal(stopped.interrupted, true);
  assert.equal(stopped.search_complete, false);
  assert(stopped.results.length > 0, 'no rows at the stop');
  assert(stopped.results.every(row => (row.status === 'certified') === progress.at(-1).proven[{Max: 0, Min: 1, Balanced: 2}[row.label]]));
  assert.deepEqual(stopped.results, progress.at(-1).results);
  assert(latency < 200, `stop took ${latency} ms`);
  console.log(`M4A1: stopped with ${stopped.results.length} Best found rows, ${latency.toFixed(0)} ms after the abort`);
}
{
  // A stop after Max is proven keeps the Max row certified and its phase proven; later phases stay Best found
  // (18010000038, 50/50 pattern and kick: Max proves in about 0.1 s, Min and Balanced follow).
  const {model} = await exportModel({weapon: '18010000038', mode: 'bd', data: flags.data});
  const controller = new AbortController();
  const stopped = await solveWasm({module, model, solverRequest: {...solverRequest, weights: {pattern: 0.5, camera: 0, kick: 0.5}},
    hookMs: 5, signal: controller.signal, createWorker, onProgress: line => line.proven[0] && controller.abort()});
  assert.equal(stopped.interrupted, true);
  assert.equal(stopped.proven.maximum, true);
  assert.equal(stopped.results.find(row => row.label === 'Max')?.status, 'certified');
  assert(stopped.results.filter(row => row.label !== 'Max').every(row => row.status === 'certified'
    ? stopped.proven[{Min: 'minimum', Balanced: 'balanced'}[row.label]] : row.status === 'best_found'), JSON.stringify(stopped.results));
  assert(stopped.phases.some(phase => phase.phase === 'maximum' && phase.proven && phase.gap === 0));
  console.log(`18010000038: stopped after Max was proven; ${stopped.results.map(r => `${r.label} ${r.status}`).join(', ')}`);
}
{
  // QJB 201 kick only has no incumbent in its first moments (about 0.4 s since the gating-aware order, 2026-12-20):
  // a stop there resolves with no rows, never hangs.
  const {model} = await exportModel({weapon: '18040000004', mode: 'bd', data: flags.data});
  const t = performance.now();
  const stopped = await solveWasm({module, model, solverRequest, hookMs: 50, signal: AbortSignal.timeout(150), createWorker});
  assert.equal(stopped.interrupted, true);
  assert.deepEqual(stopped.results, []);
  assert(performance.now() - t < 1150);
  console.log(`QJB 201: stopped at 0.15 s, ${stopped.phases[0]?.phase ?? 'no'} phase, no rows`);
  // A worker run that finishes reports the native result.
  const {model: sg} = await exportModel({weapon: '18010000017', mode: 'bd', data: flags.data});
  const done = await solveWasm({module, model: sg, solverRequest, createWorker});
  assert.equal(shape(done), shape(native(sg, solverRequest)));
  console.log('SG 552 in a worker: identical');
}
{
  // One call for All-Round's three builds: a stop keeps what is finished certified, and the open one is Best found.
  const row = {status: 'certified', steadiest: true, config: []}, lines = [{label: 'Max', held: true, found: row},
    {label: 'Alternate 1', held: false, found: {config: []}}, {hook: {ph: 'top', t: 1, n: 1}, results: [], proven: [false, false, false]}];
  for (const finished of [false, true]) {
    const controller = new AbortController();
    const worker = {terminate() {}, postMessage: () => queueMicrotask(() => {
      for (const line of finished ? [...lines, {label: 'Alternate 1', held: true, found: row}] : lines) worker.onmessage({data: {type: 'hook', line}});
      controller.abort();
    })};
    const stopped = await solveWasm({model: {}, solverRequest: {quick: {trade: true, apart: true}}, signal: controller.signal, createWorker: () => worker});
    assert.deepEqual(stopped.results.map(row => [row.label, row.status]), [['Max', 'certified'], ['Alternate 1', finished ? 'certified' : 'best_found']]);
    assert.deepEqual([stopped.proven, stopped.search_complete], [{maximum: true, alternate1: finished, alternate2: false}, false]);
  }
  console.log('stopped alternates: finished ones stay certified');
}
console.log('wasm_solver: ok');
