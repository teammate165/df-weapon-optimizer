// Damage on the stats snapshot (tools/builder_model.mjs addWeaponDamage): the mode's base damage, or the damage profile
// a part swaps in, times the damage
// multipliers of ammo bound to mounted parts.
import assert from 'node:assert/strict';
import {addWeaponDamage} from '../tools/builder_model.mjs';

const pack = {damageByMode: {mp: {flesh: 20, armor: 10, pellets: 1}, sol: {flesh: 26, armor: 24, pellets: 8}},
  parts: {kit: {boundAmmoByMode: {mp: {damageMultiplier: 0.95, armorDamageMultiplier: 0.5, projectileMultiplier: 1}}}, grip: {}}};
const stats = (mode, ids) => {
  const current = {weaponStats: {}};
  addWeaponDamage(pack, current, {mounted: ids.map(itemId => ({itemId}))}, mode);
  return current.weaponStats;
};
assert.deepEqual(stats('mp', ['grip']), {damage: 20, armorDamage: 10, pellets: 1});
assert.deepEqual(stats('mp', ['kit', 'grip']), {damage: 19, armorDamage: 5, pellets: 1});
// Bound ammo for another mode does nothing; pellets come through.
assert.deepEqual(stats('sol', ['kit']), {damage: 26, armorDamage: 24, pellets: 8});
// A part that replaces the damage profile (MK47 barrels): the calculator's references.damageProfileId picks it.
const swapped = {weaponStats: {}, references: {damageProfileId: 'barrel'}};
addWeaponDamage({...pack, combat: {damageProfiles: {barrel: {baseDamage: 45, baseArmorDamage: 46}}}}, swapped, {mounted: [{itemId: 'kit'}]}, 'mp');
assert.deepEqual(swapped.weaponStats, {damage: 45 * 0.95, armorDamage: 23, pellets: 1});
// A pack without damage data adds nothing.
const bare = {weaponStats: {}};
addWeaponDamage({parts: {}}, bare, {mounted: []}, 'mp');
assert.deepEqual(bare.weaponStats, {});
console.log('Damage: base per mode, swapped damage profiles, bound-ammo multipliers, pellets, missing data.');
