// Run the Rust solver on one weapon and check its witnesses (spec §9). Node only; not shipped.
//
//   node tools/rust_solve.mjs --weapon <id> [--mode bd] [--weights '{"pattern":0.5,"camera":0,"kick":0.5}']
//        [--request '{"fixed":[...],"forbidden_item_ids":[...],"stat_limits":{"adsTime":300},"minimum_stats":{"handling":40},
//          "pattern_reduction_percent":10}'] [--seconds 0] [--threads N] [--checkpoint <file>] [--resume <file>]
//        [--out <json>] [--model <json>] [--data <dir>] [--runtime <dir>] [--binary <exe>] [--progress]
//
// Exports the model (or reads --model), runs `solver solve --stdin` (spec §8: model and request on stdin,
// compact progress lines and the result on stdout, logs on stderr), then replays every witness natively in
// JavaScript (presets.recoil raw + objectives on the resolved build) and compares loss, handling and price bit
// for bit. A result keeps the *certified* label only when the search finished and its replay is identical;
// otherwise it is *Best found*, and a replay mismatch is reported as a bug (exit 1).
// Interruption: --seconds, or Ctrl+C (the first one asks the solver to stop; it answers with every phase's best
// build as Best found and its gap; a second one kills it). With --checkpoint the stopped search is saved, and
// --resume <file> continues it to the same certificates; the solver refuses a checkpoint of another model,
// request or decision order.
// Exit codes: 0 = every phase certified, 2 = Best found, 1 = error or replay mismatch.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, join, resolve as resolvePath} from 'node:path';
import {exportModel} from './export_rust_model.mjs';
import {exactOrdinaryResult, phaseOf, prepareSolve, replayRow, solveAndCheck} from './rust_core.mjs';

// Moved to the host-neutral core (2026-12-08); re-exported for existing callers.
export {exactOrdinaryResult, replayRow};
import {rustScratch, fail, loadRuntime, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';

const usage = 'node tools/rust_solve.mjs --weapon <id> [--mode bd] [--weights <json>] [--request <json>] [--seconds 0] ' +
  '[--threads N] [--checkpoint <file>] [--resume <file>] [--out <json>] [--model <json>] [--data <dir>] [--runtime <dir>] ' +
  '[--binary <exe>] [--progress]';
/** DF_RUST_BINARY: another build, for tools and tests that take no --binary (`verify_rust` on the lean solver). */
export const DEFAULT_BINARY = process.env.DF_RUST_BINARY ?? join(REPO, 'solver/target/release', process.platform === 'win32' ? 'solver.exe' : 'solver');

/** Diagnostics asked for through ACCEL_* variables show in every tool that solves. */
const LOG = Object.keys(process.env).some(key => key.startsWith('ACCEL_') && key !== 'ACCEL_SCRATCH') ? chunk => process.stderr.write(chunk) : undefined;

/** With RECORD_QUESTIONS=<directory>: keep what a solver is asked, for `tools/replay_questions.mjs`. */
function record(directory, {model, request}) {
  const name = text => createHash('sha256').update(text).digest('hex').slice(0, 20), at = name(model);
  mkdirSync(join(directory, 'models'), {recursive: true});
  if (!existsSync(join(directory, 'models', at + '.json'))) writeFileSync(join(directory, 'models', at + '.json'), model);
  writeFileSync(join(directory, name(model + request) + '.json'), JSON.stringify({model: at, request: JSON.parse(request)}));
}

/** Run `solver solve --stdin`: progress lines go to onProgress as they arrive, the last line is the result.
 * With stopOnSigint, the first SIGINT asks the solver to stop (it answers with Best found results), a second kills it. */
export function runSolver(binary, args, input, {onProgress, onLog = LOG, stopOnSigint = false, signal} = {}) {
  if (!existsSync(binary)) throw new Error(`No solver binary at ${resolvePath(binary)}`);
  if (process.env.RECORD_QUESTIONS) record(process.env.RECORD_QUESTIONS, input);
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    let pending = '', result, stderr = '', interrupts = 0;
    const stop = () => {
      if (child.exitCode === null && !child.stdin.destroyed) child.stdin.write('{"cmd":"stop"}\n');
    };
    const sigint = () => {
      if (++interrupts > 1) child.kill();
      else stop();
    };
    if (stopOnSigint) process.on('SIGINT', sigint);
    // An aborted `signal` asks for the same graceful stop as the first Ctrl+C (the local Workshop's Stop button).
    if (signal?.aborted) queueMicrotask(stop);
    else signal?.addEventListener('abort', stop, {once: true});
    child.stdin.on('error', () => {});
    child.stdin.write(input.model + '\n' + input.request + '\n');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      pending += chunk;
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        if (!line) continue;
        const row = JSON.parse(line);
        if (row.solver === 'rust') result = row;
        else if (row.found) continue; // for hosts without a graceful stop (wasm-solver.mjs)
        else onProgress?.(row);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-20000);
      onLog?.(chunk);
    });
    child.on('error', reject);
    child.on('close', status => {
      if (stopOnSigint) process.off('SIGINT', sigint);
      signal?.removeEventListener('abort', stop);
      if (pending.trim()) {
        const row = JSON.parse(pending.trim());
        if (row.solver === 'rust') result = row;
      }
      if ((status !== 0 && status !== 2) || !result) reject(new Error(`solver exited ${status}: ${stderr.trim().split('\n').slice(-5).join('\n')}`));
      else resolve(result);
    });
  });
}

/** Solve and replay one weapon. `inline` ({pack, shop, prices, dataVersion, modules}) solves a pack the caller holds
 * instead of one from the export in `data`; `log` gets the solver's stderr; aborting `signal` stops the search gracefully (Best found rows, gaps). */
export async function solveRust({weapon, mode = 'bd', weights = {pattern: 0.5, camera: 0, kick: 0.5}, request = {},
  seconds = 0, model: modelFile, data, runtime, binary = DEFAULT_BINARY, progress = false, extraArgs = [], threads,
  checkpoint, resume, onProgress, progressSeconds = 2, stopOnSigint = false, inline, signal, quick = false, allRound = false, auto = false, log, ...unknown}) {
  // `onLog` for `log` once made a solver's fault counter read 0 on every build (2026-12-30).
  if (Object.keys(unknown).length) throw new Error(`solveRust has no option ${Object.keys(unknown).join(', ')}`);
  if (!existsSync(binary)) throw new Error(`No solver binary at ${binary}; run: cargo build --release --manifest-path solver/Cargo.toml`);
  const started = performance.now();
  let pack, shop, prices, modules, model;
  if (modelFile) {
    model = readFileSync(modelFile, 'utf8');
    ({modules} = await loadRuntime(runtime));
    ({pack, shop, prices} = loadWeapon(data, weapon));
  } else {
    const exported = await exportModel({weapon, mode, data, runtime, request, inline});
    ({pack, shop, prices, modules} = exported);
    modelFile = rustScratch('models', `${weapon}-${mode}-${exported.model.stamp.data_hash}` +
      (Object.keys(request).length ? '-request' : '') + '.json');
    mkdirSync(dirname(modelFile), {recursive: true});
    // The solver gets this text, not the file: parallel solves of one weapon write the same file.
    model = JSON.stringify(exported.model);
    writeFileSync(modelFile, model);
  }
  const exportMs = performance.now() - started;
  const {solverRequest, patternConstraint, limits, minimums, objective, stock, fixed} = prepareSolve({pack, mode, weights, request, modules});
  const args = ['solve', '--stdin', '--seconds', String(seconds), ...extraArgs];
  if (threads) args.push('--threads', String(threads));
  if (checkpoint) args.push('--checkpoint', checkpoint);
  if (resume) args.push('--resume', resume);
  if (progress || onProgress) args.push('--progress', '--progress-seconds', String(progressSeconds));
  const onLog = log ?? (progress ? chunk => process.stderr.write(chunk) : undefined);
  const report = onProgress ?? (progress ? row => console.error(JSON.stringify(row)) : undefined);
  let wallMs;
  const solve = async (request, limit, isQuick) => {
    const solveStarted = performance.now();
    args[args.indexOf('--seconds') + 1] = String(limit);
    // A checkpoint belongs to the first search.
    const own = isQuick ? args.filter((arg, i) => !['--checkpoint', '--resume'].some(flag => arg === flag || args[i - 1] === flag)) : args;
    const out = await runSolver(binary, own, {model, request: JSON.stringify(request)}, {onLog, stopOnSigint, signal,
      onProgress: report && (line => report({...line, ...phaseOf(isQuick, line)}))});
    wallMs ??= Math.round(performance.now() - solveStarted);
    return out;
  };
  const out = await solveAndCheck({solve, quick, allRound, auto, seconds, signal, pack, mode, weights, modules, shop, prices, solverRequest,
    limits, minimums, patternConstraint, objective, stock, fixed});
  out.solve_wall_ms = wallMs;
  out.export_ms = Math.round(exportMs);
  out.model_file = modelFile;
  return out;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/rust_solve.mjs')) {
  const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: undefined, mode: 'bd', weights: undefined,
    request: undefined, seconds: '0', out: undefined, model: undefined, data: undefined, runtime: undefined,
    binary: DEFAULT_BINARY, threads: undefined, checkpoint: undefined, resume: undefined}, booleans: ['progress']});
  if (!flags.weapon) fail('Missing --weapon <id>', usage);
  // The catalog's name, so reports never name a weapon from memory (2026-12-07: 18010000001 was called M7; it is M4A1).
  const {name} = loadWeapon(flags.data, flags.weapon);
  console.log(`${name} (${flags.weapon}) ${flags.mode}`);
  const out = await solveRust({weapon: flags.weapon, mode: flags.mode,
    weights: flags.weights ? JSON.parse(flags.weights) : undefined, request: flags.request ? JSON.parse(flags.request) : {},
    seconds: Number(flags.seconds), model: flags.model, data: flags.data, runtime: flags.runtime, binary: flags.binary,
    progress: Boolean(flags.progress), threads: flags.threads, checkpoint: flags.checkpoint, resume: flags.resume,
    stopOnSigint: true});
  if (flags.out) {
    mkdirSync(dirname(resolvePath(flags.out)), {recursive: true});
    writeFileSync(flags.out, JSON.stringify(out, null, 2));
  }
  for (const r of out.results) {
    const scored = r.objective_values ? `objective ${JSON.stringify(r.objective_values)} score ${r.score}` : `loss ${r.loss} handling ${r.handling}`;
    console.log(`${r.label.padEnd(9)} ${r.status.padEnd(10)} cost ${r.cost} ${scored} replay ` +
      (r.replay === 'identical' ? 'identical' : JSON.stringify(r.replay)));
  }
  const gaps = out.phases.filter(phase => !phase.proven && phase.gap !== null).map(phase => `${phase.phase} gap ${phase.gap}`);
  console.log(`nodes ${out.stats.nodes}, ${out.stats.elapsed_ms} ms search, export ${out.export_ms} ms; ` +
    (out.exit === 0 ? 'all certified' : out.exit === 2 ? `Best found${out.interrupted ? ' (interrupted)' : ''}` : 'REPLAY MISMATCH') +
    (gaps.length ? `; ${gaps.join(', ')}` : '') + (out.checkpoint ? `; checkpoint ${out.checkpoint}` : ''));
  process.exitCode = out.exit;
}
