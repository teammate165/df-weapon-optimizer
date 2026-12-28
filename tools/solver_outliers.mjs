// Which guns are suspiciously slow for the solver, and which rule makes them so. A gun can prove in time and still hide a loose
// bound: the M16A4 in Detonation took 80,000 nodes, 85 times the median, until its attachment budget was bounded in whole parts.
//   node tools/solver_outliers.mjs [--modes bd,sol,mp] [--cases <sweep case>[,...]] [--top 12] [--seconds 30] [--jobs 16] [--binary <solver>] [--data <export>/data]
//
// All-Round on every sweep case, one thread each. The slowest --top then run again with one rule taken away at a time. A rule
// whose removal makes a gun easy is the first place to look; it is a hint, not proof, as the best build moves too. It cannot
// show what slows every gun alike, or only two rules together. Knocked-out runs answer another question: never use their builds.
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {exportModel} from './export_rust_model.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';
import {prepareSolve, solveAndCheck} from './rust_core.mjs';
import {DEFAULT_BINARY, runSolver} from './rust_solve.mjs';

const usage = 'node tools/solver_outliers.mjs [--modes bd,sol,mp] [--cases <sweep case>[,...]] [--top 12] [--seconds 30] [--jobs 16] [--binary <exe>] [--data <dir>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {modes: 'bd,sol,mp', cases: undefined, top: '12', seconds: '30', jobs: '16', binary: DEFAULT_BINARY, data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), seconds = Number(flags.seconds);
const wanted = flags.cases?.split(',');
const cases = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.data, '--modes', flags.modes], {encoding: 'utf8', maxBuffer: 1 << 28}).stdout)
  .filter(x => !wanted || wanted.includes(x.case));
if (!cases.length) fail('No such sweep case', usage);

const without = (limits, ...ids) => Object.fromEntries(Object.entries(limits).filter(([id]) => !ids.includes(id)));
/** Rule: [model, request] without it, or null when this gun has none. */
const RULES = {
  // The model holds it twice: as a number and as a constraint.
  budget: (model, ask) => model.mode === 'mp' ? null : [{...model, mounts: {...model.mounts, budget: 1e9,
    constraints: model.mounts.constraints.filter(c => !c.name.startsWith('attachment_budget'))}}, ask],
  sway: (model, ask) => [model, {...ask, stat_limits: without(ask.stat_limits, 'breath', 'movementSway')}],
  movement: (model, ask) => ask.stat_limits.adsSpeed === undefined ? null : [model, {...ask, stat_limits: without(ask.stat_limits, 'adsSpeed')}],
  'recoil cap': (model, ask) => [model, {...ask, recoil_max: ask.recoil_max * 100}],
  sliders: (model, ask) => [{...model, controls: Object.fromEntries(Object.entries(model.controls).map(([key, list]) => [key, list.map(c => c.grid.includes(c.default_value) ? {...c, grid: [c.default_value]} : c)]))}, ask],
  'tie-break': (model, {quick: {steady, ...quick}, ...ask}) => [model, {...ask, quick}],
};

async function solve(model, ask, left = seconds) {
  const started = performance.now();
  const out = await runSolver(flags.binary, ['solve', '--stdin', '--seconds', String(left), '--threads', '1'], {model: JSON.stringify(model), request: JSON.stringify(ask)});
  const open = out.stopped || !out.quick?.none_below && !out.results.length || out.quick?.steadiest === false;
  return {out, run: {seconds: (performance.now() - started) / 1e3, nodes: out.stats.nodes, open}};
}

async function baseline(entry) {
  const {config: _, ...base} = entry.request, request = {...base, max_only: true}, {mode} = entry;
  const {pack} = loadWeapon(flags.data, entry.id), {model, shop, prices} = await exportModel({weapon: entry.id, mode, data: flags.data, request});
  let last;
  try {
    await solveAndCheck({allRound: true, seconds, pack, mode, weights, modules, shop, prices, ...prepareSolve({pack, mode, weights, request, modules}),
      solve: async (ask, left) => { const {out, run} = await solve(model, ask, left); last = {...entry, model, ask, ...run}; return out; }});
  } catch (error) { if (!/^All-Round leaves out/.test(error.message)) throw error; }
  return last;
}

async function pool(items, work) {
  const queue = [...items.entries()], out = [];
  await Promise.all(Array.from({length: Number(flags.jobs)}, async () => { for (let next; next = queue.shift();) out[next[0]] = await work(next[1]); }));
  return out;
}

// Low Recoil, where no All-Round build exists, is another search.
const rows = (await pool(cases, baseline)).filter(row => row?.ask.quick?.trade);
const median = Object.fromEntries([...new Set(rows.map(r => r.mode))].map(mode => {
  const nodes = rows.filter(r => r.mode === mode).map(r => r.nodes).sort((a, b) => a - b);
  return [mode, nodes[nodes.length >> 1]];
}));
rows.sort((a, b) => b.seconds - a.seconds);
const total = rows.reduce((sum, r) => sum + r.seconds, 0), slow = rows.slice(0, Number(flags.top));
console.log(`${rows.length} cases, ${total.toFixed(0)} s, ${rows.filter(r => r.open).length} open; median nodes ${JSON.stringify(median)}; the slowest ${slow.length} take ${(100 * slow.reduce((s, r) => s + r.seconds, 0) / total).toFixed(0)}% of the time`);
const jobs = slow.flatMap(row => Object.keys(RULES).map(rule => ({row, rule})));
const runs = await pool(jobs, async ({row, rule}) => { const asked = RULES[rule](row.model, row.ask); return asked && (await solve(...asked)).run; });
const cell = run => run ? `${run.open ? '>' : ''}${run.seconds.toFixed(1)}` : '-';
console.log(`\n| Gun | Mode | Nodes (× median) | Seconds | ${Object.keys(RULES).map(r => `no ${r}`).join(' | ')} |\n|---|---|---:|---:|${'---:|'.repeat(Object.keys(RULES).length)}`);
for (const [i, row] of slow.entries()) {
  const own = Object.keys(RULES).map((_, k) => runs[i * Object.keys(RULES).length + k]);
  console.log(`| ${row.weapon} | ${row.mode} | ${row.nodes} (${(row.nodes / Math.max(1, median[row.mode])).toFixed(0)}) | ${cell(row)} | ${own.map(r => r && !r.open && r.seconds < row.seconds / 2 ? `**${cell(r)}**` : cell(r)).join(' | ')} |`);
}
