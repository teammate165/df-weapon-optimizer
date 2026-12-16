// Each detailed stat limit must evaluate to the same value whatever other limits are active and in
// whatever order, with and without a supplied native state (search passes one, final replay does not).
// Regression: shared scratch variables in createDetailedStatEvaluator made limits after a Gun Stability
// RMS limit read a partial object (ADS time null, so every result failed replay) or crash.
//   node tests/detailed_stat_limit_order.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createDetailedStatEvaluator, ignoredStatLimits} from '../tools/detailed_stat_values.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const modules = {curves, kernel, calculate};
const ids = Object.keys(detailedStats);
let checked = 0;
// AN-94, SG552, and the Exact browser fixture weapon: Auto weapons with Gun Stability profiles.
for (const weapon of ['18010000052', '18010000017', '18010000038']) {
  const pack = JSON.parse(readFileSync(join(data, 'weapons', weapon + '.json'), 'utf8'));
  for (const mode of ['bd', 'sol']) {
    const build = curves.o(pack, [], mode);
    const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}});
    const evaluate = (limits, withState) =>
      // A set of only ignored limits (no data on this pack, e.g. AN-94 camera shake) has no evaluator: no values.
      createDetailedStatEvaluator(pack, mode, limits, modules)?.(build, {}, withState ? state : undefined).detailedValues ?? {};
    for (const withState of [false, true]) {
      const solo = Object.fromEntries(ids.map(id => [id, evaluate({[id]: 1}, withState)[id]]));
      for (const order of [ids, [...ids].reverse()]) {
        const combined = evaluate(Object.fromEntries(order.map(id => [id, 1])), withState);
        for (const id of ids) {
          assert(Object.is(combined[id], solo[id]), `${weapon} ${mode} ${id} state=${withState}: ${combined[id]} vs ${solo[id]}`);
          checked++;
        }
      }
    }
    // Search (with state) and replay (without) must agree on the limits Exact ordinary certifies.
    const searchValues = evaluate(Object.fromEntries(ids.map(id => [id, 1])), true);
    const replayValues = evaluate(Object.fromEntries(ids.map(id => [id, 1])), false);
    // Every registered stat the pack has data for (tests/detailed_stat_registry.mjs checks each against the calculator).
    for (const id of ids.filter(id => !ignoredStatLimits(pack, {[id]: 1}).length)) {
      assert(Number.isFinite(replayValues[id]), `${weapon} ${mode} ${id} replay value ${replayValues[id]}`);
      assert(Object.is(searchValues[id], replayValues[id]), `${weapon} ${mode} ${id}: search ${searchValues[id]} replay ${replayValues[id]}`);
    }
  }
}
// Gun Stability RMS coverage: every weapon with firing-kick data and modeled timing measures it on its default
// build, including magazines under 20 rounds (the string continues without a reload) and Burst weapons.
// Weapons without firing-kick data ignore RMS limits instead of failing every build.
const rms = {gunStabilityVerticalRms: 1, gunStabilityHorizontalRms: 1};
const coverage = {measured: [], ignored: [], unmodeled: []};
for (const file of readdirSync(join(data, 'weapons'))) {
  const pack = JSON.parse(readFileSync(join(data, 'weapons', file), 'utf8'));
  const id = pack.weaponId;
  if (!pack.firingKickProfile) {
    assert.deepEqual(ignoredStatLimits(pack, rms), Object.keys(rms), id);
    assert.equal(createDetailedStatEvaluator(pack, 'bd', rms, modules), null, id);
    coverage.ignored.push(id);
    continue;
  }
  const values = createDetailedStatEvaluator(pack, 'bd', rms, modules)(curves.o(pack, [], 'bd'), {}).detailedValues;
  if (Object.values(values).every(Number.isFinite)) coverage.measured.push(id);
  else coverage.unmodeled.push(id);
}
for (const id of ['18050000007', '18050000032', '18010000014', '18020000012']) {
  assert(coverage.measured.includes(id), `${id} (magazine under 20 or Burst) must measure Gun Stability RMS`);
}
assert(coverage.unmodeled.length <= 1, `RMS unmeasured despite firing-kick data: ${coverage.unmodeled}`);
console.log(JSON.stringify({checked, rms: Object.fromEntries(Object.entries(coverage).map(([k, v]) => [k, v.length]))}));
