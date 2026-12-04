// Integer-addend fast path in tools/branch_score_bounds.mjs must equal the
// general native fold (foldedAddGroups / foldedProductGroups) bit for bit.
import assert from 'node:assert/strict';
import {integerAddendFold, integerAddendPlan} from '../tools/branch_score_bounds.mjs';
import {foldedAddGroups, foldedProductGroups} from '../tools/branch_native_ranges.mjs';

// The general path in createBranchScoreBound, restated for one target.
function generalFold(staticAtoms, groups, act) {
  const alternatives = [[staticAtoms]];
  for (const rows of groups) {
    const active = rows.filter(row => act[row.index] !== 0);
    const required = active.filter(row => act[row.index] === 2);
    if (required.length > 1) throw Error('Inconsistent branch occupancy');
    alternatives.push(required.length ? [required[0].atoms] : [undefined, ...active.map(row => row.atoms)]);
  }
  const byField = field => alternatives.map(group => group.map(data => data?.[field] ?? []));
  return [foldedAddGroups(byField('addend')), foldedAddGroups(byField('multA')), foldedProductGroups(byField('multC'))];
}
function outcome(run) {
  try { return {value: run()}; } catch (error) { return {error: error.message}; }
}
function check(staticAtoms, groups, act, label) {
  const plan = integerAddendPlan(staticAtoms, groups);
  assert.ok(plan, `${label}: plan expected`);
  const fast = outcome(() => [integerAddendFold(plan, act), [0, 0], [1, 1]]);
  const general = outcome(() => generalFold(staticAtoms, groups, act));
  if (general.error || fast.error) { assert.equal(fast.error, general.error, label); return 'error'; }
  for (let f = 0; f < 3; f++) {
    assert.equal(general.value[f].length, 2, label);
    for (let e = 0; e < 2; e++) {
      assert.ok(Object.is(fast.value[f][e], general.value[f][e]),
        `${label}: field ${f} end ${e}: fast ${fast.value[f][e]} general ${general.value[f][e]}`);
    }
  }
  return 'value';
}

// Deterministic PRNG (mulberry32).
let seed = 0x5eed;
const random = () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const scales = [3, 40, 1000, 2 ** 20, 2 ** 40];
function atoms(scale) {
  if (random() < .15) return undefined;
  const addend = Array.from({length: int(0, 3)}, () => {
    const a = int(-scale, scale), b = random() < .4 ? a : int(-scale, scale);
    return [Math.min(a, b), Math.max(a, b)];
  });
  return {addend, multA: [], multC: [], initial: []};
}

const counts = {value: 0, error: 0};
for (let trial = 0; trial < 20000; trial++) {
  const scale = scales[trial % scales.length], pool = int(1, 12);
  const groups = Array.from({length: int(0, 6)}, () =>
    Array.from({length: int(0, 5)}, () => ({index: int(0, pool - 1), atoms: atoms(scale)})));
  const act = Uint8Array.from({length: pool}, () => int(0, 2));
  counts[check(atoms(scale), groups, act, `trial ${trial}`)]++;
}
assert.ok(counts.value > 10000 && counts.error > 100, JSON.stringify(counts));

// Edge cases.
const A = (...addend) => ({addend, multA: [], multC: [], initial: []});
check(undefined, [], new Uint8Array(0), 'no groups');
check(A([5, 7]), [], new Uint8Array(0), 'static only');
check(A([5, 7]), [[]], new Uint8Array(0), 'empty group');
check(undefined, [[{index: 0, atoms: A([-3, 4])}]], Uint8Array.of(0), 'absent row');
check(undefined, [[{index: 0, atoms: A([-3, 4])}, {index: 1, atoms: A([2, 9])}]], Uint8Array.of(1, 1), 'optional rows');
check(undefined, [[{index: 0, atoms: A([2, 3])}, {index: 1, atoms: A([5, 9])}]], Uint8Array.of(1, 2), 'required row');
check(undefined, [[{index: 0, atoms: undefined}, {index: 1, atoms: A()}]], Uint8Array.of(2, 1), 'row without atoms');
assert.throws(() => integerAddendFold(integerAddendPlan(undefined,
  [[{index: 0, atoms: A([1, 1])}, {index: 1, atoms: A([2, 2])}]]), Uint8Array.of(2, 2)), /Inconsistent branch occupancy/);
assert.equal(check(undefined, [[{index: 0, atoms: A([1, 1])}, {index: 1, atoms: A([2, 2])}]], Uint8Array.of(2, 2), 'two required'), 'error');
// Shared activation: two rows of one group on the same required index.
check(undefined, [[{index: 0, atoms: A([1, 1])}, {index: 0, atoms: A([2, 2])}]], Uint8Array.of(2), 'shared required index');

// Magnitudes just below 2^52 stay on the fast path and still match.
const big = 2 ** 50 - 1; // total magnitude 4 * big + 1 = 2^52 - 3
const near = [[{index: 0, atoms: A([big, big], [-big, big - 1])}, {index: 1, atoms: A([-big, -1])}],
  [{index: 2, atoms: A([0, big])}]];
for (const act of [[1, 1, 1], [2, 0, 2], [0, 2, 1], [0, 0, 0]]) check(A([-1, 0]), near, Uint8Array.from(act), `near 2^52 ${act}`);
assert.ok(integerAddendPlan(undefined, [[{index: 0, atoms: A([2 ** 52 - 1, 0])}]]), 'magnitude 2^52 - 1 accepted');
// At or above 2^52 total magnitude, or any non-integer or multiplicative atom, falls back.
assert.equal(integerAddendPlan(undefined, [[{index: 0, atoms: A([2 ** 52, 0])}]]), null);
assert.equal(integerAddendPlan(A([1, 1]), [[{index: 0, atoms: A([2 ** 52 - 1, 0])}]]), null);
assert.equal(integerAddendPlan(undefined, [[{index: 0, atoms: A([0.5, 1])}]]), null);
assert.equal(integerAddendPlan(undefined, [[{index: 0, atoms: {addend: [], multA: [[1, 1]], multC: [], initial: []}}]]), null);
assert.equal(integerAddendPlan(undefined, [[{index: 0, atoms: {addend: [], multA: [], multC: [[2, 2]], initial: []}}]]), null);
assert.equal(integerAddendPlan({addend: [], multA: [], multC: [], initial: [7]}, []), null);
assert.equal(integerAddendPlan(undefined, [[{index: 0, atoms: A([2 ** 53, 2 ** 53])}]]), null);

console.log(`integer_addend_fold: ${counts.value} folds and ${counts.error} occupancy errors matched; edge cases passed`);
