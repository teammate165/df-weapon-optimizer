import assert from 'node:assert/strict';
import {answer, asked, findClash, probe, settled, shownBest, shownTop} from '../builder/reach.js';

assert.deepEqual([965.25, 61.599999999, 60].map(shownTop), [965.2, 61.6, 60]);
assert.equal(asked(61.6, 61.599999999), 61.599999999);
assert.equal(asked(50, 61.6), 50);
assert.equal(asked(50, undefined), 50);

const base = {weapon_id: 'x', mode: 'sol', budget: 5, fixed: [], stat_limits: {adsTime: 250}, weights: {}, all_round: true, quick_build: true, run_id: 'r'};
assert.deepEqual(probe(base, 'velocity', 'higher'), {weapon_id: 'x', mode: 'sol', budget: 5, fixed: [], stat_limits: {adsTime: 250},
  preset: 'custom', objective: [{stat: 'velocity', direction: 'higher'}], max_only: true, search_method: 'exact_ordinary_staged', time_limit_seconds: 10});
assert(base.all_round, 'the request itself is not changed');

const row = {status: 'best_found', certified: true, objective_values: [900]};
assert.deepEqual(answer({results: [row], solver: {infeasible: false}}), {value: 900, impossible: false, found: true});
assert.equal(answer({results: [{...row, certified: false, gap: 0.1}], solver: {infeasible: false}}).value, undefined);
// No build is better, though equal ones were still being sorted: a top all the same.
assert.equal(answer({results: [{...row, certified: false, gap: 0}], solver: {infeasible: false}}).value, 900);
assert.deepEqual([{gap: 0, incumbent: 5}, {gap: 0.1, incumbent: 5}, {gap: null, incumbent: undefined}].map(p => [settled(p), settled(p, true)]), [[true, true], [false, true], [false, false]]);
assert.deepEqual(answer({results: [{status: 'not_found'}], solver: {infeasible: true}}), {value: undefined, impossible: true, found: false});
assert.equal(answer({results: [{status: 'unresolved'}], solver: {infeasible: false}}).found, false);
// A best value that can be typed as shown: fine enough for small numbers, never past what is reachable.
assert.deepEqual([shownBest(892.74, true), shownBest(310.02, false), shownBest(1.9532, false), shownBest(0.14123, false), shownBest(9.9567, true)], [892.7, 310.1, 1.954, 0.1413, 9.956]);

// A clash of a, c and d; b and e have no part in it.
const clash = without => Promise.resolve(!['a', 'c', 'd'].some(key => without.has(key)));
assert.deepEqual(await findClash(['a', 'b', 'c', 'd', 'e'], clash), ['a', 'c', 'd']);
// Two separate clashes: one is named.
const two = without => Promise.resolve(!(without.has('a') || without.has('b')) || !(without.has('c') || without.has('d')));
assert.deepEqual(await findClash(['a', 'b', 'c', 'd'], two), ['c', 'd']);
// Nothing the player set is to blame.
assert.deepEqual(await findClash(['a', 'b'], async () => true), []);
// Ran out of time: nothing is named.
assert.equal(await findClash(['a', 'b'], async without => without.has('b') ? undefined : true), null);
console.log('PASS');
