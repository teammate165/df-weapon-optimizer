// DFTTK impact-model-6 weapon-motion projection, without breath or camera drift.
// Provenance and replay settings are in docs/recoil/absolute_kick_and_sway_sources.md.
const shots = 20;
const samples = 64;
const curveStepMs = 2;
const translationDecay = Math.exp(-curveStepMs / 80);
const verticalCoefficients = new WeakMap();
const verticalRmsBounds = new WeakMap();

function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

function curveAt(keys, time) {
  if (time <= keys[0][0]) return keys[0][1];
  if (time >= keys.at(-1)[0]) return keys.at(-1)[1];
  const next = keys.findIndex(key => key[0] > time);
  const [start, from, , leave, interpolation] = keys[next - 1];
  const [end, to, arrive] = keys[next];
  const width = end - start;
  const fraction = (time - start) / width;
  if (interpolation === 'Constant') return from;
  if (interpolation === 'Linear') return from + (to - from) * fraction;
  const square = fraction ** 2;
  const cube = square * fraction;
  return (2 * cube - 3 * square + 1) * from + (cube - 2 * square + fraction) * width * leave
    + (-2 * cube + 3 * square) * to + (cube - square) * width * arrive;
}

function interpolateSteps(timeMs, sample) {
  const index = timeMs / curveStepMs;
  const step = Math.floor(index);
  const from = sample(step);
  return from + (sample(step + 1) - from) * (index - step);
}

function decay(value, ms, duration) {
  return duration > 0 ? value * Math.exp(-3 * ms / 1000 / duration) : 0;
}

function verticalMotion(profile, scales, intervals) {
  const {axisScales: axis = {}, motionCurves: curves = {}, springKicks, gunKickTrans, firstFireKeep} = profile;
  const translations = gunKickTrans?.items ?? [];
  const firstFire = firstFireKeep?.rows ?? [];
  if ([...translations, ...firstFire].some(item => !curves[item.curve]?.length)) return null;
  const translation = [];
  const translationAt = step => {
    for (let index = translation.length; index <= step; index++) {
      const time = index * curveStepMs / 1000;
      const target = translations.reduce((sum, item) => sum + item.scale * curveAt(curves[item.curve], time), 0);
      translation.push(translationDecay * (translation.at(-1) ?? 0) + (1 - translationDecay) * target);
    }
    return translation[step];
  };
  const up = springKicks?.up;
  const impulse = up ? -0.7 * Math.sign(up.randValue.min) * scales.spring * scales.vertical
    * (axis.springUp ?? 1) * (axis.springVertical ?? 1) * (up.absRange.min + up.absRange.max) / 2 * up.kicksPerFire : 0;
  let elapsed = 0;
  let residual = 0;
  return Array.from({length: shots}, (_, index) => {
    if (index) {
      const interval = intervals[index - 1];
      elapsed += interval;
      residual = decay(residual + 0.0909255225219 * impulse, interval, up?.blendOutSeconds);
    }
    // At the next shot the previous shot's within-interval spring pulse has ended.
    const shift = (interpolateSteps(elapsed, translationAt) - translationAt(0))
      * -scales.random * scales.vertical * (axis.transVertical ?? 1) * (gunKickTrans?.verticalScale ?? 0);
    const held = firstFire.reduce((sum, item) => {
      const sample = step => {
        const time = step * curveStepMs / 1000;
        const fade = item.blendIn > 0 ? Math.min(time / item.blendIn, 1) : 1;
        return curveAt(curves[item.curve], Math.min(time / item.duration, 1)) * fade;
      };
      return sum + (interpolateSteps(elapsed, sample) - sample(0)) * item.amplitude;
    }, 0);
    return residual + 1.2258985188923 * shift + 0.5807720880616 * scales.spring * (profile.intensities?.gunKick ?? 1) * held;
  });
}

function draw(range, scale, random) {
  return ((range?.min ?? 0) + ((range?.max ?? 0) - (range?.min ?? 0)) * random()) * scale;
}

function stepToward(current, target, range, scale) {
  const low = (range?.min ?? 0) * scale;
  const high = (range?.max ?? 0) * scale;
  return current + Math.min(Math.max(low, high), Math.max(Math.min(low, high), target - current));
}

function verticalRmsCoefficients(profile, intervals) {
  let cache = verticalCoefficients.get(profile);
  if (!cache) verticalCoefficients.set(profile, cache = new Map());
  const key = JSON.stringify(intervals);
  const known = cache.get(key);
  if (known) return known;

  const springScales = {random: 0, spring: 1, horizontal: 0, vertical: 1};
  const spring = verticalMotion(profile, springScales, intervals);
  const residual = verticalMotion({...profile, firstFireKeep: {rows: []}}, springScales, intervals);
  const randomVertical = verticalMotion(profile, {random: 1, spring: 0, horizontal: 0, vertical: 1}, intervals);
  if (!spring || !residual || !randomVertical) return null;
  const {axisScales: axis = {}, randomKick, springKicks} = profile;
  if (!randomKick) return null;
  const sideSpring = springKicks?.leftRight;
  const coefficients = [];
  for (let sample = 0; sample < samples; sample++) {
    const random = seededRandom(1 + sample * 7919);
    random(); // Match the breath-phase draw in kickRms.
    let pitch = 0;
    for (let shot = 0; shot < shots; shot++) {
      if (shot) pitch = decay(pitch, intervals[shot - 1], randomKick.blendOutPitchSeconds);
      coefficients.push({residual: residual[shot], held: spring[shot] - residual[shot],
        random: randomVertical[shot] - 2.5 * pitch});
      random(); // Yaw draw.
      pitch = stepToward(pitch,
        draw(randomKick.pitch, axis.randomPitch ?? 1, random), randomKick.stepPitch,
        axis.stepRangePitch ?? 1);
      if (springKicks?.up) random();
      random(); // Side-spring direction draw.
      if (sideSpring) random(); // Side-spring magnitude draw.
    }
  }
  const result = {coefficients, count: samples * shots};
  if (cache.size >= 512) cache.clear();
  cache.set(key, result);
  return result;
}

// Conservative minimum vertical RMS over independent scale intervals. The
// trajectory is affine in spring*vertical, spring, and random*vertical.
// Relaxing correlations between those products can only lower this bound.
export function verticalRmsLowerBound(profile, intervals, randomRange, springRange, verticalRange) {
  if (!profile || !intervals?.length || !randomRange || !springRange || !verticalRange) return null;
  // Hot path: solver range splits call this millions of times with few distinct inputs. Resolve the
  // interval timeline by identity first, then key the result by the six range endpoints only.
  let byTimeline = verticalRmsBounds.get(profile);
  if (!byTimeline) verticalRmsBounds.set(profile, byTimeline = {identity: new WeakMap(), content: new Map()});
  let bounds = byTimeline.identity.get(intervals);
  if (!bounds) {
    const timelineKey = JSON.stringify(intervals);
    bounds = byTimeline.content.get(timelineKey);
    if (!bounds) byTimeline.content.set(timelineKey, bounds = {root: new Map(), size: 0});
    byTimeline.identity.set(intervals, bounds);
  }
  // Nested maps keyed by the endpoints themselves (SameValueZero, like the former string key),
  // looked up without allocating on the hit path.
  const r0 = randomRange[0], r1 = randomRange[1], s0 = springRange[0], s1 = springRange[1];
  const v0 = verticalRange[0], v1 = verticalRange[1];
  const known = bounds.root.get(r0)?.get(r1)?.get(s0)?.get(s1)?.get(v0)?.get(v1);
  if (known !== undefined) return known;
  const coefficients = verticalRmsCoefficients(profile, intervals);
  if (!coefficients) return null;
  const productRange = (a, b) => {
    const values = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
    return [Math.min(...values), Math.max(...values)];
  };
  const springVertical = productRange(springRange, verticalRange);
  const randomVertical = productRange(randomRange, verticalRange);
  let squared = 0;
  for (const row of coefficients.coefficients) {
    let low = 0, high = 0;
    let first = row.residual * springVertical[0], second = row.residual * springVertical[1];
    low += Math.min(first, second);
    high += Math.max(first, second);
    first = row.held * springRange[0]; second = row.held * springRange[1];
    low += Math.min(first, second);
    high += Math.max(first, second);
    first = row.random * randomVertical[0]; second = row.random * randomVertical[1];
    low += Math.min(first, second);
    high += Math.max(first, second);
    const minimumAbsolute = low <= 0 && high >= 0 ? 0 : Math.min(Math.abs(low), Math.abs(high));
    squared += minimumAbsolute * minimumAbsolute;
  }
  const result = Math.max(0, Math.sqrt(squared / coefficients.count) - 1e-9);
  if (bounds.size >= 4096) {bounds.root = new Map(); bounds.size = 0;}
  const endpoints = [r0, r1, s0, s1, v0, v1];
  let node = bounds.root;
  for (let i = 0; i < 5; i++) {
    let next = node.get(endpoints[i]);
    if (!next) node.set(endpoints[i], next = new Map());
    node = next;
  }
  node.set(endpoints[5], result);
  bounds.size++;
  return result;
}

export function gunStabilityTiming(pack, state, kernel, curves) {
  const kick = pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId]?.kickScales;
  const legacyFireRateMultiplier = kernel.s(pack, state.appliedParts).reduce((rate, row) =>
    rate * (1 + (Number(row.override.baseStatModifiers?.fireRate) || 0)), 1);
  const rpm = kernel.r({baseFireIntervalSeconds: pack.weapon.fireControl.fireIntervalSeconds,
    value: state.value, legacyFireRateMultiplier});
  const baseRpm = 60 / pack.weapon.fireControl.fireIntervalSeconds;
  const fireControl = kernel.n(pack, state.appliedParts, rpm / baseRpm, null, kernel.t(pack, state.value));
  // The 20-shot string continues past a smaller magazine without a reload, so every build of a
  // weapon with modeled timing has a value. Burst uses its repeatedBurst schedule. Mode comes from
  // the mounted parts, so attachments that enable a fire mode are covered.
  if (!['Auto', 'Single', 'Burst'].includes(fireControl.selectedFireMode) ||
      ['unmodeled', 'modeOnly'].includes(fireControl.scheduleStatus)) return null;
  const supportedRules = ['firstShotsRpm', 'intervalScaleSequence', 'repeatedBurst'];
  if (fireControl.fireScheduleRules?.some(rule => !supportedRules.includes(rule.mode))) return null;
  const timing = {...fireControl, fireRate: rpm};
  const intervals = Array.from({length: shots - 1}, (_, index) => curves.u(timing, index + 2));
  if (intervals.some(ms => !Number.isFinite(ms) || ms <= 0)) return null;
  const reference = kick?.gunKickScale || 1;
  return {intervals, reference, randomDefault: kick?.randomKickScale || 1};
}

export function kickRms(profile, scales, intervals) {
  const vertical = verticalMotion(profile, scales, intervals);
  if (!vertical?.every(Number.isFinite)) return null;
  const {axisScales: axis = {}, randomKick, springKicks} = profile;
  const sideSpring = springKicks?.leftRight;
  const yawScale = scales.random * scales.horizontal;
  const pitchScale = scales.random * scales.vertical;
  const sideScale = scales.spring * scales.horizontal * (axis.springLeftRight ?? 1) * (axis.springHorizontal ?? 1);
  let horizontalSquares = 0;
  let verticalSquares = 0;
  for (let sample = 0; sample < samples; sample++) {
    const random = seededRandom(1 + sample * 7919);
    random(); // The source stream reserves the first draw for the breath phase.
    let yaw = 0, pitch = 0, side = 0;
    for (let shot = 0; shot < shots; shot++) {
      if (shot) {
        const interval = intervals[shot - 1];
        yaw = decay(yaw, interval, randomKick.blendOutYawSeconds);
        pitch = decay(pitch, interval, randomKick.blendOutPitchSeconds);
        side = decay(side, interval, sideSpring?.blendOutSeconds);
      }
      horizontalSquares += (1.8 * (yaw + side)) ** 2;
      verticalSquares += (vertical[shot] - 2.5 * pitch) ** 2;
      yaw = stepToward(yaw, draw(randomKick.yaw, yawScale * (axis.randomYaw ?? 1), random),
        randomKick.stepYaw, yawScale * (axis.stepRangeYaw ?? 1));
      pitch = stepToward(pitch, draw(randomKick.pitch, pitchScale * (axis.randomPitch ?? 1), random),
        randomKick.stepPitch, pitchScale * (axis.stepRangePitch ?? 1));
      if (springKicks?.up) random(); // Preserve the source draw order.
      const direction = random() < 0.5 ? -1 : 1;
      if (sideSpring) side += direction * draw(sideSpring.absRange, sideScale, random) * (sideSpring.kicksPerFire ?? 1);
    }
  }
  return {
    gunStabilityHorizontalRms: Math.sqrt(horizontalSquares / (shots * samples)),
    gunStabilityVerticalRms: Math.sqrt(verticalSquares / (shots * samples)),
  };
}

export function addGunStability(pack, current, state, {curves, kernel, resultCache}) {
  if (!pack.firingKickProfile) return;
  const timing = gunStabilityTiming(pack, state, kernel, curves);
  if (!timing) return;
  const {intervals, reference} = timing;
  const kick = pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId]?.kickScales;
  const scales = {
    random: state.value('GGunkickRandom', kick?.randomKickScale || 1),
    spring: state.value('GGunkickSpring', kick?.springKickScale || 1),
    horizontal: state.value('GGunKickH', reference) * state.value('GGunkickH', 1) / reference,
    vertical: state.value('GGunKickV', reference) * state.value('GGunkickV', 1) / reference,
  };
  const cacheKey = resultCache ? JSON.stringify([scales, intervals]) : null;
  let result = cacheKey === null ? undefined : resultCache.get(cacheKey);
  if (result === undefined) {
    result = kickRms(pack.firingKickProfile, scales, intervals);
    if (cacheKey !== null && result) {
      if (resultCache.size >= 16384) resultCache.clear();
      resultCache.set(cacheKey, result);
    }
  }
  if (result && Object.values(result).every(Number.isFinite)) Object.assign(current.recoil, result);
}
