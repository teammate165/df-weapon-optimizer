// The Lowest Recoil ceiling of every entry in weapon_base_perceived_recoil.mjs: the build with the least perceived
// recoil the Rust solver finds with the entry's timing parts locked and every other fire-rate part banned.
//
//   node docs/research/weapon_recoil_ceiling.mjs --out .scratch/<dir> [--data <export>/data] [--modes bd,sol,mp] [--seconds 600]
//
// Detonation keeps each weapon's point limit, Operations has no budget, Warfare has no prices. One JSONL line per solve
// in <out>/results.jsonl; a rerun skips the certified ones, and the last line of a solve counts.
import assert from 'node:assert/strict';
import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {defaultRecoilWeights} from '../../builder/optimizer_weights.mjs';
import {kickFade, kickTerm} from '../../tools/perceived_recoil.mjs';
import {DEFAULT_DATA, fail, loadWeapon, parseFlags} from '../../tools/proof_cli.mjs';
import {presets} from '../../tools/optimizer_presets.mjs';
import {solveRust} from '../../tools/rust_solve.mjs';
import {fireTimingParts} from '../../tools/timed_recoil.mjs';
import {CHART, COMPOUND_BOW, isLegacy, measure, modules, readCatalog, timingPlacements, versionParts} from './weapon_base_perceived_recoil.mjs';

const UNLIMITED = 1e9;
const {flags} = parseFlags(process.argv.slice(2), {defaults: {out: undefined, data: DEFAULT_DATA, modes: 'bd,sol,mp',
  seconds: '600', weapons: undefined, parallel: '4', threads: '6'}});
if (!flags.out) fail('Missing --out <dir>');
const catalog = readCatalog(flags.data), file = join(flags.out, 'results.jsonl');
mkdirSync(flags.out, {recursive: true});
const done = new Set(existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  .filter(row => row.status === 'certified').map(row => row.key) : []);

const queue = [], entries = new Map();
for (const mode of flags.modes.split(',')) for (const weapon of catalog.weapons) {
  if (weapon.name === COMPOUND_BOW || (flags.weapons && !flags.weapons.split(',').includes(weapon.id))) continue;
  const {pack} = loadWeapon(flags.data, weapon.id), targets = versionParts(pack, mode, catalog.shop);
  for (const placements of timingPlacements(pack, targets, mode)) for (const base of placements) {
    const locked = modules.curves.o(pack, base, mode).mounted.filter(row => targets.includes(row.itemId))
      .map(({slotPath, itemId}) => ({slotPath, itemId}));
    const key = [mode, weapon.id, ...locked.map(row => row.itemId + '@' + row.slotPath)].join(' ');
    entries.set(key, {id: key.slice(mode.length + 1), mode, legacy: isLegacy(pack, base), entry: measure(pack, base, mode),
      name: [weapon.name, ...base.map(row => catalog.names[row.itemId] ?? row.itemId)].join(' + '), stock: !base.length});
    if (!done.has(key)) queue.push({key, mode, weapon, pack, base, locked});
  }
}
console.log(`${queue.length} solves`);

async function solve({key, mode, weapon, pack, base, locked}) {
  const ids = new Set(locked.map(row => row.itemId));
  const own = structuredClone(pack), overrides = own.combat?.specialFire?.itemOverrides ?? {};
  // Banned parts must not decide the stock weapon's pattern model (the AS Val's burst barrel does).
  for (const id of Object.keys(overrides)) if (!ids.has(id)) delete overrides[id];
  const stock = measure(own, [], mode), entry = measure(own, base, mode);
  // A part that changes the fire mode makes a new base weapon: mount it by default, so the stock build carries it for
  // the scorer and the solver alike. Its points then come off the limit instead (its own cost is set to 0).
  const converted = entry.pattern_model !== stock.pattern_model;
  if (converted) {
    const coupling = own.assembly.coupling ??= {}, mounts = modules.curves.o(pack, base, mode).mounted;
    for (const {slotPath, itemId} of locked) {
      const at = slotPath.lastIndexOf('/'), host = at < 0 ? weapon.id : mounts.find(row => row.slotPath === slotPath.slice(0, at)).itemId;
      (coupling[host] ??= {rules: []}).rules.push({condition: {type: 'always'}, targetSocketId: Number(slotPath.slice(at + 1)),
        mountedItemId: itemId, mountPolicy: 'default'});
    }
    const now = measure(own, [], mode);
    for (const key of ['pattern_model', 'pattern', 'shake2', 'kick']) assert.equal(now[key], entry[key], `${key} of the converted base`);
  }
  // A locked part with no market price costs 0; other unpriced parts stay out, as in the app.
  const prices = {...catalog.prices}, partCosts = {...catalog.shop.partCosts};
  const unpriced = mode === 'sol' ? [...ids].filter(id => prices[id] == null) : [];
  for (const id of unpriced) prices[id] = 0;
  const costs = mode === 'bd' ? partCosts : prices;
  const lockedCost = converted && mode !== 'mp' ? [...ids].reduce((sum, id) => sum + costs[id], 0) : 0;
  if (converted) for (const id of ids) costs[id] = 0;
  const shop = {...catalog.shop, partCosts};
  const banned = [...new Set([...fireTimingParts(pack, mode), ...pack.legacyItemIds ?? []])].filter(id => !ids.has(id) && id !== weapon.id);
  const request = {max_only: true, fixed: locked, forbidden_item_ids: banned,
    ...(mode === 'sol' ? {budget: UNLIMITED} : {}),
    ...(mode === 'bd' ? {budget: shop.weapons[weapon.id].gunsmithLimit - lockedCost} : {})};
  const out = await solveRust({weapon: weapon.id, mode, weights: {...defaultRecoilWeights}, request, seconds: Number(flags.seconds),
    threads: Number(flags.threads), inline: {pack: own, shop, prices, dataVersion: catalog.provenance?.data_version, modules}});
  const row = {key, weapon: weapon.name, weapon_id: weapon.id, mode, locked, converted, unpriced, exit: out.exit, ms: out.solve_wall_ms};
  const max = out.results.find(result => result.label === 'Max');
  if (!max) return {...row, status: 'no build'};
  const resolve = config => modules.curves.o(own, config, mode);
  const scorer = presets.recoil.create({pack: own, request: {mode}, ...modules, mode, resolve});
  const build = resolve(max.config);
  // The solver can drop a lock it cannot meet (a hidden Detonation part, 2026-12-24), so check the build itself.
  assert(locked.every(lock => build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId)), 'a locked part is missing');
  assert(!build.mounted.some(row => banned.includes(row.itemId)), 'a banned part is mounted');
  const c = scorer.raw(build, max.tunes ?? {});
  const scale = scorer.solverPlan.perceived, w = scorer.weights;
  const pattern = 100 * w.pattern * (c.pattern / scale.patternScale * (c.string_ms > 0 ? Math.max(1, scale.stringMs / c.string_ms) : 1)) ** 2, shake = 100 * w.camera * c.shake2 / scale.shakeScale;
  const kick = 100 * w.kick * kickTerm(c.kick * kickFade(c.string_ms, scale) ** 2);
  return {...row, status: max.status, replay: max.replay, loss: max.loss, cost: max.cost === null ? null : max.cost + lockedCost, auto: c.pattern_model === CHART,
    model: c.pattern_model, kick_measured: Boolean(pack.firingKickProfile?.randomKick), own_shake: scale.shakeForm === 'multiplier',
    base: scorer.solverPlan.normalizer * 100, total: pattern + shake + kick, pattern, shake, kick, speed_multiplier: c.horizontal_multiplier,
    config: build.config.map(({slotPath, itemId}) => ({slotPath, itemId, name: catalog.names[itemId] ?? itemId})), tunes: max.tunes ?? {}};
}

let finished = 0;
const total = queue.length;
await Promise.all(Array.from({length: Number(flags.parallel)}, async () => {
  for (let job; (job = queue.shift());) {
    let row;
    try { row = await solve(job); } catch (error) { row = {key: job.key, weapon: job.weapon.name, mode: job.mode, error: String(error.message ?? error).slice(0, 600)}; }
    appendFileSync(file, JSON.stringify(row) + '\n');
    console.log(`${++finished}/${total} ${row.weapon} ${row.key}: ${row.error ? 'ERROR ' + row.error : `${row.status} ${row.total?.toFixed(2)} replay ${JSON.stringify(row.replay)} ${row.ms} ms`}`);
  }
}));

// Report: one row per entry, sorted by Operations; ranks are per mode within a table.
const results = new Map(readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)).map(row => [row.key, row]));
const table = new Map();
for (const [key, entry] of entries) {
  const row = results.get(key);
  if (!row || row.error || row.status === 'no build') { console.log(`no result: ${entry.name} ${entry.mode}: ${row?.error ?? row?.status}`); continue; }
  if (!table.has(entry.id)) table.set(entry.id, {...entry, modes: {}});
  table.get(entry.id).modes[entry.mode] = row;
}
const cell = row => row ? `${row.total.toFixed(2)}${row.status === 'certified' ? '' : ' ?'}${row.rank ? ` (${row.rank})` : ''}` : '-';
let markdown = '';
for (const [title, auto, legacy] of [['Full-auto', true, false], ['Single-shot and burst', false, false], ['Legacy (full-auto)', true, true]]) {
  const list = [...table.values()].filter(row => row.legacy === legacy && Object.values(row.modes)[0].auto === auto);
  if (auto && !legacy) for (const mode of ['bd', 'sol', 'mp']) {
    list.filter(row => row.modes[mode]).sort((a, b) => a.modes[mode].total - b.modes[mode].total).forEach((row, i) => { row.modes[mode].rank = i + 1; });
  }
  const first = row => (row.modes.sol ?? row.modes.mp).total;
  list.sort((a, b) => first(a) - first(b));
  markdown += `\n### ${title}\n\n| Weapon | Detonation | Operations | Warfare | Pattern / shake / kick (Operations) | Operations parts cost |\n|---|---:|---:|---:|---:|---:|\n`;
  for (const row of list) {
    const {bd, sol, mp} = row.modes, shown = sol ?? mp;
    markdown += `| ${row.stock ? row.name : `**${row.name}**`}${shown.kick_measured ? '' : ' †'}${shown.own_shake ? ' §' : ''} | ${cell(bd)} | ${cell(sol)} | ${cell(mp)} | ` +
      `${[shown.pattern, shown.shake, shown.kick].map(value => value.toFixed(1)).join(' / ')} | ${sol ? sol.cost.toLocaleString('en-US') + (sol.unpriced.length ? ' + kit' : '') : '-'} |\n`;
  }
}
writeFileSync(join(flags.out, 'report.md'), markdown);
const all = [...entries.keys()].map(key => results.get(key)).filter(row => row && !row.error);
console.log(`${all.length} of ${entries.size} entries solved, ${all.filter(row => row.status === 'certified').length} certified, ` +
  `${all.filter(row => row.replay !== 'identical').length} replay mismatches; ${join(flags.out, 'report.md')}`);
