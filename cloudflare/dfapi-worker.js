// DeltaForceAPI proxy for the Workshop: build-code decoding and daily Operations prices (Garena).
// The API key never reaches the browser; the API also sends no CORS headers, so the page can't call it directly.
//
//   POST /build        {code}  -> {weaponBuildConfig}           (GetWeaponBuild)
//   GET  /prices.json          -> {updated_at, region, prices: {catalogId: priceReference}}
//   GET  /status.json          -> the last finished price run: {date, finished_at, items, priced, failed: {catalogId: reason}}
//   scheduled                  -> refreshes prices in batches (free plan: 50 subrequests per run)
//
// Deploy: node cloudflare/deploy.mjs (bindings PRICES KV, ALLOWED_ORIGINS, MAP_URL, DF_API_KEY secret, BUILD_LIMIT
// rate limit, and the nightly cron are all set there).
//
// Logs: one JSON line per event (Workers Logs, enabled by deploy.mjs; read with node cloudflare/logs.mjs). Build codes
// and client IPs stay out of them.

const API = 'https://api.deltaforceapi.com/deltaforceapi.gateway.ApiService/';
const BATCH = 45;  // Under the free plan's 50 subrequests, leaving room for the map fetch.

async function callApi(env, method, body) {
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
    return last ? new Response(last, {headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers}})
      : json({error: 'No finished run yet'}, 404, headers);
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

// One batch per run: the run state (date, item list, cursor, prices so far) lives in KV under 'run'; the finished
// table replaces 'prices' only when every item was tried, so the site never sees a half-refreshed day.
export async function refreshPrices(env) {
  const today = new Date().toISOString().slice(0, 10);
  let run = await env.PRICES.get('run', 'json');
  if (run?.date === today && run.done) return;
  if (run?.date !== today) {
    const response = await fetch(env.MAP_URL);
    if (!response.ok) throw Error(`map ${response.status}`);
    const map = await response.json();
    run = {date: today, items: Object.entries(map.priced), cursor: 0, prices: {}, failed: {}};
    log('prices-start', {date: today, items: run.items.length});
  }
  run.failed ??= {};  // runs saved before failures were recorded
  const batch = run.items.slice(run.cursor, run.cursor + BATCH);
  const results = await Promise.allSettled(batch.map(([apiId]) =>
    callApi(env, 'GetItemAuctionPrice', {itemId: apiId, region: 'REGION_GARENA'})));
  results.forEach((r, i) => {
    const price = r.status === 'fulfilled' ? r.value.price?.priceReference : undefined;
    if (Number.isFinite(price) && price > 0) run.prices[batch[i][1]] = price;
    else run.failed[batch[i][1]] = r.status === 'rejected' ? `API ${r.reason.status ?? r.reason.message}` : 'no price';
  });
  const failed = batch.map(([, id]) => id).filter(id => id in run.failed);
  log('prices-batch', {date: today, from: run.cursor, to: run.cursor + batch.length, of: run.items.length, failed});
  run.cursor += batch.length;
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

export default {
  fetch: handleRequest,
  scheduled: (event, env, ctx) => ctx.waitUntil(refreshPrices(env).catch(error => {
    log('prices-error', {message: error.message});
    throw error;
  })),
};
