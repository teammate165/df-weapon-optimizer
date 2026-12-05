// Accelerated solver benchmark (spec §9): run every benchmark case once, with the checks, write one summary JSON and
// print it through tools/proof_digest.mjs. Node only; not shipped.
//
//   node tools/bench_accelerated.mjs [--cases data/accelerated_benchmarks.json] [--only <name,...>] [--data <dir>]
//        [--runtime <dir>] [--threads N] [--seconds 0] [--reference <dir>] [--out <summary.json>] [--no-wait]
//
// Each case: export the model, solve with the Accelerated solver, replay every witness natively in JS (a row is
// *certified* only if the search closed and the replay is identical), and compare its certificate with the case's
// Node reference (prove_weapon --out of the same request, in --reference; default
// .scratch/solver-rebuild/research/01-evidence when present). References are reported, not a gate (spec §9).
// Timing rule: one timed proof at a time on the machine. Before each case the harness waits until no other
// prove_weapon, run_sweep, oracle or `accelerated solve` process is running (--no-wait: warn and go on).
// Exit codes: 0 = every case certified with identical replays, 2 = some Best found, 1 = error or replay mismatch.
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {solveAccelerated, exactOrdinaryResult} from './accelerated_solve.mjs';
import {fail, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = `node tools/bench_accelerated.mjs [--cases <json>] [--only <name,...>] [--data <dir>] [--runtime <dir>]
  [--threads N] [--seconds 0] [--reference <dir>] [--out <summary.json>] [--no-wait]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['no-wait'], defaults: {
  cases: join(REPO, 'data/accelerated_benchmarks.json'), only: undefined, data: undefined, runtime: undefined,
  threads: undefined, seconds: '0', reference: undefined, out: undefined}});

const defaultReference = join(REPO, '.scratch/solver-rebuild/research/01-evidence');
const referenceDir = flags.reference ?? (existsSync(defaultReference) ? defaultReference : undefined);
const only = flags.only?.split(',').map(name => name.trim().toLowerCase());
const cases = readJson(flags.cases).cases.filter(row => !only || only.includes(row.name.toLowerCase()));
if (!cases.length) fail(`No benchmark cases${only ? ' named ' + flags.only : ''} in ${flags.cases}`, usage);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
const outFile = resolve(flags.out ?? join(REPO, '.scratch/accelerated/bench', `bench-${stamp}.json`));

/** Other proof processes on this machine (command lines), excluding this one. */
function otherProofs() {
  const pattern = /prove_weapon|run_sweep|exact_ordinary_native_oracle|accelerated(\.exe)?"?\s+solve/i;
  try {
    const text = process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe' or Name='python.exe' or Name='accelerated.exe'\" | " +
        'ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], {encoding: 'utf8'})
      : execFileSync('ps', ['-eo', 'pid=,args='], {encoding: 'utf8'}).split('\n')
        .filter(line => /(^|\/)(node|python3?|accelerated)$/.test(line.trim().split(/\s+/)[1] ?? '')).join('\n');
    return text.split(/\r?\n/).filter(line => pattern.test(line) && !line.includes('bench_accelerated')
      && !/Get-CimInstance|powershell/i.test(line) && Number(line.trim().split(' ')[0]) !== process.pid);
  } catch {
    return [];
  }
}

async function waitForQuiet() {
  for (let waited = 0; ; waited += 10) {
    const busy = otherProofs();
    if (!busy.length) return;
    if (flags['no-wait']) {
      console.error(`warning: another proof is running (timings not comparable): ${busy[0].slice(0, 120)}`);
      return;
    }
    if (waited % 60 === 0) console.error(`waiting: another proof is running: ${busy[0].slice(0, 120)}`);
    await new Promise(done => setTimeout(done, 10_000));
  }
}

const mountKey = row => (row.config ?? []).map(mount => mount.slotPath + '=' + mount.itemId).sort().join(',');

/** Certificate comparison with a Node reference: label, proof, cost, loss, handling, build, and the tunes of the
 * controls the Accelerated row lists (it omits controls that write nothing scored). */
function compareReference(rows, file) {
  if (!file) return {status: 'none'};
  if (!existsSync(file)) return {status: 'missing', file};
  const reference = readJson(file).result.results;
  const differences = [];
  for (const label of new Set([...rows, ...reference].map(row => row.label))) {
    const a = rows.find(row => row.label === label), b = reference.find(row => row.label === label);
    if (!a || !b) {
      differences.push(`${label}: only in ${a ? 'Accelerated' : 'reference'}`);
      continue;
    }
    for (const key of ['proof', 'cost', 'loss', 'handling']) if (!Object.is(a[key], b[key])) differences.push(`${label} ${key} ${a[key]} vs ${b[key]}`);
    if (mountKey(a) !== mountKey(b)) differences.push(`${label} build differs`);
    for (const [path, controls] of Object.entries(a.tunes ?? {})) {
      for (const [id, value] of Object.entries(controls)) {
        if (!Object.is(b.tunes?.[path]?.[id], value)) differences.push(`${label} tune ${path} ${id} ${value} vs ${b.tunes?.[path]?.[id]}`);
      }
    }
  }
  return {status: differences.length ? 'different' : 'identical', file, differences: differences.slice(0, 10)};
}

const summary = {bench: 'accelerated', created: new Date().toISOString(), cases_file: resolve(flags.cases),
  git_head: spawnSync('git', ['rev-parse', 'HEAD'], {cwd: REPO, encoding: 'utf8'}).stdout?.trim(),
  threads: flags.threads ?? 'all', seconds: Number(flags.seconds), reference_dir: referenceDir ?? null, cases: []};
let worst = 0;
for (const bench of cases) {
  await waitForQuiet();
  const {weights, ...request} = bench.request ?? {};
  const started = performance.now();
  const row = {name: bench.name, weapon: bench.weapon, mode: bench.mode, request: bench.request};
  try {
    const out = await solveAccelerated({weapon: bench.weapon, mode: bench.mode, weights, request, seconds: Number(flags.seconds),
      data: flags.data, runtime: flags.runtime, threads: flags.threads, stopOnSigint: true});
    const result = exactOrdinaryResult(out, {weights});
    Object.assign(row, {wall_s: (performance.now() - started) / 1000, search_ms: out.stats.elapsed_ms,
      prepare_ms: Math.round(out.stats.prepare_ms), export_ms: out.export_ms, certified: out.exit === 0, exit: out.exit,
      replay_ok: out.replay_ok, labels: result.solver.labels, nodes: out.stats.nodes, threads: out.stats.threads,
      frontier_peak: out.frontier.peak, stamp: out.stamp,
      phases: result.solver.phases.map(phase => ({phase: phase.phase, ms: phase.elapsed_ms, nodes: phase.nodes,
        exhausted: phase.exhausted, gap: phase.gap})),
      results: result.results.map(({label, proof, cost, loss, handling, config, tunes, replay}) =>
        ({label, proof, cost, loss, handling, config, tunes, replay})),
      reference: compareReference(result.results, bench.reference && referenceDir ? join(referenceDir, bench.reference) : undefined)});
    worst = out.exit === 1 ? 1 : worst === 1 ? 1 : Math.max(worst, out.exit);
  } catch (error) {
    Object.assign(row, {wall_s: (performance.now() - started) / 1000, error: String(error.message ?? error).slice(0, 500), exit: 1});
    worst = 1;
  }
  summary.cases.push(row);
  console.error(`${bench.name}: ${row.error ? 'error' : row.certified ? 'certified' : 'Best found'} in ${row.wall_s.toFixed(1)} s` +
    (row.reference ? `, reference ${row.reference.status}` : ''));
}
summary.exit = worst;
mkdirSync(dirname(outFile), {recursive: true});
writeFileSync(outFile, JSON.stringify(summary, null, 2));
const digest = spawnSync(process.execPath, [join(REPO, 'tools/proof_digest.mjs'), outFile], {encoding: 'utf8'});
process.stdout.write(digest.stdout || digest.stderr);
console.log(`summary ${outFile}`);
process.exitCode = worst;
