// The Accelerated solver as WebAssembly through the browser runner (plan docs/superpowers/plans/
// 2026-12-07-live-wasm-solver.md, Task 3): builder/accelerated-wasm.mjs's own WASI shim, not node:wasi. Results and
// per-phase node counts must equal the native binary at one thread, in every mode; a stop keeps the incumbent rows
// as Best found.
//
//   node tests/accelerated_wasm.mjs --data <export>/data [--binary <exe>] [--wasm <file>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {exportModel} from '../tools/export_accelerated_model.mjs';
import {parseFlags, REPO} from '../tools/proof_cli.mjs';
import {compileAcceleratedWasm, runAcceleratedWasm, solveAcceleratedWasm, WASI_IMPORTS} from '../builder/accelerated-wasm.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/accelerated_wasm.mjs --data <dir> [--binary <exe>] [--wasm <file>]',
  defaults: {data: undefined, binary: join(REPO, 'solver/target/release', process.platform === 'win32' ? 'accelerated.exe' : 'accelerated'),
    wasm: join(REPO, 'solver/target/wasm32-wasip1/release/accelerated.wasm')}});
const module = await compileAcceleratedWasm(readFileSync(flags.wasm));

// An import the shim does not provide is refused at load, by name: a module importing only sock_accept.
{
  const text = value => [...new TextEncoder().encode(value)];
  const name = [22, ...text('wasi_snapshot_preview1'), 11, ...text('sock_accept'), 0, 0];
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, name.length + 1, 1, ...name]);
  await assert.rejects(compileAcceleratedWasm(bytes.buffer), /sock_accept/);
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
  const out = runAcceleratedWasm(module, {model, solverRequest, hookMs: 100, onLine: line => hooks.push(line)});
  assert.equal(shape(out), shape(expected), `${weapon} ${mode}: WebAssembly differs from native`);
  console.log(`${weapon} ${mode}: identical (${((performance.now() - t) / 1e3).toFixed(2)} s, ${hooks.length} hook lines)`);
}

// In a worker: progress arrives as hook lines, and an abort terminates the worker and resolves with the last hook's
// rows as Best found (QJB 201 kick only: Max runs for tens of seconds).
const createWorker = () => {
  const worker = new Worker(new URL('./fixtures/accelerated_wasm_node_worker.mjs', import.meta.url));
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
  const stopped = await solveAcceleratedWasm({module, model, solverRequest, hookMs: 20, signal: controller.signal, createWorker,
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
  const stopped = await solveAcceleratedWasm({module, model, solverRequest: {...solverRequest, weights: {pattern: 0.5, camera: 0, kick: 0.5}},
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
  const stopped = await solveAcceleratedWasm({module, model, solverRequest, hookMs: 50, signal: AbortSignal.timeout(150), createWorker});
  assert.equal(stopped.interrupted, true);
  assert.deepEqual(stopped.results, []);
  assert(performance.now() - t < 1150);
  console.log(`QJB 201: stopped at 0.15 s, ${stopped.phases[0]?.phase ?? 'no'} phase, no rows`);
  // A worker run that finishes reports the native result.
  const {model: sg} = await exportModel({weapon: '18010000017', mode: 'bd', data: flags.data});
  const done = await solveAcceleratedWasm({module, model: sg, solverRequest, createWorker});
  assert.equal(shape(done), shape(native(sg, solverRequest)));
  console.log('SG 552 in a worker: identical');
}
console.log('accelerated_wasm: ok');
