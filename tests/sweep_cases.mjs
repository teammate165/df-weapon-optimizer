// tools/sweep_cases.mjs: the sweep list builds in every mode, bans or locks each fire-rate part, and fits its budget.
//
//   node tests/sweep_cases.mjs <export>/data
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {SHARED_SUPPRESSORS, fireTimingParts} from '../tools/timed_recoil.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const {weapons, prices, shop} = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
const run = spawnSync(process.execPath, ['tools/sweep_cases.mjs', '--data', data, '--modes', 'bd,sol,mp'], {encoding: 'utf8', maxBuffer: 1 << 28});
assert.equal(run.status, 0, run.stderr);
const cases = JSON.parse(run.stdout);
assert.equal(new Set(cases.map(row => row.case + row.mode)).size, cases.length, 'duplicate cases');
const packs = new Map(weapons.map(({id}) => [id, JSON.parse(readFileSync(join(data, 'weapons', `${id}.json`), 'utf8'))]));
for (const mode of ['bd', 'sol', 'mp']) {
  const rows = cases.filter(row => row.mode === mode);
  assert.deepEqual(rows.filter(row => row.case === row.id).map(row => row.id).sort(), weapons.map(({id}) => id).sort(), `${mode}: one stock entry per weapon`);
  assert(rows.some(row => row.request.fixed.length), `${mode}: entries with parts`);
  for (const {id, weapon, request: {fixed, budget, forbidden_item_ids}} of rows) {
    const locked = fixed.map(row => row.itemId), listed = new Set([...locked, ...forbidden_item_ids]);
    assert(!locked.some(item => SHARED_SUPPRESSORS.includes(item) || forbidden_item_ids.includes(item)), `${weapon}: locked part is banned`);
    for (const item of fireTimingParts(packs.get(id), mode)) assert(item === id || listed.has(item), `${weapon} ${mode}: ${item} is free`);
    if (mode === 'mp') assert.equal(budget, undefined);
    else {
      const costs = mode === 'bd' ? shop.partCosts : prices;
      assert(locked.reduce((sum, item) => sum + costs[item], 0) <= budget, `${weapon} ${mode}: locked parts over budget`);
    }
  }
}
console.log('sweep_cases: ok');
