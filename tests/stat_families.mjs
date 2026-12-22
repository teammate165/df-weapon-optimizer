// Stat families (builder/detailed-stats.mjs): the menus' groups, the direction a new Custom stat starts with,
// and the conflict rule. Run: node tests/stat_families.mjs
import assert from 'node:assert/strict';
import {customChoiceIds, detailedStats, familyConflict, familyDirection, statFamilies} from '../builder/detailed-stats.mjs';

// Every offered stat sits in exactly one menu group.
const listed = Object.values(statFamilies).flat();
assert.equal(new Set(listed).size, listed.length, 'a stat is in two families');
assert.deepEqual(customChoiceIds().filter(id => !listed.includes(id)), [], 'offered stats without a family');
assert.deepEqual(listed.filter(id => !detailedStats[id]), [], 'unknown stats in a family');

// With nothing to agree with, a stat starts in its better direction.
assert.equal(familyDirection([], 'adsTime'), 'lower');
assert.equal(familyDirection([], 'adsSpeed'), 'higher');
assert.equal(familyDirection([], 'control'), 'higher');
assert.equal(familyDirection([{stat: 'vertical', direction: 'higher'}], 'adsTime'), 'lower', 'other families do not matter');
// Otherwise it follows its family, main stat included, and never conflicts.
assert.equal(familyDirection([{stat: 'adsTime', direction: 'higher'}], 'adsSpeed'), 'lower');
assert.equal(familyDirection([{stat: 'adsTime', direction: 'higher'}], 'handling'), 'lower');
assert.equal(familyDirection([{stat: 'handling', direction: 'higher'}], 'adsTime'), 'lower');
for (const first of [...customChoiceIds(), 'control', 'handling', 'stability', 'accuracy']) for (const direction of ['lower', 'higher']) {
  for (const stat of customChoiceIds()) {
    const list = [{stat: first, direction}];
    assert.equal(familyConflict([...list, {stat, direction: familyDirection(list, stat)}]), null, `${first} ${direction}, then ${stat}`);
  }
}
// Stability points do not move hit gun sway, and Range has no family rule.
assert.equal(familyDirection([{stat: 'breath', direction: 'higher'}], 'hitGunSway'), 'lower');
assert.equal(familyConflict([{stat: 'breath', direction: 'higher'}, {stat: 'hitGunSway', direction: 'lower'}]), null);
assert.equal(familyConflict([{stat: 'velocity', direction: 'higher'}, {stat: 'adsSpread', direction: 'higher'}]), null);
assert.match(familyConflict([{stat: 'adsTime', direction: 'lower'}, {stat: 'adsSpeed', direction: 'lower'}]), /both are Handling stats/);
console.log('stat families: ok');
