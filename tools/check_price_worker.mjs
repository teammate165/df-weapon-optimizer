// Run the price Worker's own code against the live DeltaForceAPI with an in-memory KV: nothing is written to Cloudflare.
// Its saved day must agree with the same day added up from 15-minute slices, a different API answer, so a wrong
// assumption about the API fails here where the fake API in tests/dfapi_worker.mjs cannot notice it.
//
//   node tools/check_price_worker.mjs     (about 50 API calls; cloudflare/deploy.mjs runs it before every upload)
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {callApi, handleRequest, publishPrices, refreshPrices, saveHistory} from '../cloudflare/dfapi-worker.js';

export async function checkPriceWorker(apiKey, count = 20) {
  const map = JSON.parse(readFileSync(new URL('../data/deltaforceapi_map.json', import.meta.url), 'utf8'));
  const all = Object.entries(map.priced), step = Math.floor(all.length / count);
  const items = all.filter((_, i) => i % step === 0).slice(0, count);
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), yesterday = day(-1);
  const store = new Map([
    ['run', JSON.stringify({day: day(0), items, recent: {}})],
    ['historyRun', JSON.stringify({saved: day(-2)})]]);
  const env = {DF_API_KEY: apiKey, PRICES: {put: async (k, v) => store.set(k, v),
    get: async (k, type) => store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null}};
  const log = console.log;
  console.log = () => {};
  try {
    // Two rounds of the six groups, which the Worker takes in turn by the clock: the first only hands out the items. A run reads the
    // clock before it waits for anything, so a round's groups can run together.
    const clock = Date.now, noon = Date.parse(`${day(0)}T12:00:00Z`);
    for (let round = 0; round < 2; round++) await Promise.all(Array.from({length: 6}, (_, n) => {
      Date.now = () => noon + (round * 6 + n) * 12e4;
      try { return refreshPrices(env); } finally { Date.now = clock; }
    }));
    await publishPrices(env);
    for (let i = 0; i < 20 && !store.has(`history:${yesterday}`); i++) await saveHistory(env);  // any batch size
  } finally { console.log = log; }
  const read = async path => (await handleRequest(new Request(`https://w/${path}`), env)).json();
  const {prices = {}} = await read('prices.json'), saved = await read(`history/${yesterday}.json`);
  const slices = await Promise.all(items.map(([apiId]) => callApi(env, 'GetItemAuctionPriceSeries',
    {itemId: apiId, region: 'REGION_GARENA', startTime: `${yesterday}T00:00:00Z`, endTime: `${yesterday}T23:59:59Z`})));
  const wrong = [];
  items.forEach(([, id], i) => {
    const parts = slices[i].prices ?? [], got = saved[id];
    if (!(prices[id] > 0)) wrong.push(`${id}: no current price`);
    if (!parts.length || !got) { wrong.push(`${id}: no ${got ? 'slices' : 'saved day'} for ${yesterday}`); return; }
    const want = [Math.min(...parts.map(p => p.priceLow)), parts.reduce((sum, p) => sum + p.priceAvg, 0) / parts.length,
      Math.max(...parts.map(p => p.priceHigh))];
    if (want.some((v, k) => Math.abs(got[k] - v) > Math.max(1, 0.05 * v))) wrong.push(`${id}: saved ${got.slice(0, 3)}, slices say ${want.map(Math.round)}`);
  });
  // One or two items may fail on a bad request; a wrong assumption breaks most of them.
  if (wrong.length > count / 10) throw Error(`price Worker disagrees with the live API on ${wrong.length} of ${items.length} items:\n${wrong.join('\n')}`);
  return `price Worker: ${items.length - wrong.length} of ${items.length} items agree with the live API for ${yesterday}`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.DF_API_KEY ?? execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'DF_API_KEY'], {encoding: 'utf8'}).match(/REG_\w+\s+(.+)/)[1].trim();
  console.log(await checkPriceWorker(key));
}
