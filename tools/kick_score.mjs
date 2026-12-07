// Lowest Recoil kick score (docs/superpowers/specs/2026-12-07-lowest-recoil-kick-design.md).
//
//   gH = (GGunKickH * GGunkickH) / reference          (likewise gV)
//   H  = gH * (h.random * R + h.spring * S)            R = GGunkickRandom, S = GGunkickSpring
//   kick = H * H + V * V
//
// Felt form (weapons with a firing-kick profile): the coefficients turn R and S into the registry's unit kicks
// (builder/detailed-stats.mjs randomKick/springKick) divided by the felt level L, so kick = (H/L)² + (V/L)².
// Relative form (no profile): each axis is divided by its stock value, so stock scores 2.
// The operation order above is part of the contract: the Accelerated solver (scorer.rs) repeats it bit for bit.
// Dual-host: no Node-only APIs.

export const KICK_FELT_LEVEL = 0.2;

const behaviorOf = pack => pack.handling?.weaponBehaviorProfiles?.[pack.weapon?.references?.weaponBehaviorProfileId];

function base(pack) {
  const kick = behaviorOf(pack)?.kickScales;
  return {reference: kick?.gunKickScale || 1, fallbacks: {random: kick?.randomKickScale ?? 1, spring: kick?.springKickScale ?? 1}};
}

function feltAxis(profile, range, randomScale, spring, springScales) {
  const axis = profile.axisScales ?? {};
  const scale = key => axis[key] ?? 1;
  const width = profile.randomKick[range].max - profile.randomKick[range].min;
  const kick = profile.springKicks?.[spring];
  const amplitude = kick ? (kick.absRange.min + kick.absRange.max) / 2 * (kick.kicksPerFire ?? 1) : 0;
  return {random: width * scale(randomScale) / KICK_FELT_LEVEL,
    spring: springScales.reduce((product, key) => product * scale(key), amplitude) / KICK_FELT_LEVEL};
}

/** Per-weapon coefficients of the kick score. `stockState` is the kernel state of the stock build. */
export function kickCoefficients(pack, stockState) {
  const {reference, fallbacks} = base(pack);
  const profile = pack.firingKickProfile;
  if (profile?.randomKick) {
    return {form: 'felt', reference, fallbacks,
      h: feltAxis(profile, 'yaw', 'randomYaw', 'leftRight', ['springLeftRight', 'springHorizontal']),
      v: feltAxis(profile, 'pitch', 'randomPitch', 'up', ['springUp', 'springVertical'])};
  }
  const value = (target, fallback) => stockState.value(target, fallback);
  const sum = value('GGunkickRandom', fallbacks.random) + value('GGunkickSpring', fallbacks.spring);
  const axis = (kick, modifier) => {
    const c = 1 / (((value(kick, reference) * value(modifier, 1)) / reference) * sum);
    return {random: c, spring: c};
  };
  return {form: 'relative', reference, fallbacks, h: axis('GGunKickH', 'GGunkickH'), v: axis('GGunKickV', 'GGunkickV')};
}

/** The kick score of one state. `value(target, fallback)` reads the resolved stat (kernel state `value`). */
export function kickScore(c, value) {
  const random = value('GGunkickRandom', c.fallbacks.random);
  const spring = value('GGunkickSpring', c.fallbacks.spring);
  const gH = (value('GGunKickH', c.reference) * value('GGunkickH', 1)) / c.reference;
  const gV = (value('GGunKickV', c.reference) * value('GGunkickV', 1)) / c.reference;
  const h = gH * (c.h.random * random + c.h.spring * spring);
  const v = gV * (c.v.random * random + c.v.spring * spring);
  return h * h + v * v;
}

/**
 * A lower bound of the kick score over a box. `range(target, fallback)` gives the [lo, hi] a target can take
 * ([fallback, fallback] when nothing writes it). With every lower end and coefficient nonnegative the score is
 * nondecreasing in each input, and so is each rounded operation (round to nearest is monotone), so the score at the
 * lower ends, in the same operation order, is at most the score of every member. Otherwise 0, which cuts nothing.
 */
export function kickScoreLower(c, range) {
  const lows = new Map();
  const low = (target, fallback) => {
    const value = range(target, fallback)[0];
    lows.set(target, value);
    return value;
  };
  const score = kickScore(c, low);
  const coefficients = [c.reference, c.h.random, c.h.spring, c.v.random, c.v.spring];
  if (!(c.reference > 0) || coefficients.some(value => !(value >= 0) || !Number.isFinite(value)) ||
    [...lows.values()].some(value => !(value >= 0) || !Number.isFinite(value)) || !Number.isFinite(score)) return 0;
  return score;
}
