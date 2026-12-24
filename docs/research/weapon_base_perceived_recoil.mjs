// Tables of docs/research/2026-12-24-weapon-base-perceived-recoil.md: every stock weapon's absolute perceived recoil
// score, plus one entry per compatible set of parts that change its fire rate, fire mode or firing schedule.
//
//   python tools/build_github_pages.py --output .scratch/<dir>
//   node docs/research/weapon_base_perceived_recoil.mjs [--data .scratch/<dir>/data] [--mode sol]
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEFAULT_DATA, loadRuntime, loadWeapon, parseFlags} from '../../tools/proof_cli.mjs';
import {kickFade, kickTerm} from '../../tools/perceived_recoil.mjs';
import {presets} from '../../tools/optimizer_presets.mjs';
import {SHARED_SUPPRESSORS, fireTimingParts} from '../../tools/timed_recoil.mjs';

export const COMPOUND_BOW = 'Compound Bow', CHART = 'ads-chart-speed-tier-v2';
export const {modules} = await loadRuntime();
const {curves, kernel, calculate} = modules;
export const readCatalog = data => JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));

/** The parts that make a version of a weapon. Its own id can carry a tactical effect (FS-12 pump mode); not a part. */
export const versionParts = (pack, mode, shop) => fireTimingParts(pack, mode).filter(id => !SHARED_SUPPRESSORS.includes(id) &&
  id !== pack.weaponId && !(mode === 'bd' && shop.hiddenItemIds.includes(id)));
/** A version with a seasonal part gone from the game. */
export const isLegacy = (pack, config) => config.some(row => pack.legacyItemIds?.includes(row.itemId));

/** Score inputs of `config` as a base weapon: the pattern protocol comes from the build, not from the stock weapon. */
export function measure(pack, config, mode) {
  const resolve = (pack, config) => curves.o(pack, config, mode);
  const own = structuredClone(pack), build = resolve(pack, config);
  const mounted = new Set(build.mounted.map(row => row.itemId));
  const overrides = own.combat?.specialFire?.itemOverrides ?? {};
  for (const id of Object.keys(overrides)) if (!mounted.has(id)) delete overrides[id];
  const scorer = presets.recoil.create({pack: own, request: {mode}, kernel, curves, calculate, mode,
    resolve: rows => resolve(own, rows.length ? rows : config)});
  const {weaponStats} = calculate(own, {tacticalEffective: true, mode, resolvedLoadout: build, tunes: {}}).current;
  return {...scorer.baseline, weights: scorer.weights, scale: scorer.solverPlan.perceived, rpm: weaponStats.fireRateRpm,
    scheduled: Object.values(overrides).some(row => row.fireScheduleRules?.length &&
      (row.requiresItemIds ?? []).every(id => mounted.has(id)))};
}

/** Every way to mount each set of timing parts: smallest config per placement, smallest placement of a set first.
 * A step may use only slots the previous part opened or changed. */
export function timingPlacements(pack, targets, mode) {
  const resolve = (pack, config) => curves.o(pack, config, mode);
  const signature = slot => slot.slotPath + ':' + slot.options.join();
  const sets = new Map([['', []]]);
  for (const [, start] of sets) { // the Map grows while it is read
    let level = [{config: start, before: null}];
    for (let depth = 0; depth < 3; depth++) {
      const next = [];
      for (const {config, before} of level) {
        const {slots} = resolve(pack, config);
        const seen = new Set(slots.map(signature));
        for (const slot of slots) {
          if (before?.has(signature(slot)) || config.some(row => row.slotPath === slot.slotPath)) continue;
          for (const itemId of slot.options) {
            if (SHARED_SUPPRESSORS.includes(itemId) || config.some(row => row.itemId === itemId)) continue;
            const grown = [...config, {slotPath: slot.slotPath, itemId}];
            if (!targets.includes(itemId)) { next.push({config: grown, before: seen}); continue; }
            const rows = resolve(pack, grown).mounted, mounted = new Set(rows.map(row => row.itemId));
            const key = rows.filter(row => targets.includes(row.itemId)).map(row => row.itemId + '@' + row.slotPath).sort().join('+');
            if (grown.every(row => mounted.has(row.itemId)) && !sets.has(key)) sets.set(key, grown);
          }
        }
      }
      level = next;
    }
  }
  const unmounted = targets.filter(id => ![...sets.keys()].some(key => key.includes(id)));
  if (unmounted.length) console.error(`${pack.weaponId}: not mountable: ${unmounted.join()}`);
  const bySet = new Map();
  for (const [key, config] of sets) {
    const set = key.replace(/@[^+]*/g, '');
    bySet.set(set, [...bySet.get(set) ?? [], config].sort((a, b) => a.length - b.length));
  }
  return [...bySet.values()];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const {flags: {data, mode}} = parseFlags(process.argv.slice(2), {defaults: {data: DEFAULT_DATA, mode: 'sol'}});
  const catalog = readCatalog(data), partName = id => catalog.names[id] ?? id;
  const rows = [];
  for (const weapon of catalog.weapons) {
    if (weapon.name === COMPOUND_BOW) continue;
    const {pack} = loadWeapon(data, weapon.id);
    const stock = measure(pack, [], mode);
    for (const [config] of timingPlacements(pack, versionParts(pack, mode, catalog.shop), mode)) {
      const m = measure(pack, config, mode), {weights: w} = m;
      // Trigger patterns have no common scale: the stock weapon's when the protocol is unchanged, else the entry's own.
      const patternScale = m.pattern_model !== CHART && m.pattern_model === stock.pattern_model ? stock.pattern : m.scale.patternScale;
      const shakeScale = m.scale.shakeForm === 'multiplier' ? stock.shake2 : m.scale.shakeScale;
      const measured = Boolean(pack.firingKickProfile?.randomKick);
      const pattern = 100 * w.pattern * (m.pattern / patternScale * (m.string_ms > 0 && stock.string_ms > 0 ? Math.max(1, stock.scale.stringMs / m.string_ms) : 1)) ** 2, shake = 100 * w.camera * m.shake2 / shakeScale;
      // The gun-kick form is relative to stock, so its value is a placeholder: keep the stock weapon's.
      const kick = 100 * w.kick * kickTerm((measured ? m : stock).kick * kickFade(m.string_ms, stock.scale) ** 2);
      rows.push({legacy: isLegacy(pack, config), name: weapon.name, parts: config.map(row => partName(row.itemId)), auto: m.pattern_model === CHART,
        burst: m.pattern_model.startsWith('burst'), rpm: Math.round(m.rpm) + (m.scheduled && m.pattern_model === CHART ? ' *' : ''),
        pattern, shake, kick, total: pattern + shake + kick,
        notes: (measured ? '' : ' †') + (m.scale.shakeForm === 'multiplier' ? ' §' : '')});
    }
  }
  const akm = rows.find(row => row.name.startsWith('AKM') && !row.parts.length);
  // Its kick is above the knee, so its total is above 100.
  assert(Math.abs(akm.pattern + akm.shake - 85) < 1e-6 || mode !== 'sol', `the stock AKM is the reference scale, got ${akm.pattern} + ${akm.shake}`);
  rows.sort((a, b) => a.total - b.total);
  for (const [title, auto, legacy] of [['Full-auto', true, false], ['Single-shot and burst', false, false], ['Legacy (full-auto)', true, true]]) {
    console.log(`\n### ${title}\n\n${auto ? '| # ' : ''}| Weapon | RPM | Score | Pattern | Shake | Kick |\n${auto ? '|---:' : ''}|---|---:|---:|---:|---:|---:|`);
    rows.filter(row => row.auto === auto && row.legacy === legacy).forEach((row, index) => {
      const label = [row.name, ...row.parts].join(' + ');
      console.log(`${auto ? `| ${index + 1} ` : ''}| ${row.parts.length ? `**${label}**` : label}${row.burst ? ' (burst)' : ''}${row.notes} | ${row.rpm} | ` +
        [row.total, row.pattern, row.shake, row.kick].map(value => value.toFixed(1)).join(' | ') + ' |');
    });
  }
  console.log(`\n${rows.length} entries: ${rows.filter(row => !row.parts.length).length} stock, ${rows.filter(row => row.parts.length).length} with timing parts`);
}
