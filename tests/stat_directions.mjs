// Guardrail for tools/stat_directions.mjs (docs/optimization/pruning_proofs.md#patch-packages).
//
//   node tests/stat_directions.mjs <export>/data [--builds 12] [--weapons id,id,...]
//
// On sample builds of several weapons (stock plus random resolver-accepted builds with random
// tuning), moves each main stat by +1 and -1 through the native calculator: an extra mounted
// probe writes an Addend to WeaponMainAttribute.MainAttrValues.<id>, and separately to
// DisplayAttrValues.<id> (a patch writes both; display must leave every reader bit-identical).
// Then it checks every declared reader:
// - both presets' objectives (recoil: ads_recoil, handling, also with `spam` firing; agility: weighted_agility),
// - the pattern component (the pattern cap), the main stat itself (stat floors),
// - every detailed stat in builder/detailed-stats.mjs (Gun Stability only with a firing-kick profile).
// `higher`: +1 never worsens the reader and -1 never improves it; `ignore`: bit-identical;
// `any`: unchecked. Clamps may hold a value flat. Any violation fails, listing the declarations
// that must become `any`.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {createDetailedStatEvaluator} from '../tools/detailed_stat_values.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';
import {ANY, HIGHER, IGNORE, LOWER, combineReaders, displayAttributeDirection, detailedStatDirections, floorStatDirections, mainStatIds,
  mainStatKeys, objectiveStatDirections, patternStatDirections, requestStatDirections, statRuleMatches,
  packStatDirections}
  from '../tools/stat_directions.mjs';

const [data, ...rest] = process.argv.slice(2);
if (!data) throw Error('Pass a Pages export data directory');
const option = (name, fallback) => {
  const index = rest.indexOf('--' + name);
  return index >= 0 ? rest[index + 1] : fallback;
};
const buildsPerWeapon = Number(option('builds', 12));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const catalog = read(join(data, 'catalog.json'));
const modules = {curves, kernel, calculate};
const mode = 'bd';

// Registry self-checks.
assert.equal(combineReaders([objectiveStatDirections.recoil.ads_recoil, objectiveStatDirections.recoil.handling]).handling, HIGHER);
assert.equal(combineReaders([{control: HIGHER}, {control: LOWER}]).control, ANY);
assert.equal(combineReaders([{control: IGNORE}]).control, IGNORE);
assert.equal(requestStatDirections({preset: 'recoil', objectiveNames: ['ads_recoil', 'handling']}).range, IGNORE);
assert.equal(requestStatDirections({preset: 'recoil', objectiveNames: ['nope']}).control, ANY, 'Undeclared objective is any');
assert.equal(requestStatDirections({preset: 'recoil', objectiveNames: ['ads_recoil', 'handling'],
  detailedLimits: {unknownStat: 1}}).control, ANY, 'Undeclared detailed stat is any');
assert.equal(requestStatDirections({preset: 'recoil', objectiveNames: ['ads_recoil', 'handling'],
  minimums: {accuracy: 50}}).accuracy, HIGHER);
for (const id of Object.keys(detailedStats)) assert(detailedStatDirections(id), id);

// Default sample: the four regression weapons, plus the first weapon of every other category.
const defaults = ['18010000001', '18010000038', '18020000001', '18040000004'];
const byCategory = new Map();
for (const weapon of catalog.weapons) if (!byCategory.has(weapon.category)) byCategory.set(weapon.category, weapon.id);
const weapons = option('weapons')?.split(',') ?? [...new Set([...defaults, ...byCategory.values()])];

let seed = 20261204;
const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = values => values[Math.floor(random() * values.length)];

function sampleBuilds(pack) {
  const builds = [[]];
  for (let n = 1; n < buildsPerWeapon; n++) {
    let config = [];
    for (let step = 0; step < 14; step++) {
      const build = curves.o(pack, config, mode);
      const slot = pick(build.slots.filter(row => row.options.length));
      if (!slot) break;
      const next = [...config.filter(row => row.slotPath !== slot.slotPath), {slotPath: slot.slotPath, itemId: pick(slot.options)}];
      const resolved = curves.o(pack, next, mode);
      config = resolved.config.map(({slotPath, itemId}) => ({slotPath, itemId}));
    }
    builds.push(config);
  }
  return builds;
}

function randomTunes(pack, build) {
  const tunes = {};
  for (const mounted of build.mounted) for (const id of pack.parts[mounted.itemId]?.tuneIds ?? []) {
    const control = curves.c(pack, mounted, id);
    if (!control || control.enabled === false) continue;
    const positions = curves.n(control);
    if (positions.length && random() < 0.7) (tunes[mounted.slotPath] ??= {})[id] = pick(positions);
  }
  return tunes;
}

const probeId = '__stat_direction_probe';
// kind 'main' writes WeaponMainAttribute.MainAttrValues.<id>; 'display' writes DisplayAttrValues.<id>.
function withProbe(pack, stat, delta, kind = 'main') {
  const id = mainStatIds[stat];
  const target = kind === 'main' ? `WeaponMainAttribute.MainAttrValues.${id}` : `DisplayAttrValues.${id}`;
  const operations = [{operation: 'StaticAttributeModify', target, modifier: 'Addend', value: delta, scope: 'NONE'}];
  return {...pack, effectsByItemId: {...pack.effectsByItemId, [probeId]: {bd: operations, sol: operations, mp: operations}}};
}
const probeMount = {slotPath: probeId, socketId: 0, hostItemId: '', itemId: probeId, source: 'equipped'};

// Reader values of one build; lower is better unless `better` says otherwise.
function readers(pack, build, tunes, context) {
  const values = {};
  const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  for (const [variant, scorer] of Object.entries(context.scorers)) {
    const raw = scorer.raw(build, tunes, state);
    const objectives = scorer.objectives(raw);
    const suffix = variant.slice(presetOf(variant).length);
    scorer.objectiveNames.forEach((name, index) => { values[`${presetOf(variant)}.${name}${suffix}`] = objectives[index]; });
    if (presetOf(variant) === 'recoil') values['pattern' + suffix] = raw.pattern;
  }
  for (const stat of mainStatKeys) values[`floor.${stat}`] = -state.numeric.mainAttr[mainStatIds[stat]];
  const {detailedValues} = context.details(build, tunes);
  for (const [id, value] of Object.entries(detailedValues)) {
    values[`detailed.${id}`] = detailedStats[id].direction === 'min' ? -value : value;
  }
  return values;
}

// Scorer variants: each preset, plus Lowest Recoil with single-shot (`spam`) firing.
const variants = {recoil: {}, agility: {}, 'recoil:spam': {firing: 'spam'}};
const presetOf = variant => variant.split(':')[0];
const declarations = {
  ...Object.fromEntries(Object.entries(objectiveStatDirections).flatMap(([preset, table]) =>
    Object.entries(table).map(([name, directions]) => [`${preset}.${name}`, directions]))),
  pattern: patternStatDirections,
  'pattern:spam': patternStatDirections,
  ...Object.fromEntries(Object.entries(objectiveStatDirections.recoil).map(([name, directions]) =>
    [`recoil.${name}:spam`, directions])),
  ...Object.fromEntries(mainStatKeys.map(stat => [`floor.${stat}`, floorStatDirections(stat)])),
  ...Object.fromEntries(Object.keys(detailedStats).map(id => [`detailed.${id}`, detailedStatDirections(id)])),
};

const violations = [];
const checked = {};
let builds = 0;
for (const weaponId of weapons) {
  const pack = read(join(data, 'weapons', weaponId + '.json'));
  const request = {mode, budget: Infinity};
  const limits = Object.fromEntries(Object.keys(detailedStats).map(id => [id, 1]));
  const context = pack => {
    const resolve = config => curves.o(pack, config, mode);
    return {
      scorers: Object.fromEntries(Object.entries(variants).map(([variant, extra]) =>
        [variant, presets[presetOf(variant)].create({pack, request: {...request, ...extra}, ...modules, mode, resolve})])),
      details: createDetailedStatEvaluator(pack, mode, limits, modules),
    };
  };
  // Scorers are built once from the unmodified pack, so baselines match.
  const shared = context(pack);
  for (const config of sampleBuilds(pack)) {
    const build = curves.o(pack, config, mode);
    const tunes = config.length ? randomTunes(pack, build) : {};
    let base;
    try { base = readers(pack, {...build, mounted: [...build.mounted, probeMount]}, tunes,
      {...shared, details: context(withProbe(pack, 'control', 0)).details}); } catch { continue; }
    builds++;
    for (const stat of mainStatKeys) for (const delta of [1, -1]) for (const kind of ['main', 'display']) {
      const moved = withProbe(pack, stat, delta, kind);
      const movedContext = {scorers: Object.fromEntries(Object.entries(variants).map(([variant, extra]) =>
        [variant, presets[presetOf(variant)].create({pack: moved, request: {...request, ...extra}, ...modules, mode,
          resolve: value => curves.o(moved, value, mode)})])), details: context(moved).details};
      // Keep the unmodified baselines: normalization must not see the probe.
      for (const [preset, scorer] of Object.entries(movedContext.scorers)) {
        assert.deepEqual(scorer.baseline, shared.scorers[preset].baseline, 'Probe changed a baseline');
      }
      const after = readers(moved, {...build, mounted: [...build.mounted, probeMount]}, tunes, movedContext);
      for (const [reader, value] of Object.entries(after)) {
        const direction = kind === 'display' ? displayAttributeDirection : declarations[reader]?.[stat] ?? ANY;
        const before = base[reader];
        checked[direction] = (checked[direction] ?? 0) + 1;
        if (direction === ANY) continue;
        const bad = direction === IGNORE ? !Object.is(value, before) && value !== before
          : direction === HIGHER ? (delta > 0 ? value > before : value < before) || Number.isNaN(value) !== Number.isNaN(before)
            : (delta > 0 ? value < before : value > before);
        if (bad) violations.push({weaponId, config: config.length, reader, stat, kind, delta, direction, before, after: value});
      }
    }
  }
}
// Every weapon of the export must match the attribute rules the declarations were checked against,
// or patch dominance and the forecast silently turn off for it (packStatDirections).
const mismatched = [];
for (const weapon of catalog.weapons) {
  const pack = read(join(data, 'weapons', weapon.id + '.json'));
  for (const m of ['bd', 'sol', 'mp']) for (const stat of mainStatKeys) {
    if (!statRuleMatches(pack, m, stat, curves.r)) mismatched.push(`${weapon.id}:${m}:${stat}`);
  }
}
assert.deepEqual(mismatched, [], 'Attribute rules differ from tools/stat_directions.mjs attributeRuleShapes');
{
  // A Control curve that turns upward makes Control `any` for that pack only.
  const pack = read(join(data, 'weapons', weapons[0] + '.json'));
  const rule = pack.attributeRules.weaponOverrides?.['3'] || pack.attributeRules.defaults['3'];
  const id = rule.curveMappings[0].curveIds.bd;
  pack.curves[id] = {...pack.curves[id], points: pack.curves[id].points.map(point => ({...point, outputValue: -point.outputValue}))};
  const directions = packStatDirections(pack, 'bd', requestStatDirections({preset: 'recoil',
    objectiveNames: ['ads_recoil', 'handling']}), curves.r);
  assert.deepEqual([directions.control, directions.stability, directions.handling], [ANY, HIGHER, HIGHER]);
}
const summary = {weapons: weapons.length, builds, checked, rule_checks: catalog.weapons.length * 15,
  violations: violations.length, failing: [...new Set(violations.map(row => `${row.reader}:${row.stat}`))]};
console.log(JSON.stringify(summary));
if (violations.length) console.log(JSON.stringify(violations.slice(0, 20), null, 1));
assert.equal(violations.length, 0, 'A main stat moved a reader against its declaration; make it `any`');
assert(builds >= weapons.length * 2, 'Too few sample builds scored');
