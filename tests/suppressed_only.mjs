// The builder's Suppressed only switch (`suppressed: true`): the certified build carries a suppressor and is the best of
// the searches that lock each suppressor in turn; Coordinate passes obey it too, and find a build for every weapon.
//   node tests/suppressed_only.mjs --data <export>/data
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {availableParallelism} from 'node:os';
import {fileURLToPath} from 'node:url';
import {replayOrdinaryBuild} from '../tools/coordinate_cross_check.mjs';
import {generate} from '../tools/optimizer_engine.mjs';
import {isSuppressor, suppressorParts} from '../tools/optimizer_mounts.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {solveRust} from '../tools/rust_solve.mjs';
import {compileMounts} from '../tools/scip_mount_model.mjs';

const {flags: {data, part}} = parseFlags(process.argv.slice(2), {usage: 'node tests/suppressed_only.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA, part: undefined}});
const {modules} = await loadRuntime(), {weapons, names} = readJson(`${data}/catalog.json`), mode = 'sol';
const id = name => weapons.find(w => w.name.startsWith(name)).id;
const budget = 150000, base = {budget, max_only: true};
const solve = (weapon, request) => solveRust({weapon, mode, weights, data, seconds: 60, threads: 8, request: {...base, ...request}});

// `--part k/n`: every n-th weapon, in its own process. The passes once spent the budget before they fitted a suppressor.
if (part) {
  const [k, n] = part.split('/').map(Number), missing = [];
  for (const weapon of weapons.filter((_, i) => i % n === k)) {
    const {pack, shop, prices} = loadWeapon(data, weapon.id), input = {pack, shop, prices};
    for (const mode of ['sol', 'bd']) {
      const limit = mode === 'sol' ? {budget} : {budgets: [shop.weapons[weapon.id].gunsmithLimit]};
      if (!compileMounts({...input, request: {mode, budget: 1e9}}, modules.kernel).nodes.some(n => isSuppressor(pack, n.item, mode))) continue;
      const {results} = await generate({...input, request: {mode, preset: 'recoil', weights, ...limit, suppressed: true, passes: 1, effectiveness_targets: [70]}}, modules);
      const found = results.filter(r => r.status === 'best_found');
      if (!found.length || found.some(r => !r.mounted.some(m => isSuppressor(pack, m.itemId, mode)))) missing.push(`${weapon.name} ${mode}`);
    }
  }
  assert.deepEqual(missing, [], 'Coordinate passes found no suppressed build');
  process.exit();
}
const parts = Math.min(4, Math.ceil(availableParallelism() / 2));
const passesDone = Promise.all(Array.from({length: parts}, (_, k) => new Promise(done => spawn(process.execPath,
  [fileURLToPath(import.meta.url), '--data', data, '--part', `${k}/${parts}`], {stdio: 'inherit'}).on('exit', done))));

const catalog = weapons.map(({id}) => loadWeapon(data, id).pack);
const marked = new Set(catalog.flatMap(pack => suppressorParts(pack, mode)));
assert(marked.size > 20);
for (const part of marked) assert.match(names[part], /Suppress/, `${names[part]} is not named as a suppressor`);
for (const part of Object.keys(names)) if (/Suppressor$/.test(names[part]) && !/^Blazing/.test(names[part])) {
  assert(marked.has(part) || !catalog.some(pack => pack.parts[part]), `${names[part]} is not marked`);
}

for (const name of ['MP5', 'AKM']) {
  const weapon = id(name), {pack, shop, prices} = loadWeapon(data, weapon), input = {pack, shop, prices};
  const legal = (request, row) => assert.deepEqual(replayOrdinaryBuild({...input, request: {mode, ...base, ...request}}, modules, row).problems, [], name);
  const out = await solve(weapon, {suppressed: true}), [row] = out.results;
  assert.equal(out.exit, 0, name);
  assert.equal(row.status, 'certified', name);
  legal({suppressed: true}, row);
  const {nodes} = compileMounts({...input, request: {mode, budget}}, modules.kernel);
  const locks = [...new Map(nodes.filter(n => isSuppressor(pack, n.item, mode)).map(n => [n.path + n.item, {slotPath: n.path, itemId: n.item}])).values()];
  const losses = [];
  for (const lock of locks) losses.push(...(await solve(weapon, {fixed: [lock]})).results.map(r => r.loss));
  assert.equal(row.loss, Math.min(...losses), `${name}: ${losses}`);
  const passes = await generate({...input, request: {mode, preset: 'recoil', weights, budget, suppressed: true, passes: 2}}, modules);
  const found = passes.results.filter(r => r.status === 'best_found');
  assert(found.length, name);
  for (const r of found) legal({suppressed: true}, r);
  assert(found[0].loss >= row.loss - 1e-9, name);
  console.log(`${name}: ${names[row.config.find(r => isSuppressor(pack, r.itemId, mode)).itemId]}, best of ${locks.length} suppressors`);
}
// A weapon no suppressor fits has no suppressed build. The builder does not ask for one there.
assert.equal((await solve(id('AS Val'), {suppressed: true})).results.length, 0);
assert((await passesDone).every(code => code === 0), 'Coordinate passes miss a suppressed build');
console.log('PASS');
