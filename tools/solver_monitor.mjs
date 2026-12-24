import {createServer} from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import {basename, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const sweep = resolve(process.argv[2] ?? '.scratch/detonation-proof-sweep');
const port = Number(process.argv[3] ?? 8775);
const assets = fileURLToPath(new URL('./solver_monitor/', import.meta.url));
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/monitor.css', ['monitor.css', 'text/css']],
  ['/monitor.mjs', ['monitor.mjs', 'text/javascript']],
]);
const modes = {bd: 'Detonation', sol: 'Operations', mp: 'Warfare'};
const progressLine = /^(\d+) (bd|sol|mp) (\w+) at (\d+)s: (\d+) nodes, (\d+) full evaluations$/;
// Rust progress: `Progress {"t":..,"ph":"max|min|bal|top","inc":..,"lb"|"ub":..,"gap":..,"n":..,"done":1?}`.
const rustPhase = {max: 'maximum', min: 'minimum', bal: 'balanced', top: 'alternates'};
const key = row => (row.case ?? row.id) + '-' + row.mode;

async function optional(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
}

function parseJson(source) {
  return source ? JSON.parse(source.replace(/^\uFEFF/, '')) : null;
}

function entryPath(name) {
  if (!name || basename(name) !== name || name === '.' || name === '..') return null;
  return join(sweep, name);
}

function processExists(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

async function inspect(row, state, now) {
  const logPath = entryPath(row.log);
  const text = logPath ? await optional(logPath) : '';
  const lines = text.split(/\r?\n/).filter(Boolean);
  const samples = [];
  let gpu = row.gpu ?? null;
  let proof = null;
  for (const line of lines) {
    const match = progressLine.exec(line);
    if (match && match[1] === row.id && match[2] === row.mode) {
      samples.push({phase: match[3], seconds: +match[4], nodes: +match[5], evaluated: +match[6]});
    }
    if (line.startsWith('Progress {')) {
      try {
        const p = JSON.parse(line.slice('Progress '.length));
        samples.push({phase: rustPhase[p.ph] ?? p.ph, seconds: p.t, nodes: p.n, evaluated: null,
          incumbent: p.inc, bound: p.lb ?? p.ub, gap: p.gap, frontier: p.fr, parked: p.pk, done: p.done === 1});
      } catch { /* The solver may still be writing its newest line. */ }
    }
    if (line.startsWith('GPU starts {')) {
      try { gpu = JSON.parse(line.slice('GPU starts '.length)); }
      catch { /* The solver may still be writing its newest line. */ }
    }
    if (line.startsWith('Max proof {')) {
      try {
        proof = JSON.parse(line.slice('Max proof '.length));
        if (samples.at(-1)?.phase === 'maximum') Object.assign(samples.at(-1), proof);
      } catch { /* A partial write will be picked up on the next refresh. */ }
    }
  }
  const latest = samples.at(-1);
  const info = logPath && lines.length ? await stat(logPath) : null;
  const reported = entryPath(row.report);
  const reportText = state === 'active' || !reported ? '' : await optional(reported);
  let report;
  try { report = parseJson(reportText)?.at(-1)?.full_budget_catalog?.cases?.[0]; }
  catch { /* An interrupted case can leave a partial report. */ }
  const solver = report?.solver;
  const phases = solver?.phases?.map(({phase, exhausted, elapsed_ms, nodes, evaluated, partitions}) =>
    ({phase, exhausted, seconds: elapsed_ms / 1000, nodes, evaluated, partitions})) ?? row.phases ?? [];
  const running = state === 'active' && processExists(row.pid);
  return {
    ...row, modeName: modes[row.mode] ?? row.mode, state: state === 'active' && !running ? 'inactive' : state,
    latest, samples, gpu, proof, phases, witnesses: report?.witnesses ?? [], request: report?.request,
    elapsed: row.elapsed_seconds ?? (running && info ? (now - info.birthtimeMs) / 1000 : latest?.seconds),
    updated: info?.mtimeMs, logTail: lines.slice(-100), hasReport: Boolean(report), error: report?.error ?? row.error,
  };
}

async function snapshot() {
  const [manifestText, planText, skip, skippedText] = await Promise.all(
    ['status.json', 'plan.json', 'ash12-skipped.txt', 'skipped.json'].map(file => optional(join(sweep, file))));
  // Before the runner's first save (or while it verifies the oracle fixtures) only the plan exists.
  const manifest = parseJson(manifestText) ?? {state: 'not started', results: [], active: []};
  const plan = parseJson(planText) ?? [];
  const byKey = new Map(plan.map(row => [key(row), {row, state: 'queued'}]));
  const merge = (rows, getState) => {
    for (const row of rows ?? []) {
      const id = key(row);
      byKey.set(id, {row: {...byKey.get(id)?.row, ...row}, state: getState(row)});
    }
  };
  merge(manifest.results, row => row.certified ? 'certified' :
    skip && key(row) === '18010000012-bd' ? 'skipped' : row.errors || row.exit_code ? 'failed' : 'open');
  merge(manifest.canceled, () => 'skipped');
  merge(manifest.active, () => 'active');
  merge(parseJson(skippedText), () => 'skipped');
  const now = Date.now();
  const cases = await Promise.all([...byKey.values()].map(({row, state}) => {
    const {start_report, ...safeRow} = row;
    return inspect(safeRow, state === 'queued' && manifest.state === 'canceled' ? 'unqueued' : state, now);
  }));
  return {now, sweep: basename(sweep), planned: manifest.planned ?? plan.length, pending: manifest.pending ?? plan.length,
    runner: {pid: manifest.runner_pid, state: manifest.state, alive: processExists(manifest.runner_pid)}, cases};
}

function send(response, status, type, body) {
  response.writeHead(status, {'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  response.end(body);
}

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
    if (request.method !== 'GET') return send(response, 405, 'text/plain', 'Method not allowed');
    const file = staticFiles.get(path);
    if (file) return send(response, 200, file[1], await readFile(join(assets, file[0])));
    if (path === '/api/status') return send(response, 200, 'application/json', JSON.stringify(await snapshot()));
    const artifact = /^\/api\/case\/(\d+(?:\+\d+)*-(?:bd|sol|mp))\/(log|report)$/.exec(path);
    if (artifact) {
      const {cases} = await snapshot();
      const row = cases.find(row => key(row) === artifact[1]);
      const filePath = entryPath(row?.[artifact[2]]);
      const content = filePath && await optional(filePath);
      if (content) return send(response, 200, artifact[2] === 'log' ? 'text/plain' : 'application/json', content);
    }
    return send(response, 404, 'text/plain', 'Unavailable');
  } catch (error) {
    return send(response, 503, 'application/json', JSON.stringify({error: error.message}));
  }
}).listen(port, '127.0.0.1', () => console.log(`Solver monitor at http://127.0.0.1:${port}`));
