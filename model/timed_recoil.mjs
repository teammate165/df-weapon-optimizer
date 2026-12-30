export {nativeTimingTargets} from './stat_targets.mjs?v=09d098185be0f085';

export function firingTimingChoices(pack, mode, choices) {
  const overrides = pack.combat?.specialFire?.itemOverrides ?? {};
  const scheduleItems = new Set();
  for (const [item, override] of Object.entries(overrides)) {
    if (!['replace','clear'].includes(override.schedulePolicy) && !override.fireScheduleRules?.length &&
        !override.supportedModes) continue;
    scheduleItems.add(item);
    for (const required of override.requiresItemIds ?? []) scheduleItems.add(required);
  }
  const schedules = new Map();
  const rates = new Map();
  const classified = new Map();
  for (const {path, item} of choices) {
    if (!classified.has(item)) {
      const part = pack.parts[item];
      const operations = (pack.effectsByItemId?.[item]?.[mode] ??
        pack.effectSets?.[part?.effectSetIds?.[mode]]?.operations ?? [])
        .filter(({modifier, value}) => ['Initial', 'final'].includes(modifier) || Number(value) !== 0);
      // Trigger delay shifts the trace without changing its inter-shot gaps.
      const changesSchedule = scheduleItems.has(item) ||
        operations.some(({target}) => ['FireRateMode', 'FireCD', 'ChamberTime'].includes(target));
      const changesRate = overrides[item]?.baseStatModifiers?.fireRate ||
        operations.some(({target}) => target === 'GRateOfFire' || target === 'FireInterval');
      classified.set(item, changesSchedule ? schedules : changesRate ? rates : null);
    }
    const group = classified.get(item);
    if (group) {
      if (!group.has(path)) group.set(path,new Set());
      group.get(path).add(item);
    }
  }
  return [schedules,rates];
}

/** Shared suppressors that change fire rate: the Silent Suppressor, and in Warfare the Resonant Sniper Rifle Suppressor.
 * Sweeps and solver benchmarks forbid them: slower fire wins Lowest Recoil on most weapons, so they would decide the cases. */
export const SHARED_SUPPRESSORS = ['13130000169', '13130000181'];

/** Every part that changes the weapon's fire rate, fire modes or firing schedule in this mode. */
export function fireTimingParts(pack, mode) {
  return firingTimingChoices(pack, mode, Object.keys(pack.parts).map(item => ({path: '', item})))
    .flatMap(group => [...group.get('') ?? []]);
}

export function firingTimingSlotOrder(pack, mode, choices) {
  const order = new Set();
  for (const group of firingTimingChoices(pack,mode,choices)) {
    for (const path of [...group.keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
      let parent = '';
      for (const slot of path.split('/')) {
        parent = parent ? parent + '/' + slot : slot;
        order.add(parent);
      }
    }
  }
  return [...order];
}

// Source-chart coordinates with source fire schedules; no synthetic jitter,
// player compensation, recoil recovery, or guessed AN94 tightness coefficient.
export function summarizePath(points) {
  if(points.length<2) throw Error('At least two shots are required');
  const first=points[0], last=points.at(-1), seconds=(last.time_ms-first.time_ms)/1000;
  if(!(seconds>0)) throw Error('Shot times must increase');
  const xs=points.map(p=>p.x), ys=points.map(p=>-p.y);
  const signed=(first.y-last.y)/seconds;
  return {duration_ms:last.time_ms-first.time_ms,
    climb_model_units_per_second:Math.max(0,signed),
    signed_climb_model_units_per_second:signed,
    horizontal_drift_model_units_per_second:(last.x-first.x)/seconds,
    horizontal_span_model_units:Math.max(...xs)-Math.min(...xs),
    peak_upward_displacement_model_units:Math.max(0,...ys),
    maximum_distance_from_start_model_units:Math.max(...points.map(p=>Math.hypot(p.x,p.y))),
    first_shot_impulse_model_units:{x:first.x,up:-first.y},
    window:'first post-shot chart point to last post-shot chart point; first impulse reported separately'};
}

// The fire rate and whether the calculator draws the single-shot opening (the weapon has no other fire mode).
function chartSingle(pack, {appliedParts, value}, kernel) {
  const interval = pack.weapon.fireControl.fireIntervalSeconds;
  const baseRpm = interval > 0 ? 60 / interval : 0;
  const legacy = kernel.s(pack, appliedParts).reduce(
    (rate, row) => rate * (1 + (Number(row.override.baseStatModifiers?.fireRate) || 0)), 1);
  const rpm = kernel.r({baseFireIntervalSeconds: interval, value, legacyFireRateMultiplier: legacy});
  // The calculator chooses trajectory geometry before passing SDK timing to
  // `timedRecoil`'s timeline. Preserve both calls and their distinct inputs.
  const modes = kernel.n(pack, appliedParts, baseRpm > 0 ? rpm / baseRpm : 1).supportedModes;
  return {rpm, single: modes.length === 1 && modes[0] === 'Single'};
}

// Read the same three fields from the pinned native source without computing
// the stock comparison and unrelated display statistics for every layout.
function projectedCurrent(pack, state, count, kernel, calculate) {
  const chart = calculate.screeningChartContract;
  if (chart?.version !== 1 || chart.calculate !== calculate ||
      !['s','r','n','t','d','u'].every(key => chart.kernel?.[key] === kernel[key])) return null;
  const {references, value} = state;
  const weapon = pack.weapon;
  const h = pack.handling;
  const profile = h?.recoilProfiles?.[references.adsRecoilProfileId];
  if (!pack.combat?.bulletProfiles?.[references.bulletProfileId] ||
      !h?.movementProfiles?.[references.movementProfileId] ||
      !h?.aimingProfiles?.[references.aimingProfileId] ||
      !h?.spreadProfiles?.[references.waistSpreadProfileId] ||
      !h?.recoilProfiles?.[references.waistRecoilProfileId] ||
      !h?.spreadProfiles?.[references.adsSpreadProfileId] || !profile) return null;
  const {rpm, single} = chartSingle(pack, state, kernel);
  return {
    references,
    weaponStats: {
      fireRateRpm: rpm,
      magazineCapacity: Math.floor(value('GMagCapacity', weapon.ammunition.clipCapacity)),
    },
    recoil: {adsTrajectory: chart.trajectory(profile, value('GRecoil_H', 1), value('GRecoil_V', 1), single, count)},
  };
}

// `width`: each shot's random range width (max - min) instead of its pattern value, times the same section scale.
export function sourceChartCoefficients(profile, count, axis, single = false, width = false) {
  const continuous = profile.continuousFire;
  const active = continuous?.horizontalValues?.length || continuous?.verticalValues?.length;
  const opening = single && profile.singleShot ? profile.singleShot : active ? continuous : {...profile.singleShot,
    horizontalValues: profile.singleShot?.horizontalValues?.slice(0, 1),
    verticalValues: profile.singleShot?.verticalValues?.slice(0, 1)};
  const loop = profile.loop;
  const field = axis + 'Values', scale = axis + 'Scale';
  const initial = opening?.[field] ?? [], repeat = loop?.[field] ?? [];
  const openingCount = Math.max(opening?.horizontalValues?.length ?? 0, opening?.verticalValues?.length ?? 0);
  const loopCount = loop?.verticalValues?.length || loop?.horizontalValues?.length || 1;
  return Array.from({length: count}, (_, index) => {
    const repeating = index >= openingCount && repeat.length > 0;
    const values = repeating ? repeat : initial;
    const at = repeating ? (index - openingCount) % loopCount : index;
    const section = repeating ? loop : opening;
    // A per-shot range replaces the section range for its shot (inferred; docs/recoil/random_recoil.md#per-shot-ranges).
    const [lows = [], highs = []] = section?.[axis + 'RandomPerShot'] ?? [];
    const [low = 0, high = 0] = !width ? [] : at < lows.length ? [lows[at], highs[at]] : section?.[axis + 'Random'] ?? [];
    const coefficient = (width ? high - low : values[at] ?? values.at(-1) ?? 0) * (section?.[scale] || 1);
    if (!Number.isFinite(coefficient)) throw Error('Nonfinite chart coefficient');
    return coefficient;
  });
}

// Random recoil's multiplier per axis [horizontal, vertical] (docs/recoil/random_recoil.md#decision-2026-12-20):
// m = sqrt(1 + mean(σ²) / mean(p²)), p each shot's scaled pattern value, σ² = width² / 12 (a uniform range, inferred).
// m >= 1 exactly (sqrt is monotone), so pattern lower bounds that leave it out stay sound.
export function randomMultipliers(profile, count, single = false) {
  return ['horizontal', 'vertical'].map(axis => {
    const squares = width => sourceChartCoefficients(profile, count, axis, single, width).reduce((sum, x) => sum + x * x, 0);
    const pattern = squares(false);
    return pattern > 0 ? Math.sqrt(1 + squares(true) / 12 / pattern) : 1;
  });
}

// A drop in climb from one shot to the next is sudden above this many times the pattern's average climb: 1.22 (M249) was fine
// in game, 1.88 (AKM Performance Barrel Combo) was not (docs/optimization/recoil_generator.md#sudden-drops-2026-12-28).
export const SUDDEN_DROP = 1.5;
/** How far the climb of the first `count` chart shots falls too suddenly, at a vertical multiplier of 1; 0 for gentle changes. */
export function suddenDrop(profile, count, single = false) {
  const climb = sourceChartCoefficients(profile, count, 'vertical', single);
  const free = SUDDEN_DROP * (Math.max(0, climb.reduce((sum, c) => sum + c, 0)) / count);
  return climb.reduce((sum, c, i) => i ? sum + Math.max(0, climb[i - 1] - c - free) : sum, 0) / 10;
}

// Aim recovery between shots (docs/mechanics/game_client_weapon_mechanics.md#recoil): once a shot's push (`easeMs`) and a
// fitted delay are over, the weapon's recovery spring pulls the aim back from rest until the next shot.
export const RECOVERY_DELAY_MS = 2;
/** Share of the aim offset left when the next shot fires, in [0, 1]. Basic operations only, so Rust repeats it bit for bit:
 * the unit-frequency spring's transition a*I + b*A over a tiny step, doubled 14 times. */
export function recoveryFactor(gapMs, easeMs, [frequency, damping]) {
  const rest = gapMs - easeMs - RECOVERY_DELAY_MS;
  if (!(rest > 0)) return 1;
  const h = 2 * Math.PI * frequency * rest / 1000 / 16384;
  let a = 1 - h * h / 2 + damping * h * h * h / 3;
  let b = h - damping * h * h + (4 * damping * damping - 1) * h * h * h / 6;
  for (let i = 0; i < 14; i++) [a, b] = [a * a - b * b, 2 * a * b - 2 * damping * b * b];
  return Math.max(0, Math.min(1, a));
}

/** The chart points of `path` (`timedRecoil`) with recovery between shots, under the recoil multipliers `h` and `v`. */
export function recoveredPoints(pack, profile, path, h, v) {
  const spring = pack.weapon.recoilRecovery, easeMs = profile.easeSeconds * 1000;
  if (!spring || !(easeMs > 0) || !path.gaps.some(gap => gap > easeMs + RECOVERY_DELAY_MS)) return path.points;
  const axis = (name, multiplier, sign) => {
    let sum = 0;
    return sourceChartCoefficients(profile, path.points.length, name, path.single).map((c, i) => {
      if (i) sum *= recoveryFactor(path.gaps[i], easeMs, spring[name]);
      sum += sign * (c * multiplier / 10);
      return Math.round((sum + 2 ** -52) * 1e5) / 1e5;
    });
  };
  const xs = axis('horizontal', h, 1), ys = axis('vertical', v, -1);
  return path.points.map((p, i) => ({...p, x: xs[i], y: ys[i]}));
}

// Score the post-shot trace for one trigger pull, starting at settled aim. Every shot reads the client's
// SingleOrBurstShootRecoil: its values in order, the last one repeated, never the loop section
// (docs/mechanics/game_client_weapon_mechanics.md#m16a4-burst-check-2026-12-22), times the recoil multipliers with the
// `GRecoil_*_singleorburst` bonuses added.
// Sideways recoil counts this many times vertical (user's in-game M16A4 test, 2026-12-25;
// docs/optimization/recoil_generator.md#burst-and-single-fire-2026-12-25). `TRIGGER_SIDEWAYS_WEIGHT` in chart.rs repeats it.
export const TRIGGER_SIDEWAYS_WEIGHT = 4;
export function createTriggerPattern(pack, stockState, fireControl, calculate, kernel, norm) {
  const chart = calculate?.screeningChartContract;
  const profiles = Object.fromEntries(Object.entries(pack.handling.recoilProfiles)
    .map(([id, profile]) => [id, {...profile, loop: undefined}]));
  const multiplier = (state, axis) => kernel.j(state.numeric.buckets, `GRecoil_${axis}`, `GRecoil_${axis}_singleorburst`, 1);
  const single = fireControl.selectedFireMode === 'Single';
  const shots = single ? 1 : fireControl.burstCount;
  const stockProfile = profiles[stockState.references.adsRecoilProfileId];
  const trajectory = (profile, horizontal, vertical) => {
    if (!profile) throw Error('Missing trigger recoil profile');
    return chart.trajectory(profile, horizontal, vertical, true, shots);
  };
  const usesChart = Number.isInteger(shots) && shots >= 1 && shots <= 200 &&
    chart?.version === 1 && chart.calculate === calculate && chart.kernel?.u === kernel.u && stockProfile &&
    trajectory(stockProfile, multiplier(stockState, 'H'), multiplier(stockState, 'V'))
      .some(({x, y}) => x !== 0 || y !== 0);
  const multipliers = new Map();
  const randomMultiplier = id => {
    if (!usesChart || !profiles[id]) return [1, 1];
    if (!multipliers.has(id)) multipliers.set(id, randomMultipliers(profiles[id], shots, true));
    return multipliers.get(id);
  };
  return {
    kind: (single ? 'single' : 'burst') + (usesChart ? '-trigger-chart-v3' : '-trigger-multiplier-v2'),
    shots: Number.isInteger(shots) && shots > 0 ? shots : null,
    randomMultiplier,
    // The largest sideways and vertical displacement of one trigger pull, random recoil included.
    axes(state) {
      const horizontal = multiplier(state, 'H'), vertical = multiplier(state, 'V');
      if (!usesChart) return {horizontal, vertical};
      const id = state.references.adsRecoilProfileId, [mh, mv] = randomMultiplier(id);
      const points = trajectory(profiles[id], horizontal, vertical), ys = points.map(({y}) => y);
      return {horizontal: Math.max(0, ...points.map(({x}) => Math.abs(x))) * mh, vertical: (Math.max(0, ...ys) - Math.min(0, ...ys)) * mv};
    },
    score(state) {
      const horizontal = multiplier(state, 'H'), vertical = multiplier(state, 'V');
      if (!usesChart) return norm(horizontal, vertical);
      const id = state.references.adsRecoilProfileId, [mh, mv] = randomMultiplier(id);
      const points = trajectory(profiles[id], horizontal, vertical);
      // Rust repeats this operation order bit for bit.
      return TRIGGER_SIDEWAYS_WEIGHT * (Math.max(0, ...points.map(({x}) => Math.abs(x))) * mh) +
        Math.max(0, ...points.map(({y}) => y)) * mv - Math.min(0, ...points.map(({y}) => y)) * mv;
    },
  };
}

// Internal scoring can compare an abstract 20-point profile for a candidate
// magazine below 20. Normal diagnostic callers always enforce capacity.
export function timedRecoil(pack, build, tunes, request, modules, {
  abstractProfile=false, state:knownState, pointsOnly=false,
}={}) {
  const {calculate,curves,kernel}=modules;
  const count=request.shot_count??20;
  if(!Number.isInteger(count)||count<2||count>200) throw Error('shot_count must be an integer from 2 to 200');
  const options={tacticalEffective:true,mode:request.mode,resolvedLoadout:build,tunes,preservePrecision:true,trajectoryShotCount:count};
  const projected=pointsOnly&&knownState&&projectedCurrent(pack,knownState,count,kernel,calculate);
  const current=projected||calculate(pack,options).current;
  const state=knownState??kernel.u(pack,build,{tacticalEffective:true,mode:request.mode,tunes});
  const rpm=current.weaponStats.fireRateRpm;
  const baseRpm=60/pack.weapon.fireControl.fireIntervalSeconds;
  // Include SDK interval/burst changes as well as explicit special schedules.
  const fc=kernel.n(pack,state.appliedParts,rpm/baseRpm,null,kernel.t(pack,state.value));
  const common={model_version:'timed-source-chart-v1',units:'model units; angular calibration unverified',
    input_assumption:'No compensation or reaction; one fully reset uninterrupted firing string',
    requested_shots:count,capacity:current.weaponStats.magazineCapacity,fire_control:fc,
    recoil_profile_id:current.references.adsRecoilProfileId,
    chart_point_semantics:'Cumulative source post-shot recoil; not validated bullet impact positions',
    global_verified:false};
  if(request.firing==='spam') return {...common,status:'unavailable',reason:'Cadence-dependent recoil/reset dynamics are not measured; source single-shot multipliers are insufficient'};
  if(fc.scheduleStatus==='unmodeled'||fc.scheduleStatus==='modeOnly') return {...common,status:'unavailable',reason:'Source firing schedule is not modeled'};
  if(fc.selectedFireMode!=='Auto') return {...common,status:'unavailable',reason:'Weapon requires a prescribed single/burst trigger cadence; continuous hold is not supported'};
  if(!abstractProfile&&count>current.weaponStats.magazineCapacity) return {...common,status:'unavailable',reason:'Requested shots exceed this build magazine; no reload or silent truncation is modeled'};
  const rules=fc.fireScheduleRules??[];
  if(rules.some(r=>!['firstShotsRpm','intervalScaleSequence','repeatedBurst'].includes(r.mode))) return {...common,status:'unavailable',reason:'Unknown schedule rule'};
  const timeline={...fc,fireRate:rpm};
  let elapsed=0;
  const gaps=[0];
  const points=current.recoil.adsTrajectory.map((p,index)=> {
    if(index) {
      const interval=curves.u(timeline,index+1);
      if(!(Number.isFinite(interval)&&interval>0)) throw Error('Invalid source firing interval');
      elapsed+=interval;
      gaps.push(interval);
    }
    if(pointsOnly)return {time_ms:elapsed,x:p.x,y:p.y};
    const previous=index?current.recoil.adsTrajectory[index-1]:{x:0,y:0};
    return {shot:index+1,time_ms:elapsed,x:p.x,y:p.y,
      pre_shot_aim_proxy:{x:previous.x,y:previous.y}};
  });
  if(points.length!==count) throw Error('Source trajectory count mismatch');
  if(pointsOnly)return {status:'modeled',points,gaps,single:chartSingle(pack,state,kernel).single};
  const opening=rules.find(r=>r.mode==='firstShotsRpm');
  return {...common,status:'modeled',points,metrics:summarizePath(points),
    pre_shot_aim_proxy_note:'Previous cumulative impulse before this shot, starting at zero. Consistent with lab hit-before-kick ordering; omits smoothing, spread, jitter and between-shot recovery. Not a measured impact simulation.',
    opening:opening?{shots:opening.shots,metrics:count>=opening.shots?summarizePath(points.slice(0,opening.shots)):null,
      sustained_metrics:count-opening.shots>=2?summarizePath(points.slice(opening.shots)):null,
      note:'Opening timing and per-shot recoil shape are independent source inputs; third-shot boundary and reset remain unverified'}:null};
}
