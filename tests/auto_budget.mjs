// Auto budget in Operations (`auto` of solveAndCheck): Min, Balanced and Max without a price cap, checked by plain searches.
//   node tests/auto_budget.mjs [--data <export>/data]
import assert from 'node:assert/strict';
import {STOCK_PACE} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {solveRust} from '../tools/rust_solve.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/auto_budget.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {weapons} = readJson(`${data}/catalog.json`), mode = 'sol', NO_CAP = 1e7;
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const solve = (name, request, extra) => solveRust({weapon: id(name), mode, weights, data, seconds: 60, threads: 2, request: {budget: NO_CAP, ...request}, ...extra});
const custom = (stat, direction) => ({preset: 'custom', objective: [{stat, direction}]});
const goals = {
  'All-Round': [{}, {allRound: true}],
  'Low Recoil': [{}, {quick: true}],
  'ADS time': [custom('adsTime', 'lower'), {}],
  velocity: [custom('velocity', 'higher'), {}],
};
await Promise.all(['M250', 'MP5'].flatMap(name => Object.entries(goals).map(async ([goal, [request, extra]]) => {
  const about = `${name} ${goal}`, out = await solve(name, request, {...extra, auto: true});
  const {Max: max, Min: min, Balanced: balanced} = Object.fromEntries(out.results.map(row => [row.label, row]));
  assert.deepEqual([out.exit, out.replay_ok, out.auto_budget], [0, true, true], about);
  assert(out.results.every(row => row.status === 'certified') && max, about);
  assert.equal(out.results.some(row => /Alternate|Quick/.test(row.label)), false, about);
  if (min) assert(min.cost < max.cost, about);
  if (balanced) assert(min.cost < balanced.cost && balanced.cost < max.cost, about);
  assert.equal(Boolean(out.auto_note), !balanced, about);
  const {pack} = loadWeapon(data, id(name)), pace = row => detailedStatValues(pack, mode, modules.curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, ['snapPace']).snapPace;
  const trade = row => Math.sqrt(row.loss) * pace(row);
  if (goal === 'All-Round') {
    assert.equal(out.all_round.steadiest, true, about); // Min's and Balanced's: Max is the cheapest, not the steadiest
    // The same preset with and without Max's money.
    const [best, less] = await Promise.all([NO_CAP, max.cost - 1].map(budget => solve(name, {budget, max_only: true}, {allRound: true})));
    assert(trade(max) <= trade(best.results[0]) * 1.03 * (1 + 1e-9), `${about}: Max trades too badly`);
    // Each search proves its own trade to 1% and may give up 3% for steadiness.
    if (less.all_round.level) assert(trade(less.results[0]) >= trade(best.results[0]) / 1.03 * 1.0177, `${about}: a cheaper Max`);
    if (min) assert(pace(min) <= STOCK_PACE, `${about}: a slow Min`);
  } else {
    const limits = goal === 'Low Recoil' ? {...request, stat_limits: out.stat_limits} : request, best = (await solve(name, {...request, max_only: true})).results[0];
    const most = goal === 'velocity' ? best.loss * 0.97 + 6 : best.loss * (goal === 'Low Recoil' ? 1.03 ** 2 : 1.03);
    assert(max.loss <= most, `${about}: Max is too far from the best`);
    const less = (await solve(name, {...limits, budget: max.cost - 1, max_only: true})).results[0];
    assert(!less || less.loss > most, `${about}: a cheaper Max`);
    if (min) {
      const good = 100 - 0.6 * (100 - max.loss), under = (await solve(name, {...limits, budget: min.cost - 1, max_only: true})).results[0];
      assert(min.loss <= good && (!under || under.loss > good), `${about}: Min`);
    }
  }
  console.log(`${about}: ${out.results.map(row => `${row.label} ${row.cost}`).join(', ')}${out.auto_note ? ` (${out.auto_note})` : ''}`);
})));
// Nothing fits.
for (const extra of [{allRound: true}, {quick: true}, {}]) {
  const out = await solve('MP5', {...(!extra.allRound && !extra.quick && custom('adsTime', 'lower')), stat_limits: {velocity: 5000}}, {...extra, auto: true});
  assert.deepEqual([out.results.length, out.search_complete], [0, true], JSON.stringify(extra));
}
// Out of time at once, and stopped once Max is proven: no row claims more than was shown.
{
  const out = await solve('M4A1', {}, {quick: true, auto: true, seconds: 0.3});
  assert.notEqual(out.exit, 0);
  assert(out.results.every(row => row.replay === 'identical') && out.results.some(row => row.status === 'best_found') || !out.results.length);
  const controller = new AbortController();
  const stopped = await solve('M4A1', {}, {quick: true, auto: true, signal: controller.signal, progressSeconds: 0.05, onProgress: ({ph}) => ph === 'min' && controller.abort()});
  assert.deepEqual([stopped.results[0].label, stopped.results[0].status, stopped.exit], ['Max', 'certified', 2]);
  assert.equal(stopped.auto_note, 'The search ended before every build was found.');
}
// Twin layouts share what their tunings cost, so `split_sliders` must too: it got 100 tests each time here, and the proof took 5.5 million bounds.
{
  const fixed = [{slotPath: '2', itemId: '13020000512'}]; // G3 Platform Marksman Barrel Combo
  const out = await solve('G3 Battle Rifle', {config: fixed, fixed, forbidden_item_ids: ['13130000169']}, {allRound: true, auto: true, threads: 1});
  console.log(`G3 twins: ${out.stats.tune_bounds} tuning bounds, ${out.stats.elapsed_ms} ms`);
  assert.equal(out.exit, 0);
  assert(out.stats.tune_bounds < 1e6, `G3 twins: ${out.stats.tune_bounds} tuning bounds`);
}
// Min's cheapest search cuts slider ranges too: without that the RM277 spent 60 s on tunings at the edge of the limits.
{
  const out = await solve('RM277 Assault Rifle', {forbidden_item_ids: ['13130000169']}, {allRound: true, auto: true, threads: 1});
  console.log(`RM277: ${out.stats.tune_bounds} tuning bounds, ${out.stats.elapsed_ms} ms`);
  assert.equal(out.exit, 0);
  assert(out.stats.tune_bounds < 5e6, `RM277: ${out.stats.tune_bounds} tuning bounds`);
}
