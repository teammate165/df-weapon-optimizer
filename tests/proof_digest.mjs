// Compact progress lines (tools/proof_progress_line.mjs) and the digest (tools/proof_digest.mjs) on synthetic runs:
// lines stay short, keep the fields the digest needs, and the digest prints at most 10 lines for a progress file,
// a new-format sweep case log with its report, and an unfinished case.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProgressCompactor} from '../tools/proof_progress_line.mjs';

const partitions = 32;
const event = (category, closed, nodes, extra = {}) => ({
  phase: 'exact_ordinary', category, closed_partitions: closed, partitions, phase_complete: closed === partitions,
  proof: category === 'maximum' ? {closed_partitions: closed, partitions, pending_bounds: 0, incumbent_loss: 24.897142353406178,
    lower_loss: closed === partitions ? 24.897142353406178 : 8.368518462156949,
    absolute_gap: closed === partitions ? 0 : 16.528623891249229} : undefined,
  evaluated: 799, calibration_evaluations: 799, tree_nodes: nodes, layouts: 9880, candidates: 2, mount_bound_cuts: 2870,
  mount_bound_evaluations: 3068, mount_bound_cache_hits: 1431, best_loss: 24.897142353406178, scored_per_second: 4.12,
  partition_progress: Array.from({length: partitions}, (_, id) => ({id, state: id < closed ? 'closed' : id < closed + 6 ? 'running' : 'pending',
    tree_nodes: 123456, layouts: 82, evaluated: 5, root_lower_loss: 8.368518462156949, jobs: 1, mount_bound_evaluations: 3068,
    mount_bound_cache_hits: 1431, mount_bound_activation_hits: 0, mount_bound_declined: 0, mount_stat_bound_cuts: 0})),
  active_jobs: 6, workers: 6, split_jobs: 0, gpu_starts: {status: 'ranked'}, ...extra});

const compact = createProgressCompactor();
const events = [[1000, event('maximum', 0, 3069)], [20000, event('maximum', 20, 2_000_000)], [40000, event('maximum', 32, 3_653_054)],
  [41000, event('minimum', 32, 23012)], [60000, event('balanced', 29, 3_000_000)]];
const lines = events.map(([ms, row]) => JSON.stringify(compact(row, ms, {cpu: ms * 6})));
const verbose = JSON.stringify(events[1][1]);
for (const line of lines) assert(line.length <= 240, `compact line ${line.length} bytes: ${line}`);
assert(verbose.length > 8 * lines[1].length, `verbose ${verbose.length} vs compact ${lines[1].length} bytes`);
const second = JSON.parse(lines[1]);
assert.deepEqual(Object.keys(second), ['t', 'ph', 'cl', 'P', 'gap', 'inc', 'lb', 'n', 'nps', 'ev', 'act', 'run', 'cpu']);
assert.equal(second.ph, 'max');
assert.equal(second.nps, Math.round((2_000_000 - 3069) * 1000 / 19000));
assert.deepEqual(second.run, [20, 21, 22, 23, 24, 25]);
assert.equal(JSON.parse(lines[2]).done, 1);
assert.equal(JSON.parse(lines[3]).nps, undefined, 'nodes/s restarts with each phase');
assert.equal(JSON.parse(lines[4]).best, 24.89714);

const dir = mkdtempSync(join(tmpdir(), 'proof-digest-'));
const digest = (...args) => execFileSync(process.execPath, ['tools/proof_digest.mjs', ...args], {encoding: 'utf8'}).trimEnd().split('\n');
try {
  writeFileSync(join(dir, 'a.progress.jsonl'), lines.join('\n') + '\n');
  let out = digest(join(dir, 'a.progress.jsonl'));
  assert(out.length <= 10, out.join('\n'));
  assert.match(out[0], /no final result/);
  assert.match(out.join('\n'), /Max 0>32\/32 \(1-40s\)/);
  assert.match(out.join('\n'), /Max gap \(root floors\): 1s 16\.5286 > 20s 16\.5286 > 40s 0; closed/);
  assert.match(out.join('\n'), /latest \(5 samples\): t=60s Bal 29\/32 closed running \[29,30,31\]/);

  // A new-format sweep case log (oracle stderr) plus its report, found from the sweep dir and weapon id.
  const id = '18010000038', log = [`GPU starts {"status":"fallback","reason":"no adapter"}`];
  const fresh = createProgressCompactor();
  for (const [ms, row] of events) {
    log.push(`${id} bd ${row.category} at ${Math.round(ms / 1000)}s: ${row.tree_nodes} nodes, ${row.evaluated} full evaluations`);
    if (row.proof) log.push('Max proof ' + JSON.stringify(row.proof));
    log.push('Progress ' + JSON.stringify(fresh(row, ms)));
  }
  log.push(`${id} bd certified (61000 ms)`);
  writeFileSync(join(dir, `${id}-bd-1.log`), log.join('\n') + '\n');
  const phase = (name, ms, nodes) => ({phase: name, exhausted: true, elapsed_ms: ms, nodes,
    partitions: Array.from({length: partitions}, () => ({exhausted: true}))});
  writeFileSync(join(dir, `${id}-bd-1.json`), JSON.stringify([{full_budget_catalog: {certified: 1, open: 0, errors: 0,
    cases: [{id, request: {mode: 'bd'}, wall_ms: 61000, solver: {exhausted: true,
      phases: [phase('maximum', 40000, 3653054), phase('minimum', 1000, 23012), phase('balanced', 20000, 3176743)],
      pruning: {bound_errors: 2}}, witnesses: [{label: 'Max', loss: 24.89714, proof: 'Proven optimal'},
      {label: 'Min', loss: 54.37, proof: 'Best found'}]}]}}]));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({results: [{weapon: 'CI-19 Assault Rifle', id, mode: 'bd',
    log: `${id}-bd-1.log`, exit_code: 0}], active: []}));
  out = digest(dir, id);
  assert(out.length <= 10, out.join('\n'));
  assert.equal(out[0], `CI-19 Assault Rifle (${id}) bd: certified in 61.0s [${id}-bd-1.json, ${id}-bd-1.log]`);
  assert.equal(out[1], 'phases: Max 40.0s 3.65M nodes 32/32 closed | Min 1.0s 23.0k nodes 32/32 closed | Bal 20.0s 3.18M nodes 32/32 closed');
  assert.equal(out[2], 'results: Max 24.8971 certified | Min 54.37 Best found');
  assert.match(out.join('\n'), /GPU starts: fallback !! no adapter/);
  assert.equal(out.at(-1), 'errors: bound_errors 2');

  // An unfinished case: no certified line, empty report; a stall shows once no partition closed for 300 s.
  const stalled = createProgressCompactor();
  const open = [[0, 0, 0], [100000, 5, 1e6], [400000, 7, 4e6], [800000, 7, 9e6]].flatMap(([ms, closed, nodes]) => {
    const row = event('maximum', closed, nodes);
    return [`${id} bd maximum at ${ms / 1000}s: ${nodes} nodes, 9 full evaluations`, 'Progress ' + JSON.stringify(stalled(row, ms))];
  });
  writeFileSync(join(dir, `${id}-bd-2.log`), open.join('\n') + '\n');
  writeFileSync(join(dir, `${id}-bd-2.json`), '');
  out = digest(dir, id, '--mode', 'bd');
  assert(out.length <= 10, out.join('\n'));
  assert.match(out[0], /no final result \(running or interrupted; last sample 800s\)/);
  assert.match(out.join('\n'), /STALL\? no Max closure for 400s \(\+5\.00M nodes\)/);
  assert.match(out.at(-1), /18010000038-bd-2\.json empty or partial \(0 bytes\)/);
} finally {
  rmSync(dir, {recursive: true, force: true});
}
console.log(`proof digest ok: compact line ${lines[1].length} bytes vs verbose ${verbose.length} bytes`);
