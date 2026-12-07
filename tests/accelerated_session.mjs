// Accelerated progress hook (plan docs/superpowers/plans/2026-12-07-live-wasm-solver.md, Task 1): `solve --threads 1
// --hook-ms N` prints {"hook":<progress line>,"results":[rows]} lines with the current picks, for the browser runner,
// and must not change the search: results and per-phase node counts equal the run without the hook.
//
//   node tests/accelerated_session.mjs --data <export>/data [--binary <exe>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {exportModel} from '../tools/export_accelerated_model.mjs';
import {acceleratedScratch, parseFlags, REPO} from '../tools/proof_cli.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/accelerated_session.mjs --data <dir> [--binary <exe>] [--skip-overhead]', booleans: ['skip-overhead'],
  defaults: {data: undefined, binary: join(REPO, 'solver/target/release', process.platform === 'win32' ? 'accelerated.exe' : 'accelerated')}});
const dir = acceleratedScratch('session-test');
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
  for (const {hook, results} of hooked.hooks) {
    assert(['max', 'min', 'bal'].includes(hook.ph), JSON.stringify(hook));
    for (const row of results) {
      assert(['Max', 'Min', 'Balanced'].includes(row.label));
      assert.equal(row.status, 'best_found');
      assert(Array.isArray(row.config) && row.tunes && typeof row.loss === 'number');
    }
  }
  console.log(`${weapon}: identical with ${hooked.hooks.length} hook lines`);
}

// Deadline honoured: M4A1 kick only stopped by --seconds before the search completes.
{
  const file = await modelFile('18010000001');
  const stopped = solve(file, kick, ['--seconds', '0.4', '--hook-ms', '50']);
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
console.log('accelerated_session: ok');
