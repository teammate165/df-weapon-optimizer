// Host-neutral core of the Rust solver's JavaScript side: request mapping, native replay of every returned row,
// and conversion to Exact ordinary's and the Workshop's result shapes. Shared by the Node CLI (rust_solve.mjs,
// rust_workshop.mjs) and the browser runner (builder/wasm-solver.mjs), so it imports nothing from node:*.
import {presets} from './optimizer_presets.mjs';
import {createDetailedStatEvaluator, ignoredStatLimits} from './detailed_stat_values.mjs';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs';
import {alternatesNote, createDifference, MIN_DIFFERENCE} from './build_difference.mjs';
import {timedRecoil} from './timed_recoil.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';
import {ALL_ROUND_PRECISION, allRoundTries, provenEmpty, STEADY_LEVELS, STOCK_PACE} from './all_round.mjs';
import {firstRequest, solveQuick} from './quick_build.mjs';
import {objectiveKeys, objectiveScore, objectiveStock, objectiveValues, validateObjective} from './custom_objective.mjs';

// The request keys the Rust solver models: Lowest Recoil with every constraint Exact ordinary accepts
// (user ruling 2026-12-05). Anything else would change the question.
export const SUPPORTED_REQUEST_KEYS = Object.freeze(['fixed', 'forbidden_item_ids', 'stat_limits', 'minimum_stats',
  'pattern_reduction_percent', 'config', 'tunes', 'locked_slots', 'weights', 'budget', 'preset', 'objective', 'max_only', 'suppressed', 'one_of']);

/** Validate a constraint request and map it to the solver's request line: weights, stat limits, minimums as pairs and
 * the pattern cap (`pattern_reduction_percent` below the pattern of the request's own build, as Exact ordinary computes
 * it with `createPatternConstraint`). Throws for keys the solver does not model and for presets other than recoil. */
export function prepareSolve({pack, mode, weights, request = {}, modules}) {
  const unsupported = Object.keys(request).filter(key => !SUPPORTED_REQUEST_KEYS.includes(key));
  if (unsupported.length) throw new Error(`The Rust solver does not model request keys: ${unsupported.join(', ')}`);
  // Exact ordinary's validation of the constraints (unknown stats, negative values, the pattern cap's preset).
  const settings = policy(request, {custom: true});
  if (settings.preset !== 'recoil' && settings.preset !== 'custom') throw new Error('The Rust solver solves Low Recoil and Custom');
  const objective = settings.preset === 'custom' ? request.objective : null;
  if (objective) validateObjective(objective, pack);
  // A minimum as the page shows it must keep the build it was read from: 28.75 m is 28.749999999999996 in floats.
  const limits = Object.fromEntries(Object.entries(request.stat_limits ?? {})
    .map(([id, limit]) => [id, detailedStats[id]?.direction === 'min' ? limit * (1 - 1e-12) : limit]));
  const minimums = request.minimum_stats ?? {};
  const resolve = config => modules.curves.o(pack, config, mode);
  const patternConstraint = createPatternConstraint(presets.recoil.create({pack, request: {...request, mode, weights},
    ...modules, mode, resolve}), resolve, request, settings.patternReduction);
  const solverRequest = {weights: weights ?? {pattern: 0.5, camera: 0, kick: 0.5}, stat_limits: limits,
    minimum_stats: Object.entries(minimums), ...(patternConstraint ? {pattern_max: patternConstraint.maximum} : {}),
    ...(objective ? {objective} : {}), ...(request.max_only === true ? {max_only: true} : {}),
    // Operations returns Max and up to two builds that differ enough from it, not Balanced and Min.
    ...(mode === 'sol' && request.max_only !== true ? {alternates: true} : {})};
  const stock = objective ? objectiveStock(objective, pack, mode, modules) : null;
  if (objective) {
    const values = objectiveValues(objective, pack, mode, modules.curves.o(pack, [], mode), {}, modules);
    const missing = objective.find((_, i) => !Number.isFinite(values[i]));
    if (missing) throw new Error(`objective stat ${missing.stat} has no value on the stock build`);
  }
  return {weights, settings, solverRequest, patternConstraint, limits, minimums, objective, stock};
}

/** Replay one result row natively: the JS score of its build and tuning, compared bit for bit. With nativeValues
 * false (rows of a stopped run, which carry no solver-reported limit or floor values) limits and floors are still
 * checked natively, but not compared with values the solver never sent. */
export function replayRow({row, pack, mode, weights, modules, shop, prices, limits = {}, minimums = {}, patternMax = null,
  nativeValues = true, objective = null, stock = null}) {
  const {kernel, curves, calculate} = modules;
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, request: {mode, weights}, kernel, curves, calculate, mode, resolve});
  const build = resolve(row.config.map(({slotPath, itemId}) => ({slotPath, itemId})));
  const problems = [];
  const key = rows => JSON.stringify(rows.map(r => [r.slotPath, r.itemId]).sort());
  if (key(build.config) !== key(row.config)) problems.push(`config resolves to ${key(build.config)}`);
  let loss, handling, tail, values;
  try {
    // Custom rows still need a scorable layout (the solver's gate), but rank on their entries.
    const recoil = scorer.objectives(scorer.raw(build, row.tunes ?? {}));
    if (objective) {
      values = objectiveValues(objective, pack, mode, build, row.tunes ?? {}, modules);
      const keys = objectiveKeys(objective, values, stock);
      if (!keys) problems.push(`an objective entry is not finite natively: ${JSON.stringify(values)}`);
      else ({loss, tail} = keys);
    } else [loss, handling] = recoil;
  } catch (error) {
    problems.push(`JS cannot score it: ${error.message ?? error}`);
  }
  // Warfare is unpriced: its cost is null, as in builder_model and the Coordinate cross-check.
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const cost = mode === 'mp' ? null
    : build.mounted.filter(r => r.source === 'equipped').reduce((total, r) => total + costs[r.itemId], 0);
  if (!problems.length) {
    if (!Object.is(loss, row.loss)) problems.push(`loss js=${loss} rust=${row.loss}`);
    if (objective) {
      if (!tail.every((v, i) => Object.is(v, row.tail?.[i])) || tail.length !== row.tail?.length) {
        problems.push(`tail js=${JSON.stringify(tail)} rust=${JSON.stringify(row.tail)}`);
      }
    } else if (!Object.is(handling, row.handling)) problems.push(`handling js=${handling} rust=${row.handling}`);
  }
  if (!Object.is(cost, row.cost)) problems.push(`cost js=${cost} rust=${row.cost}`);
  // Stat limits: the witness must meet them natively, with the same values the solver reported.
  const detailed = createDetailedStatEvaluator(pack, mode, limits, modules)?.(build, row.tunes ?? {});
  if (detailed) {
    if (detailed.detailedViolation !== 0) problems.push(`violates stat limits natively: ${JSON.stringify(detailed.detailedValues)}`);
    for (const [id, value] of Object.entries(nativeValues ? detailed.detailedValues : {})) {
      if (!Object.is(value, row.detailedValues?.[id])) problems.push(`${id} js=${value} rust=${row.detailedValues?.[id]}`);
    }
  }
  // Floors and the pattern cap, as Exact ordinary's eligibility reads them.
  if (Object.keys(minimums).length || patternMax !== null) {
    const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes: row.tunes ?? {}});
    const stats = Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
    if (!(shortfall(stats, minimums) <= 1e-8)) problems.push(`misses stat floors natively: ${JSON.stringify(stats)}`);
    for (const key of Object.keys(nativeValues ? minimums : {})) {
      if (!Object.is(stats[key], row.stats?.[key])) problems.push(`${key} js=${stats[key]} rust=${row.stats?.[key]}`);
    }
    if (patternMax !== null) {
      const pattern = scorer.raw(build, row.tunes ?? {}).pattern;
      if (!(pattern <= patternMax)) problems.push(`pattern ${pattern} exceeds the cap ${patternMax} natively`);
    }
  }
  return {identical: problems.length === 0, problems, js: {loss, handling, tail, values, cost, detailed: detailed?.detailedValues}};
}

/** Replay every row of a solver result natively and settle it: `replay` per row ('identical' or the problems), a row
 * that fails is downgraded to best_found, `replay_ok`, the ignored stat limits cross-check, `pattern_constraint` and
 * `exit` (0 all certified, 2 Best found, 1 a replay mismatch). Mutates and returns `out`. */
export function checkResult(out, {pack, mode, weights, modules, shop, prices, limits = {}, minimums = {}, patternConstraint = null,
  objective = null, stock = null}) {
  let mismatch = false;
  const alternates = out.proven && 'alternate1' in out.proven;
  const difference = alternates ? createDifference({pack, mode, kernel: modules.kernel, costs: mode === 'bd' ? shop.partCosts : prices}) : null;
  for (const [index, result] of out.results.entries()) {
    const replay = replayRow({row: result, pack, mode, weights, modules, shop, prices, limits, minimums,
      patternMax: patternConstraint?.maximum ?? null, nativeValues: !out.stopped, objective, stock});
    if (alternates && index) {
      // Counted again from the builds themselves, one number per better result.
      result.differences = out.results.slice(0, index).map(other => difference.count(result.config, other.config));
      if (result.differences.some(n => n < MIN_DIFFERENCE)) {
        replay.identical = false;
        replay.problems.push(`differs from a better result in only ${Math.min(...result.differences)} parts`);
      }
    }
    result.replay = replay.identical ? 'identical' : replay.problems;
    if (objective) {
      // Each entry's raw value in list order, and the improvement score (null: Max only).
      result.objective_values = replay.js.values;
      result.score = objectiveScore(result.loss, stock);
      delete result.handling;
    }
    if (!replay.identical) {
      mismatch = true;
      result.status = 'best_found';
    }
  }
  out.replay_ok = !mismatch;
  if (alternates && out.results.length && out.results.length < 3) out.alternates_note = alternatesNote(out.results.length - 1, out.search_complete !== false);
  const ignored = ignoredStatLimits(pack, limits);
  if (JSON.stringify(ignored) !== JSON.stringify(out.ignored_stat_limits ?? [])) {
    throw new Error(`ignored stat limits differ: js ${JSON.stringify(ignored)} rust ${JSON.stringify(out.ignored_stat_limits)}`);
  }
  if (patternConstraint) out.pattern_constraint = patternConstraint;
  if (objective) {
    out.objective = objective;
    out.objective_stock = stock;
    if (objectiveScore(0, stock) === null) out.objective_note = `stock value is ${stock}`;
  }
  const certified = out.results.length > 0 && out.results.every(r => r.status === 'certified') && out.search_complete !== false;
  out.exit = mismatch ? 1 : certified ? 0 : 2;
  return out;
}

/** Add the quick build to a checked Lowest Recoil result, as a row labelled Quick; without one, `out.quick_note` says why.
 * In Operations its alternates follow: each differs enough from the quick build (Max without one) and the alternate before.
 * `solve(request, seconds)`; `seconds`: what is left of the search time (0: no limit). */
async function addQuickBuild(out, {solve, pack, mode, weights, modules, shop, prices, solverRequest, limits, minimums, patternConstraint,
  seconds, signal}) {
  const max = out.results.find(row => row.label === 'Max');
  if (!max || out.objective || out.exit === 1) return out;
  if (signal?.aborted || seconds < 0) {
    out.quick_note = 'Max is the lowest-recoil build: no faster one was looked for before the search ended.';
    out.quick_proven = {quick: false, alternates: false};
    if (solverRequest.alternates) out.alternates_note = alternatesNote(0, false);
    return out;
  }
  const quick = await solveQuick({solve: request => solve(request, seconds), pack, mode, modules, solverRequest, limits, max});
  let certified = max.status === 'certified';
  const add = ({row, limits, recoilMax, versus, certified: own}, label, extra = {}, problems = []) => {
    const replay = replayRow({row, pack, mode, weights, modules, shop, prices, limits, minimums,
      patternMax: patternConstraint?.maximum ?? null, nativeValues: false});
    if (!(row.loss <= recoilMax)) replay.problems.push(`loss ${row.loss} exceeds the cap ${recoilMax}`);
    replay.problems.push(...problems);
    const identical = replay.problems.length === 0;
    certified &&= identical && own;
    out.results.push({...row, label, ...extra, versus_max: versus, replay: identical ? 'identical' : replay.problems,
      status: certified ? 'certified' : 'best_found'});
    if (!identical) Object.assign(out, {replay_ok: false, exit: 1});
  };
  if (quick.note) out.quick_note = quick.note;
  else add(quick, 'Quick');
  // `out.quick_proven`: is the quick build (or that there is none), and are the alternates, proven? For the tools that compare solvers.
  out.quick_proven = {quick: certified && quick.certified, alternates: false};
  if (!solverRequest.alternates) return out;
  const difference = createDifference({pack, mode, kernel: modules.kernel, costs: mode === 'bd' ? shop.partCosts : prices});
  const shown = [out.results.find(row => row.label === 'Quick') ?? max];
  for (const alternate of quick.alternates ?? []) {
    const differences = shown.map(other => difference.count(alternate.row.config, other.config));
    // Without a quick build the solver told them apart from its own last row, which an early stop can leave unlike Max.
    if (quick.note && differences.some(n => n < MIN_DIFFERENCE)) break;
    add(alternate, `Alternate ${shown.length}`, {differences},
      differences.some(n => n < MIN_DIFFERENCE) ? [`differs from a better result in only ${Math.min(...differences)} parts`] : []);
    shown.push(alternate.row);
  }
  if (shown.length < 3) out.alternates_note = alternatesNote(shown.length - 1, quick.complete === true && certified);
  out.quick_proven.alternates = out.quick_proven.quick && certified && (shown.length === 3 || quick.complete === true);
  return out;
}

/** Operations: up to two alternates to All-Round's Max, each what All-Round itself picks under Max's limits among the builds that
 * differ enough from every row before it. Max's search has ended, so they only take what is left of the time.
 * A row's `trade_versus_max`: its felt recoil times pace against Max's. `out.all_round.alternates`: every place is proven. */
async function addTradeAlternates(out, {solve, seconds, left, signal, request, limits, recoilMax, felt, ...context}) {
  const {pack, mode, modules, shop, prices} = context, rows = out.results;
  const difference = createDifference({pack, mode, kernel: modules.kernel, costs: mode === 'bd' ? shop.partCosts : prices});
  const paceOf = createDetailedStatEvaluator(pack, mode, limits, modules);
  const trade = row => Math.sqrt(row.loss) * paceOf(modules.curves.o(pack, row.config, mode), row.tunes ?? {}).detailedValues.snapPace;
  let certified = rows[0].status === 'certified', missing = false;
  while (rows.length < 3) {
    const time = left();
    if (signal?.aborted || seconds > 0 && time <= 0.01) { out.interrupted = true; break; }
    // An open first alternate leaves the second open too, so the first gets most of the time.
    const next = await solve({...request, apart: rows.map(({config}) => config)}, seconds > 0 && rows.length === 1 ? 0.8 * time : time, 'alternates');
    const [row] = next.results;
    out.interrupted ||= next.interrupted === true && !provenEmpty(next);
    if (!row) { missing = provenEmpty(next); break; }
    const {problems} = replayRow({...context, row, limits, patternMax: context.patternConstraint?.maximum ?? null, nativeValues: !next.stopped});
    if (!(row.loss <= recoilMax)) problems.push(`loss ${row.loss} exceeds the cap ${recoilMax}`);
    const differences = rows.map(other => difference.count(row.config, other.config));
    if (differences.some(n => n < MIN_DIFFERENCE)) problems.push(`differs from a better result in only ${Math.min(...differences)} parts`);
    certified &&= row.status === 'certified' && !next.stopped && !problems.length;
    rows.push({...row, label: `Alternate ${rows.length}`, status: certified ? 'certified' : 'best_found', differences, felt: felt(row),
      trade_versus_max: trade(row) / trade(rows[0]), steadiest: next.quick?.steadiest === true, replay: problems.length ? problems : 'identical'});
    if (problems.length) { Object.assign(out, {replay_ok: false, exit: 1}); return; }
  }
  out.all_round.alternates = certified && (rows.length === 3 || missing);
  if (rows.length < 3) out.alternates_note = alternatesNote(rows.length - 1, missing && certified);
  if (!out.all_round.alternates) out.exit = 2;
}

/** All-Round: the best trade at the first recoil limit a build can meet, or Low Recoil's result when none can or the
 * preset leaves the weapon out (bolt actions, the bow; no `tried`).
 * Detonation adds Min and Balanced, Operations two alternates; every row has its own `felt`. Min is never slower than the stock weapon (user,
 * 2026-12-28).
 * `out.all_round` (Max's): {base, level, felt, steadiest (proven), floor (felt recoil below which steadiness stops counting)}, `level` null for that fallback. */
async function solveAllRound({solve, seconds, signal, ...context}) {
  const {pack, mode, weights, modules} = context, started = performance.now();
  const left = () => seconds > 0 ? Math.max(0.01, seconds - (performance.now() - started) / 1e3) : 0;
  const scorer = presets.recoil.create({pack, request: {mode, weights}, ...modules, mode, resolve: config => modules.curves.o(pack, config, mode)});
  const tries = allRoundTries({...context, scorer});
  for (const {base, level, moveGoal, recoilMax, limits, request} of tries) {
    const out = await solve(request, left(), true), [row] = out.results;
    if (provenEmpty(out)) continue;
    if (out.stopped) out.ignored_stat_limits = ignoredStatLimits(pack, limits);
    // The claim is the trade.
    out.search_complete = row?.status === 'certified' && !out.stopped && (mode !== 'bd' || out.search_complete);
    checkResult(out, {...context, limits});
    if (!row) return out;
    const felt = ({loss}) => Math.sqrt(loss / recoilMax) * level;
    if (!out.results.every(({loss}) => loss <= recoilMax)) Object.assign(out, {replay_ok: false, exit: 1});
    for (const row of out.results) row.felt = felt(row);
    out.all_round = {base, level, moveGoal, felt: felt(row), steadiest: out.quick?.steadiest === true, floor: STEADY_LEVELS[base]};
    if (context.solverRequest.alternates && out.exit !== 1) await addTradeAlternates(out, {...context, solve, seconds, left, signal, request, limits, recoilMax, felt});
    const min = out.results.find(row => row.label === 'Min');
    if (min) {
      const {snapPace: pace} = createDetailedStatEvaluator(pack, mode, limits, modules)(
        modules.curves.o(pack, min.config, mode), min.tunes ?? {}).detailedValues;
      if (!(pace <= STOCK_PACE)) Object.assign(out, {replay_ok: false, exit: 1});
    }
    return out;
  }
  const out = await solveAndCheck({...context, solve, signal, quick: true, seconds: left()});
  out.all_round = {level: null, ...(tries.length && {base: tries[0].base, tried: tries.at(-1).level})};
  return out;
}

/** One whole search, the same for the site, the local solver and tools/bench_wasm.mjs: solve, check every row, then with
 * `quick` the quick build in what is left of `seconds` (0: no limit). `solve(solverRequest, seconds, isQuick)` runs the
 * solver once (`isQuick` 'alternates': for All-Round's alternates); `context`: what `checkResult` takes, plus `solverRequest`. */
export async function solveAndCheck({solve, quick = false, allRound = false, seconds = 0, signal, ...context}) {
  if (allRound) return solveAllRound({solve, seconds, signal, ...context});
  const started = performance.now(), {solverRequest} = context;
  const out = await solve(quick ? firstRequest(solverRequest) : solverRequest, seconds, false);
  if (out.stopped) out.ignored_stat_limits = ignoredStatLimits(context.pack, context.limits);
  checkResult(out, context);
  if (quick) {
    await addQuickBuild(out, {...context, signal, solve: (request, left) => solve(request, left, true),
      seconds: seconds > 0 ? seconds - (performance.now() - started) / 1e3 || -1 : 0});
  }
  return out;
}

const PHASE_LABELS = {maximum: 'Max', minimum: 'Min', balanced: 'Balanced', alternate1: 'Alternate 1', alternate2: 'Alternate 2'};

/** Today's Exact ordinary output shape for a Rust solve (spec §8), as prove_weapon --out and the sweep oracle
 * write it: rows carry `proof` ('Proven optimal' / 'Best found') as compare_proofs and sweep reports read it, plus
 * `certified`; `solver` holds `exhausted`, `proven` and the phases that ran (with each open phase's bound and gap),
 * and the Rust additions (`name: 'rust'`, the model stamp, labels, node and frontier statistics). */
export function exactOrdinaryResult(out, {weights}) {
  const phases = out.phases.filter(phase => phase.proven || phase.nodes > 0 || phase.gap !== null).map(phase => ({phase: phase.phase,
    label: PHASE_LABELS[phase.phase], elapsed_ms: phase.ms, nodes: phase.nodes, layouts: phase.layouts,
    parked: phase.parked, exhausted: phase.proven, bound: phase.bound, gap: phase.gap}));
  const labels = Object.fromEntries(out.results.map(row => [row.label, row.status]));
  return {weapon_id: out.weapon_id, mode: out.mode, preset: 'recoil', weights,
    ...(out.pattern_constraint ? {pattern_constraint: out.pattern_constraint} : {}),
    ...(out.alternates_note ? {alternates_note: out.alternates_note} : {}),
    // Rows in the Node solver's order (Max, Balanced, Min); Operations: Max, then its alternates.
    results: ['Quick', 'Max', 'Alternate 1', 'Alternate 2', 'Balanced', 'Min'].flatMap(label => out.results.filter(row => row.label === label))
      .map(({status, replay, ...row}) => ({...row, status: 'best_found', certified: status === 'certified',
        proof: status === 'certified' ? 'Proven optimal' : 'Best found', replay})),
    solver: {name: 'rust', exhausted: out.exit === 0, proven: out.proven, labels, phases,
      interrupted: out.interrupted, resumed: out.resumed, checkpoint: out.checkpoint, frontier: out.frontier,
      max_lower_bound: out.max_lower_bound, replay_ok: out.replay_ok, stamp: out.stamp, model_file: out.model_file,
      export_ms: out.export_ms, solve_wall_ms: out.solve_wall_ms, ignored_stat_limits: out.ignored_stat_limits,
      stats: out.stats}};
}

// Workshop request keys that are not constraints: the weapon, the display and the search knobs.
const SEARCH_KEYS = ['weapon_id', 'mode', 'search_method', 'time_limit_seconds', 'shot_count',
  'budgets', 'budget', 'weights', 'objective_weights', 'quick_build', 'all_round'];
const PHASES = {max: 'maximum', min: 'minimum', bal: 'balanced', top: 'alternates', quick: 'quick'};
// What an All-Round certificate covers.
const MARGIN = `${Math.round(100 * (ALL_ROUND_PRECISION - 1))}%`;
const ALL_ROUND_CLAIMS = {Max: `within ${MARGIN} of the best trade`, Min: `the lowest price at stock speed or faster, within ${MARGIN} of the best trade there`,
  Balanced: `within ${MARGIN} of the best value between Min and Max`,
  ...Object.fromEntries(['Alternate 1', 'Alternate 2'].map(label => [label, `within ${MARGIN} of the best trade among builds that differ enough`]))};
const PHASE_OF_LABEL = Object.fromEntries(Object.entries(PHASE_LABELS).map(([phase, label]) => [label, phase]));

/** The `ph` of the progress lines of a solve with this `isQuick` (`solveAndCheck`), or nothing to keep the solver's own. */
export const phaseOf = isQuick => isQuick && {ph: isQuick === 'alternates' ? 'top' : 'quick'};

/** One solver progress line (`t ph inc lb|ub gap n nps fr pk act`) as a Workshop progress event. */
export function workshopProgress(line) {
  return {solver: 'rust', category: PHASES[line.ph] ?? line.ph, elapsed_s: line.t, incumbent: line.inc,
    bound: line.lb ?? line.ub ?? null, gap: line.gap, nodes: line.n, nodes_per_second: line.nps,
    frontier: line.fr, parked: line.pk, active_workers: line.act};
}

/** A Workshop request split into the solver's weights, its constraint request and the budget (none in Warfare). */
export function workshopConstraints(request, defaultWeights) {
  const weights = request.weights ?? {...defaultWeights};
  const constraints = Object.fromEntries(Object.entries(request).filter(([key]) => !SEARCH_KEYS.includes(key)));
  const budget = request.mode === 'mp' ? undefined : request.budget ?? request.budgets?.[0];
  if (budget !== undefined) constraints.budget = budget;
  return {weights, constraints, budget};
}

/** Exact ordinary's Workshop result shape for a Rust solve: native stats, components and recoil chart per
 * witness, plus the Rust solver block (stamp, labels, node counts, phases with bounds and gaps). */
export function workshopResult(out, {request, pack, modules, weights, budget}) {
  const {mode} = request;
  const {curves} = modules;
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, request: {...request, weights}, ...modules, mode, resolve});
  const limits = request.stat_limits ?? {};
  const detailedStatsFor = createDetailedStatEvaluator(pack, mode, limits, modules);
  const converted = exactOrdinaryResult(out, {weights});
  const gaps = Object.fromEntries(converted.solver.phases.map(phase => [phase.phase, phase.gap]));
  const results = converted.results.map(row => {
    const build = resolve(row.config);
    const tunes = row.tunes ?? {};
    const state = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
    const components = scorer.raw(build, tunes, state);
    const [loss, handling] = scorer.objectives(components);
    // rust_solve.mjs replayed it already; the Workshop's own scorer (full request) must agree too. Custom rows
    // rank on their entries (replayed there), so the recoil scorer only supplies the display components.
    const custom = Boolean(out.objective);
    if (!custom && (!Object.is(loss, row.loss) || !Object.is(handling, row.handling))) {
      throw Error(`Rust (local) ${row.label} failed the Workshop replay: loss ${loss} vs ${row.loss}`);
    }
    const details = detailedStatsFor?.(build, tunes, state);
    // All-Round claims speed, not recoil: the solver's recoil gap says nothing about it.
    const gap = row.certified ? 0 : out.all_round?.level ? null : gaps[PHASE_OF_LABEL[row.label]] ?? null;
    return {cost: row.cost, ...(custom ? {loss: row.loss, score: row.score, objective_values: row.objective_values}
      : {loss, handling, score: 100 - loss}),
      stats: Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]])),
      components, config: build.config, tunes, mounted: build.mounted,
      ...(details && {detailedValues: details.detailedValues}), label: row.label, ...(row.differences && {differences: row.differences}), ...(row.versus_max && {versus_max: row.versus_max}), ...(row.trade_versus_max && {trade_versus_max: row.trade_versus_max}), budget: budget ?? null,
      status: 'best_found', certified: row.certified, gap,
      ...(row.felt && {felt: row.felt, steadiest: row.steadiest ?? out.all_round.steadiest}),
      proof: out.all_round?.level && row.certified ? `Certified: ${ALL_ROUND_CLAIMS[row.label]}` : row.proof,
      recoil_path: timedRecoil(pack, build, tunes, request, modules)};
  });
  const searchComplete = out.search_complete !== false && !out.interrupted;
  if (!results.length) {
    results.push({label: 'Max', status: searchComplete ? 'not_found' : 'unresolved',
      reason: searchComplete ? 'No qualifying build exists in the modeled ordinary domain.'
        : 'The search stopped before a qualifying ordinary build was found.'});
  }
  const solver = {...converted.solver, infeasible: searchComplete && !converted.results.length};
  return {weapon_id: pack.entryId ?? pack.weaponId, mode, preset: out.objective ? 'custom' : 'recoil', search_method: 'rust', weights,
    ...(out.objective && {objective: out.objective, objective_stock: out.objective_stock,
      ...(out.objective_note && {objective_note: out.objective_note})}),
    ...(out.all_round && {all_round: out.all_round}),
    baseline: scorer.baseline, score_direction: 'higher',
    proof_scope: 'Ordinary attachment identities and all legal tuning positions under the modeled catalog rules',
    ...(converted.pattern_constraint && {pattern_constraint: converted.pattern_constraint}),
    ...(converted.alternates_note && {alternates_note: converted.alternates_note}),
    ...(out.quick_note && {quick_note: out.quick_note}),
    recoil_norm: scorer.normVersion,
    ...(detailedStatsFor && {stat_limits: limits}),
    ...(out.ignored_stat_limits?.length && {ignored_stat_limits: out.ignored_stat_limits}),
    results, solver};
}
