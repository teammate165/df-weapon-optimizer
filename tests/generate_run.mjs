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
const result = await run.execute(mutable,context,{onSearch(){mutable.config.length=0;}});
assert.deepEqual(result.request.fixed.map(row=>row.slotPath),['2/6','2']);
assert.equal(result.request.config.length,1);
assert.equal(calls.length,1);
assert.equal(calls[0].signal,run.signal);
assert.deepEqual(calls[0].request.stat_limits,input.stat_limits);

const cancelled = createGenerateRun(async () => {
  cancelled.abort();
  return {results:[seed]};
});
await assert.rejects(cancelled.execute(input,context),{name:'AbortError'});

const invalid = createGenerateRun(() => assert.fail('Invalid requests must not reach the adapter'));
await assert.rejects(invalid.execute(input,{...context,costs:{}}),/locked and has no Detonation mod cost/);
await assert.rejects(invalid.execute(input,{...context,forbiddenParts:new Set(['part'])}),/both locked and excluded/);
console.log('Generate snapshot, validation and cancellation checks passed');
