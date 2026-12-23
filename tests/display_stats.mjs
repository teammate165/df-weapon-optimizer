// Display-only stats on the stats snapshot (tools/builder_model.mjs addDisplayStats): airborne ADS time and laser-aim spread.
import assert from 'node:assert/strict';
import {addDisplayStats} from '../tools/builder_model.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';

const pack = {weapon: {laserAim: {sol: {spreadDegrees: 0.2, maximumDegrees: 4, movingScale: 15, crouchScale: 0.4, airborneScale: 39.6}, mp: {spreadDegrees: 0, maximumDegrees: 4, movingScale: 15, crouchScale: 0.4, airborneScale: 39.6}}},
  handling: {movementProfiles: {own: {airborneAdsTimeFactor: 1.6}, swapped: {airborneAdsTimeFactor: 1}}}};
const run = (p, mode, movementProfileId = 'own') => {
  const snapshot = {handling: {adsTimeMs: 250}, waist: {adsSpreadDeg: 0.6}, references: {movementProfileId}};
  addDisplayStats(p, snapshot, mode);
  return snapshot;
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const sniper = run(pack, 'sol');
near(sniper.handling.airborneAdsTimeMs, 400);
near(sniper.waist.laserAimSpreadDeg, 0.2);
near(sniper.waist.laserAimMovingSpreadDeg, 3);
near(sniper.waist.laserAimCrouchWalkSpreadDeg, 1.2);
near(sniper.waist.laserAimAirborneSpreadDeg, 4);  // 0.2 x 39.6, held to the row's maximum
// The factor comes from the build's movement row, and Warfare has its own tactical row.
near(run(pack, 'sol', 'swapped').handling.airborneAdsTimeMs, 250);
near(run(pack, 'mp').waist.laserAimMovingSpreadDeg, 0);
// Without a tactical row it is the ADS spread under the weapon's ordinary movement scales.
const shotgun = run({...pack, weapon: {laserAim: {sol: {movingScale: 1.25, crouchScale: 0.9, airborneScale: 1.1}}}}, 'sol');
near(shotgun.waist.laserAimSpreadDeg, 0.6);
near(shotgun.waist.laserAimMovingSpreadDeg, 0.75);
near(shotgun.waist.laserAimCrouchWalkSpreadDeg, 0.675);
near(shotgun.waist.laserAimAirborneSpreadDeg, 0.66);
// An older pack without the fields shows no airborne time.
assert.equal(run({weapon: {}}, 'sol').handling.airborneAdsTimeMs, undefined);
// Display only: never a limit or a Custom objective.
assert(!Object.values(detailedStats).some(s => /airborne|laserAim/i.test(s.path.join('.'))));
console.log('Display stats: airborne ADS, laser aim with and without a tactical row, per mode, never a limit.');
