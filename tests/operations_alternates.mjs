// Operations returns Max and up to two alternates that differ from every better result in at least three main parts:
// Coordinate passes, the Rust solver stopped early, and a stopped search resumed to the same certificates.
//   node tests/operations_alternates.mjs --data <export>/data
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createDifference, MIN_DIFFERENCE} from '../tools/build_difference.mjs';
import {exportModel} from '../tools/export_rust_model.mjs';
import {generatePasses} from '../tools/pass_optimizer.mjs';
import {loadRuntime, loadWeapon, parseFlags, rustScratch} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY, solveRust} from '../tools/rust_solve.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {stoppedResult} from '../builder/wasm-solver.mjs';

const {flags} = parseFlags(process.argv.slice(2), {defaults: {data: undefined}});
const {modules} = await loadRuntime();
const LABELS = ['Max', 'Alternate 1', 'Alternate 2'], mode = 'sol', weights = {...defaultRecoilWeights};
const mark = label => console.log(`${(performance.now() / 1e3).toFixed(1)} s ${label}`);
const checkApart = (rows, difference, label) => {
  assert.deepEqual(rows.map(row => row.label), LABELS.slice(0, rows.length), label);
  for (const [i, row] of rows.entries()) for (const other of rows.slice(0, i)) {
    assert(difference.count(row.config, other.config) >= MIN_DIFFERENCE, `${label}: ${row.label} is too close to ${other.label}`);
    assert(row.loss >= other.loss, `${label}: ${row.label} beats ${other.label}`);
  }
};

// Coordinate passes, on a small weapon.
const vector = loadWeapon(flags.data, '18020000003');
const vectorDifference = createDifference({pack: vector.pack, mode, kernel: modules.kernel, costs: vector.prices});
const passes = request => generatePasses({pack: vector.pack, shop: vector.shop, prices: vector.prices, request: {preset: 'recoil', passes: 2, ...request}}, modules);
const coordinate = await passes({mode, budget: 275765});
assert.equal(coordinate.results.length, 3);
checkApart(coordinate.results, vectorDifference, 'Coordinate passes');
assert(coordinate.results.every(row => row.status === 'best_found' && row.cost <= 275765));
assert.deepEqual(coordinate.results.map(row => row.differences?.length ?? 0), [0, 1, 2]);
// The certified solve is never worse, result by result.
const certified = await solveRust({weapon: '18020000003', mode, weights, request: {budget: 275765}, data: flags.data});
assert.equal(certified.exit, 0);
checkApart(certified.results, vectorDifference, 'Rust');
assert(certified.results[0].loss <= coordinate.results[0].loss + 1e-9);
const detonation = await passes({mode: 'bd'});
assert.deepEqual(detonation.results.map(row => row.label), ['Max', 'Balanced', 'Min'], 'Detonation keeps its categories');

mark('Coordinate passes');

// Every main part locked but one: Max alone, and the reason.
const max = certified.results[0];
const fixed = max.config.filter(row => ['2', '2/6', '3', '1', '8'].includes(row.slotPath));
const locked = await solveRust({weapon: '18020000003', mode, weights, request: {budget: 275765, fixed}, data: flags.data});
assert.deepEqual([locked.exit, locked.results.length], [0, 1]);
assert.match(locked.alternates_note, /differs in 3 or more main parts/);

// K416 stopped at several points: what is shown always keeps the rule, only proven rows are certified, and the
// saved search resumes to the certificates of an uninterrupted one.
const k416 = loadWeapon(flags.data, '18010000013');
const difference = createDifference({pack: k416.pack, mode, kernel: modules.kernel, costs: k416.prices});
const directory = rustScratch('alternates-test');
mkdirSync(directory, {recursive: true});
const {model} = await exportModel({weapon: '18010000013', mode, data: flags.data, request: {budget: 266456}});
const file = join(directory, 'k416.json');
writeFileSync(file, JSON.stringify(model));
const binary = DEFAULT_BINARY;
const solve = (...extra) => {
  const run = spawnSync(binary, ['solve', '--model', file, '--request', JSON.stringify({weights, alternates: true}), ...extra], {encoding: 'utf8', maxBuffer: 1 << 28});
  assert(run.status === 0 || run.status === 2, run.stderr.slice(-500));
  const lines = run.stdout.trim().split('\n').map(line => JSON.parse(line));
  return {result: lines.at(-1), hooks: lines.filter(line => line.hook)};
};
const certificate = result => JSON.stringify(result.results.map(({label, cost, loss, config, tunes}) => ({label, cost, loss, config, tunes})));
const full = solve('--threads', '1', '--hook-ms', '20');
assert(full.result.results.length === 3 && full.result.results.every(row => row.status === 'certified'));
assert(full.hooks.length > 0);
for (const {proven, results} of full.hooks) {
  checkApart(results, difference, 'hook');
  if (proven[0]) assert.deepEqual([results[0].status, results[0].loss], ['certified', full.result.results[0].loss]);
  for (const row of results.slice(1)) assert.equal(row.status, proven[['Max', 'Alternate 1', 'Alternate 2'].indexOf(row.label)] ? 'certified' : 'best_found');
}
mark('hooked solve');
// A browser stop keeps the hook's rows, and Max stays certified once it was.
const last = full.hooks.at(-1), stopped = stoppedResult(model, {weights, alternates: true}, last);
assert.deepEqual(Object.keys(stopped.proven), ['maximum', 'alternate1', 'alternate2']);
assert.equal(stopped.proven.maximum, last.proven[0]);
assert.equal(stopped.phases.at(-1).proven, false, JSON.stringify({last: last.hook, proven: last.proven, phases: stopped.phases}));
// An open Max keeps its own gap, not the last alternate's.
const early = full.hooks.find(line => !line.proven[0] && line.results.length === 3);
if (early) {
  const [phase] = stoppedResult(model, {weights, alternates: true}, early).phases;
  assert.equal(phase.phase, 'maximum');
  assert(Math.abs(phase.gap - Math.max(0, early.results[0].loss - early.hook.lb)) < 1e-9, JSON.stringify(phase));
}
// The lean solver keeps no checkpoints, and finds the alternates one after the other: its phases have their own nodes.
const keeps = !/keeps no checkpoints/.test(spawnSync(binary, ['solve', '--checkpoint', 'none'], {encoding: 'utf8', input: ''}).stderr);
const stopAt = fraction => {
  let left = Math.floor(full.result.stats.nodes * fraction);
  if (keeps) return `max:${left}`;
  const phase = full.result.phases.findIndex(({nodes}) => left < nodes || (left -= nodes, false));
  return `${['max', 'min', 'bal'][phase]}:${Math.max(left, 1)}`;
};
for (const fraction of [0.02, 0.3, 0.9]) {
  const checkpoint = join(directory, `stop-${fraction}.json`);
  const {result} = solve('--stop-after', stopAt(fraction), ...(keeps ? ['--checkpoint', checkpoint] : []), '--threads', '1');
  assert.equal(result.interrupted, true);
  checkApart(result.results, difference, `stopped at ${fraction}`);
  for (const [i, row] of result.results.entries()) {
    const proven = result.proven[['maximum', 'alternate1', 'alternate2'][i]];
    assert.equal(row.status === 'certified', proven);
    if (proven) assert.equal(row.loss, full.result.results[i].loss, `${row.label} certified wrongly at ${fraction}`);
  }
  if (keeps) assert.equal(certificate(solve('--resume', checkpoint).result), certificate(full.result), `resumed from ${fraction}`);
}
console.log(`PASS: Operations alternates; ${full.hooks.length} hook lines, open Max ${early ? 'checked' : 'not seen'}, Max certified early in ${full.hooks.filter(h => h.proven[0]).length}`);
