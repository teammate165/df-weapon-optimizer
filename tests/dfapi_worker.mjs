// cloudflare/dfapi-worker.js against a fake DeltaForceAPI and KV: batched price refresh, origin check, code check.
import assert from 'node:assert/strict';
import {handleRequest, refreshPrices} from '../cloudflare/dfapi-worker.js';

const store = new Map();
const items = Object.fromEntries(Array.from({length: 100}, (_, i) => [`api-${i}`, `cat-${i}`]));
let calls = 0;
globalThis.fetch = async (url, init) => {
  if (url === 'map') return Response.json({items: {...items, 'api-x': 'cat-x'}, priced: items});
  calls++;
  const body = JSON.parse(init.body);
  if (url.endsWith('GetWeaponBuild')) return Response.json({weaponBuildConfig: {itemId: body.sharingCode}});
  if (body.itemId === 'api-7') return Response.json({message: 'not found'}, {status: 404});
  return Response.json({price: {priceReference: Number(body.itemId.slice(4)) + 1}});
};
const logs = [];
console.log = line => logs.push(JSON.parse(line));
const env = {DF_API_KEY: 'k', MAP_URL: 'map', ALLOWED_ORIGINS: 'https://site',
  PRICES: {get: async (k, type) => store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null,
    put: async (k, v) => store.set(k, v)}};

for (let run = 1; run <= 3; run++) {
  calls = 0;
  await refreshPrices(env);
  assert.ok(calls <= 45, 'one batch stays under the free plan subrequest limit');
  assert.equal(store.has('prices'), run === 3, 'prices publish only once every item was tried');
}
const {prices} = JSON.parse(store.get('prices'));
assert.equal(Object.keys(prices).length, 99, 'a failed item is left out, not zeroed');
assert.equal(prices['cat-0'], 1);
assert.ok(!('cat-x' in prices), 'items left off map.priced are never fetched');
const status = await handleRequest(new Request('https://w/status.json'), env);
assert.deepEqual((await status.json()).failed, {'cat-7': 'API 404'}, 'the run summary names each failed item and why');
assert.equal(logs.filter(l => l.event === 'prices-batch').length, 3);
assert.equal(logs.find(l => l.event === 'prices-done').priced, 99);
calls = 0;
await refreshPrices(env);
assert.equal(calls, 0, 'a finished day makes no more calls');

const post = (code, origin = 'https://site') => handleRequest(new Request('https://w/build', {method: 'POST',
  headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({code})}), env);
assert.equal((await post('6M6JFB407BHG7VECLTQNF')).status, 200);
assert.equal((await post('6M6JFB407BHG7VECLTQNF', 'https://evil')).status, 403);
assert.equal((await post('bad code!')).status, 400);
assert.ok(!JSON.stringify(logs).includes('6M6JFB407BHG7VECLTQNF'), 'build codes stay out of the logs');
assert.deepEqual(logs.filter(l => l.event === 'build-refused').map(l => l.status), [403, 400]);
const priced = await handleRequest(new Request('https://w/prices.json', {headers: {Origin: 'https://site'}}), env);
assert.equal(priced.headers.get('Access-Control-Allow-Origin'), 'https://site');
process.stdout.write('dfapi_worker: ok\n');
