// Print the dfapi Worker's recent Workers Logs events (the JSON lines dfapi-worker.js logs, plus request lines).
//
//   node cloudflare/logs.mjs [--minutes 60] [--name dfwo-api] [--account <id>] [--limit 100] [--runs]
//   node cloudflare/logs.mjs --summary [--minutes 1440]
//
// --runs: only the scheduled runs, for their CPU time; page requests fill most of a day's events.
// --summary: the runs of a day (or --minutes) counted by kind, with their CPU time and the price refreshes that lost answers: those runs still end ok.
// --kv: instead, the KV reads and writes of each of the last 7 UTC days (the free plan allows 100,000 and 1,000).
// Needs CLOUDFLARE_API_TOKEN with Account: Workers Observability Read, from the environment or (Windows) the user
// environment. The last price run is also public at https://<worker>/status.json.
import {execFileSync} from 'node:child_process';
import {summarize} from './log_summary.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const SUMMARY = process.argv.includes('--summary');
const NAME = arg('--name', 'dfwo-api'), MINUTES = Number(arg('--minutes', SUMMARY ? 1440 : 60)), LIMIT = Number(arg('--limit', SUMMARY ? 2000 : 100));

function secret(name) {
  if (process.env[name]) return process.env[name];
  try {  // A terminal opened before the variable was set has not inherited it.
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
    return out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`))?.[1].trim();
  } catch { return undefined; }
}
const token = secret('CLOUDFLARE_API_TOKEN');
if (!token) throw Error('Set CLOUDFLARE_API_TOKEN as a user environment variable first.');

async function cf(method, path, body) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {method,
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw Error(`${method} ${path}: ${payload?.errors?.map(e => e.message).join('; ') || response.status}`);
  return payload.result;
}

const accounts = await cf('GET', '/accounts?per_page=50');
const account = arg('--account') ? accounts.find(a => a.id === arg('--account')) : accounts.length === 1 ? accounts[0] : null;
if (!account) throw Error(`Choose an account with --account: ${accounts.map(a => `${a.id} (${a.name})`).join(', ')}`);

const now = Date.now();
if (process.argv.includes('--kv')) {
  const query = `{viewer{accounts(filter:{accountTag:"${account.id}"}){kvOperationsAdaptiveGroups(limit:1000,orderBy:[date_ASC],filter:{date_geq:"${
    new Date(now - 6 * 864e5).toISOString().slice(0, 10)}"}){sum{requests} dimensions{date actionType}}}}}`;
  const reply = await (await fetch('https://api.cloudflare.com/client/v4/graphql', {method: 'POST',
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, body: JSON.stringify({query})})).json();
  if (reply.errors?.length) throw Error(reply.errors.map(e => e.message).join('; '));
  for (const {sum, dimensions} of reply.data.viewer.accounts[0].kvOperationsAdaptiveGroups) console.log(dimensions.date, dimensions.actionType, sum.requests);
  process.exit();
}
const result = await cf('POST', `/accounts/${account.id}/workers/observability/telemetry/query`, {
  queryId: 'dfapi-logs', view: 'events', limit: LIMIT, timeframe: {from: now - MINUTES * 60e3, to: now},
  parameters: {filters: [{key: '$metadata.service', operation: 'eq', type: 'string', value: NAME},
    ...(SUMMARY || process.argv.includes('--runs') ? [{key: '$workers.eventType', operation: 'eq', type: 'string', value: 'scheduled'}] : [])]}});
const events = (result.events?.events ?? []).sort((a, b) => a.timestamp - b.timestamp);
if (SUMMARY) for (const line of summarize(events)) console.log(line);
else for (const e of events) console.log(new Date(e.timestamp).toISOString(), e.$metadata?.message ?? JSON.stringify(e.source),
  ...(e.$workers?.eventType === 'scheduled' ? [`${e.$workers.outcome}, CPU ${e.$workers.cpuTimeMs} ms (free plan: 10)`] : []));
console.log(`${events.length} event(s) from ${NAME} in the last ${MINUTES} min${events.length === LIMIT ? ` (limit ${LIMIT} reached; pass --limit)` : ''}`);
