import assert from 'node:assert/strict';
import {createFiniteKickMinimum, finiteProductValues, foldedAddGroups, foldedProductGroups, nativeCurveRange,
  fixedKickFactors} from '../tools/branch_native_ranges.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';

const point = x => [x, x];
function* permutations(items) {
  if (!items.length) { yield []; return; }
  for (let i = 0; i < items.length; i++) {
    for (const rest of permutations(items.filter((_, j) => i !== j))) yield [items[i], ...rest];
  }
}
function* selections(groups) {
  if (!groups.length) { yield []; return; }
  for (const first of groups[0]) for (const rest of selections(groups.slice(1))) yield [...first, ...rest];
}
let folds = 0;
for (const [bound, combine, initial, examples] of [
  [foldedAddGroups, (a, b) => a + b, 0, [
    [[[2 ** 53, 1], [-(2 ** 52)]], [[-(2 ** 53)], [0]], [[.1, .2], []]],
    [[[0.1, 0.2]], [[-0.3]], [[2 ** -900], []]],
    [[[30, 17], [-12]], [[16], []], [[-3, 12]]],
  ]],
  [foldedProductGroups, (a, b) => a * b, 1, [
    [[[1.0000000000000002, 0.997], [-1.1]], [[.625], [1.2]], [[-.9, 1.03], []]],
    [[[2 ** -100, 2 ** 100]], [[1.1], [-.5]], [[.99], []]],
  ]],
]) {
  for (const groups of examples) {
    const [lo, hi] = bound(groups.map(group => group.map(atoms => atoms.map(point))));
    for (const values of selections(groups)) for (const order of permutations(values)) {
      const actual = order.reduce(combine, initial);
      assert(lo <= actual && actual <= hi);
      folds++;
    }
  }
}
assert.throws(() => foldedProductGroups([[[[-1, 1]]]]));
assert.throws(() => foldedProductGroups([[[point(Number.MIN_VALUE)]]]));
assert.deepEqual(foldedAddGroups([[[point(10)], [point(20)]], [[point(-7)]]]), [3, 13]);
assert.deepEqual(foldedAddGroups([
  [[point(.1), point(-0)], [point(.1)]], [[point(.2)]],
]), point(.1 + .2));
assert.deepEqual(foldedAddGroups([
  [[point(.1), point(.2)], [point(.2), point(.1)]], [[point(0)], []],
]), point(.1 + .2));
assert.deepEqual(foldedProductGroups([
  [[point(.9), point(1)], [point(.9)]], [[point(1.01)]],
]), point(.9 * 1.01));
assert.deepEqual(foldedProductGroups([
  [[point(-2)], [point(3)]], [[point(-4)], []],
]), [-12, 8]);

const factor = value => ({initial: [], addend: [], multA: [], multC: [point(value)]});
assert.deepEqual(fixedKickFactors(new Map([
  ['GGunkickRandom', factor(.76)], ['GGunkickSpring', factor(.76)],
])), [.76]);
const asymmetric = fixedKickFactors(new Map([
  ['GGunkickRandom', factor(.92)], ['GGunkickSpring', factor(.88)],
]));
assert.deepEqual(asymmetric, [[.92, .88]]);
assert.deepEqual(fixedKickFactors(new Map([['GGunkickSpring', factor(.88)]])), [[1, .88]]);
assert.equal(fixedKickFactors(new Map([['GGunkickRandom', {...factor(.92), multC: [[.9, .92]]}]])), null);
const exactKickFloor = createFiniteKickMinimum(Math.hypot, 1.1, .8);
const factors = [.76, 1.04, .68, .88];
const tables = [{id: 0, values: [-.04, 0, .03]}, {id: 1, values: [-.03, .01]}];
const scales = [.81, 1.02, .91];
let expectedKick = Infinity;
for (const order of permutations(factors)) {
  for (const scale of scales) for (const left of tables[0].values) for (const right of tables[1].values) {
    const product = order.reduce((a, b) => a * b, 1) * scale;
    expectedKick = Math.min(expectedKick,
      Math.hypot((1.1 * (1 + (left + right))) * product, (.8 * (1 + (left + right))) * product));
  }
}
assert.equal(exactKickFloor(factors, tables, scales), expectedKick);
assert.equal(exactKickFloor([...factors].reverse(), [...tables].reverse(), scales), expectedKick);
let expectedAsymmetricKick = Infinity;
for (const random of permutations([...factors, .92])) {
  for (const spring of permutations([...factors, .88])) {
    const randomProduct = random.reduce((a, b) => a * b, 1);
    const springProduct = spring.reduce((a, b) => a * b, 1);
    for (const scale of scales) for (const left of tables[0].values) for (const right of tables[1].values) {
      const multA = 1 + (left + right);
      expectedAsymmetricKick = Math.min(expectedAsymmetricKick,
        Math.hypot((1.1 * multA) * (randomProduct * scale), (.8 * multA) * (springProduct * scale)));
    }
  }
}
assert.equal(exactKickFloor([...factors, ...asymmetric], tables, scales), expectedAsymmetricKick);
assert.equal(exactKickFloor([...asymmetric, ...factors].reverse(), [...tables].reverse(), scales),
  expectedAsymmetricKick);
assert.equal(exactKickFloor(factors, tables, scales), expectedKick);
const threeTables = [...tables, {id: 2, values: [-.6, -.025, .15]}];
let threeWriterMinimum = Infinity;
for (const order of permutations(factors)) {
  for (const scale of scales) {
    const product = order.reduce((a, b) => a * b, 1) * scale;
    for (const left of threeTables[0].values) for (const middle of threeTables[1].values) {
      for (const right of threeTables[2].values) for (const addends of permutations([left, middle, right])) {
        const multA = 1 + addends.reduce((a, b) => a + b, 0);
        threeWriterMinimum = Math.min(threeWriterMinimum,
          Math.hypot((1.1 * multA) * product, (.8 * multA) * product));
      }
    }
  }
}
assert.equal(exactKickFloor(factors, threeTables, scales), threeWriterMinimum);
assert.equal(exactKickFloor(factors, [...threeTables].reverse(), scales), threeWriterMinimum);
assert.equal(exactKickFloor(factors, [...threeTables, tables[0]], scales), null);

// Fixed-factor product sets (pruning_proofs.md#fixed-factor-product-sets): exactly the native
// left folds from 1 over every alternative choice and every order, e.g. a riser's 1.04 camera
// factor with an optional second riser in its top socket.
let productSets = 0;
for (const groups of [
  [[[.76, .88, 1.04, .68]], [[1.04], []], [[.9], [1.1, .95]]],
  [[[.6384]], [[1.04]], [[1.04], [], [1]]],
  [[[1.0000000000000002, .997, .3333333333333333]], [[3.0000000000000004], [.1]], [[1.04, 1.04, .88]]],
  [[[]], [[], []]],
]) {
  const expected = new Set();
  for (const values of selections(groups)) for (const order of permutations(values)) expected.add(order.reduce((a, b) => a * b, 1));
  const values = finiteProductValues(groups.map(group => group.map(atoms => atoms.map(point))));
  assert.deepEqual(values, [...expected].sort((a, b) => a - b));
  const [lo, hi] = foldedProductGroups(groups.map(group => group.map(atoms => atoms.map(point))));
  assert(values.every(value => lo <= value && value <= hi));
  productSets++;
}
for (let trial = 0; trial < 500; trial++) {
  const factors = Array.from({length: 1 + trial % 7}, (_, i) => [.76, .88, 1.04, .68, 1.0000001, .9][(trial * 7 + i * 3) % 6] *
    (1 + ((trial * 31 + i * 17) % 13) / 97));
  const expected = new Set([...permutations(factors)].map(order => order.reduce((a, b) => a * b, 1)));
  assert.deepEqual(finiteProductValues([[factors.map(point)]]), [...expected].sort((a, b) => a - b));
  productSets++;
}
assert.equal(finiteProductValues([[[[.9, .92]]]]), null, 'a tune range is not a fixed factor');
assert.equal(finiteProductValues([[[point(-1.04)]]]), null);
assert.equal(finiteProductValues([[Array(11).fill(point(1.04))]]), null, 'over the factor cap');
// Seven fixed kick factors (two risers with an optic stack) stay within the kick enumeration.
const sevenFactors = [.76, .88, 1.04, .68, .76, .88, 1.04];
let sevenMinimum = Infinity;
for (const order of permutations(sevenFactors)) for (const scale of scales) for (const left of tables[0].values) {
  for (const right of tables[1].values) {
    const product = order.reduce((a, b) => a * b, 1) * scale;
    sevenMinimum = Math.min(sevenMinimum, Math.hypot((1.1 * (1 + (left + right))) * product, (.8 * (1 + (left + right))) * product));
  }
}
assert.equal(exactKickFloor(sevenFactors, tables, scales), sevenMinimum);

const profiles = [
  {points: [
    {inputValue: -2, outputValue: -.5, leaveTangent: 9, interpolationMode: 'RCIM_Cubic'},
    {inputValue: 0, outputValue: 1, arriveTangent: -1, interpolationMode: 'RCIM_Linear'},
    {inputValue: 4, outputValue: -2, arriveTangent: 1},
  ]},
  {points: [
    {inputValue: -3, outputValue: 2, leaveTangent: -.01, interpolationMode: 'RCIM_Cubic'},
    {inputValue: 5, outputValue: .25, arriveTangent: -3},
  ]},
];
let curvesChecked = 0;
for (const curve of profiles) for (let lo = -4; lo <= 5; lo++) for (let hi = lo; hi <= 6; hi++) {
  const [lower, upper] = nativeCurveRange(curve, [lo, hi], curves.r);
  if (lo === hi) assert.deepEqual([lower, upper], point(curves.r(curve, lo)));
  for (let step = 0; step <= 100; step++) {
    const value = curves.r(curve, lo + (hi - lo) * step / 100);
    assert(lower <= value && value <= upper);
    curvesChecked++;
  }
}
console.log(folds + ' native fold orders, ' + productSets + ' exact product sets and ' + curvesChecked + ' native curve values enclosed.');
