// `fire_options` of an evaluate answer: each part that changes how the gun fires, with the slots it needs and the
// calculator's fire rate and modes with it mounted alone.
//   node tests/fire_options.mjs [--data <export>/data]
import assert from 'node:assert/strict';
import {executeModel} from '../tools/builder_model.mjs';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/fire_options.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {weapons} = readJson(`${data}/catalog.json`);
let nested = 0, modes = 0;
for (const {id, name} of weapons) {
  const input = loadWeapon(data, id), ask = request => executeModel({...input, action: 'evaluate', request: {mode: 'bd', config: [], ...request}}, modules);
  const {fire_options, fire_timing_parts, stats} = await ask({fire_options: true});
  for (const {itemId, config, fireRateRpm, fire_rates, supportedFireModes} of fire_options) {
    assert(fire_timing_parts.includes(itemId) && config.at(-1).itemId === itemId && !input.shop.hiddenItemIds.includes(itemId), name);
    const alone = await ask({config});
    assert(config.every(row => alone.build.mounted.some(m => m.slotPath === row.slotPath && m.itemId === row.itemId)), `${name} ${itemId}`);
    assert.deepEqual([fireRateRpm, supportedFireModes], [alone.stats.current.weaponStats.fireRateRpm, alone.stats.current.weaponStats.supportedFireModes], `${name} ${itemId}`);
    assert.deepEqual(fire_rates, alone.fire_rates, `${name} ${itemId}`);
    nested += config.length > 1;
    modes += String(supportedFireModes) !== String(stats.base.weaponStats.supportedFireModes);
  }
  if (name.startsWith('M4A1')) {
    assert.equal(fire_options.length, 1);
    assert.equal((await ask({})).fire_options, undefined);
  }
  // A firing schedule reports its first and its sustained rate (docs/mechanics/game_client_weapon_mechanics.md).
  const rates = id => fire_options.find(option => option.itemId === id).fire_rates.map(Math.round);
  if (name.startsWith('M250')) assert.deepEqual(rates('13120000400'), [450, 626]);
  // Same rate, but the delay before the first shot is gone.
  if (name.startsWith('PKM')) assert.equal(fire_options.find(option => option.itemId === '13020000625').no_delay, true);
  if (name.startsWith('M4A1')) assert.equal(fire_options[0].no_delay, false);
  if (name.startsWith('SVCH')) assert.deepEqual(rates('13420000005'), [700, 600]);
  if (name.startsWith('CI-19') || name.startsWith('QCQ171')) assert(fire_options.length > 1, name);
}
assert(nested && modes, 'no nested part or mode change was covered');
console.log('PASS');
