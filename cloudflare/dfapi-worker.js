// DeltaForceAPI proxy for the Workshop: build-code decoding, twice-daily Operations prices and their history (Garena).
// The API key never reaches the browser; the API also sends no CORS headers, so the page can't call it directly.
//
//   POST /build        {code}  -> {weaponBuildConfig}           (GetWeaponBuild)
//   GET  /prices.json          -> {updated_at, region, prices: {catalogId: priceReference}}
//   GET  /status.json          -> the last finished price run: {date, finished_at, items, priced, failed: {catalogId: reason},
//                                 history: {date, ok, saved: last saved day, from, to, failed: count}}
//   GET  /history/<YYYY-MM-DD>.json -> that day's trades: {catalogId: [low, average, high, reference]}
//   scheduled                  -> refreshes prices in batches (free plan: 50 subrequests per run), then saves the
//                                 price history of the days that ended since the last save
//
// Deploy: node cloudflare/deploy.mjs (bindings PRICES KV, ALLOWED_ORIGINS, MAP_URL, DF_API_KEY secret, BUILD_LIMIT
// rate limit, and the cron are all set there).
//
// Logs: one JSON line per event (Workers Logs, enabled by deploy.mjs; read with node cloudflare/logs.mjs). Build codes
// and client IPs stay out of them.

const API = 'https://api.deltaforceapi.com/deltaforceapi.gateway.ApiService/';
const BATCH = 45;  // Under the free plan's 50 subrequests, leaving room for the map fetch.

export async function callApi(env, method, body) {
  const response = await fetch(API + method, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'Deltaforceapi-Gateway-Key': env.DF_API_KEY,
      // The API's Cloudflare rules refuse non-browser User-Agents.
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'},
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(data.message || `DeltaForceAPI ${response.status}`), {status: response.status});
  return data;
}

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).includes(origin);
  return allowed ? {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin'} : null;
}

const log = (event, fields) => console.log(JSON.stringify({event, ...fields}));
const json = (body, status, headers) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});

export async function handleRequest(request, env) {
  const url = new URL(request.url), headers = cors(request, env);
  if (url.pathname === '/prices.json' && request.method === 'GET') {
    const prices = await env.PRICES.get('prices');
    // Readable by anyone (the data is public); CORS only for the site.
    return prices ? new Response(prices, {headers: {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600', ...headers}})
      : json({error: 'No prices yet'}, 404, headers);
  }
  if (url.pathname === '/status.json' && request.method === 'GET') {
    const last = await env.PRICES.get('lastRun');
    return last ? json({...JSON.parse(last), history: await env.PRICES.get('lastHistory', 'json')}, 200, {'Cache-Control': 'no-store', ...headers})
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
  const {code} = await request.json().catch(() => ({}));
  if (typeof code !== 'string' || !/^[A-Z0-9]{10,40}$/.test(code)) {
    log('build-refused', {status: 400, reason: 'malformed code'});
    return json({error: 'Paste the build code exactly as the game shows it.'}, 400, headers);
  }
  try {
    const {weaponBuildConfig} = await callApi(env, 'GetWeaponBuild', {sharingCode: code});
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

// One batch per run, one round per scheduled hour: the run state (hour, item list, cursor, prices so far) lives in KV
// under 'run'; the finished table replaces 'prices' only when every item was tried, so the site never sees a half-refreshed table.
export async function refreshPrices(env) {
  const today = iso(Date.now()), hour = hourNow();
  let run = await env.PRICES.get('run', 'json');
  if (run?.hour === hour && run.done) return;
  if (run?.hour !== hour) {
    const response = await fetch(env.MAP_URL);
    if (!response.ok) throw Error(`map ${response.status}`);
    const map = await response.json();
    run = {hour, items: Object.entries(map.priced), cursor: 0, prices: {}, failed: {}};
    log('prices-start', {date: today, items: run.items.length});
  }
  if (Date.now() < (run.retryAt ?? 0)) return;
  run.failed ??= {};  // runs saved before failures were recorded
  const batch = run.items.slice(run.cursor, run.cursor + BATCH);
  const results = await Promise.allSettled(batch.map(([apiId]) =>
    callApi(env, 'GetItemAuctionPrice', {itemId: apiId, region: 'REGION_GARENA'})));
  const from = run.cursor, answered = takeAnswers(run, batch, results);
  for (const [[, id], r] of answered) {
    const price = r.status === 'fulfilled' ? r.value.price?.priceReference : undefined;
    if (Number.isFinite(price) && price > 0) run.prices[id] = price;
    else run.failed[id] = r.status === 'rejected' ? `API ${r.reason.status ?? r.reason.message}` : 'no price';
  }
  const failed = answered.map(([[, id]]) => id).filter(id => id in run.failed);
  log('prices-batch', {date: today, from, to: run.cursor, of: run.items.length, failed});
  run.done = run.cursor >= run.items.length;
  if (run.done) {
    const finished = new Date().toISOString();
    await env.PRICES.put('prices', JSON.stringify({updated_at: finished, region: 'garena', prices: run.prices}));
    const summary = {date: today, finished_at: finished, items: run.items.length, priced: Object.keys(run.prices).length, failed: run.failed};
    await env.PRICES.put('lastRun', JSON.stringify(summary));
    log('prices-done', {...summary, failed: Object.keys(run.failed).length});
  }
  await env.PRICES.put('run', JSON.stringify(run));
}

const DAY = 864e5, iso = time => new Date(time).toISOString().slice(0, 10), hourNow = () => new Date(Date.now()).toISOString().slice(0, 13);

async function finishHistory(env, run, ok) {
  const summary = {date: run.date, ok, saved: run.saved, from: run.from, to: run.to, items: run.items.length, failed: run.failed};
  await env.PRICES.put('lastHistory', JSON.stringify(summary));
  log(ok ? 'history-done' : 'history-failed', summary);
}

// The API keeps about 14 days, so every finished day is saved for a year, gzipped (about 10 KB) under 'history:<day>'.
// Same batching as the prices, with its own state so a failure here never delays them. Once per
// day, up to 3 days at a time, which fills gaps after missed runs without a large run state.
export async function saveHistory(env) {
  const today = iso(Date.now());
  let run = await env.PRICES.get('historyRun', 'json');
  if (run?.date === today && run.done) return;
  if (run?.date !== today) {
    const from = Math.max(run?.saved ? Date.parse(run.saved) + DAY : 0, Date.parse(today) - 13 * DAY);
    const to = Math.min(Date.parse(today) - DAY, from + 2 * DAY);
    const items = (await env.PRICES.get('run', 'json')).items;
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
    // Ask for 7 days and keep the days needed: shorter windows come back in hourly or 15-minute slices.
    const results = await Promise.allSettled(batch.map(([apiId]) => callApi(env, 'GetItemAuctionPriceSeries',
      {itemId: apiId, region: 'REGION_GARENA', startTime: `${iso(Date.parse(run.to) - 6 * DAY)}T00:00:00Z`, endTime: `${run.to}T23:59:59Z`})));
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

// One batch a minute: prices until they are done, then history.
export async function scheduledRun(env) {
  const run = await env.PRICES.get('run', 'json');
  await (run?.done && run.hour === hourNow() ? saveHistory : refreshPrices)(env);
}

export default {
  fetch: handleRequest,
  scheduled: (event, env, ctx) => ctx.waitUntil(scheduledRun(env).catch(error => {
    log('scheduled-error', {message: error.message});
    throw error;
  })),
};
