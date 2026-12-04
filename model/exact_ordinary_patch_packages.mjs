// Patch packages for the Exact ordinary mount walk
// (docs/optimization/pruning_proofs.md#patch-packages).
//
// A package is the assignment of pure patches (or nothing) to the candidate
// block slots that hold no other item (`exact_ordinary_symmetry.mjs?v=caf98cfb2d5d8337`
// preparePatchBlock: same pure-patch definition, slots and `accepts` legality).
// Pure patches write only safe-integer Addends to main and display attributes,
// so a package changes the native state only through its per-target totals.
//
// Layer 1 (equal totals, always on): of two packages over the same free slots
// with the same totals on every target, keep the cheaper one, or at equal price
// the one with the smaller canonical key. Same native state, so preset-agnostic.
// Layer 3 (dominance, from tools/stat_directions.mjs): drop a package when
// another one over the same free slots is at least as good on every target the
// request reads, in its declared direction, and is cheaper or ties on price
// with a smaller key. A target that is `any` must be equal.
// Both are domain reductions: each dropped build has a legal twin that the
// phase's total order strictly prefers.
//
// Forecast (layer 3 bound): all layouts that share the rest (every slot except
// the free block slots) are bounded by one optimistic layout P* that fills the
// free slots with patches at least as good as every patch they offer (one
// patch, as many times as the remaining budget can pay for, when one covers
// them all). Its loss lower bound is a lower bound for every such layout, so
// they are cut together.
//
// Any condition the proofs need that does not hold disables the part (null).

import {preparePatchBlock} from './exact_ordinary_symmetry.mjs?v=caf98cfb2d5d8337';
import {ANY, HIGHER, IGNORE, LOWER, targetDirection} from './stat_directions.mjs?v=caf98cfb2d5d8337';

const safeIdentity = /^[0-9A-Za-z_./-]+$/;

// Is `a` at least as good as `b` on every target under `directions`?
function covers(a, b, directions) {
  for (let t = 0; t < directions.length; t++) {
    const d = directions[t];
    if (d === IGNORE) continue;
    if (d === HIGHER ? a[t] < b[t] : d === LOWER ? a[t] > b[t] : a[t] !== b[t]) return false;
  }
  return true;
}
const equalVectors = (a, b) => a.every((value, t) => value === b[t]);
// Canonical key order of two assignments over the same free slots (block path order, empty last).
function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export function createPatchPackages({pack, mode, compiled, fixed = [], kernel, scorer, restrictions, paths,
  costs, budget, directions = null, lossDirections = null, dominance = true, maxStates = 1 << 15}) {
  const prepared = preparePatchBlock({pack, mode, compiled, fixed, kernel, scorer, restrictions, paths});
  if (!prepared) return null;
  const {items, rank, EMPTY, OTHER, block, accepts, programs} = prepared;
  // Key order needs every path in the canonical key to sort by code units.
  if (compiled.nodes.some(node => !safeIdentity.test(node.path))) return null;
  const price = items.map(item => mode === 'mp' ? 0 : costs?.[item]);
  if (!price.every(value => Number.isSafeInteger(value) && value >= 0)) return null;

  // Per-target Addend totals of each item (Mult_A rows are 0 and change nothing).
  const targetIndex = new Map();
  const rows = programs.map(text => text.split(';').filter(Boolean).map(row => JSON.parse(row)));
  for (const list of rows) for (const [target, modifier] of list) {
    if (modifier === 'Addend' && !targetIndex.has(target)) targetIndex.set(target, targetIndex.size);
  }
  const targets = [...targetIndex.keys()];
  const vectors = rows.map(list => {
    const vector = new Array(targets.length).fill(0);
    for (const [target, modifier, value] of list) if (modifier === 'Addend') vector[targetIndex.get(target)] += value;
    return vector;
  });
  vectors.push(new Array(targets.length).fill(0)); // EMPTY
  price.push(0);
  if (!vectors.flat().every(value => Number.isSafeInteger(value) && Math.abs(value) <= 2 ** 20)) return null;
  const sameState = targets.map(() => ANY);
  const reads = directions && dominance ? targets.map(target => targetDirection(target, directions)) : sameState;

  const byPath = new Map(block.map((row, index) => [row.path, index]));
  const lastWalk = Math.max(...block.map(row => row.walk));
  const values = new Int32Array(block.length);
  const stats = {paths: block.length, items: items.length, targets: targets.length, equal_cuts: 0, dominated_cuts: 0,
    shapes: 0, shape_overflows: 0, verdicts: 0};

  // Every reachable (totals, price) over a shape, each with its smallest assignment.
  const shapes = new Map();
  function frontier(free, masks, shapeKey) {
    let states = shapes.get(shapeKey);
    if (states !== undefined) return states;
    if (shapes.size >= 512) shapes.clear();
    let current = new Map([['', {vector: vectors[EMPTY], cost: 0, assign: []}]]);
    for (let i = free.length - 1; i >= 0 && current; i--) {
      const next = new Map();
      // Ascending rank with empty last: the first assignment to reach a state is its smallest.
      for (let r = 0; r <= EMPTY; r++) {
        if (r !== EMPTY && masks[i][r] !== '1') continue;
        for (const state of current.values()) {
          const vector = state.vector.map((value, t) => value + vectors[r][t]);
          const cost = state.cost + price[r];
          const key = vector.join(',') + '|' + cost;
          if (!next.has(key)) next.set(key, {vector, cost, assign: [r, ...state.assign]});
        }
        if (next.size > maxStates) break;
      }
      current = next.size > maxStates ? null : next;
    }
    states = current ? [...current.values()] : null;
    if (!states) stats.shape_overflows++;
    stats.shapes++;
    shapes.set(shapeKey, states);
    return states;
  }

  const verdicts = new Map();
  // 0 keep, 1 equal totals (layer 1), 2 dominated (layer 3).
  function verdict(free, masks, assign, shapeKey) {
    const key = shapeKey + '#' + assign.join(',');
    let result = verdicts.get(key);
    if (result !== undefined) return result;
    result = 0;
    const states = frontier(free, masks, shapeKey);
    if (states) {
      const vector = new Array(targets.length).fill(0);
      let cost = 0;
      for (const r of assign) {
        cost += price[r];
        for (let t = 0; t < targets.length; t++) vector[t] += vectors[r][t];
      }
      for (const state of states) {
        if (state.cost > cost) continue;
        const strict = state.cost < cost || lexLess(state.assign, assign);
        if (!strict) continue;
        if (equalVectors(state.vector, vector)) { result = 1; break; }
        if (result === 0 && reads !== sameState && covers(state.vector, vector, reads)) result = 2;
      }
    }
    if (verdicts.size >= 1 << 17) verdicts.clear();
    verdicts.set(key, result);
    stats.verdicts++;
    return result;
  }

  // Called after the walk fixes depth `depth` (or at a leaf with depth === paths.length).
  // Once every block slot is decided, the package is final for every completion.
  function admit(depth, config, activation) {
    if (depth !== lastWalk && depth !== paths.length) return true;
    values.fill(EMPTY);
    for (const {slotPath, itemId} of config) {
      const b = byPath.get(slotPath);
      if (b !== undefined) values[b] = rank.get(itemId) ?? OTHER;
    }
    const free = [], masks = [], assign = [];
    let shapeKey = '';
    for (let b = 0; b < block.length; b++) {
      if (values[b] === OTHER) continue;
      let mask = '';
      for (let r = 0; r < items.length; r++) mask += accepts(b, r, activation) ? '1' : '0';
      free.push(b); masks.push(mask); assign.push(values[b]);
      shapeKey += b + ':' + mask + ',';
    }
    if (free.length === 0) return true;
    const result = verdict(free, masks, assign, shapeKey);
    if (result === 1) stats.equal_cuts++;
    else if (result === 2) stats.dominated_cuts++;
    return result === 0;
  }

  // Forecast. The rest fixes every host, so the resolved layout's slot options are
  // exactly what its free slots can hold.
  const lossReads = lossDirections ? targets.map(target => targetDirection(target, lossDirections)) : null;
  const forecastStats = {evaluations: 0, unsupported: 0, rests: 0, errors: 0};
  const forecastPlans = new Map();
  // Slots that can raise a loss stat (empty does not cover what they offer), each
  // with one offered patch that covers everything the slot offers and empty.
  // With one patch m that covers every patch those slots offer, at most k of
  // them fit the budget; otherwise each such slot gets its own cover.
  function plan(free, offered) {
    const key = free.map((b, i) => b + ':' + offered[i].join('.')).join(',');
    if (forecastPlans.has(key)) return forecastPlans.get(key);
    if (forecastPlans.size >= 4096) forecastPlans.clear();
    let result = null;
    const pool = [...new Set(offered.flat())];
    const anyZero = lossReads.every((d, t) => d !== ANY || pool.every(r => vectors[r][t] === 0));
    const offeredAt = b => offered[free.indexOf(b)];
    const raising = free.filter(b => !offeredAt(b).every(r => covers(vectors[EMPTY], vectors[r], lossReads)));
    const own = raising.map(b => offeredAt(b).find(m => covers(vectors[m], vectors[EMPTY], lossReads) &&
      offeredAt(b).every(r => covers(vectors[m], vectors[r], lossReads))));
    if (anyZero && own.every(m => m !== undefined)) {
      const reach = [...new Set(raising.flatMap(offeredAt))];
      const uniform = reach.find(m => raising.every(b => offeredAt(b).includes(m)) && covers(vectors[m], vectors[EMPTY], lossReads) &&
        reach.every(r => covers(vectors[m], vectors[r], lossReads)));
      const relevant = reach.filter(r => lossReads.some((d, t) => (d === HIGHER || d === LOWER) && vectors[r][t] !== 0));
      result = {raising, own, uniform, cheapest: relevant.length ? Math.min(...relevant.map(r => price[r])) : 0};
    }
    forecastPlans.set(key, result);
    return result;
  }
  // The optimistic layout for `config`: {key, config, restCost} or null.
  function optimistic(config, build) {
    if (!lossReads) return null;
    const options = new Map(build.slots.map(slot => [slot.slotPath, slot.options]));
    const free = [], offered = [];
    const rest = [];
    let restCost = 0;
    for (const row of config) {
      const b = byPath.get(row.slotPath);
      if (b !== undefined && rank.has(row.itemId)) continue;
      rest.push(row);
    }
    for (const row of build.mounted) {
      if (row.source !== 'equipped') continue;
      const b = byPath.get(row.slotPath);
      if (b !== undefined && rank.has(row.itemId)) continue;
      restCost += mode === 'mp' ? 0 : costs[row.itemId];
    }
    const occupied = new Set(rest.map(row => row.slotPath));
    for (let b = 0; b < block.length; b++) {
      const here = options.get(block[b].path);
      if (!here || occupied.has(block[b].path)) continue;
      // Only pure options: a layout holding any other option here has a different rest.
      free.push(b);
      offered.push(here.filter(item => rank.has(item)).map(item => rank.get(item)).sort((x, y) => x - y));
    }
    if (!free.length) return null;
    const key = JSON.stringify([rest.map(row => [row.slotPath, row.itemId]).sort(), free]);
    const chosen = plan(free, offered);
    if (!chosen) return {key, config: null};
    const {raising, own, uniform, cheapest} = chosen;
    let filled;
    if (uniform !== undefined) {
      let count = raising.length;
      if (cheapest > 0 && Number.isSafeInteger(budget)) {
        count = Math.max(0, Math.min(count, Math.floor((budget - restCost) / cheapest)));
      }
      filled = raising.slice(0, count).map(b => ({slotPath: block[b].path, itemId: items[uniform]}));
    } else filled = raising.map((b, i) => ({slotPath: block[b].path, itemId: items[own[i]]}));
    return {key, config: [...rest, ...filled], restCost};
  }
  const forecastCache = new Map();
  // Lower loss bound shared by every layout with this rest, or undefined.
  function forecast(config, build, lowerOf, onForecast) {
    const target = optimistic(config, build);
    if (!target) return undefined;
    let entry = forecastCache.get(target.key);
    if (entry === undefined) {
      forecastStats.rests++;
      let lower;
      if (target.config) {
        forecastStats.evaluations++;
        // A failed bound only forgoes the forecast; count it (pruning.patch_forecast_errors).
        try { lower = lowerOf(target.config); } catch { lower = undefined; forecastStats.errors++; }
      }
      if (lower === undefined) forecastStats.unsupported++;
      entry = {lower, restCost: target.restCost};
      onForecast?.({rest: target.key, config: target.config, lower});
      if (forecastCache.size >= 1 << 16) forecastCache.clear();
      forecastCache.set(target.key, entry);
    }
    return entry.lower === undefined ? undefined : entry;
  }

  return {admit, forecast, stats, forecastStats, paths: block.map(row => row.path), items, targets};
}
