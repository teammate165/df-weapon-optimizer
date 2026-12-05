// The detailed-stat registry: the one place a detailed stat is defined. Adding or removing a stat is a change
// to one entry of `detailedStats`; every consumer (builder UI, request validation, the JS evaluator, Exact
// ordinary's bounds, stat directions, the Accelerated exporter and the Rust solver) reads it from here.
//
// Each entry:
//   label, unit       display.
//   direction         'max': the limit is an upper bound (value <= limit); 'min': a lower bound.
//   path              where the calculator's attribute result (`attributes.mjs` `current`) shows the value; the
//                     builder's stat display reads it there.
//   value             how the value is computed from a build's native kernel state, as an expression (below).
//                     tests/detailed_stat_registry.mjs checks it bit for bit against `path` on every weapon.
//   requires          pack fields the value needs; a limit on a pack without them is ignored and reported
//                     (`ignored_stat_limits`), never failed.
//   feeds             main stats that move the value, and whether raising one helps the limit
//                     (tools/stat_directions.mjs; tests/stat_directions.mjs checks the declarations).
//   lossAligned       the value only grows with Lowest Recoil's loss inputs, so a position that is better or equal
//                     for the loss is better or equal for this limit (Exact ordinary keeps its score reductions).
//   solver            solvers that support a limit on it: 'exact' (Exact ordinary, Anytime, Coordinate passes)
//                     and 'accelerated' (the Accelerated solver interprets `value` from the exported model).
//
// Expressions are arrays, interpreted with JavaScript's semantics (`evaluateDetailedStat` below; the Rust port in
// solver/accelerated/src/stats.rs):
//   ['value', target, fallback]   the kernel's `value(target, fallback)`: the folded bucket over the fallback
//                                 (an undefined fallback takes the kernel default, `baseTargets[target] || 0`).
//   ['read', source, ...keys]     pack data through the build's references (`detailedStatSources`); undefined
//                                 when missing (optional chaining).
//   ['num', c]  ['or', a, b] (a || b)  ['add', a, b]  ['mul', a, b]  ['div', a, b]  ['fround', a]  ['floor', a]
//   ['ratioToBase', a]            a / (a on the stock build without tactical effects), or 1 when that is 0
//                                 (the calculator's normalization of `current` by `base`).
//   ['overrideProduct', field]    the product of (1 + baseStatModifiers[field]) over the applied special-fire
//                                 overrides, in the kernel's order.
//   ['gunStability', axis]        Gun Stability RMS (`tools/gun_stability.mjs`), 'horizontal' or 'vertical'.
//
// Browser-safe and dependency-free: the static site ships it as /detailed-stats.mjs.

const value = (target, fallback) => ['value', target, fallback];
const read = (source, ...keys) => ['read', source, ...keys];
const num = c => ['num', c];

export const detailedStats = {
  adsTime: {label: 'ADS time', unit: 'ms', direction: 'max', path: ['handling', 'adsTimeMs'],
    value: ['floor', ['mul', ['fround', value('GAiming_ADSTime', read('aiming', 'adsOnTimeSeconds'))], num(1000)]],
    feeds: {handling: 'higher'}},
  adsSpeed: {label: 'ADS movement speed', unit: 'm/s', direction: 'min', path: ['handling', 'adsMoveSpeed'],
    value: ['mul', ['div', value('GMovement_WalkSpeed', read('movement', 'walkSpeedCmPerSecond')), num(100)],
      ['add', num(1), value('GMovement_ADSSpeed', read('movement', 'adsMovementModifier'))]],
    feeds: {handling: 'higher'}},
  velocity: {label: 'Muzzle velocity', unit: 'm/s', direction: 'min', path: ['weaponStats', 'muzzleVelocityMps'],
    value: ['div', ['mul', value('GBullet_Velocity', read('bullet', 'initialSpeedCmPerSecond')),
      ['overrideProduct', 'muzzleVelocity']], num(100)],
    feeds: {range: 'higher'}},
  horizontal: {label: 'Horizontal recoil', unit: '×', direction: 'max', path: ['recoil', 'autoHorizontal'],
    value: ['ratioToBase', value('GRecoil_H', num(1))], feeds: {control: 'higher'}, lossAligned: true},
  vertical: {label: 'Vertical recoil', unit: '×', direction: 'max', path: ['recoil', 'autoVertical'],
    value: ['ratioToBase', value('GRecoil_V', num(1))], feeds: {control: 'higher'}, lossAligned: true},
  randomKick: {label: 'Random weapon kick', unit: '×', direction: 'max', path: ['recoil', 'randomKick'],
    value: value('GGunkickRandom', ['or', read('behavior', 'kickScales', 'randomKickScale'), num(1)]),
    feeds: {control: 'higher'}, lossAligned: true},
  springKick: {label: 'Spring weapon kick', unit: '×', direction: 'max', path: ['recoil', 'springKick'],
    value: value('GGunkickSpring', ['or', read('behavior', 'kickScales', 'springKickScale'), num(1)]),
    feeds: {control: 'higher'}, lossAligned: true},
  gunStabilityHorizontalRms: {label: 'Horizontal Gun Stability', unit: 'units', direction: 'max',
    path: ['recoil', 'gunStabilityHorizontalRms'], value: ['gunStability', 'horizontal'], requires: ['firingKickProfile'],
    feeds: {control: 'higher'}},
  gunStabilityVerticalRms: {label: 'Vertical Gun Stability', unit: 'units', direction: 'max',
    path: ['recoil', 'gunStabilityVerticalRms'], value: ['gunStability', 'vertical'], requires: ['firingKickProfile'],
    feeds: {control: 'higher'}},
  breath: {label: 'Breath sway range', unit: '°', direction: 'max', path: ['stability', 'breathRangeDeg'],
    value: value('WeaponAppearanceTable.HoldBreathId.StandBreathFactor',
      ['mul', read('weapon', 'sway', 'baseBreathRangeDegrees'), value('GBreathScale', num(1))]),
    feeds: {stability: 'higher'}},
  movementSway: {label: 'ADS movement sway', unit: '×', direction: 'max', path: ['stability', 'moveStability'],
    value: value('AimMoveGunSway', ['or', read('behavior', 'movementScales', 'cameraScale'), num(1)]),
    feeds: {stability: 'higher'}},
};
for (const stat of Object.values(detailedStats)) {
  stat.requires ??= [];
  stat.lossAligned ??= false;
  stat.solver ??= ['exact', 'accelerated'];
}

// What each `requires` key means to a user (the builder names the missing data).
export const detailedStatRequirements = {firingKickProfile: 'firing-kick data'};

// Pack data an expression reads (`read`): a profile table chosen by one of the build's resolved references, or a
// fixed object. `referenceTargets`: the operation targets that replace the reference, by mode (`kernel.mjs` P).
export const detailedStatSources = {
  aiming: {reference: 'aimingProfileId', table: ['handling', 'aimingProfiles'], referenceTargets: {}},
  movement: {reference: 'movementProfileId', table: ['handling', 'movementProfiles'],
    referenceTargets: {bd: 'MovementSpeedId', sol: 'MovementSpeedId', mp: 'BattlefieldMovementSpeedId'}},
  bullet: {reference: 'bulletProfileId', table: ['combat', 'bulletProfiles'],
    referenceTargets: {bd: 'BulletFlyingId', sol: 'BulletFlyingId', mp: 'BulletFlyingId_Breakthrough'}},
  behavior: {weaponReference: 'weaponBehaviorProfileId', table: ['handling', 'weaponBehaviorProfiles']},
  weapon: {object: ['weapon']},
};

const dig = (object, keys) => keys.reduce((at, key) => at?.[key], object);

/** The object a `read` source resolves to for these references (undefined when missing). */
export function detailedStatSourceObject(pack, source, references) {
  const s = detailedStatSources[source];
  if (!s) throw Error('Unknown detailed-stat source ' + source);
  if (s.object) return dig(pack, s.object);
  const table = dig(pack, s.table);
  const id = s.reference ? references?.[s.reference] : pack.weapon?.references?.[s.weaponReference];
  return table?.[id];
}

/** Every target an expression reads with `value`, and whether it has a Gun Stability term. */
export function detailedStatInputs(expression) {
  const targets = new Set();
  let gunStability = false;
  const walk = e => {
    if (!Array.isArray(e)) return;
    if (e[0] === 'value') targets.add(e[1]);
    if (e[0] === 'gunStability') gunStability = true;
    if (e[0] !== 'read' && e[0] !== 'num') e.slice(1).forEach(walk);
  };
  walk(expression);
  return {targets: [...targets], gunStability};
}

/**
 * Evaluate an expression exactly as the calculator computes it. `context`:
 *   state        the build's native kernel state (`kernel.u`, tactical effects on).
 *   baseState()  the stock build's state without tactical effects (for `ratioToBase`).
 *   overrides()  the applied special-fire overrides in kernel order (`kernel.s(pack, state.appliedParts)`).
 *   gunStability(axis)  the Gun Stability RMS value.
 */
export function evaluateDetailedStat(pack, expression, context) {
  const run = (e, state) => {
    switch (e[0]) {
      case 'value': return state.value(e[1], run(e[2], state));
      case 'read': return dig(detailedStatSourceObject(pack, e[1], state.references), e.slice(2));
      case 'num': return e[1];
      case 'or': return run(e[1], state) || run(e[2], state);
      case 'add': return run(e[1], state) + run(e[2], state);
      case 'mul': return run(e[1], state) * run(e[2], state);
      case 'div': return run(e[1], state) / run(e[2], state);
      case 'fround': return Math.fround(run(e[1], state));
      case 'floor': return Math.floor(run(e[1], state));
      case 'ratioToBase': {
        const base = run(e[1], context.baseState());
        return base ? run(e[1], state) / base : 1;
      }
      case 'overrideProduct':
        return context.overrides().reduce((product, {override}) =>
          product * (1 + (Number(override.baseStatModifiers?.[e[1]]) || 0)), 1);
      case 'gunStability': return context.gunStability(e[1]);
      default: throw Error('Unknown detailed-stat expression ' + e[0]);
    }
  };
  return run(expression, context.state);
}

/** The ids whose required pack data this pack lacks: limits on them are ignored (and reported). */
export function unavailableDetailedStats(pack) {
  return Object.entries(detailedStats).filter(([, stat]) => stat.requires.some(key => !pack?.[key])).map(([id]) => id);
}

export function detailedValue(current, id) {
  const [group, key] = detailedStats[id].path;
  return current?.[group]?.[key];
}
