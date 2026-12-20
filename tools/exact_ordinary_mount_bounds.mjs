import {createBranchScoreBound} from './branch_score_bounds.mjs';
import {isAimOffsetOnly} from './exact_ordinary_bounds.mjs';
import {shortfall, statIds} from './optimizer_policy.mjs';
import {recoilSpanRange} from './recoil_span.mjs';
import {detailedStats, detailedStatInputs, detailedStatSourceObject, detailedStatSources, evaluateDetailedStat}
  from '../builder/detailed-stats.mjs';
// mountOtherTargets differs from exact_ordinary_bounds' ordinaryOtherTargets
// (no GGunKickV/GGunkickV); see stat_targets.mjs.
import {chartTargetSet as chartTargets, kickTargets, mountRecoilTargets as recoilTargets,
  mountOtherTargets as otherTargets, velocityTuneTarget, tuneModifierByTarget} from './stat_targets.mjs';

function calibrationEnvelope(pack, node, mode, curves, collector, boundedTargets, captureKick, ignoredTargets = otherTargets) {
  const ranges = new Map();
  let kickValues;
  const mounted = {itemId: node.item, slotPath: node.path, socketId: Number(node.socketId),
    hostItemId: node.host, source: 'equipped'};
  for (const id of pack.parts[node.item]?.tuneIds ?? []) {
    const control = curves.c(pack, mounted, id);
    if (!control || control.enabled === false) continue;
    if (isAimOffsetOnly(control.functions)) continue;
    const writers = new Set();
    for (const effect of control.functions ?? []) {
      if (!boundedTargets.has(effect.target) && ignoredTargets.has(effect.target)) continue;
      const modifier = effect.target === 'GMovement_ADSSpeed' ? 'Addend' : 'Mult_A';
      if (!boundedTargets.has(effect.target) || effect.modifier !== modifier ||
          ranges.has(effect.target) || writers.has(effect.target)) {
        throw Error('Unsupported mount calibration write: ' + effect.target);
      }
      writers.add(effect.target);
      ranges.set(effect.target, [Infinity, -Infinity]);
    }
    if (!writers.size) continue;
    const kickWriter = captureKick && kickTargets.some(target => writers.has(target));
    const shared = new Set();
    const positions = curves.n(control);
    if (!positions.length) throw Error('Empty mount calibration domain');
    for (const position of positions) {
      const {operations} = collector.collect(pack, {mounted: [mounted]}, {
        mode, tacticalEffective: true, tunes: {[node.path]: {[id]: position}},
        includeAmmo: false, ammoItemId: null,
      });
      const effects = operations.filter(operation => operation.sourceTuneId === id);
      const boundedEffects = effects.filter(effect => boundedTargets.has(effect.target));
      if (boundedEffects.length !== writers.size ||
          new Set(boundedEffects.map(effect => effect.target)).size !== writers.size) {
        throw Error('Unexpected native mount calibration write count');
      }
      for (const effect of boundedEffects) {
        if (!writers.has(effect.target) || effect.operation !== 'StaticAttributeModify' ||
            effect.scope !== 'NONE' ||
            effect.modifier !== (effect.target === 'GMovement_ADSSpeed' ? 'Addend' : 'Mult_A') ||
            !Number.isFinite(effect.value)) {
          throw Error('Unexpected native mount calibration write');
        }
        const range = ranges.get(effect.target);
        range[0] = Math.min(range[0], effect.value);
        range[1] = Math.max(range[1], effect.value);
      }
      if (kickWriter) {
        const [a, b] = kickTargets.map(target => boundedEffects.find(effect => effect.target === target)?.value);
        if (a === undefined || a !== b) kickValues = null;
        else shared.add(a);
      }
    }
    if (kickWriter && kickValues !== null) kickValues = kickValues === undefined ? [...shared] : null;
  }
  return {ranges, kickValues};
}

const velocityTune = 'VelocityCalibrationMultiplier';

function statFeasibilityFor(pack, request, modules, errors) {
  const {mode, minimum_stats: minimums = {}, stat_limits: limits = {}} = request;
  const limited = Object.entries(limits).filter(([id]) => detailedStats[id]);
  const main = Object.keys(minimums).map(key => [key, 'WeaponMainAttribute.MainAttrValues.' + statIds[key]]);
  const targets = new Set(main.map(([, target]) => target));
  const checks = [];
  const {curves, kernel, calculate} = modules;
  const chart = calculate?.screeningChartContract;
  const nativeDetails = chart?.version === 1 && chart.calculate === calculate && chart.kernel?.u === kernel.u;
  if (nativeDetails) {
    const needsBaseline = limited.some(([id]) => JSON.stringify(detailedStats[id].value).includes('"ratioToBase"'));
    const baseline = needsBaseline ? kernel.u(pack, curves.o(pack, []), {mode, tacticalEffective: false, tunes: {}}) : null;
    // Reference keys a mount can replace, and the operation target that replaces each in this mode.
    const references = Object.fromEntries(Object.values(detailedStatSources).filter(source => source.referenceTargets?.[mode])
      .map(source => [source.reference, source.referenceTargets[mode]]));
    let stockModes;
    const hull = values => {
      if (!values.every(Number.isFinite)) throw Error('Unsupported stat profile');
      return [Math.min(...values), Math.max(...values)];
    };
    const reads = e => Array.isArray(e) && e[0] !== 'num' &&
      (e[0] === 'value' || (e[0] === 'read' && Boolean(detailedStatSources[e[1]].reference ||
        detailedStatSources[e[1]].rows?.table.reduce((at, key) => at?.[key], pack))) ||
        (e[0] !== 'read' && e.slice(1).some(reads)));
    // The registry expression over a mount box (builder/detailed-stats.mjs). Box-dependent parts use the bound's
    // widened arithmetic; a static operand (pack data, constants) is applied at the endpoints with the native
    // operation itself, which is monotone, so the native value stays enclosed.
    const compile = (id, expression) => {
      const inputs = new Set();
      const node = e => {
        if (e[0] === 'overrideProduct') {
          // A non-neutral special-fire multiplier requires occurrence and ordering bounds.
          const neutral = Object.values(pack.combat?.specialFire?.itemOverrides ?? {})
            .every(override => !(Number(override.baseStatModifiers?.[e[1]]) || 0));
          if (!neutral || chart.kernel.s !== kernel.s) throw Error('Unsupported special-fire stat multiplier');
          return {identity: true};
        }
        if (!reads(e)) {
          const value = evaluateDetailedStat(pack, e, {state: {references: {}, value: () => NaN}});
          return {point: value};
        }
        switch (e[0]) {
          case 'value': {
            const fallback = node(e[2]);
            inputs.add(e[1]);
            if (e[1] === velocityTuneTarget) inputs.add(velocityTune);
            return {range: api => {
              const base = fallback.range ? fallback.range(api) : api.point(fallback.point);
              const value = api.value(e[1], base);
              return e[1] === velocityTuneTarget ? api.mul(value, api.value(velocityTune, api.point(1))) : value;
            }};
          }
          case 'read': {
            const source = detailedStatSources[e[1]];
            if (source.rows) {
              // Hull over every row a build can select: the own row and each part row (not narrowed per box).
              const ids = [undefined, ...Object.keys(source.rows.table.reduce((at, key) => at?.[key], pack) ?? {}).map(Number)];
              const values = ids.map(id => e.slice(2).reduce((at, key) => at?.[key], detailedStatSourceObject(pack, e[1], {}, id)));
              if (values.every(v => Object.is(v, values[0]))) return {point: values[0]};
              const range = hull(values);
              return {range: () => range};
            }
            const replaced = references[source.reference];
            return {range: ({references: refs, baseRefs}) => hull([baseRefs[source.reference], ...(replaced ? refs(replaced) : [])]
              .map(id => e.slice(2).reduce((at, key) => at?.[key], detailedStatSourceObject(pack, e[1], {[source.reference]: id}))))};
          }
          case 'fround': case 'floor': {
            const inner = node(e[1]), f = e[0] === 'fround' ? Math.fround : Math.floor;
            if (!inner.range) return {point: f(inner.point)};
            return {range: api => inner.range(api).map(f)};
          }
          case 'add': case 'mul': case 'div': {
            const left = node(e[1]), right = node(e[2]);
            if (right.identity && e[0] === 'mul') return left;
            if (left.identity && e[0] === 'mul') return right;
            if (left.identity || right.identity) throw Error('Unsupported stat multiplier position');
            const op = {add: (x, y) => x + y, mul: (x, y) => x * y, div: (x, y) => x / y}[e[0]];
            // A row read that every row agrees on is a point (see 'read'), so both sides may be static.
            if (!left.range && !right.range) return {point: op(left.point, right.point)};
            if (left.range && right.range) {
              if (e[0] === 'div') throw Error('Unsupported interval division');
              return {range: api => api[e[0]](left.range(api), right.range(api))};
            }
            const [varying, c, first] = left.range ? [left, right.point, true] : [right, left.point, false];
            return {range: api => {
              const values = varying.range(api).map(x => first ? op(x, c) : op(c, x));
              return [Math.min(...values), Math.max(...values)];
            }};
          }
          case 'recoilSpan': {
            // Every ADS profile the box can reach and every fire-mode variant (tools/recoil_span.mjs bounds).
            const scale = node(e[2]), axis = e[1];
            if (!scale.range || chart.kernel?.n !== kernel.n) throw Error('Unsupported recoil span');
            stockModes ??= kernel.n(pack, kernel.u(pack, curves.o(pack, []), {mode, tacticalEffective: false, tunes: {}}).appliedParts, 1)
              .supportedModes;
            const replaced = references.adsRecoilProfileId;
            return {range: api => {
              const ids = [api.baseRefs.adsRecoilProfileId, ...api.references(replaced)];
              const range = recoilSpanRange(pack, ids, axis, api.widen(scale.range(api)), stockModes, null, chart.trajectory);
              if (!range) throw Error('Unsupported recoil span range');
              return range;
            }};
          }
          case 'coalesce': {
            // A row-read range is finite (`hull` refuses undefined), so `??` keeps it.
            const left = node(e[1]);
            return left.range || left.point != null ? left : node(e[2]);
          }
          case 'ratioToBase': {
            const inner = node(e[1]);
            const denominator = evaluateDetailedStat(pack, e[1], {state: baseline});
            return {range: api => denominator
              ? api.widen(hull(inner.range(api).map(value => value / denominator))) : [1, 1]};
          }
          default: throw Error('Unsupported mount stat expression ' + e[0]);
        }
      };
      const root = node(expression);
      if (!root.range) throw Error('Static detailed stat ' + id);
      return {inputs, range: root.range};
    };
    for (const [id, limit] of limited) {
      const minimum = detailedStats[id].direction === 'min';
      let compiled;
      try {
        compiled = compile(id, detailedStats[id].value);
      } catch {
        // An unsupported expression leaves the limit to candidate evaluation.
        if (errors) errors.mount_stat_check_errors = (errors.mount_stat_check_errors ?? 0) + 1;
        continue;
      }
      for (const target of compiled.inputs) targets.add(target);
      checks.push(api => {
        try {
          const [lo, hi] = compiled.range(api);
          return Number.isFinite(lo) && Number.isFinite(hi) && (minimum ? hi < limit : lo > limit);
        } catch {
          // A thrown check never cuts; count it in the solver's pruning stats.
          if (errors) errors.mount_stat_check_errors = (errors.mount_stat_check_errors ?? 0) + 1;
          return false;
        }
      });
    }
    const fields = Object.fromEntries(Object.entries(tuneModifierByTarget).filter(([, modifier]) => modifier === 'Addend')
      .map(([target]) => [target, 'addend']));
    return targets.size ? {targets: [...targets], references: Object.values(references), fields, rejects: api =>
        shortfall(Object.fromEntries(main.map(([key, target]) => [key, api.widen(api.value(target))[1]])), minimums) > 1e-8 ||
        checks.some(check => check(api))} : null;
  }
  return targets.size ? {targets: [...targets], rejects: ({value, widen}) =>
    shortfall(Object.fromEntries(main.map(([key, target]) => [key, widen(value(target))[1]])), minimums) > 1e-8} : null;
}

// Each instance belongs to one enumeration. Its first call sees the branch
// root after attachment restrictions, so every later node is a descendant.
export function createExactOrdinaryMountBound({pack, request, compiled, modules, scorer, patternConstraint,
  getIncumbentLoss, getPriceLoss, phaseCut, getPriceCeiling, getPriceAtLoss, finiteKick = false, budgetMainStats = false, largerMountCache = false,
  reserveMountCache, variableNormLower, diagnoseRootCuts = false, errors = null}) {
  const {curves, kernel} = modules;
  const collector = kernel.u?.screeningStateContract;
  const chart = scorer.solverPlan.chartPattern;
  const usePattern = Boolean(patternConstraint && chart);
  const useLoss = !patternConstraint && request.mode === 'mp' && typeof getIncumbentLoss === 'function';
  const usePrices = Number.isSafeInteger(compiled.budget) && request.mode !== 'mp' && typeof getPriceLoss === 'function';
  const useStats = Object.keys(request.minimum_stats ?? {}).length || Object.keys(request.stat_limits ?? {}).length;
  if ((!usePattern && !useLoss && !usePrices && !phaseCut && !useStats) || collector?.version !== 1 || collector.evaluate !== kernel.u ||
      request.firing === 'spam') return null;

  let nodes, bound, priceBound, statBound, handlingBound, rootLowerLoss = 0;
  const stats = {status: 'uninitialized', cuts: 0, price_cuts: 0, phase_cuts: 0, envelopes: 0};
  const cutsByDepth = diagnoseRootCuts ? {} : null;
  const priceStats = {};
  const handlingStats = {};
  const useHandling = Boolean(phaseCut) && request.minimum_stats?.handling !== undefined;
  let scoreEnvelopes;
  const statDiagnostics = {cuts: 0};
  function prepareStats() {
    try {
      const feasibility = statFeasibilityFor(pack, request, modules, errors);
      if (!feasibility) {
        statDiagnostics.status = 'no_supported_stat_limits';
        return null;
      }
      const boundedTargets = new Set(feasibility.targets);
      const ignoredTargets = new Set([...otherTargets, ...recoilTargets]);
      if (boundedTargets.has(velocityTune)) boundedTargets.add('GBullet_Velocity');
      const envelopes = new Map(nodes.map(node => {
        const {ranges} = calibrationEnvelope(pack, node, request.mode, curves, collector, boundedTargets, false, ignoredTargets);
        if (ranges.has('GBullet_Velocity')) {
          ranges.set(velocityTune, ranges.get('GBullet_Velocity'));
          ranges.delete('GBullet_Velocity');
        }
        return [node, ranges];
      }));
      const prepared = createBranchScoreBound({pack, request, compiled: {...compiled, nodes}, ...modules,
        preset: scorer, nativeStatIntervals: true, discreteStatCurves: true, budgetMainStats: true,
        statFeasibility: feasibility, calibrationRanges: node => envelopes.get(node), maxEntries: 4096, errors,
        onUnsupported: reason => { statDiagnostics.reason = reason; }});
      statDiagnostics.status = prepared ? 'bounded' : 'unsupported_context';
      return prepared;
    } catch (error) {
      statDiagnostics.status = 'unsupported';
      statDiagnostics.reason = error.message;
      return null;
    }
  }
  function prepare(nodes, patternOnly, diagnostics, jointHandling = false) {
    const cached = patternOnly ? undefined : scoreEnvelopes;
    const {envelopes,kickTables} = cached ?? {envelopes:new Map(),kickTables:new Map()};
    const kickTableIds = new Map();
    // Sight-kick calibration is independent of the recoil pattern's firing protocol.
    const captureKick = finiteKick && !patternOnly;
    try {
      if(!cached)for (const node of nodes) {
        const {ranges, kickValues} = calibrationEnvelope(pack, node, request.mode, curves, collector,
          patternOnly ? chartTargets : recoilTargets, captureKick);
        if (ranges.size) envelopes.set(node, ranges);
        if (kickValues === null) kickTables.set(node, null);
        else if (kickValues) {
          const key = JSON.stringify(kickValues);
          if (!kickTableIds.has(key)) kickTableIds.set(key, {id: kickTableIds.size, values: kickValues});
          kickTables.set(node, kickTableIds.get(key));
        }
      }
      if(!patternOnly&&!cached)scoreEnvelopes={envelopes,kickTables};
    } catch (error) {
      diagnostics.status = 'unsupported_calibration';
      diagnostics.reason = error.message;
      return null;
    }
    diagnostics.envelopes = envelopes.size;
    const expanded = largerMountCache && diagnostics === priceStats;
    const maxEntries = expanded ? 32768 : 8192;
    const maxKeyChars = (expanded ? 16 : 4) * 1024 * 1024;
    if (expanded) diagnostics.cache_limits = {entries: maxEntries, key_chars: maxKeyChars};
    const prepared = createBranchScoreBound({pack, request, compiled: {...compiled, nodes}, ...modules,
      preset: scorer, calibrationRanges: node => envelopes.get(node), nativeChartIntervals: chart,
      kickCalibrationTable: captureKick ? node => kickTables.get(node) : null,
      nativeStatIntervals: true, discreteStatCurves: Boolean(phaseCut), nativeContexts: chart, patternOnly, portableScore: !patternOnly,
      nativeTimingOrders: chart, budgetMainStats: budgetMainStats && !patternOnly, variableNormLower,
      jointHandling,
      maxEntries, maxKeyChars, refreshCache: true, diagnoseComponents: diagnoseRootCuts,
      reserveMountCache: diagnostics === priceStats ? reserveMountCache : undefined, errors,
      onUnsupported: reason => { diagnostics.reason = reason; }});
    diagnostics.status = prepared ? 'bounded' : 'unsupported_context';
    return prepared;
  }
  return {
    priceBudget: usePrices ? compiled.budget : undefined,
    rootLowerLoss: () => rootLowerLoss,
    cutCount: () => stats.cuts,
    getProgressStats: () => {
      const priceBoundProgress = priceBound?.getStats();
      return {status: stats.status, stat_feasibility_status: statDiagnostics.status,
        stat_feasibility_cuts: statDiagnostics.cuts, stat_feasibility_reason: statDiagnostics.reason,
        bound_evaluations: priceBoundProgress?.evaluations ?? 0,
        bound_cache_hits: priceBoundProgress?.cache_hits ?? 0,
        bound_activation_hits: priceBoundProgress?.activation_hits ?? 0,
        bound_declined: priceBoundProgress?.declined ?? 0};
    },
    prune(branch) {
      // Keep root coverage even when a witness only becomes available later.
      const root = nodes === undefined;
      nodes ??= compiled.nodes.filter(node => branch.interval(node.active)[1]);
      const checkHandling = useHandling && (root || (branch.depth <= 8 && branch.remaining >= 3));
      let handlingIntervals;
      const useMainStats = Object.keys(request.minimum_stats ?? {}).length > 0;
      const checkMainStats = useMainStats && (root || (branch.depth <= 8 && branch.remaining >= 3));
      if ((useHandling || checkMainStats) && handlingBound === undefined) {
        handlingBound = prepare(nodes, false, handlingStats, true);
      }
      if (useMainStats && !checkMainStats && branch.activation &&
          handlingBound?.statFeasible?.(branch.activation) === false) {
        stats.stat_feasibility_cuts = (stats.stat_feasibility_cuts ?? 0) + 1;
        stats.cuts++;
        return true;
      }
      if (checkHandling) {
        const conditioned = handlingBound?.handlingRestrictions?.(branch);
        if (conditioned?.infeasible) {
          stats.handling_cuts = (stats.handling_cuts ?? 0) + 1;
          stats.cuts++;
          return true;
        }
        handlingIntervals = conditioned?.intervals;
      }
      let phaseLower;
      if (phaseCut) {
        if (priceBound === undefined) priceBound = prepare(nodes, false, priceStats);
        phaseLower = priceBound?.lowerComponents(branch, false, compiled.budget, handlingIntervals);
        if (phaseLower?.infeasible) {
          stats.handling_cuts = (stats.handling_cuts ?? 0) + 1;
          stats.cuts++;
          return true;
        }
        if (root && diagnoseRootCuts) stats.root_components = phaseLower;
        if (root && Number.isFinite(phaseLower?.loss)) rootLowerLoss = Math.max(0, phaseLower.loss);
        if (phaseLower && usePattern) {
          stats.status = 'bounded';
          if (phaseLower.pattern > patternConstraint.maximum) {
            stats.cuts++;
            return true;
          }
        }
      }
      if ((usePattern && !phaseLower) || useLoss) {
        if (bound === undefined) bound = prepare(nodes, usePattern, stats);
        const cutoff = usePattern ? patternConstraint.maximum : getIncumbentLoss();
        if (bound && Number.isFinite(cutoff)) {
          const lower = bound.lower(branch);
          if (lower !== null && lower > cutoff) {
            stats.cuts++;
            return true;
          }
        }
      }
      let phaseRejected = phaseLower && phaseCut(phaseLower.loss, branch);
      let ceiling = Math.min(compiled.budget, getPriceCeiling?.() ?? Infinity);
      if (!phaseRejected && phaseLower && getPriceAtLoss) {
        const restricted = getPriceAtLoss(phaseLower.loss);
        if (restricted < ceiling) {
          ceiling = restricted;
          if (branch.minimumCompletionCost > ceiling) {
            stats.merit_price_cuts = (stats.merit_price_cuts ?? 0) + 1;
            phaseRejected = true;
          }
        }
      }
      const remainingBudget = ceiling - branch.selectedCost;
      // Most branches already fail the ordinary bound. Spend the extra work
      // only on survivors where affordability can matter.
      if (!phaseRejected && budgetMainStats &&
          (root || (branch.remaining > 0 && remainingBudget <= 220))) {
        const budgetLower = priceBound?.lowerComponents(branch, true, ceiling, handlingIntervals);
        if (root && diagnoseRootCuts) stats.root_budget_components = budgetLower;
        if (root && Number.isFinite(budgetLower?.loss)) {
          rootLowerLoss = Math.max(rootLowerLoss, budgetLower.loss);
        }
        if (budgetLower && (budgetLower.infeasible || phaseCut(budgetLower.loss, branch))) {
          stats.budget_cuts = (stats.budget_cuts ?? 0) + 1;
          phaseRejected = true;
        }
      }
      if (phaseRejected) {
        if (cutsByDepth) cutsByDepth[branch.depth] = (cutsByDepth[branch.depth] ?? 0) + 1;
        stats.phase_cuts++;
        stats.cuts++;
        return true;
      }
      // The calibration bound is cheaper near the leaves. Spend this extra
      // interval fold on branches with meaningful downstream search.
      if (useStats && (root || (branch.depth <= 8 && branch.remaining >= 3))) {
        if (statBound === undefined) statBound = prepareStats();
        if (statBound?.lowerComponents(branch, remainingBudget <= 220, ceiling)?.infeasible) {
          statDiagnostics.cuts++;
          stats.cuts++;
          return true;
        }
      }
      if (!usePrices || !branch.suffixCosts) return false;
      let cutoff = -Infinity;
      for (const suffix of branch.suffixCosts) {
        if (suffix > compiled.budget - branch.selectedCost) break;
        const loss = getPriceLoss(branch.selectedCost + suffix);
        if (!Number.isFinite(loss)) return false;
        cutoff = Math.max(cutoff, loss);
      }
      if (cutoff === -Infinity) return false;
      if (priceBound === undefined) priceBound = prepare(nodes, false, priceStats);
      // phaseLower was computed for this exact branch and budget. Reuse its
      // conservative loss floor instead of rebuilding the same branch key.
      const lower = Number.isFinite(phaseLower?.loss) ? phaseLower.loss : priceBound?.lower(branch);
      if (lower == null || lower <= cutoff) return false;
      stats.price_cuts++;
      stats.cuts++;
      return true;
    },
    getStats: () => ({...stats, ...bound?.getStats(),
      ...(useHandling ? {handling_bound: {...handlingStats, ...handlingBound?.getStats()}} : {}),
      ...(useStats ? {stat_feasibility: {...statBound?.getStats(), ...statDiagnostics}} : {}),
      ...(cutsByDepth ? {phase_cuts_by_depth: cutsByDepth} : {}),
      ...(usePrices || phaseCut ? {price_bound: {...priceStats, ...priceBound?.getStats()}} : {})}),
  };
}
