import assert from 'node:assert/strict';
import {createGenerateRun} from '../builder/generate-run.mjs';

const input = {mode:'bd', config:[{slotPath:'2/6',itemId:'part'}], stat_limits:{adsTime:1}};
const context = {build:{mounted:[]}, locks:new Set(['2']), forbiddenParts:new Set(), costs:{part:0}, name:id=>id};
const seed = {status:'best_found', config:[], tunes:{}};

const calls = [];
const run = createGenerateRun(async (request,{signal}) => {
  calls.push({request,signal});
  return {results:[seed]};
});
const mutable = structuredClone(input);
const result = await run.execute(mutable,context,{onCheck(){mutable.config.length=0;}});
assert.deepEqual(result.request.fixed.map(row=>row.slotPath),['2/6','2']);
assert.equal(result.request.config.length,1);
assert.deepEqual(result.request.feasibility_seed,{config:[],tunes:{}});
assert.equal(calls[0].request.time_limit_seconds,3);
assert.equal(calls[0].signal,calls[1].signal);

let searches = 0;
const missed = createGenerateRun(async () => ({results:++searches===1?[]:[seed]}));
assert.equal((await missed.execute(input,context)).request.feasibility_seed,undefined);
assert.equal(searches,2);

for (const stage of [1,2]) {
  let count=0;
  const cancelled = createGenerateRun(async () => {
    if (++count===stage) cancelled.abort();
    return {results:[seed]};
  });
  await assert.rejects(cancelled.execute(input,context),{name:'AbortError'});
  assert.equal(count,stage);
}

const invalid = createGenerateRun(() => assert.fail('Invalid requests must not reach the adapter'));
await assert.rejects(invalid.execute(input,{...context,costs:{}}),/locked and has no Detonation mod cost/);
await assert.rejects(invalid.execute(input,{...context,forbiddenParts:new Set(['part'])}),/both locked and excluded/);
console.log('Generate snapshot, preflight, seed and cancellation checks passed');
