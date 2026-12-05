// Run one whole staged Exact ordinary proof (Max, Min, Balanced) through runExactOrdinaryNodePool, as a sweep case does.
//
//   node tools/prove_weapon.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]
//        [--workers 6] [--jobs 32] [--gpu] [--start-report <oracle json>] [--seconds 0] [--progress <file>]
//        [--progress-seconds 20] [--priority <name>] [--request <json>] [--out <json>]
//
// --code     code tree to prove with (default: this checkout; see tools/snapshot_code.mjs for a frozen or older tree)
// --data     export data dir with catalog.json + weapons/ (default .scratch/score-speed-export/data)
// --runtime  calibration runtime (default .scratch/calibration-check of this checkout)
// --gpu      WebGPU ordinary start ranking (the sweep default; needs .scratch/node-gpu-benchmark under the code root)
// --start-report  oracle/sweep report whose certified witnesses become ordinary starts, as run_sweep.py does
// --seconds  time limit, 0 = until certified
// --progress append one compact JSON progress line (tools/proof_progress_line.mjs keys, about 200 bytes) at most
//            every --progress-seconds (default 20 s), with the process CPU time so far (cpu, ms, all threads) for
//            core-use estimates; detailed counters are only in --out. Summarize with tools/proof_digest.mjs
// --priority os.constants.priority name without PRIORITY_ (default above_normal; normal to opt out), set before
//            proving so old and new code trees run alike; the pool also reads DF_PROOF_PRIORITY
//            (on Windows a windowless process otherwise runs on efficiency cores only)
// --request  JSON object merged into the request (stat limits, locks)
// Writes {weaponId, weapon, mode, code, request, wall_s, certified, proven, phases, result} to --out (or stdout);
// request is the merged request, so tools/compare_proofs.mjs can refuse to compare proofs of different problems;
// phases[].worker_use = {busy_ms, cpu_ms, idle_ms} summed over workers (cpu < busy: runnable but not scheduled).
// Compare two outputs with tools/compare_proofs.mjs.
import {appendFileSync, writeFileSync} from 'node:fs';
import {constants, getPriority, setPriority} from 'node:os';
import {resolve} from 'node:path';
import {createProgressCompactor} from './proof_progress_line.mjs';
import {baseRequest, codeImport, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = `node tools/prove_weapon.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]
  [--workers 6] [--jobs 32] [--gpu] [--start-report <json>] [--seconds 0] [--progress <file>] [--progress-seconds 20]
  [--priority <name>] [--request <json>] [--out <json>]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['gpu'], defaults: {weapon: undefined, mode: 'bd',
  code: REPO, data: undefined, runtime: undefined, workers: '6', jobs: '32', 'start-report': undefined, seconds: '0',
  progress: undefined, 'progress-seconds': '20', priority: 'above_normal', request: '{}', out: undefined}});
const workers = Number(flags.workers), jobs = Number(flags.jobs), seconds = Number(flags.seconds);
if (!(workers >= 1 && jobs >= 1 && seconds >= 0)) fail('--workers/--jobs must be >= 1 and --seconds >= 0', usage);

if (flags.priority) {
  const value = constants.priority['PRIORITY_' + flags.priority.toUpperCase()];
  if (value === undefined) fail(`Unknown --priority ${flags.priority}`, usage);
  setPriority(value);
  process.env.DF_PROOF_PRIORITY = flags.priority;
}

const {name, pack, shop, prices, data} = loadWeapon(flags.data, flags.weapon);
const {modules, runtimeUrl} = await loadRuntime(flags.runtime);
const code = resolve(flags.code);
const {runExactOrdinaryNodePool} = await codeImport(code, 'tools/exact_ordinary_node_pool.mjs');
const request = {...baseRequest(flags.mode, flags.weapon, shop), search_method: 'exact_ordinary_staged',
  time_limit_seconds: seconds, hardware_acceleration: false, ...JSON.parse(flags.request)};

let ordinary_starts;
if (flags['start-report']) {
  ordinary_starts = readJson(flags['start-report']).at(-1).full_budget_catalog.cases
    .find(row => row.id === flags.weapon && row.request.mode === flags.mode)?.witnesses;
  if (!ordinary_starts?.length) fail(`Start report ${flags['start-report']} has no witnesses for ${flags.weapon} ${flags.mode}`);
}

console.error(`Proving ${name} (${flags.weapon}) ${flags.mode} | code ${code} | data ${data} | ${workers} workers, ` +
  `${jobs} jobs, gpu ${flags.gpu ? 'on' : 'off'}, ${seconds ? seconds + ' s limit' : 'no time limit'}, priority ${getPriority()}` +
  (ordinary_starts ? `, ${ordinary_starts.length} start witnesses` : ''));
const t0 = Date.now();
let lastLog = 0, lastDone;
const progressMs = Number(flags['progress-seconds']) * 1000;
const compact = createProgressCompactor();
const onProgress = flags.progress ? event => {
  const now = Date.now();
  if (event.phase_complete ? lastDone === event.category : now - lastLog < progressMs) return;
  lastLog = now;
  if (event.phase_complete) lastDone = event.category;
  const {user, system} = process.cpuUsage();
  appendFileSync(flags.progress, JSON.stringify(compact(event, now - t0, {cpu: Math.round((user + system) / 1000)})) + '\n');
} : undefined;

const result = await runExactOrdinaryNodePool({pack, shop, prices, request, ...(ordinary_starts ? {ordinary_starts} : {}),
  ...(onProgress ? {onProgress} : {})}, modules, runtimeUrl, {staged: true, jobs, workers, gpuStarts: Boolean(flags.gpu)});
const summary = {weaponId: flags.weapon, weapon: name, mode: flags.mode, code, request, wall_s: (Date.now() - t0) / 1000,
  certified: result.solver?.exhausted === true, proven: result.solver?.proven,  // certified = every phase exhausted (oracle rule)
  phases: result.solver?.phases?.map(phase => ({phase: phase.phase, ms: Math.round(phase.elapsed_ms), nodes: phase.nodes,
    evaluated: phase.evaluated, worker_use: phase.worker_use})), result};
const text = JSON.stringify(summary);
if (flags.out) writeFileSync(flags.out, text + '\n');
else console.log(text);
console.error(`${summary.certified ? 'certified' : 'Best found (not certified)'} in ${summary.wall_s} s` +
  (summary.phases ? ' | ' + summary.phases.map(phase => `${phase.phase} ${phase.ms} ms ${phase.nodes} nodes`).join(', ') : ''));
