import assert from 'node:assert/strict';
import {attachmentBudget, budgetBar, budgetLevel, createGenerateRun, leastCost, prepareRequest} from '../builder/generate-run.mjs';

const input = {mode:'bd', config:[{slotPath:'2/6',itemId:'part'}], stat_limits:{adsTime:1}};
const context = {build:{mounted:[]}, locks:new Set(['2']), forbiddenParts:new Set(), costs:{part:0}, name:id=>id};
const seed = {status:'best_found', config:[], tunes:{}};

const calls = [];
const run = createGenerateRun(async (request,{signal}) => {
  calls.push({request,signal});
  return {results:[seed]};
});
const mutable = structuredClone(input);
const result = await run.execute(mutable,context,{onSearch(){mutable.config.length=0;}});
assert.deepEqual(result.request.fixed.map(row=>row.slotPath),['2/6','2']);
assert.equal(result.request.config.length,1);
assert.deepEqual(prepareRequest(input,context),result.request);
assert.equal(calls.length,1);
assert.equal(calls[0].signal,run.signal);
assert.deepEqual(calls[0].request.stat_limits,input.stat_limits);

const cancelled = createGenerateRun(async () => {
  cancelled.abort();
  return {results:[seed]};
});
await assert.rejects(cancelled.execute(input,context),{name:'AbortError'});

const invalid = createGenerateRun(() => assert.fail('Invalid requests must not reach the adapter'));
await assert.rejects(invalid.execute(input,{...context,costs:{}}),/kept but has no known price/);
await assert.rejects(invalid.execute(input,{...context,forbiddenParts:new Set(['part'])}),/both kept and excluded/);
// The fire-rate, magazine and laser rules skip locked parts; they still exclude the rest, and a hand-picked exclusion still conflicts.
const timing = await createGenerateRun(async () => ({results:[seed]}))
  .execute(input,{...context,forbiddenParts:new Set(['other']),switchedOffParts:['part','rate']});
assert.deepEqual(timing.request.forbidden_item_ids,['other','rate']);
await assert.rejects(invalid.execute(input,{...context,forbiddenParts:new Set(['part']),switchedOffParts:['part']}),/both kept and excluded/);
// The budget bar: its level, never wider than the bar.
assert.deepEqual([0, 80, 81, 100, 101].map(paid => budgetLevel(paid, 100)), ['free', 'free', 'near', 'near', 'over']);
assert.match(budgetBar(521336, 500000), /class="over".*--used:100%/);
// Operations: the budget includes the weapon.
assert.equal(attachmentBudget(500000, {name:'M4A1', price:129953}), 370047);
assert.equal(attachmentBudget(129953, {name:'M4A1', price:129953}), 0);
assert.throws(() => attachmentBudget(500000, {name:'AWM', price:838419}),
  {message:'The gun alone costs 838,419, which is over your budget of 500,000.'});
assert.throws(() => attachmentBudget(500000, {name:'AWM', price:null}),
  {message:"AWM has no Operations price, so a total budget can't be checked."});
// The least a search must spend (K437, Operations, live prices of 2026-12-29): one amount per part, nothing counted twice, never too high.
{
  const costs = {barrel: 204675, mag45: 172869, mag45b: 180000, sight: 16677, quiet: 18400, quiet2: 30000}, build = {mounted: [{slotPath: '3', itemId: 'stock', source: 'default'}]};
  const config = [{slotPath: '2', itemId: 'barrel'}, {slotPath: '11', itemId: 'sight'}, {slotPath: '5', itemId: 'mag45b'}, {slotPath: '2/1', itemId: 'quiet2'}];
  const sizes = ['mag45', 'mag45b'], quiet = ['quiet', 'quiet2'];
  const least = (locks, needs, forbidden = [], rows = config) => leastCost(rows, build, new Set(locks), {costs, needs, forbiddenParts: new Set(forbidden)});
  const free = config.filter(row => row.slotPath !== '2/1');
  assert.equal(233302 + least(['2', '11', '3'], [sizes, quiet], [], free), 645923);
  assert.equal(least(['2', '11'], [sizes, quiet]), 204675 + 30000 + 16677 + 172869, 'a kept suppressor on the barrel is the one counted');
  assert.equal(least(['5'], [sizes]), 180000, 'a kept magazine of that size is the one counted');
  assert.equal(least([], [quiet], ['quiet']), 30000);
  assert.equal(least([], [['quiet2', 'mag45'], quiet]), 30000, 'one part can meet both');
  assert.equal(least([], [['unpriced']]), 0);
  assert.equal(least([], []), 0);
}
console.log('Generate snapshot, validation and cancellation checks passed');
