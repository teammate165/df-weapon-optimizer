// Run the Accelerated solver on one weapon and check its witnesses (spec §9). Node only; not shipped.
//
//   node tools/accelerated_solve.mjs --weapon <id> [--mode bd] [--weights '{"pattern":0.5,"camera":0,"kick":0.5}']
//        [--request '{"fixed":[...],"forbidden_item_ids":[...],"stat_limits":{"adsTime":300},"minimum_stats":{"handling":40},
//          "pattern_reduction_percent":10}'] [--seconds 0] [--threads N] [--checkpoint <file>] [--resume <file>]
//        [--out <json>] [--model <json>] [--data <dir>] [--runtime <dir>] [--binary <exe>] [--progress]
//
// Exports the model (or reads --model), runs `accelerated solve --stdin` (spec §8: model and request on stdin,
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
import {dirname, join, resolve as resolvePath} from 'node:path';
import {exportModel} from './export_accelerated_model.mjs';
import {presets} from './optimizer_presets.mjs';
import {createDetailedStatEvaluator, ignoredStatLimits} from './detailed_stat_values.mjs';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs';
import {acceleratedScratch, fail, loadRuntime, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';

const usage = 'node tools/accelerated_solve.mjs --weapon <id> [--mode bd] [--weights <json>] [--request <json>] [--seconds 0] ' +
  '[--threads N] [--checkpoint <file>] [--resume <file>] [--out <json>] [--model <json>] [--data <dir>] [--runtime <dir>] ' +
  '[--binary <exe>] [--progress]';
export const DEFAULT_BINARY = join(REPO, 'solver/target/release', process.platform === 'win32' ? 'accelerated.exe' : 'accelerated');

/** Replay one result row natively: the JS score of its build and tuning, compared bit for bit. */
export function replayRow({row, pack, mode, weights, modules, shop, prices, limits = {}, minimums = {}, patternMax = null}) {
  const {kernel, curves, calculate} = modules;
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, request: {mode, weights}, kernel, curves, calculate, mode, resolve});
  const build = resolve(row.config.map(({slotPath, itemId}) => ({slotPath, itemId})));
  const problems = [];
  const key = rows => JSON.stringify(rows.map(r => [r.slotPath, r.itemId]).sort());
  if (key(build.config) !== key(row.config)) problems.push(`config resolves to ${key(build.config)}`);
  let loss, handling;
  try {
    [loss, handling] = scorer.objectives(scorer.raw(build, row.tunes ?? {}));
  } catch (error) {
    problems.push(`JS cannot score it: ${error.message ?? error}`);
  }
  // Warfare is unpriced: its cost is null, as in builder_model and the Coordinate cross-check.
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const cost = mode === 'mp' ? null
    : build.mounted.filter(r => r.source === 'equipped').reduce((total, r) => total + costs[r.itemId], 0);
  if (!problems.length) {
    if (!Object.is(loss, row.loss)) problems.push(`loss js=${loss} rust=${row.loss}`);
    if (!Object.is(handling, row.handling)) problems.push(`handling js=${handling} rust=${row.handling}`);
  }
  if (!Object.is(cost, row.cost)) problems.push(`cost js=${cost} rust=${row.cost}`);
  // Stat limits: the witness must meet them natively, with the same values the solver reported.
  const detailed = createDetailedStatEvaluator(pack, mode, limits, modules)?.(build, row.tunes ?? {});
  if (detailed) {
    if (detailed.detailedViolation !== 0) problems.push(`violates stat limits natively: ${JSON.stringify(detailed.detailedValues)}`);
    for (const [id, value] of Object.entries(detailed.detailedValues)) {
      if (!Object.is(value, row.detailedValues?.[id])) problems.push(`${id} js=${value} rust=${row.detailedValues?.[id]}`);
    }
  }
  // Floors and the pattern cap, as Exact ordinary's eligibility reads them.
  if (Object.keys(minimums).length || patternMax !== null) {
    const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes: row.tunes ?? {}});
    const stats = Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
    if (!(shortfall(stats, minimums) <= 1e-8)) problems.push(`misses stat floors natively: ${JSON.stringify(stats)}`);
    for (const key of Object.keys(minimums)) {
      if (!Object.is(stats[key], row.stats?.[key])) problems.push(`${key} js=${stats[key]} rust=${row.stats?.[key]}`);
    }
    if (patternMax !== null) {
      const pattern = scorer.raw(build, row.tunes ?? {}).pattern;
      if (!(pattern <= patternMax)) problems.push(`pattern ${pattern} exceeds the cap ${patternMax} natively`);
    }
  }
  return {identical: problems.length === 0, problems, js: {loss, handling, cost, detailed: detailed?.detailedValues}};
}

/** Run `accelerated solve --stdin`: progress lines go to onProgress as they arrive, the last line is the result.
 * With stopOnSigint, the first SIGINT asks the solver to stop (it answers with Best found results), a second kills it. */
function runSolver(binary, args, input, {onProgress, onLog, stopOnSigint = false, signal} = {}) {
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
        if (row.solver === 'accelerated') result = row;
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
        if (row.solver === 'accelerated') result = row;
      }
      if ((status !== 0 && status !== 2) || !result) reject(new Error(`solver exited ${status}: ${stderr.trim().split('\n').slice(-5).join('\n')}`));
      else resolve(result);
    });
  });
}

/** Solve and replay one weapon. `inline` ({pack, shop, prices, dataVersion, modules}) solves a pack the caller holds
 * instead of one from the export in `data`; aborting `signal` stops the search gracefully (Best found rows, gaps). */
export async function solveAccelerated({weapon, mode = 'bd', weights = {pattern: 0.5, camera: 0, kick: 0.5}, request = {},
  seconds = 0, model: modelFile, data, runtime, binary = DEFAULT_BINARY, progress = false, extraArgs = [], threads,
  checkpoint, resume, onProgress, progressSeconds = 2, stopOnSigint = false, inline, signal}) {
  if (!existsSync(binary)) throw new Error(`No solver binary at ${binary}; run: cargo build --release --manifest-path solver/Cargo.toml`);
  // The request keys the Accelerated solver models: Lowest Recoil with every constraint Exact ordinary accepts
  // (user ruling 2026-12-05). Anything else would change the question.
  const supported = new Set(['fixed', 'forbidden_item_ids', 'stat_limits', 'minimum_stats', 'pattern_reduction_percent', 'config',
    'tunes', 'locked_slots', 'weights', 'budget', 'preset']);
  const unsupported = Object.keys(request).filter(key => !supported.has(key));
  if (unsupported.length) throw new Error(`The Accelerated solver does not model request keys: ${unsupported.join(', ')}`);
  // Exact ordinary's validation of the constraints (unknown stats, negative values, the pattern cap's preset).
  const settings = policy(request);
  if (settings.preset !== 'recoil') throw new Error('The Accelerated solver solves Lowest Recoil');
  const started = performance.now();
  let pack, shop, prices, modules;
  if (modelFile) {
    ({modules} = await loadRuntime(runtime));
    ({pack, shop, prices} = loadWeapon(data, weapon));
  } else {
    const exported = await exportModel({weapon, mode, data, runtime, request, inline});
    ({pack, shop, prices, modules} = exported);
    modelFile = acceleratedScratch('models', `${weapon}-${mode}-${exported.model.stamp.data_hash}` +
      (Object.keys(request).length ? '-request' : '') + '.json');
    mkdirSync(dirname(modelFile), {recursive: true});
    writeFileSync(modelFile, JSON.stringify(exported.model));
  }
  const exportMs = performance.now() - started;
  const limits = request.stat_limits ?? {};
  const minimums = request.minimum_stats ?? {};
  // The pattern cap: `pattern_reduction_percent` below the pattern of the request's own build, as Exact ordinary
  // computes it (`createPatternConstraint`).
  const resolve = config => modules.curves.o(pack, config, mode);
  const patternConstraint = createPatternConstraint(presets.recoil.create({pack, request: {...request, mode, weights},
    ...modules, mode, resolve}), resolve, request, settings.patternReduction);
  const solverRequest = {weights, stat_limits: limits, minimum_stats: Object.entries(minimums),
    ...(patternConstraint ? {pattern_max: patternConstraint.maximum} : {})};
  const args = ['solve', '--stdin', '--seconds', String(seconds), ...extraArgs];
  if (threads) args.push('--threads', String(threads));
  if (checkpoint) args.push('--checkpoint', checkpoint);
  if (resume) args.push('--resume', resume);
  if (progress || onProgress) args.push('--progress', '--progress-seconds', String(progressSeconds));
  const solveStarted = performance.now();
  const out = await runSolver(binary, args, {model: readFileSync(modelFile, 'utf8'), request: JSON.stringify(solverRequest)}, {
    onProgress: onProgress ?? (progress ? row => console.error(JSON.stringify(row)) : undefined),
    onLog: progress ? chunk => process.stderr.write(chunk) : undefined, stopOnSigint, signal});
  out.solve_wall_ms = Math.round(performance.now() - solveStarted);
  let mismatch = false;
  for (const result of out.results) {
    const replay = replayRow({row: result, pack, mode, weights, modules, shop, prices, limits, minimums,
      patternMax: patternConstraint?.maximum ?? null});
    result.replay = replay.identical ? 'identical' : replay.problems;
    if (!replay.identical) {
      mismatch = true;
      result.status = 'best_found';
    }
  }
  out.replay_ok = !mismatch;
  const ignored = ignoredStatLimits(pack, limits);
  if (JSON.stringify(ignored) !== JSON.stringify(out.ignored_stat_limits ?? [])) {
    throw new Error(`ignored stat limits differ: js ${JSON.stringify(ignored)} rust ${JSON.stringify(out.ignored_stat_limits)}`);
  }
  if (patternConstraint) out.pattern_constraint = patternConstraint;
  out.export_ms = Math.round(exportMs);
  out.model_file = modelFile;
  const certified = out.results.length > 0 && out.results.every(r => r.status === 'certified') && out.search_complete !== false;
  out.exit = mismatch ? 1 : certified ? 0 : 2;
  return out;
}

const PHASE_LABELS = {maximum: 'Max', minimum: 'Min', balanced: 'Balanced'};

/** Today's Exact ordinary output shape for an Accelerated solve (spec §8), as prove_weapon --out and the sweep oracle
 * write it: rows carry `proof` ('Proven optimal' / 'Best found') as compare_proofs and sweep reports read it, plus
 * `certified`; `solver` holds `exhausted`, `proven` and the phases that ran (with each open phase's bound and gap),
 * and the Accelerated additions (`name: 'accelerated'`, the model stamp, labels, node and frontier statistics). */
export function exactOrdinaryResult(out, {weights}) {
  const phases = out.phases.filter(phase => phase.proven || phase.nodes > 0).map(phase => ({phase: phase.phase,
    label: PHASE_LABELS[phase.phase], elapsed_ms: phase.ms, nodes: phase.nodes, layouts: phase.layouts,
    parked: phase.parked, exhausted: phase.proven, bound: phase.bound, gap: phase.gap}));
  const labels = Object.fromEntries(out.results.map(row => [row.label, row.status]));
  return {weapon_id: out.weapon_id, mode: out.mode, preset: 'recoil', weights,
    ...(out.pattern_constraint ? {pattern_constraint: out.pattern_constraint} : {}),
    // Rows in the Node solver's order (Max, Balanced, Min).
    results: ['Max', 'Balanced', 'Min'].flatMap(label => out.results.filter(row => row.label === label))
      .map(({status, replay, ...row}) => ({...row, status: 'best_found', certified: status === 'certified',
        proof: status === 'certified' ? 'Proven optimal' : 'Best found', replay})),
    solver: {name: 'accelerated', exhausted: out.exit === 0, proven: out.proven, labels, phases,
      interrupted: out.interrupted, resumed: out.resumed, checkpoint: out.checkpoint, frontier: out.frontier,
      max_lower_bound: out.max_lower_bound, replay_ok: out.replay_ok, stamp: out.stamp, model_file: out.model_file,
      export_ms: out.export_ms, solve_wall_ms: out.solve_wall_ms, ignored_stat_limits: out.ignored_stat_limits,
      stats: out.stats}};
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/accelerated_solve.mjs')) {
  const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: undefined, mode: 'bd', weights: undefined,
    request: undefined, seconds: '0', out: undefined, model: undefined, data: undefined, runtime: undefined,
    binary: DEFAULT_BINARY, threads: undefined, checkpoint: undefined, resume: undefined}, booleans: ['progress']});
  if (!flags.weapon) fail('Missing --weapon <id>', usage);
  // The catalog's name, so reports never name a weapon from memory (2026-12-07: 18010000001 was called M7; it is M4A1).
  const {name} = loadWeapon(flags.data, flags.weapon);
  console.log(`${name} (${flags.weapon}) ${flags.mode}`);
  const out = await solveAccelerated({weapon: flags.weapon, mode: flags.mode,
    weights: flags.weights ? JSON.parse(flags.weights) : undefined, request: flags.request ? JSON.parse(flags.request) : {},
    seconds: Number(flags.seconds), model: flags.model, data: flags.data, runtime: flags.runtime, binary: flags.binary,
    progress: Boolean(flags.progress), threads: flags.threads, checkpoint: flags.checkpoint, resume: flags.resume,
    stopOnSigint: true});
  if (flags.out) {
    mkdirSync(dirname(resolvePath(flags.out)), {recursive: true});
    writeFileSync(flags.out, JSON.stringify(out, null, 2));
  }
  for (const r of out.results) {
    console.log(`${r.label.padEnd(9)} ${r.status.padEnd(10)} cost ${r.cost} loss ${r.loss} handling ${r.handling} replay ` +
      (r.replay === 'identical' ? 'identical' : JSON.stringify(r.replay)));
  }
  const gaps = out.phases.filter(phase => !phase.proven && phase.gap !== null).map(phase => `${phase.phase} gap ${phase.gap}`);
  console.log(`nodes ${out.stats.nodes}, ${out.stats.elapsed_ms} ms search, export ${out.export_ms} ms; ` +
    (out.exit === 0 ? 'all certified' : out.exit === 2 ? `Best found${out.interrupted ? ' (interrupted)' : ''}` : 'REPLAY MISMATCH') +
    (gaps.length ? `; ${gaps.join(', ')}` : '') + (out.checkpoint ? `; checkpoint ${out.checkpoint}` : ''));
  process.exitCode = out.exit;
}
