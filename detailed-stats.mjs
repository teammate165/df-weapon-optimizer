// The detailed-stat registry: the one place a detailed stat is defined. Adding or removing a stat is a change
// to one entry of `detailedStats`; every consumer (builder UI, request validation, the JS evaluator, Exact
// ordinary's bounds, stat directions, the Rust exporter and the Rust solver) reads it from here.
//
// Each entry:
//   label, unit       display.
//   direction         'max': the limit is an upper bound (value <= limit); 'min': a lower bound.
//   path              where the calculator's attribute result (`attributes.mjs?v=32e8e238dc086baa` `current`) shows the value; the
//                     builder's stat display reads it there.
//   value             how the value is computed from a build's native kernel state, as an expression (below).
//                     tests/detailed_stat_registry.mjs checks it bit for bit against `path` on every weapon.
//                     Whether a weapon has the stat follows from the pack data it reads (`unavailableDetailedStats`): a
//                     limit on a weapon without it is ignored and reported (`ignored_stat_limits`), never failed.
//   feeds             main stats that move the value, and whether raising one helps the limit
//                     (tools/stat_directions.mjs; tests/stat_directions.mjs checks the declarations).
//   lossAligned       the value only grows with Lowest Recoil's loss inputs, so a position that is better or equal
//                     for the loss is better or equal for this limit (Exact ordinary keeps its score reductions).
//   hidden            true: no longer offered in the builder (limits or Custom); requests may still name it.
//   limit             false: offered in Custom but not as a sub stat limit (velocity and range have fields on the panel).
//   solver            solvers that support a limit on it: 'exact' (Exact ordinary, Coordinate passes)
//                     and 'rust' (the Rust solver interprets `value` from the exported model).
//
// Expressions are arrays, interpreted with JavaScript's semantics (`evaluateDetailedStat` below; the Rust port in
// solver/rust/src/stats.rs):
//   ['value', target, fallback]   the kernel's `value(target, fallback)`: the folded bucket over the fallback
//                                 (an undefined fallback takes the kernel default, `baseTargets[target] || 0`).
//   ['read', source, ...keys]     pack data through the build's references (`detailedStatSources`); undefined
//                                 when missing (optional chaining). A source with `rows` reads the row the build's
//                                 `rows.target` value selects (a part's firing-animation swap) instead of its object.
//   ['num', c]  ['or', a, b] (a || b)  ['coalesce', a, b] (a ?? b)  ['add', a, b]  ['mul', a, b]  ['div', a, b]  ['fround', a]  ['floor', a]  ['abs', a]
//   ['ratioToBase', a]            a / (a on the stock build without tactical effects), or 1 when that is 0
//                                 (the calculator's normalization of `current` by `base`).
//   ['overrideProduct', field]    the product of (1 + baseStatModifiers[field]) over the applied special-fire
//                                 overrides, in the kernel's order.
//   ['recoilSpan', axis, scale, shots = 20]   the ADS chart's span over its first shots on axis 'x' or 'y' (`tools/recoil_span.mjs?v=32e8e238dc086baa`), `scale`
//                                 being that axis' recoil value; the chart's profile and fire modes come from the
//                                 build state. The builder's "20-shot ... recoil" rows show this value.
//
// Browser-safe and dependency-free: the static site ships it as /detailed-stats.mjs.

const value = (target, fallback) => ['value', target, fallback];
const read = (source, ...keys) => ['read', source, ...keys];
const num = c => ['num', c];
const sub = (a, b) => ['add', a, ['mul', num(-1), b]];
const coalesce = (a, b) => ['coalesce', a, b];

// Weapon kick sizes, in the firing-kick profile's model units (docs/recoil/absolute_kick_and_sway_sources.md): a
// source range or amplitude of the build's firing-kick row (the weapon's own, or the one a mounted part swaps in),
// times the resolved kick intensity, the gun-kick axis scale and the profile's axis scales. Random kick is the
// spread plus the drift of the random yaw (horizontal) or pitch (vertical) range: its width plus |its midpoint|
// (a one-sided range also pushes steadily one way, 2026-12-22); spring kick is the mean spring amplitude per
// shot (range midpoint times kicks per fire) of the left/right (horizontal) or up (vertical) spring.
const kickProfile = (...keys) => read('firingKick', ...keys);
const axisScale = key => coalesce(kickProfile('axisScales', key), num(1));
const gunKickReference = ['or', read('behavior', 'kickScales', 'gunKickScale'), num(1)];
const gunKickScale = axis => ['div', ['mul', value('GGunKick' + axis, gunKickReference), value('GGunkick' + axis, num(1))],
  gunKickReference];
const randomIntensity = value('GGunkickRandom', ['or', read('behavior', 'kickScales', 'randomKickScale'), num(1)]);
const springIntensity = value('GGunkickSpring', ['or', read('behavior', 'kickScales', 'springKickScale'), num(1)]);
const randomKick = (range, axis, scale) => {
  const [min, max] = [kickProfile('randomKick', range, 'min'), kickProfile('randomKick', range, 'max')];
  return ['mul', ['add', sub(max, min), ['abs', ['div', ['add', min, max], num(2)]]],
  ['mul', ['mul', randomIntensity, gunKickScale(axis)], axisScale(scale)]];
};
const springKick = (spring, axis, scales) => {
  const at = (...keys) => coalesce(kickProfile('springKicks', spring, ...keys), num(0));
  const amplitude = ['mul', ['div', ['add', at('absRange', 'min'), at('absRange', 'max')], num(2)],
    coalesce(kickProfile('springKicks', spring, 'kicksPerFire'), num(1))];
  return ['mul', amplitude, scales.reduce((product, key) => ['mul', product, axisScale(key)],
    ['mul', springIntensity, gunKickScale(axis)])];
};
// Camera shake, in the client's own units (WeaponRecoilTable, tools/import_client_rows.py): the mean band amplitude of the
// build's recoil row for that phase and axis (a part that swaps in its own row brings its shake, 2026-12-21), times the
// build's shake factor. Parts carry no hip-specific shake target, so both phases use it.
const cameraShake = (phase, axis, label) => ({label, unit: 'units', direction: 'max',
  path: ['stability', phase + 'CameraShake' + (axis === 'pitch' ? 'Vertical' : 'Horizontal')],
  value: ['mul', read(phase === 'ads' ? 'adsRecoil' : 'hipRecoil', 'cameraShake', axis, 'amplitude'),
    value(axis === 'pitch' ? 'GRecoil_VShake' : 'GRecoil_HShake', num(1))],
  feeds: {stability: 'higher'}});
const kickStat = (label, path, kick) => ({label, unit: 'units', direction: 'max', path: ['recoil', path], value: kick,
  feeds: {control: 'higher'}});

// Effective range in the calculator's order of operations. Every weapon has the same Range curve (client
// `RangeMainAttributeCurveType4`: a line from 0 to 50,000 cm at 500 points; tests/detailed_stat_registry.mjs fails if one
// changes). Parts' direct range writes go to `GBullet_Range`, which the curve overwrites the start of, and alike to
// `GBullet_OnlyRange`, which gives their factor alone.
const validDistance = read('bullet', 'validDistanceCm');
const rangePoints = read('weapon', 'attributes', 'mainAttrValues', '2');
const rangeCurve = points => ['mul', num(50000), ['div', points, num(500)]];

export const detailedStats = {
  adsTime: {label: 'ADS time', unit: 'ms', direction: 'max', path: ['handling', 'adsTimeMs'],
    value: ['floor', ['mul', ['fround', value('GAiming_ADSTime', read('aiming', 'adsOnTimeSeconds'))], num(1000)]],
    feeds: {handling: 'higher'}},
  adsSpeed: {label: 'ADS movement speed', unit: 'm/s', direction: 'min', path: ['handling', 'adsMoveSpeed'],
    value: ['mul', ['div', value('GMovement_WalkSpeed', read('movement', 'walkSpeedCmPerSecond')), num(100)],
      ['add', num(1), value('GMovement_ADSSpeed', read('movement', 'adsMovementModifier'))]],
    feeds: {handling: 'higher'}},
  // ADS time and ADS movement speed together, each against the stock weapon and counted equally (user, 2026-12-26):
  // 100 on stock, lower is quicker. The quick build minimizes it (tools/quick_build.mjs).
  aimPace: {label: 'ADS time and movement', unit: '%', direction: 'max', path: ['handling', 'aimPace'],
    value: ['mul', num(50), ['add', ['ratioToBase', value('GAiming_ADSTime', read('aiming', 'adsOnTimeSeconds'))],
      ['ratioToBase', ['div', num(1), ['mul', value('GMovement_WalkSpeed', read('movement', 'walkSpeedCmPerSecond')),
        ['add', num(1), value('GMovement_ADSSpeed', read('movement', 'adsMovementModifier'))]]]]]],
    feeds: {handling: 'higher'}, hidden: true},
  // All-Round trades recoil for this (tools/all_round.mjs; weights played by the user on the M4A1, 2026-12-28).
  snapPace: {label: 'ADS time, movement and sprint to fire', unit: '%', direction: 'max', path: ['handling', 'snapPace'],
    value: ['add', ['add', ['mul', num(45), ['ratioToBase', value('GAiming_ADSTime', read('aiming', 'adsOnTimeSeconds'))]],
      ['mul', num(45), ['ratioToBase', ['div', num(1), ['mul', value('GMovement_WalkSpeed', read('movement', 'walkSpeedCmPerSecond')),
        ['add', num(1), value('GMovement_ADSSpeed', read('movement', 'adsMovementModifier'))]]]]]],
      ['mul', num(10), ['ratioToBase', value('GSprintToFireTime', read('weapon', 'timings', 'sprintToFireSeconds'))]]],
    feeds: {handling: 'higher'}, hidden: true},
  velocity: {label: 'Muzzle velocity', unit: 'm/s', direction: 'min', path: ['weaponStats', 'muzzleVelocityMps'],
    value: ['div', ['mul', value('GBullet_Velocity', read('bullet', 'initialSpeedCmPerSecond')),
      ['overrideProduct', 'muzzleVelocity']], num(100)],
    feeds: {range: 'higher'}, limit: false},
  // Full damage up to here: the bullet's valid distance times the Range points' curve against stock points (some barrels
  // bring their own bullet row), times the parts' own range factor.
  effectiveRange: {label: 'Effective range', unit: 'm', direction: 'min', path: ['weaponStats', 'validDamageRangeMeters'],
    value: ['mul', ['div', validDistance, num(100)], ['div', ['mul', ['mul', rangeCurve(value('WeaponMainAttribute.MainAttrValues.2', rangePoints)),
      ['div', validDistance, rangeCurve(rangePoints)]], value('GBullet_OnlyRange', num(1))], ['or', validDistance, num(1)]]],
    feeds: {range: 'higher'}, limit: false},
  horizontal: {label: '20-shot horizontal recoil', unit: 'units', direction: 'max', path: ['recoil', 'adsHorizontalSpan'],
    value: ['recoilSpan', 'x', value('GRecoil_H', num(1))], feeds: {control: 'higher'}},
  vertical: {label: '20-shot vertical recoil', unit: 'units', direction: 'max', path: ['recoil', 'adsVerticalSpan'],
    value: ['recoilSpan', 'y', value('GRecoil_V', num(1))], feeds: {control: 'higher'}},
  // Nominal fire rate, as the calculator's `weaponStats.fireRateRpm`: 60 / (fire interval × GRateOfFire), times the
  // applied special-fire overrides' fire-rate factors. Variable fire-rate schedules (AN-94 opening) are not in it.
  fireRate: {label: 'Fire rate', unit: 'RPM', direction: 'min', path: ['weaponStats', 'fireRateRpm'],
    value: ['mul', ['div', num(60), ['mul', value('FireInterval', read('weapon', 'fireControl', 'fireIntervalSeconds')),
      value('GRateOfFire', num(1))]], ['overrideProduct', 'fireRate']], feeds: {}, limit: false},
  // ADS gun-model kick scale per axis (GGunKick × GGunkick over the weapon's gun-kick reference), the factor the
  // kick stats below carry; the calculator's `recoil.gunKickHorizontal`/`Vertical`.
  gunKickHorizontal: {label: 'Horizontal gun kick scale', unit: '×', direction: 'max', path: ['recoil', 'gunKickHorizontal'],
    value: gunKickScale('H'), feeds: {}, hidden: true},
  gunKickVertical: {label: 'Vertical gun kick scale', unit: '×', direction: 'max', path: ['recoil', 'gunKickVertical'],
    value: gunKickScale('V'), feeds: {}, hidden: true},
  randomKickHorizontal: kickStat('Horizontal random kick', 'randomKickHorizontal', randomKick('yaw', 'H', 'randomYaw')),
  randomKickVertical: kickStat('Vertical random kick', 'randomKickVertical', randomKick('pitch', 'V', 'randomPitch')),
  springKickHorizontal: kickStat('Horizontal spring kick', 'springKickHorizontal',
    springKick('leftRight', 'H', ['springLeftRight', 'springHorizontal'])),
  springKickVertical: kickStat('Vertical spring kick', 'springKickVertical',
    springKick('up', 'V', ['springUp', 'springVertical'])),
  // How far each of the first 20 shots pushes the aim up: the mean climb plus the steady upward kick. All-Round limits it (tools/all_round.mjs).
  upwardJump: {label: 'Upward jump per shot', unit: 'units', direction: 'max', path: ['recoil', 'upwardJump'],
    value: ['add', ['div', ['recoilSpan', 'y', value('GRecoil_V', num(1))], num(20)], springKick('up', 'V', ['springUp', 'springVertical'])],
    feeds: {control: 'higher'}, hidden: true},
  breath: {label: 'Breath sway range', unit: '°', direction: 'max', path: ['stability', 'breathRangeDeg'],
    value: value('WeaponAppearanceTable.HoldBreathId.StandBreathFactor',
      ['mul', read('weapon', 'sway', 'baseBreathRangeDegrees'), value('GBreathScale', num(1))]),
    feeds: {stability: 'higher'}},
  movementSway: {label: 'ADS movement sway', unit: '×', direction: 'max', path: ['stability', 'moveStability'],
    value: value('AimMoveGunSway', ['or', read('behavior', 'movementScales', 'cameraScale'), num(1)]),
    feeds: {stability: 'higher'}},
  // Sway when hit, in the client's two attributes (WeaponDisplay/PartsFunctionGroupDataTable): the Stability curve
  // (`BehitGunSway`) and part ops on `CameraSwayBeHitScale` (folded into that target by the pack build) scale the camera;
  // only part ops on `GunSwayBeHitscale` scale the gun.
  hitCameraSway: {label: 'Hit camera sway', unit: '×', direction: 'max', path: ['stability', 'hitCameraSway'],
    value: value('BehitGunSway', read('weapon', 'sway', 'cameraSwayBeHitScale')), feeds: {stability: 'higher'}},
  hitGunSway: {label: 'Hit gun sway', unit: '×', direction: 'max', path: ['stability', 'hitGunSway'],
    value: value('GunSwayBeHitscale', read('weapon', 'sway', 'gunSwayBeHitScale')), feeds: {}},
  adsCameraShakeVertical: cameraShake('ads', 'pitch', 'ADS vertical camera shake'),
  adsCameraShakeHorizontal: cameraShake('ads', 'yaw', 'ADS horizontal camera shake'),
  hipCameraShakeVertical: cameraShake('hip', 'pitch', 'Hip-fire vertical camera shake'),
  hipCameraShakeHorizontal: cameraShake('hip', 'yaw', 'Hip-fire horizontal camera shake'),
  // ADS spread: `GSpread_ADS` scales the ADS spread row's AreaSize (and its continuous-fire growth, which packs do not
  // carry); the calculator's `waist.aimSpreadDeg` shows the row unscaled. Shotgun parts and Range points move it.
  adsSpread: {label: 'ADS spread', unit: '°', direction: 'max', path: ['waist', 'adsSpreadDeg'],
    value: value('GSpread_ADS', read('adsSpread', 'baseSpreadDegrees', 'horizontal')), feeds: {range: 'lower'}},
  hipMaxSpread: {label: 'Maximum hip spread', unit: '°', direction: 'max', path: ['waist', 'maxSpreadDeg'],
    value: value('GSpread_Hip_Continuous', read('waistSpread', 'maximumSpreadDegrees', 'horizontal')),
    feeds: {accuracy: 'higher'}},
};

/** The stats the builder offers in a Custom priority list, in registry order. */
export const customChoiceIds = () => Object.keys(detailedStats).filter(id => !detailedStats[id].hidden);
/** The stats the builder offers as sub stat limits. */
export const limitChoiceIds = () => customChoiceIds().filter(id => detailedStats[id].limit !== false);
// Stat families, the groups of both stat menus: the client's WeaponMainAttributeTable curving items, plus Weapon.
export const statFamilies = {
  control: ['vertical', 'horizontal', 'randomKickHorizontal', 'randomKickVertical', 'springKickHorizontal',
    'springKickVertical', 'upwardJump', 'gunKickHorizontal', 'gunKickVertical'],
  handling: ['adsTime', 'adsSpeed', 'aimPace', 'snapPace'],
  stability: ['breath', 'movementSway', 'hitCameraSway', 'adsCameraShakeVertical', 'adsCameraShakeHorizontal',
    'hipCameraShakeVertical', 'hipCameraShakeHorizontal', 'hitGunSway'],
  accuracy: ['hipMaxSpread'],
  range: ['effectiveRange', 'velocity', 'adsSpread'],
  weapon: ['fireRate'],
};
// Within a main stat's family, every stat moved the family's benefit way on 95–100% of measured part moves
// (2026-12-21), so a Custom list asking one better and another worse is refused. Range is left out (measured
// with velocity alone), and so is hit gun sway, which Stability points do not move.
const independentStats = new Set([...statFamilies.range, ...statFamilies.weapon, 'hitGunSway']);
const objectiveFamily = stat => Object.hasOwn(statFamilies, stat) ? stat : independentStats.has(stat) ? undefined
  : Object.keys(statFamilies).find(f => statFamilies[f].includes(stat));
const betterDirection = stat => detailedStats[stat]?.direction === 'max' ? 'lower' : 'higher';
const opposite = {lower: 'higher', higher: 'lower'};

/** The direction a stat added to this objective starts with: its better one, or the one that agrees with its family. */
export function familyDirection(objective, stat) {
  const family = objectiveFamily(stat), better = betterDirection(stat);
  const first = family && (objective ?? []).find(entry => objectiveFamily(entry.stat) === family);
  return first && first.direction !== betterDirection(first.stat) ? opposite[better] : better;
}
const capital = s => s[0].toUpperCase() + s.slice(1);

/** Why an objective [{stat, direction}] asks opposite ways inside one family, or null when it does not. */
export function familyConflict(objective) {
  const seen = {};
  for (const {stat, direction} of objective ?? []) {
    const family = objectiveFamily(stat);
    if (!family) continue;
    const entry = {label: family === stat ? capital(stat) : detailedStats[stat].label, direction, improves: direction === betterDirection(stat)};
    const first = seen[family] ??= entry;
    if (first.improves !== entry.improves) {
      return `${first.label} ${first.direction} and ${entry.label} ${entry.direction} pull against each other: ` +
        `both are ${capital(family)} stats, which improve together`;
    }
  }
  return null;
}

for (const stat of Object.values(detailedStats)) {
  stat.lossAligned ??= false;
  stat.solver ??= ['exact', 'rust'];
}
// Frozen: a stat changed after `exportModel` never reaches the solver, which still certifies the old one (a study's speed
// tables were wrong that way, 2026-12-27). Add a new measure above instead (`hidden: true` keeps it off the page).
const freeze = value => {
  if (value && typeof value === 'object') Object.values(Object.freeze(value)).forEach(freeze);
};
freeze(detailedStats);

// Pack data an expression reads (`read`): a profile table chosen by one of the build's resolved references, or a
// fixed object. `referenceTargets`: the operation targets that replace the reference, by mode (`kernel.mjs?v=32e8e238dc086baa` P).
// `rows`: rows that parts swap in by an attribute's value. `data`: what the source holds, for the user.
export const detailedStatSources = {
  aiming: {reference: 'aimingProfileId', table: ['handling', 'aimingProfiles'], referenceTargets: {}},
  movement: {reference: 'movementProfileId', table: ['handling', 'movementProfiles'],
    referenceTargets: {bd: 'MovementSpeedId', sol: 'MovementSpeedId', mp: 'BattlefieldMovementSpeedId'}},
  bullet: {reference: 'bulletProfileId', table: ['combat', 'bulletProfiles'],
    referenceTargets: {bd: 'BulletFlyingId', sol: 'BulletFlyingId', mp: 'BulletFlyingId_Breakthrough'}},
  behavior: {weaponReference: 'weaponBehaviorProfileId', table: ['handling', 'weaponBehaviorProfiles']},
  waistSpread: {reference: 'waistSpreadProfileId', table: ['handling', 'spreadProfiles'],
    referenceTargets: {bd: 'WaistShootSpreadId', sol: 'WaistShootSpreadId', mp: 'WaistShootSpreadId'}},
  adsSpread: {reference: 'adsSpreadProfileId', table: ['handling', 'spreadProfiles'],
    referenceTargets: {bd: 'AimingId.SpreadId', sol: 'AimingId.SpreadId', mp: 'AimingId.SpreadId'}},
  weapon: {object: ['weapon']},
  // The build's firing-kick row: the weapon's own profile, or the client row a part swaps in
  // (`firingKickRows`, tools/import_client_firing_anim.py), by the build's firing-animation id.
  // A weapon with no profile of its own has no kick stats, even with a part that swaps one in (tools/client_packs.py).
  firingKick: {data: 'firing-kick data', object: ['firingKickProfile'],
    rows: {target: 'WeaponAppearanceTable.FiringAnimId', own: ['firingKickProfile', 'firingAnimId'], table: ['firingKickRows']}},
  cameraShake: {object: ['cameraShakeProfile']},
  // The ADS recoil profile (`recoilSpan` reads it from the state; mount bounds follow its replacements).
  adsRecoil: {data: 'camera-shake data', reference: 'adsRecoilProfileId', table: ['handling', 'recoilProfiles'],
    referenceTargets: {bd: 'AimingId.RecoilId', sol: 'AimingId.RecoilId', mp: 'AimingId.RecoilId'}},
  // The hip-fire recoil profile (its camera shake).
  hipRecoil: {data: 'camera-shake data', reference: 'waistRecoilProfileId', table: ['handling', 'recoilProfiles'],
    referenceTargets: {bd: 'WaistShootRecoilId', sol: 'WaistShootRecoilId', mp: 'WaistShootRecoilId'}},
};

const dig = (object, keys) => keys.reduce((at, key) => at?.[key], object);

/** The object a `read` source resolves to for these references (undefined when missing). `rowId`: the build's
 * value of the source's `rows.target` (omitted: the own row). */
export function detailedStatSourceObject(pack, source, references, rowId) {
  const s = detailedStatSources[source];
  if (!s) throw Error('Unknown detailed-stat source ' + source);
  // A row the pack does not carry (or the own id) reads the own object.
  const row = s.rows && rowId !== undefined && rowId !== (dig(pack, s.rows.own) ?? 0) ? dig(pack, s.rows.table)?.[rowId] : undefined;
  if (row) return row;
  if (s.object) return dig(pack, s.object);
  const table = dig(pack, s.table);
  const id = s.reference ? references?.[s.reference] : pack.weapon?.references?.[s.weaponReference];
  return table?.[id];
}

/** What a `read` gives: the data at `keys` of the object it resolves to. */
export function readDetailedSource(pack, source, keys, references, rowId) {
  return dig(detailedStatSourceObject(pack, source, references, rowId), keys);
}

/** Every target an expression reads (with `value`, or as a source's row target), and whether it has a 20-shot span term. */
export function detailedStatInputs(expression) {
  const targets = new Set();
  let recoilSpan = false;
  const walk = e => {
    if (!Array.isArray(e)) return;
    if (e[0] === 'value') targets.add(e[1]);
    if (e[0] === 'read' && detailedStatSources[e[1]]?.rows) targets.add(detailedStatSources[e[1]].rows.target);
    if (e[0] === 'recoilSpan') recoilSpan = true;
    if (e[0] !== 'read' && e[0] !== 'num') e.slice(1).forEach(walk);
  };
  walk(expression);
  return {targets: [...targets], recoilSpan};
}

/**
 * Evaluate an expression exactly as the calculator computes it. `context`:
 *   state        the build's native kernel state (`kernel.u`, tactical effects on).
 *   baseState()  the stock build's state without tactical effects (for `ratioToBase`).
 *   overrides()  the applied special-fire overrides in kernel order (`kernel.s(pack, state.appliedParts)`).
 */
export function evaluateDetailedStat(pack, expression, context) {
  const run = (e, state) => {
    switch (e[0]) {
      case 'value': return state.value(e[1], run(e[2], state));
      case 'read': {
        const rows = detailedStatSources[e[1]]?.rows;
        const rowId = rows ? state.value(rows.target, dig(pack, rows.own) ?? 0) : undefined;
        return readDetailedSource(pack, e[1], e.slice(2), state.references, rowId);
      }
      case 'num': return e[1];
      case 'or': return run(e[1], state) || run(e[2], state);
      case 'coalesce': return run(e[1], state) ?? run(e[2], state);
      case 'add': return run(e[1], state) + run(e[2], state);
      case 'mul': return run(e[1], state) * run(e[2], state);
      case 'div': return run(e[1], state) / run(e[2], state);
      case 'fround': return Math.fround(run(e[1], state));
      case 'floor': return Math.floor(run(e[1], state));
      case 'abs': return Math.abs(run(e[1], state));
      case 'ratioToBase': {
        const base = run(e[1], context.baseState());
        return base ? run(e[1], state) / base : 1;
      }
      case 'overrideProduct':
        return context.overrides().reduce((product, {override}) =>
          product * (1 + (Number(override.baseStatModifiers?.[e[1]]) || 0)), 1);
      case 'recoilSpan': return context.recoilSpan(state, e[1], e[3]);
      default: throw Error('Unknown detailed-stat expression ' + e[0]);
    }
  };
  return run(expression, context.state);
}

/** The pack data an expression cannot do without: source -> key paths. A fallback stands in for its data, except 0, which
 * only says a row has none of it. */
function neededReads(expression, needed = {}) {
  const [op, ...args] = expression;
  if (op === 'read') (needed[args[0]] ??= []).push(args.slice(1));
  else if (op === 'value') { if (args[1]) neededReads(args[1], needed); }
  else if (op === 'coalesce' || op === 'or') neededReads(args[1][0] === 'num' && args[1][1] === 0 ? args[0] : args[1], needed);
  else if (op === 'recoilSpan') neededReads(args[1], needed);
  else if (op !== 'num' && op !== 'overrideProduct') args.forEach(e => neededReads(e, needed));
  return needed;
}

/** The sources a stat needs that hold its data in none of the rows this pack's builds select from, own or a part's. */
function missingSources(pack, id) {
  return Object.entries(neededReads(detailedStats[id].value)).filter(([source, paths]) => {
    const {object, rows, table} = detailedStatSources[source];
    const candidates = [...object ? [dig(pack, object)] : [], ...Object.values(dig(pack, rows?.table ?? table ?? []) ?? {})];
    return !candidates.some(row => paths.every(keys => Number.isFinite(dig(row, keys))));
  }).map(([source]) => source);
}

/** The ids no build of this pack has a value for: limits on them are ignored (and reported). */
export function unavailableDetailedStats(pack) {
  return Object.keys(detailedStats).filter(id => missingSources(pack, id).length);
}

/** The named data a stat reads, for telling the user what an unavailable one lacks. */
export function detailedStatData(id) {
  return [...new Set(Object.keys(neededReads(detailedStats[id].value)).map(source => detailedStatSources[source].data ?? 'data for it'))].join(' and ');
}

export function detailedValue(current, id) {
  const [group, key] = detailedStats[id].path;
  return current?.[group]?.[key];
}
