import {createOrderedAxisIntervals} from '../optimization/ordered-axis-intervals.mjs?v=21eb9293a971b3f8';
import {createNativeChartInterval} from './branch_score_bounds.mjs?v=21eb9293a971b3f8';
import {timedRecoil} from './timed_recoil.mjs?v=21eb9293a971b3f8';
import {gunStabilityTiming, verticalRmsLowerBound} from './gun_stability.mjs?v=21eb9293a971b3f8';
import {shortfall, statIds} from './optimizer_policy.mjs?v=21eb9293a971b3f8';
import {detailedStats, detailedStatInputs, evaluateDetailedStat} from '../detailed-stats.mjs?v=21eb9293a971b3f8';
import {recoilSpan, recoilSpanRange} from './recoil_span.mjs?v=21eb9293a971b3f8';
// Named sets from the stat-target registry; see stat_targets.mjs for where
// they disagree with other modules' sets (fire timing, other targets).
import {kickScore} from './kick_score.mjs?v=21eb9293a971b3f8';
import {chartAxisTargets as axes, kickTargets, kickScoreTargets, stabilityScaleTargets,
  ordinaryFireTimingTargets as fireTimingTargets, opticTargets, ordinaryInertTargets as inertTargets,
  ordinaryOtherTargets as otherTargets, gunStabilityInputTargets, velocityTuneTarget, tuneModifierByTarget, reducibleLimitTargets} from './stat_targets.mjs?v=21eb9293a971b3f8';

// The handling tie-break's ADS target.
const adsTarget = 'GAiming_ADSTime';

const numberKey = value => Object.is(value, -0) ? '-0' : String(value);
// A caught exception only weakens pruning. Count it in the solver's pruning
// stats (created lazily, so normal output is unchanged) to make it visible.
const countError = (errors, key) => { if (errors) errors[key] = (errors[key] ?? 0) + 1; };
// A limited stat's inputs (registry `value` targets, and Gun Stability's scale targets) are constrained: position
// reductions that keep only score-equivalent or score-dominating positions could drop the positions that meet the
// limit. A loss-aligned stat (it only grows with the loss inputs) keeps those reductions.
export function ordinaryConstrainedTuneTargets(limits) {
  return new Set(Object.keys(limits).flatMap(id => {
    const stat = detailedStats[id];
    if (!stat || stat.lossAligned) return [];
    const {targets} = detailedStatInputs(stat.value);
    return stat.value[0] === 'gunStability' ? [...targets, ...gunStabilityInputTargets[stat.value[1]]] : targets;
  }));
}

export function restrictOrdinaryScoreRanges(controls, statBound, rejects) {
  if (!statBound) return null;
  const edgeIndices = statBound.edgeIndices ?? statBound.indices;
  let offsets;
  for (const control of controls) {
    const {index, functions, positions} = control;
    if (!edgeIndices.has(index) || positions.length < 2 ||
        !functions.some(({target}) => axes.includes(target) || kickTargets.includes(target))) continue;
    const end = positions.length - 1;
    // A rejected prefix or suffix contains no feasible position for any
    // setting of the other controls in their current ranges.
    const excludedFromEdge = (size, fromStart) => {
      let lo = 0, hi = size - 1;
      while (lo < hi) {
        const middle = (lo + hi) >> 1;
        if (fromStart) statBound.setRange(index, 0, middle);
        else statBound.setRange(index, end - middle, end);
        if (rejects()) lo = middle + 1;
        else hi = middle;
      }
      return lo;
    };
    const first = excludedFromEdge(positions.length, true);
    const last = end - excludedFromEdge(positions.length - first, false);
    statBound.setRange(index, first, last);
    if (first || last !== end) {
      (offsets ??= new Map()).set(index, first);
      control.positions = positions.slice(first, last + 1);
    }
  }
  return offsets ?? null;
}

// The native state of a layout with every tuning control at its default
// (`tunes: {}`). Callers may pass one shared `fixedState()` per layout; the
// state is read-only to every caller here.
const fixedStateOf = (kernel, pack, build, mode, fixedState) => fixedState
  ? fixedState() : kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}});

// Writers change a control's selected position range only through setRange,
// which stamps the control. A check reruns only when one of its controls has
// a newer stamp. Its result is a pure function of those controls' ranges, so
// it is also memoized per layout by the ranges' integer positions.
const statMemoLimit = 1 << 16;

export function prepareOrdinaryStatBound({pack, build, mode, controls, modules, limits, minimums,
  baselineState, tableCache, errors, fixedState}) {
  const {kernel, calculate, curves} = modules;
  const stateContract = kernel.u?.screeningStateContract;
  const chartContract = calculate?.screeningChartContract;
  if (stateContract?.version !== 1 || stateContract.evaluate !== kernel.u) return null;
  // Unknown tuning writes can change the mapping, base speed or native profiles.
  if (controls.some(({functions}) => functions.some(({target}) =>
    !axes.includes(target) && !otherTargets.has(target)))) return null;
  const indices = new Set();
  const edgeIndices = new Set();
  const checks = [];
  // Selected position range per control, changed in place only by setRange
  // (not exposed, so no caller can replace an array the intervals read).
  const ranges = controls.map(({positions}) => [0, positions.length - 1]);
  const sizes = controls.map(({positions}) => positions.length);
  const stamps = new Float64Array(controls.length);
  let clock = 0;
  const setRange = (index, lo, hi) => {
    const range = ranges[index];
    if (range[0] === lo && range[1] === hi) return;
    range[0] = lo;
    range[1] = hi;
    stamps[index] = ++clock;
  };
  const fixed = fixedStateOf(kernel, pack, build, mode, fixedState);
  const stats = Object.fromEntries(Object.keys(minimums).map(key => [key, fixed.numeric.mainAttr[statIds[key]]]));
  if (shortfall(stats, minimums) > 1e-8) return {indices, setRange, rejects: () => true};
  if (!Object.keys(limits).length) return null;
  if (chartContract?.version !== 1 || chartContract.calculate !== calculate ||
      chartContract.kernel?.u !== kernel.u) return null;
  const allowedTargets = new Set([...axes, ...otherTargets]);
  const intervalFor = (target, base, {tuneModifier = 'Mult_A', tuneAfterBase = false} = {}) => {
    if (!Number.isFinite(base)) throw Error('Unknown native stat base');
    const writers = controls.filter(({functions}) => functions.some(op => op.target === target));
    if (!writers.length) {
      const value = tuneAfterBase ? base : fixed.value(target, base);
      const point = [value, value];
      return {writers, range: () => point};
    }
    const interval = createOrderedAxisIntervals({pack, build, mode,
      controls: writers.map(control => ({...control, slotPath: control.path})),
      fixed, axes: [target], kernel, ignoredTargets: allowedTargets,
      fallback: () => base, tuneModifier, tuneAfterBase, cache: tableCache});
    // The writers' live range arrays; the interval reads but does not keep them.
    const selected = writers.map(({index}) => ranges[index]);
    const count = selected.length;
    const seenLo = new Int32Array(count), seenHi = new Int32Array(count);
    let known = false, result;
    return {writers, range: () => {
      let changed = !known;
      for (let i = 0; !changed && i < count; i++) {
        changed = selected[i][0] !== seenLo[i] || selected[i][1] !== seenHi[i];
      }
      if (changed) {
        result = interval(selected, 0);
        known = true;
        for (let i = 0; i < count; i++) {
          seenLo[i] = selected[i][0];
          seenHi[i] = selected[i][1];
        }
      }
      return result;
    }};
  };
  // evaluate() returns -1 (infeasible), 0 (unknown) or 1 (feasible) for the
  // current ranges of `writers`, and throws on an unsupported native input.
  const addCheck = (writers, evaluate, errorKey) => {
    const deps = [...new Set(writers.map(({index}) => index))];
    // Mixed-radix code of the deps' [lo, hi] pairs, when it is a safe integer.
    let radix = 1;
    for (const index of deps) radix *= sizes[index] * sizes[index];
    const memo = Number.isSafeInteger(radix) ? new Map() : null;
    const key = () => {
      let code = 0;
      for (let i = deps.length - 1; i >= 0; i--) {
        const index = deps[i], size = sizes[index], lo = ranges[index][0], hi = ranges[index][1];
        if (!(lo >= 0 && lo <= hi && hi < size)) return -1;
        code = code * size * size + lo * size + hi;
      }
      return code;
    };
    let seen = -1, value = 0;
    checks.push(() => {
      if (seen >= 0) {
        let fresh = true;
        for (let i = 0; fresh && i < deps.length; i++) fresh = stamps[deps[i]] <= seen;
        if (fresh) return value;
      }
      const code = memo ? key() : -1;
      const cached = code >= 0 ? memo.get(code) : undefined;
      if (cached !== undefined) {
        value = cached;
        seen = clock;
        return value;
      }
      try {
        value = evaluate();
      } catch {
        seen = -1;
        countError(errors, errorKey);
        return 0;
      }
      seen = clock;
      if (code >= 0) {
        if (memo.size >= statMemoLimit) memo.clear();
        memo.set(code, value);
      }
      return value;
    });
  };
  const add = (id, targets, project, direction = 'max') => {
    const limit = limits[id];
    if (limit === undefined) return;
    try {
      const intervals = targets.map(target => intervalFor(...target));
      const current = new Array(intervals.length), previous = new Array(intervals.length);
      let known = false, feasibility;
      addCheck(intervals.flatMap(({writers}) => writers), () => {
        let same = known;
        for (let i = 0; i < intervals.length; i++) {
          current[i] = intervals[i].range();
          same &&= previous[i] === current[i];
        }
        if (same) return feasibility;
        const projected = project(...current);
        const lo = Math.min(...projected), hi = Math.max(...projected);
        feasibility = !Number.isFinite(lo) || !Number.isFinite(hi) ? 0 : direction === 'min'
          ? (hi < limit ? -1 : lo >= limit ? 1 : 0)
          : (lo > limit ? -1 : hi <= limit ? 1 : 0);
        for (let i = 0; i < intervals.length; i++) previous[i] = current[i];
        known = true;
        return feasibility;
      }, 'stat_check_errors');
      for (const {writers} of intervals) for (const {index} of writers) {
        indices.add(index);
        edgeIndices.add(index);
      }
    } catch {
      // Unsupported native operations leave feasibility to candidate evaluation.
      countError(errors, 'stat_check_setup_errors');
    }
  };
  // Detailed-stat limits from the registry's computations (builder/detailed-stats.mjs). A tuned `value` input is
  // an ordered-axis interval over its writers; everything else is evaluated exactly on the layout's fixed state;
  // the expression is enclosed by applying its operations at the inputs' endpoints (corners), as the native
  // computation is monotone in each input over a sign-stable range and NaN declines the check.
  const behavior = pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId];
  const exactContext = {state: fixed, baseState: baselineState,
    overrides: () => {
      if (chartContract.kernel.s !== kernel.s) throw Error('Unknown native override order');
      return kernel.s(pack, fixed.appliedParts);
    },
    gunStability: () => { throw Error('Gun Stability is bounded separately'); },
    recoilSpan: (state, axis, scale) => recoilSpan(pack, state, axis, scale, spanModes().stock, {kernel, trajectory: spanTrajectory()})};
  // The 20-shot recoil span (tools/recoil_span.mjs): tunes write only recoil and other known targets (checked above),
  // so the layout's ADS profile and fire modes are fixed.
  let spanModeCache;
  const spanTrajectory = () => {
    if (chartContract?.version !== 1 || chartContract.calculate !== calculate || chartContract.kernel?.n !== kernel.n) {
      throw Error('Unknown native chart');
    }
    return chartContract.trajectory;
  };
  const spanModes = () => spanModeCache ??= {stock: kernel.n(pack, baselineState().appliedParts, 1).supportedModes,
    build: kernel.n(pack, fixed.appliedParts, 1).supportedModes};
  const tuned = target => controls.some(({functions}) => functions.some(op => op.target === target));
  const hasTuned = e => Array.isArray(e) && e[0] !== 'num' && e[0] !== 'read' &&
    ((e[0] === 'value' && tuned(e[1])) || e.slice(1).some(hasTuned));
  const span = values => [Math.min(...values), Math.max(...values)];
  const binary = {add: (x, y) => x + y, mul: (x, y) => x * y, div: (x, y) => x / y};
  const compileStat = (expression, inputs) => {
    const compile = e => {
      if (!hasTuned(e)) {
        if (e[0] === 'gunStability') throw Error('Gun Stability is bounded separately');
        const value = evaluateDetailedStat(pack, e, exactContext);
        const point = [value, value];
        return () => point;
      }
      switch (e[0]) {
        case 'value': {
          if (tuned(e[1])) {
            if (hasTuned(e[2])) throw Error('Tuned fallback of a tuned stat input');
            let base = evaluateDetailedStat(pack, e[2], exactContext);
            const options = {};
            if (e[1] === velocityTuneTarget) {
              base = fixed.value(e[1], base);
              options.tuneAfterBase = true;
            }
            if (tuneModifierByTarget[e[1]]) options.tuneModifier = tuneModifierByTarget[e[1]];
            const k = inputs.push([e[1], base, options]) - 1;
            return ranges => ranges[k];
          }
          const fallback = compile(e[2]);
          return ranges => span(fallback(ranges).map(x => fixed.value(e[1], x)));
        }
        case 'fround': case 'floor': {
          const f = e[0] === 'fround' ? Math.fround : Math.floor, inner = compile(e[1]);
          return ranges => inner(ranges).map(f);
        }
        case 'add': case 'mul': case 'div': {
          const op = binary[e[0]], left = compile(e[1]), right = compile(e[2]);
          return ranges => {
            const [a, b] = left(ranges), [c, d] = right(ranges);
            return span([op(a, c), op(a, d), op(b, c), op(b, d)]);
          };
        }
        case 'ratioToBase': {
          const inner = compile(e[1]);
          const denominator = evaluateDetailedStat(pack, e[1], {...exactContext, state: baselineState()});
          return ranges => denominator ? inner(ranges).map(x => x / denominator) : [1, 1];
        }
        case 'recoilSpan': {
          const inner = compile(e[2]), axis = e[1], trajectory = spanTrajectory(), {stock, build: modes} = spanModes();
          const profile = fixed.references?.adsRecoilProfileId;
          return ranges => {
            const range = recoilSpanRange(pack, [profile], axis, inner(ranges), stock, modes, trajectory);
            if (!range) throw Error('Unsupported recoil span range');
            return range;
          };
        }
        default: throw Error('Unsupported tuned stat expression ' + e[0]);
      }
    };
    return compile(expression);
  };
  let verticalRmsLimit;
  for (const [id, limit] of Object.entries(limits)) {
    const stat = detailedStats[id];
    if (!stat) continue;
    if (stat.value[0] === 'gunStability') {
      if (stat.value[1] === 'vertical') verticalRmsLimit = Math.min(verticalRmsLimit ?? Infinity, limit);
      continue;
    }
    let inputs, project;
    try {
      inputs = [];
      project = compileStat(stat.value, inputs);
    } catch {
      countError(errors, 'stat_check_setup_errors');
      continue;
    }
    add(id, inputs, (...ranges) => project(ranges), stat.direction);
  }
  const random = [kickTargets[0], behavior?.kickScales?.randomKickScale || 1];
  const spring = [kickTargets[1], behavior?.kickScales?.springKickScale || 1];
  if (verticalRmsLimit !== undefined && pack.firingKickProfile &&
      !controls.some(({functions}) => functions.some(({target}) => fireTimingTargets.has(target)))) {
    try {
      const timing = gunStabilityTiming(pack, fixed, kernel, curves);
      if (timing) {
        const randomInterval = intervalFor(...random);
        const springInterval = intervalFor(...spring);
        const verticalKick = intervalFor('GGunKickV', timing.reference);
        const verticalModifier = intervalFor('GGunkickV', 1);
        let previousVerticalInputs, previousVerticalRange;
        const multiplyRanges = (a, b, divisor = 1) => {
          const values = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]]
            .map(value => value / divisor);
          return [Math.min(...values), Math.max(...values)];
        };
        const verticalRange = () => {
          const kick = verticalKick.range(), modifier = verticalModifier.range();
          if (!previousVerticalInputs || previousVerticalInputs[0] !== kick || previousVerticalInputs[1] !== modifier) {
            previousVerticalInputs = [kick, modifier];
            previousVerticalRange = multiplyRanges(kick, modifier, timing.reference);
          }
          return previousVerticalRange;
        };
        for (const {index} of [...randomInterval.writers, ...springInterval.writers,
          ...verticalKick.writers, ...verticalModifier.writers]) {
          indices.add(index);
          // RMS is not monotonic along these controls, so don't binary-trim
          // their slider prefixes/suffixes using the edge-only stat helper.
          edgeIndices.delete(index);
        }
        const previousRmsInputs = [];
        let previousRmsFeasibility;
        addCheck([...randomInterval.writers, ...springInterval.writers,
          ...verticalKick.writers, ...verticalModifier.writers], () => {
          const randomRange = randomInterval.range(), springRange = springInterval.range();
          const kickRange = verticalKick.range(), modifierRange = verticalModifier.range();
          if (previousRmsInputs.length && previousRmsInputs[0] === randomRange && previousRmsInputs[1] === springRange &&
              previousRmsInputs[2] === kickRange && previousRmsInputs[3] === modifierRange) {
            return previousRmsFeasibility;
          }
          const lower = verticalRmsLowerBound(pack.firingKickProfile, timing.intervals,
            randomRange, springRange, verticalRange());
          previousRmsInputs[0] = randomRange;
          previousRmsInputs[1] = springRange;
          previousRmsInputs[2] = kickRange;
          previousRmsInputs[3] = modifierRange;
          previousRmsFeasibility = lower !== null && lower > verticalRmsLimit ? -1 : 0;
          return previousRmsFeasibility;
        }, 'rms_check_errors');
      }
    } catch {
      // Unsupported native tuning operations leave RMS feasibility to the leaf evaluator.
      countError(errors, 'rms_check_setup_errors');
    }
  }
  // A contained range can reuse its parent's proof of feasibility.
  const classify = () => {
    let known = 1;
    for (let i = 0; i < checks.length; i++) {
      const feasibility = checks[i]();
      if (feasibility < 0) return -1;
      if (feasibility === 0) known = 0;
    }
    return known;
  };
  return checks.length ? {indices, edgeIndices, setRange, classify, rejects: () => classify() < 0} : null;
}

// A union of singleton recoil-axis cells gives the lightest possible loss
// floor among those cells. Each still allows all other tuning controls.
export function cutsSmallLegacyGrid(bound, cutoff, patternCap, errors) {
  const {box} = bound;
  const size = box.reduce((count, [lo, hi]) => count * (hi - lo + 1), 1);
  if (size < 2 || size > 27 || !Number.isFinite(cutoff)) return null;
  function rejected(depth) {
    if (depth === box.length) {
      const pattern = bound.patternLower();
      return (patternCap !== undefined && pattern > patternCap) || bound.lossLower(pattern) > cutoff;
    }
    const original = box[depth];
    try {
      for (let position = original[0]; position <= original[1]; position++) {
        box[depth] = [position, position];
        if (!rejected(depth + 1)) return false;
      }
      return true;
    } finally {
      box[depth] = original;
    }
  }
  try {
    return rejected(0);
  } catch {
    countError(errors, 'legacy_grid_errors');
    return false;
  }
}

// A slider whose only effect offsets bullet aim changes no modeled recoil, handling, main or detailed stat
// (nothing reads ParallelBulletAimOffsetCm), so its positions are interchangeable. Today: Ash-12's 13020000603.
export function isAimOffsetOnly(functions) {
  return functions?.length === 1 && functions[0].target === 'ParallelBulletAimOffsetCm' &&
    functions[0].modifier === 'Addend';
}

export function createOrdinaryChartMemo(pruning) {
  const values = new Map();
  let serial = 0;
  return chart => {
    const id = serial++;
    const lower = (axis, range) => {
      const key = id + ':' + axis + ':' + numberKey(range[0]) + ':' + numberKey(range[1]);
      const cached = values.get(key);
      if (cached !== undefined) {
        pruning.chart_memo_hits++;
        return cached;
      }
      pruning.chart_memo_misses++;
      const value = axis === 'h' ? chart.horizontalLower(range).weightedDistance : chart.verticalLower(range);
      if (values.size >= 8192) values.delete(values.keys().next().value);
      values.set(key, value);
      return value;
    };
    return (horizontal, vertical) => lower('v', vertical) + lower('h', horizontal);
  };
}

// A request fixes the pack, mode, tuning preference and native runtime. The
// native control grid depends only on the mounted attachment context. Keep
// each layout's mutable control wrappers separate from the cached domains.
export function createOrdinaryControls(pack, request, curves) {
  const cache = new Map();
  // Search-scope accounting: controls whose positions this function reduces, per searched layout.
  const stats = {optic_only: 0, aim_offset: 0};
  const trimmed = new WeakSet();
  const controlsFor = (build, seedOnly, skipAimOffset = false) => {
    const controls = [];
    for (const row of build.mounted) {
      const ids = pack.parts[row.itemId]?.tuneIds;
      if (!ids?.length) continue;
      const key = JSON.stringify([row.itemId, row.slotPath, row.socketId, row.hostItemId, row.source]);
      let entries = cache.get(key);
      if (!entries) {
        entries = [];
        for (const id of ids) {
          const control = curves.c(pack, row, id);
          if (!control || control.enabled === false) continue;
          const positions = curves.n(control);
          if (!positions.length) throw Error('Empty native calibration domain');
          const requested = request.tunes?.[row.slotPath]?.[id];
          const preferred = positions.includes(requested) ? requested : control.range.defaultValue;
          const ordered = positions.includes(preferred)
            ? [preferred, ...positions.filter(value => value !== preferred)] : positions;
          const functions = control.functions ?? [];
          const opticOnly = functions.length > 0 && functions.every(({target}) => opticTargets.has(target));
          const entry = {path: row.slotPath, id, functions, positions: opticOnly ? [ordered[0]] : ordered};
          if (opticOnly && ordered.length > 1) trimmed.add(entry);
          entries.push(entry);
        }
        if (cache.size >= 2048) cache.clear();
        cache.set(key, entries);
      }
      for (const entry of entries) {
        const skip = skipAimOffset && isAimOffsetOnly(entry.functions);
        if (!seedOnly) {
          if (skip && entry.positions.length > 1) stats.aim_offset++;
          else if (trimmed.has(entry)) stats.optic_only++;
        }
        controls.push({...entry, index: controls.length,
          functions: skip ? [] : entry.functions,
          positions: seedOnly || skip ? [entry.positions[0]] : entry.positions});
      }
    }
    return controls;
  };
  controlsFor.stats = stats;
  return controlsFor;
}

function controlIntervals({pack, build, mode, controls, fixed, kernel, tableCache, targets, fallback,
  tuneModifier, verifyDeclaredTargets}) {
  const writers = controls.filter(({functions}) => functions.some(({target}) => targets.includes(target)));
  const box = writers.map(({positions}) => [0, positions.length - 1]);
  const intervals = createOrderedAxisIntervals({pack, build, mode, fixed, axes: targets,
    controls: writers.map(control => ({...control, slotPath: control.path})), kernel,
    ignoredTargets: new Set([...axes, ...otherTargets]), cache: tableCache, fallback, tuneModifier, verifyDeclaredTargets});
  const tunes = {};
  for (const {path, id, positions} of writers) (tunes[path] ??= {})[id] = positions[0];
  const native = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  const singleton = writers.map(() => [0, 0]);
  if (targets.some((target, index) => intervals(singleton, index)[0] !== native.value(target, fallback(target)))) {
    throw Error('Ordered tuning model and native value disagree');
  }
  return {writers, box, intervals};
}

// How a detailed-stat expression moves with value(target) on this layout, every other input held: +1 (never
// down), -1 (never up) or 0 (unknown, or the target is not read). Structural: monotone operations keep the sign,
// a static factor or divisor contributes its sign, anything else is unknown.
function statMonotonicity(pack, expression, target, context) {
  const reads = e => Array.isArray(e) && e[0] !== 'num' && e[0] !== 'read' &&
    ((e[0] === 'value' && e[1] === target) || e.slice(1).some(reads));
  const constant = e => evaluateDetailedStat(pack, e, context);
  const sign = c => Number.isNaN(c) ? 0 : c >= 0 ? 1 : -1;
  const walk = e => {
    switch (e[0]) {
      case 'value': return e[1] === target && !reads(e[2]) ? 1 : 0;
      case 'fround': case 'floor': return walk(e[1]);
      case 'add': return reads(e[1]) && reads(e[2]) ? 0 : walk(reads(e[1]) ? e[1] : e[2]);
      case 'mul': {
        if (reads(e[1]) && reads(e[2])) return 0;
        const [varying, fixed] = reads(e[1]) ? [e[1], e[2]] : [e[2], e[1]];
        return sign(constant(fixed)) * walk(varying);
      }
      case 'div': {
        if (reads(e[2])) return 0;
        const d = constant(e[2]);
        return Number.isNaN(d) || d === 0 ? 0 : (d > 0 ? 1 : -1) * walk(e[1]);
      }
      case 'ratioToBase': {
        const d = constant(e[1]) === undefined ? NaN : evaluateDetailedStat(pack, e[1], {...context, state: context.baseState()});
        return !d ? 0 : (d > 0 ? 1 : -1) * walk(e[1]);
      }
      default: return 0;
    }
  };
  return reads(expression) ? walk(expression) : 0;
}

// The fallback a stat expression gives value(target), evaluated exactly (undefined if it reads it otherwise).
function targetFallback(pack, expression, target, context) {
  let found;
  const walk = e => {
    if (!Array.isArray(e) || e[0] === 'num' || e[0] === 'read') return;
    if (e[0] === 'value' && e[1] === target) found ??= e[2];
    e.slice(1).forEach(walk);
  };
  walk(expression);
  return found === undefined ? undefined : evaluateDetailedStat(pack, found, context);
}

// A control whose only constrained effect is one reducible limit input keeps its best feasible extreme position
// for every limit that reads the input (they must agree, and agree with the handling tie-break).
export function reduceOrdinaryStatControls({pack, build, mode, controls, modules, limits, constrainedTargets, tableCache,
  errors, fixedState, baselineState}) {
  const limited = Object.keys(limits).map(id => detailedStats[id]).filter(stat => stat && stat.value[0] !== 'gunStability');
  const readers = Object.keys(reducibleLimitTargets).map(target => [target, limited.filter(stat =>
    detailedStatInputs(stat.value).targets.includes(target))]).filter(([, stats]) => stats.length);
  if (!readers.length) return 0;
  const {kernel, calculate, curves} = modules;
  const native = kernel.u?.screeningStateContract;
  const chart = calculate?.screeningChartContract;
  if (native?.version !== 1 || native.evaluate !== kernel.u || chart?.version !== 1 ||
      chart.calculate !== calculate || chart.kernel?.u !== kernel.u ||
      controls.some(({functions}) => functions.some(({target}) => !axes.includes(target) && !otherTargets.has(target)))) return 0;
  const candidates = target => new Set(controls.filter(({functions, positions}) =>
    positions.length > 1 && functions.some(effect => effect.target === target) &&
    functions.every(effect => effect.target === target ||
      (inertTargets.has(effect.target) && !constrainedTargets.has(effect.target)))));
  const fixed = fixedStateOf(kernel, pack, build, mode, fixedState);
  let base;
  const context = {state: fixed,
    baseState: () => base ??= baselineState?.() ?? kernel.u(pack, curves.o(pack, []), {mode, tacticalEffective: false, tunes: {}}),
    overrides: () => kernel.s(pack, fixed.appliedParts), gunStability: () => NaN};
  let reduced = 0;
  const reduce = (selected, target, fallback, maximum, tuneModifier) => {
    if (!selected.size || !Number.isFinite(fallback)) return;
    try {
      const {writers, box, intervals} = controlIntervals({pack, build, mode, controls, fixed, kernel, tableCache,
        targets: [target], fallback: () => fallback, tuneModifier, verifyDeclaredTargets: true});
      const positions = intervals.extremePositions(box, 0, maximum);
      if (!positions) return;
      writers.forEach((control, index) => {
        if (!selected.has(control)) return;
        control.positions = [control.positions[positions[index]]];
        reduced++;
      });
    } catch {
      // Keep the original grid when the native operation program is unsupported.
      countError(errors, 'stat_reduction_errors');
    }
  };
  for (const [target, stats] of readers) {
    let preference, fallback;
    try {
      const wants = stats.map(stat => {
        const direction = statMonotonicity(pack, stat.value, target, context);
        return direction === 0 ? null : (stat.direction === 'max') === (direction > 0) ? 'min' : 'max';
      });
      preference = wants.every(want => want && want === wants[0]) ? wants[0] : null;
      const fallbacks = stats.map(stat => targetFallback(pack, stat.value, target, context));
      fallback = fallbacks.every(value => Object.is(value, fallbacks[0])) ? fallbacks[0] : NaN;
    } catch {
      countError(errors, 'stat_reduction_errors');
      continue;
    }
    // Lower ADS time also improves the Handling tie-break; an inert input (ADS speed) leaves the objectives unchanged.
    const handling = reducibleLimitTargets[target].handling;
    if (!preference || (handling && handling !== preference)) continue;
    reduce(candidates(target), target, fallback, preference === 'max', tuneModifierByTarget[target] ?? 'Mult_A');
  }
  return reduced;
}

function kickTree(context, scorer) {
  try {
    const behavior = context.pack.handling.weaponBehaviorProfiles?.[context.pack.weapon.references.weaponBehaviorProfileId];
    const fallback = target => behavior?.kickScales?.[target === kickTargets[0] ? 'randomKickScale' : 'springKickScale'] ?? 1;
    const {writers, box, intervals} = controlIntervals({...context, targets: kickTargets, fallback});
    if (writers.some(({functions}) => functions.some(({target}) => axes.includes(target)))) return null;
    // The kick score (tools/kick_score.mjs) also reads the four axis scales. No tuning may write them here, so they
    // are the fixed state's values; with the legacy kick the score is the norm of the two kick scales.
    const coefficients = scorer.kickCoefficients;
    if (coefficients && context.controls.some(({functions}) =>
      functions.some(({target}) => kickScoreTargets.includes(target) && !kickTargets.includes(target)))) return null;
    const kickOf = coefficients
      ? (random, spring) => kickScore(coefficients, (target, fallback) => target === kickTargets[0] ? random
        : target === kickTargets[1] ? spring : context.fixed.value(target, fallback))
      : (random, spring) => scorer.norm(random, spring);
    // The axis scales come from the layout, not the tuning program, so they join every cache key.
    const axisKey = coefficients ? ':' + JSON.stringify(kickScoreTargets.filter(target => !kickTargets.includes(target))
      .map(target => context.fixed.value(target, target.startsWith('GGunKick') ? coefficients.reference : 1))) : '';
    let tuples = 1, nodes = 1;
    for (const {positions} of writers) {
      tuples *= positions.length;
      nodes += tuples;
    }
    const indices = new Set(writers.map(({index}) => index));
    const programKey = coefficients ? () => intervals.programKey() + axisKey : intervals.programKey;
    if (nodes > 16384) {
      // Avoid materializing a large tree. An exact terminal kick still lets
      // the layout discard a tuple before running the full native scorer.
      const offsets = new Map(writers.map(({index}, offset) => [index, offset]));
      const last = writers.length - 1;
      const prefixCount = writers.slice(0, last).reduce((count, writer) => count * writer.positions.length, 1);
      const cacheKey = context.tableCache && 'large-kick-minimum:' + programKey();
      const root = {minimum: context.tableCache?.get(cacheKey) ?? 0};
      const terminal = {minimum: 0}, prefixes = new Map();
      let prefixBest = Infinity;
      // singletonValue is intervals(box, axis)[0] without allocation (same operations, same order).
      const exactKick = () => kickOf(intervals.singletonValue(box, 0), intervals.singletonValue(box, 1));
      const lastCount = writers[last].positions.length;
      // The prefix key is the lower ends of box[0..last-1] (as the former
      // comma-joined key was), as one mixed-radix integer when that is exact.
      const integerKey = Number.isSafeInteger(prefixCount);
      const prefixKey = () => {
        if (!integerKey) return box.slice(0, last).map(range => range[0]).join(',');
        let key = 0;
        for (let i = 0; i < last; i++) key = key * writers[i].positions.length + box[i][0];
        return key;
      };
      const singletonPrefix = () => {
        for (let i = 0; i < last; i++) if (box[i][0] !== box[i][1]) return false;
        return true;
      };
      // Per-position kicks of the last selected prefix: the terminal select
      // reads the value the prefix loop computed for the identical box.
      let current = null;
      const axis0 = new Float64Array(lastCount), axis1 = new Float64Array(lastCount);
      return {
        root, indices, programKey,
        select(index, position) {
          const offset = offsets.get(index);
          box[offset] = [position, position];
          try {
            if (offset === last) {
              terminal.minimum = current !== null && current.values && current.key === prefixKey() && singletonPrefix()
                ? current.values[position] : exactKick();
              return Number.isFinite(terminal.minimum) ? terminal : undefined;
            }
            if (offset !== last - 1 || lastCount > 256) return undefined;
            const key = prefixKey();
            const known = prefixes.get(key);
            if (known) {
              current = known;
              return known;
            }
            current = null;
            let minimum = Infinity;
            const exact = singletonPrefix();
            const values = exact ? new Float64Array(lastCount) : null;
            if (exact && intervals.singletonSweep(box, 0, last, axis0) && intervals.singletonSweep(box, 1, last, axis1)) {
              for (let p = 0; p < lastCount; p++) {
                const value = kickOf(axis0[p], axis1[p]);
                values[p] = value;
                minimum = Math.min(minimum, value);
              }
              // Leave the box as the position-by-position loop leaves it.
              box[last] = [lastCount - 1, lastCount - 1];
            } else {
              for (let p = 0; p < lastCount; p++) {
                box[last] = [p, p];
                const value = exactKick();
                if (values) values[p] = value;
                minimum = Math.min(minimum, value);
              }
            }
            if (!Number.isFinite(minimum)) return undefined;
            if (prefixes.size >= 16384) prefixes.clear();
            const prefix = {minimum, key, values};
            prefixes.set(key, prefix);
            current = prefix;
            prefixBest = Math.min(prefixBest, minimum);
            if (prefixes.size === prefixCount) {
              root.minimum = prefixBest;
              context.tableCache?.set(cacheKey, prefixBest);
            }
            return prefix;
          } catch {
            countError(context.errors, 'kick_select_errors');
            return undefined;
          }
        },
      };
    }
    let memo = context.tableCache?.get('kick-trees');
    if (!memo && context.tableCache) {
      memo = {entries: new Map(), nodes: 0};
      context.tableCache.set('kick-trees', memo);
    }
    const trees = memo?.entries;
    const key = trees && intervals.inputKey() + axisKey;
    const visit = depth => {
      if (depth === writers.length) {
        const minimum = kickOf(intervals(box, 0)[0], intervals(box, 1)[0]);
        if (!Number.isFinite(minimum)) throw Error('Nonfinite native kick');
        return {minimum};
      }
      const children = writers[depth].positions.map((_, index) => {
        box[depth] = [index, index];
        return visit(depth + 1);
      });
      return {minimum: Math.min(...children.map(node => node.minimum)), children};
    };
    let root = trees?.get(key)?.root;
    if (!root) {
      root = visit(0);
      if (memo) {
        while (trees.size >= 32 || memo.nodes + nodes > 65536) {
          const oldest = trees.keys().next().value;
          memo.nodes -= trees.get(oldest).nodes;
          trees.delete(oldest);
        }
        trees.set(key, {root, nodes});
        memo.nodes += nodes;
      }
    }
    return {root, programKey, indices};
  } catch {
    countError(context.errors, 'kick_tree_errors');
    return null;
  }
}

function handlingDominance(context) {
  const positions = new Map();
  try {
    if (!context.controls.some(({functions}) => functions.some(({target}) => target === adsTarget) &&
        functions.every(({target}) => target === adsTarget || inertTargets.has(target)))) return positions;
    const aiming = context.pack.handling.aimingProfiles[context.fixed.references.aimingProfileId];
    const {writers, box, intervals} = controlIntervals({...context, targets: [adsTarget],
      fallback: () => aiming.adsOnTimeSeconds});
    const indices = intervals.minimizingPositions(box, 0);
    if (indices) writers.forEach(({functions, index, positions: values}, offset) => {
      if (functions.every(({target}) => target === adsTarget || inertTargets.has(target))) {
        positions.set(index, values[indices[offset]]);
      }
    });
  } catch {
    // The full native tuning grid is still available.
    countError(context.errors, 'handling_dominance_errors');
  }
  return positions;
}

// The allowed writes leave the chart profile, timing, and main-stat mappings
// fixed. Unknown writes and unproved native contexts use the direct scorer.
export function prepareOrdinaryBound({pack, build, mode, controls, modules, scorer, tableCache, memoChart,
  projectedCharts, firing, variableNormLower, errors, fixedState}) {
  const {kernel, calculate} = modules;
  const stateContract = kernel.u?.screeningStateContract;
  const chartContract = calculate?.screeningChartContract;
  const chartPattern = scorer.solverPlan.chartPattern;
  const triggerPattern = scorer.triggerPattern;
  if (stateContract?.version !== 1 || stateContract.evaluate !== kernel.u || firing === 'spam') return null;
  if (chartPattern && (chartContract?.version !== 1 || chartContract.calculate !== calculate ||
      !['s', 'r', 'n', 't', 'd', 'u'].every(key => chartContract.kernel?.[key] === kernel[key]))) return null;
  const chartControls = [];
  let variableKick = false;
  for (const {path, id, positions, functions, index} of controls) {
    if (functions.some(({target}) => !axes.includes(target) && !otherTargets.has(target))) return null;
    // The kick score reads the axis scales too (tools/kick_score.mjs); the legacy kick only the two kick scales.
    if (functions.some(({target}) => (scorer.kickCoefficients ? kickScoreTargets : kickTargets).includes(target))) variableKick = true;
    if (!functions.some(({target}) => axes.includes(target))) continue;
    if (!axes.every(axis => functions.filter(effect => effect.target === axis && effect.modifier === 'Mult_A').length === 1)) return null;
    chartControls.push({slotPath: path, id, positions, index});
  }
  try {
    const fixed = fixedStateOf(kernel, pack, build, mode, fixedState);
    let patternKey = 'legacy', project, patternBound, raw;
    if (triggerPattern) {
      const id = fixed.references.adsRecoilProfileId;
      patternKey = triggerPattern.kind + ':' + id;
      raw = scorer.raw(build, {}, fixed);
      patternBound = (horizontal, vertical) => triggerPattern.lower(id, horizontal, vertical);
    } else if (chartPattern) {
      const profile = pack.handling.recoilProfiles[fixed.references.adsRecoilProfileId];
      const path = timedRecoil(pack, build, {}, {mode, shot_count: 20}, modules,
        {abstractProfile: true, state: fixed, pointsOnly: true});
      if (path.status !== 'modeled' || !profile) return null;
      const times = path.points.map(point => point.time_ms);
      // The native profile and shot times determine the chart enclosure.
      patternKey = 'chart:' + JSON.stringify([fixed.references.adsRecoilProfileId, times]);
      patternBound = tableCache?.get(patternKey);
      if (!patternBound) {
        const bounds = createNativeChartInterval(profile, times);
        patternBound = memoChart ? memoChart(bounds) : (h, v) => bounds.lower(h, v).pattern;
        tableCache?.set(patternKey, patternBound);
      }
      raw = scorer.raw(build, {}, fixed, () => path);
      const values = axes.map(axis => fixed.value(axis, 1));
      const points = chartContract.trajectory(profile, ...values, false, 20);
      if (points.length !== path.points.length || points.some((point, index) =>
        point.x !== path.points[index].x || point.y !== path.points[index].y)) return null;
      if (patternBound(...values.map(value => [value, value])) > raw.pattern) return null;
      let previousAxes, previousPath;
      // Shot times vary between builds when parts override the firing schedule; the trajectory geometry
      // (profile and axis values only) is then shared across timelines. A pure memo: it changes no result.
      const geometryPrefix = projectedCharts && Object.keys(pack.combat?.specialFire?.itemOverrides ?? {}).length
        ? 'geometry:' + fixed.references.adsRecoilProfileId : null;
      const rememberProjection = (key, value) => {
        if (!projectedCharts) return;
        if (projectedCharts.size >= 1024) projectedCharts.delete(projectedCharts.keys().next().value);
        projectedCharts.set(key, value);
      };
      project = state => {
        if (state.references.adsRecoilProfileId !== fixed.references.adsRecoilProfileId) return null;
        const horizontal = state.value(axes[0], 1), vertical = state.value(axes[1], 1);
        if (previousAxes && Object.is(previousAxes[0], horizontal) && Object.is(previousAxes[1], vertical)) {
          return previousPath;
        }
        const key = projectedCharts && patternKey + ':' + numberKey(horizontal) + ':' + numberKey(vertical);
        let chart = projectedCharts?.get(key);
        if (!chart) {
          const geometryKey = geometryPrefix && geometryPrefix + ':' + numberKey(horizontal) + ':' + numberKey(vertical);
          let geometry = geometryKey ? projectedCharts.get(geometryKey) : undefined;
          if (!geometry) {
            geometry = chartContract.trajectory(profile, horizontal, vertical, false, 20);
            if (geometryKey) rememberProjection(geometryKey, geometry);
          }
          chart = {status: 'modeled', points: geometry.map((point, index) => ({...point, time_ms: times[index]}))};
          rememberProjection(key, chart);
        }
        previousAxes = [horizontal, vertical];
        previousPath = chart;
        return previousPath;
      };
    } else {
      raw = scorer.raw(build, {}, fixed);
      // Only call the native norm at an exact pair. Varying pairs need an
      // audited runtime floor or the portable nonnegative floor.
      patternBound = (h, v) => h[0] === h[1] && v[0] === v[1]
        ? scorer.norm(h[0], v[0]) : variableNormLower?.(h, v) ?? 0;
    }
    const intervals = createOrderedAxisIntervals({pack, build, mode, controls: chartControls,
      fixed, axes, kernel, ignoredTargets: otherTargets, cache: tableCache});
    const box = chartControls.map(({positions}) => [0, positions.length - 1]);
    const byIndex = new Map(chartControls.map(({index}, axisIndex) => [index, axisIndex]));
    const context = {pack, build, mode, controls, fixed, kernel, tableCache, errors};
    let kick;
    const getKick = () => {
      if (kick === undefined) kick = variableKick ? kickTree(context, scorer) : null;
      return kick;
    };
    let previousBox, previousPattern;
    const patternLower = () => {
      if (!previousBox || box.some(([lo, hi], index) => lo !== previousBox[index][0] || hi !== previousBox[index][1])) {
        previousPattern = patternBound(intervals(box, 0), intervals(box, 1));
        previousBox = box.slice();
      }
      return previousPattern;
    };
    const patternProgramKey = () => patternKey + ':' + intervals.programKey();
    return {
      get kick() { return getKick(); },
      get handlingPositions() { return handlingDominance(context); },
      byIndex, box, inert: new Set(controls.filter(({functions}) =>
        functions.every(({target}) => inertTargets.has(target))).map(({index}) => index)),
      project,
      patternLower,
      patternProgramKey,
      lossProgramKey() {
        const kick = getKick();
        return JSON.stringify([patternProgramKey(), raw.camera,
          kick ? kick.programKey() : (variableKick ? 0 : raw.kick)]);
      },
      lossLower(pattern, minimumKick = getKick()?.root.minimum ?? (variableKick ? 0 : raw.kick)) {
        return scorer.score({pattern, camera: raw.camera, kick: minimumKick});
      },
    };
  } catch {
    // Unsupported contexts return null above; reaching here means the setup threw.
    countError(errors, 'layout_bound_setup_errors');
    return null;
  }
}
