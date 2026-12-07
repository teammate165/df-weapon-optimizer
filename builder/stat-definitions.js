// The one registry of displayed weapon stats: label, unit and which direction is
// better. The stats pane, part-comparison tooltips and the calibration summary all
// read labels from here, so a stat is named the same everywhere.
// better: 1 = higher is better, -1 = lower is better, 0 = neutral (no colour).

export const majorStatGroups = [
  {title: 'Control', key: 'recoilControl', detail: 'recoil', attribute: '3'},
  {title: 'Handling', key: 'handling', detail: 'handling', attribute: '5'},
  {title: 'Stability', key: 'stability', detail: 'stability', attribute: '6'},
  {title: 'Accuracy', key: 'waistAccuracy', detail: 'waist', attribute: '4'},
];

export const recoilSpanMetrics = [
  ['adsHorizontalSpan', '20-shot horizontal recoil', 'units'],
  ['adsVerticalSpan', '20-shot vertical recoil', 'units'],
];
// The unit kick sizes (builder/detailed-stats.mjs); present only for weapons with firing-kick data.
const unitKickMetrics = ['randomKickHorizontal', 'randomKickVertical'];
// Hidden from every view (statRowPlan); kept so the rows can be recognised.
export const gunStabilityMetrics = [
  ['gunStabilityHorizontalRms', 'Horizontal Gun Stability', 'units'],
  ['gunStabilityVerticalRms', 'Vertical Gun Stability', 'units'],
];

const define = (path, label, unit, better) => ({path, label, unit, better});
export const statDefinitions = [
  ...majorStatGroups.map(g => define('panel.' + g.key, g.title, 'pts', 1)),
  ...recoilSpanMetrics.map(([key, label, unit]) => define('recoil.' + key, label, unit, -1)),
  ...gunStabilityMetrics.map(([key, label, unit]) => define('recoil.' + key, label, unit, -1)),
  define('recoil.autoVertical', 'Auto vertical recoil', '×', -1),
  define('recoil.autoHorizontal', 'Auto horizontal recoil', '×', -1),
  define('recoil.singleVertical', 'Single vertical recoil', '×', -1),
  define('recoil.singleHorizontal', 'Single horizontal recoil', '×', -1),
  // The legacy kick ratio (the earlier Gun Stability): shown only for weapons without unit kicks.
  define('recoil.fireWeaponStability', 'Kick scale', '×', -1),
  define('recoil.gunKickHorizontal', 'Horizontal kick', '×', -1),
  define('recoil.gunKickVertical', 'Vertical kick', '×', -1),
  // Weapon kick sizes in model units (builder/detailed-stats.mjs; the detailed-stat limits use the same values).
  define('recoil.randomKickHorizontal', 'Horizontal random kick', 'units', -1),
  define('recoil.randomKickVertical', 'Vertical random kick', 'units', -1),
  define('recoil.springKickHorizontal', 'Horizontal spring kick', 'units', -1),
  define('recoil.springKickVertical', 'Vertical spring kick', 'units', -1),
  define('handling.adsTimeMs', 'ADS time', 'ms', -1),
  define('handling.sprintToFireMs', 'Sprint to fire', 'ms', -1),
  define('handling.adsMoveSpeed', 'ADS move speed', 'm/s', 1),
  define('handling.walkSpeed', 'Walk speed', 'm/s', 1),
  define('handling.sprintSpeed', 'Sprint speed', 'm/s', 1),
  define('handling.reloadTime', 'Tactical reload', 's', -1),
  define('handling.emptyReloadTime', 'Empty reload', 's', -1),
  // Source field names are swapped relative to their in-game meaning.
  define('handling.holsterTime', 'Source equip time', 's', -1),
  define('handling.drawTime', 'Source holster time', 's', -1),
  define('stability.breathRangeDeg', 'Breath sway', '°', -1),
  define('stability.holdBreathSeconds', 'Hold breath', 's', 1),
  define('stability.holdBreathRecoilScale', 'Held recoil', '×', -1),
  define('stability.beHitScale', 'Hit sway', '×', -1),
  define('stability.moveStability', 'Movement sway multiplier', '×', -1),
  define('stability.fireCameraStability', 'Camera Stability', '×', -1),
  define('stability.breathLegend.normal', 'Normal breath sway', '°', -1),
  define('stability.breathLegend.held', 'Held breath sway', '°', -1),
  define('stability.breathLegend.unstable', 'Unstable breath sway', '°', -1),
  define('waist.hipSpreadDeg', 'Hip spread', '°', -1),
  define('waist.maxSpreadDeg', 'Maximum hip spread', '°', -1),
  define('waist.aimSpreadDeg', 'ADS spread', '°', -1),
  define('waist.aimMaxSpreadDeg', 'Maximum ADS spread', '°', -1),
  define('waist.uiFactor', 'UI scaling', '×', 0),
  define('waist.legend.moving', 'Moving spread', '°', -1),
  define('waist.legend.idle', 'Idle spread', '°', -1),
  define('waist.legend.max', 'Maximum spread', '°', -1),
  define('weaponStats.validDamageRangeMeters', 'Effective range', 'm', 1),
  define('weaponStats.muzzleVelocityMps', 'Velocity', 'm/s', 1),
  define('weaponStats.fireRateRpm', 'Fire rate', 'rpm', 0),
  define('weaponStats.magazineCapacity', 'Magazine', 'rounds', 1),
];
const byPath = new Map(statDefinitions.map(d => [d.path, d]));
export const statDefinition = path => byPath.get(path);

export const valueAt = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);

// "ADS time (ms)", "Horizontal kick (×)". Points and model units carry no suffix.
const unsuffixed = new Set(['pts', 'units']);
export function statLabel(path, labelOverride) {
  const definition = byPath.get(path);
  const label = labelOverride ?? definition?.label ?? path;
  return definition && !unsuffixed.has(definition.unit) ? `${label} (${definition.unit})` : label;
}

const close = (a, b) => Math.abs(a - b) < 1e-7;
// Which rows a pair of stat snapshots shows, and with which label. Shared by the
// stats pane (default vs current) and part tooltips (equipped vs candidate):
//  - Gun Stability RMS is never shown (Lowest Recoil scores kick; 2026-12-07).
//  - The unit kick sizes replace the legacy kick ratio and the horizontal/vertical kick axis
//    multipliers when both snapshots have them: each axis scale is already a factor of that
//    axis's kick sizes. Weapons without firing-kick data keep the ratio and the multipliers,
//    their only kick rows.
//  - Matching auto/single recoil merges into one "<Axis> recoil" row.
//  - A 20-shot recoil span replaces its auto multiplier when both snapshots have it.
export function statRowPlan(a, b) {
  const hidden = new Set(), labels = new Map();
  for (const [key] of gunStabilityMetrics) hidden.add('recoil.' + key);
  if (unitKickMetrics.every(key => Number.isFinite(a?.recoil?.[key]) && Number.isFinite(b?.recoil?.[key]))) {
    for (const path of ['recoil.fireWeaponStability', 'recoil.gunKickHorizontal', 'recoil.gunKickVertical']) hidden.add(path);
  }
  for (const axis of ['Vertical', 'Horizontal']) {
    const auto = 'recoil.auto' + axis, single = 'recoil.single' + axis, span = 'recoil.ads' + axis + 'Span';
    if (close(valueAt(a, auto), valueAt(a, single)) && close(valueAt(b, auto), valueAt(b, single))) {
      hidden.add(single);
      labels.set(auto, axis + ' recoil');
    }
    if (Number.isFinite(valueAt(a, span)) && Number.isFinite(valueAt(b, span))) hidden.add(auto);
    else hidden.add(span);
  }
  return {visible: path => !hidden.has(path), label: path => labels.get(path) ?? byPath.get(path)?.label ?? path};
}

// Rows for one major-stat card: every defined detail stat of that group that the
// snapshot reports, in registry order.
export function detailRows(group, current, base) {
  const plan = statRowPlan(base, current);
  return statDefinitions
    .filter(d => d.path.startsWith(group.detail + '.') && Number.isFinite(valueAt(current, d.path)) && plan.visible(d.path))
    .map(d => ({...d, label: statLabel(d.path, plan.label(d.path)), value: valueAt(current, d.path), baseline: valueAt(base, d.path)}));
}
