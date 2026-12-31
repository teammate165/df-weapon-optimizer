// Rust progress hook (plan docs/archive/plans/2026-12-07-live-wasm-solver.md, Task 1): `solve --threads 1
// --hook-ms N` prints {"hook":<progress line>,"results":[rows]} lines with the current picks, for the browser runner,
// and must not change the search: results and per-phase node counts equal the run without the hook.
//
//   node tests/rust_session.mjs --data <export>/data [--binary <exe>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {exportModel} from '../tools/export_rust_model.mjs';
import {DEFAULT_BINARY} from '../tools/rust_solve.mjs';
import {rustScratch, parseFlags} from '../tools/proof_cli.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/rust_session.mjs --data <dir> [--binary <exe>] [--skip-overhead]', booleans: ['skip-overhead'],
  defaults: {data: undefined, binary: DEFAULT_BINARY}});
const dir = rustScratch('session-test');
mkdirSync(dir, {recursive: true});
const modelFile = async weapon => {
  const {model} = await exportModel({weapon, mode: 'bd', data: flags.data});
  const file = join(dir, `${weapon}.json`);
  writeFileSync(file, JSON.stringify(model));
  return file;
};
const solve = (file, weights, extra = []) => {
  const t = performance.now();
  const run = spawnSync(flags.binary, ['solve', '--model', file, '--request', JSON.stringify({weights}), '--threads', '1', ...extra],
    {encoding: 'utf8', maxBuffer: 1 << 30});
  assert(run.status === 0 || run.status === 2, run.stderr.slice(-500));
  const lines = run.stdout.trim().split('\n').map(line => JSON.parse(line));
  return {result: lines.at(-1), hooks: lines.filter(line => line.hook), wall: performance.now() - t};
};
const certificate = result => JSON.stringify(result.results.map(({label, status, cost, loss, config, tunes}) =>
  ({label, status, cost, loss, config, tunes})));
const nodes = result => result.phases.map(phase => phase.nodes);

const fifty = {pattern: 0.5, camera: 0, kick: 0.5}, kick = {pattern: 0, camera: 0, kick: 1};
for (const [weapon, weights] of [['18020000001', fifty], ['18010000038', fifty], ['18010000006', kick]]) {
  const file = await modelFile(weapon);
  const plain = solve(file, weights);
  const hooked = solve(file, weights, ['--hook-ms', '5']);
  assert.equal(certificate(hooked.result), certificate(plain.result), `${weapon}: the hook changed the certificate`);
  assert.deepEqual(nodes(hooked.result), nodes(plain.result), `${weapon}: the hook changed the search`);
  assert(hooked.hooks.length > 0, `${weapon}: no hook lines`);
  assert.equal(plain.hooks.length, 0, `${weapon}: hook lines without --hook-ms`);
  // Phases before the current one are proven, and only their rows are certified.
  const phaseIndex = {max: 0, min: 1, bal: 2}, rowIndex = {Max: 0, Min: 1, Balanced: 2};
  for (const {hook, proven, results} of hooked.hooks) {
    assert(['max', 'min', 'bal'].includes(hook.ph), JSON.stringify(hook));
    assert.deepEqual(proven, [0, 1, 2].map(i => i < phaseIndex[hook.ph]), JSON.stringify({hook, proven}));
    for (const row of results) {
      assert(['Max', 'Min', 'Balanced'].includes(row.label));
      assert.equal(row.status, proven[rowIndex[row.label]] ? 'certified' : 'best_found', row.label);
      assert(Array.isArray(row.config) && row.tunes && typeof row.loss === 'number');
    }
  }
  // A certified hook row is the final certified row.
  for (const {results} of hooked.hooks) {
    for (const row of results.filter(row => row.status === 'certified')) {
      const final = hooked.result.results.find(r => r.label === row.label);
      assert.deepEqual([row.loss, row.cost, row.config], [final.loss, final.cost, final.config], `${weapon} ${row.label}`);
    }
  }
  console.log(`${weapon}: identical with ${hooked.hooks.length} hook lines`);
}

// Deadline honoured: M4A1 at the default weights (over 10 s; kick only now finishes within 0.4 s) stopped by --seconds.
{
  const file = await modelFile('18010000001');
  const stopped = solve(file, {pattern: 0.6, camera: 0.25, kick: 0.15}, ['--seconds', '0.4', '--hook-ms', '50']);
  assert.equal(stopped.result.interrupted, true);
  assert(stopped.result.stats.elapsed_ms <= 400 + 250, `elapsed ${stopped.result.stats.elapsed_ms} ms`);
  assert.equal(stopped.result.search_complete, false);
  // A row is certified only if its phase was proven before the deadline.
  const phaseOf = {Max: 'maximum', Min: 'minimum', Balanced: 'balanced'};
  for (const row of stopped.result.results) {
    assert.equal(row.status === 'certified', stopped.result.proven[phaseOf[row.label]], JSON.stringify(row.label));
  }
  console.log(`M4A1 0.4 s: interrupted after ${stopped.result.stats.elapsed_ms} ms, ${stopped.hooks.length} hook lines`);
}

// Balanced starts from a good build: CAR-15 stopped as its Balanced search begins (a node count, not a time) already
// has over 75% of the certified best's value: its score above the straight line from Min to Max (3.53 of 4.46 since its
// integral stocks are calibrated, 2026-12-31; 4.33 of 4.74 before).
{
  const file = await modelFile('18010000031');
  const {result} = solve(file, {pattern: 0.6, camera: 0.25, kick: 0.15}, ['--stop-after', 'bal:1']);
  const row = result.results.find(r => r.label === 'Balanced');
  assert.deepEqual([result.proven.minimum, result.proven.balanced, row.status], [true, false, 'best_found']);
  const [min, max] = ['Min', 'Max'].map(label => result.results.find(r => r.label === label));
  const value = min.loss - row.loss - (min.loss - max.loss) * (row.cost - min.cost) / (max.cost - min.cost);
  assert(value > 0.75 * 4.46, `early Balanced value ${value}`);
  console.log(`CAR-15: early Balanced value ${value.toFixed(2)}`);
}

// Overhead: QJB 201 kick only, one run each (node counts must match, so only the hook's own cost differs).
if (!flags['skip-overhead']) {
  const file = await modelFile('18040000004');
  const plain = solve(file, kick);
  const hooked = solve(file, kick, ['--hook-ms', '250']);
  assert.deepEqual(nodes(hooked.result), nodes(plain.result));
  const ratio = hooked.wall / plain.wall;
  console.log(`QJB 201: ${(plain.wall / 1e3).toFixed(1)} s plain, ${(hooked.wall / 1e3).toFixed(1)} s hooked (x${ratio.toFixed(3)})`);
  assert(ratio <= 1.05, `hook overhead x${ratio.toFixed(3)}`);
}
console.log('rust_session: ok');
