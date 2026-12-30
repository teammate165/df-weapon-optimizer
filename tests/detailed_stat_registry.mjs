// The detailed-stat registry's computations (`builder/detailed-stats.mjs` `value`) must equal the calculator's
// attribute result (`path`) bit for bit, for every registered stat, on random builds and tunings of every weapon in
// every mode.
// Also checks the registry's shape (one entry defines a stat) and the builder's display fill.
//
//   node tests/detailed_stat_registry.mjs <export>/data [--count 40] [--seed 1]
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {detailedStats, detailedStatSources, detailedValue} from '../builder/detailed-stats.mjs';
import {addDetailedValues, createDetailedStatEvaluator, detailedStatValues, ignoredStatIds} from '../tools/detailed_stat_values.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';
import {pointSpan, recoilPoints} from '../tools/recoil_span.mjs';
import {removeBestSockets, selections, statWeapon} from './oracle_stat_fixtures.mjs';

assert(Object.values(detailedStats).every(stat => stat.hidden === undefined || stat.hidden === true));

const args = process.argv.slice(2);
const data = args.find(a => !a.startsWith('--'));
if (!data) throw Error('Pass <export>/data');
const flag = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const count = Number(flag('--count', 40)), seed = Number(flag('--seed', 1));
const modules = {curves, kernel, calculate};

// Registry shape.
const kinds = new Set(['value', 'read', 'num', 'or', 'coalesce', 'add', 'mul', 'div', 'fround', 'floor', 'abs', 'ratioToBase', 'overrideProduct',
  'recoilSpan']);
for (const [id, stat] of Object.entries(detailedStats)) {
  for (const key of ['label', 'unit']) assert.equal(typeof stat[key], 'string', `${id}.${key}`);
  assert(['max', 'min'].includes(stat.direction), `${id}.direction`);
  assert(Array.isArray(stat.path) && stat.path.length === 2, `${id}.path`);
  assert(Array.isArray(stat.solver), `${id}.solver`);
  const walk = e => {
    assert(Array.isArray(e) && kinds.has(e[0]), `${id}: bad expression ${JSON.stringify(e)}`);
    if (e[0] === 'read') assert(detailedStatSources[e[1]], `${id}: unknown source ${e[1]}`);
    else if (e[0] === 'value') walk(e[2]);
    else if (e[0] === 'recoilSpan') { assert(['x', 'y'].includes(e[1]), `${id}: recoilSpan axis`); assert(e[3] === undefined || Number.isInteger(e[3]) && e[3] > 0, `${id}: recoilSpan shots`); walk(e[2]); }
    else if (!['num', 'overrideProduct'].includes(e[0])) e.slice(1).forEach(walk);
  };
  walk(stat.value);
}

// Each stat must move on its oracle remove-the-best sockets (tests/oracle_stat_fixtures.mjs), or the oracle fails
// late without naming the cause.
for (const id of Object.keys(detailedStats)) {
  const {id: weapon} = statWeapon(id), sockets = removeBestSockets[id] ?? removeBestSockets.default;
  const pack = JSON.parse(readFileSync(join(data, 'weapons', weapon + '.json'), 'utf8'));
  const seen = new Set([...selections(sockets)].map(config =>
    detailedStatValues(pack, 'bd', curves.o(pack, config, 'bd'), {}, modules, undefined, [id])[id]));
  assert(seen.size > 1, `${id} is constant (${[...seen]}) on its oracle sockets ${JSON.stringify(sockets)} of ${weapon}: ` +
    'add an entry to removeBestSockets in tests/oracle_stat_fixtures.mjs (test candidates with PROBE_REMOVE_BEST, see there)');
}

function mulberry32(s) {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Kick rows a part selects (every weapon that mounts one): the build reads that row, as if it were the weapon's own.
const kickIds = Object.keys(detailedStats).filter(id => /^(random|spring)Kick|^upwardJump$/.test(id));
const animTarget = detailedStatSources.firingKick.rows.target;
let swappedBuilds = 0;
function checkKickRows(pack, mode) {
  const unavailable = new Set(ignoredStatIds(pack));
  const rows = pack.firingKickRows ?? {};
  for (const id of ids) {
    const measurable = !kickIds.includes(id) || Boolean(pack.firingKickProfile);
    assert.equal(!unavailable.has(id), measurable, `${pack.weaponId} ${id}: availability`);
  }
  const stock = detailedStatValues(pack, mode, curves.o(pack, [], mode), {}, modules);
  for (const id of ids) assert(unavailable.has(id) ? stock[id] === undefined : Number.isFinite(stock[id]), `${pack.weaponId} ${mode} stock ${id}: ${stock[id]}`);
  if (!Object.keys(rows).length) return;
  assert(pack.firingKickProfile, `${pack.weaponId}: kick rows on a weapon without its own kick`);
  // Each option once, on the stock build and on the build of its host.
  const seen = new Set(), queue = [[]];
  while (queue.length) {
    const config = queue.shift();
    for (const slot of curves.o(pack, config, mode).slots) for (const itemId of slot.options) {
      const key = `${slot.slotPath}=${itemId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const next = [...config.filter(row => row.slotPath !== slot.slotPath && !row.slotPath.startsWith(slot.slotPath + '/')), {slotPath: slot.slotPath, itemId}];
      const build = curves.o(pack, next, mode);
      if (config.length < 2 && build.slots.some(s => s.slotPath.startsWith(slot.slotPath + '/'))) queue.push(next);
      const row = String(kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}}).value(animTarget, 0));
      if (!rows[row] || row === String(pack.firingKickProfile?.firingAnimId)) continue;
      swappedBuilds++;
      const owned = {...pack, firingKickProfile: rows[row], firingKickRows: undefined};
      const [values, expected] = [pack, owned].map(p => detailedStatValues(p, mode, build, {}, modules, undefined, kickIds));
      assert.deepEqual(values, expected, `${pack.weaponId} ${mode} ${key}: row ${row}`);
      assert(kickIds.some(id => values[id] > 0), `${pack.weaponId} ${mode} ${key}: row ${row} gives no kick`);
    }
  }
}

const ids = Object.keys(detailedStats);
const plain = ids;
const huge = Object.fromEntries(ids.map(id => [id, detailedStats[id].direction === 'min' ? 0 : 1e300]));
let triggerCharts = 0;
let builds = 0, values = 0, weapons = 0, differing = new Map(ids.map(id => [id, 0]));
for (const file of readdirSync(join(data, 'weapons')).filter(f => f.endsWith('.json')).sort()) {
  const pack = JSON.parse(readFileSync(join(data, 'weapons', file), 'utf8'));
  weapons++;
  for (const mode of ['bd', 'sol', 'mp']) {
    checkKickRows(pack, mode);
    const random = mulberry32(seed * 7919 + Number(pack.weaponId.slice(-5)) + mode.length);
    const pick = list => list[Math.floor(random() * list.length)];
    const resolve = config => curves.o(pack, config, mode);
    const evaluator = createDetailedStatEvaluator(pack, mode, huge, modules);
    const unavailable = new Set(ignoredStatIds(pack));
    let stock;
    for (let n = 0; n < count; n++) {
      let build = resolve([]);
      const steps = n === 0 ? 0 : 1 + Math.floor(random() * 12);
      for (let step = 0; step < steps; step++) {
        const slots = build.slots.filter(slot => slot.options.length);
        if (!slots.length) break;
        const slot = pick(slots);
        const keep = build.config.filter(row => row.slotPath !== slot.slotPath && !row.slotPath.startsWith(slot.slotPath + '/'));
        build = resolve(random() < 0.12 ? keep : [...keep, {slotPath: slot.slotPath, itemId: pick(slot.options)}]);
      }
      build = resolve(build.config);
      const tunes = {};
      for (const row of build.mounted) {
        for (const id of pack.parts[row.itemId]?.tuneIds ?? []) {
          const control = curves.c(pack, row, id);
          if (!control || random() < 0.3) continue;
          (tunes[row.slotPath] ??= {})[id] = random() < 0.85 && control.enabled !== false ? pick(curves.n(control))
            : (random() - 0.5) * 2 * (Math.abs(Number(control.range?.maxValue)) || 10) * 1.3;
        }
      }
      let current, stockModes;
      try {
        const result = calculate(pack, {mode, tacticalEffective: true, tunes, resolvedLoadout: build, preservePrecision: true,
          trajectoryShotCount: 20});
        current = result.current;
        stockModes = result.base.weaponStats.supportedFireModes;
      } catch {
        continue; // the calculator cannot evaluate this build (missing profile); no value to compare
      }
      builds++;
      const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
      const withState = evaluator?.(build, tunes, state).detailedValues ?? {};
      const withoutState = evaluator?.(build, tunes).detailedValues ?? {};
      const all = detailedStatValues(pack, mode, build, tunes, modules);
      for (const id of ids) {
        if (unavailable.has(id)) {
          assert.equal(withState[id], undefined, `${pack.weaponId} ${mode} ${id}: unavailable stat evaluated`);
          continue;
        }
        assert(Number.isFinite(all[id]), `${pack.weaponId} ${mode} ${id}: ${all[id]}`);
        assert(Object.is(withState[id], withoutState[id]), `${pack.weaponId} ${mode} ${id}: state ${withState[id]} vs none ${withoutState[id]}`);
        assert(Object.is(withState[id], all[id]), `${pack.weaponId} ${mode} ${id}: evaluator ${withState[id]} vs values ${all[id]}`);
      }
      for (const id of plain) {
        const expected = detailedValue(current, id);
        if (detailedStats[id].value[0] === 'recoilSpan') {
          // The builder's 20-shot span from the calculator's own ADS chart (replotted as the builder does).
          const axis = detailedStats[id].value[1], profile = pack.handling.recoilProfiles[current.references.adsRecoilProfileId];
          const modes = current.weaponStats.supportedFireModes, pull = modes.includes('Auto') ? 'Continue' : 'Single';
          const points = recoilPoints(calculate.screeningChartContract.trajectory, profile, stockModes, modes,
            current.raw[`aim${pull}HorizontalRecoilScale`], current.raw[`aim${pull}VerticalRecoilScale`], 20);
          if (pull === 'Single' && axis === 'x') {
            // Every shot repeats the single/burst value; only a loop section would make later steps differ.
            const last = profile.singleShot?.horizontalValues?.length ?? 1, step = i => points[i].x - points[i - 1].x;
            for (let i = last + 1; i < 20; i++) assert(Math.abs(step(i) - step(last)) < 3e-5, `${pack.weaponId} shot ${i + 1} step`);
            triggerCharts++;
          }
          assert(Object.is(pointSpan(points, axis), withState[id]),
            `${pack.weaponId} ${mode} ${id}: chart span ${pointSpan(points, axis)} registry ${withState[id]}`);
          values++;
          continue;
        }
        if (expected === undefined) {
          // Not on the attribute result (weapon kick): the builder fills it from the registry.
          const filled = structuredClone(current);
          addDetailedValues(filled, pack, build, {mode, tacticalEffective: true, tunes}, modules);
          assert(Object.is(detailedValue(filled, id), withState[id]), `${pack.weaponId} ${mode} ${id}: display fill`);
          continue;
        }
        if (!Object.is(expected, withState[id])) {
          differing.set(id, differing.get(id) + 1);
          assert.fail(`${pack.weaponId} ${mode} ${id}: calculator ${expected} registry ${withState[id]}\n  ` +
            JSON.stringify({config: build.config, tunes}).slice(0, 400));
        }
        values++;
      }
      stock ??= withState;
    }
  }
}
assert(builds > 0 && values > 0);

// Camera shake (DeltaForceAPI amplitudes x the build's shake factor): M4A1 stock ADS pitch 0.645, and the FFC muzzle
// brake's folded factor; AN-94 has no API profile, so its four camera-shake stats are ignored.
{
  const m4 = JSON.parse(readFileSync(join(data, 'weapons', '18010000001.json'), 'utf8'));
  const stock = detailedStatValues(m4, 'sol', curves.o(m4, [], 'sol'), {}, modules);
  assert.equal(stock.adsCameraShakeVertical, m4.cameraShakeProfile.ads.pitch.amplitude);
  assert(Math.abs(stock.adsCameraShakeVertical - 0.645) < 1e-12);
  const muzzle = curves.o(m4, [], 'sol').slots.find(slot => slot.options.includes('13130000224'));
  const ffc = curves.o(m4, [{slotPath: muzzle.slotPath, itemId: '13130000224'}], 'sol');
  const withFfc = detailedStatValues(m4, 'sol', ffc, {}, modules);
  // The FFC's x0.84 plus its Stability +3 through the attribute curve: the kernel's folded factor, 0.6195.
  const factor = kernel.u(m4, ffc, {mode: 'sol', tacticalEffective: true, tunes: {}}).value('GRecoil_HShake', 1);
  assert(Math.abs(factor - 0.6195) < 1e-12, `FFC shake factor ${factor}`);
  assert.equal(withFfc.hipCameraShakeHorizontal, m4.cameraShakeProfile.hip.yaw.amplitude * factor);
  // A part that swaps in its own recoil row brings that row's shake (2026-12-21): the AKM Performance Barrel Combo's
  // row has 0.3965 / 0.157 against the AKM's 0.793 / 0.314.
  const akm = JSON.parse(readFileSync(join(data, 'weapons', '18010000006.json'), 'utf8'));
  const akmStock = detailedStatValues(akm, 'sol', curves.o(akm, [], 'sol'), {}, modules);
  assert(Math.abs(akmStock.adsCameraShakeVertical - 0.793) < 1e-12 && Math.abs(akmStock.adsCameraShakeHorizontal - 0.314) < 1e-12);
  const barrel = curves.o(akm, [{slotPath: '2', itemId: '13020000355'}], 'sol');
  const barrelState = kernel.u(akm, barrel, {mode: 'sol', tacticalEffective: true, tunes: {}});
  const withBarrel = detailedStatValues(akm, 'sol', barrel, {}, modules);
  const row = akm.handling.recoilProfiles[barrelState.references.adsRecoilProfileId].cameraShake;
  assert(Math.abs(row.pitch.amplitude - 0.3965) < 1e-12 && Math.abs(row.yaw.amplitude - 0.157) < 1e-12, 'barrel row shake');
  assert.equal(withBarrel.adsCameraShakeVertical, row.pitch.amplitude * barrelState.value('GRecoil_VShake', 1));
  assert.equal(withBarrel.adsCameraShakeHorizontal, row.yaw.amplitude * barrelState.value('GRecoil_HShake', 1));
  const an94 = JSON.parse(readFileSync(join(data, 'weapons', '18010000052.json'), 'utf8'));
  for (const id of ['adsCameraShakeVertical', 'adsCameraShakeHorizontal', 'hipCameraShakeVertical', 'hipCameraShakeHorizontal']) {
    assert(!ignoredStatIds(an94).includes(id), `AN-94 has ${id} (client shake, 2026-12-20)`);
  }
}
assert(triggerCharts > 0, 'no build without full auto checked');
assert(swappedBuilds > 0, 'no part selects a kick row');
console.log(`detailed-stat registry: ${ids.length} stats, ${weapons} weapons x 3 modes, ${builds} builds, ${swappedBuilds} builds on a part's kick row, ` +
  `${values} calculator values bit-identical`);
