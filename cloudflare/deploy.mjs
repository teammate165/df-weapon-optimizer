// Deploy cloudflare/dfapi-worker.js through the Cloudflare REST API (no wrangler), as the Orca cloudflare-relay
// plugin deploys its Worker: one multipart script upload carrying every binding, then the cron and workers.dev route.
//
//   node cloudflare/deploy.mjs [--name dfwo-api] [--account <id>]
//
// Needs CLOUDFLARE_API_TOKEN (Account: Workers Scripts Edit, Workers KV Storage Edit, Account Settings Read) and
// DF_API_KEY, from the environment or (Windows) the user environment. Re-running updates the Worker and keeps the KV data.
// It refuses uncommitted Worker code, and code that disagrees with the live API (tools/check_price_worker.mjs).
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {checkPriceWorker} from '../tools/check_price_worker.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const NAME = arg('--name', 'dfwo-api');
const ORIGINS = 'https://teammate165.github.io,http://127.0.0.1:8766,http://127.0.0.1:8770';
const MAP_URL = 'https://teammate165.github.io/df-weapon-optimizer/data/deltaforceapi_map.json';
// Every 2 minutes one run asks the prices of a seventh of the ~650 items, and every 14 one publishes them; the minutes between save the
// history of the UTC day that just ended (about 55 runs), else only read KV. About 880 KV writes a day: the free plan allows 1,000.
const CRON = '* * * * *';

function secret(name) {
  if (process.env[name]) return process.env[name];
  try {  // A terminal opened before the variable was set has not inherited it.
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
    return out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`))?.[1].trim();
  } catch { return undefined; }
}
const token = secret('CLOUDFLARE_API_TOKEN'), apiKey = secret('DF_API_KEY');
if (!token || !apiKey) throw Error(`Set ${token ? 'DF_API_KEY' : 'CLOUDFLARE_API_TOKEN'} as a user environment variable first.`);

const dirty = execFileSync('git', ['status', '--porcelain', '--', '.'], {cwd: new URL('.', import.meta.url), encoding: 'utf8'});
if (dirty) throw Error(`Commit cloudflare/ first, so a commit matches what is live:\n${dirty}`);
console.log(await checkPriceWorker(apiKey));

async function cf(method, path, body) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {method,
    headers: {Authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) ? {'Content-Type': 'application/json'} : {})},
    body: body instanceof FormData ? body : body && JSON.stringify(body)});
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw Error(`${method} ${path}: ${payload?.errors?.map(e => e.message).join('; ') || response.status}`);
  return payload.result;
}

const accounts = await cf('GET', '/accounts?per_page=50');
const account = arg('--account') ? accounts.find(a => a.id === arg('--account')) : accounts.length === 1 ? accounts[0] : null;
if (!account) throw Error(`Choose an account with --account: ${accounts.map(a => `${a.id} (${a.name})`).join(', ')}`);
const base = `/accounts/${account.id}`;

// Never overwrite someone else's Worker of the same name: ours answers /prices.json.
const scripts = await cf('GET', `${base}/workers/scripts`);
const subdomain = (await cf('GET', `${base}/workers/subdomain`)).subdomain;
const url = `https://${NAME}.${subdomain}.workers.dev`;
if (scripts.some(s => s.id === NAME) && ![200, 404].includes((await fetch(`${url}/prices.json`).catch(() => ({}))).status))
  throw Error(`A Worker named ${NAME} exists and is not this one; pass --name.`);

const title = `${NAME}-prices`;
const namespaces = await cf('GET', `${base}/storage/kv/namespaces?per_page=100`);
const kv = namespaces.find(n => n.title === title) ?? await cf('POST', `${base}/storage/kv/namespaces`, {title});

const metadata = {
  main_module: 'index.js',
  compatibility_date: '2026-11-01',
  bindings: [
    {type: 'kv_namespace', name: 'PRICES', namespace_id: kv.id},
    {type: 'plain_text', name: 'ALLOWED_ORIGINS', text: ORIGINS},
    {type: 'plain_text', name: 'MAP_URL', text: MAP_URL},
    {type: 'secret_text', name: 'DF_API_KEY', text: apiKey},
    {type: 'ratelimit', name: 'BUILD_LIMIT', namespace_id: '1001', simple: {limit: 10, period: 60}},
  ],
  observability: {enabled: true, head_sampling_rate: 1},
};
const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], {type: 'application/json'}));
form.append('index.js', new Blob([await readFile(new URL('./dfapi-worker.js', import.meta.url), 'utf8')], {type: 'application/javascript+module'}), 'index.js');
await cf('PUT', `${base}/workers/scripts/${NAME}`, form);
await cf('PUT', `${base}/workers/scripts/${NAME}/schedules`, [{cron: CRON}]);
await cf('POST', `${base}/workers/scripts/${NAME}/subdomain`, {enabled: true, previews_enabled: false});
console.log(`Deployed ${NAME}: ${url} (KV ${title}, cron ${CRON})`);
