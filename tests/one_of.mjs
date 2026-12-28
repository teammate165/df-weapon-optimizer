// The `one_of` request rule: every build mounts at least one of the listed parts. The certified results equal the best
// of the searches that lock each listed part in turn; Coordinate passes obey it; an impossible list has no build.
//   node tests/one_of.mjs --data <export>/data [--weapon AKM] [--threads 2]
import assert from 'node:assert/strict';
import {replayOrdinaryBuild} from '../tools/coordinate_cross_check.mjs';
import {generate} from '../tools/optimizer_engine.mjs';
import {isSuppressor} from '../tools/optimizer_mounts.mjs';
import {policy} from '../tools/optimizer_policy.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {ALL_ROUND_PRECISION} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {solveRust} from '../tools/rust_solve.mjs';
import {compileMounts} from '../tools/scip_mount_model.mjs';

const {flags: {data, threads, weapon: only}} = parseFlags(process.argv.slice(2), {usage: 'node tests/one_of.mjs [--data <export>/data] [--weapon <name>] [--threads 8]', defaults: {data: DEFAULT_DATA, threads: '8', weapon: undefined}});
const {modules} = await loadRuntime(), {curves, kernel} = modules, {weapons, names} = readJson(`${data}/catalog.json`);
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const noSilent = Object.keys(names).filter(key => names[key] === 'Silent Suppressor');

for (const one_of of [[], 'x', [1], [''], null, {}]) assert.throws(() => policy({one_of}), /one_of/, JSON.stringify(one_of));

const cases = [['QBZ95-1', 'bd', 30], ['AKS-74', 'bd', 30], ['AKM', 'sol', 30], ['CAR-15', 'bd', 60]].filter(([name]) => !only || name === only);
assert(cases.length, `No case for ${only}`);
for (const [name, mode, size] of cases) {
  const weapon = id(name), {pack, shop, prices} = loadWeapon(data, weapon), input = {pack, shop, prices};
  const budget = mode === 'bd' ? shop.weapons[weapon].gunsmithLimit : 1e9, base = {budget, forbidden_item_ids: noSilent};
  const solve = (request, allRound = false) => solveRust({weapon, mode, weights, data, seconds: 60, threads: Number(threads), allRound, request: {...base, ...request}});
  const rounds = build => Math.floor(kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}}).value('GMagCapacity', pack.weapon.ammunition.clipCapacity));
  const {nodes} = compileMounts({...input, request: {mode, budget: 1e9}}, kernel);
  const slotPath = curves.o(pack, [], mode).slots.find(slot => new Set(slot.options.map(itemId => rounds(curves.o(pack, [{slotPath: slot.slotPath, itemId}], mode)))).size > 1).slotPath;
  const locks = [...new Set(nodes.filter(n => n.path === slotPath).map(n => n.item))].map(itemId => ({slotPath, itemId}))
    .filter(lock => { const build = curves.o(pack, [lock], mode); return build.mounted.some(m => m.itemId === lock.itemId) && rounds(build) === size; });
  assert(locks.length > 1, `${name} has several ${size}-round magazines`);
  const one_of = locks.map(lock => lock.itemId), held = row => curves.o(pack, row.config, mode).mounted.some(m => one_of.includes(m.itemId));
  const legal = (request, row) => assert.deepEqual(replayOrdinaryBuild({...input, request: {mode, ...base, ...request}}, modules, row).problems, [], name);
  // An id no build of this gun can mount is ignored.
  const all = await solve({one_of: [...one_of, '1']}), each = [];
  for (const lock of locks) each.push(await solve({fixed: [lock], max_only: true}));
  assert.equal(all.exit, 0, name);
  assert(all.results.every(row => row.status === 'certified' && held(row)), name);
  for (const row of all.results) legal({one_of}, row);
  const max = out => out.results.find(row => row.label === 'Max') ?? out.results[0];
  assert.equal(max(all).loss, Math.min(...each.filter(out => out.results.length).map(out => max(out).loss)), `${name} Low Recoil`);
  // All-Round, or the Low Recoil search it falls back to when no build of the gun fits its limits (`level` null).
  const trade = await solve({one_of}, true), trades = [];
  for (const lock of locks) trades.push(await solve({fixed: [lock]}, true));
  assert.equal(trade.exit, 0, name);
  assert(trade.results.length && trade.results.every(row => row.status === 'certified' && held(row)), `${name} All-Round`);
  for (const row of trade.results) legal({one_of}, row);
  const fits = trades.filter(out => out.all_round.level !== null), {level, moveGoal} = trade.all_round;
  assert.equal(level !== null, fits.length > 0, `${name} All-Round falls back only when every lock does`);
  if (level === null) assert.equal(max(trade).loss, max(all).loss, name);
  else {
    // The first limit any lock meets decides; its certificate covers the trade to 3%.
    const same = fits.filter(out => out.all_round.level === level && out.all_round.moveGoal === moveGoal);
    assert(same.length, `${name} All-Round limits`);
    const cost = row => Math.sqrt(row.loss) * detailedStatValues(pack, mode, curves.o(pack, row.config, mode), row.tunes ?? {}, modules, undefined, ['snapPace']).snapPace;
    const best = Math.min(...same.map(out => cost(max(out))));
    assert(cost(max(trade)) <= best * ALL_ROUND_PRECISION, `${name} All-Round trade ${cost(max(trade))} against ${best}`);
    const cheapest = out => Math.min(...out.results.map(row => row.cost));
    if (mode === 'bd') assert(cheapest(trade) <= Math.min(...same.map(cheapest)), `${name} Min`);
  }
  console.log(`${name} ${mode} ${size}: ${locks.length} magazines; Low Recoil ${all.results.map(row => row.label)}; All-Round at ${level}: ${trade.results.map(row => row.label)}`);

  const passes = await generate({...input, request: {mode, preset: 'recoil', weights, budgets: [budget], forbidden_item_ids: noSilent, one_of, passes: 2}}, modules);
  const found = passes.results.filter(row => row.status === 'best_found');
  assert(found.length, `${name} Coordinate passes`);
  for (const row of found) legal({one_of}, row);
  // With Suppressed only, and with a list nothing can meet: by part, by ban, by price.
  const quiet = await solve({one_of, suppressed: true, max_only: true});
  assert(quiet.results.length && quiet.results.every(row => held(row) && curves.o(pack, row.config, mode).mounted.some(m => isSuppressor(pack, m.itemId, mode))), `${name} suppressed`);
  assert.equal((await solve({one_of: ['1'], max_only: true})).results.length, 0, `${name} impossible`);
  const other = nodes.find(n => n.path === slotPath && !one_of.includes(n.item) && rounds(curves.o(pack, [{slotPath, itemId: n.item}], mode)) !== size);
  if (other) assert.equal((await solve({one_of, fixed: [{slotPath, itemId: other.item}], max_only: true})).results.length, 0, `${name} kept slot`);
}
console.log('PASS');
