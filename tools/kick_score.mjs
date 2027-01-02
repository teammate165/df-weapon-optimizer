// Lowest Recoil kick score (docs/superpowers/specs/2026-12-07-lowest-recoil-kick-design.md).
//
//   gH = (GGunKickH * GGunkickH) / reference          (likewise gV)
//   H  = gH * ((h.random * R + h.spring * S) + h.constant)    R = GGunkickRandom, S = GGunkickSpring
//   kick = H * H + V * V, the h coefficients already times KICK_SIDEWAYS_WEIGHT
//   climb = gV * (v.climb * S)       chart patterns only: the steady upward kick of 19 shots, in chart units
//
// Felt form (weapons with a firing-kick profile): the coefficients turn R and S into the registry's unit kicks
// (builder/detailed-stats.mjs randomKick/springKick) divided by the felt level L, so kick = (2·H/L)² + (V/L)²; the
// constant is 0. Gun-kick form (no firing animation of its own, 9 weapons): the client gives them no random or spring
// kick, so R and S count for nothing and each axis is its gun kick over the stock value (constant 1/stock gH), sideways doubled: stock
// scores 5 (docs/mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20).
// Parts can select another firing-animation row (`FIRING_ANIM_TARGET`, data/client_firing_anim.json): `row` holds
// the coefficients per row, and the build's resolved row picks them. Only weapons with
// a kick of their own carry rows (tools/client_packs.py), so a part's kick never counts on a gun-kick weapon.
// The operation order above is part of the contract: the Rust solver (scorer.rs) repeats it bit for bit.
// Dual-host: no Node-only APIs.

export const KICK_FELT_LEVEL = 0.2;
// Sideways kick against vertical, from in-game AKM pairs (docs/optimization/recoil_generator.md#horizontal-kick-test-2026-12-27).
// Carried by the coefficients, so the Rust solver gets it with the model.
export const KICK_SIDEWAYS_WEIGHT = 2;
// The steady upward kick pushes the aim up with every shot, as the chart's climb does, so a chart pattern counts it there and not as
// kick, when the caller asks for it (`chart` below). No preset does since 2027-01-02 (docs/optimization/recoil_generator.md#back-to-60-25-15-2027-01-02).
// Shots after the first of 20.
const CLIMB_SHOTS = 19;
export const FIRING_ANIM_TARGET = 'WeaponAppearanceTable.FiringAnimId';

const behaviorOf = pack => pack.handling?.weaponBehaviorProfiles?.[pack.weapon?.references?.weaponBehaviorProfileId];

function base(pack) {
  const kick = behaviorOf(pack)?.kickScales;
  return {reference: kick?.gunKickScale || 1, fallbacks: {random: kick?.randomKickScale ?? 1, spring: kick?.springKickScale ?? 1}};
}

function feltAxis(profile, range, randomScale, spring, springScales) {
  const axis = profile.axisScales ?? {};
  const scale = key => axis[key] ?? 1;
  const {min, max} = profile.randomKick[range];
  const width = (max - min) + Math.abs((min + max) / 2); // spread plus drift, as randomKick in detailed-stats.mjs
  const kick = profile.springKicks?.[spring];
  const amplitude = kick ? (kick.absRange.min + kick.absRange.max) / 2 * (kick.kicksPerFire ?? 1) : 0;
  return {random: width * scale(randomScale) / KICK_FELT_LEVEL,
    spring: springScales.reduce((product, key) => product * scale(key), amplitude) / KICK_FELT_LEVEL};
}

/** How long the weapon's own kick takes to come back, in seconds: its four parts' fade times weighted by their size at
 * stock (the client's curve lengths). 0: no kick of its own, so no fade. */
export function kickFadeSeconds(pack) {
  const profile = pack.firingKickProfile;
  if (!profile?.randomKick) return 0;
  const {randomKick, springKicks} = profile;
  let size = 0, sum = 0;
  for (const [range, fade, spring, randomScale, springScales] of [
    ['yaw', randomKick.yawFadeSeconds, 'leftRight', 'randomYaw', ['springLeftRight', 'springHorizontal']],
    ['pitch', randomKick.pitchFadeSeconds, 'up', 'randomPitch', ['springUp', 'springVertical']]]) {
    const axis = feltAxis(profile, range, randomScale, spring, springScales);
    size += axis.random + axis.spring;
    sum += axis.random * fade + axis.spring * (springKicks?.[spring]?.fadeSeconds ?? 0);
  }
  return size > 0 ? sum / size : 0;
}

/** Per-weapon coefficients of the kick score. `stockState` is the kernel state of the stock build; `chart`: the steady upward kick
 * of a chart pattern counts as climb (`steadyClimb`) instead of kick. */
export function kickCoefficients(pack, stockState, chart = false) {
  const {reference, fallbacks} = base(pack);
  const own = pack.firingKickProfile?.randomKick ? pack.firingKickProfile : null;
  const value = (target, fallback) => stockState.value(target, fallback);
  const gun = (kick, modifier) => own ? 0 : 1 / ((value(kick, reference) * value(modifier, 1)) / reference);
  const constant = {h: gun('GGunKickH', 'GGunkickH'), v: gun('GGunKickV', 'GGunkickV')};
  const sideways = ({random, spring, constant}) => ({random: random * KICK_SIDEWAYS_WEIGHT, spring: spring * KICK_SIDEWAYS_WEIGHT,
    constant: constant * KICK_SIDEWAYS_WEIGHT});
  const upward = ({random, spring, constant}) => chart ? {random, spring: 0, constant, climb: CLIMB_SHOTS * KICK_FELT_LEVEL * spring} : {random, spring, constant};
  const axes = profile => profile
    ? {h: sideways({...feltAxis(profile, 'yaw', 'randomYaw', 'leftRight', ['springLeftRight', 'springHorizontal']), constant: constant.h}),
      v: upward({...feltAxis(profile, 'pitch', 'randomPitch', 'up', ['springUp', 'springVertical']), constant: constant.v})}
    : {h: sideways({random: 0, spring: 0, constant: constant.h}), v: {random: 0, spring: 0, constant: constant.v}};
  const c = {form: own ? 'felt' : 'gunkick', reference, fallbacks, ...axes(own)};
  const rows = Object.entries(pack.firingKickRows ?? {});
  // `own`: the row the weapon fires with when no part selects one (0: no firing animation, or a bolt-action row).
  if (rows.length) c.row = {target: FIRING_ANIM_TARGET, own: own?.firingAnimId ?? 0,
    variants: Object.fromEntries(rows.map(([id, profile]) => [id, axes(profile)]))};
  return c;
}

/** The coefficients of the build's firing-animation row. */
function rowCoefficients(c, value) {
  if (!c.row) return c;
  const id = value(c.row.target, c.row.own);
  if (id === c.row.own) return c;
  const variant = c.row.variants[String(id)];
  if (!variant) throw Error(`No kick coefficients for firing-animation row ${id}`);
  return variant;
}

/** The kick score of one state. `value(target, fallback)` reads the resolved stat (kernel state `value`). */
export function kickScore(c, value) {
  const k = rowCoefficients(c, value);
  const random = value('GGunkickRandom', c.fallbacks.random);
  const spring = value('GGunkickSpring', c.fallbacks.spring);
  const gH = (value('GGunKickH', c.reference) * value('GGunkickH', 1)) / c.reference;
  const gV = (value('GGunKickV', c.reference) * value('GGunkickV', 1)) / c.reference;
  const h = gH * ((k.h.random * random + k.h.spring * spring) + k.h.constant);
  const v = gV * ((k.v.random * random + k.v.spring * spring) + k.v.constant);
  return h * h + v * v;
}

/** How far 19 shots' steady upward kick pushes the aim up, in the chart's units; 0 unless the coefficients are a chart pattern's. */
export function steadyClimb(c, value) {
  const {climb = 0} = rowCoefficients(c, value).v;
  const gV = (value('GGunKickV', c.reference) * value('GGunkickV', 1)) / c.reference;
  return gV * (climb * value('GGunkickSpring', c.fallbacks.spring));
}

/** The coefficients of every row a box can select (`range` of the row target). */
function boxRows(c, range) {
  if (!c.row) return [c];
  const [lo, hi] = range(c.row.target, c.row.own);
  return [[c.row.own, c], ...Object.entries(c.row.variants).map(([id, k]) => [Number(id), k])]
    .filter(([id]) => lo <= id && id <= hi).map(([, k]) => k);
}

/**
 * A lower bound of the kick score over a box. `range(target, fallback)` gives the [lo, hi] a target can take
 * ([fallback, fallback] when nothing writes it). With every lower end and coefficient nonnegative the score is
 * nondecreasing in each input, and so is each rounded operation (round to nearest is monotone), so the score at the
 * lower ends, in the same operation order, is at most the score of every member with that row's coefficients;
 * otherwise 0, which cuts nothing. The bound is the least over the rows the box can select.
 */
export function kickScoreLower(c, range) {
  const rows = boxRows(c, range);
  if (!rows.length) return 0;
  return Math.min(...rows.map(k => {
    const lows = new Map();
    const low = (target, fallback) => {
      const value = range(target, fallback)[0];
      lows.set(target, value);
      return value;
    };
    const score = kickScore({...c, row: undefined, h: k.h, v: k.v}, low);
    const coefficients = [c.reference, ...[k.h, k.v].flatMap(pair => [pair.random, pair.spring, pair.constant])];
    if (!(c.reference > 0) || coefficients.some(value => !(value >= 0) || !Number.isFinite(value)) ||
      [...lows.values()].some(value => !(value >= 0) || !Number.isFinite(value)) || !Number.isFinite(score)) return 0;
    return score;
  }));
}
