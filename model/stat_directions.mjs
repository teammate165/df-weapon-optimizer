// Declared directions of the five main stats for every reader of a request
// (docs/optimization/pruning_proofs.md#patch-packages). Sibling of
// stat_targets.mjs; the patch-package reductions read only this registry.
//
// A direction says how raising one main stat by itself, with everything else
// fixed, moves one reader:
//   higher  never makes the reader worse (a clamp may hold it flat);
//   lower   never makes the reader better;
//   ignore  leaves the reader bit-identical;
//   any     unknown. Undeclared stats are `any`.
// Combining readers: `ignore` yields to the other, equal directions stay, and
// `higher` with `lower` (or anything with `any`) is `any`. A stat that is `any`
// for a request gets no dominance and no forecast tightening.
//
// tests/stat_directions.mjs is the guardrail: it moves each main stat by +-1
// through the native calculator on sample builds of several weapons, for both
// presets and every detailed stat, and fails when a reader moves against its
// declaration. A declaration it cannot confirm stays `any` here.
//
// Browser-safe: no Node APIs. Shipped in the static site's model/ directory.

export const HIGHER = 'higher', LOWER = 'lower', IGNORE = 'ignore', ANY = 'any';

// Main attribute ids. statIds in optimizer_policy.mjs covers the four the
// request can floor; `range` (2) feeds bullet range, velocity and ADS spread.
export const mainStatIds = Object.freeze({range: '2', control: '3', accuracy: '4', handling: '5', stability: '6'});
export const mainStatKeys = Object.freeze(Object.keys(mainStatIds));
const keyById = Object.freeze(Object.fromEntries(Object.entries(mainStatIds).map(([key, id]) => [id, key])));

// The main stat a WeaponMainAttribute.MainAttrValues.<id> target writes.
export function mainStatOfTarget(target) {
  const match = /^WeaponMainAttribute\.MainAttrValues\.([2-6])$/.exec(target);
  return match ? keyById[match[1]] : undefined;
}

// Display attributes (DisplayAttrValues.<id>) feed only the calculator's panel,
// which no objective, floor or detailed stat reads: `ignore` for every reader.
export const displayAttributeDirection = IGNORE;

// Direction of one patch target under combined directions; anything else is `any`.
export function targetDirection(target, directions) {
  if (/^DisplayAttrValues\.[2-6]$/.test(target)) return displayAttributeDirection;
  const stat = mainStatOfTarget(target);
  return stat ? directions?.[stat] ?? ANY : ANY;
}

const freeze = rows => Object.freeze(Object.fromEntries(Object.entries(rows).map(([key, value]) =>
  [key, Object.freeze({...value})])));

// Per preset, per objective in the preset's lexicographic order (objectiveNames).
// Attribute rules (all current packs): control -> GRecoil_H/V and kick, stability ->
// camera shake, breath and sway, handling -> ADS, sprint-to-fire and ADS move speed,
// accuracy -> hip spread, range -> bullet range, velocity and ADS spread.
export const objectiveStatDirections = Object.freeze({
  recoil: freeze({
    // Pattern, camera and kick.
    ads_recoil: {range: IGNORE, control: HIGHER, accuracy: IGNORE, handling: IGNORE, stability: HIGHER},
    // Recoil ties only: ADS and sprint-to-fire time.
    handling: {range: IGNORE, control: IGNORE, accuracy: IGNORE, handling: HIGHER, stability: IGNORE},
  }),
  agility: freeze({
    weighted_agility: {range: IGNORE, control: HIGHER, accuracy: HIGHER, handling: HIGHER, stability: HIGHER},
  }),
});

// The pattern cap (request.pattern_reduction_percent) reads the pattern component alone.
export const patternStatDirections = Object.freeze({range: IGNORE, control: HIGHER, accuracy: IGNORE,
  handling: IGNORE, stability: IGNORE});

// Detailed stat limits (builder/detailed-stats.mjs ids). Each lists the main
// stats that feed it and whether a higher stat helps the limit, whatever its
// own direction (max or min); unlisted main stats leave it unchanged. A
// detailed stat missing here is `any` for every main stat.
export const detailedStatFeeds = freeze({
  adsTime: {handling: HIGHER},
  adsSpeed: {handling: HIGHER},
  velocity: {range: HIGHER},
  horizontal: {control: HIGHER},
  vertical: {control: HIGHER},
  randomKick: {control: HIGHER},
  springKick: {control: HIGHER},
  gunStabilityHorizontalRms: {control: HIGHER},
  gunStabilityVerticalRms: {control: HIGHER},
  breath: {stability: HIGHER},
  movementSway: {stability: HIGHER},
});

// A minimum_stats floor on a main stat reads that stat only.
export const floorStatDirections = key => Object.freeze(Object.fromEntries(mainStatKeys.map(stat =>
  [stat, stat === key ? HIGHER : IGNORE])));

export function detailedStatDirections(id) {
  const feeds = detailedStatFeeds[id];
  return Object.freeze(Object.fromEntries(mainStatKeys.map(stat => [stat, feeds ? feeds[stat] ?? IGNORE : ANY])));
}

export function combineDirections(a = ANY, b = ANY) {
  if (a === IGNORE) return b;
  if (b === IGNORE) return a;
  return a === b ? a : ANY;
}

// One direction per main stat over a list of readers (each a {stat: direction} map).
export function combineReaders(readers) {
  return Object.freeze(Object.fromEntries(mainStatKeys.map(stat =>
    [stat, readers.reduce((direction, reader) => combineDirections(direction, reader?.[stat] ?? ANY), IGNORE)])));
}

// The objectives of a preset, in lexicographic order, or undefined if undeclared.
export function presetObjectiveReaders(preset, objectiveNames) {
  const table = objectiveStatDirections[preset];
  if (!table || !Array.isArray(objectiveNames) || !objectiveNames.length) return undefined;
  const readers = objectiveNames.map(name => table[name]);
  return readers.every(Boolean) ? readers : undefined;
}

// Every reader of a request: the preset's objectives, the pattern cap, stat
// floors and detailed stat limits. Undeclared readers make every stat `any`.
export function requestStatDirections({preset, objectiveNames, minimums = {}, detailedLimits = {}, patternCap = false}) {
  const objectives = presetObjectiveReaders(preset, objectiveNames);
  const anyReader = Object.fromEntries(mainStatKeys.map(stat => [stat, ANY]));
  const readers = [...(objectives ?? [anyReader])];
  if (patternCap) readers.push(patternStatDirections);
  for (const key of Object.keys(minimums ?? {})) readers.push(mainStatIds[key] ? floorStatDirections(key) : anyReader);
  for (const id of Object.keys(detailedLimits ?? {})) readers.push(detailedStatDirections(id));
  return combineReaders(readers);
}

// Directions of the first (primary) objective alone, for loss bounds.
export function primaryObjectiveDirections(preset, objectiveNames) {
  const objectives = presetObjectiveReaders(preset, objectiveNames);
  return objectives ? combineReaders([objectives[0]]) : undefined;
}

// Attribute rules the declarations were checked against (tests/stat_directions.mjs):
// per main stat, the direct-rule targets and each curve-mapped target with its
// mapping type and the trend of its curve. `packStatDirections` turns a stat
// into `any` for a pack whose rule differs or whose curve does not keep that trend.
const DMTS = 'DeltaMappingThenScale';
export const attributeRuleShapes = Object.freeze({
  range: {direct: ['GBullet_Velocity', 'GBullet_Range', 'GSpread_ADS'],
    curves: {GBullet_Range: ['AbsoluteMappingThenScale', 'up']}},
  control: {direct: ['GRecoil_V', 'GGunkick_ADSRecoilH', 'GRecoilRecovery'],
    curves: {GRecoil_H: [DMTS, 'down'], GRecoil_V: [DMTS, 'down'], GGunkickSpring: [DMTS, 'down'],
      GGunkickRandom: [DMTS, 'down']}},
  accuracy: {direct: ['GRecoil_Hip', 'GSpread_Hip', 'GSpread_Hip_Continuous'],
    curves: {GSpread_Hip: [DMTS, 'down'], GSpread_Hip_Continuous: [DMTS, 'down']}},
  handling: {direct: ['GAiming_ADSTime', 'GSprintToFireTime', 'GMovement_ADSSpeed'],
    curves: {GAiming_ADSTime: ['AbsoluteMapping', 'down'], GSprintToFireTime: [DMTS, 'down'],
      GMovement_ADSSpeed: ['DeltaMapping', 'up'], GMovement_SilentWalkSpeed: ['DeltaMapping', 'up']}},
  stability: {direct: [],
    curves: Object.fromEntries(['GBreathScale', 'GBreathTime', 'GBreathRecoil', 'BehitGunSway', 'AimMoveGunSway',
      'GRecoil_HShake', 'GRecoil_VShake'].map(target => [target, [DMTS, 'down']]))},
});

// Does `curve` keep `trend` (non-strictly) on a 1/8 grid 64 input units past its points?
function curveKeeps(curve, trend, evaluate) {
  const inputs = (curve?.points ?? []).map(point => Number(point.inputValue));
  if (!inputs.length || !inputs.every(Number.isFinite)) return false;
  const low = Math.min(...inputs) - 64, high = Math.max(...inputs) + 64;
  let previous = evaluate(curve, low);
  for (let x = low + 0.125; x <= high; x += 0.125) {
    const value = evaluate(curve, x);
    if (!Number.isFinite(value) || (trend === 'up' ? value < previous : value > previous)) return false;
    previous = value;
  }
  return true;
}

const ruleChecks = new WeakMap();
export function statRuleMatches(pack, mode, stat, evaluate) {
  let checks = ruleChecks.get(pack);
  if (!checks) ruleChecks.set(pack, checks = new Map());
  const key = mode + '|' + stat;
  if (!checks.has(key)) checks.set(key, ruleMatches(pack, mode, stat, evaluate));
  return checks.get(key);
}

function ruleMatches(pack, mode, stat, evaluate) {
  const shape = attributeRuleShapes[stat];
  const id = mainStatIds[stat];
  const rule = pack.attributeRules?.weaponOverrides?.[id] || pack.attributeRules?.defaults?.[id];
  if (!shape || !rule) return false;
  const direct = rule.directRuleTargets ?? [];
  if (direct.length !== shape.direct.length || !shape.direct.every(target => direct.includes(target))) return false;
  const mappings = rule.curveMappings ?? [];
  const expected = Object.entries(shape.curves);
  if (mappings.length !== expected.length) return false;
  return expected.every(([target, [type, trend]]) => {
    const mapping = mappings.find(row => row.target === target);
    return mapping?.mappingType === type && curveKeeps(pack.curves?.[mapping.curveIds?.[mode]], trend, evaluate);
  });
}

// `directions` with every stat whose attribute rule this pack does not match made `any`.
// `evaluate` is the native curve function (calibration runtime curves.r).
export function packStatDirections(pack, mode, directions, evaluate) {
  if (!directions || typeof evaluate !== 'function') return undefined;
  return Object.freeze(Object.fromEntries(mainStatKeys.map(stat => [stat,
    directions[stat] !== ANY && statRuleMatches(pack, mode, stat, evaluate) ? directions[stat] : ANY])));
}
