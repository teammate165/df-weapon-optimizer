// DeltaForceAPI proxy for the Workshop: build-code decoding, Operations prices and their history (Garena).
// The API key never reaches the browser; the API also sends no CORS headers, so the page can't call it directly.
//
//   POST /build        {code}  -> {weaponBuildConfig}           (GetWeaponBuild)
//                      {config, region: 'garena' | 'global'} -> {sharingCode, weaponBuildConfig}: a new code for that server
//   GET  /prices.json          -> {updated_at, region, prices: {catalogId: average of the last hour's trades}}
//   GET  /status.json          -> the last price run: {finished_at, items, priced, failed: {catalogId: reason},
//                                 history: {date, ok, saved: last saved day, from, to, failed: count}}
//   GET  /history/<YYYY-MM-DD>.json -> that day's trades: {catalogId: [low, average, high, reference]}
//   scheduled                  -> asks a seventh of the prices every 2 minutes and publishes them every 15; between,
//                                 once a day, saves the price history of the days that ended since the last save, in small batches (free plan: 10 ms of CPU per run)
//
// Deploy: node cloudflare/deploy.mjs (bindings PRICES KV, ALLOWED_ORIGINS, MAP_URL, DF_API_KEY secret, BUILD_LIMIT
// rate limit, and the cron are all set there).
//
// Logs: one JSON line per event (Workers Logs, enabled by deploy.mjs; read with node cloudflare/logs.mjs). Build codes
// and client IPs stay out of them.

const API = 'https://api.deltaforceapi.com/deltaforceapi.gateway.ApiService/';
const BATCH = 12;  // History calls per run: 45 took 9 to 27 ms of the free plan's 10 ms of CPU (2026-12-29). Fewer calls mean more of its 1,000 KV writes a day.

const HEADERS = env => ({'Connect-Protocol-Version': '1', 'Deltaforceapi-Gateway-Key': env.DF_API_KEY,
  // The API's Cloudflare rules refuse non-browser User-Agents.
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'});

export async function callApi(env, method, body) {
  const response = await fetch(API + method, {
    method: 'POST',
    headers: {...HEADERS(env), 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reasons = (data.details ?? []).flatMap(d => d.debug?.fieldViolations ?? []).map(v => `${v.field}: ${v.description}`);
    throw Object.assign(Error([data.message || `DeltaForceAPI ${response.status}`, ...reasons].join('; ')), {status: response.status});
  }
  return data;
}

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).includes(origin);
  return allowed ? {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin'} : null;
}

const log = (event, fields) => console.log(JSON.stringify({event, ...fields}));
const json = (body, status, headers) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});

const REGIONS = {garena: 'REGION_GARENA', global: 'REGION_GLOBAL'};

/** A code belongs to one server, and its text does not say which: ask Garena, then Global. */
async function decode(env, sharingCode) {
  try {
    return await callApi(env, 'GetWeaponBuild', {sharingCode, region: REGIONS.garena});
  } catch (error) {
    if (error.status !== 400 && error.status !== 404) throw error;
    return callApi(env, 'GetWeaponBuild', {sharingCode, region: REGIONS.global});
  }
}

async function encode(env, {config, region}, headers) {
  if (!Object.hasOwn(REGIONS, region) || typeof config?.itemId !== 'string' || JSON.stringify(config).length > 20000) {
    log('build-refused', {status: 400, reason: 'malformed build'});
    return json({error: 'This build could not be read.'}, 400, headers);
  }
  try {
    const {sharingCode, weaponBuildConfig} = await callApi(env, 'GetWeaponBuild', {weaponBuildConfig: config, region: REGIONS[region]});
    return json({sharingCode, weaponBuildConfig}, 200, headers);
  } catch (error) {
    log('encode-failed', {status: 502, apiStatus: error.status ?? null, region, weapon: config.itemId, message: error.message});
    // 400 and 500 come back for the same build every time; 429 and gateway errors pass.
    return json({error: [400, 500].includes(error.status) ? 'DeltaForceAPI could not make a code for this build.' : 'The build service is unavailable; try again later.'}, 502, headers);
  }
}

export async function handleRequest(request, env) {
  const url = new URL(request.url), headers = cors(request, env);
  if (url.pathname === '/prices.json' && request.method === 'GET') {
    const prices = await env.PRICES.get('prices');
    // Readable by anyone (the data is public); CORS only for the site.
    return prices ? new Response(prices, {headers: {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', ...headers}})
      : json({error: 'No prices yet'}, 404, headers);
  }
  if (url.pathname === '/status.json' && request.method === 'GET') {
    const last = (await readGroups(env)).map(state => state?.last).filter(Boolean)
      .sort((a, b) => a.finished_at < b.finished_at ? 1 : -1)[0];
    return last ? json({...last, history: await env.PRICES.get('lastHistory', 'json')}, 200, {'Cache-Control': 'no-store', ...headers})
      : json({error: 'No finished run yet'}, 404, headers);
  }
  const day = url.pathname.match(/^\/history\/(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
  if (day && request.method === 'GET') {
    const packed = await env.PRICES.get(`history:${day}`, 'arrayBuffer');
    return packed ? new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip')),
      {headers: {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400', ...headers}})
      : json({error: 'No history for this day'}, 404, headers);
  }
  if (url.pathname !== '/build') return json({error: 'Not found'}, 404, headers);
  if (!headers) {
    log('build-refused', {status: 403, origin: request.headers.get('Origin')});
    return json({error: 'Origin not allowed'}, 403);
  }
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
  if (request.method !== 'POST') return json({error: 'POST only'}, 405, headers);
  if (env.BUILD_LIMIT) {
    const {success} = await env.BUILD_LIMIT.limit({key: request.headers.get('CF-Connecting-IP') || 'unknown'});
    if (!success) {
      log('build-refused', {status: 429});
      return json({error: 'Too many build codes; wait a minute and try again.'}, 429, headers);
    }
  }
  const body = await request.json().catch(() => null) ?? {}, {code} = body;
  if (body.config) return encode(env, body, headers);
  if (typeof code !== 'string' || !/^[A-Z0-9]{10,40}$/.test(code)) {
    log('build-refused', {status: 400, reason: 'malformed code'});
    return json({error: 'Paste the build code exactly as the game shows it.'}, 400, headers);
  }
  try {
    const {weaponBuildConfig} = await decode(env, code);
    return json({weaponBuildConfig}, 200, headers);
  } catch (error) {
    const status = error.status === 400 || error.status === 404 ? 400 : 502;
    log('build-failed', {status, apiStatus: error.status ?? null, message: error.message});
    return json({error: status === 400 ? 'The game did not recognise this build code.' : 'The build service is unavailable; try again later.'}, status, headers);
  }
}

// Rate-limited (429) items, and server or network errors the first time, go back in the queue, right after the ones that got an answer, and the round asks
// again a minute later, or after 2, 4, then 8 minutes while nothing gets through. Returns the [item, result] pairs answered.
function takeAnswers(run, batch, results) {
  const pairs = batch.map((item, i) => [item, results[i]]), again = run.again ??= {};
  const limited = pairs.filter(([[, id], r]) => {
    if (r.status === 'fulfilled') return false;
    const status = r.reason.status ?? 500;
    return status === 429 || (status >= 500 && !again[id] && (again[id] = true));
  });
  const answered = pairs.filter(p => !limited.includes(p));
  run.items.splice(run.cursor, batch.length, ...answered.map(p => p[0]), ...limited.map(p => p[0]));
  run.cursor += answered.length;
  run.strikes = !limited.length ? 0 : answered.length ? 1 : (run.strikes ?? 0) + 1;
  const minutes = limited.length ? Math.min(2 ** (run.strikes - 1), 8) : 0;
  run.retryAt = minutes ? Date.now() + minutes * 6e4 - 3e4 : 0;  // half a minute early, as cron times drift
  if (minutes) log('api-retry', {items: limited.length, wait_minutes: minutes});
  return answered;
}

/** The latest trade of each item, {itemId: price}: up to 100 items per call, all in the stream's first message. The API sends that at its
 *  next tick, the same for every stream: 3 to 18 s away (2027-01-01). A limit of 20 s lost 67 of a day's 719 rounds; waiting costs no CPU. */
export async function latestTrades(env, itemIds) {
  const body = new TextEncoder().encode(JSON.stringify({itemIds, region: 'REGION_GARENA'})), framed = new Uint8Array(5 + body.length);
  new DataView(framed.buffer).setUint32(1, body.length);  // Connect streams: a flag byte, the length, then the message.
  framed.set(body, 5);
  const response = await fetch(API + 'StreamItemAuctionPrices', {method: 'POST', body: framed, signal: AbortSignal.timeout(50000),
    headers: {...HEADERS(env), 'Content-Type': 'application/connect+json'}});
  if (!response.ok) throw Error(`API ${response.status}`);
  const found = {}, reader = response.body.getReader();
  let held = new Uint8Array(0);
  try {
    while (Object.keys(found).length < itemIds.length) {
      const {value, done} = await reader.read();
      if (done) break;
      const joined = new Uint8Array(held.length + value.length);
      joined.set(held);
      joined.set(value, held.length);
      held = joined;
      for (let size; held.length >= 5 && held.length >= 5 + (size = new DataView(held.buffer, held.byteOffset).getUint32(1)); held = held.subarray(5 + size)) {
        const message = JSON.parse(new TextDecoder().decode(held.subarray(5, 5 + size)));
        if (message.error) throw Error(message.error.message ?? message.error.code);
        for (const p of message.prices ?? []) if (p.price > 0) found[p.itemId] = p.price;
      }
    }
  } catch (error) {
    if (!Object.keys(found).length) throw error;  // An item nobody trades keeps the stream waiting until the time is up.
  } finally {
    await reader.cancel().catch(() => {});
  }
  return found;
}

// On the even minutes of each quarter hour one of GROUPS groups of items, in turn, so each item every 15 minutes. A price is the average of the item's last
// RECENT trades, so of the last hour: single trades jump by a third within seconds. Against the next hour's trades a 9-part build
// priced by the last hour is 2.3% off (median, all 642 items over 12 days), by the game's weekly reference price 7.5%; 5 samples
// are 0.3% off the past hour's average (median, 24 items over 7 hours, 2027-01-01). An item without an answer keeps its trades. The page
// tells visitors what a price is in `#price-note` (builder/index.html, builder/languages/).
// Seven groups of about 92 items need one call each (the one of 101 two), six needed two each.
// The free plan allows 10 ms of CPU a run and 1,000 KV writes a day. Asking half of the items took 10 to 17 ms: streams, KV state and
// averages each cost a share that grows with the items, so a run reads, asks and writes one small group ('group7:<n>', one
// write), and another run joins the groups' price texts into 'prices' without parsing a price: 672 + 96 writes a day.
// 'run' holds the day's item list, for the groups and the history.
const STREAM = 100, GROUPS = 7, CYCLE = 15, RECENT = 5, groupKey = n => `group${GROUPS}:${n}`;
const readGroups = env => Promise.all(Array.from({length: GROUPS}, (_, n) => env.PRICES.get(groupKey(n), 'json')));

/** The group's part of the published JSON: "id":price,... */
function priceText({items, recent}) {
  const parts = [];
  for (const [, id] of items) {
    const last = recent[id];
    if (last) parts.push(`"${id}":${Math.round(last.reduce((sum, x) => sum + x, 0) / last.length)}`);
  }
  return parts.join();
}

// Once a day per group, in place of a price round: the day's first run reads the map, and each group takes its items from it.
async function newDay(env, n, day, old) {
  let run = await env.PRICES.get('run', 'json');
  if (run?.day !== day) {
    const response = await fetch(env.MAP_URL);
    if (!response.ok) throw Error(`map ${response.status}`);
    run = {day, items: Object.entries((await response.json()).priced)};
    await env.PRICES.put('run', JSON.stringify(run));
  }
  if (!old) {  // The first round after an update: the trades are in the six groups of the Worker before 2027-01-02, which a rollback still reads.
    const six = await Promise.all([0, 1, 2, 3, 4, 5].map(k => env.PRICES.get(`group:${k}`, 'json')));
    old = {updated_at: six[n % 6]?.updated_at, last: six[n % 6]?.last, recent: Object.assign({}, ...six.map(g => g?.recent))};
  }
  const group = {...old, day, items: run.items.filter(([, id]) => id % GROUPS === n), recent: {}};
  for (const [, id] of group.items) if (old.recent[id]) group.recent[id] = old.recent[id];
  group.text = priceText(group);
  await env.PRICES.put(groupKey(n), JSON.stringify(group));
}

export async function refreshPrices(env) {
  const now = new Date(Date.now()).toISOString(), day = iso(Date.now()), n = Math.floor(Date.now() / 6e4) % CYCLE / 2;
  const group = await env.PRICES.get(groupKey(n), 'json');
  if (group?.day !== day) return newDay(env, n, day, group);
  const {items, recent} = group, parts = [];
  for (let i = 0; i < items.length; i += STREAM) parts.push(items.slice(i, i + STREAM).map(([apiId]) => apiId));
  const results = await Promise.allSettled(parts.map(ids => latestTrades(env, ids)));
  const trades = Object.assign({}, ...results.map(r => r.value));
  const errors = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
  const failed = {};
  for (const [apiId, id] of items) {
    if (trades[apiId]) recent[id] = [...recent[id] ?? [], trades[apiId]].slice(-RECENT);
    else failed[id] = errors[0] ?? 'no price';
  }
  const missed = Object.keys(failed).length;
  if (missed) log('prices-missed', {items: missed, errors});
  if (missed < items.length) [group.updated_at, group.text] = [now, priceText(group)];
  group.last = {finished_at: now, items: items.length, priced: items.length - missed, failed};
  await env.PRICES.put(groupKey(n), JSON.stringify(group));
}

/** Joins the groups' prices for /prices.json, once every group has its trades. */
export async function publishPrices(env) {
  const groups = await readGroups(env), updated_at = groups.map(g => g?.updated_at ?? '').sort().at(-1);
  if (!updated_at || !groups.every(Boolean)) return;
  await env.PRICES.put('prices', `{"updated_at":"${updated_at}","region":"garena","prices":{${groups.map(g => g.text).filter(Boolean).join()}}}`);
}

const DAY = 864e5, iso = time => new Date(time).toISOString().slice(0, 10);

async function finishHistory(env, run, ok) {
  const summary = {date: run.date, ok, saved: run.saved, from: run.from, to: run.to, items: run.items.length, failed: run.failed};
  await env.PRICES.put('lastHistory', JSON.stringify(summary));
  log(ok ? 'history-done' : 'history-failed', summary);
}

// The API keeps about 14 days, so every finished day is saved for a year, gzipped (about 10 KB) under 'history:<day>'.
// The API sends one item per call here, so in batches, with its own state so a failure never delays the prices. Once per
// day, up to 3 days at a time, which fills gaps after missed runs without a large run state.
export async function saveHistory(env) {
  const today = iso(Date.now());
  let run = await env.PRICES.get('historyRun', 'json');
  if (run?.date === today && run.done) return;
  if (run?.date !== today) {
    const from = Math.max(run?.saved ? Date.parse(run.saved) + DAY : 0, Date.parse(today) - 13 * DAY);
    const to = Math.min(Date.parse(today) - DAY, from + 2 * DAY);
    const items = (await env.PRICES.get('run', 'json'))?.items;
    if (!items) return;  // A new Worker: the first prices bring them.
    run = {date: today, saved: run?.saved, from: iso(from), to: iso(to), items, cursor: 0, failed: 0, days: {}, done: from > to};
  }
  if (Date.now() < (run.retryAt ?? 0)) return;
  if (run.cursor >= run.items.length && !run.done) {
    // One day per run: packing all of them at once came close to the free plan's CPU limit.
    const day = Object.keys(run.days)[0];
    await env.PRICES.put(`history:${day}`,
      await new Response(new Blob([JSON.stringify(run.days[day])]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
      {expiration: (Date.parse(day) + 366 * DAY) / 1000});  // KV deletes it a year after the day itself
    delete run.days[day];
    if (!Object.keys(run.days).length) {
      run.done = true;
      run.saved = run.to;
      await finishHistory(env, run, true);
    }
  } else if (!run.done) {
    const batch = run.items.slice(run.cursor, run.cursor + BATCH);
    // Ask for 4 days and keep the days needed: shorter windows come back in hourly or finer slices.
    const results = await Promise.allSettled(batch.map(([apiId]) => callApi(env, 'GetItemAuctionPriceSeries',
      {itemId: apiId, region: 'REGION_GARENA', startTime: `${iso(Date.parse(run.to) - 3 * DAY)}T00:00:00Z`, endTime: `${run.to}T23:59:59Z`})));
    for (const [[, id], r] of takeAnswers(run, batch, results)) {
      const prices = r.value?.prices ?? [];
      if (r.status === 'rejected' || new Set(prices.map(p => p.createdAt.slice(0, 10))).size < prices.length) { run.failed++; continue; }
      for (const p of prices) {
        const day = p.createdAt.slice(0, 10);
        if (day >= run.from && day <= run.to)
          (run.days[day] ??= {})[id] = [p.priceLow, p.priceAvg, p.priceHigh, p.priceReferenceAvg].map(v => Number.isFinite(v) ? Math.round(v) : null);
      }
    }
    // Too many failures: keep nothing and ask for the same days again tomorrow.
    if (run.cursor >= run.items.length && (run.failed > run.items.length / 10 || !Object.keys(run.days).length)) {
      run.done = true;
      run.days = {};
      await finishHistory(env, run, false);
    }
  }
  await env.PRICES.put('historyRun', JSON.stringify(run));
}

// Each quarter hour: a group of prices on minutes 0, 2, ... 12, all of them published on 14, and on the odd ones a batch of history if some is missing.
export async function scheduledRun(env) {
  const minute = Math.floor(Date.now() / 6e4) % CYCLE;
  await (minute % 2 ? saveHistory : minute / 2 < GROUPS ? refreshPrices : publishPrices)(env);
}

export default {
  fetch: handleRequest,
  scheduled: (event, env, ctx) => ctx.waitUntil(scheduledRun(env).catch(error => {
    log('scheduled-error', {message: error.message});
    throw error;
  })),
};
