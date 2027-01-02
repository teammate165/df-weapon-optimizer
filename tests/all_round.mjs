// All-Round (tools/all_round.mjs): the trade, each recoil limit, the Low Recoil fallback and the weapons it leaves out.
//   node tests/all_round.mjs --data <export>/data
import assert from 'node:assert/strict';
import {ALL_ROUND_PRECISION, allRoundTries, jumpLimit, STEADY_LEVELS} from '../tools/all_round.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {QUICK_SWAY} from '../tools/quick_build.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {solveRust} from '../tools/rust_solve.mjs';
import {createDifference, MIN_DIFFERENCE} from '../tools/build_difference.mjs';
import {apartBans, bansToward} from './fixtures/apart.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/all_round.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {weapons, names} = readJson(`${data}/catalog.json`), mode = 'sol';
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const solve = (name, extra = {}, request = {}) => solveRust({weapon: id(name), mode, weights, data, seconds: 60, threads: 8, request: {budget: 1e9, ...request}, ...extra});
const level = out => out.all_round.level;
// The climb limit takes the fire rate of the locked parts: the CI-19 fires at 706 RPM, with this gas block at 759.
{
  const {pack} = loadWeapon(data, '18010000038'), resolve = config => modules.curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, ...modules, mode, request: {mode, weights}, resolve});
  const limit = fixed => allRoundTries({pack, mode, scorer, solverRequest: {}, modules, fixed})[0].limits.upwardJump;
  const block = [{slotPath: '2/47', itemId: '13390000002'}];
  assert.equal(limit([]), jumpLimit(scorer.baseline.string_ms));
  assert.equal(limit(block), jumpLimit(scorer.raw(resolve(block), {}).string_ms));
  assert(limit(block) < limit([]), 'a faster gun gets a lower climb limit');
}
// The site's search leaves this part out by default.
const noSilent = {forbidden_item_ids: Object.keys(names).filter(key => names[key] === 'Silent Suppressor')};
for (const [name, base, level] of [['MP5', 'AKM', 0.38], ['Desert Eagle', 'own', 0.55]]) {
  const out = await solve(name, {allRound: true}, noSilent), [row] = out.results;
  assert.equal(out.exit, 0, name);
  assert.deepEqual([out.all_round.base, out.all_round.level, out.results.length], [base, level, name === 'MP5' ? 3 : 1], name);
  if (out.results.length < 3) assert.match(out.alternates_note, /^No other build within these limits differs/);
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
// Operations' alternates. Plain searches with three of Max's main parts banned find none that trades over 3% better; with the bans
// that lead to the alternate itself they find it again: as good a trade, no less recoil at its pace than 1% below it.
await Promise.all(['MP5', 'AKM', 'Vector'].map(async name => {
  const budget = 400000, {pack, shop, prices} = loadWeapon(data, id(name));
  // One thread: more may take another Max within the 3%.
  const [out, alone] = await Promise.all([{}, {max_only: true}].map(more => solve(name, {allRound: true, threads: 1}, {...noSilent, budget, ...more})));
  assert.deepEqual(out.results.map(row => [row.label, row.status, row.replay]), ['Max', 'Alternate 1', 'Alternate 2'].map(label => [label, 'certified', 'identical']), name);
  assert.deepEqual([out.exit, out.all_round.alternates], [0, true], name);
  const [max, first, second] = out.results;
  assert.deepEqual([alone.results.length, alone.results[0].config, alone.results[0].tunes, alone.results[0].loss], [1, max.config, max.tunes, max.loss], `${name}: the alternates changed Max`);
  const difference = createDifference({pack, mode, kernel: modules.kernel, costs: prices}), differs = (row, from) => from.every(other => difference.count(row.config, other.config) >= MIN_DIFFERENCE);
  assert(differs(first, [max]) && differs(second, [max, first]), name);
  const pace = row => detailedStatValues(pack, mode, modules.curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, ['snapPace']).snapPace;
  const goal = row => Math.sqrt(row.loss) * pace(row), move = out.all_round.moveGoal ? {adsSpeed: out.all_round.moveGoal} : {}, most = max.loss * (level(out) / max.felt) ** 2;
  assert(Math.abs(first.trade_versus_max - goal(first) / goal(max)) < 1e-9, name);
  const plain = async (parts, limit) => (await solve(name, {threads: 1, seconds: 20}, {budget, forbidden_item_ids: [...noSilent.forbidden_item_ids, ...parts], max_only: true,
    stat_limits: {...QUICK_SWAY, ...move, snapPace: limit}})).results.filter(row => row.loss <= most);
  const asks = apartBans(pack, difference, max.config).flatMap(parts => [0.95, 1.05].map(share => [parts, pace(first) * share]));
  let next = 0, found = 0;
  await Promise.all(Array.from({length: 4}, async () => { while (next < asks.length) for (const row of await plain(...asks[next++])) {
    if (!differs(row, [max])) continue;
    found++;
    assert(goal(row) >= goal(first) / ALL_ROUND_PRECISION, `${name}: a better first alternate`);
    if (differs(row, [first])) assert(goal(row) >= goal(second) / ALL_ROUND_PRECISION, `${name}: a better second alternate`);
  } }));
  assert(found, name);
  const own = bansToward(pack, difference, max.config, first.config);
  let again = '';
  if (own) for (const row of (await plain(own, pace(first))).filter(row => row.status === 'certified' && differs(row, [max]))) {
    assert(row.loss <= first.loss && row.loss >= first.loss * 0.99 ** 2 / 1.003 ** 2, `${name}: ${row.loss} against ${first.loss}`);
    again = ', found again';
  }
  console.log(`${name}: alternates trade ${[first, second].map(row => row.trade_versus_max.toFixed(3)).join(' and ')} of Max; ${found} plain builds do no better${again}`);
}));
// Stopped or out of time after Max: Max keeps its certificate, the rest says so.
{
  const controller = new AbortController();
  const out = await solve('K416', {allRound: true, signal: controller.signal, threads: 2, onProgress: ({ph}) => ph === 'top' && controller.abort(), progressSeconds: 0.05}, {...noSilent, budget: 400000});
  assert.equal(out.results[0].status, 'certified');
  assert(out.results.length < 3 || out.results.slice(1).some(row => row.status === 'best_found'));
  assert(out.results.slice(1).every(row => row.replay === 'identical'));
  assert.deepEqual([out.exit, out.interrupted, out.all_round.alternates], [2, true, false]);
  if (out.results.length < 3) assert.match(out.alternates_note, /^The search ended before it found/);
  console.log(`K416 stopped: ${out.results.map(row => `${row.label} ${row.status}`).join(', ')}`);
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
  assert(!cheaper.results.length || cheaper.results[0].loss > max.loss * (0.38 / max.felt) ** 2, 'a cheaper build meets the limits');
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
// Bolt actions: no recoil limit, and Detonation keeps its tiers.
for (const [name, mode] of [['AWM', 'sol'], ['M700', 'sol'], ['R93', 'bd'], ['SV-98', 'mp']]) {
  const budget = mode === 'bd' ? weapons.find(w => w.id === id(name)).tier.gunsmithLimit : 1e9;
  const out = await solveRust({weapon: id(name), mode, weights, data, seconds: 60, threads: 8, request: {...noSilent, budget}, allRound: true});
  assert.deepEqual([out.exit, out.replay_ok, out.all_round.base, out.all_round.steadiest], [0, true, 'bolt', true], name);
  assert(out.results.every(row => row.status === 'certified'), name);
  if (mode === 'bd') assert.deepEqual(out.results.map(row => row.label).sort(), ['Balanced', 'Max', 'Min'], name);
  // No AWM build gets down to the 55% of other single-fire guns.
  if (name === 'AWM') assert(out.all_round.felt > 0.55, name);
}
for (const name of ['Compound Bow']) {
  const [out, plain] = [await solve(name, {allRound: true}), await solve(name, {quick: true})];
  assert.deepEqual(out.all_round, {level: null}, name);
  assert.deepEqual(out.results.map(row => [row.label, row.config]), plain.results.map(row => [row.label, row.config]), name);
}
console.log('PASS');
