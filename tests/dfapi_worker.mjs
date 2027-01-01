// cloudflare/dfapi-worker.js against a fake DeltaForceAPI and KV: price rounds and publishing, state from and for the older Worker, price history, origin check, code check.
import assert from 'node:assert/strict';
import * as worker from '../cloudflare/dfapi-worker.js';
import {summarize} from '../cloudflare/log_summary.mjs';

const {handleRequest, scheduledRun} = worker;
// Cloudflare takes only functions and handler objects as a Worker's exports; Node would take a plain number too.
for (const [name, value] of Object.entries(worker)) assert.equal(typeof value, name === 'default' ? 'object' : 'function', `export ${name}`);

{ // logs.mjs --summary: a refresh that lost its answers ends ok, and is counted all the same.
  const run = (minute, cpuTimeMs, outcome = 'ok') => ({$workers: {eventType: 'scheduled', event: {scheduledTime: minute * 60}, cpuTimeMs, outcome}});
  const note = source => ({source, $workers: {eventType: 'scheduled', event: {scheduledTime: 0}}});
  assert.deepEqual(summarize([run(0, 3), run(2, 12), run(14, 1), run(15, 5), run(1, 2, 'exceededCpu'), note({event: 'prices-missed', errors: ['timeout'], items: 90}),
    note({event: 'prices-missed', errors: [], items: 1}), note({event: 'history-done'}), {$workers: {eventType: 'fetch', cpuTimeMs: 50}}]), [
    'price refresh: 3 runs, CPU median 5 ms, maximum 12 ms, 1 at 10 ms or more, 0 not ok', 'publish: 1 runs, CPU median 1 ms, maximum 1 ms, 0 at 10 ms or more, 0 not ok',
    'history: 1 runs, CPU median 2 ms, maximum 2 ms, 0 at 10 ms or more, 1 not ok', 'refreshes that lost answers: 1 of 3; with single items unpriced: 1', 'other events: history-done 1']);
}

const store = new Map(), expires = new Map(), cat = i => String(13020000000 + i);  // cat(i) is in group i % 7
const items = Object.fromEntries(Array.from({length: 250}, (_, i) => [`api-${i}`, cat(i)]));
let calls = 0, writes = 0, trade = 1200, streamDown = false, seriesDown = false, allowed = Infinity, blip = null, now = Date.parse('2026-12-28T00:00:00Z');
Date.now = () => now;
const day = n => new Date(now + n * 864e5).toISOString().slice(0, 10);
globalThis.fetch = async (url, init) => {
  if (url === 'map') return Response.json({items: {...items, 'api-x': '99'}, priced: items});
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
  if (url.endsWith('GetWeaponBuild')) {
    if (!body.region) return Response.json({message: 'region: cannot be blank'}, {status: 400});
    if (body.weaponBuildConfig?.itemId === 'broken') return Response.json({message: 'internal server error'}, {status: 500});
    if (body.weaponBuildConfig) return Response.json({sharingCode: `code-${body.region}`, weaponBuildConfig: body.weaponBuildConfig, id: 'x'});
    if (body.sharingCode.startsWith('GLOBAL') && body.region !== 'REGION_GLOBAL') return Response.json({message: 'invalid argument'}, {status: 400});
    return Response.json({weaponBuildConfig: {itemId: body.sharingCode}});
  }
  if (url.endsWith('Series')) {
    if (body.itemId === blip) { blip = null; return Response.json({message: 'blip'}, {status: 502}); }
    if (seriesDown) return Response.json({message: 'down'}, {status: 503});
    const prices = [];  // the API keeps 14 days, today's unfinished day included
    const step = Date.parse(body.endTime) - Date.parse(body.startTime) < 3 * 864e5 ? 36e5 : 864e5;  // short windows are sliced by the hour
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
    put: async (k, v, options) => { writes++; store.set(k, v); if (options) expires.set(k, options.expiration); }}};

const table = () => JSON.parse(store.get('prices'));
const state = k => JSON.parse(store.get(k)), KV_DAY = 1000;
// The quarter hour from group 0 to publishing: the clock first moves on to the start of a round.
const cycle = async () => { while (now / 6e4 % 15) now += 6e4; for (let i = 0; i < 15; i++) { calls = 0; await scheduledRun(env); assert.ok(calls <= 12); now += 6e4; } };
// Left by the Worker of six groups: its trades, one of an item since taken off the map, and its published prices.
const map = Object.entries(items), recent = {...Object.fromEntries(map.map(([, id]) => [id, [1000, 1400]])), 77: [5]};
delete recent[cat(8)];
const six = [];
for (let n = 0; n < 6; n++) {
  const own = map.filter(([, id]) => id % 6 === n), at = `2026-12-27T23:5${n}:00.000Z`;
  six.push(JSON.stringify({day: day(0), items: own, recent: Object.fromEntries(Object.entries(recent).filter(([id]) => id % 6 === n)),
    updated_at: at, text: 'old', last: {finished_at: at, items: own.length, priced: own.length, failed: {}}}));
  store.set(`group:${n}`, six[n]);
}
store.set('run', JSON.stringify({day: day(0), items: map}));
store.set('prices', JSON.stringify({updated_at: 'old', region: 'garena', prices: {[cat(0)]: 1200}}));
store.set('historyRun', JSON.stringify({date: day(0), done: true}));  // No history in these rounds.
const status = async () => (await handleRequest(new Request('https://w/status.json'), env)).json();
await scheduledRun(env);  // One group only.
now += 84e4; await scheduledRun(env); now -= 84e4;
assert.equal(table().updated_at, 'old', 'nothing is published before every group has its trades');
assert.match((await status()).finished_at, /^2026-12-27T23:5/, 'and the older status stands');
store.delete('group7:0');
await cycle();
assert.equal(table().updated_at, '2026-12-27T23:55:00.000Z', 'the trades taken over keep their time');
assert.deepEqual([table().prices[cat(0)], table().prices[77], table().prices[cat(8)]], [1200, undefined, undefined], 'the older trades are kept, for the items on the map');
assert.equal(Object.keys(table().prices).length, 249, 'all of them, from whichever older group');
assert.deepEqual(six.map((_, n) => store.get(`group:${n}`)), six, 'and the older state stays as it was, for a rollback');
await cycle();
assert.equal(table().prices[cat(0)], 1200, 'averaged with the new one');
assert.equal(table().prices[cat(8)], 1200);
assert.equal(Object.keys(table().prices).length, 250, 'an item without an answer keeps its trades');
assert.ok(!(99 in table().prices), 'items left off map.priced are never fetched');
assert.deepEqual(Object.keys(table()), ['updated_at', 'region', 'prices']);
const group = i => state(`group7:${cat(i) % 7}`);
assert.deepEqual(group(7).last.failed, {[cat(7)]: 'no price'}, 'each group names its failed items and why');
assert.equal((await status()).finished_at, group(6).last.finished_at, 'the status is the last round: group 6');

const later = async price => { trade = price; await cycle(); return table().prices[cat(0)]; };
assert.equal(await later(2400), 1500, 'a price is the average of its trades');
for (let i = 0; i < 5; i++) await later(1800);
assert.equal(await later(3000), 2040, 'of the last five');
streamDown = true;
const {updated_at} = table();
assert.equal(await later(9000), 2040);
assert.equal(table().updated_at, updated_at, 'a round without any answer is not a newer price');
assert.equal(group(0).last.failed[cat(0)], 'API 503');
streamDown = false;
assert.equal(await later(3000), 2280, 'and loses no trades');

// A new day: every group reads its items again and keeps its trades; an item taken off the map loses its price.
now = Date.parse(day(1)); store.set('historyRun', JSON.stringify({date: day(0), done: true}));
delete items['api-3'];
await cycle();
assert.equal(table().prices[cat(0)], 2280);
assert.ok(!(cat(3) in table().prices));
assert.equal(state('run').day, day(0));
assert.equal(state('run').items.length, 249, 'the older Worker can go on from run');
items['api-3'] = cat(3);
writes = 0;
for (let i = 0; i < 96; i++) await cycle();
assert.ok(writes <= 0.9 * KV_DAY, `${writes} KV writes in a day of prices`);
trade = 1200; now = Date.parse('2026-12-28T00:00:00Z');
store.delete('historyRun'); store.delete('lastHistory');
for (const k of [...store.keys()]) if (k.startsWith('group')) store.delete(k);
store.set('run', JSON.stringify({day: day(0), items: map}));
await cycle(); store.delete('historyRun'); now = Date.parse('2026-12-28T00:00:00Z');

// History: the minutes between price rounds save days, never today's, and a bad night is asked again.
const night = async () => { const start = now; for (let i = 0; i < 300; i++) {
  now += 6e4;
  const days = saved().length;
  calls = 0; await scheduledRun(env);
  assert.ok(calls <= 12); assert.ok(saved().length <= days + 1, 'one day is packed per run, for the CPU limit');
} now = start; };
const saved = () => [...store.keys()].filter(k => k.startsWith('history:')).map(k => k.slice(8)).sort();
await night();
assert.deepEqual(saved(), [day(-13), day(-12), day(-11)], 'the first night saves the three oldest days');
assert.equal(expires.get(`history:${day(-13)}`), Date.parse(day(-13 + 366)) / 1000, 'a day is kept for a year');
assert.ok(!expires.has('prices') && !expires.has('historyRun'), 'and only history expires');
const old = await handleRequest(new Request(`https://w/history/${day(-13)}.json`), env);
assert.deepEqual((await old.json())[cat(0)], [1, 2, 3, 4]);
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
const minute = async limit => { do now += 6e4; while (now / 6e4 % 15 % 2 === 0); calls = 0; allowed = limit; await scheduledRun(env); return calls; };
assert.deepEqual([await minute(5), await minute(0), await minute(0), await minute(0), await minute(0), await minute(0)],
  [12, 12, 12, 0, 12, 0], 'waits 1, 2, then 4 minutes, with history every other minute');
assert.equal(JSON.parse(store.get('historyRun')).cursor, 5, 'the answered items are kept');
blip = 'api-60';
for (let i = 0; i < 20; i++) await minute(8);
assert.equal(blip, null);
for (let i = 0; i < 20; i++) await minute(8);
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
assert.equal((await post('GLOBAL407BHG7VECLTQNF')).status, 200, 'a code of the Global server is found too');
const create = body => handleRequest(new Request('https://w/build', {method: 'POST', headers: {Origin: 'https://site'}, body: JSON.stringify(body)}), env);
assert.deepEqual(await (await create({config: {itemId: 'gun'}, region: 'global'})).json(), {sharingCode: 'code-REGION_GLOBAL', weaponBuildConfig: {itemId: 'gun'}});
assert.equal((await create({config: {itemId: 'gun'}, region: 'cn'})).status, 400);
assert.equal((await create({config: {itemId: 'x'.repeat(20001)}, region: 'garena'})).status, 400);
assert.equal((await create({config: {itemId: 'broken'}, region: 'garena'})).status, 502);
const priced = await handleRequest(new Request('https://w/prices.json', {headers: {Origin: 'https://site'}}), env);
assert.equal(priced.headers.get('Access-Control-Allow-Origin'), 'https://site');
process.stdout.write('dfapi_worker: ok\n');
