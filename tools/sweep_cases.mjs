// The cases of an arsenal sweep (tools/run_sweep.py new), as JSON: every stock weapon plus one entry per compatible set of
// parts that change its fire rate, fire mode or firing schedule, the list of
// docs/research/2026-12-24-weapon-base-perceived-recoil.md. An entry's own timing parts are locked and every other one is
// forbidden, so the shared suppressors that change fire rate never decide a case.
//
// Operations budgets include the weapon, as on the page: the smallest tier that leaves SPARE for the other parts.
// Entries whose locked parts have no price, or cost more than the case's budget, are left out (listed on stderr).
//
//   node tools/sweep_cases.mjs --data <export>/data --modes bd,sol,mp [--total-budget <Operations, weapon included>]
import assert from 'node:assert/strict';
import {COMPOUND_BOW, readCatalog, timingPlacements, versionParts} from '../docs/research/weapon_base_perceived_recoil.mjs';
import {loadWeapon, parseFlags} from './proof_cli.mjs';
import {SHARED_SUPPRESSORS, fireTimingParts} from './timed_recoil.mjs';

const {flags: {data, modes, 'total-budget': total}} = parseFlags(process.argv.slice(2),
  {defaults: {data: undefined, modes: 'bd', 'total-budget': undefined}});
const catalog = readCatalog(data), {shop, prices} = catalog;
// The page's default first. One tier can't fit every weapon: the AWM alone costs over 800,000.
const TIERS = total ? [Number(total)] : [500000, 1000000, 1500000], SPARE = 200000;
/** The attachment budget of an entry, or null when its locked parts can't be bought; undefined: no budget (Warfare). */
function budgetFor(fixed, mode, weapon) {
  if (mode === 'mp') return undefined;
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const locked = fixed.reduce((sum, row) => sum + (costs[row.itemId] ?? Infinity), 0);
  const budgets = mode === 'bd' ? [shop.weapons[weapon.id].gunsmithLimit] : TIERS.map(tier => tier - weapon.price);
  const budget = budgets.find(value => value - locked >= SPARE) ?? budgets.at(-1);
  return budget >= locked ? budget : null;
}
const cases = modes.split(',').flatMap(mode => catalog.weapons.flatMap(weapon => {
  const {id, name} = weapon;
  const {pack} = loadWeapon(data, id), timing = fireTimingParts(pack, mode).filter(item => item !== id);
  // The bow's timing parts are its arrows and limbs: stock only.
  const placements = name === COMPOUND_BOW ? [[[]]] : timingPlacements(pack, versionParts(pack, mode, shop), mode);
  return placements.flatMap(([fixed]) => {
    const own = fixed.map(row => row.itemId), label = [name, ...own.map(item => catalog.names[item] ?? item)].join(' + ');
    const budget = budgetFor(fixed, mode, weapon);
    if (budget === null) {
      console.error(`Left out (unpriced or over budget): ${label} ${mode}`);
      return [];
    }
    return [{weapon: label, id, case: [id, ...own].join('+'), mode,
      request: {budget, config: fixed, fixed, forbidden_item_ids: timing.filter(item => !own.includes(item))}}];
  });
}));
assert.equal(new Set(cases.map(row => row.case + row.mode)).size, cases.length, 'duplicate cases');
for (const {request} of cases) assert(!request.fixed.some(row => SHARED_SUPPRESSORS.includes(row.itemId)), 'a shared suppressor is locked');
console.log(JSON.stringify(cases));
