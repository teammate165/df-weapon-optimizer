// tools/show_build.mjs: sliders read as steps from neutral, and a changed slider shows its new step.
//   node tests/show_build.mjs --data <export>/data
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags, readJson} from '../tools/proof_cli.mjs';
import {describeBuild} from '../tools/show_build.mjs';

const {flags: {data}} = parseFlags(process.argv.slice(2), {usage: 'node tests/show_build.mjs [--data <export>/data]', defaults: {data: DEFAULT_DATA}});
const {modules} = await loadRuntime(), {names} = readJson(join(data, 'catalog.json')), id = '18010000001', mode = 'sol';
const {pack} = loadWeapon(data, id), context = {data, modules, names};
let checked = 0;
for (const slot of modules.curves.o(pack, [], mode).slots) for (const itemId of slot.options) {
  const config = [{slotPath: slot.slotPath, itemId}], build = modules.curves.o(pack, config, mode), mounted = build.mounted.find(part => part.itemId === itemId);
  for (const tune of pack.parts[itemId]?.tuneIds ?? []) {
    const control = mounted && modules.curves.c(pack, mounted, tune);
    if (!control || control.enabled === false || control.sliderType !== 'Discrete' || checked > 5) continue;
    const values = modules.curves.n(control), neutral = values.findIndex(value => Math.abs(value - control.range.defaultValue) < 1e-6);
    const [stock, moved] = await Promise.all([{}, {[slot.slotPath]: {[tune]: values.at(-1)}}].map(tunes => describeBuild({id, mode, config, tunes}, context)));
    const text = build => build.parts.find(part => part.name === names[itemId]).sliders.join();
    assert.match(text(stock), / 0(,|$)/, names[itemId]);
    assert(text(moved).includes(` ${values.length - 1 - neutral}`), `${names[itemId]}: ${text(moved)}`);
    checked++;
  }
}
assert(checked > 0, 'no discrete slider found');
const slots = modules.curves.o(pack, [], mode).slots;
const at = (socketId, name) => slots.filter(slot => !socketId || slot.socketId === socketId)
  .flatMap(slot => slot.options.filter(item => names[item].startsWith(name)).map(itemId => ({slotPath: slot.slotPath, itemId})))[0];
const ordered = await describeBuild({id, mode, config: [at(0, 'PEQ-2'), at(11, 'Holographic'), at(3, ''), at(1, ''), at(2, 'AR Gabriel')]}, context);
assert.deepEqual(ordered.parts.map(part => part.slot).slice(0, 4), ['Barrel', 'Pistol grip', 'Stock', 'Optic'], 'parts in the user\'s order');
assert.match(ordered.parts[4].name, /^PEQ-2/, 'lasers last');
assert((await describeBuild({id, mode, config: []}, context)).stats.adsTime > 0);
console.log(`show_build: ${checked} sliders ok`);
