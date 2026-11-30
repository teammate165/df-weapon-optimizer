import {createCalibrationStatEvaluator} from './shared_stats.mjs?v=0b170dba483c83a5';
import {createDetailedStatEvaluator} from './detailed_stat_values.mjs?v=0b170dba483c83a5';
import {retainsFixedSlots} from './optimizer_mounts.mjs?v=0b170dba483c83a5';
import {compileMounts} from './scip_mount_model.mjs?v=0b170dba483c83a5';
import {createMountSearch} from './mount_search.mjs?v=0b170dba483c83a5';
import {createChoiceGroups} from './choice_groups.mjs?v=0b170dba483c83a5';
import {configKey} from './exhaustive_attachment_gate.mjs?v=0b170dba483c83a5';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs?v=0b170dba483c83a5';
import {presets} from './optimizer_presets.mjs?v=0b170dba483c83a5';
import {firingTimingSlotOrder, timedRecoil} from './timed_recoil.mjs?v=0b170dba483c83a5';
import {createOrdinaryChartMemo, createOrdinaryControls, cutsSmallLegacyGrid, prepareOrdinaryBound} from './exact_ordinary_bounds.mjs?v=0b170dba483c83a5';
import {createExactOrdinaryMountBound} from './exact_ordinary_mount_bounds.mjs?v=0b170dba483c83a5';
import {createExactOrdinaryPhase, ordinaryBalancedMerit} from './exact_ordinary_phase.mjs?v=0b170dba483c83a5';
import {partitionExactMounts, restrictExactMountPartition, exactMountPartitionContains,
  exactMountPartitionRestrictions, excludeRootOccupancyConflicts, splitExactComboPartition,
  validateExactMountPartitions} from './exact_ordinary_partitions.mjs?v=0b170dba483c83a5';
import {reuseEquivalentCoverSubtrees} from './exact_ordinary_subtrees.mjs?v=0b170dba483c83a5';

const m250Monolith = 'local-m250-monolith-magazine';
const m250MagazineSplitStocks = new Set(['13040000184', '13040000185']);
function stronger(a, b) {
  if (a.loss !== b.loss) return a.loss < b.loss;
  if (a.handling !== b.handling) return a.handling < b.handling;
  return (a.cost ?? 0) < (b.cost ?? 0);
}

function ordinaryStats(state) {
  return Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
}

function categories(archive, maximum) {
  let min, balanced;
  if (maximum.cost === null || maximum.score <= 0) return {Max: maximum};
  for (const row of archive.values()) {
    if (row.score >= 0.6 * maximum.score && (!min || row.cost < min.cost)) min = row;
  }
  if (!min || min === maximum) return {Max: maximum};
  const balancedMerit = ordinaryBalancedMerit(maximum, min);
  const merit = row => balancedMerit(row.score, row.cost);
  for (const row of archive.values()) {
    if (row.cost <= min.cost || row.cost >= maximum.cost || row.score <= min.score) continue;
    if (!balanced || merit(row) > merit(balanced) ||
        (merit(row) === merit(balanced) && stronger(row, balanced))) balanced = row;
  }
  return {Max: maximum, Balanced: balanced, Min: min};
}

function prepareExactOrdinary(input, modules, groupEquivalentPrices = false) {
  const {pack, request, shop, prices} = input;
  const {curves, kernel} = modules;
  const {mode, fixed = [], time_limit_seconds: limit = 30} = request;
  const settings = policy(request);
  if (settings.preset !== 'recoil' || !settings.automatic || request.validationConfig ||
      (request.budgets?.length ?? 1) !== 1) throw Error('Exact ordinary requires Lowest Recoil and one budget');
  if (!Number.isFinite(limit) || limit < 0 || limit > 1000 || (limit > 0 && limit < 1)) {
    throw Error('Exact ordinary search time must be 0 (unlimited) or 1–1000 seconds');
  }
  if (mode === 'bd' && request.budget !== undefined && request.budget > shop.weapons[pack.weaponId]?.gunsmithLimit) {
    throw Error('Attachment budget exceeds the weapon cap');
  }
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, request, ...modules, mode, resolve});
  const patternConstraint = createPatternConstraint(scorer, resolve, request, settings.patternReduction);
  const compiled = compileMounts(input, kernel);
  const groups = createChoiceGroups({pack, mode, shop, prices, kernel, curves, preset: scorer, fixed, forbiddenItems: settings.forbiddenItems});
  groups.constrain(compiled, {preserveIdentities: true, preserveBundled: true});
  const restrictions = new Map();
  const locked = (path, item) => fixed.some(row => !row.keepDefault && row.slotPath === path && row.itemId === item);
  for (const player of compiled.players.values()) {
    if (typeof player.value === 'string' && groups.isTactical(player.path, player.item) && !locked(player.path, player.item)) {
      restrictions.set(player.value, 0);
    }
  }
  if (groupEquivalentPrices && !Object.keys(settings.detailedLimits).length) {
    for (const [variable, value] of groups.exactPriceRestrictions(compiled, request.config)) {
      restrictions.set(variable, value);
    }
  }
  return {settings, mode, fixed, limit, resolve, scorer, patternConstraint, compiled, restrictions, locked};
}

export function planExactOrdinaryPartitions(input, modules, {workers = 4, jobs = workers, staged = false} = {}) {
  const {compiled, restrictions, patternConstraint, resolve} = prepareExactOrdinary(input, modules, staged);
  const {mode} = input.request;
  const splitByStock = staged && !patternConstraint && mode === 'bd';
  let partitions = partitionExactMounts(compiled, restrictions, workers, splitByStock ? '3' : undefined, jobs);
  const initialCount = partitions.length;
  if (staged && jobs > workers && mode === 'sol' && partitions[0].path === '11') {
    partitions = partitionExactMounts(compiled, restrictions, workers, '11', Math.max(jobs, 64));
    // Start the optics with the largest downstream mount domains first.
    const descendants = new Map();
    for (const group of compiled.groups) {
      if (group.path !== '11') continue;
      descendants.set(group.host, group.slots.reduce((count, slot) => count + slot.options.length, 0));
    }
    const workload = part => part.choices.reduce((count, item) => count + 1 + (descendants.get(item) ?? 0), 0);
    partitions.sort((a, b) => workload(b) - workload(a));
  }
  if (splitByStock && jobs > 1 && input.pack.weaponId === '18040000003') {
    const magazines = [...compiled.players.values()].filter(({path, value}) =>
      path === '5' && typeof value === 'string' && restrictions.get(value) !== 0).map(({item}) => item);
    if (magazines.includes(m250Monolith)) {
      const choices = [m250Monolith, null, ...magazines.filter(item => item !== m250Monolith).sort()];
      let nextId = partitions.length;
      partitions = partitions.flatMap(partition => {
        if (partition.path !== '3' || partition.secondary_path !== undefined ||
            partition.choices.length !== 1 || !m250MagazineSplitStocks.has(partition.choices[0]) ||
            nextId + choices.length - 1 > 128) return [partition];
        return choices.map((item, index) => ({...partition, id: index === 0 ? partition.id : nextId++,
          secondary_path: '5', secondary_choices: [item]}));
      });
    }
  }
  if (splitByStock && jobs > 1 && partitions.length === initialCount && partitions.length < 128) {
    partitions = splitExactComboPartition(input.pack, compiled, restrictions, partitions, resolve);
  }
  validateExactMountPartitions(compiled, restrictions, partitions);
  return partitions;
}

// Prepare legal mount layouts for heuristic ranking before the CPU Max pass.
export function sampleOrdinaryGpuStarts(input, modules, partitions, rowsPerPartition, expired) {
  const {pack, request} = input;
  const {kernel, curves} = modules;
  const {mode, settings, resolve, scorer, compiled, restrictions} = prepareExactOrdinary(input, modules, true);
  const candidates = [];
  if (!scorer.solverPlan.chartPattern || !scorer.weights.pattern) return {candidates};
  const checkpoint = () => { if (expired()) throw stopped; };
  const stopped = Symbol('GPU sample complete');
  const controlsFor = createOrdinaryControls(pack, maximumOrderingRequest(input), curves);
  const iterators = partitions.map(partition => {
    // Partition constraints are local to each sampler's mount model.
    const model = Object.assign(Object.create(Object.getPrototypeOf(compiled.model)), compiled.model,
      {constraints: compiled.model.constraints.slice()});
    const shard = {...compiled, model};
    const restricted = excludeRootOccupancyConflicts(pack, shard,
      restrictExactMountPartition(shard, restrictions, partition), partition);
    return createMountSearch(shard).enumerate(restricted, checkpoint);
  });
  try {
    for (let round = 0; round < rowsPerPartition && iterators.some(Boolean); round++) {
      for (let index = 0; index < iterators.length; index++) {
        if (!iterators[index]) continue;
        checkpoint();
        const {value: config, done} = iterators[index].next();
        if (done) {
          iterators[index] = null;
          continue;
        }
        const build = resolve(config);
        const tunes = {};
        for (const {path, id, positions} of controlsFor(build, true)) {
          (tunes[path] ??= {})[id] = positions[0];
        }
        const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
        if (Object.entries(settings.minimums).some(([key, minimum]) =>
          minimum - state.numeric.mainAttr[statIds[key]] > 1e-8)) continue;
        const chart = timedRecoil(pack, build, tunes, {...request, shot_count: 20}, modules,
          {abstractProfile: true, pointsOnly: true, state});
        if (chart.status !== 'modeled' || chart.points.length !== 20 ||
            chart.points.at(-1).time_ms - chart.points[0].time_ms < 200) continue;
        candidates.push({config, partitionId: partitions[index].id, points: chart.points,
          components: scorer.otherComponents(state)});
      }
    }
  } catch (error) {
    if (error !== stopped) throw error;
  }
  return {candidates, objectives: scorer.objectives};
}

function ordinaryResult({input, modules, archive, maximum, scorer, patternConstraint, budget, solver, certified}) {
  const {pack, request} = input;
  const {mode} = request;
  const {exhausted} = solver;
  const detailedLimits = request.stat_limits ?? {};
  const detailedStatsFor = createDetailedStatEvaluator(pack, mode, detailedLimits, modules);
  const scope = 'Ordinary attachment identities and all legal tuning positions under the modeled catalog rules';
  const results = maximum ? Object.entries(categories(archive, maximum)).filter(([, row]) => row)
    .map(([label, row]) => {
      const build = modules.curves.o(pack, row.config, mode);
      const details = detailedStatsFor?.(build, row.tunes);
      if (details && details.detailedViolation !== 0) throw Error('Exact ordinary result failed detailed stat replay');
      const raw = scorer.raw(build, row.tunes);
      const [loss, handling] = scorer.objectives(raw);
      if (loss !== row.loss || handling !== row.handling ||
          JSON.stringify(raw) !== JSON.stringify(row.components) ||
          (patternConstraint && raw.pattern > patternConstraint.maximum)) {
        throw Error('Exact ordinary result failed native score replay');
      }
      return {...row, ...(details && {detailedValues: details.detailedValues}), label, budget, status: 'best_found',
        proof: (certified ? certified.has(label) : exhausted) ? 'Proven optimal' : 'Best found',
        recoil_path: timedRecoil(pack, build, row.tunes, request, modules)};
    }) : [{label: 'Max', status: exhausted ? 'not_found' : 'unresolved',
      reason: exhausted ? 'No qualifying build exists in the modeled ordinary domain.' : 'The deadline passed before a qualifying ordinary build was found.'}];
  solver.proven = Object.fromEntries([['maximum', 'Max'], ['minimum', 'Min'], ['balanced', 'Balanced']]
    .map(([key, label]) => [key, results.some(row => row.label === label && row.proof === 'Proven optimal')]));
  solver.infeasible = exhausted && !maximum;
  return {weapon_id: pack.weaponId, mode, preset: 'recoil', weights: scorer.weights, baseline: scorer.baseline,
    score_direction: 'higher', proof_scope: scope, pattern_constraint: patternConstraint,
    ...(detailedStatsFor && {stat_limits: detailedLimits}), results, solver};
}

function mergeShards(partitions, shards, phase) {
  const seen = new Set();
  const archive = new Map();
  let maximum;
  const pruning = {};
  for (const shard of shards) {
    const partition = partitions.find(part => part.id === shard.partition_id);
    if (!partition || seen.has(shard.partition_id) || !Array.isArray(shard.price_archive) || shard.phase !== phase) {
      throw Error('Unexpected exact ordinary shard');
    }
    seen.add(shard.partition_id);
    for (const row of shard.price_archive) {
      if (!exactMountPartitionContains(partition, row.config)) throw Error('Witness outside its exact ordinary partition');
      if (!archive.has(row.cost) || stronger(row, archive.get(row.cost))) archive.set(row.cost, row);
      if (!maximum || stronger(row, maximum)) maximum = row;
    }
    for (const [key, value] of Object.entries(shard.solver.pruning)) {
      pruning[key] = (pruning[key] ?? 0) + value;
    }
  }
  const sum = key => shards.reduce((total, shard) => total + shard.solver[key], 0);
  const exhausted = seen.size === partitions.length && partitions.length > 0 && shards.every(shard => shard.solver.exhausted);
  const solver = {name: 'Exact ordinary', exhausted, workers: partitions.length, layouts: sum('layouts'), evaluated: sum('evaluated'), nodes: sum('nodes'),
    pruning, elapsed_ms: Math.max(0, ...shards.map(shard => shard.solver.elapsed_ms)),
    partitions: partitions.map(part => {
      const shard = shards.find(row => row.partition_id === part.id);
      return {...part, exhausted: shard?.solver.exhausted ?? false, layouts: shard?.solver.layouts,
        evaluated: shard?.solver.evaluated, nodes: shard?.solver.nodes, elapsed_ms: shard?.solver.elapsed_ms,
        calibration_ms: shard?.solver.calibration_ms, mount_pruning: shard?.solver.mount_pruning};
    })};
  return {archive, maximum, solver};
}

export function combineExactOrdinaryShards(partitions, shards, input, modules) {
  const {scorer, patternConstraint, compiled, restrictions} = prepareExactOrdinary(input, modules);
  validateExactMountPartitions(compiled, restrictions, partitions);
  return ordinaryResult({input, modules, ...mergeShards(partitions, shards),
    scorer, patternConstraint, budget: compiled.budget});
}

function useStoredOrdinaryStarts(input) {
  const {pack, request, solver_starts: starts} = input;
  return request.mode === 'bd' &&
    starts?.weapon_id === pack.weaponId &&
    (Array.isArray(starts.ordinary_starts) || Array.isArray(starts.starts)) &&
    !request.config?.length && !request.fixed?.length && !request.ammoItemId &&
    request.pattern_reduction_percent === undefined && !Object.keys(request.minimum_stats ?? {}).length;
}

function storedRecoilStarts(input) {
  const {request, solver_starts: catalog} = input;
  if (!useStoredOrdinaryStarts(input) || !Array.isArray(catalog.starts)) return [];
  return catalog.starts.filter(row => row?.preset === 'recoil' && row.source_mode === request.mode &&
    Array.isArray(row.config) && row.tunes && typeof row.tunes === 'object');
}

function maximumOrderingRequest(input) {
  const {request} = input;
  const start = storedRecoilStarts(input)
    .reduce((best, row) => (!best || row.config.length > best.config.length) ? row : best, null);
  return start ? {...request, config: start.config, tunes: start.tunes} : request;
}

function replayOrdinaryStarts(input, modules, compiled, restrictions, scorer, patternConstraint) {
  const {pack, request, shop, prices, solver_starts, ordinary_starts = []} = input;
  const curated = useStoredOrdinaryStarts(input) && Array.isArray(solver_starts.ordinary_starts)
    ? solver_starts.ordinary_starts : storedRecoilStarts(input);
  const starts = [...curated, ...ordinary_starts];
  if (!starts.length) return [];
  const {curves, kernel} = modules;
  const {mode, fixed = []} = request;
  const {minimums, detailedLimits} = policy(request);
  const detailedStatsFor = createDetailedStatEvaluator(pack, mode, detailedLimits, modules);
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const search = createMountSearch(compiled);
  const decisions = [...compiled.players.values()].filter(player => typeof player.value === 'string');
  const result = [];
  for (const start of starts) {
    try {
      const {config, tunes} = start;
      const build = curves.o(pack, config, mode);
      if (configKey(build.config) !== configKey(config) || !retainsFixedSlots(build, fixed)) continue;
      const selected = new Set(config.map(row => row.slotPath + '|' + row.itemId));
      if (decisions.filter(player => selected.has(player.path + '|' + player.item)).length !== selected.size) continue;
      const candidate = new Map(restrictions);
      let excluded = false;
      for (const {path, item, value} of decisions) {
        const chosen = Number(selected.has(path + '|' + item));
        if (chosen && restrictions.get(value) === 0) {
          excluded = true;
          break;
        }
        candidate.set(value, chosen);
      }
      if (excluded || search.enumerate(candidate).next().done) continue;
      for (const [path, values] of Object.entries(tunes)) {
        const mounted = build.mounted.find(row => row.slotPath === path);
        if (!mounted) throw Error('Start tuning requires its attachment');
        for (const [id, value] of Object.entries(values)) {
          const control = curves.c(pack, mounted, id);
          if (!control || control.enabled === false || !curves.n(control).includes(value)) {
            throw Error('Start tuning is outside the native grid');
          }
        }
      }
      const cost = mode === 'mp' ? null : build.mounted.filter(row => row.source === 'equipped')
        .reduce((sum, row) => sum + costs[row.itemId], 0);
      if (cost !== null && (!Number.isFinite(cost) || cost > compiled.budget)) continue;
      const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
      const stats = ordinaryStats(state);
      if (shortfall(stats, minimums) > 1e-8) continue;
      if (detailedStatsFor && detailedStatsFor(build, tunes, state).detailedViolation !== 0) continue;
      const components = scorer.raw(build, tunes, state);
      if (patternConstraint && components.pattern > patternConstraint.maximum) continue;
      const [loss, handling] = scorer.objectives(components);
      if (!Number.isFinite(loss) || !Number.isFinite(handling)) continue;
      result.push({cost, loss, handling, score: 100 - loss, components, stats,
        config: build.config, tunes, mounted: build.mounted});
    } catch {
      // A stale start can be skipped without affecting the search domain.
    }
  }
  return result;
}

function* exactOrdinaryPhases(partitions, input, modules) {
  const {scorer, patternConstraint, compiled, restrictions} = prepareExactOrdinary(input, modules, true);
  validateExactMountPartitions(compiled, restrictions, partitions);
  const archive = new Map();
  const certified = new Set();
  const phases = [];
  let maximum;
  for (const row of replayOrdinaryStarts(input, modules, compiled, restrictions, scorer, patternConstraint)) {
    if (!archive.has(row.cost) || stronger(row, archive.get(row.cost))) archive.set(row.cost, row);
    if (!maximum || stronger(row, maximum)) maximum = row;
  }
  function* run(phase) {
    const merged = mergeShards(partitions, yield phase, phase.kind);
    phases.push({phase: phase.kind, ...merged.solver});
    for (const row of merged.archive.values()) {
      if (!archive.has(row.cost) || stronger(row, archive.get(row.cost))) archive.set(row.cost, row);
      if (!maximum || stronger(row, maximum)) maximum = row;
    }
    return merged.solver.exhausted;
  }
  let exhausted = yield* run({kind: 'maximum', incumbent: maximum});
  if (exhausted && maximum) {
    certified.add('Max');
    if (maximum.cost !== null && maximum.score > 0) {
      const originalMaximum = maximum;
      exhausted = yield* run({kind: 'minimum', maximum, incumbent: categories(archive, maximum).Min ?? maximum});
      if (maximum !== originalMaximum) throw Error('Minimum phase contradicted certified Maximum');
      if (exhausted) {
        certified.add('Min');
        const {Min: minimum, Balanced: incumbent} = categories(archive, maximum);
        if (minimum && maximum.score > minimum.score) {
          exhausted = yield* run({kind: 'balanced', maximum, minimum, incumbent});
          if (maximum !== originalMaximum || categories(archive, maximum).Min !== minimum) {
            throw Error('Balanced phase contradicted certified endpoints');
          }
          if (exhausted) certified.add('Balanced');
        }
      }
    }
  }
  const solver = {...phases.at(-1), exhausted, phases};
  for (const key of ['layouts', 'evaluated', 'nodes', 'elapsed_ms']) {
    solver[key] = phases.reduce((sum, row) => sum + row[key], 0);
  }
  solver.partitions = solver.partitions.map(part => ({
    ...part, exhausted: phases.every(phase => phase.partitions.find(row => row.id === part.id)?.exhausted),
  }));
  return ordinaryResult({input, modules, archive, maximum, scorer, patternConstraint, budget: compiled.budget, solver, certified});
}

export function createExactOrdinaryCoordinator(partitions, input, modules) {
  const phases = exactOrdinaryPhases(partitions, input, modules);
  let step = phases.next();
  const current = () => step.done ? {result: step.value} : {phase: step.value};
  return {
    current,
    accept(shards) {
      if (step.done) throw Error('Unexpected extra exact ordinary phase');
      step = phases.next(shards);
      return current();
    },
  };
}

export async function runExactOrdinaryPhases(partitions, execute, input, modules) {
  const coordinator = createExactOrdinaryCoordinator(partitions, input, modules);
  let next = coordinator.current();
  while (next.phase) next = coordinator.accept(await execute(next.phase));
  return next.result;
}

export function advanceExactOrdinaryPhases(partitions, reports, input, modules) {
  const coordinator = createExactOrdinaryCoordinator(partitions, input, modules);
  for (const shards of reports) coordinator.accept(shards);
  return coordinator.current();
}

export function solveExactOrdinary(input, modules, {
  pruneCalibration = true, pruneMounts = pruneCalibration, partition = null, collectArchive = false, deadlineEpochMs,
  sharedIncumbents, phase, diagnoseRootCuts = false, rankedStarts = [], variableNormLower, reserveMountCache,
} = {}) {
  if (phase && !collectArchive) throw Error('An ordinary phase requires a shard archive');
  const start = performance.now();
  const {pack, request, shop, prices} = input;
  const {curves, kernel} = modules;
  const {settings, mode, fixed, limit, resolve, scorer, patternConstraint, compiled, restrictions: baseRestrictions, locked} =
    prepareExactOrdinary(input, modules, Boolean(phase));
  const hasStatFloors = Object.keys(settings.minimums).length > 0;
  const detailedStatsFor = createDetailedStatEvaluator(pack, mode, settings.detailedLimits, modules);
  const restrictions = excludeRootOccupancyConflicts(pack, compiled,
    restrictExactMountPartition(compiled, baseRestrictions, partition), partition);
  const coverReuse = phase?.kind === 'maximum' && pruneMounts && !detailedStatsFor
    ? reuseEquivalentCoverSubtrees(input, compiled, modules, restrictions, partition, scorer) : null;
  const priorityPaths = exactMountPartitionRestrictions(partition).map(([path]) => path);
  if (scorer.solverPlan.chartPattern && (!phase || ['maximum','balanced'].includes(phase.kind))) {
    const choices = [...compiled.players.values()]
      .filter(({value}) => typeof value === 'string' && restrictions.get(value) !== 0);
    for (const path of firingTimingSlotOrder(pack, mode, choices)) {
      if (!priorityPaths.includes(path)) priorityPaths.push(path);
    }
  }
  if (mode === 'bd' && !patternConstraint && ['maximum','balanced'].includes(phase?.kind)) {
    // Try common recoil-changing mounts before less relevant choices.
    for (const path of ['2', '2/6', '1', '4/8', '2/47', '1/43', '11']) {
      if (!priorityPaths.includes(path)) priorityPaths.push(path);
    }
  }
  if (phase) {
    const affected = new Map();
    for (const {path, item, value} of compiled.players.values()) {
      if (typeof value !== 'string' || restrictions.get(value) === 0) continue;
      const part = pack.parts[item];
      const effects = pack.effectsByItemId?.[item]?.[mode] ??
        pack.effectSets?.[part?.effectSetIds?.[mode]]?.operations ?? [];
      const tunings = (part?.tuneIds ?? []).flatMap(id => pack.tunes[id]?.functions ?? []);
      const scored = effects.concat(tunings).some(({target}) =>
        /^(?:GRecoil_|GGunkick|AimingId\.RecoilId|FireInterval|GRateOfFire|WeaponMainAttribute\.MainAttrValues\.[36]$)/.test(target));
      if (scored) affected.set(path, (affected.get(path) ?? 0) + 1);
    }
    for (const [path] of [...affected].sort(([a, countA], [b, countB]) =>
      a.split('/').length - b.split('/').length || countB - countA || a.localeCompare(b))) {
      if (!priorityPaths.includes(path)) priorityPaths.push(path);
    }
  }
  const search = createMountSearch(compiled, {priorityPaths});
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const archive = new Map();
  const deadline = deadlineEpochMs === undefined
    ? (limit === 0 ? Infinity : start + limit * 1000)
    : performance.now() + (deadlineEpochMs - Date.now());
  const timeout = Symbol('exact ordinary deadline');
  const tableCache = new Map();
  const orderingRequest = phase?.kind === 'maximum' ? maximumOrderingRequest(input) : request;
  const controlsFor = createOrdinaryControls(pack, orderingRequest, curves, Boolean(detailedStatsFor));
  const pruning = {bounded_layouts: 0, fallback_layouts: 0, pattern_cuts: 0, loss_cuts: 0,
    root_pattern_cuts: 0, root_loss_cuts: 0,
    invariant_controls: 0, handling_controls: 0, chart_memo_hits: 0, chart_memo_misses: 0,
    pattern_program_cuts: 0, max_program_cuts: 0, selective_legacy_checks: 0, selective_legacy_cuts: 0,
    equivalent_cover_choices: coverReuse?.excluded_choices ?? 0};
  if (diagnoseRootCuts) pruning.root_loss_cuts_without_kick = 0;
  const memoChart = phase ? createOrdinaryChartMemo(pruning) : undefined;
  const projectedCharts = phase && scorer.solverPlan.chartPattern ? new Map() : undefined;
  const rejectedPatterns = new Set();
  const rejectedMaximum = new Map();
  let calibrationMs = 0;
  let maximum, evaluated = 0, layouts = 0, nodes = 0, lastProgress = start, exhausted = false;
  const maximumPhase = phase?.kind === 'maximum';
  const maximumLoss = () => Math.min(maximum?.loss ?? Infinity, sharedIncumbents?.lossAt(null) ?? Infinity,
    maximumPhase ? phase.incumbent?.loss ?? Infinity : Infinity);
  const lossAt = cost => Math.min(archive.get(cost)?.loss ?? Infinity, sharedIncumbents?.lossAt(cost) ?? Infinity);
  const stage = phase && createExactOrdinaryPhase(phase, compiled.budget,
    () => sharedIncumbents?.lossAt(null) ?? Infinity, sharedIncumbents);
  const legacyNormLower = scorer.solverPlan.chartPattern || scorer.triggerPattern ? undefined : variableNormLower;
  // A branch rejected by its conservative score bound needs no legality check.
  const scoreFirst = maximumPhase && !patternConstraint && ['bd','sol'].includes(mode);
  const largerMountCache = !reserveMountCache && maximumPhase && mode === 'bd';
  // Mount bounds also enclose camera and kick for automatic and single-trigger patterns.
  const mountBound = pruneMounts ? createExactOrdinaryMountBound({pack, request, compiled, modules, scorer, patternConstraint,
    getIncumbentLoss: stage ? undefined : () => lossAt(null), getPriceLoss: stage ? undefined : lossAt,
    phaseCut: stage?.mountCut, finiteKick: maximumPhase || (phase?.kind === 'balanced' && !patternConstraint),
    budgetMainStats: maximumPhase && mode === 'bd', largerMountCache, reserveMountCache, variableNormLower,
    diagnoseRootCuts}) : null;
  const checkpoint = () => {
    input.signal?.throwIfAborted();
    const now = performance.now();
    if (now >= deadline) throw timeout;
    if (now - lastProgress < 250) return;
    lastProgress = now;
    input.onProgress?.({phase: 'exact_ordinary', category: phase?.kind, evaluated, tree_nodes: nodes, layouts, candidates: archive.size,
      calibration_evaluations: evaluated, best_loss: maximumPhase ? maximumLoss() : maximum?.loss,
      mount_bound_cuts: mountBound?.cutCount() ?? 0, price_ceiling_cuts: pruning.price_ceiling_cuts ?? 0,
      root_lower_loss: maximumPhase ? mountBound?.rootLowerLoss() ?? 0 : undefined,
      scored_per_second: evaluated * 1000 / (now - start)});
  };
  const referenceConfig = new Map((orderingRequest.config ?? []).map(row => [row.slotPath, row.itemId]));
  const seed = new Map();
  for (const player of compiled.players.values()) {
    if (typeof player.value !== 'string') continue;
    seed.set(player.value, Number(restrictions.get(player.value) !== 0 &&
      (locked(player.path, player.item) || referenceConfig.get(player.path) === player.item)));
  }
  const calibrationStats = createCalibrationStatEvaluator(pack,kernel,mode);
  const scoreLayout = (config, seedOnly = false) => {
    const build = resolve(config);
    if (configKey(config) !== configKey(build.config) || !retainsFixedSlots(build, fixed)) {
      throw Error('Ordinary mount model and native resolver disagree');
    }
    const cost = mode === 'mp' ? null : build.mounted.filter(row => row.source === 'equipped')
      .reduce((total, row) => total + costs[row.itemId], 0);
    if (cost !== null && (!Number.isFinite(cost) || cost > compiled.budget + 1e-8)) {
      throw Error('Ordinary mount model and native price disagree');
    }
    if (stage && !stage.eligibleCost(cost)) return;
    const controls = controlsFor(build, seedOnly, pruneCalibration && !detailedStatsFor);
    if (tableCache.size >= 2048) tableCache.clear();
    let bound = !seedOnly && controls.length && pruneCalibration
      ? prepareOrdinaryBound({pack, build, mode, controls, modules, scorer, tableCache, memoChart,
        projectedCharts, firing: request.firing, variableNormLower: legacyNormLower}) : null;
    if (bound) pruning.bounded_layouts++;
    else if (!seedOnly && controls.length) pruning.fallback_layouts++;
    const cut = (kickNode, root = false) => {
      if (!bound) return false;
      checkpoint();
      try {
        const pattern = bound.patternLower();
        if (patternConstraint && pattern > patternConstraint.maximum) {
          pruning.pattern_cuts++;
          if (root) pruning.root_pattern_cuts++;
          return true;
        }
        const incumbent = maximumPhase ? maximumLoss() : lossAt(cost);
        if (stage || Number.isFinite(incumbent)) {
        const lower = bound.lossLower(pattern, kickNode?.minimum);
          if (lower > incumbent || stage?.layoutCut(lower, cost)) {
            pruning.loss_cuts++;
            if (root) {
              pruning.root_loss_cuts++;
              if (diagnoseRootCuts) {
                const withoutKick = bound.lossLower(pattern, 0);
                if (withoutKick > incumbent || stage?.layoutCut(withoutKick, cost)) {
                  pruning.root_loss_cuts_without_kick++;
                }
              }
            }
            return true;
          }
        }
      } catch {
        bound = null;
      }
      return false;
    };
    if (cut(undefined, true)) return;
    if (bound && maximumPhase && !scorer.solverPlan.chartPattern && !scorer.triggerPattern && !legacyNormLower) {
      const gridCut = cutsSmallLegacyGrid(bound, maximumLoss(), patternConstraint?.maximum);
      if (gridCut !== null) pruning.selective_legacy_checks++;
      if (gridCut) {
        pruning.selective_legacy_cuts++;
        return;
      }
    }
    const patternProgram = phase && patternConstraint && bound ? bound.patternProgramKey() : undefined;
    if (patternProgram !== undefined && rejectedPatterns.has(patternProgram)) {
      pruning.pattern_program_cuts++;
      return;
    }
    const lossProgram = maximumPhase && bound ? bound.lossProgramKey() : undefined;
    const previousCutoff = rejectedMaximum.get(lossProgram);
    if (previousCutoff !== undefined && maximumLoss() <= previousCutoff) {
      pruning.max_program_cuts++;
      return;
    }
    if (bound) {
      // Score-equivalent or dominated positions can differ in constrained stats.
      if (!detailedStatsFor) {
        const {inert, handlingPositions} = bound;
        pruning.invariant_controls += inert.size;
        for (const index of inert) controls[index].positions = controls[index].positions.slice(0, 1);
        pruning.handling_controls += handlingPositions.size;
        for (const [index, value] of handlingPositions) controls[index].positions = [value];
      }
      const {kick} = bound;
      if (kick) {
        const {indices} = kick;
        controls.sort((a, b) => Number(indices.has(a.index)) - Number(indices.has(b.index)));
      }
    }
    const tunes = {};
    let scoredLayout = false;
    const score = () => {
      checkpoint();
      evaluated++;
      const state = scoredLayout && Object.keys(tunes).length
        ? calibrationStats.evaluate(build,tunes) : kernel.u(pack,build,{mode,tacticalEffective:true,tunes});
      scoredLayout = true;
      const stats = hasStatFloors ? ordinaryStats(state) : undefined;
      if (stats && shortfall(stats, settings.minimums) > 1e-8) return;
      const components = scorer.raw(build, tunes, state, bound?.project);
      if (patternConstraint && components.pattern > patternConstraint.maximum) return;
      const [loss, handling] = scorer.objectives(components);
      if (!Number.isFinite(loss) || !Number.isFinite(handling)) throw Error('Nonfinite ordinary objective');
      const row = {cost, loss, handling, score: 100 - loss};
      if (stage && !stage.eligibleScore(row.score)) return;
      if (archive.has(cost) && !stronger(row, archive.get(cost))) return;
      if (detailedStatsFor && detailedStatsFor(build, tunes, state).detailedViolation !== 0) return;
      Object.assign(row, {stats: stats ?? ordinaryStats(state), components, config: build.config, tunes: structuredClone(tunes),
        mounted: build.mounted});
      archive.set(cost, row);
      stage?.observe(row);
      sharedIncumbents?.publish(cost, loss);
      if (phase?.kind === 'maximum') sharedIncumbents?.publish(null, loss);
      if (!maximum || stronger(row, maximum)) maximum = row;
    };
    const visit = (depth, kickNode) => {
      if (depth === controls.length) return score();
      const {path, id, index, positions} = controls[depth];
      const values = tunes[path] ??= {};
      const axisIndex = bound?.byIndex.get(index);
      if (axisIndex === undefined) {
        const kick = bound?.kick;
        const kickControl = kick?.indices.has(index);
        const children = kickControl ? kickNode?.children : undefined;
        for (let offset = 0; offset < positions.length; offset++) {
          const child = children?.[offset] ?? (kickControl ? kick.select?.(index, offset) : undefined);
          if (child && cut(child)) continue;
          values[id] = positions[offset];
          visit(depth + 1, child ?? kickNode);
        }
        return;
      }
      const box = bound.box;
      const visitRange = (lo, hi) => {
        box[axisIndex] = [lo, hi];
        if (cut()) return;
        if (lo === hi) {
          values[id] = positions[lo];
          visit(depth + 1, kickNode);
          return;
        }
        const middle = (lo + hi) >> 1;
        visitRange(lo, middle);
        visitRange(middle + 1, hi);
      };
      visitRange(0, positions.length - 1);
      box[axisIndex] = [0, positions.length - 1];
    };
    const previousEvaluated = evaluated;
    const previousLossCuts = pruning.loss_cuts;
    const previousPatternCuts = pruning.pattern_cuts;
    visit(0, bound?.kick?.root);
    if (patternProgram !== undefined && bound && evaluated === previousEvaluated &&
        pruning.loss_cuts === previousLossCuts && pruning.pattern_cuts - previousPatternCuts >= 16) {
      // Every rejected range was excluded by the fixed cap. The exact axis
      // program and chart are sufficient to replay that exclusion elsewhere.
      if (rejectedPatterns.size >= 1024) rejectedPatterns.delete(rejectedPatterns.values().next().value);
      rejectedPatterns.add(patternProgram);
    }
    if (lossProgram !== undefined && bound && evaluated === previousEvaluated &&
        pruning.loss_cuts > previousLossCuts &&
        pruning.loss_cuts - previousLossCuts + pruning.pattern_cuts - previousPatternCuts >= 16) {
      // The Max cutoff is nonincreasing. A cutoff at least this strict
      // suffices to repeat every loss cut made during this traversal.
      if (rejectedMaximum.size >= 1024) rejectedMaximum.delete(rejectedMaximum.keys().next().value);
      rejectedMaximum.set(lossProgram, maximumLoss());
    }
  };
  const tick = () => { nodes++; checkpoint(); };
  try {
    if (maximumPhase) for (const config of rankedStarts) {
      if (exactMountPartitionContains(partition, config)) scoreLayout(config, true);
    }
    for (const config of search.enumerate(seed, tick)) {
      if (exactMountPartitionContains(partition, config)) scoreLayout(config, true);
    }
    for (const config of search.enumerate(restrictions, tick, {
      priority: (path, item) => referenceConfig.get(path) === item ? -1 : item === null ? 0 : 1,
      prune: stage ? branch => stage.costCut(branch) || mountBound?.prune(branch) : mountBound?.prune,
      priceBudget: stage?.priceBudget ?? mountBound?.priceBudget,
      priceCeiling: stage?.priceCeiling,
      stats: stage?.priceCeiling ? pruning : undefined,
      pruneLeaves: Boolean(stage),
      pruneBeforeFeasibility: scoreFirst,
    })) {
      const layoutStart = performance.now();
      try {
        scoreLayout(config);
      } finally {
        calibrationMs += performance.now() - layoutStart;
      }
      layouts++;
    }
    checkpoint();
    exhausted = true;
  } catch (error) {
    if (error !== timeout) throw error;
  }
  const mountPruning = mountBound?.getStats();
  const solver = {name: 'Exact ordinary', exhausted, layouts, evaluated, nodes, pruning,
    mount_pruning: mountPruning, calibration_ms: calibrationMs, elapsed_ms: performance.now() - start};
  if (maximumPhase) {
    solver.root_lower_loss = mountBound?.rootLowerLoss() ?? 0;
    solver.best_loss = Number.isFinite(maximumLoss()) ? maximumLoss() : null;
  }
  if (collectArchive) return {partition_id: partition?.id ?? 0, price_archive: [...archive.values()], solver,
    ...(phase ? {phase: phase.kind} : {})};
  return ordinaryResult({input, modules, archive, maximum, scorer,
    patternConstraint, budget: compiled.budget, solver});
}
