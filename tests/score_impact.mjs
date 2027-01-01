// tools/score_impact.mjs: variant edits must match exactly once, and the comparison counts gains, losses and changed builds.
import assert from 'node:assert/strict';
import {applyEdit, compareRows, parseVariant} from '../tools/score_impact.mjs';

assert.deepEqual(parseVariant('39=a.mjs::x = 1::x = 2&&b.rs::y::z'), {name: '39', edits: [['a.mjs', 'x = 1', 'x = 2'], ['b.rs', 'y', 'z']]});
for (const bad of ['a.mjs::x::y', '39=a.mjs::x', '..=a::b::c', 'now=a::b::c']) assert.throws(() => parseVariant(bad), /Not a variant/);
assert.equal(applyEdit('k = 1;', ['f', '1', '$&2']), 'k = $&2;');
for (const text of ['k', '1 1']) assert.throws(() => applyEdit(text, ['f', '1', '2']), /not once/);

const row = (weapon, itemId, felt, adsTime, more = {}) => ({weapon, mode: 'bd', label: 'Max', preset: 'All-Round', fallback: false, felt, cost: 1,
  stats: {adsTime, horizontal: 1, vertical: 1, springKickVertical: 1}, config: [{slotPath: '2', itemId}], ...more});
const out = compareRows([row('A', '1', 30, 200), row('B', '1', 30, 200), row('C', '1', 30, 200)],
  [row('A', '2', 32, 100), row('B', '1', 30, 200), row('C', '1', 30, 200, {fallback: true}), row('D', '1', 30, 200)]);
assert.deepEqual([out.gained, out.lost, out.moved.map(({id}) => id)], [['bd Max D'], ['bd Max C'], ['bd Max A']]);
assert.deepEqual([out.groups[0].changed, out.groups[0].builds, out.groups[0].felt, out.groups[0].adsTime], [1, 2, 2, -50]);
console.log('PASS');
