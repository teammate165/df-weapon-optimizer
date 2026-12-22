// What counts as a different build for Operations' alternates (tools/build_difference.mjs): one case per row of the
// design's table, on real packs, and an audit of every socket family over all weapons.
//   node tests/build_difference.mjs [<export>/data]
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {createDifference, MIN_DIFFERENCE} from '../tools/build_difference.mjs';
import {DEFAULT_DATA, loadRuntime} from '../tools/proof_cli.mjs';

const data = resolve(process.argv[2] ?? DEFAULT_DATA);
const {modules: {kernel}} = await loadRuntime();
const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
const load = id => JSON.parse(readFileSync(join(data, 'weapons', id + '.json'), 'utf8'));
const mode = 'sol';
const on = pack => createDifference({pack, mode, kernel, costs: catalog.prices});
const config = object => Object.entries(object).map(([slotPath, itemId]) => ({slotPath, itemId}));
// A part by its English name: the test reads like the game.
const id = (pack, english) => {
  const found = Object.keys(pack.parts).filter(part => {
    const name = catalog.names[part];
    return (name?.english ?? name?.name ?? name) === english;
  });
  assert(found.length, `${english} is not on this weapon`);
  return found[0];
};
assert.equal(MIN_DIFFERENCE, 3);

const m4 = load('18010000001'), d = on(m4), part = english => id(m4, english);
const base = {2: part('AR Gabriel Long Barrel Combo'), '2/6': part('Titanium Contest Muzzle Brake'),
  3: part('M16A4 Stable Stock'), '3/29': part('Universal Cheek Pad'), '4/8': part('Resonant MKII Foregrip'),
  1: part('AR Modular Rear Grip'), '1/30': part('AR Heavy Grip Piece'), 11: part('Recon 1.5/5 Adjustable Scope'),
  5: part('AR 30-Round Polymer Mag'), '5/44': part('Badger Small Mag Assist (Sand)'),
  '4/17': part('PEQ-2 Red Laser-Light Combo'), '4/19': part('Ranger Handguard Panel')};
const differ = (expected, changes, label) => {
  const next = {...base, ...changes};
  for (const [slot, item] of Object.entries(next)) if (item === null) delete next[slot];
  assert.equal(d.count(config(base), config(next)), expected, label);
  assert.equal(d.count(config(next), config(base)), expected, label + ' (reversed)');
  assert.equal(d.signature(config(base)) === d.signature(config(next)), expected === 0, label + ' (signature)');
};
differ(0, {}, 'the same build');
differ(0, {'5/44': part('Badger Small Mag Assist (Black)')}, 'mag assist colour');
differ(0, {'5/44': null}, 'mag assist removed');
differ(0, {11: part('MEO Micro Sight Riser')}, 'optic to riser');
differ(0, {11: null}, 'optic removed');
differ(0, {'4/19': part('Modular Handguard Panel')}, 'handguard panel');
differ(0, {'4/17': part('Ranger Handguard Panel'), '4/19': part('PEQ-2 Red Laser-Light Combo')}, 'laser moved');
differ(0, {'4/17': null}, 'laser removed');
differ(0, {'1/30': null}, 'grip patch removed');
differ(0, {5: part('5.56x45 30-Round Polymer Mag')}, 'magazine of the same size');
differ(0, {5: null, '5/44': null}, 'default magazine of the same size');
differ(1, {5: part('M4 45-Round Extended Mag')}, 'larger magazine');
differ(1, {3: part('UR Spec Ops Tactical Stock'), '3/29': null}, 'stock and its cheek pad');
differ(1, {'3/29': null}, 'cheek pad alone');
differ(1, {1: part('AR Heavy Tower Grip'), '1/30': null, '1/43': part('Stable Grip Base')}, 'pistol grip and its pieces');
differ(1, {'4/8': part('Daybreak Vertical Flashlight Grip')}, 'foregrip with equal recoil');
differ(2, {2: part('AR Carbon Fiber Barrel Combo'), '2/6': part('Silent Suppressor')}, 'barrel and its muzzle');
differ(2, {3: null, '3/29': null, 1: null, '1/30': null, 38: part('Restricted Zone Integral Stock')}, 'integral stock');
differ(3, {'2/6': part('Silent Suppressor'), '4/8': part('Dawn Angled Flashlight Grip'), 3: null, '3/29': null}, 'three parts');
assert.equal(d.count(config({'4/8': base['4/8']}), config({8: base['4/8']})), 0, 'the same part moved to another slot of its kind');

// A part copied under another id, with the same stats and price, is the same part; at another price it is not.
{
  const pack = structuredClone(m4), costs = {...catalog.prices}, grip = base['4/8'], twin = grip + '-twin';
  pack.parts[twin] = structuredClone(pack.parts[grip]);
  pack.effectsByItemId[twin] = structuredClone(pack.effectsByItemId[grip]);
  pack.display.objects[twin] = structuredClone(pack.display.objects[grip]);
  costs[twin] = costs[grip];
  const count = () => createDifference({pack, mode, kernel, costs}).count(config({'4/8': grip}), config({'4/8': twin}));
  assert.equal(count(), 0, 'equal twin');
  costs[twin]++;
  assert.equal(count(), 1, 'twin at another price');
}

// Every counted choice over all weapons: no patch, laser, sight or mag assist may count, wherever it is mounted.
const families = new Map(), rails = new Set();
for (const file of readdirSync(join(data, 'weapons')).filter(name => name.endsWith('.json'))) {
  const pack = load(file.slice(0, -5)), difference = on(pack);
  for (const provider of Object.values(pack.assembly.socketProviders)) for (const socket of provider.sockets ?? []) {
    if (socket.modes && !socket.modes.includes(mode)) continue;
    for (const item of socket.optionItemIds ?? []) {
      if ([14, 15, 16, 17, 18, 19, 20, 70, 71].includes(Number(socket.socketId))) rails.add(catalog.slots[item] ?? '?');
      const counted = difference.part(String(socket.socketId), String(item));
      if (!counted) continue;
      assert(!kernel.l(pack, String(item), mode), `laser ${item} counts in socket ${socket.socketId}`);
      const row = families.get(counted.family) ?? families.set(counted.family, {sockets: new Set(), kinds: new Set()}).get(counted.family);
      row.sockets.add(Number(socket.socketId));
      row.kinds.add(catalog.slots[item] ?? '?');
    }
  }
}
if (process.argv.includes('--list')) {
  for (const [family, {sockets, kinds}] of families) console.log(family, [...sockets].sort((a, b) => a - b).join(','), '|', [...kinds].join(','));
}
// Rails may be left out whole only while nothing but lights, lasers and panels mounts there.
assert.deepEqual([...rails].sort(), ['functional', 'panel'], 'a new kind of part mounts on rails');
for (const kind of ['panel', 'scope', 'optic', 'topSecondaryOptic']) {
  for (const [family, {kinds}] of families) assert(!kinds.has(kind), `${kind} counts as ${family}`);
}
console.log(`PASS: difference rule; ${families.size} counted families over ${catalog.weapons.length} weapons`);
