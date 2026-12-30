// Builds as the game shows them, and their stats side by side with stock.
//
//   node tools/show_build.mjs <solve_at --out json> [<more>] [--data <dir>]
//
// Reads rows of {id, mode, config, tunes} (tools/solve_at.mjs --out). A discrete slider is its step from neutral.
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sockets, tuningDisplay, tuningLabel} from '../builder/part-labels.js';
import {executeModel} from './builder_model.mjs';
import {detailedStatValues} from './detailed_stat_values.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, readJson} from './proof_cli.mjs';

// The order the user reads a build in (2026-12-30), by socket: barrel, muzzle, foregrip, rear grip and its extras, stock and its
// extras, everything else, sights, rail panels, lasers and lights.
const ORDER = [[2, 39], [6], [8], [1, 53, 68], [30, 43, 56], [3, 38, 67], [28, 29], [], [7, 9, 11, 13, 21, 24, 25, 26, 31, 40, 41, 45, 50, 58]];
const OTHER = 7, isPanel = itemId => itemId.startsWith('1332'), isLaser = itemId => itemId.startsWith('1316');
const place = (socketId, itemId) => {
  if (isPanel(itemId) || isLaser(itemId)) return ORDER.length + (isLaser(itemId) ? 1 : 0);
  const at = ORDER.findIndex(sockets => sockets.includes(socketId));
  return at < 0 ? OTHER : at;
};

/** Rail panels on one line: each kind, how many, and where. */
function joinPanels(parts) {
  const panels = parts.filter(part => part.panel), kinds = Map.groupBy(panels, part => part.name);
  if (!panels.length) return parts;
  const line = {slot: 'Rail panels', name: [...kinds].map(([name, rows]) => `${rows.length}x ${name} (${rows.map(row => row.slot.toLowerCase()).join(', ')})`).join('; '), sliders: []};
  return parts.flatMap(part => part === panels[0] ? [line] : part.panel ? [] : [part]);
}

/** One build: its parts in the user's order with slider texts, and its stats by name. */
export async function describeBuild({id, mode, config, tunes = {}}, {data = DEFAULT_DATA, modules, names}) {
  const {pack, shop, prices} = loadWeapon(data, id);
  const model = await executeModel({action: 'evaluate', pack, shop, prices, request: {weapon_id: id, mode, config, tunes}}, modules);
  const parts = model.build.slots.flatMap(slot => {
    const part = config.find(row => row.slotPath === slot.slotPath);
    // The game lists a part's sliders in the reverse of the pack's order.
    return part ? [{place: place(slot.socketId, part.itemId), panel: isPanel(part.itemId), slot: sockets[slot.socketId] ?? slot.slotPath, name: names[part.itemId] ?? part.itemId, sliders: model.controls
      .filter(control => control.slotPath === slot.slotPath).reverse().map(control => `${tuningLabel(control)} ${tuningDisplay(control, control.value)}`)}] : [];
  }).sort((a, b) => a.place - b.place);
  const build = modules.curves.o(pack, config, mode), state = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  const sprintToFire = Math.floor(Math.fround(state.value('GSprintToFireTime', pack.weapon.timings.sprintToFireSeconds)) * 1000);
  return {parts, stats: {...detailedStatValues(pack, mode, build, tunes, modules), sprintToFire, ...model.effective_stats}};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), at = args.indexOf('--data'), data = at < 0 ? DEFAULT_DATA : args.splice(at, 2)[1];
  if (!args.length) fail('Missing a result file', 'node tools/show_build.mjs <solve_at --out json> [<more>] [--data <dir>]');
  const {modules} = await loadRuntime(), {names} = readJson(join(data, 'catalog.json')), weapons = new Map();
  for (const row of args.flatMap(file => readJson(file)).filter(row => row.config)) {
    const key = `${row.weapon} (${row.mode})`;
    weapons.set(key, [...weapons.get(key) ?? [], row]);
  }
  for (const [title, rows] of weapons) {
    const columns = [(await describeBuild({...rows[0], config: [], tunes: {}}, {data, modules, names})).stats];
    for (const [i, row] of rows.entries()) {
      const {parts, stats} = await describeBuild(row, {data, modules, names});
      columns.push(stats);
      console.log(`\n## ${title}, build ${i + 1}: ${row.status}, cost ${row.cost}\n\n| Slot | Part | Sliders |\n|---|---|---|`);
      for (const part of joinPanels(parts)) console.log(`| ${part.slot} | ${part.name} | ${part.sliders.join(', ')} |`);
    }
    console.log(`\n| Stat | Stock |${rows.map((_, i) => ` Build ${i + 1} |`).join('')}\n|---|${'---:|'.repeat(columns.length)}`);
    const show = value => typeof value === 'number' ? +value.toFixed(3) : value ?? '';
    for (const stat of Object.keys(columns[0])) console.log(`| ${stat} | ${columns.map(stats => show(stats[stat])).join(' | ')} |`);
  }
}
