// The fast check of a solver change: ask a new build everything an older one was asked, with no JavaScript in between.
//
//   node tools/replay_questions.mjs --binary <exe> --control <exe> [--questions <dir>] [--hard N] [--kind plain,quick,trade,tiers,custom] [--seconds 20] [--threads 1] [--jobs 12]
//
// Questions are recorded once per export: run any tool that solves (`diff_rust`) with
// RECORD_QUESTIONS=<dir>; `--record <export>/data` records every All-Round case. An answer is kept per binary and thread count, so the
// control is solved once. With one thread node counts are exact, and their ratio needs no quiet machine.
// --hard N: a race on the N questions the control took longest for: every build of --binary <exe>,<exe>,... in the same run,
// one line per question (two builds, N 40: about a minute).
// --kind: only those questions; tiers are All-Round's with Min and Balanced.
//
// Outcomes: identical; tie (as good, another build); different (a certified value differs, or a build beats the other's
// certificate: a bug); new and lost (only one certified in time); open. Witnesses are not replayed here
// (`diff_rust`, `verify_rust` do). Exit 1: a different, a lost or an error.
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fail, parseFlags, readJson, REPO, rustScratch} from './proof_cli.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {DEFAULT_BINARY, runSolver, solveRust} from './rust_solve.mjs';

const usage = 'node tools/replay_questions.mjs --control <exe> [--binary <exe>] [--questions <dir>] [--hard N] [--kind <kinds>] [--seconds 20] [--threads 1] [--jobs 12] | --record <export>/data --control <exe>';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {binary: DEFAULT_BINARY, control: undefined, questions: rustScratch('questions'),
  hard: undefined, kind: undefined, seconds: '20', threads: '1', jobs: '12', record: undefined}});
if (!flags.control) fail('Missing --control <exe>', usage);
const seconds = Number(flags.seconds), started = performance.now();

/** `work` on every item, `jobs` at a time. */
async function pool(items, jobs, work) {
  let next = 0;
  await Promise.all(Array.from({length: jobs}, async () => { while (next < items.length) await work(items[next++]); }));
}

if (flags.record) {
  process.env.RECORD_QUESTIONS = resolve(flags.questions);
  const list = spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.record, '--modes', 'sol,bd'], {encoding: 'utf8', maxBuffer: 1 << 28});
  const cases = JSON.parse(list.stdout);
  await pool(cases, Number(flags.jobs), async c => {
    const {config: _, ...request} = c.request;
    await solveRust({weapon: c.id, mode: c.mode, weights, request, seconds, threads: 1, data: flags.record,
      binary: resolve(flags.control), allRound: true}).catch(error => console.log(`${c.case} ${c.mode}: ${error.message.slice(0, 200)}`));
  });
  console.log(`${cases.length} All-Round cases recorded in ${((performance.now() - started) / 1e3).toFixed(0)} s`);
  process.exit();
}

const kindOf = ({quick, objective}) => quick ? quick.tiers ? 'tiers' : quick.trade ? 'trade' : 'quick' : objective ? 'custom' : 'plain';
const questions = readdirSync(flags.questions).filter(f => f.endsWith('.json')).map(f => ({id: f.slice(0, -5), ...readJson(join(flags.questions, f))}))
  .map(q => ({...q, kind: kindOf(q.request)})).filter(q => !flags.kind || flags.kind.split(',').includes(q.kind));
const models = new Map(), model = id => models.get(id) ?? models.set(id, readFileSync(join(flags.questions, 'models', id + '.json'), 'utf8')).get(id);

/** One answer, kept for this binary. */
async function solve(binary, q, file, seconds) {
  const begun = performance.now();
  try {
    const {results, proven, quick, stats, interrupted} = await runSolver(resolve(binary), ['solve', '--stdin', '--seconds', String(seconds), '--threads', flags.threads],
      {model: model(q.model), request: JSON.stringify(q.request)});
    // A trade that ran to its end without a build proved that there is none.
    const a = {proven: Object.values(proven).every(Boolean) || !results.length && !interrupted, phases: Object.values(proven), quick, nodes: stats.nodes, seconds,
      wall: (performance.now() - begun) / 1e3, rows: results.map(r => ({label: r.label, cost: r.cost, loss: r.loss, tail: r.tail ?? r.handling,
        pace: r.detailedValues?.[q.request.quick?.stat], config: r.config, tunes: r.tunes}))};
    writeFileSync(file, JSON.stringify(a));
    return a;
  } catch (error) { return {error: String(error.message).slice(0, 200)}; }
}

/** Where a binary's answers are kept. */
function store(binary) {
  const kept = rustScratch(flags.threads === '1' ? 'answers' : `answers-${flags.threads}t`, createHash('sha256').update(readFileSync(binary)).digest('hex').slice(0, 20));
  mkdirSync(kept, {recursive: true});
  return id => join(kept, id + '.json');
}

/** A binary's answers, solved where none is kept. An open one is kept for the time it had. */
async function answers(binary, list) {
  const at = store(binary), out = new Map();
  await pool(list, Number(flags.jobs), async q => {
    const old = existsSync(at(q.id)) ? readJson(at(q.id)) : null;
    out.set(q.id, old && (old.proven || old.seconds >= seconds) ? old : await solve(binary, q, at(q.id), seconds));
  });
  return out;
}

/** Its weapon and mode. */
const gun = q => model(q.model).match(/"weapon_id":"(\d+)","mode":"(\w+)"/).slice(1).join(' ');

/** The goal of a quick question that `row` reaches. */
const goal = (q, row) => row && (q.request.quick.trade ? Math.sqrt(row.loss) * row.pace : row.pace);
function outcome(q, a, b) {
  if (a.error || b.error) return a.error === b.error ? 'open' : 'error';
  const quick = q.request.quick, key = (x, full) => JSON.stringify(x.rows.map(r => [r.label, r.cost, r.loss, r.tail, ...(full ? [r.config, r.tunes] : [])]));
  // Every row is a real build, so it may not beat what the other proved.
  const beats = (x, y) => quick ? goal(q, x.rows[0]) < (y.quick?.none_below ?? 0) * (1 - 1e-9)
    : y.phases[0] && x.rows[0] && x.rows[0].loss < (y.rows[0]?.loss ?? Infinity) && !q.request.objective;
  if (beats(a, b) || beats(b, a)) return 'different';
  if (a.proven && b.proven) {
    if (key(a, true) === key(b, true)) return 'identical';
    const cost = x => x.rows.find(r => r.label === 'Min')?.cost;
    if (quick) return a.rows.length === b.rows.length && cost(a) === cost(b) ? 'tie' : 'different';
    return key(a) === key(b) ? 'tie' : 'different';
  }
  return b.proven ? 'new' : a.proven ? 'lost' : 'open';
}

const control = await answers(flags.control, questions);
const asked = !flags.hard ? questions : questions.filter(q => control.get(q.id).nodes).sort((a, b) => control.get(b.id).wall - control.get(a.id).wall).slice(0, Number(flags.hard));
if (flags.hard) {
  const sides = [flags.control, ...flags.binary.split(',')].map(binary => ({binary, out: new Map(), at: store(binary)}));
  await pool(asked.flatMap(q => sides.map(side => ({q, ...side}))), Number(flags.jobs), async ({q, binary, out, at}) => { out.set(q.id, await solve(binary, q, at(q.id), seconds)); });
  const show = a => a.error ? 'error' : `${a.wall.toFixed(1)}${a.proven ? '' : '+'}/${a.nodes}`;
  console.log(['seconds/nodes (+: open)'.padEnd(37), ...sides.map(s => basename(s.binary, '.exe').padStart(17))].join(' '));
  for (const q of asked) {
    const [a, ...rest] = sides.map(s => s.out.get(q.id)), kinds = new Set(rest.map(b => outcome(q, a, b)));
    console.log([q.id.slice(0, 8), q.kind.padEnd(6), gun(q).padEnd(21), ...[a, ...rest].map(x => show(x).padStart(17)), ['different', 'error'].filter(k => kinds.has(k)).join(' ')].join(' '));
  }
  const done = asked.filter(q => sides.every(s => s.out.get(q.id).proven));
  console.log([`${done.length} proven by all: total s`.padEnd(37), ...sides.map(s => done.reduce((n, q) => n + s.out.get(q.id).wall, 0).toFixed(0).padStart(17))].join(' '));
  console.log(['proven'.padEnd(37), ...sides.map(s => String(asked.filter(q => s.out.get(q.id).proven).length).padStart(17))].join(' '));
  console.log(`${((performance.now() - started) / 1e3).toFixed(0)} s`);
  process.exit();
}
const treatment = await answers(flags.binary, asked);
const counts = {}, both = [];
for (const q of asked) {
  let [a, b] = [control, treatment].map(m => m.get(q.id)), kind = outcome(q, a, b);
  // Near the time limit the machine's load decides, so once more with time to spare.
  if (kind === 'lost') kind = outcome(q, a, b = await solve(flags.binary, q, store(flags.binary)(q.id), 3 * seconds));
  counts[kind] = (counts[kind] ?? 0) + 1;
  if (a.proven && b.proven) both.push([a, b, q]);
  if (['different', 'lost', 'new', 'error'].includes(kind)) {
    console.log(`${kind.padEnd(9)} ${q.id.slice(0, 8)} ${q.kind.padEnd(6)} ${gun(q)} ${kind === 'error' ? a.error ?? b.error : `${a.nodes} nodes ${a.wall.toFixed(1)} s -> ${b.nodes} nodes ${b.wall.toFixed(1)} s`}`);
  }
}
console.log(`${asked.length} questions in ${((performance.now() - started) / 1e3).toFixed(0)} s: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
// No times here: the builds ran one after the other, some answers long ago. --hard times them side by side.
if (both.length) console.log(`nodes where both certified: ${[0, 1].map(i => both.reduce((s, x) => s + x[i].nodes, 0)).join(' -> ')}`);
process.exitCode = counts.different || counts.lost || counts.error ? 1 : 0;
