// Host-neutral core of the Accelerated solver's JavaScript side: request mapping, native replay of every returned row,
// and conversion to Exact ordinary's and the Workshop's result shapes. Shared by the Node CLI (accelerated_solve.mjs,
// accelerated_workshop.mjs) and the browser runner (builder/accelerated-wasm.mjs), so it imports nothing from node:*.
import {presets} from './optimizer_presets.mjs';
import {createDetailedStatEvaluator, ignoredStatLimits} from './detailed_stat_values.mjs';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs';
import {timedRecoil} from './timed_recoil.mjs';

// The request keys the Accelerated solver models: Lowest Recoil with every constraint Exact ordinary accepts
// (user ruling 2026-12-05). Anything else would change the question.
export const SUPPORTED_REQUEST_KEYS = Object.freeze(['fixed', 'forbidden_item_ids', 'stat_limits', 'minimum_stats',
  'pattern_reduction_percent', 'config', 'tunes', 'locked_slots', 'weights', 'budget', 'preset']);

/** Validate a constraint request and map it to the solver's request line: weights, stat limits, minimums as pairs and
 * the pattern cap (`pattern_reduction_percent` below the pattern of the request's own build, as Exact ordinary computes
 * it with `createPatternConstraint`). Throws for keys the solver does not model and for presets other than recoil. */
export function prepareSolve({pack, mode, weights, request = {}, modules}) {
  const unsupported = Object.keys(request).filter(key => !SUPPORTED_REQUEST_KEYS.includes(key));
  if (unsupported.length) throw new Error(`The Accelerated solver does not model request keys: ${unsupported.join(', ')}`);
  // Exact ordinary's validation of the constraints (unknown stats, negative values, the pattern cap's preset).
  const settings = policy(request);
  if (settings.preset !== 'recoil') throw new Error('The Accelerated solver solves Lowest Recoil');
  const limits = request.stat_limits ?? {};
  const minimums = request.minimum_stats ?? {};
  const resolve = config => modules.curves.o(pack, config, mode);
  const patternConstraint = createPatternConstraint(presets.recoil.create({pack, request: {...request, mode, weights},
    ...modules, mode, resolve}), resolve, request, settings.patternReduction);
  const solverRequest = {weights, stat_limits: limits, minimum_stats: Object.entries(minimums),
    ...(patternConstraint ? {pattern_max: patternConstraint.maximum} : {})};
  return {weights, settings, solverRequest, patternConstraint, limits, minimums};
}

/** Replay one result row natively: the JS score of its build and tuning, compared bit for bit. With nativeValues
 * false (rows of a stopped run, which carry no solver-reported limit or floor values) limits and floors are still
 * checked natively, but not compared with values the solver never sent. */
export function replayRow({row, pack, mode, weights, modules, shop, prices, limits = {}, minimums = {}, patternMax = null,
  nativeValues = true}) {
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
  return {identical: problems.length === 0, problems, js: {loss, handling, cost, detailed: detailed?.detailedValues}};
}

/** Replay every row of a solver result natively and settle it: `replay` per row ('identical' or the problems), a row
 * that fails is downgraded to best_found, `replay_ok`, the ignored stat limits cross-check, `pattern_constraint` and
 * `exit` (0 all certified, 2 Best found, 1 a replay mismatch). Mutates and returns `out`. */
export function checkResult(out, {pack, mode, weights, modules, shop, prices, limits = {}, minimums = {}, patternConstraint = null}) {
  let mismatch = false;
  for (const result of out.results) {
    const replay = replayRow({row: result, pack, mode, weights, modules, shop, prices, limits, minimums,
      patternMax: patternConstraint?.maximum ?? null, nativeValues: !out.stopped});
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

// Workshop request keys that are not constraints: the weapon, the display and the search knobs.
const SEARCH_KEYS = ['weapon_id', 'mode', 'search_method', 'time_limit_seconds', 'hardware_acceleration', 'shot_count',
  'budgets', 'budget', 'weights', 'objective_weights'];
const PHASES = {max: 'maximum', min: 'minimum', bal: 'balanced'};
const PHASE_OF_LABEL = {Max: 'maximum', Min: 'minimum', Balanced: 'balanced'};

/** One solver progress line (`t ph inc lb|ub gap n nps fr pk act`) as a Workshop progress event. */
export function workshopProgress(line) {
  return {solver: 'accelerated', category: PHASES[line.ph] ?? line.ph, elapsed_s: line.t, incumbent: line.inc,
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

/** Exact ordinary's Workshop result shape for an Accelerated solve: native stats, components and recoil chart per
 * witness, plus the Accelerated solver block (stamp, labels, node counts, phases with bounds and gaps). */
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
    // accelerated_solve.mjs replayed it already; the Workshop's own scorer (full request) must agree too.
    if (!Object.is(loss, row.loss) || !Object.is(handling, row.handling)) {
      throw Error(`Accelerated (local) ${row.label} failed the Workshop replay: loss ${loss} vs ${row.loss}`);
    }
    const details = detailedStatsFor?.(build, tunes, state);
    const gap = row.certified ? 0 : gaps[PHASE_OF_LABEL[row.label]] ?? null;
    return {cost: row.cost, loss, handling, score: 100 - loss,
      stats: Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]])),
      components, config: build.config, tunes, mounted: build.mounted,
      ...(details && {detailedValues: details.detailedValues}), label: row.label, budget: budget ?? null,
      status: 'best_found', proof: row.proof, certified: row.certified, gap,
      recoil_path: timedRecoil(pack, build, tunes, request, modules)};
  });
  const searchComplete = out.search_complete !== false && !out.interrupted;
  if (!results.length) {
    results.push({label: 'Max', status: searchComplete ? 'not_found' : 'unresolved',
      reason: searchComplete ? 'No qualifying build exists in the modeled ordinary domain.'
        : 'The search stopped before a qualifying ordinary build was found.'});
  }
  const solver = {...converted.solver, infeasible: searchComplete && !converted.results.length};
  return {weapon_id: pack.weaponId, mode, preset: 'recoil', search_method: 'accelerated', weights,
    baseline: scorer.baseline, score_direction: 'higher',
    proof_scope: 'Ordinary attachment identities and all legal tuning positions under the modeled catalog rules',
    ...(converted.pattern_constraint && {pattern_constraint: converted.pattern_constraint}),
    recoil_norm: scorer.normVersion,
    ...(detailedStatsFor && {stat_limits: limits}),
    ...(out.ignored_stat_limits?.length && {ignored_stat_limits: out.ignored_stat_limits}),
    results, solver};
}
