// Differential check of two Rust solver builds over a grid of requests: weapons × modes × weight sets.
// Catches what a fixed benchmark misses: a certificate that changes, a case the change stops certifying, a case
// only the new build closes (a stall fixed), across request shapes nobody benchmarked.
//
//   node tools/diff_rust.mjs --control <exe> [--binary <exe>] [--data <export>/data]
//        [--weapons <id,id>|bench|all] [--modes bd,sol,mp] [--weights default,pattern,camera,kick,...]
//        [--quick] [--limits adsTime:-4%,adsTime:-10%] [--seconds 30] [--concurrency 4] [--threads <all>] [--out <summary.json>]
//
// --threads is the most solver threads used at once, all cases together: lower it when sharing the machine.
// --control is the build before the change (copy it to .scratch/rust/control-<sha>.exe before rebuilding);
// --binary defaults to solver/target/release. --weapons bench (default) takes the benchmark file's weapons; all
// takes every weapon in the export except the Compound Bow (no recoil). Weight sets by name:
//   default (the builder's, builder/optimizer_weights.mjs), pattern, camera, kick (one term alone), pattern+camera,
//   camera+kick, pattern+kick {.5,0,.5}, even
// or an inline JSON object. --objectives replaces the weight sets with Custom priority lists (Max only): grid (the
// 17-list Custom grid below), names such as hipMaxSpread:lower>adsTime:lower, or an inline JSON list. Each case runs both builds with --seconds as the cutoff; every witness is replayed in
// JavaScript (tools/rust_solve.mjs), so a replay mismatch is an error, not a difference.
// --limits adds each case again under each stat limit, set relative to that stat on the case's unlimited best Max (an
// ADS time limit 4% below it binds). Bounds that only run under stat limits are untested without it.
// --quick runs the site's whole search: Max, then Quick and (Operations) its alternates; defaults to --modes sol and the
// builder's weights. Two certified Quick builds may differ within QUICK_PRECISION, which counts as a tie; a build quicker
// than the other solver's certified Quick allows is a different.
//
// Outcomes per case: identical (both certified, same certificates), tie (same cost, loss and Handling per
// category but another build or tune: an equally optimal witness, e.g. a tune that writes nothing the weights read;
// worth a look only if the change was meant to keep tie-breaking), different (a certified value differs, or
// one build's Best found Max beats the other's certified Max: a bug in one of the builds), new (only the treatment certified: a stall fixed), lost (only the control
// certified: a regression. Each lost case is run again alone, on every thread at 3× --seconds, and takes that outcome;
// one still lost is real), open (neither certified within the cutoff, or no build found to set the case's limit from), error (prints the solver's last stderr lines).
// Exit codes: 0 = no different, lost or error; 1 otherwise.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {cpus} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {detailedStatValues} from './detailed_stat_values.mjs';
import {QUICK_PRECISION} from './quick_build.mjs';
import {DEFAULT_BINARY, solveRust} from './rust_solve.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO, warnIfCpuBusy} from './proof_cli.mjs';
import {SHARED_SUPPRESSORS} from './timed_recoil.mjs';

const usage = `node tools/diff_rust.mjs --control <exe> [--binary <exe>] [--data <dir>] [--weapons <ids>|bench|all]
  [--modes bd] [--weights default,pattern,camera,kick | --objectives grid|<name,...>|'<json list>'] [--seconds 30]
  [--quick] [--limits adsTime:-4%,...] [--concurrency 4] [--threads <all>] [--out <json>]`;
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['quick'], defaults: {control: undefined, binary: DEFAULT_BINARY,
  data: undefined, weapons: 'bench', modes: undefined, weights: undefined, seconds: '30',
  concurrency: '4', threads: String(cpus().length), out: undefined, objectives: undefined, limits: undefined}});
if (!flags.control) fail('Missing --control <exe>', usage);
if (flags.quick && flags.objectives) fail('--quick is for Low Recoil, not --objectives', usage);
flags.modes ??= flags.quick ? 'sol' : 'bd';
flags.weights ??= flags.quick ? 'default' : 'default,pattern,camera,kick';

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

const limitSets = (flags.limits?.split(',') ?? []).map(text => {
  const [, stat, percent] = text.match(/^(\w+):([+-]?[\d.]+)%$/) ?? fail(`--limits: ${text} is not <stat>:<percent>%`, usage);
  return {text, stat, factor: 1 + Number(percent) / 100};
});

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
/** The certified values alone (label, cost, loss, Handling), bit for bit; with --quick only Max's, the rest hold within a precision. */
const values = key => JSON.stringify(JSON.parse(key).slice(0, flags.quick ? 1 : undefined).map(row => row.slice(0, 4)));

/** What --quick compares: Max's certificate (the cap both solvers worked under) and the pace of Quick, or of Max without one. */
async function quickFacts(out, {weapon, mode}) {
  const max = out.results[0], row = out.results.find(r => r.label === 'Quick') ?? max;
  if (!max) return null;
  const {modules} = await loadRuntime(), {pack} = loadWeapon(flags.data, weapon);
  return {proven: out.quick_proven.quick, max: max.status === 'certified' ? certificate({results: [max]}) : null,
    pace: detailedStatValues(pack, mode, modules.curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, ['aimPace']).aimPace};
}

const total = Math.max(1, Number(flags.threads) || fail('--threads must be a number', usage));
const concurrency = Math.min(total, Math.max(1, Number(flags.concurrency))), threads = Math.floor(total / concurrency);
const seconds = Number(flags.seconds);
const banned = {forbidden_item_ids: SHARED_SUPPRESSORS};
const unlimited = weaponList().flatMap(weapon => flags.modes.split(',').flatMap(mode => objectiveSets
  ? objectiveSets.map(([set, objective]) => ({weapon, mode, set, request: {preset: 'custom', objective, max_only: true, ...banned}}))
  : weightSets.map(([set, weights]) => ({weapon, mode, set, request: {weights, ...banned}}))));
const cases = unlimited.flatMap(c => [c, ...limitSets.map(limit => ({...c, set: `${c.set} ${limit.text}`, limit, base: c}))]);

/** The case's request; a relative limit is resolved once per unlimited case, from the new build's best Max. */
const bests = new Map();
async function limited({request, limit, base}) {
  if (!limit) return request;
  if (!bests.has(base)) {
    bests.set(base, (async () => {
      const {weapon, mode} = base, {modules} = await loadRuntime(), {pack} = loadWeapon(flags.data, weapon);
      const best = (await solveRust({weapon, mode, weights: request.weights, request: {...request, max_only: true}, seconds,
        binary: resolve(flags.binary), data: flags.data, threads})).results[0];
      if (!best) return null;
      return id => detailedStatValues(pack, mode, modules.curves.o(pack, best.config, mode), best.tunes, modules, undefined, [id])[id];
    })());
  }
  const read = await bests.get(base);
  if (!read) return null;
  const value = read(limit.stat);
  if (!Number.isFinite(value)) throw new Error(`no ${limit.stat} value on the unlimited best build`);
  return {...request, stat_limits: {[limit.stat]: Math.round(value * limit.factor * 1e4) / 1e4}};
}

async function side(c, binary, seconds, threads) {
  const started = performance.now();
  try {
    const out = await solveRust({weapon: c.weapon, mode: c.mode, weights: c.request.weights, request: c.request, seconds, binary,
      data: flags.data, threads, quick: Boolean(flags.quick)});
    const wall_s = (performance.now() - started) / 1e3, proven = out.quick_proven;
    const exit = out.exit === 0 && proven && !(proven.quick && (c.mode !== 'sol' || proven.alternates)) ? 2 : out.exit;
    return {exit, wall_s, nodes: out.stats.nodes, ...(flags.quick && out.exit !== 1 ? {quick: await quickFacts(out, c)} : {}),
      certificate: exit === 0 ? certificate(out) : null, max: {proven: out.exit === 0 || out.results[0]?.status === 'certified',
        loss: out.results[0]?.loss ?? Infinity}};
  } catch (error) {
    // Every case would fail the same way.
    const schema = String(error.message).match(/unknown model schema Some\((\d+)\); this solver reads schema (\d+)/);
    if (schema) fail(`${binary} reads model schema ${schema[2]}, but this checkout writes ${schema[1]}. If the newer schema only adds ` +
      `fields (git log -p solver/rust/src/model.rs), check out the control's commit in a worktree, set SCHEMA = ${schema[1]} there, ` +
      'rebuild and pass that binary: the solver ignores unknown fields. Otherwise the two cannot be compared here.');
    return {exit: 1, wall_s: (performance.now() - started) / 1e3, error: String(error.message ?? error).slice(0, 300)};
  }
}

function outcome(control, treatment) {
  if (control.exit === 1 || treatment.exit === 1) return 'error';
  // Every row replays, so a real build better than a certified Max, or quicker than a certified Quick allows, disproves that certificate.
  const beaten = (a, b) => a.max.proven && b.max.loss < a.max.loss
    || a.quick?.proven && a.quick.max === b.quick?.max && b.quick.pace < a.quick.pace / QUICK_PRECISION * (1 - 1e-9);
  if (beaten(control, treatment) || beaten(treatment, control)) return 'different';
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
    let request, control, treatment;
    try {
      request = await limited(c);
      if (request) {
        control = await side({...c, request}, resolve(flags.control), seconds, threads);
        treatment = await side({...c, request}, resolve(flags.binary), seconds, threads);
      } else {
        control = treatment = {exit: 2, wall_s: 0, max: {}, error: `not run: no unlimited build in ${seconds} s to set the limit from`};
      }
    } catch (error) {
      control = treatment = {exit: 1, wall_s: 0, error: `limit: ${error.message}`.slice(0, 300)};
    }
    const row = {weapon: c.weapon, mode: c.mode, set: c.set, request, outcome: outcome(control, treatment), control, treatment};
    rows.push(row);
    if (row.outcome !== 'identical') {
      console.log(`${row.outcome.padEnd(9)} ${c.weapon} ${c.mode} ${c.set}: control ${control.wall_s.toFixed(1)} s` +
        ` (exit ${control.exit}), treatment ${treatment.wall_s.toFixed(1)} s (exit ${treatment.exit})` +
        (control.error || treatment.error ? ` ${control.error ?? treatment.error}` : ''));
    }
  }
}));

// A case near the cutoff can be lost to machine load alone.
for (const row of rows.filter(r => r.outcome === 'lost')) {
  const sides = [];
  for (const binary of [flags.control, flags.binary]) sides.push(await side(row, resolve(binary), 3 * seconds, total));
  [row.control, row.treatment] = sides;
  row.outcome = outcome(...sides);
  console.log(`rerun alone: ${row.outcome} ${row.weapon} ${row.mode} ${row.set}: control ${sides[0].wall_s.toFixed(1)} s, treatment ${sides[1].wall_s.toFixed(1)} s`);
}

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
