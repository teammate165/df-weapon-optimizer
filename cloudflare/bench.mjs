// CPU time of the price Worker's runs in Cloudflare's own runtime, cold (a fresh isolate each), against a fake API and KV.
//
//   node cloudflare/bench.mjs <workerd.exe> [--old <git ref>] [--runs 15]
//
// --old also measures that commit's Worker, in turn with today's. <workerd.exe>: `npm view workerd` names the package; npx keeps
// it under npm-cache/_npx/*/node_modules/@cloudflare/workerd-windows-64/bin/. This PC takes about a quarter of Cloudflare's CPU
// time, so compare versions here and read real times with `node cloudflare/logs.mjs --summary`.
import {execFileSync, spawn} from 'node:child_process';
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {fakeEnv, fakeFetch, asked, frame, series} from './bench_fake.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const WORKERD = process.argv[2], OLD = arg('--old'), RUNS = Number(arg('--runs', 15)), PORT = 19000;
if (!WORKERD || WORKERD.startsWith('--')) throw Error('Pass the path of workerd.exe');
const DIR = new URL('../.scratch/bench-price-worker/', import.meta.url), SOURCE = 'cloudflare/dfapi-worker.js';
mkdirSync(DIR, {recursive: true});
const file = name => new URL(name, DIR), mapText = readFileSync(new URL('../data/deltaforceapi_map.json', import.meta.url), 'utf8');
writeFileSync(file('map.txt'), mapText);
copyFileSync(new URL('bench_fake.mjs', import.meta.url), file('bench_fake.mjs'));

// Each version first runs a day in Node on its own code; the state before the chosen minute is then replayed cold in workerd.
const DAY = Date.parse('2027-01-01T00:00:00Z'), minute = n => DAY + n * 6e4, clock = Date.now, print = console.log;
const KINDS = ['refresh', 'publish', 'map', 'history'];
async function states(version) {
  const {scheduledRun} = await import(pathToFileURL(file(`${version}.mjs`).pathname.slice(1)).href), store = new Map(), out = {};
  let now, asks = [];
  Date.now = () => now;
  globalThis.fetch = fakeFetch(mapText, series(DAY - 864e5), ids => { asks.push(ids); return frame(ids); });
  console.log = () => {};
  try {
    for (let n = 0; n < 24 * 60; n++) {
      const before = [...store], env = fakeEnv(store);
      [now, asks] = [minute(n), []];
      await scheduledRun(env);
      const state = {now, store: before, asks}, items = asks.reduce((sum, ids) => sum + ids.length, 0);
      // The last hour's fullest refresh, its publishing, and a history batch half way, told apart by what they write: older versions ran on other minutes.
      if (n >= 23 * 60 && items > (out.refresh?.items ?? 0)) out.refresh = {...state, items};
      if (n >= 23 * 60 && !items && env.PRICES.wrote.includes('prices')) out.publish = state;
      if (n >= 50 && n < 60 && env.PRICES.wrote.includes('historyRun')) out.history = state;
    }
    out.map = {now: minute(24 * 60), store: [...store], asks: []};
  } finally { Date.now = clock; console.log = print; }
  const absent = KINDS.filter(kind => !out[kind]);
  if (absent.length) throw Error(`${version}: no ${absent.join(', ')} run in a simulated day`);
  return out;
}

const versions = OLD ? ['old', 'new'] : ['new'], cases = {};
for (const version of versions) {
  writeFileSync(file(`${version}.mjs`), version === 'old' ? execFileSync('git', ['show', `${OLD}:${SOURCE}`]) : readFileSync(SOURCE));
  const all = await states(version);
  for (const kind of KINDS) cases[`${version}-${kind}`] = all[kind];
}
writeFileSync(file('states.json'), JSON.stringify(cases));
writeFileSync(file('main.mjs'), `import states from 'states.json'; import mapText from 'map.txt'; import {fakeEnv, fakeFetch, frame, series} from 'bench_fake.mjs';
${versions.map(v => `import * as ${v}_ from '${v}.mjs';`).join(' ')}
const workers = {${versions.map(v => `'${v}': ${v}_`).join(', ')}};
let store, before, missed;
console.log = text => { if (/prices-missed|error|failed"?:[1-9]/.test(text)) missed = text; };
export default {async fetch(request) {
  const [step, name] = new URL(request.url).pathname.slice(1).split('/');
  if (step === 'noop') return new Response('ok');
  const state = states[name];
  if (step === 'prepare') {
    Date.now = () => state.now;
    store = new Map(state.store);
    before = JSON.stringify(state.store);
    const frames = new Map(state.asks.filter(Array.isArray).map(ids => [ids[0], frame(ids)]));
    globalThis.fetch = fakeFetch(mapText, series(${DAY - 864e5}), ids => frames.get(ids[0]));
    return new Response('ok');
  }
  await workers[name.split('-')[0]].scheduledRun(fakeEnv(store));
  return new Response(missed ?? 'ok');
}};`);

const names = Object.keys(cases), count = names.length * (RUNS + 1), indexes = Array.from({length: count}, (_, i) => i);
const modules = ['main', 'bench_fake', ...versions].map(m => `(name="${m}.mjs",esModule=embed "${m}.mjs")`).join();
writeFileSync(file('config.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const w :Workerd.Worker = (modules=[${modules},(name="states.json",json=embed "states.json"),(name="map.txt",text=embed "map.txt")],compatibilityDate="2026-11-01");
const config :Workerd.Config = (services=[${indexes.map(i => `(name="m${i}",worker = .w)`)}],sockets=[${indexes.map(i => `(name="s${i}",address="127.0.0.1:${PORT + i}",http=(),service="m${i}")`)}]);
`);
const agent = new http.Agent({keepAlive: true}), median = list => [...list].sort((a, b) => a - b)[list.length >> 1];
const ask = (port, path) => new Promise((resolve, reject) => {
  const start = performance.now();
  http.get({port, path, agent, host: '127.0.0.1'}, r => { let text = ''; r.on('data', d => text += d); r.on('end', () => resolve([performance.now() - start, text])); }).on('error', reject);
});
const server = spawn(WORKERD, ['serve', 'config.capnp'], {cwd: DIR, stdio: ['ignore', 'ignore', 'pipe']}), times = {};
let errors = '', stopped = false;
server.stderr.on('data', data => errors += data);
server.on('exit', () => stopped = true);
server.on('error', error => { errors += error.message; stopped = true; });
const fail = text => Error(`${text}\n${errors.slice(0, 600)}`);
try {
  for (let tries = 0; ; tries++) {
    try { await ask(PORT, '/noop'); break; } catch { if (stopped || tries > 200) throw fail('workerd did not start'); await new Promise(r => setTimeout(r, 50)); }
  }
  for (const i of indexes) {
    const port = PORT + i, name = names[i % names.length], idle = [];
    await ask(port, `/prepare/${name}`);
    for (let k = 0; k < 7; k++) idle.push((await ask(port, '/noop'))[0]);
    const [time, text] = await ask(port, `/run/${name}`);
    if (text !== 'ok') throw fail(`${name}: ${text.slice(0, 300)}`);
    if (i >= names.length) (times[name] ??= []).push(time - median(idle));
  }
  for (const [name, list] of Object.entries(times)) {
    const sorted = [...list].sort((a, b) => a - b);
    console.log(name.padEnd(12), `median ${median(sorted).toFixed(2)} ms, quartiles ${sorted[sorted.length >> 2].toFixed(2)} to ${sorted[sorted.length * 3 >> 2].toFixed(2)}, ${sorted.length} cold runs`);
  }
} finally { server.kill(); agent.destroy(); }
