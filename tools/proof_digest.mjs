// Summarize one Exact ordinary proof or sweep case in at most 10 lines, before opening any log.
//
//   node tools/proof_digest.mjs <progress.jsonl>          prove_weapon --progress file (compact or older verbose lines)
//   node tools/proof_digest.mjs <proof.json>              prove_weapon --out summary
//   node tools/proof_digest.mjs <sweep>/<id>-<mode>-N.log sweep case log (oracle stderr); reads the sibling .json report
//   node tools/proof_digest.mjs <sweep dir> <weapon id> [--mode bd]   latest attempt of that case
//   node tools/proof_digest.mjs .scratch/exact-ordinary-tracking/<run>.jsonl   Workshop UI solve trace
//   node tools/proof_digest.mjs <bench summary.json>      tools/bench_accelerated.mjs summary: one line per case
//
// Accelerated solver runs (prove_weapon --solver accelerated, sweeps with --solver accelerated) use the same
// inputs; their progress lines have no partitions but a live frontier (fr open nodes, pk parked) and a gap
// computed from it (lb/ub over the open nodes, not partition root floors).
// Several files may be given (e.g. a progress file and its --out json); a progress file X.progress.jsonl or
// X.progress also picks up X.json. Prints: verdict and wall time, per-phase time/nodes/closed, certified or
// Best found per result, latest sample (closed/total, running partitions, nodes/s), the Max gap trend, closures
// and stalls, GPU starts, and errors (error lines, failed partitions, non-zero *_errors / declined /
// native_fallbacks counters). The Max gap comes from partition root floors, not the live frontier: closed/total
// partitions is the honest progress measure for an open proof.
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';

const usage = 'node tools/proof_digest.mjs <progress.jsonl | proof.json | case.log>... | <sweep dir> <weapon id> [--mode bd]';
const PHASES = {maximum: 'max', minimum: 'min', balanced: 'bal'};
const LABELS = {max: 'Max', min: 'Min', bal: 'Bal'};
const phaseName = value => PHASES[value] ?? value;

function fail(message) {
  console.error(message + '\n' + usage);
  process.exit(2);
}

const args = process.argv.slice(2);
let mode;
const modeAt = args.indexOf('--mode');
if (modeAt >= 0) [mode] = args.splice(modeAt, 2).slice(1);
if (!args.length || args.includes('--help')) fail('No input.');

// ---------------------------------------------------------------- inputs

function caseFiles(dir, id) {
  const pattern = new RegExp(`^${id}-(\\w+)-(\\d+)\\.(log|json)$`);
  const found = readdirSync(dir).map(name => [name, pattern.exec(name)]).filter(([, match]) => match && (!mode || match[1] === mode));
  if (!found.length) fail(`No ${id}${mode ? '-' + mode : ''} case in ${dir}.`);
  const modes = new Set(found.map(([, match]) => match[1]));
  if (modes.size > 1) fail(`${id} has cases in modes ${[...modes].join(', ')}: pass --mode.`);
  const attempt = Math.max(...found.map(([, match]) => Number(match[2])));
  return found.filter(([, match]) => Number(match[2]) === attempt).map(([name]) => join(dir, name));
}

let files = args;
if (args.length === 2 && existsSync(args[0]) && statSync(args[0]).isDirectory()) files = caseFiles(args[0], args[1]);
for (const file of [...files]) {
  const stem = file.replace(/\.progress(\.jsonl)?$/, '').replace(/\.log$/, '');
  if (stem !== file && existsSync(stem + '.json') && !files.includes(stem + '.json')) files.push(stem + '.json');
}

let bench;
const run = {samples: [], errors: [], header: undefined, final: undefined, gpu: undefined, outcome: undefined,
  sources: files.map(file => basename(file))};

function parseJson(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

// A progress record (compact keys, or the older verbose event) as {t, ph, cl, P, gap, inc, lb, best, n, nps, ev, run, done}.
function sample(row, t) {
  if (row.ph) return {...row, t: row.t ?? t};
  const proof = row.proof ?? {};
  const running = row.partition_progress?.filter(part => part.state === 'running').map(part => part.id);
  const failed = row.partition_progress?.filter(part => part.state === 'failed').map(part => part.id);
  if (failed?.length) run.errors.push(`failed partitions ${failed.join(',')} at ${t ?? row.t}s`);
  return {t: row.t ?? t, ph: phaseName(row.category) ?? 'search', cl: row.closed_partitions ?? proof.closed_partitions,
    P: row.partitions ?? proof.partitions, gap: proof.absolute_gap, inc: proof.incumbent_loss ?? row.best_loss,
    lb: proof.lower_loss, best: row.best_loss, n: row.tree_nodes, ev: row.evaluated, run: running,
    done: row.phase_complete ? 1 : undefined, cpu: row.cpu_ms};
}

function readLog(file, text) {
  const line = /^(\d+) (bd|sol|mp) (\w+) at (\d+)s: (\d+) nodes, (\d+) full evaluations$/;
  let current;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw) continue;
    let match;
    if ((match = line.exec(raw))) {
      current = {t: Number(match[4]), ph: phaseName(match[3]), n: Number(match[5]), ev: Number(match[6])};
      run.id ??= match[1];
      run.mode ??= match[2];
      run.samples.push(current);
    } else if (raw.startsWith('Max proof {') && current) {
      const proof = parseJson(raw.slice(10)) ?? {};
      Object.assign(current, {cl: proof.closed_partitions, P: proof.partitions, gap: proof.absolute_gap,
        inc: proof.incumbent_loss, lb: proof.lower_loss});
    } else if (raw.startsWith('Partition progress [') && current) {
      const parts = parseJson(raw.slice(19)) ?? [];
      current.cl = parts.filter(part => part.state === 'closed').length;
      current.P = parts.length;
      current.run = parts.filter(part => part.state === 'running').map(part => part.id);
      const failed = parts.filter(part => part.state === 'failed').map(part => part.id);
      if (failed.length) run.errors.push(`failed partitions ${failed.join(',')} at ${current.t}s`);
    } else if (raw.startsWith('Progress {') && current) {
      Object.assign(current, parseJson(raw.slice(9)) ?? {}, {t: current.t});
    } else if (raw.startsWith('GPU starts {')) {
      run.gpu = parseJson(raw.slice(11));
    } else if ((match = /^(\d+) (bd|sol|mp) (certified|open|failed) \((\d+) ms\)$/.exec(raw))) {
      run.outcome = {state: match[3], wall_s: Number(match[4]) / 1000};
    } else if (raw.startsWith('Proving ')) {
      run.header = raw.split(' | ')[0];
    } else if (/^(certified|Best found)/.test(raw)) {
      run.outcome ??= {state: raw.startsWith('certified') ? 'certified' : 'Best found', wall_s: Number(/in ([\d.]+) s/.exec(raw)?.[1])};
    } else if (/error|failed|exception|assert|traceback|cross-check (?!passed)/i.test(raw)) {
      run.errors.push(raw.slice(0, 160));
    }
  }
}

// Non-zero error / decline / fallback counters in a solver report, as run_sweep.py status counts them.
function counters(value, counts = {}) {
  if (Array.isArray(value)) value.forEach(item => counters(item, counts));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'domain_reductions') continue;
      if (typeof item === 'number') {
        if (item && (key.endsWith('_errors') || key === 'declined' || key === 'native_fallbacks')) counts[key] = (counts[key] ?? 0) + item;
      } else counters(item, counts);
    }
  }
  return counts;
}

function readFinal(json) {
  const report = Array.isArray(json) ? json.at(-1)?.full_budget_catalog : undefined;
  const row = report?.cases?.[0];
  const result = row ?? json.result;
  const solver = result?.solver;
  if (row) {
    run.id ??= row.id;
    run.mode ??= row.request?.mode;
    run.outcome = {state: row.error ? 'failed' : solver?.exhausted ? 'certified' : 'open', wall_s: row.wall_ms / 1000};
  } else {
    run.id ??= json.weaponId;
    run.mode ??= json.mode;
    run.weapon ??= json.weapon;
    run.outcome = {state: json.certified ? 'certified' : 'Best found', wall_s: json.wall_s};
  }
  if (row?.error ?? result?.error) run.errors.push(String(row?.error ?? result.error).slice(0, 160));
  if (row?.cross_check && row.cross_check.status !== 'passed') run.errors.push(`cross-check ${row.cross_check.status}`);
  run.gpu ??= solver?.gpu_starts;
  run.final = {
    phases: (solver?.phases ?? []).map(phase => ({ph: phaseName(phase.phase), s: phase.elapsed_ms / 1000, n: phase.nodes,
      done: phase.exhausted, cl: phase.partitions?.filter(part => part.exhausted).length, P: phase.partitions?.length})),
    results: (row?.witnesses ?? result?.results ?? []).map(item => ({label: item.label, loss: item.loss,
      certified: item.proof === 'Proven optimal'})),
    counts: counters(solver),
  };
}

// Sweep manifest row for a case log: weapon name, live state, runner-recorded error and exit code.
function readManifest(file) {
  const manifest = join(dirname(file), 'status.json');
  const status = existsSync(manifest) ? parseJson(readFileSync(manifest, 'utf8')) : undefined;
  const log = basename(file);
  const active = status?.active?.find(row => row.log === log);
  const done = status?.results?.find(row => row.log === log);
  const row = active ?? done;
  if (!row) return;
  run.weapon ??= row.weapon;
  run.live = active ? `active in status.json, pid ${active.pid}` : `ended without a report, exit code ${done.exit_code ?? '?'}`;
  if (done?.error) run.errors.push(`runner: ${String(done.error).slice(0, 120)}`);
}

for (const file of files) {
  if (!existsSync(file)) fail(`Not found: ${file}`);
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.log')) readManifest(file);
  const json = file.endsWith('.json') ? parseJson(text) : undefined;
  if (file.endsWith('.json') && !json) {
    run.errors.push(`${basename(file)} empty or partial (${text.length} bytes)`);
    continue;
  }
  if (json?.bench === 'accelerated') {
    bench = [json, file];
    continue;
  }
  if (json && !Array.isArray(json) && !json.result) fail(`${file}: not a prove_weapon --out summary or oracle report.`);
  if (json) readFinal(json);
  else if (/^\s*\{/.test(text)) {
    let started;
    text.split(/\r?\n/).filter(Boolean).forEach(line => {
      const row = parseJson(line);
      if (!row) return;
      if (row.type === 'request') {  // UI solve trace: request line, then {"type":"event","event":{...}} lines
        started = Date.parse(row.started_at);
        run.id ??= row.request?.weapon_id;
        run.mode ??= row.request?.mode;
        return;
      }
      const t = started === undefined ? undefined : Math.round((Date.parse(row.at) - started) / 1000);
      if (row.type !== 'event') run.samples.push(sample(row));
      else if (row.event?.progress?.category) run.samples.push(sample(row.event.progress, t));
      else if (row.event?.error) {
        run.errors.push(`at ${t}s: ${String(row.event.error).slice(0, 140)}`);
        run.outcome = {state: 'failed', wall_s: t};
      }
      else if (row.event?.result) readFinal({result: row.event.result, certified: row.event.result.solver?.exhausted === true, wall_s: t});
    });
  } else readLog(file, text);
}

// ---------------------------------------------------------------- digest

/** tools/bench_accelerated.mjs summary: a verdict line, then one line per case (at most 10 lines in all). */
function benchDigest(json, file) {
  const ok = json.cases.filter(row => row.certified).length;
  const lines = [`Accelerated bench ${json.created?.slice(0, 16) ?? ''} (${json.threads} threads, git ${json.git_head?.slice(0, 7) ?? '?'}): ` +
    `${ok}/${json.cases.length} certified, exit ${json.exit} [${basename(file)}]`];
  for (const row of json.cases.slice(0, 9)) {
    if (row.error) {
      lines.push(`  ${row.name}: ERROR ${row.error.split('\n')[0].slice(0, 100)}`);
      continue;
    }
    const phases = (row.phases ?? []).map(phase => `${LABELS[phaseName(phase.phase)] ?? phase.phase} ${num(phase.nodes)}` +
      (phase.exhausted ? '' : ` OPEN gap ${phase.gap ?? '-'}`)).join(' ');
    const reference = row.reference?.status === 'different' ? `reference DIFFERENT (${row.reference.differences[0]})`
      : `reference ${row.reference?.status ?? 'none'}`;
    lines.push(`  ${row.name.padEnd(17)} ${row.certified ? 'certified ' : 'Best found'} ${secs(row.search_ms / 1000).padStart(6)} search, ` +
      `${secs(row.wall_s).padStart(6)} wall, ${num(row.nodes)} nodes (${phases}), replay ${row.replay_ok ? 'identical' : 'MISMATCH'}, ${reference}`);
  }
  console.log(lines.join('\n'));
}

const num = value => value == null || !Number.isFinite(value) ? '-' : Math.abs(value) >= 1e6 ? (value / 1e6).toFixed(2) + 'M'
  : Math.abs(value) >= 1e4 ? (value / 1e3).toFixed(1) + 'k' : String(Math.round(value));
const loss = value => value == null || !Number.isFinite(value) ? '-' : Number(value.toPrecision(6)).toString();
const secs = value => value == null || !Number.isFinite(value) ? '-' : value >= 100 ? Math.round(value) + 's' : value.toFixed(1) + 's';
const out = [];

if (bench) {
  benchDigest(...bench);
  process.exit(0);
}
const name = run.weapon ?? run.header?.replace(/^Proving /, '').replace(/ \(\d+\) \w+$/, '') ?? run.id ?? '?';
const verdict = run.outcome ? `${run.outcome.state} in ${secs(run.outcome.wall_s)}`
  : `no final result (${run.live ?? 'running or interrupted'}; last sample ${secs(run.samples.at(-1)?.t)})`;
out.push(`${name}${run.id && name !== run.id ? ` (${run.id})` : ''}${run.mode ? ' ' + run.mode : ''}: ${verdict} [${run.sources.join(', ')}]`);

// Phase times: from the final result, else from samples (first and last sample of each phase).
const byPhase = new Map();
for (const row of run.samples) {
  if (!byPhase.has(row.ph)) byPhase.set(row.ph, []);
  byPhase.get(row.ph).push(row);
}
if (run.final?.phases.length) {
  out.push('phases: ' + run.final.phases.map(phase => `${LABELS[phase.ph] ?? phase.ph} ${secs(phase.s)} ${num(phase.n)} nodes ` +
    `${phase.P ? `${phase.cl}/${phase.P} ` : ''}${phase.done ? 'closed' : 'OPEN'}`).join(' | '));
} else if (byPhase.size) {
  let start = 0;
  out.push('phases (from samples): ' + [...byPhase].map(([ph, rows]) => {
    const last = rows.at(-1), text = `${LABELS[ph] ?? ph} ~${secs(last.t - start)} ${num(last.n)} nodes` +
      (last.fr != null ? '' : ` ${last.cl ?? '?'}/${last.P ?? '?'}`) + (last.done || last.cl != null && last.cl === last.P ? ' closed' : ' open');
    start = last.t;
    return text;
  }).join(' | '));
}
if (run.final?.results.length) {
  out.push('results: ' + run.final.results.map(item => `${item.label} ${loss(item.loss)} ${item.certified ? 'certified' : 'Best found'}`).join(' | '));
}

const last = run.samples.at(-1);
if (last) {
  const previous = run.samples.at(-2);
  const nps = last.nps ?? (previous?.ph === last.ph && last.t > previous.t ? (last.n - previous.n) / (last.t - previous.t) : undefined);
  const cores = previous?.cpu != null && last.cpu != null && last.t > previous.t ? ` cores ${((last.cpu - previous.cpu) / 1000 / (last.t - previous.t)).toFixed(1)}` : '';
  const where = last.fr != null ? `frontier ${num(last.fr)} parked ${num(last.pk)}` + (last.df ? ` deferred tunings ${num(last.df)}` : '')
    : `${last.cl ?? '?'}/${last.P ?? '?'} closed`;
  const bound = last.fr != null ? ` inc ${loss(last.inc)} ${last.ub != null ? 'ub ' + loss(last.ub) : 'lb ' + loss(last.lb)} gap ${loss(last.gap)}`
    : last.ph === 'max' ? ` inc ${loss(last.inc)} lb ${loss(last.lb)}` : last.best != null ? ` best ${loss(last.best)}` : '';
  out.push(`latest (${run.samples.length} samples): t=${last.t}s ${LABELS[last.ph] ?? last.ph} ${where}` +
    `${last.run?.length ? ` running [${last.run.join(',')}]` : ''} ${num(last.n)} nodes ${num(nps)} nodes/s${bound}${cores}`);
}

// Max gap trend: up to 6 evenly spaced samples, plus the time the gap last changed.
const maxRows = byPhase.get('max') ?? [];
const gapped = maxRows.filter(row => row.gap != null);
if (gapped.length) {
  const picks = [...new Set(Array.from({length: Math.min(6, gapped.length)},
    (_, index) => Math.round(index * (gapped.length - 1) / Math.max(1, Math.min(6, gapped.length) - 1))))].map(index => gapped[index]);
  let changed = gapped[0];
  for (const row of gapped) if (row.gap !== changed.gap) changed = row;
  const first = gapped[0].gap, end = gapped.at(-1).gap;
  const trend = end === 0 ? 'closed' : end < first ? 'shrinking' : end === first ? 'flat' : 'growing';
  const points = picks.map(row => `${row.t}s ${loss(row.gap)}`).filter((text, index, all) => text !== all[index - 1]);
  out.push(`Max gap (${gapped.at(-1).fr != null ? 'live frontier' : 'root floors'}): ${points.join(' > ')}; ${trend}, last change at ${changed.t}s`);
} else if (maxRows.length) out.push('Max gap: pending root bounds in every sample');

// Closures per phase and stalls: time since the closed count last rose in the latest open phase.
const closures = [...byPhase].filter(([, rows]) => rows.some(row => row.cl != null)).map(([ph, rows]) => {
  const known = rows.filter(row => row.cl != null);
  return `${LABELS[ph] ?? ph} ${known[0].cl}>${known.at(-1).cl}/${known.at(-1).P} (${known[0].t}-${known.at(-1).t}s)`;
});
let stall = '';
if (last && !run.outcome && last.cl != null && last.cl < last.P) {
  const rows = byPhase.get(last.ph).filter(row => row.cl != null);
  const since = rows.find(row => row.cl === last.cl) ?? last;
  if (last.t - since.t >= 300) stall = `; STALL? no ${LABELS[last.ph]} closure for ${last.t - since.t}s (+${num(last.n - since.n)} nodes)`;
}
if (closures.length) out.push('closed: ' + closures.join(' | ') + stall);

if (run.gpu) out.push(`GPU starts: ${run.gpu.status}${run.gpu.status === 'ranked' ? '' : ' !!'}${run.gpu.reason ? ' ' + run.gpu.reason : ''}`);
const counts = Object.entries(run.final?.counts ?? {}).map(([key, value]) => `${key} ${value}`);
const errors = [...new Set(run.errors)];
out.push(errors.length || counts.length ? `errors: ${[...counts, ...errors.slice(0, 3)].join('; ')}${errors.length > 3 ? ` (+${errors.length - 3} more)` : ''}`
  : 'errors: none');

console.log(out.slice(0, 10).join('\n'));
