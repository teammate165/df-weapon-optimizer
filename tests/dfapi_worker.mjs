// cloudflare/dfapi-worker.js against a fake DeltaForceAPI and KV: hourly price refresh, price history, origin check, code check.
import assert from 'node:assert/strict';
import {handleRequest, scheduledRun, refreshPrices} from '../cloudflare/dfapi-worker.js';

const store = new Map(), expires = new Map();
const items = Object.fromEntries(Array.from({length: 250}, (_, i) => [`api-${i}`, `cat-${i}`]));
let calls = 0, trade = 1200, streamDown = false, seriesDown = false, allowed = Infinity, blip = null, now = Date.parse('2026-12-28T00:00:00Z');
Date.now = () => now;
const day = n => new Date(now + n * 864e5).toISOString().slice(0, 10);
globalThis.fetch = async (url, init) => {
  if (url === 'map') return Response.json({items: {...items, 'api-x': 'cat-x'}, priced: items});
  calls++;
  if (url.endsWith('StreamItemAuctionPrices')) {
    if (streamDown) return Response.json({}, {status: 503});
    const {itemIds} = JSON.parse(new TextDecoder().decode(init.body.subarray(5)));
    const text = new TextEncoder().encode(JSON.stringify({prices: itemIds.filter(id => id !== 'api-7').map(itemId => ({itemId, price: trade}))}));
    const frame = new Uint8Array(5 + text.length);
    new DataView(frame.buffer).setUint32(1, text.length);
    frame.set(text, 5);
    // In two pieces, as the network may cut anywhere.
    return new Response(new ReadableStream({start(c) { c.enqueue(frame.slice(0, 3)); c.enqueue(frame.slice(3)); c.close(); }}));
  }
  const body = JSON.parse(init.body);
  if (allowed-- <= 0) return Response.json({message: 'slow down'}, {status: 429});
  if (url.endsWith('GetWeaponBuild')) return Response.json({weaponBuildConfig: {itemId: body.sharingCode}});
  if (url.endsWith('Series')) {
    if (body.itemId === blip) { blip = null; return Response.json({message: 'blip'}, {status: 502}); }
    if (seriesDown) return Response.json({message: 'down'}, {status: 503});
    const prices = [];  // the API keeps 14 days, today's unfinished day included
    const step = Date.parse(body.endTime) - Date.parse(body.startTime) < 6 * 864e5 ? 36e5 : 864e5;  // short windows are sliced by the hour
    for (let t = Math.max(Date.parse(body.startTime), Date.parse(day(-13))); t <= Date.parse(body.endTime); t += step)
      prices.push({createdAt: new Date(t).toISOString(), priceLow: 1, priceAvg: 2.4, priceHigh: 3, priceReferenceAvg: 4});
    return Response.json({prices});
  }
  throw Error(`unexpected call: ${url}`);
};
const logs = [];
console.log = line => logs.push(JSON.parse(line));
const env = {DF_API_KEY: 'k', MAP_URL: 'map', ALLOWED_ORIGINS: 'https://site',
  PRICES: {get: async (k, type) => store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null,
    put: async (k, v, options) => { store.set(k, v); if (options) expires.set(k, options.expiration); }}};

const table = () => JSON.parse(store.get('prices'));
store.set('run', JSON.stringify({hour: '2026-12-28T00', items: [], cursor: 0, prices: {}}));  // Left by the older Worker.
calls = 0;
await refreshPrices(env);
assert.equal(calls, 0, 'the first run of a day only reads the item list');
await refreshPrices(env);
assert.equal(calls, 2, '125 items, half of them, in calls of 100');
assert.equal(Object.keys(table().prices).length, 125);
now += 3e5;
await refreshPrices(env);
assert.equal(Object.keys(table().prices).length, 249, 'an item without a price is left out, not zeroed');
assert.ok(!('cat-x' in table().prices), 'items left off map.priced are never fetched');
const status = await (await handleRequest(new Request('https://w/status.json'), env)).json();
assert.deepEqual([status.priced, status.failed], [124, {'cat-7': 'no price'}], 'the status names each failed item and why');

const start = now - 3e5, later = async price => { now += 6e5; trade = price; await refreshPrices(env); return table().prices['cat-0']; };
now -= 3e5;  // The half with cat-0.
assert.equal(await later(2400), 1800, 'a price is the average of its trades');
for (let i = 0; i < 5; i++) await later(1800);
assert.equal(await later(3000), 2000, 'of the last six');
streamDown = true;
const {updated_at} = table();
assert.equal(await later(9000), 2000);
assert.equal(table().updated_at, updated_at, 'a round without any answer publishes nothing');
assert.equal(JSON.parse(store.get('run')).last.failed['cat-0'], 'API 503');
streamDown = false;
assert.equal(await later(3000), 2200, 'and loses no trades');
[now, trade] = [start, 1200];

// History: the minutes between price rounds save days, never today's, and a bad night is asked again.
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
assert.deepEqual([(await history()).ok, (await history()).saved, (await history()).failed], [false, day(-12), 250], 'and /status.json says so');
seriesDown = false;
for (let i = 0; i < 9; i++) { now += 864e5; await night(); }
assert.deepEqual([(await history()).ok, (await history()).saved], [true, day(-1)]);
assert.equal(saved().at(-1), day(-1), 'later nights catch up to yesterday');
assert.equal(new Set(saved()).size, (Date.parse(saved().at(-1)) - Date.parse(saved()[0])) / 864e5 + 1, 'with no day missing');
now += 6e4; calls = 0;
await scheduledRun(env);
assert.equal(calls, 0, 'a finished night makes no more calls');
now -= 6e4;
// Rate limited: the items are asked again after a growing wait, and none is lost or counted as failed.
now += 864e5;
const minute = async limit => { do now += 6e4; while (new Date(now).getUTCMinutes() % 5 === 0); calls = 0; allowed = limit; await scheduledRun(env); return calls; };
assert.deepEqual([await minute(20), await minute(0), await minute(0), await minute(0), await minute(0), await minute(0)],
  [45, 45, 0, 45, 0, 0], 'waits 1, 2, then 4 minutes');
assert.equal(JSON.parse(store.get('historyRun')).cursor, 20, 'the answered items are kept');
blip = 'api-60';
for (let i = 0; i < 12; i++) await minute(30);
assert.equal(blip, null);
for (let i = 0; i < 12; i++) await minute(30);
assert.ok(JSON.parse(store.get('historyRun')).done);
allowed = Infinity;
assert.equal(saved().at(-1), day(-1), 'history gets through the limit too');
const last = await handleRequest(new Request(`https://w/history/${day(-1)}.json`), env);
assert.equal(Object.keys(await last.json()).length, 250, 'with every item');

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
