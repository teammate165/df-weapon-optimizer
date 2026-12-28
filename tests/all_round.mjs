// All-Round (tools/all_round.mjs): the trade, each recoil limit, the Low Recoil fallback and the weapons it leaves out.
//   node tests/all_round.mjs --data <export>/data
import assert from 'node:assert/strict';
import {ALL_ROUND_PRECISION, STEADY_LEVELS} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {QUICK_SWAY} from '../tools/quick_build.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {solveRust} from '../tools/rust_solve.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/all_round.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {weapons, names} = readJson(`${data}/catalog.json`), mode = 'sol';
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const solve = (name, extra = {}, request = {}) => solveRust({weapon: id(name), mode, weights, data, seconds: 60, threads: 8, request: {budget: 1e9, ...request}, ...extra});
// The site's search leaves this part out by default.
const noSilent = {forbidden_item_ids: Object.keys(names).filter(key => names[key] === 'Silent Suppressor')};
for (const [name, base, level] of [['MP5', 'AKM', 0.35], ['Desert Eagle', 'own', 0.55]]) {
  const out = await solve(name, {allRound: true}, noSilent), [row] = out.results;
  assert.equal(out.exit, 0, name);
  assert.deepEqual([out.all_round.base, out.all_round.level, out.results.length], [base, level, 1], name);
  assert(out.all_round.felt <= level, name);
  const {pack} = loadWeapon(data, id(name)), {moveGoal} = out.all_round, stat = 'snapPace', move = moveGoal ? {adsSpeed: moveGoal} : {};
  const got = detailedStatValues(pack, mode, modules.curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, [stat, 'adsSpeed', ...Object.keys(QUICK_SWAY)]);
  for (const [stat, limit] of Object.entries(QUICK_SWAY)) assert(got[stat] <= limit, `${name} ${stat}`);
  if (moveGoal) assert(got.adsSpeed >= moveGoal, `${name} moves ${got.adsSpeed}`);
  assert.equal(row.status, 'certified', name);
  // Ordinary searches agree: the lowest recoil at other speeds is above the limit or no trade over 3% better.
  const goal = Math.sqrt(row.loss) * got[stat], most = row.loss * (level / out.all_round.felt) ** 2;
  for (const share of [0.9, 0.97, 1, 1.05, 1.2]) {
    const pace = got[stat] * share, other = await solve(name, {}, {...noSilent, max_only: true, stat_limits: {...QUICK_SWAY, ...move, [stat]: pace}});
    if (!other.results.length) continue;
    const [{loss, config, tunes}] = other.results;
    const {[stat]: value} = detailedStatValues(pack, mode, modules.curves.o(pack, config, mode), tunes ?? {}, modules, undefined, [stat]);
    assert(loss > most || Math.sqrt(loss) * value >= goal / ALL_ROUND_PRECISION, `${name}: a better trade at pace ${pace}`);
  }
  // And no build steadier by over 1% trades that well, unless this one is under the steady level (0.2%: `STEADY_PRECISION`).
  assert.equal(out.all_round.steadiest, true, name);
  if (out.all_round.felt > STEADY_LEVELS[base]) for (const share of [0.985, 0.95, 0.88]) {
    const felt = Math.sqrt(row.loss) * share, other = await solve(name, {}, {...noSilent, max_only: true, stat_limits: {...QUICK_SWAY, ...move, [stat]: goal / 1.003 / felt}});
    assert(!other.results.length || Math.sqrt(other.results[0].loss) > felt, `${name}: a steadier build at ${share} of its recoil`);
  }
  console.log(`${name}: ${(100 * out.all_round.felt).toFixed(1)}% of ${base}, ${stat} ${got[stat].toFixed(1)}, moves ${got.adsSpeed.toFixed(2)} m/s`);
}
// Detonation: Min and Balanced. No cheaper build meets the limits at stock speed, and All-Round's own pick at other prices is no better value.
{
  const name = 'MP5', budget = weapons.find(w => w.id === id(name)).tier.gunsmithLimit, {pack} = loadWeapon(data, id(name));
  const ask = (budget, extra) => solveRust({weapon: id(name), mode: 'bd', weights, data, seconds: 60, threads: 2, request: {...noSilent, budget, ...extra?.request}, allRound: !extra});
  const goal = row => Math.sqrt(row.loss) * detailedStatValues(pack, 'bd', modules.curves.o(pack, row.config, 'bd'), row.tunes ?? {}, modules, undefined, ['snapPace']).snapPace;
  const out = await ask(budget), {Max: max, Min: min, Balanced: balanced} = Object.fromEntries(out.results.map(row => [row.label, row]));
  assert.deepEqual([out.exit, out.replay_ok, out.all_round.steadiest], [0, true, true]);
  assert(min.cost < balanced.cost && balanced.cost < max.cost);
  const cheaper = await ask(min.cost - 20, {request: {max_only: true, stat_limits: {...QUICK_SWAY, adsSpeed: out.all_round.moveGoal, snapPace: 100}}});
  assert(!cheaper.results.length || cheaper.results[0].loss > max.loss * (0.35 / max.felt) ** 2, 'a cheaper build meets the limits');
  // Picks give up at most 3% of the trade, so each may be that far from the value the solver compared.
  const first = goal(min);
  assert(first / Math.sqrt(min.loss) <= 100, 'Min is slower than the stock weapon');
  const value = (row, g = goal(row)) => first - g - (first - goal(max)) / (max.cost - min.cost) * (row.cost - min.cost);
  const others = await Promise.all([0.2, 0.4, 0.6, 0.8].map(share => ask(20 * Math.round((min.cost + share * (max.cost - min.cost)) / 20))));
  for (const {results: [row]} of others) assert(value(row) <= value(balanced) + 0.06 * first, `better value at ${row.cost}`);
  console.log(`${name} Detonation: ${[max, balanced, min].map(row => `${row.label} ${row.cost} at ${(100 * row.felt).toFixed(1)}%`).join(', ')}`);
}
// No build reaches the last limit: Low Recoil's own result.
const [fallback, low] = [await solve('G18', {allRound: true}), await solve('G18', {quick: true})];
assert.equal(fallback.all_round.level, null);
assert.equal(fallback.exit, 0);
assert.deepEqual(fallback.results.map(row => [row.label, row.config]), low.results.map(row => [row.label, row.config]));
for (const name of ['AWM', 'Compound Bow']) {
  const [out, plain] = [await solve(name, {allRound: true}), await solve(name, {quick: true})];
  assert.deepEqual(out.all_round, {level: null}, name);
  assert.deepEqual(out.results.map(row => [row.label, row.config]), plain.results.map(row => [row.label, row.config]), name);
}
console.log('PASS');
