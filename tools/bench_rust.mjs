// Rust solver benchmark (spec §9): run every benchmark case (--runs times, default once), with the checks, write
// one summary JSON and print it through tools/proof_digest.mjs. Node only; not shipped.
//
//   node tools/bench_rust.mjs [--cases data/rust_benchmarks.json] [--only <name,...>] [--data <dir>]
//        [--runtime <dir>] [--threads N] [--seconds 0] [--out <summary.json>] [--no-wait]
//        [--runs N] [--binary <exe>] [--baseline <summary.json>] [--solver-args "<flags>"]
//
// --runs N solves each case N times in turn (case 1 N times, then case 2, ...); wall_s and search_ms are the medians,
// runs[] keeps every run, spread gives min/max/SD wall time and the node range (flagged above ×1.15 and 0.5 s), and every run must give the same certificate (else the case is an error). --binary times
// another solver build (e.g. a frozen copy of an earlier milestone). --baseline compares each case's certificate with
// the same-named case of an earlier bench summary (label, proof, cost, loss, handling, build, tunes) and reports the
// first differences and the median wall-time ratio; a different certificate, or a case much slower (`slowdowns`), makes the run exit 1. Summaries carry the
// Lowest Recoil scoring version (RECOIL_SCORING), so a deliberate scoring change is named. --solver-args passes extra solver flags
// (space-separated, e.g. "--no-propose --frontier-cap 65536") for A/B measurements.
//
// A case's own `threads` wins over --threads: the one-core cases stand for the live site, which solves on one thread.
// Each case: export the model, solve with the Rust solver, replay every witness natively in JS (a row is
// *certified* only if the search closed and the replay is identical).
// Timing rule: one timed proof at a time on the machine. Before each case the harness waits until no other
// prove_weapon, run_sweep, oracle or `solver solve` process is running (--no-wait: warn and go on).
// Exit codes: 0 = every case certified with identical replays, 2 = some Best found, 1 = error or replay mismatch.
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {RECOIL_SCORING} from '../builder/saved-builds.js';
import {solveRust, exactOrdinaryResult} from './rust_solve.mjs';
import {fail, parseFlags, readJson, REPO, slowdowns, warnIfCpuBusy} from './proof_cli.mjs';
import {SHARED_SUPPRESSORS} from './timed_recoil.mjs';

const usage = `node tools/bench_rust.mjs [--cases <json>] [--only <name,...>] [--data <dir>] [--runtime <dir>]
  [--threads N] [--seconds 0] [--out <summary.json>] [--no-wait] [--runs N] [--binary <exe>]
  [--baseline <summary.json>] [--solver-args "<flags>"]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['no-wait'], defaults: {
  cases: join(REPO, 'data/rust_benchmarks.json'), only: undefined, data: undefined, runtime: undefined,
  threads: undefined, seconds: '0', out: undefined, runs: '1', binary: undefined,
  baseline: undefined, 'solver-args': undefined}});
const extraArgs = flags['solver-args']?.split(/\s+/).filter(Boolean) ?? [];
const runs = Number(flags.runs);
if (!Number.isInteger(runs) || runs < 1) fail('--runs must be a positive integer', usage);
const baseline = flags.baseline ? readJson(flags.baseline) : undefined;
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
// A max/min wall-time ratio above this (and over 0.5 s apart) flags the case: identical runs should agree, and a bimodal spread
// (2026-12-06: 7.5-15.3 s on AN-94 limited) was a solver timing race, not machine load.
const SPREAD_WARN = 1.15;
const spreadOf = timings => {
  const walls = timings.map(run => run.wall_s), nodes = timings.map(run => run.nodes);
  const mean = walls.reduce((sum, value) => sum + value, 0) / walls.length;
  const sd = Math.sqrt(walls.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (walls.length - 1));
  const ratio = Math.max(...walls) / Math.min(...walls);
  return {wall_min: Math.min(...walls), wall_max: Math.max(...walls), wall_sd: sd, ratio,
    nodes_min: Math.min(...nodes), nodes_max: Math.max(...nodes),
    warn: ratio > SPREAD_WARN && Math.max(...walls) - Math.min(...walls) > 0.5};
};
const spreadText = spread => `${spread.wall_min.toFixed(1)}-${spread.wall_max.toFixed(1)} s, SD ${spread.wall_sd.toFixed(2)} s, ` +
  `nodes ${spread.nodes_min}-${spread.nodes_max}` + (spread.warn ? `; WARNING spread ×${spread.ratio.toFixed(2)}: ` +
  'compare each run\'s nodes and wall_s in runs[] (a solver race or machine load)' : '');

const only = flags.only?.split(',').map(name => name.trim().toLowerCase());
const cases = readJson(flags.cases).cases.filter(row => !only || only.includes(row.name.toLowerCase()));
if (!cases.length) fail(`No benchmark cases${only ? ' named ' + flags.only : ''} in ${flags.cases}`, usage);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
const outFile = resolve(flags.out ?? join(REPO, '.scratch/rust/bench', `bench-${stamp}.json`));

/** Other proof processes on this machine (command lines), excluding this one. */
function otherProofs() {
  const pattern = /prove_weapon|run_sweep|native_oracle|rust(\.exe)?"?\s+solve/i;
  try {
    const text = process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe' or Name='python.exe' or Name='solver.exe'\" | " +
        'ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], {encoding: 'utf8'})
      : execFileSync('ps', ['-eo', 'pid=,args='], {encoding: 'utf8'}).split('\n')
        .filter(line => /(^|\/)(node|python3?|rust)$/.test(line.trim().split(/\s+/)[1] ?? '')).join('\n');
    return text.split(/\r?\n/).filter(line => pattern.test(line) && !line.includes('bench_rust')
      && !/Get-CimInstance|powershell/i.test(line) && Number(line.trim().split(' ')[0]) !== process.pid);
  } catch {
    return [];
  }
}

let warned = false;
async function waitForQuiet() {
  if (warned) return;  // --no-wait only warns: once, since each look takes about 2 s
  warned = Boolean(flags['no-wait']);
  for (let waited = 0; ; waited += 10) {
    const busy = otherProofs();
    if (!busy.length) return void await warnIfCpuBusy('the benchmark');
    if (flags['no-wait']) {
      console.error(`warning: another proof is running (timings not comparable): ${busy[0].slice(0, 120)}`);
      return;
    }
    if (waited % 60 === 0) console.error(`waiting: another proof is running: ${busy[0].slice(0, 120)}`);
    await new Promise(done => setTimeout(done, 10_000));
  }
}

const mountKey = row => (row.config ?? []).map(mount => mount.slotPath + '=' + mount.itemId).sort().join(',');

/** Certificate fields compared between runs and with a --baseline summary (results as the summary stores them). */
const certificate = results => JSON.stringify(results.map(({label, proof, cost, loss, handling, config, tunes}) =>
  [label, proof, cost, loss, handling, mountKey({config}), tunes ?? {}]));

/** The first differences between two certificates, readable. */
function certificateDifferences(before, after) {
  const differences = [];
  for (const label of new Set([...before, ...after].map(row => row.label))) {
    const a = before.find(row => row.label === label), b = after.find(row => row.label === label);
    if (!a || !b) {
      differences.push(`${label} ${a ? 'gone' : 'new'}`);
      continue;
    }
    if (mountKey(a) !== mountKey(b)) differences.push(`${label} build`);
    else if (JSON.stringify(a.tunes ?? {}) !== JSON.stringify(b.tunes ?? {})) differences.push(`${label} tunes`);
    for (const key of ['proof', 'cost', 'loss', 'handling']) if (!Object.is(a[key], b[key])) differences.push(`${label} ${key} ${a[key]} -> ${b[key]}`);
  }
  return differences.slice(0, 5);
}

const summary = {bench: 'rust', created: new Date().toISOString(), cases_file: resolve(flags.cases),
  git_head: spawnSync('git', ['rev-parse', 'HEAD'], {cwd: REPO, encoding: 'utf8'}).stdout?.trim(),
  threads: flags.threads ?? 'all', seconds: Number(flags.seconds), recoil_scoring: RECOIL_SCORING, runs,
  binary: flags.binary ? resolve(flags.binary) : null, solver_args: extraArgs, baseline: flags.baseline ? resolve(flags.baseline) : null, cases: []};
let worst = 0;
for (const bench of cases) {
  const {weights, ...request} = {...bench.request,  forbidden_item_ids: SHARED_SUPPRESSORS};
  const row = {name: bench.name, weapon: bench.weapon, mode: bench.mode, request: {weights, ...request}};
  const timings = [];
  try {
   const before = baseline?.cases?.find(other => other.name === bench.name);
   // A case that looks slower than the baseline is solved up to twice more: only one that stays slow counts.
   for (let attempt = 0; attempt < runs || attempt < 3 && before?.results && slowdowns(before, timings).length; attempt++) {
    await waitForQuiet();
    const started = performance.now();
    const out = await solveRust({weapon: bench.weapon, mode: bench.mode, weights, request, seconds: Number(flags.seconds),
      data: flags.data, runtime: flags.runtime, threads: bench.threads ?? flags.threads, stopOnSigint: true, extraArgs,
      ...(flags.binary ? {binary: resolve(flags.binary)} : {})});
    const result = exactOrdinaryResult(out, {weights});
    const wall = (performance.now() - started) / 1000;
    const results = result.results.map(({label, proof, cost, loss, handling, config, tunes, replay}) =>
      ({label, proof, cost, loss, handling, config, tunes, replay}));
    timings.push({wall_s: wall, search_ms: out.stats.elapsed_ms, prepare_ms: Math.round(out.stats.prepare_ms), nodes: out.stats.nodes, exit: out.exit,
      frontier_peak: out.frontier.peak, certificate: certificate(results)});
    if (attempt > 0) {
      if (timings[attempt].certificate !== timings[0].certificate) throw new Error(`run ${attempt + 1} certificate differs from run 1`);
      worst = out.exit === 1 ? 1 : worst === 1 ? 1 : Math.max(worst, out.exit);
      continue;
    }
    Object.assign(row, {wall_s: wall, search_ms: out.stats.elapsed_ms,
      prepare_ms: Math.round(out.stats.prepare_ms), export_ms: out.export_ms, certified: out.exit === 0, exit: out.exit,
      replay_ok: out.replay_ok, labels: result.solver.labels, nodes: out.stats.nodes, threads: out.stats.threads,
      frontier_peak: out.frontier.peak, stamp: out.stamp,
      phases: result.solver.phases.map(phase => ({phase: phase.phase, ms: phase.elapsed_ms, nodes: phase.nodes,
        exhausted: phase.exhausted, gap: phase.gap})),
      results});
    worst = out.exit === 1 ? 1 : worst === 1 ? 1 : Math.max(worst, out.exit);
   }
    if (runs > 1) {
      Object.assign(row, {wall_s: median(timings.map(run => run.wall_s)), search_ms: median(timings.map(run => run.search_ms)),
        spread: spreadOf(timings), runs: timings.map(({certificate: _, ...run}) => run)});
    }
    if (baseline) {
      if (!before?.results) row.baseline = {status: 'missing'};
      else {
        const same = certificate(before.results) === certificate(row.results);
        row.baseline = {status: same ? 'identical' : 'different', wall_s: before.wall_s, search_ms: before.search_ms,
          wall_ratio: row.wall_s / before.wall_s, search_ratio: row.search_ms / before.search_ms,
          slower: slowdowns(before, timings),
          ...(same ? {} : {differences: certificateDifferences(before.results, row.results)})};
        if (!same || row.baseline.slower.length) worst = 1;
      }
    }
  } catch (error) {
    Object.assign(row, {wall_s: timings.reduce((sum, run) => sum + run.wall_s, 0), error: String(error.message ?? error).slice(0, 500), exit: 1});
    worst = 1;
  }
  summary.cases.push(row);
  console.error(`${bench.name}: ${row.error ? 'error' : row.certified ? 'certified' : 'Best found'} in ${row.wall_s.toFixed(1)} s` +
    (runs > 1 ? ` (median of ${runs}` + (row.spread ? `; ${spreadText(row.spread)}` : '') + ')' : '') + (row.baseline ? `, baseline ${row.baseline.status}` + (row.baseline.search_ratio ? ` (search ×${row.baseline.search_ratio.toFixed(2)})` : '') : '') +
    (row.baseline?.slower?.length ? `, TOO SLOW: ${row.baseline.slower.join(', ')}` : '') +
    (row.baseline?.differences ? `: ${row.baseline.differences.join('; ')}` : ''));
}
summary.exit = worst;
mkdirSync(dirname(outFile), {recursive: true});
writeFileSync(outFile, JSON.stringify(summary, null, 2));
if (summary.cases.some(row => row.baseline?.status === 'different')) {
  const before = baseline.recoil_scoring ?? 'not recorded';
  console.log(before === RECOIL_SCORING ? `certificates differ under the same Lowest Recoil scoring (${before}): suspect the solver or the data`
    : `Lowest Recoil scoring changed: baseline ${before}, now ${RECOIL_SCORING}. That can explain differences in recoil cases`);
}
const digest = spawnSync(process.execPath, [join(REPO, 'tools/proof_digest.mjs'), outFile], {encoding: 'utf8'});
process.stdout.write(digest.stdout || digest.stderr);
console.log(`summary ${outFile}`);
process.exitCode = worst;
