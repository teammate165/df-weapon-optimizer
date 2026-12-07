import {createCalibrationStatEvaluator} from './shared_stats.mjs?v=49a4e1ba19ef1cbc';
import {createDetailedStatEvaluator, ignoredStatLimits} from './detailed_stat_values.mjs?v=49a4e1ba19ef1cbc';
import {retainsFixedSlots} from './optimizer_mounts.mjs?v=49a4e1ba19ef1cbc';
import {compileMounts} from './scip_mount_model.mjs?v=49a4e1ba19ef1cbc';
import {createMountSearch} from './mount_search.mjs?v=49a4e1ba19ef1cbc';
import {createChoiceGroups} from './choice_groups.mjs?v=49a4e1ba19ef1cbc';
import {configKey} from './exhaustive_attachment_gate.mjs?v=49a4e1ba19ef1cbc';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs?v=49a4e1ba19ef1cbc';
import {presets} from './optimizer_presets.mjs?v=49a4e1ba19ef1cbc';
import {firingTimingChoices, firingTimingSlotOrder, timedRecoil} from './timed_recoil.mjs?v=49a4e1ba19ef1cbc';
import {createOrdinaryChartMemo, createOrdinaryControls, cutsSmallLegacyGrid, prepareOrdinaryBound,
  prepareOrdinaryStatBound, ordinaryConstrainedTuneTargets, restrictOrdinaryScoreRanges,
  reduceOrdinaryStatControls} from './exact_ordinary_bounds.mjs?v=49a4e1ba19ef1cbc';
import {createExactOrdinaryMountBound} from './exact_ordinary_mount_bounds.mjs?v=49a4e1ba19ef1cbc';
import {compareOrdinaryRows, compareOrdinaryScores, createExactOrdinaryPhase,
  ordinaryBalancedMerit} from './exact_ordinary_phase.mjs?v=49a4e1ba19ef1cbc';
import {partitionExactMounts, restrictExactMountPartition, exactMountPartitionContains,
  exactMountPartitionRestrictions, excludeRootOccupancyConflicts, exactComboChoices, partitionExactIdentities,
  validateExactMountPartitions, exactMountChoices, withExactPartitionChoices, splitExactPartition,
  validateExactPartitionSplits} from './exact_ordinary_partitions.mjs?v=49a4e1ba19ef1cbc';
import {reuseEquivalentCoverSubtrees} from './exact_ordinary_subtrees.mjs?v=49a4e1ba19ef1cbc';
import {createPatchSymmetry} from './exact_ordinary_symmetry.mjs?v=49a4e1ba19ef1cbc';
import {createPatchPackages} from './exact_ordinary_patch_packages.mjs?v=49a4e1ba19ef1cbc';
import {packStatDirections, primaryObjectiveDirections, requestStatDirections} from './stat_directions.mjs?v=49a4e1ba19ef1cbc';
import {addDomainReduction, mergeDomainReductions, zeroRestrictions} from './exact_ordinary_domain.mjs?v=49a4e1ba19ef1cbc';
import {ordinaryPriorityTargetPattern} from './stat_targets.mjs?v=49a4e1ba19ef1cbc';
import {deterministicNorm, deterministicNormFloor} from '../optimization/deterministic-norm.mjs?v=49a4e1ba19ef1cbc';

const stronger = (a, b) => compareOrdinaryRows(a, b) < 0;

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
  const scoring = {pack, request, ...modules, mode, resolve};
  let scorer = presets.recoil.create(scoring);
  if (input.portableLegacyNorm && !scorer.solverPlan.chartPattern && !scorer.triggerPattern) {
    scorer = presets.recoil.create({...scoring, recoilNorm: deterministicNorm});
  }
  const patternConstraint = createPatternConstraint(scorer, resolve, request, settings.patternReduction);
  const compiled = compileMounts({...input, allowEmptyRisers: true}, kernel);
  const groups = createChoiceGroups({pack, mode, shop, prices, kernel, curves, preset: scorer, fixed, forbiddenItems: settings.forbiddenItems});
  const policyRemovals = groups.constrain(compiled, {preserveIdentities: true, preserveBundled: true});
  // Exact ordinary owns the full attachment combination stage, including
  // patches and lasers. Their mode-effective stat writes must be available to
  // feasibility bounds as well as the final native scorer.
  const restrictions = new Map();
  const locked = (path, item) => fixed.some(row => !row.keepDefault && row.slotPath === path && row.itemId === item);
  let samePrice = 0;
  // Identical native stat programs preserve detailed limits as well as score.
  if (groupEquivalentPrices) {
    for (const [variable, value] of groups.exactPriceRestrictions(compiled, request.config)) {
      restrictions.set(variable, value);
      if (value === 0) samePrice++;
    }
  }
  const domainReductions = requestDomainReductions(input, compiled, policyRemovals, restrictions, samePrice);
  return {settings, mode, fixed, limit, resolve, scorer, patternConstraint, compiled, restrictions, locked, domainReductions};
}

// Request-level search-scope accounting (tools/exact_ordinary_domain.mjs). Runs once per prepare.
function requestDomainReductions({request, shop, prices}, compiled, policyRemovals, restrictions, samePrice) {
  const {mode, fixed = []} = request;
  const reductions = {};
  for (const [reason, count] of Object.entries(policyRemovals ?? {})) addDomainReduction(reductions, reason, count);
  const forbidden = new Set(request.forbidden_item_ids ?? []);
  const hidden = new Set(mode === 'bd' ? shop.hiddenItemIds : []);
  const quotes = mode === 'bd' ? shop.partCosts : prices;
  const locks = new Map(fixed.map(row => [row.slotPath, row.itemId]));
  for (const {path, item, value} of compiled.players.values()) {
    if (value === 0) {
      const priced = mode === 'mp' || (Number.isFinite(quotes?.[item]) && quotes[item] >= 0);
      addDomainReduction(reductions, forbidden.has(item) ? 'request_forbidden' : hidden.has(item) ? 'hidden_item' :
        !priced ? 'unpriced_item' : 'unexplained', 1);
    } else if (locks.has(path) && locks.get(path) !== item) addDomainReduction(reductions, 'request_lock', 1);
  }
  // Only the same-price grouping restricts choices at this stage; any other zero is unexplained.
  addDomainReduction(reductions, 'same_price_sight_magwell', samePrice);
  addDomainReduction(reductions, 'unexplained', zeroRestrictions(restrictions) - samePrice);
  return reductions;
}

// Search-scope check: does the request-level Exact ordinary domain still hold a
// legal build that mounts each `path|item` choice? Returns the request-level
// reductions too (tools/exact_ordinary_domain.mjs).
export function exactOrdinaryDomainContains(input, modules, keys, {staged = true} = {}) {
  const {compiled, restrictions, domainReductions} = prepareExactOrdinary(input, modules, staged);
  const search = createMountSearch(compiled);
  const contains = Object.fromEntries(keys.map(key => {
    const value = compiled.players.get(key)?.value;
    return [key, typeof value === 'string' && restrictions.get(value) !== 0 &&
      !search.enumerate(new Map(restrictions).set(value, 1)).next().done];
  }));
  return {contains, domain_reductions: domainReductions};
}

function ordinaryPartitionRules(pack, mode, choices, compiled, restrictions, resolve, fixedPaths) {
  const timing = firingTimingChoices(pack,mode,choices).flatMap(group =>
    [...group].sort(([a],[b])=>a.split('/').length-b.split('/').length||a.localeCompare(b)));
  // Attachments that change other slots split first, then firing timing (docs/optimization/problem_definition.md#exact-search-partition-identity).
  return [...exactComboChoices(pack,compiled,restrictions,resolve,fixedPaths),...timing];
}

export function planExactOrdinaryPartitions(input, modules, {workers = 4, jobs = workers, staged = false} = {}) {
  const {compiled, restrictions, patternConstraint, resolve, fixed} = prepareExactOrdinary(input, modules, staged);
  const {mode} = input.request;
  const preferredPath = staged && !patternConstraint && mode === 'bd' ? '3' : undefined;
  const fixedPaths = new Set(fixed.map(row => row.slotPath));
  let partitions = partitionExactMounts(compiled, restrictions, workers, preferredPath, jobs, fixedPaths);
  let identityPartitions;
  if (jobs > 1) {
    const choices = [...compiled.players.values()].filter(({path,value}) =>
      !fixedPaths.has(path) && typeof value === 'string' && restrictions.get(value) !== 0);
    const rules = ordinaryPartitionRules(input.pack,mode,choices,compiled,restrictions,resolve,fixedPaths);
    const domains = new Map();
    for (const {path,item} of choices) {
      if (!domains.has(path)) domains.set(path,[null]);
      domains.get(path).push(item);
    }
    for (const items of domains.values()) items.sort((a,b)=>a===null?-1:b===null?1:a.localeCompare(b));
    identityPartitions = partitionExactIdentities(domains,rules,jobs,preferredPath);
    if (identityPartitions) partitions = identityPartitions;
  }
  if (!identityPartitions && staged && jobs > workers && mode === 'sol' && partitions[0].path === '11') {
    partitions = partitionExactMounts(compiled, restrictions, workers, '11', Math.max(jobs, 64),fixedPaths);
    // Start the optics with the largest downstream mount domains first.
    const descendants = new Map();
    for (const group of compiled.groups) {
      if (group.path !== '11') continue;
      descendants.set(group.host, group.slots.reduce((count, slot) => count + slot.options.length, 0));
    }
    const workload = part => part.choices.reduce((count, item) => count + 1 + (descendants.get(item) ?? 0), 0);
    partitions.sort((a, b) => workload(b) - workload(a));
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
      const {seed, ...witness} = row;
      return {...witness, ...(details && {detailedValues: details.detailedValues}), label, budget, status: 'best_found',
        proof: (certified ? certified.has(label) : exhausted) ? 'Proven optimal' : 'Best found',
        recoil_path: timedRecoil(pack, build, row.tunes, request, modules)};
    }) : [{label: 'Max', status: exhausted ? 'not_found' : 'unresolved',
      reason: exhausted ? 'No qualifying build exists in the modeled ordinary domain.' : 'The deadline passed before a qualifying ordinary build was found.'}];
  solver.proven = Object.fromEntries([['maximum', 'Max'], ['minimum', 'Min'], ['balanced', 'Balanced']]
    .map(([key, label]) => [key, results.some(row => row.label === label && row.proof === 'Proven optimal')]));
  solver.infeasible = exhausted && !maximum;
  return {weapon_id: pack.weaponId, mode, preset: 'recoil', weights: scorer.weights, baseline: scorer.baseline,
    score_direction: 'higher', proof_scope: scope, pattern_constraint: patternConstraint,
    recoil_norm: scorer.normVersion,
    ...(detailedStatsFor && {stat_limits: detailedLimits}),
    ...(ignoredStatLimits(pack, detailedLimits).length && {ignored_stat_limits: ignoredStatLimits(pack, detailedLimits)}),
    results, solver};
}

function mergeShards(partitions, shards, phase) {
  const seen = new Set();
  const archive = new Map();
  let maximum;
  const pruning = {};
  // Shards arrive as workers finish. Merge them in partition order.
  // Split pieces have string ids ('24.1'); they sort after every numeric id.
  const order = (a, b) => typeof a !== typeof b ? (typeof a === 'string') - (typeof b === 'string') : (a > b) - (a < b);
  shards = [...shards].sort((a, b) => order(a.partition_id, b.partition_id));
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
    pruning, domain_reductions: mergeDomainReductions(...shards.map(shard => shard.solver.domain_reductions)),
    calibration: {native_fallbacks: shards.reduce((total, shard) => total + (shard.solver.calibration?.native_fallbacks ?? 0), 0)},
    elapsed_ms: Math.max(0, ...shards.map(shard => shard.solver.elapsed_ms)),
    partitions: partitions.map(part => {
      const shard = shards.find(row => row.partition_id === part.id);
      return {...part, exhausted: shard?.solver.exhausted ?? false, layouts: shard?.solver.layouts,
        evaluated: shard?.solver.evaluated, nodes: shard?.solver.nodes, elapsed_ms: shard?.solver.elapsed_ms,
        calibration_ms: shard?.solver.calibration_ms, mount_pruning: shard?.solver.mount_pruning};
    })};
  return {archive, maximum, solver};
}

export function combineExactOrdinaryShards(partitions, shards, input, modules) {
  const {scorer, patternConstraint, compiled, restrictions, domainReductions} = prepareExactOrdinary(input, modules);
  validateExactMountPartitions(compiled, restrictions, partitions);
  const merged = mergeShards(partitions, shards);
  merged.solver.domain_reductions = mergeDomainReductions(domainReductions, merged.solver.domain_reductions);
  return ordinaryResult({input, modules, ...merged, scorer, patternConstraint, budget: compiled.budget});
}

export function planExactOrdinaryTail(input, modules, parent, workers) {
  if (!Number.isInteger(workers) || workers < 2 || workers > 3) return [];
  const {compiled, restrictions, fixed, mode, resolve} = prepareExactOrdinary(input, modules, true);
  const dimensions = exactMountPartitionRestrictions(parent);
  const fixedPaths = new Set(fixed.map(row => row.slotPath));
  const paths = new Set([...compiled.players.values()]
    .map(({path}) => path).filter(path => !path.includes('/') && !fixedPaths.has(path)));
  const candidates = [];
  for (const path of paths) {
    const existing = dimensions.findIndex(([slot]) => slot === path);
    const index = existing < 0 ? dimensions.length : existing;
    const choices = existing < 0 ? exactMountChoices(compiled, restrictions, path) : dimensions[index][1];
    if (choices.length >= 2) candidates.push({path, choices});
  }
  const rules = ordinaryPartitionRules(input.pack, mode,
    candidates.flatMap(({path,choices})=>choices.filter(item=>item!==null).map(item=>({path,item}))),
    compiled, restrictions, resolve, fixedPaths);
  const priority = ({path,choices}) => {
    const index=rules.findIndex(([slot,items])=>slot===path&&choices.some(item=>items.has(item)));
    return index < 0 ? Infinity : index;
  };
  candidates.sort((a, b) => priority(a)-priority(b) || Number(b.path === '2') - Number(a.path === '2') ||
    b.choices.length - a.choices.length || a.path.localeCompare(b.path));
  if (!candidates.length) return [];
  const {path, choices} = candidates[0];
  const count = Math.min(workers, choices.length);
  const matching=rules.find(([slot,items])=>slot===path&&choices.some(item=>items.has(item)))?.[1];
  const preferred=matching?choices.filter(item=>matching.has(item)).slice(0,count-1):[];
  const remainder=choices.filter(item=>!preferred.includes(item));
  return Array.from({length: count}, (_, id) => {
    const selected = id < preferred.length?[preferred[id]]:
      remainder.filter((_,i)=>i%(count-preferred.length)===id-preferred.length);
    return {...withExactPartitionChoices(parent,path,selected),id};
  });
}

export function combineExactOrdinaryTail(input, modules, parent, children, shards, phase) {
  const expected = planExactOrdinaryTail(input, modules, parent, children.length);
  if (JSON.stringify(children) !== JSON.stringify(expected)) throw Error('Invalid exact ordinary tail coverage');
  const {archive, solver, maximum} = mergeShards(children, shards, phase);
  if (!solver.exhausted) return null;
  if (phase === 'maximum') solver.best_loss = maximum?.loss ?? null;
  return {partition_id: parent.id, price_archive: [...archive.values()], phase,
    solver: {...solver, calibration_ms: shards.reduce((sum, shard) => sum + shard.solver.calibration_ms, 0),
      mount_pruning: {cuts: shards.reduce((sum, shard) => sum + (shard.solver.mount_pruning?.cuts ?? 0), 0),
        tail_jobs: children.length}}};
}

// One partition's result from its owner and every piece split from it
// (splitExactPartition). `shards` holds the owner first; each shard lists the
// pieces it handed away in `solver.split_pieces`.
export function combineExactOrdinarySplit(input, modules, root, shards, phase) {
  const {compiled, restrictions} = prepareExactOrdinary(input, modules, Boolean(phase));
  const pieces = shards.flatMap(shard => shard.solver.split_pieces ?? []);
  validateExactPartitionSplits(compiled, restrictions, root, pieces);
  const ids = [root.id, ...pieces.map(piece => piece.id)];
  if (shards.length !== ids.length || shards.some(shard => !ids.includes(shard.partition_id))) {
    throw Error('Incomplete exact ordinary split coverage');
  }
  const {archive, solver, maximum} = mergeShards([root, ...pieces], shards, phase);
  if (phase === 'maximum') solver.best_loss = maximum?.loss ?? null;
  const owner = shards.find(shard => shard.partition_id === root.id).solver;
  return {partition_id: root.id, price_archive: [...archive.values()], ...(phase ? {phase} : {}),
    solver: {...solver, calibration_ms: shards.reduce((sum, shard) => sum + shard.solver.calibration_ms, 0),
      ...(owner.root_lower_loss !== undefined ? {root_lower_loss: owner.root_lower_loss} : {}),
      mount_pruning: {...owner.mount_pruning,
        cuts: shards.reduce((sum, shard) => sum + (shard.solver.mount_pruning?.cuts ?? 0), 0),
        split_jobs: shards.length}}};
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
        config: build.config, tunes, mounted: build.mounted, seed: true});
    } catch {
      // A stale start can be skipped without affecting the search domain.
    }
  }
  return result;
}

function* exactOrdinaryPhases(partitions, input, modules) {
  const {scorer, patternConstraint, compiled, restrictions, domainReductions} = prepareExactOrdinary(input, modules, true);
  validateExactMountPartitions(compiled, restrictions, partitions);
  const archive = new Map();
  const certified = new Set();
  const phases = [];
  const locked = new Set();
  let maximum, phaseArchive;
  const offer = row => {
    const existing = archive.get(row.cost);
    // A certified price keeps its witness unless a later phase contradicts its score.
    if (locked.has(row.cost) && compareOrdinaryScores(row, existing) >= 0) return;
    if (!existing || stronger(row, existing)) archive.set(row.cost, row);
    if (!maximum || stronger(row, maximum)) maximum = row;
  };
  // A certified category reports the canonical tied witness of the phase that
  // proved it. That phase scores every exactly tied build in its reduced domain.
  // Other phases order tuning differently or stop at other incumbents, so their
  // tied witnesses would make the report depend on timing.
  const certify = row => {
    const own = phaseArchive.get(row.cost);
    const witness = own && compareOrdinaryScores(own, row) === 0 ? own : row;
    archive.set(row.cost, witness);
    locked.add(row.cost);
    return witness;
  };
  for (const row of replayOrdinaryStarts(input, modules, compiled, restrictions, scorer, patternConstraint)) offer(row);
  function* run(phase) {
    const merged = mergeShards(partitions, yield phase, phase.kind);
    phases.push({phase: phase.kind, ...merged.solver});
    for (const row of merged.archive.values()) offer(row);
    phaseArchive = merged.archive;
    return merged.solver.exhausted;
  }
  let exhausted = yield* run({kind: 'maximum', incumbent: maximum});
  if (exhausted && maximum) {
    certified.add('Max');
    maximum = certify(maximum);
    if (maximum.cost !== null && maximum.score > 0) {
      const originalMaximum = maximum;
      exhausted = yield* run({kind: 'minimum', maximum, incumbent: categories(archive, maximum).Min ?? maximum});
      if (maximum !== originalMaximum) throw Error('Minimum phase contradicted certified Maximum');
      if (exhausted) {
        certified.add('Min');
        const {Min: proven} = categories(archive, maximum);
        if (proven && proven !== maximum) certify(proven);
        const {Min: minimum, Balanced: incumbent} = categories(archive, maximum);
        if (minimum && maximum.score > minimum.score) {
          exhausted = yield* run({kind: 'balanced', maximum, minimum, incumbent});
          if (maximum !== originalMaximum || categories(archive, maximum).Min !== minimum) {
            throw Error('Balanced phase contradicted certified endpoints');
          }
          if (exhausted) {
            certified.add('Balanced');
            const {Balanced: proven} = categories(archive, maximum);
            if (proven) certify(proven);
          }
        }
      }
    }
  }
  const solver = {...phases.at(-1), exhausted, phases};
  for (const key of ['layouts', 'evaluated', 'nodes', 'elapsed_ms']) {
    solver[key] = phases.reduce((sum, row) => sum + row[key], 0);
  }
  solver.domain_reductions = mergeDomainReductions(domainReductions, ...phases.map(row => row.domain_reductions));
  solver.calibration = {native_fallbacks: phases.reduce((sum, row) => sum + row.calibration.native_fallbacks, 0)};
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
  patchSymmetry = true, patchPackages = true, patchDominance = true, patchForecast = true, onPatchForecast,
  split,
} = {}) {
  if ((phase || split) && !collectArchive) throw Error('An ordinary phase or split requires a shard archive');
  const start = performance.now();
  const {pack, request, shop, prices} = input;
  const {curves, kernel} = modules;
  const {settings, mode, fixed, limit, resolve, scorer, patternConstraint, compiled, restrictions: baseRestrictions, locked,
    domainReductions: requestReductions} = prepareExactOrdinary(input, modules, Boolean(phase));
  const hasStatFloors = Object.keys(settings.minimums).length > 0;
  const detailedStatsFor = createDetailedStatEvaluator(pack, mode, settings.detailedLimits,
    {...modules, stopOnViolation: true});
  const constrainedTargets = ordinaryConstrainedTuneTargets(settings.detailedLimits);
  let referenceState;
  const baselineState = () => referenceState ??= kernel.u(pack, curves.o(pack, []),
    {mode, tacticalEffective: false, tunes: {}});
  const baseZeros = zeroRestrictions(baseRestrictions);
  const partitioned = restrictExactMountPartition(compiled, baseRestrictions, partition);
  const partitionZeros = zeroRestrictions(partitioned);
  const restrictions = excludeRootOccupancyConflicts(pack, compiled, partitioned, partition);
  const occupancyZeros = zeroRestrictions(restrictions);
  // In Balanced, a cheaper equivalent either improves merit or would have
  // contradicted certified Minimum by matching this score at or below Min.
  const coverReuse = phase && pruneMounts
    ? reuseEquivalentCoverSubtrees(input, compiled, modules, restrictions, partition, scorer) : null;
  // Shard-level search-scope accounting (tools/exact_ordinary_domain.mjs).
  const domainReductions = {};
  addDomainReduction(domainReductions, 'partition', partitionZeros - baseZeros);
  addDomainReduction(domainReductions, 'occupancy_conflict', occupancyZeros - partitionZeros);
  addDomainReduction(domainReductions, 'equivalent_cover', coverReuse?.excluded_choices ?? 0);
  addDomainReduction(domainReductions, 'unexplained',
    Math.abs(zeroRestrictions(restrictions) - occupancyZeros - (coverReuse?.excluded_choices ?? 0)));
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
        ordinaryPriorityTargetPattern.test(target));
      if (scored) affected.set(path, (affected.get(path) ?? 0) + 1);
    }
    for (const [path] of [...affected].sort(([a, countA], [b, countB]) =>
      a.split('/').length - b.split('/').length || countB - countA || a.localeCompare(b))) {
      if (!priorityPaths.includes(path)) priorityPaths.push(path);
    }
  }
  const search = createMountSearch(compiled, {priorityPaths});
  // Keeps one canonical member of each class of interchangeable patch placements.
  const symmetry = patchSymmetry ? createPatchSymmetry({pack, mode, compiled, fixed, kernel, scorer,
    restrictions: baseRestrictions, paths: search.paths}) : null;
  const costs = mode === 'bd' ? shop.partCosts : prices;
  // Patch packages (pruning_proofs.md#patch-packages): equal-total and dominated
  // packages are dropped from the walk; the forecast bounds every layout of a rest at once.
  const packages = patchPackages ? createPatchPackages({pack, mode, compiled, fixed, kernel, scorer,
    restrictions: baseRestrictions, paths: search.paths, costs, budget: compiled.budget, dominance: patchDominance,
    directions: packStatDirections(pack, mode, requestStatDirections({preset: 'recoil',
      objectiveNames: scorer.objectiveNames, minimums: settings.minimums, detailedLimits: settings.detailedLimits,
      patternCap: Boolean(patternConstraint)}), curves.r),
    lossDirections: patchForecast ? packStatDirections(pack, mode,
      primaryObjectiveDirections('recoil', scorer.objectiveNames), curves.r) : null}) : null;
  const admit = symmetry && packages ? (depth, config, activation) =>
    symmetry.admit(depth, config, activation) && packages.admit(depth, config, activation)
    : symmetry?.admit ?? packages?.admit;
  const archive = new Map();
  const deadline = deadlineEpochMs === undefined
    ? (limit === 0 ? Infinity : start + limit * 1000)
    : performance.now() + (deadlineEpochMs - Date.now());
  const timeout = Symbol('exact ordinary deadline');
  const tableCache = new Map();
  const orderingRequest = phase?.kind === 'maximum' ? maximumOrderingRequest(input) : request;
  const controlsFor = createOrdinaryControls(pack, orderingRequest, curves);
  const pruning = {bounded_layouts: 0, fallback_layouts: 0, pattern_cuts: 0, loss_cuts: 0,
    stat_limit_cuts: 0,
    stat_restricted_score_controls: 0,
    stat_dominated_controls: 0,
    root_pattern_cuts: 0, root_loss_cuts: 0,
    invariant_controls: 0, handling_controls: 0, chart_memo_hits: 0, chart_memo_misses: 0,
    pattern_program_cuts: 0, max_program_cuts: 0,
    selective_legacy_checks: 0, selective_legacy_cuts: 0, patch_forecast_cuts: 0,
    equivalent_cover_choices: coverReuse?.excluded_choices ?? 0,
    ...(coverReuse?.program_errors ? {cover_program_errors: coverReuse.program_errors} : {})};
  if (diagnoseRootCuts) pruning.root_loss_cuts_without_kick = 0;
  const memoChart = phase ? createOrdinaryChartMemo(pruning) : undefined;
  const projectedCharts = phase && scorer.solverPlan.chartPattern ? new Map() : undefined;
  const rejectedPatterns = new Set();
  const rejectedMaximum = new Map();
  let calibrationMs = 0, layoutStarted;
  let maximum, evaluated = 0, layouts = 0, nodes = 0, lastProgress = start, exhausted = false;
  const maximumPhase = phase?.kind === 'maximum';
  const maximumLoss = () => Math.min(maximum?.loss ?? Infinity, sharedIncumbents?.lossAt(null) ?? Infinity,
    maximumPhase ? phase.incumbent?.loss ?? Infinity : Infinity);
  const lossAt = cost => Math.min(archive.get(cost)?.loss ?? Infinity, sharedIncumbents?.lossAt(cost) ?? Infinity);
  const stage = phase && createExactOrdinaryPhase(phase, compiled.budget,
    () => sharedIncumbents?.lossAt(null) ?? Infinity, sharedIncumbents);
  const normLower = scorer.normVersion === deterministicNorm.version ? deterministicNormFloor : variableNormLower;
  const legacyNormLower = scorer.solverPlan.chartPattern || scorer.triggerPattern ? undefined : normLower;
  // A branch rejected by its conservative score bound needs no legality check.
  const scoreFirst = maximumPhase && !patternConstraint && ['bd','sol'].includes(mode);
  const largerMountCache = !reserveMountCache && maximumPhase && mode === 'bd';
  // Mount bounds also enclose camera and kick for automatic and single-trigger patterns.
  const mountBound = pruneMounts ? createExactOrdinaryMountBound({pack, request, compiled, modules, scorer, patternConstraint,
    getIncumbentLoss: stage ? undefined : () => lossAt(null), getPriceLoss: stage ? undefined : lossAt,
    phaseCut: stage?.mountCut, finiteKick: maximumPhase || (Boolean(stage) && !patternConstraint),
    budgetMainStats: (maximumPhase || Boolean(stage?.priceCeiling)) && mode === 'bd',
    getPriceCeiling: stage?.priceCeiling,
    getPriceAtLoss: stage?.priceAtLoss,
    largerMountCache, reserveMountCache, variableNormLower: normLower,
    diagnoseRootCuts, errors: pruning}) : null;
  // Reading the clock on every node costs several percent of proof time; sample it.
  let checkpoints = 0;
  const checkpoint = () => {
    input.signal?.throwIfAborted();
    if (checkpoints++ & 63) return; // First call and every 64th read the clock.
    const now = performance.now();
    if (now >= deadline) throw timeout;
    if (now - lastProgress < 250) return;
    lastProgress = now;
    const mountStats = mountBound?.getProgressStats();
    input.onProgress?.({phase: 'exact_ordinary', category: phase?.kind, evaluated, tree_nodes: nodes, layouts, candidates: archive.size,
      calibration_evaluations: evaluated, best_loss: maximumPhase ? maximumLoss() : maximum?.loss,
      elapsed_ms: now-start, calibration_ms: calibrationMs + (layoutStarted === undefined ? 0 : now-layoutStarted),
      mount_bound_cuts: mountBound?.cutCount() ?? 0, price_ceiling_cuts: pruning.price_ceiling_cuts ?? 0,
      mount_bound_status: mountStats?.status,
      mount_stat_bound_status: mountStats?.stat_feasibility_status,
      mount_stat_bound_cuts: mountStats?.stat_feasibility_cuts ?? 0,
      mount_stat_bound_reason: mountStats?.stat_feasibility_reason,
      mount_bound_evaluations: mountStats?.bound_evaluations ?? 0,
      mount_bound_cache_hits: mountStats?.bound_cache_hits ?? 0,
      mount_bound_activation_hits: mountStats?.bound_activation_hits ?? 0,
      mount_bound_declined: mountStats?.bound_declined ?? 0,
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
  // Root loss lower bound of an optimistic patch layout over its whole tuning grid
  // (no stat-limit restriction), or undefined when it cannot be bounded.
  const forecastLayouts = Boolean(packages && stage && pruneCalibration);
  const forecastLower = config => {
    const build = resolve(config);
    if (configKey(config) !== configKey(build.config)) return undefined;
    // Not a searched layout: keep the tuning-reduction counts unchanged.
    const counted = {...controlsFor.stats};
    const controls = controlsFor(build, false, pruneCalibration && !detailedStatsFor);
    Object.assign(controlsFor.stats, counted);
    if (!controls.length) return scorer.objectives(scorer.raw(build, {}))[0];
    let native;
    const bound = prepareOrdinaryBound({pack, build, mode, controls, modules, scorer, tableCache, memoChart,
      projectedCharts, firing: request.firing, variableNormLower: legacyNormLower, errors: pruning,
      fixedState: () => native ??= kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}})});
    return bound ? bound.lossLower(bound.patternLower(), undefined) : undefined;
  };
  const forecastCuts = entry => entry && (maximumPhase ? entry.lower > maximumLoss()
    : stage.mountCut(entry.lower, {minimumCompletionCost: entry.restCost}));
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
    if (forecastLayouts && !seedOnly) {
      if (forecastCuts(packages.forecast(config, build, forecastLower, onPatchForecast))) {
        pruning.patch_forecast_cuts++;
        return;
      }
    }
    const controls = controlsFor(build, seedOnly, pruneCalibration && !detailedStatsFor);
    if (tableCache.size >= 2048) tableCache.clear();
    // One native state per layout with every control at its default, computed
    // on first use and shared read-only by the stat reduction and both bounds.
    let fixedNative;
    const fixedState = () => fixedNative ??= kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}});
    if (!seedOnly && pruneCalibration && detailedStatsFor) {
      pruning.stat_dominated_controls += reduceOrdinaryStatControls({pack, build, mode, controls, modules,
        limits: settings.detailedLimits, constrainedTargets, tableCache, errors: pruning, fixedState, baselineState});
    }
    const statBound = !seedOnly && pruneCalibration && (detailedStatsFor || hasStatFloors)
      ? prepareOrdinaryStatBound({pack, build, mode, controls, modules, limits: settings.detailedLimits,
        minimums: settings.minimums, baselineState, tableCache, errors: pruning, fixedState})
      : null;
    const statCut = () => {
      if (!statBound?.rejects()) return false;
      pruning.stat_limit_cuts++;
      return true;
    };
    if (statCut()) return;
    const offsets = restrictOrdinaryScoreRanges(controls, statBound, statCut);
    pruning.stat_restricted_score_controls += offsets?.size ?? 0;
    const rootFeasibility = statBound?.classify?.() ?? 1;
    if (rootFeasibility < 0) {
      pruning.stat_limit_cuts++;
      return;
    }
    let bound = !seedOnly && controls.length && pruneCalibration
      ? prepareOrdinaryBound({pack, build, mode, controls, modules, scorer, tableCache, memoChart,
        projectedCharts, firing: request.firing, variableNormLower: legacyNormLower, errors: pruning, fixedState}) : null;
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
        // A failed bound only weakens pruning; count it so the slowdown is visible.
        pruning.layout_bound_errors = (pruning.layout_bound_errors ?? 0) + 1;
        bound = null;
      }
      return false;
    };
    if (cut(undefined, true)) return;
    if (bound && maximumPhase && !scorer.solverPlan.chartPattern && !scorer.triggerPattern && !legacyNormLower) {
      const gridCut = cutsSmallLegacyGrid(bound, maximumLoss(), patternConstraint?.maximum, pruning);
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
      for (const index of bound.inert) {
        const control = controls[index];
        if (control.functions.some(({target}) => constrainedTargets.has(target))) continue;
        control.positions = control.positions.slice(0, 1);
        pruning.invariant_controls++;
      }
      // Keep the full grid when the handling axis also affects a limit.
      for (const [index, value] of bound.handlingPositions) {
        const control = controls[index];
        if (control.functions.some(({target}) => constrainedTargets.has(target))) continue;
        control.positions = [value];
        pruning.handling_controls++;
      }
    }
    const kick = bound?.kick;
    if (kick || statBound) {
      const priority = ({index}) => kick?.indices.has(index) ? 2 : statBound?.indices.has(index) ? 0 : 1;
      controls.sort((a, b) => priority(a) - priority(b));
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
      const existing = archive.get(cost);
      if (existing) {
        const order = compareOrdinaryScores(row, existing);
        // Only an exact score tie needs the canonical build key.
        if (order > 0 || (order === 0 && !stronger({...row, config: build.config, tunes,
          ...(seedOnly && {seed: true})}, existing))) return;
      }
      if (detailedStatsFor && detailedStatsFor(build, tunes, state).detailedViolation !== 0) return;
      Object.assign(row, {stats: stats ?? ordinaryStats(state), components, config: build.config, tunes: structuredClone(tunes),
        mounted: build.mounted}, seedOnly && {seed: true});
      archive.set(cost, row);
      stage?.observe(row);
      sharedIncumbents?.publish(cost, loss);
      if (phase?.kind === 'maximum') sharedIncumbents?.publish(null, loss);
      if (!maximum || stronger(row, maximum)) maximum = row;
    };
    const visit = (depth, kickNode, checkStats) => {
      if (depth === controls.length) return score();
      const {path, id, index, positions} = controls[depth];
      const values = tunes[path] ??= {};
      const axisIndex = bound?.byIndex.get(index);
      const statAxis = checkStats && statBound?.indices.has(index);
      const statOffset = offsets?.get(index) ?? 0;
      const kickControl = bound?.kick?.indices.has(index);
      const children = kickControl ? kickNode?.children : undefined;
      const selectPosition = (offset, checkChildStats) => {
        const child = children?.[offset] ?? (kickControl ? bound?.kick?.select?.(index, offset) : undefined);
        if (child && cut(child)) return;
        values[id] = positions[offset];
        visit(depth + 1, child ?? kickNode, checkChildStats);
      };
      if (axisIndex === undefined && !statAxis) {
        for (let offset = 0; offset < positions.length; offset++) selectPosition(offset, checkStats);
        return;
      }
      const box = bound?.box;
      const visitRange = (lo, hi, checkChildStats) => {
        if (statAxis && checkChildStats) {
          checkpoint();
          statBound.setRange(index, statOffset + lo, statOffset + hi);
          const feasibility = statBound.classify();
          if (feasibility < 0) {
            pruning.stat_limit_cuts++;
            return;
          }
          checkChildStats = feasibility === 0;
        }
        if (axisIndex !== undefined) {
          box[axisIndex] = [lo, hi];
          if (cut()) return;
        }
        if (lo === hi) {
          selectPosition(lo, checkChildStats);
          return;
        }
        const middle = (lo + hi) >> 1;
        visitRange(lo, middle, checkChildStats);
        visitRange(middle + 1, hi, checkChildStats);
      };
      visitRange(0, positions.length - 1, checkStats);
      if (axisIndex !== undefined) box[axisIndex] = [0, positions.length - 1];
      if (statAxis) statBound.setRange(index, statOffset, statOffset + positions.length - 1);
    };
    const previousEvaluated = evaluated;
    const previousLossCuts = pruning.loss_cuts;
    const previousPatternCuts = pruning.pattern_cuts;
    const previousStatCuts = pruning.stat_limit_cuts;
    visit(0, bound?.kick?.root, rootFeasibility === 0);
    if (patternProgram !== undefined && bound && evaluated === previousEvaluated &&
        pruning.stat_limit_cuts === previousStatCuts &&
        pruning.loss_cuts === previousLossCuts && pruning.pattern_cuts - previousPatternCuts >= 16) {
      // Every rejected range was excluded by the fixed cap. The exact axis
      // program and chart are sufficient to replay that exclusion elsewhere.
      if (rejectedPatterns.size >= 1024) rejectedPatterns.delete(rejectedPatterns.values().next().value);
      rejectedPatterns.add(patternProgram);
    }
    if (lossProgram !== undefined && bound && evaluated === previousEvaluated &&
        pruning.stat_limit_cuts === previousStatCuts &&
        pruning.loss_cuts > previousLossCuts &&
        pruning.loss_cuts - previousLossCuts + pruning.pattern_cuts - previousPatternCuts >= 16) {
      // The Max cutoff is nonincreasing. A cutoff at least this strict
      // suffices to repeat every loss cut made during this traversal.
      if (rejectedMaximum.size >= 1024) rejectedMaximum.delete(rejectedMaximum.keys().next().value);
      rejectedMaximum.set(lossProgram, maximumLoss());
    }
  };
  const tick = () => { nodes++; checkpoint(); };
  // A split hands untried siblings of the walk to another job as a narrower
  // partition (splitExactPartition); this shard never visits them.
  const pieces = [];
  const splitWalk = split && {requested: split.requested, give: raw => {
    if (!raw) {
      split.give(null);
      return false;
    }
    const piece = splitExactPartition(compiled, baseRestrictions, partition, raw, pieces.length + 1);
    if (!piece) return false;
    pieces.push(piece);
    split.give(piece);
    return true;
  }};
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
      pruneLeaves: Boolean(stage || detailedStatsFor || hasStatFloors),
      pruneBeforeFeasibility: scoreFirst,
      admit,
      split: splitWalk,
    })) {
      layoutStarted = performance.now();
      try {
        scoreLayout(config);
      } finally {
        calibrationMs += performance.now() - layoutStarted;
        layoutStarted = undefined;
      }
      layouts++;
    }
    checkpoint();
    exhausted = true;
  } catch (error) {
    if (error !== timeout) throw error;
  }
  const mountPruning = mountBound?.getStats();
  if (symmetry) pruning.symmetric_patch_cuts = symmetry.stats.cuts + symmetry.stats.leaf_cuts;
  addDomainReduction(domainReductions, 'interchangeable_patch_slots', pruning.symmetric_patch_cuts ?? 0);
  if (packages) {
    pruning.equal_patch_package_cuts = packages.stats.equal_cuts;
    pruning.dominated_patch_package_cuts = packages.stats.dominated_cuts;
    pruning.patch_forecast_rests = packages.forecastStats.rests;
    pruning.patch_forecast_unsupported = packages.forecastStats.unsupported;
    if (packages.forecastStats.errors) pruning.patch_forecast_errors = packages.forecastStats.errors;
  }
  addDomainReduction(domainReductions, 'equal_patch_packages', pruning.equal_patch_package_cuts ?? 0);
  addDomainReduction(domainReductions, 'dominated_patch_packages', pruning.dominated_patch_package_cuts ?? 0);
  addDomainReduction(domainReductions, 'optic_only_tuning', controlsFor.stats.optic_only);
  addDomainReduction(domainReductions, 'aim_offset_tuning', controlsFor.stats.aim_offset);
  addDomainReduction(domainReductions, 'inert_tuning', pruning.invariant_controls);
  addDomainReduction(domainReductions, 'handling_tuning', pruning.handling_controls);
  addDomainReduction(domainReductions, 'stat_dominated_tuning', pruning.stat_dominated_controls);
  const solver = {name: 'Exact ordinary', exhausted, layouts, evaluated, nodes, pruning,
    // A shard reports its own reductions; the coordinator adds the request-level ones once.
    domain_reductions: collectArchive ? domainReductions : mergeDomainReductions(requestReductions, domainReductions),
    mount_pruning: mountPruning, calibration_ms: calibrationMs, elapsed_ms: performance.now() - start,
    calibration: calibrationStats.getStats?.()};
  if (maximumPhase) {
    solver.root_lower_loss = mountBound?.rootLowerLoss() ?? 0;
    solver.best_loss = Number.isFinite(maximumLoss()) ? maximumLoss() : null;
  }
  if (pieces.length) solver.split_pieces = pieces;
  if (collectArchive) return {partition_id: partition?.id ?? 0, price_archive: [...archive.values()], solver,
    ...(phase ? {phase: phase.kind} : {})};
  return ordinaryResult({input, modules, archive, maximum, scorer,
    patternConstraint, budget: compiled.budget, solver});
}
