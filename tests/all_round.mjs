// All-Round (tools/all_round.mjs): each recoil limit, the Low Recoil fallback and the weapons it leaves out.
//   node tests/all_round.mjs --data <export>/data
import assert from 'node:assert/strict';
import {ALL_ROUND_PRECISION} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {QUICK_SWAY} from '../tools/quick_build.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {solveRust} from '../tools/rust_solve.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/all_round.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {weapons, names} = readJson(`${data}/catalog.json`), mode = 'sol';
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const solve = (name, extra = {}, request = {}) => solveRust({weapon: id(name), mode, weights, data, seconds: 60, threads: 8, request: {budget: 1e9, ...request}, ...extra});
// The site's search leaves this part out by default; with it the AKM reaches 30%.
const noSilent = {forbidden_item_ids: Object.keys(names).filter(key => names[key] === 'Silent Suppressor')};
for (const [name, base, level] of [['MP5', 'AKM', 0.30], ['AKM', 'AKM', 0.35], ['Desert Eagle', 'own', 0.55]]) {
  const out = await solve(name, {allRound: true}, noSilent), [row] = out.results;
  assert.equal(out.exit, 0, name);
  assert.deepEqual([out.all_round.base, out.all_round.level, out.results.length], [base, level, 1], name);
  assert(out.all_round.felt <= level, name);
  const {pack} = loadWeapon(data, id(name));
  const got = detailedStatValues(pack, mode, modules.curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, ['snapPace', ...Object.keys(QUICK_SWAY)]);
  for (const [stat, limit] of Object.entries(QUICK_SWAY)) assert(got[stat] <= limit, `${name} ${stat}`);
  // An ordinary search agrees: over 3% faster, the lowest recoil is above the limit.
  const faster = await solve(name, {}, {...noSilent, max_only: true, stat_limits: {...QUICK_SWAY, snapPace: got.snapPace / ALL_ROUND_PRECISION}});
  assert.equal(faster.exit === 0 || !faster.results.length, true, name);
  if (faster.results.length) assert(faster.results[0].loss > row.loss * (level / out.all_round.felt) ** 2, `${name}: a build over 3% faster fits`);
  console.log(`${name}: ${(100 * out.all_round.felt).toFixed(1)}% of ${base}, pace ${got.snapPace.toFixed(1)}`);
}
// No build reaches the last limit: Low Recoil's own result.
const [fallback, low] = [await solve('G18', {allRound: true}), await solve('G18', {quick: true})];
assert.equal(fallback.all_round.level, null);
assert.equal(fallback.exit, 0);
assert.deepEqual(fallback.results.map(row => [row.label, row.config]), low.results.map(row => [row.label, row.config]));
for (const name of ['AWM', 'Compound Bow']) await assert.rejects(solve(name, {allRound: true}), /leaves out/);
console.log('PASS');
