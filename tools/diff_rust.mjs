// Differential check of two Rust solver builds over a grid of requests: weapons × modes × weight sets.
// Catches what a fixed benchmark misses: a certificate that changes, a case the change stops certifying, a case
// only the new build closes (a stall fixed), across request shapes nobody benchmarked.
//
//   node tools/diff_rust.mjs --control <exe> [--binary <exe>] [--data <export>/data]
//        [--weapons <id,id>|bench|all] [--modes bd,sol,mp] [--weights default,pattern,camera,kick,...]
//        [--seconds 30] [--concurrency 4] [--out <summary.json>]
//
// --control is the build before the change (copy it to .scratch/rust/control-<sha>.exe before rebuilding);
// --binary defaults to solver/target/release. --weapons bench (default) takes the benchmark file's weapons; all
// takes every weapon in the export except the Compound Bow (no recoil). Weight sets by name:
//   default (the builder's, builder/optimizer_weights.mjs), pattern, camera, kick (one term alone), pattern+camera,
//   camera+kick, pattern+kick {.5,0,.5}, even
// or an inline JSON object. --objectives replaces the weight sets with Custom priority lists (Max only): grid (the
// 17-list Custom grid below), names such as hipMaxSpread:lower>adsTime:lower, or an inline JSON list. Each case runs both builds with --seconds as the cutoff; every witness is replayed in
// JavaScript (tools/rust_solve.mjs), so a replay mismatch is an error, not a difference.
//
// Outcomes per case: identical (both certified, same certificates), tie (same cost, loss and Handling per
// category but another build or tune: an equally optimal witness, e.g. a tune that writes nothing the weights read;
// worth a look only if the change was meant to keep tie-breaking), different (a certified value differs: a bug in
// one of the builds), new (only the treatment certified: a stall fixed), lost (only the control
// certified: a regression; rerun it alone at a longer --seconds to tell a slowdown from a lost proof), open (neither
// certified within the cutoff), error (prints the solver's last stderr lines).
// Exit codes: 0 = no different, lost or error; 1 otherwise.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {cpus} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {DEFAULT_BINARY, solveRust} from './rust_solve.mjs';
import {DEFAULT_DATA, fail, parseFlags, readJson, REPO, warnIfCpuBusy} from './proof_cli.mjs';

const usage = `node tools/diff_rust.mjs --control <exe> [--binary <exe>] [--data <dir>] [--weapons <ids>|bench|all]
  [--modes bd] [--weights default,pattern,camera,kick | --objectives grid|<name,...>|'<json list>'] [--seconds 30]
  [--concurrency 4] [--out <json>]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {control: undefined, binary: DEFAULT_BINARY,
  data: undefined, weapons: 'bench', modes: 'bd', weights: 'default,pattern,camera,kick', seconds: '30',
  concurrency: '4', out: undefined, objectives: undefined}});
if (!flags.control) fail('Missing --control <exe>', usage);

const SETS = {
  default: {...defaultRecoilWeights},
  pattern: {pattern: 1, camera: 0, kick: 0},
  camera: {pattern: 0, camera: 1, kick: 0},
  kick: {pattern: 0, camera: 0, kick: 1},
  'pattern+camera': {pattern: 0.5, camera: 0.5, kick: 0},
  'camera+kick': {pattern: 0, camera: 0.5, kick: 0.5},
  'pattern+kick': {pattern: 0.5, camera: 0, kick: 0.5},
  even: {pattern: 1 / 3, camera: 1 / 3, kick: 1 / 3},
};
const weightSets = flags.weights.startsWith('{') ? [['inline', JSON.parse(flags.weights)]]
  : flags.weights.split(',').map(name => [name, SETS[name] ?? fail(`Unknown weight set ${name}; known: ${Object.keys(SETS).join(', ')}`)]);

// Custom priority lists (Max only), in place of weight sets. grid: 8 single entries, each also with an ADS-time
// tie-break, plus [ADS time, perceived recoil] (the 2026-12-21 Custom grid). A name is `stat:direction`, `>`-joined.
const SINGLES = ['vertical:lower', 'horizontal:higher', 'gunKickHorizontal:lower', 'fireRate:lower', 'hipMaxSpread:lower',
  'adsCameraShakeVertical:lower', 'adsSpeed:higher', 'perceivedRecoil:lower'];
const parseList = name => name.split('>').map(e => { const [stat, direction = 'lower'] = e.split(':'); return {stat, direction}; });
const objectiveSets = flags.objectives === undefined ? null
  : flags.objectives.startsWith('[') ? [['inline', JSON.parse(flags.objectives)]]
  : (flags.objectives === 'grid' ? [...SINGLES.flatMap(n => [n, n + '>adsTime:lower']), 'adsTime:lower>perceivedRecoil:lower']
    : flags.objectives.split(',')).map(name => [name, parseList(name)]);

function weaponList() {
  if (flags.weapons === 'bench') {
    return [...new Set(readJson(join(REPO, 'data/rust_benchmarks.json')).cases.map(c => c.weapon))];
  }
  if (flags.weapons === 'all') {
    const data = resolve(flags.data ?? DEFAULT_DATA);
    // The Compound Bow has no recoil to optimize; sweeps exclude it the same way (category, not id).
    return readJson(join(data, 'catalog.json')).weapons.filter(w => !/\bbow\b/i.test(w.name)).map(w => w.id);
  }
  return flags.weapons.split(',');
}

const certificate = out => JSON.stringify(out.results.map(({label, cost, loss, handling, tail, config, tunes}) =>
  [label, cost, loss, tail ?? handling, (config ?? []).map(m => m.slotPath + '=' + m.itemId).sort().join(','), tunes ?? {}]));
/** The certified values alone (label, cost, loss, Handling), bit for bit. */
const values = key => JSON.stringify(JSON.parse(key).map(row => row.slice(0, 4)));

const concurrency = Math.max(1, Number(flags.concurrency));
const threads = Math.max(1, Math.floor(cpus().length / concurrency));
const seconds = Number(flags.seconds);
const cases = weaponList().flatMap(weapon => flags.modes.split(',').flatMap(mode => objectiveSets
  ? objectiveSets.map(([set, objective]) => ({weapon, mode, set, request: {preset: 'custom', objective, max_only: true}}))
  : weightSets.map(([set, weights]) => ({weapon, mode, set, weights}))));

async function side(c, binary) {
  const started = performance.now();
  try {
    const out = await solveRust({weapon: c.weapon, mode: c.mode, ...(c.weights ? {weights: c.weights} : {request: c.request}), seconds, binary,
      data: flags.data, threads});
    return {exit: out.exit, wall_s: (performance.now() - started) / 1e3, nodes: out.stats.nodes,
      certificate: out.exit === 0 ? certificate(out) : null};
  } catch (error) {
    return {exit: 1, wall_s: (performance.now() - started) / 1e3, error: String(error.message ?? error).slice(0, 300)};
  }
}

function outcome(control, treatment) {
  if (control.exit === 1 || treatment.exit === 1) return 'error';
  if (control.exit === 0 && treatment.exit === 0) {
    if (control.certificate === treatment.certificate) return 'identical';
    return values(control.certificate) === values(treatment.certificate) ? 'tie' : 'different';
  }
  if (treatment.exit === 0) return 'new';
  if (control.exit === 0) return 'lost';
  return 'open';
}

const rows = [];
let next = 0;
const started = performance.now();
await warnIfCpuBusy('the diff');
await Promise.all(Array.from({length: Math.min(concurrency, cases.length)}, async () => {
  while (next < cases.length) {
    const c = cases[next++];
    // Control and treatment run back to back in one slot, so both see the same machine load.
    const control = await side(c, resolve(flags.control));
    const treatment = await side(c, resolve(flags.binary));
    const row = {...c, outcome: outcome(control, treatment), control, treatment};
    rows.push(row);
    if (row.outcome !== 'identical') {
      console.log(`${row.outcome.padEnd(9)} ${c.weapon} ${c.mode} ${c.set}: control ${control.wall_s.toFixed(1)} s` +
        ` (exit ${control.exit}), treatment ${treatment.wall_s.toFixed(1)} s (exit ${treatment.exit})` +
        (control.error || treatment.error ? ` ${control.error ?? treatment.error}` : ''));
    }
  }
}));

const counts = Object.fromEntries(['identical', 'tie', 'different', 'new', 'lost', 'open', 'error'].map(k => [k, rows.filter(r => r.outcome === k).length]));
const both = rows.filter(r => r.outcome === 'identical' || r.outcome === 'tie');
const ratio = both.length ? both.reduce((sum, r) => sum + Math.log(r.treatment.wall_s / r.control.wall_s), 0) / both.length : 0;
const out = resolve(flags.out ?? join(REPO, '.scratch/rust/diff', `diff-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}.json`));
mkdirSync(dirname(out), {recursive: true});
writeFileSync(out, JSON.stringify({control: resolve(flags.control), binary: resolve(flags.binary), seconds, threads,
  counts, cases: rows}, null, 2));
console.log(`${rows.length} cases in ${((performance.now() - started) / 1e3).toFixed(0)} s: ` +
  Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ') +
  (both.length ? `; both-certified wall time ×${Math.exp(ratio).toFixed(2)} (geometric mean, treatment / control)` : '') +
  `\nsummary ${out}`);
process.exitCode = counts.different || counts.lost || counts.error ? 1 : 0;
