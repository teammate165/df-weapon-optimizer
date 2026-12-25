// Run one whole proof (Max, Min, Balanced; Operations: Max and its alternates) with the Rust solver (solver/; spec §8), as a sweep case does,
// through tools/rust_solve.mjs of the --code tree with that tree's solver/target/release binary (or --binary).
//
//   node tools/prove_weapon.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]
//        [--seconds 0] [--threads N] [--checkpoint <file>] [--resume <file>] [--binary <exe>]
//        [--progress <file>] [--progress-seconds 20] [--request <json>] [--out <json>]
//
// --code     code tree to prove with (default: this checkout; see tools/snapshot_code.mjs for a frozen or older tree)
// --data     export data dir with catalog.json + weapons/ (default .scratch/github-pages-site/data)
// --runtime  calibration runtime (default .scratch/calibration-check of this checkout)
// --seconds  time limit, 0 = until certified
// --threads  solver threads (default: every logical CPU); --checkpoint saves the search if it stops early
//            (--seconds or Ctrl+C), --resume continues one
// --progress append the solver's own progress lines (search::progress_line keys) every --progress-seconds
// --request  JSON object merged into the request (stat limits, locks); weights: request.weights, else the preset default
// --solver rust  accepted for old command lines; it is the only solver (Node Exact ordinary retired 2026-12-21)
// Writes {weaponId, weapon, mode, code, request, solver, wall_s, certified, proven, labels, stamp, phases, result} to
// --out (or stdout); request is the merged request, so tools/compare_proofs.mjs can refuse to compare proofs of
// different problems. Every witness is replayed natively in JS.
// Exit code 0 = every phase certified, 2 = Best found, 1 = error (as rust_solve.mjs).
import {appendFileSync, existsSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {baseRequest, codeImport, fail, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';

const usage = `node tools/prove_weapon.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]
  [--seconds 0] [--threads N] [--checkpoint <file>] [--resume <file>] [--binary <exe>]
  [--progress <file>] [--progress-seconds 20] [--request <json>] [--out <json>]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: undefined, mode: 'bd',
  code: REPO, data: undefined, runtime: undefined, seconds: '0', progress: undefined, 'progress-seconds': '20',
  request: '{}', out: undefined, solver: 'rust', threads: undefined, checkpoint: undefined, resume: undefined,
  binary: undefined}});
const seconds = Number(flags.seconds);
if (!(seconds >= 0)) fail('--seconds must be >= 0', usage);
if (flags.solver !== 'rust') fail(`--solver ${flags.solver}: Node Exact ordinary was retired; the Rust solver is the only one`, usage);

const {name, shop, data} = loadWeapon(flags.data, flags.weapon);
const code = resolve(flags.code);
await proveRust();
process.exit(process.exitCode ?? 0);

/** One Rust solve with native replay, written in this tool's --out schema. */
async function proveRust() {
  const {solveRust, exactOrdinaryResult} = await codeImport(code, 'tools/rust_solve.mjs');
  const {defaultRecoilWeights} = await codeImport(code, 'builder/optimizer_weights.mjs');
  const request = {...baseRequest(flags.mode, flags.weapon, shop), search_method: 'rust', time_limit_seconds: seconds,
    ...JSON.parse(flags.request)};
  const weights = request.weights ?? {...defaultRecoilWeights};
  // The front door takes the constraint keys; weapon, mode and the search knobs are its own arguments.
  const {weapon_id, mode, search_method, time_limit_seconds, weights: _weights, ...constraints} = request;
  const binary = flags.binary ?? join(code, 'solver/target/release', process.platform === 'win32' ? 'solver.exe' : 'solver');
  console.error(`Proving ${name} (${flags.weapon}) ${flags.mode} | rust | code ${code} | data ${data} | ` +
    `${flags.threads ?? 'all'} threads, ${seconds ? seconds + ' s limit' : 'no time limit'}` +
    (flags.resume ? `, resuming ${flags.resume}` : ''));
  // A bare --code tree has no gitignored inputs: use this checkout's calculator and the data already loaded.
  const own = path => existsSync(join(code, path)) ? undefined : join(REPO, path);
  const runtime = flags.runtime ?? own('.scratch/calibration-check');
  const t0 = Date.now();
  const onProgress = flags.progress ? row => appendFileSync(flags.progress, JSON.stringify(row) + '\n') : undefined;
  let out;
  try {
    out = await solveRust({weapon: flags.weapon, mode: flags.mode, weights, request: constraints, seconds,
      data: flags.data ?? (existsSync(join(code, '.scratch/github-pages-site/data')) ? undefined : data), runtime, binary, threads: flags.threads, checkpoint: flags.checkpoint,
      resume: flags.resume, onProgress, progressSeconds: Number(flags['progress-seconds']), stopOnSigint: true});
  } catch (error) {
    console.error(`error: ${error.message ?? error}`);
    process.exitCode = 1;
    return;
  }
  const result = exactOrdinaryResult(out, {weights});
  const summary = {weaponId: flags.weapon, weapon: name, mode: flags.mode, code, request, solver: 'rust',
    wall_s: (Date.now() - t0) / 1000, certified: result.solver.exhausted, proven: result.solver.proven,
    labels: result.solver.labels, stamp: out.stamp,
    phases: result.solver.phases.map(phase => ({phase: phase.phase, ms: phase.elapsed_ms, nodes: phase.nodes,
      exhausted: phase.exhausted, gap: phase.gap})), result};
  const text = JSON.stringify(summary);
  if (flags.out) writeFileSync(flags.out, text + '\n');
  else console.log(text);
  const open = summary.phases.filter(phase => !phase.exhausted && phase.gap !== null).map(phase => `${phase.phase} gap ${phase.gap}`);
  console.error(`${summary.certified ? 'certified' : out.exit === 1 ? 'REPLAY MISMATCH (not certified)' : 'Best found (not certified)'} ` +
    `in ${summary.wall_s} s | ${summary.phases.map(phase => `${phase.phase} ${phase.ms} ms ${phase.nodes} nodes`).join(', ')}` +
    (open.length ? ` | ${open.join(', ')}` : '') + (out.checkpoint ? ` | checkpoint ${out.checkpoint}` : ''));
  process.exitCode = out.exit;
}
