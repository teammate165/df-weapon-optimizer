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

const define = (path, label, unit, better) => ({path, label, unit, better});
export const statDefinitions = [
  ...majorStatGroups.map(g => define('panel.' + g.key, g.title, 'pts', 1)),
  ...recoilSpanMetrics.map(([key, label, unit]) => define('recoil.' + key, label, unit, -1)),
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
  // Display only (tools/builder_model.mjs addDisplayStats), like tactical aim below.
  define('handling.airborneAdsTimeMs', 'ADS time while airborne', 'ms', -1),
  define('handling.sprintToFireMs', 'Sprint to fire', 'ms', -1),
  define('handling.adsMoveSpeed', 'ADS move speed', 'm/s', 1),
  define('handling.walkSpeed', 'Walk speed', 'm/s', 1),
  define('handling.sprintSpeed', 'Sprint speed', 'm/s', 1),
  define('handling.reloadTime', 'Tactical reload', 's', -1),
  define('handling.emptyReloadTime', 'Empty reload', 's', -1),
  // The calculator's names are swapped: holsterTime is the client's EquipTime, drawTime its UnEquipTime
  // (tools/import_client_weapons.py). Neither changes with parts.
  define('handling.holsterTime', 'Equip time', 's', -1),
  define('handling.drawTime', 'Unequip time', 's', -1),
  define('stability.breathRangeDeg', 'Breath sway', '°', -1),
  define('stability.holdBreathSeconds', 'Hold breath', 's', 1),
  define('stability.holdBreathRecoilScale', 'Held recoil', '×', -1),
  // Hit sway as the client's two attributes (builder/detailed-stats.mjs hitCameraSway, hitGunSway).
  define('stability.hitCameraSway', 'Hit camera sway', '×', -1),
  // The game's Stability detail panel shows this attribute (GunSwayBeHitScale) as its hit sway; Stability points move only the
  // camera one (confirmed in-game 2026-12-22: +4 Stability left it at 0.8).
  define('stability.hitGunSway', 'Hit gun sway (in-game hit sway)', '×', -1),
  define('stability.moveStability', 'Movement sway multiplier', '×', -1),
  // Camera shake amplitudes, client WeaponRecoilTable units (builder/detailed-stats.mjs); every weapon has them, so the old
  // Camera Stability ratio is not shown.
  define('stability.adsCameraShakeVertical', 'ADS vertical camera shake', 'units', -1),
  define('stability.adsCameraShakeHorizontal', 'ADS horizontal camera shake', 'units', -1),
  define('stability.hipCameraShakeVertical', 'Hip-fire vertical camera shake', 'units', -1),
  define('stability.hipCameraShakeHorizontal', 'Hip-fire horizontal camera shake', 'units', -1),
  define('stability.breathLegend.normal', 'Normal breath sway', '°', -1),
  define('stability.breathLegend.held', 'Held breath sway', '°', -1),
  define('stability.breathLegend.unstable', 'Unstable breath sway', '°', -1),
  define('waist.hipSpreadDeg', 'Hip spread', '°', -1),
  define('waist.maxSpreadDeg', 'Maximum hip spread', '°', -1),
  // ADS spread with GSpread_ADS applied (builder/detailed-stats.mjs adsSpread); the calculator's aimSpreadDeg omits it.
  define('waist.adsSpreadDeg', 'ADS spread', '°', -1),
  define('waist.aimMaxSpreadDeg', 'Maximum ADS spread', '°', -1),
  define('waist.laserAimSpreadDeg', 'Tactical aim spread', '°', -1),
  define('waist.laserAimMovingSpreadDeg', 'Tactical aim spread, moving (silent walk too)', '°', -1),
  define('waist.laserAimCrouchWalkSpreadDeg', 'Tactical aim spread, crouch-walking', '°', -1),
  define('waist.laserAimAirborneSpreadDeg', 'Tactical aim spread, airborne (worst moment of the jump)', '°', -1),
  define('waist.legend.idle', 'Idle spread', '°', -1),
  define('waist.legend.max', 'Maximum spread', '°', -1),
  // Per shot, or per pellet on shotguns (tools/builder_model.mjs addWeaponDamage).
  define('weaponStats.damage', 'Damage', 'pts', 1),
  define('weaponStats.armorDamage', 'Armor damage', 'pts', 1),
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
//  - Hip camera shake equal to ADS camera shake on an axis in both snapshots (most weapons) is hidden.
//  - Duplicate rows (a breath or spread legend equal to its stat) and ADS spread that is 0 in both snapshots
//    (no ADS spread; its maximum is then meaningless) are hidden.
//  - Matching auto/single recoil merges into one "<Axis> recoil" row.
//  - A 20-shot recoil span replaces its auto multiplier when both snapshots have it.
export function statRowPlan(a, b) {
  const hidden = new Set(), labels = new Map();
  if (unitKickMetrics.every(key => Number.isFinite(a?.recoil?.[key]) && Number.isFinite(b?.recoil?.[key]))) {
    for (const path of ['recoil.fireWeaponStability', 'recoil.gunKickHorizontal', 'recoil.gunKickVertical']) hidden.add(path);
  }
  for (const axis of ['Vertical', 'Horizontal']) {
    const ads = 'stability.adsCameraShake' + axis, hip = 'stability.hipCameraShake' + axis;
    if (close(valueAt(a, ads), valueAt(a, hip)) && close(valueAt(b, ads), valueAt(b, hip))) hidden.add(hip);
  }
  for (const [duplicate, stat] of [['stability.breathLegend.normal', 'stability.breathRangeDeg'], ['waist.legend.idle', 'waist.hipSpreadDeg'],
    ['waist.legend.max', 'waist.maxSpreadDeg']]) {
    if (close(valueAt(a, duplicate), valueAt(a, stat)) && close(valueAt(b, duplicate), valueAt(b, stat))) hidden.add(duplicate);
  }
  if (valueAt(a, 'waist.adsSpreadDeg') === 0 && valueAt(b, 'waist.adsSpreadDeg') === 0) {
    hidden.add('waist.adsSpreadDeg');
    hidden.add('waist.aimMaxSpreadDeg');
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

// The stats pane's cards: one row per section, named (with its shared unit) at the left, its captioned values in the
// card's value columns. A horizontal/vertical pair always fills columns 1 and 2, so axes line up down the card. Which
// values exist still comes from statRowPlan; a visible stat the layout does not place lands in a final "Other" row,
// so nothing is dropped.
const line = (title, unit, items) => ({title, unit, items});
const axes = (title, unit, horizontal, vertical) => ({title, unit, axes: true, items: [[horizontal, 'Horizontal'], [vertical, 'Vertical']]});
const cardLayout = {
  recoil: [
    axes('20-shot recoil', 'units', 'recoil.adsHorizontalSpan', 'recoil.adsVerticalSpan'),
    axes('Recoil', '×', 'recoil.autoHorizontal', 'recoil.autoVertical'),
    axes('Single recoil', '×', 'recoil.singleHorizontal', 'recoil.singleVertical'),
    axes('Random kick', 'units', 'recoil.randomKickHorizontal', 'recoil.randomKickVertical'),
    axes('Spring kick', 'units', 'recoil.springKickHorizontal', 'recoil.springKickVertical'),
    line('Kick scale', '×', [['recoil.fireWeaponStability', 'Overall']]),
    axes('Axis kick', '×', 'recoil.gunKickHorizontal', 'recoil.gunKickVertical'),
  ],
  handling: [
    line('Timing', 'ms', [['handling.adsTimeMs', 'ADS'], ['handling.sprintToFireMs', 'Sprint to fire']]),
    line('Airborne', 'ms', [['handling.airborneAdsTimeMs', 'ADS']]),
    line('Speed', 'm/s', [['handling.adsMoveSpeed', 'ADS'], ['handling.walkSpeed', 'Walk'], ['handling.sprintSpeed', 'Sprint']]),
    line('Reload', 's', [['handling.reloadTime', 'Tactical'], ['handling.emptyReloadTime', 'Empty']]),
    line('Swap', 's', [['handling.holsterTime', 'Equip'], ['handling.drawTime', 'Unequip']]),
  ],
  stability: [
    line('Breath sway', '°', [['stability.breathRangeDeg', 'Normal'], ['stability.breathLegend.held', 'Held'],
      ['stability.breathLegend.unstable', 'Unstable'], ['stability.breathLegend.normal', 'Legend normal']]),
    line('Hold breath', null, [['stability.holdBreathSeconds', 'Time'], ['stability.holdBreathRecoilScale', 'Recoil']]),
    axes('ADS shake', 'units', 'stability.adsCameraShakeHorizontal', 'stability.adsCameraShakeVertical'),
    axes('Hip shake', 'units', 'stability.hipCameraShakeHorizontal', 'stability.hipCameraShakeVertical'),
    line('Sway', '×', [['stability.hitCameraSway', 'Hit camera'], ['stability.hitGunSway', 'Hit gun'], ['stability.moveStability', 'Moving']]),
  ],
  waist: [
    line('Hip spread', '°', [['waist.hipSpreadDeg', 'Idle'], ['waist.maxSpreadDeg', 'Largest'],
      ['waist.legend.idle', 'Legend idle'], ['waist.legend.max', 'Legend max']]),
    line('ADS spread', '°', [['waist.adsSpreadDeg', 'Base'], ['waist.aimMaxSpreadDeg', 'Largest']]),
    line('Tactical aim', '°', [['waist.laserAimSpreadDeg', 'Standing'], ['waist.laserAimMovingSpreadDeg', 'Moving'],
      ['waist.laserAimCrouchWalkSpreadDeg', 'Crouch-walk'], ['waist.laserAimAirborneSpreadDeg', 'Airborne']]),
  ],
};

// The rows a folded card still shows: these where the card has them, else its first rows with a value above zero.
const keyRows = {recoil: ['20-shot recoil', 'Recoil', 'Random kick', 'Kick scale'], handling: ['Timing', 'Speed'], stability: ['Breath sway', 'ADS shake']};
const keyTitles = new Set(Object.values(keyRows).flat());
/** `sections` with `key: true` on the two rows a card shows before "Show all stats". */
export function keySections(sections) {
  const named = sections.filter(section => keyTitles.has(section.title));
  const key = (named.length ? named : sections.filter(section => section.items.some(item => item?.value))).slice(0, 2);
  return sections.map(section => ({...section, key: key.includes(section)}));
}

/** One card's sections, {title, unit, axes, items}. Each item: {path, label, title (full label), unit, value, baseline,
 *  change: 'better' | 'worse' | null}; an `axes` section keeps null for a hidden axis, so the other keeps its column.
 *  A section with a `note` has no items: the weapon lacks the data. */
export function cardSections(group, current, base) {
  const plan = statRowPlan(base, current), placed = new Set();
  const item = (path, label) => {
    placed.add(path);
    const value = valueAt(current, path), baseline = valueAt(base, path), definition = byPath.get(path);
    if (!definition || !Number.isFinite(value) || !plan.visible(path)) return null;
    const diff = value - baseline, better = definition.better;
    const change = !Number.isFinite(diff) || close(value, baseline) || !better ? null : diff * better > 0 ? 'better' : 'worse';
    return {path, label, stat: plan.label(path), title: statLabel(path, plan.label(path)), unit: definition.unit, value, baseline, change};
  };
  const sections = (cardLayout[group.detail] ?? []).map(section => {
    const items = section.items.map(([path, label]) => item(path, label));
    return {...section, items: section.axes ? items : items.filter(Boolean)};
  }).filter(section => section.items.some(Boolean));
  const other = detailRows(group, current, base).filter(row => !placed.has(row.path))
    .map(row => item(row.path, row.label)).filter(Boolean);
  if (other.length) sections.push(line('Other', null, other));
  if (group.detail === 'recoil' && !unitKickMetrics.some(key => Number.isFinite(current.recoil?.[key]))) {
    sections.push({...line('Random and spring kick', null, []), note: 'Not measured'});
  }
  return sections;
}
