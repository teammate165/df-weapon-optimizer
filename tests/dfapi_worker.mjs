// cloudflare/dfapi-worker.js against a fake DeltaForceAPI and KV: batched price refresh, price history, origin check, code check.
import assert from 'node:assert/strict';
import {handleRequest, scheduledRun, refreshPrices} from '../cloudflare/dfapi-worker.js';

const store = new Map(), expires = new Map();
const items = Object.fromEntries(Array.from({length: 100}, (_, i) => [`api-${i}`, `cat-${i}`]));
let calls = 0, seriesDown = false, allowed = Infinity, blip = null, now = Date.parse('2026-12-28T00:00:00Z');
Date.now = () => now;
const day = n => new Date(now + n * 864e5).toISOString().slice(0, 10);
globalThis.fetch = async (url, init) => {
  if (url === 'map') return Response.json({items: {...items, 'api-x': 'cat-x'}, priced: items});
  calls++;
  const body = JSON.parse(init.body);
  if (allowed-- <= 0) return Response.json({message: 'slow down'}, {status: 429});
  if (url.endsWith('GetWeaponBuild')) return Response.json({weaponBuildConfig: {itemId: body.sharingCode}});
  if (url.endsWith('Series')) {
    if (seriesDown) return Response.json({message: 'down'}, {status: 503});
    const prices = [];  // the API keeps 14 days, today's unfinished day included
    const step = Date.parse(body.endTime) - Date.parse(body.startTime) < 6 * 864e5 ? 36e5 : 864e5;  // short windows are sliced by the hour
    for (let t = Math.max(Date.parse(body.startTime), Date.parse(day(-13))); t <= Date.parse(body.endTime); t += step)
      prices.push({createdAt: new Date(t).toISOString(), priceLow: 1, priceAvg: 2.4, priceHigh: 3, priceReferenceAvg: 4});
    return Response.json({prices});
  }
  if (body.itemId === blip) { blip = null; return Response.json({message: 'blip'}, {status: 502}); }
  if (body.itemId === 'api-7') return Response.json({message: 'not found'}, {status: 404});
  return Response.json({price: {priceReference: Number(body.itemId.slice(4)) + 1}});
};
const logs = [];
console.log = line => logs.push(JSON.parse(line));
const env = {DF_API_KEY: 'k', MAP_URL: 'map', ALLOWED_ORIGINS: 'https://site',
  PRICES: {get: async (k, type) => store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null,
    put: async (k, v, options) => { store.set(k, v); if (options) expires.set(k, options.expiration); }}};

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
assert.equal(calls, 0, 'a finished round makes no more calls');

// History: the minute after the prices finish starts saving days, never today's, and a bad night is asked again.
const night = async () => { const start = now; for (let i = 0; i < 40; i++) {
  now += 6e4;
  const days = saved().length;
  calls = 0; await scheduledRun(env);
  assert.ok(calls <= 45); assert.ok(saved().length <= days + 1, 'one day is packed per run, for the CPU limit');
} now = start; };
const saved = () => [...store.keys()].filter(k => k.startsWith('history:')).map(k => k.slice(8)).sort();
await night();
assert.deepEqual(saved(), [day(-13), day(-12), day(-11)], 'the first night saves the three oldest days');
assert.equal(expires.get(`history:${day(-13)}`), Date.parse(day(-13 + 366)) / 1000, 'a day is kept for a year');
assert.ok(!expires.has('prices') && !expires.has('historyRun'), 'and only history expires');
const old = await handleRequest(new Request(`https://w/history/${day(-13)}.json`), env);
assert.deepEqual((await old.json())['cat-0'], [1, 2, 3, 4]);
assert.equal((await handleRequest(new Request(`https://w/history/${day(0)}.json`), env)).status, 404);
now += 864e5; seriesDown = true;
await night();
assert.equal(saved().length, 3, 'a night of failures saves nothing');
const history = async () => (await (await handleRequest(new Request('https://w/status.json'), env)).json()).history;
assert.deepEqual([(await history()).ok, (await history()).saved, (await history()).failed], [false, day(-12), 100], 'and /status.json says so');
assert.equal(JSON.parse(store.get('prices')).prices['cat-0'], 1, 'and leaves the prices alone');
seriesDown = false;
for (let i = 0; i < 9; i++) { now += 864e5; await night(); }
assert.deepEqual([(await history()).ok, (await history()).saved], [true, day(-1)]);
assert.equal(saved().at(-1), day(-1), 'later nights catch up to yesterday');
assert.equal(new Set(saved()).size, (Date.parse(saved().at(-1)) - Date.parse(saved()[0])) / 864e5 + 1, 'with no day missing');
calls = 0;
await scheduledRun(env);
assert.equal(calls, 0, 'a finished night makes no more calls');
const before = JSON.parse(store.get('prices')).updated_at, days = saved().length;
now += 12 * 36e5;
await night();
assert.ok(JSON.parse(store.get('prices')).updated_at >= before && JSON.parse(store.get('run')).hour.endsWith('T12'), 'the evening round prices everything again');
assert.equal(saved().length, days, 'and leaves the unfinished day out of the history');

// Rate limited: the items are asked again after a growing wait, and none is lost or counted as failed.
now += 12 * 36e5;
const minute = async limit => { now += 6e4; calls = 0; allowed = limit; await scheduledRun(env); return calls; };
assert.deepEqual([await minute(20), await minute(0), await minute(0), await minute(0), await minute(0), await minute(0)],
  [45, 45, 0, 45, 0, 0], 'waits 1, 2, then 4 minutes');
assert.equal(JSON.parse(store.get('run')).cursor, 20, 'the answered items are kept');
blip = 'api-60';
for (let i = 0; i < 12; i++) await minute(30);
assert.equal(blip, null);
assert.ok(JSON.parse(store.get('run')).done);
assert.equal(Object.keys(JSON.parse(store.get('prices')).prices).length, 99, 'every item still gets its price');
assert.deepEqual(Object.keys(JSON.parse(store.get('lastRun')).failed), ['cat-7']);
for (let i = 0; i < 25; i++) await minute(30);
allowed = Infinity;
assert.equal(saved().at(-1), day(-1), 'history gets through the limit too');
const last = await handleRequest(new Request(`https://w/history/${day(-1)}.json`), env);
assert.equal(Object.keys(await last.json()).length, 100, 'with every item');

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
