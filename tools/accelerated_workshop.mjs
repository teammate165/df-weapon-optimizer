// The local Workshop's "Accelerated (local)" search method (spec §10 milestone 7). Node only; not shipped:
// builder_bridge.mjs calls it for `search_method: 'accelerated'`, and the Pages export never sees it.
//
// It runs the milestone 4 front door (accelerated_solve.mjs) on the Workshop's own pack, maps the solver's compact
// progress lines onto the Workshop's streamed progress events, and returns Exact ordinary's Workshop result shape:
// every witness is evaluated natively (stats, components, recoil chart) and must replay identically, rows carry
// `proof` ('Proven optimal' / 'Best found'), `certified` and, when a phase is open, its `gap`. Refusals are errors
// the page shows; there is no fallback to another solver.
import {existsSync} from 'node:fs';
import {DEFAULT_BINARY, exactOrdinaryResult, solveAccelerated} from './accelerated_solve.mjs';
import {createDetailedStatEvaluator} from './detailed_stat_values.mjs';
import {statIds} from './optimizer_policy.mjs';
import {presets} from './optimizer_presets.mjs';
import {timedRecoil} from './timed_recoil.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';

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

/** Refuse what the Accelerated solver does not model, in words the page can show. */
export function acceleratedRefusal(request, binary = DEFAULT_BINARY) {
  if ((request.preset ?? 'recoil') !== 'recoil') {
    return 'Accelerated (local) solves Lowest Recoil only. Choose Lowest Recoil or another search method.';
  }
  if (!existsSync(binary)) {
    return 'Accelerated (local) is not built on this machine. Run: cargo build --release --manifest-path solver/Cargo.toml';
  }
  if ((request.budgets?.length ?? 1) !== 1) return 'Accelerated (local) solves one budget at a time.';
  const limit = request.time_limit_seconds ?? 30;
  if (!Number.isFinite(limit) || limit < 0 || limit > 1000 || (limit > 0 && limit < 1)) {
    return 'Accelerated (local) search time must be 0 (unlimited) or 1–1000 seconds.';
  }
  return null;
}

/** Run one Workshop request. `input` is the bridge's {request, pack, shop, prices, provenance}; aborting `stop`
 * stops the search, which then answers with every phase's best build as Best found. */
export async function runAcceleratedWorkshop(input, modules, runtimeDir, {onProgress, stop, binary = DEFAULT_BINARY} = {}) {
  const {request, pack, shop, prices, provenance} = input;
  const refusal = acceleratedRefusal(request, binary);
  if (refusal) throw Error(refusal);
  const {mode} = request;
  const weights = request.weights ?? {...defaultRecoilWeights};
  const constraints = Object.fromEntries(Object.entries(request).filter(([key]) => !SEARCH_KEYS.includes(key)));
  const budget = mode === 'mp' ? undefined : request.budget ?? request.budgets?.[0];
  if (budget !== undefined) constraints.budget = budget;
  // DF_ACCELERATED_THREADS caps the solver's threads (default: one per logical CPU), e.g. while gaming.
  const threads = process.env.DF_ACCELERATED_THREADS;
  if (threads !== undefined && !/^[1-9]\d{0,3}$/.test(threads)) throw Error(`Invalid DF_ACCELERATED_THREADS ${threads}`);
  const out = await solveAccelerated({weapon: pack.weaponId, mode, weights, request: constraints, threads,
    seconds: request.time_limit_seconds ?? 30, runtime: runtimeDir, binary, signal: stop, progressSeconds: 1,
    inline: {pack, shop, prices, modules, dataVersion: provenance?.data_version ?? null},
    onProgress: line => onProgress?.(workshopProgress(line))});
  if (out.exit === 1) {
    const bad = out.results.find(row => row.replay !== 'identical');
    throw Error(`Accelerated (local) result failed native replay (a solver bug): ${bad?.label} ${JSON.stringify(bad?.replay)}`);
  }
  return workshopResult(out, {request, pack, modules, weights, budget});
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
