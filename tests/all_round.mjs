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
