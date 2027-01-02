// Rust solver model exporter (dual-host: Node and browser workers; no Node-only APIs).
//
// JavaScript stays the single source of truth for data. This module runs the pinned calculator's own
// collection, reference and routing code once per item and writes the result as plain data, so the Rust
// solver (solver/) ports only the arithmetic: the bucket fold, curve evaluation, fire control, the recoil
// chart and the loss. Spec: .scratch/solver-rebuild/spec.md §3 (local-only).
//
//   buildRustModel({pack, shop, prices, mode, modules, request, stamp}) -> model (JSON-safe object)
//
// Contract with the Rust side (solver/src/model.rs). Rust refuses any other schema.
import {createDifference} from './build_difference.mjs?v=76aede3cc1ba5ac6';
import {compileMounts} from './scip_mount_model.mjs?v=76aede3cc1ba5ac6';
import {presets} from './optimizer_presets.mjs?v=76aede3cc1ba5ac6';
import {RECOVERY_DELAY_MS} from './timed_recoil.mjs?v=76aede3cc1ba5ac6';
import {KICK_FADE_RATE, KICK_TO_UNITS2, PERCEIVED_REFERENCE} from './perceived_recoil.mjs?v=76aede3cc1ba5ac6';
import {defaultRecoilWeights} from '../optimizer_weights.mjs?v=76aede3cc1ba5ac6';
import {createChoiceGroups} from './choice_groups.mjs?v=76aede3cc1ba5ac6';
import {recoilSpanShots, triggerOnly} from './recoil_span.mjs?v=76aede3cc1ba5ac6';
import {detailedStatDirections, floorStatDirections, mainStatIds, mainStatKeys, patternStatDirections, presetObjectiveReaders,
  statRuleMatches} from './stat_directions.mjs?v=76aede3cc1ba5ac6';
import {detailedStats, detailedStatSources, evaluateDetailedStat, unavailableDetailedStats} from '../detailed-stats.mjs?v=76aede3cc1ba5ac6';

// Schema 2 (milestone 2): mounts.constraints carry Exact ordinary's automatic-search policy, which Rust applies.
// Schema 3 (milestone 3): the firing-kick profile and its scale fallbacks (Gun Stability RMS, `tools/gun_stability.mjs?v=76aede3cc1ba5ac6`).
// Schema 4: every registered detailed stat's computation (`detailed_stats`, from builder/detailed-stats.mjs), the
// main-attribute bases (stat floors) and the overrides' base-stat modifiers.
// Schema 5: the `recoil_span` stat operation (20-shot ADS recoil span, `tools/recoil_span.mjs?v=76aede3cc1ba5ac6`).
// Schema 6: `kick_score`, the Lowest Recoil kick coefficients (`tools/kick_score.mjs?v=76aede3cc1ba5ac6`); kick is absolute in the loss.
// Schema 7: Gun Stability RMS retired (no firing-kick profile); `row_read`, pack data by firing-animation row.
// Schema 9: perceived recoil (`tools/perceived_recoil.mjs?v=76aede3cc1ba5ac6`): `perceived` scale, each recoil row's camera `shake`.
// Schema 8: each recoil profile's `random`, random recoil's pattern multiplier [H, V] (the scorer's `randomMultiplier`);
// fields the game client supplies carry its names (WeaponRecoilTable sections, WeaponAttributeTable timing fields,
// AimingOnAnimTime), mapped here from the pack's dfttk layout. Fields with no client source keep their names.
// Schema 12: `TriggerRecoil_H`/`_V` targets (single/burst bonuses); the trigger pattern has no `single`.
// Schema 13: `recoil_span` takes the full-auto and the single/burst recoil value.
// Schema 17: `perceived` carries the kick fade (`stock_string_ms`, `fade_ms`, `fade_rate`).
// Schema 18: `perceived` loses `kick2_knee` (the steeper kick, removed 2026-12-26).
// Schema 19: `perceived` loses `string_ms` (no penalty for fast fire); `kick_score` `v.climb`, the steady upward kick a chart pattern counts.
// Schema 20: `perceived` has `string_ms` again (the penalty for fast fire); no preset sends `v.climb`.
export const RUST_MODEL_SCHEMA = 20;

export const OPERATIONS_BUDGET = 300000;
const MODIFIERS = {Initial: 'set', final: 'set', Addend: 'add', Mult_A: 'mult_a', Mult_C: 'mult_c'};
const MAIN_KEYS = ['2', '3', '4', '5', '6'];
const REFERENCE_KEYS = ['waistSpreadProfileId', 'waistRecoilProfileId', 'adsSpreadProfileId', 'adsRecoilProfileId',
  'movementProfileId', 'bulletProfileId', 'aimingProfileId'];
// Targets read by the scoring path with an explicit fallback (calculator `value(target, fallback)` calls).
const SCORED_TARGETS = ['GRecoil_H', 'GRecoil_V', 'GRecoil_HShake', 'GRecoil_VShake', 'GGunkickRandom', 'GGunkickSpring',
  'GAiming_ADSTime', 'GSprintToFireTime', 'FireInterval', 'GRateOfFire', 'FireRateMode', 'FireCD', 'FireDelayTime',
  'ChamberTime',
  // Gun-kick axis scales (`tools/kick_score.mjs?v=76aede3cc1ba5ac6`).
  'GGunKickH', 'GGunkickH', 'GGunKickV', 'GGunkickV',
  // The firing-animation row that picks the kick score's coefficients (`tools/kick_score.mjs?v=76aede3cc1ba5ac6` FIRING_ANIM_TARGET).
  'WeaponAppearanceTable.FiringAnimId'];

// 64-bit FNV-1a over UTF-16 code units, as two 32-bit lanes; a cache and checkpoint key, not a security hash.
export function modelHash(text) {
  let a = 0x811c9dc5, b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const finiteOrNull = value => Number.isFinite(value) ? value : null;
const numberOrNull = value => finiteOrNull(Number(value));
const positiveOrNull = value => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : null; };

export function buildRustModel({pack, shop, prices, mode, modules, request = {}, stamp = {}}) {
  const {kernel, curves, calculate} = modules;
  const native = kernel.u?.screeningStateContract;
  if (native?.version !== 1 || native.policy !== 'strongest_per_stat_v1') throw Error('Unsupported calculator state contract');
  if (!['bd', 'sol', 'mp'].includes(mode)) throw Error('Unknown mode ' + mode);
  if (request.firing === 'spam') throw Error('The Rust model covers held fire only');
  const defaults = {mode, tacticalEffective: true, tunes: {}, ammoItemId: null, includeAmmo: false};

  // Bucket names, interned. Rust indexes buckets by position.
  const targets = [], targetIndex = new Map();
  const intern = name => {
    if (!targetIndex.has(name)) { targetIndex.set(name, targets.length); targets.push(name); }
    return targetIndex.get(name);
  };
  // Scoring protocol, fixed per weapon and request (the preset decides it once from the stock build).
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({pack, request: {...request, mode}, kernel, curves, calculate, mode, resolve});
  const trigger = scorer.triggerPattern;
  const pattern = trigger ? {kind: 'trigger', chart: trigger.kind.endsWith('-chart-v3'), shots: trigger.shots} : {kind: scorer.solverPlan.chartPattern ? 'chart' : 'legacy'};
  // The trigger pattern's own recoil multipliers: everything written to GRecoil_*, plus the single/burst bonuses. The
  // calculator reads only the Mult_A of those (`j`), so one bucket holds the sum. Ordinary recoil keeps its own targets.
  const fired = new Map();
  const bonuses = [...Object.values(pack.effectsByItemId ?? {}).flatMap(byMode => byMode[mode] ?? []),
    ...Object.values(pack.tunes ?? {}).flatMap(tune => tune.functions ?? [])].filter(op => op.target?.endsWith('_singleorburst'));
  // Fire modes a build can have: the stock set, or one an override brings. Those without full auto use these targets.
  const stockModes = kernel.n(pack, kernel.u(pack, curves.o(pack, []), {mode, tacticalEffective: false, tunes: {}, includeAmmo: false,
    ammoItemId: null}).appliedParts, 1).supportedModes;
  const special = pack.combat?.specialFire ?? {};
  const modeSets = [stockModes, special.weaponProfile?.supportedModes,
    ...Object.values(special.itemOverrides ?? {}).map(override => override.supportedModes)].filter(Boolean);
  if ((trigger || modeSets.some(triggerOnly)) && bonuses.length) {
    if (bonuses.some(op => op.modifier !== 'Mult_A')) throw Error('Unsupported single/burst recoil operation');
    for (const axis of ['H', 'V']) for (const suffix of ['', '_singleorburst']) fired.set(`GRecoil_${axis}${suffix}`, `TriggerRecoil_${axis}`);
  }

  // Every bucket one operation writes, learned from the calculator's own fold: its target, the fold's aliases and
  // the main-attribute direct rule targets, with multiplicity (a probe Addend of 1 counts the writes per bucket).
  const routes = new Map();
  const route = (operation, target) => {
    const key = operation + '|' + target;
    if (!routes.has(key)) {
      const buckets = native.numeric(pack, [{operation, target, modifier: 'Addend', value: 1}]).buckets;
      const writes = [];
      for (const [name, bucket] of buckets) {
        if (!Number.isInteger(bucket.addend) || bucket.addend < 1) throw Error('Unexpected fold route for ' + key);
        for (let i = 0; i < bucket.addend; i++) writes.push(intern(name), ...fired.has(name) ? [intern(fired.get(name))] : []);
      }
      routes.set(key, writes);
    }
    return routes.get(key);
  };

  // Reference writes, learned by probing the calculator's reference resolver with a marker value.
  const baseReferences = native.references(pack, mode, [], null);
  const referenceProbe = new Map();
  const referenceKey = target => {
    if (!referenceProbe.has(target)) {
      const probe = native.references(pack, mode, [{operation: 'StaticAttributeReplace', target, value: '\u0000probe'}], null);
      referenceProbe.set(target, REFERENCE_KEYS.find(key => probe[key] === '\u0000probe') ?? null);
    }
    return referenceProbe.get(target);
  };

  const exportOperation = op => {
    const foldable = op.operation === 'StaticAttributeModify' || op.operation === 'StaticAttributeReplace';
    const value = Number(op.value);
    const modifier = MODIFIERS[op.modifier] ?? null;
    const laser = op.sourceKind === 'part' && op.scope === 'TacticalEffective';
    if (laser && (op.operation !== 'StaticAttributeModify' || op.modifier !== 'Addend' || !Number.isFinite(op.value))) {
      throw Error('Unsupported enabled laser operation');
    }
    const reference = op.operation === 'StaticAttributeReplace' ? referenceKey(op.target) : null;
    return {
      // A write with no recognised modifier or a nonfinite value changes no bucket value.
      writes: foldable && modifier && Number.isFinite(value) ? route(op.operation, op.target) : [],
      modifier: modifier ?? 'none', value: Number.isFinite(value) ? value : 0,
      laser: laser ? intern(op.target) : null,
      reference: reference ? {key: reference, value: String(op.value)} : null,
    };
  };

  const base = native.collect(pack, {mounted: []}, defaults).operations;
  const weaponOps = base.map(exportOperation);

  // Items: native collection of one mounted item under default tuning, minus the weapon's own operations.
  // Laser selection is per target across the whole build; a per-item pre-selection is consistent with it.
  const itemIds = Object.keys(pack.parts ?? {});
  const items = {};
  for (const itemId of itemIds) {
    const operations = native.collect(pack, {mounted: [{slotPath: '\u0000', itemId}]}, defaults).operations;
    if (operations.length < base.length) throw Error('Native collection dropped weapon operations');
    const override = pack.combat?.specialFire?.itemOverrides?.[itemId] ?? null;
    items[itemId] = {
      ops: operations.slice(base.length).map(exportOperation),
      tune_ids: pack.parts[itemId]?.tuneIds ?? [],
      bound_ammo: Boolean(pack.parts[itemId]?.boundAmmoByMode?.[mode]),
      override: override && exportOverride(override),
      unmodeled: Boolean(pack.combat?.specialFire?.explicitlyUnmodeled?.items?.[itemId]),
    };
  }

  // Curves, sorted as the calculator's evaluator sorts them (stable by input).
  const curveTable = {};
  const curveRef = id => {
    const curve = pack.curves?.[id];
    if (!curve) return null;
    if (!curveTable[id]) {
      curveTable[id] = [...curve.points ?? []].sort((a, b) => a.inputValue - b.inputValue).map(p => ({
        input: p.inputValue, output: p.outputValue, cubic: p.interpolationMode === 'RCIM_Cubic',
        leave: finiteOrNull(p.leaveTangent), arrive: finiteOrNull(p.arriveTangent)}));
    }
    return id;
  };

  // Tuning controls per mounted context (item, socket, host), as the calculator resolves them, with the grid
  // positions exactly as JS produces them (toFixed(6)).
  const compiled = compileMounts({pack, shop, prices, request: {...request, mode,
    ...(mode === 'bd' && request.budget === undefined ? {budget: shop.weapons[pack.weaponId]?.gunsmithLimit} : {}),
    // Operations: the sweep oracle's default budget (`--operations-budget 300000`) unless the request gives one.
    ...(mode === 'sol' && request.budget === undefined ? {budget: OPERATIONS_BUDGET} : {})}}, kernel);
  const controlKey = node => `${node.item}|${node.socketId}|${node.host}`;
  const controls = {};
  for (const node of compiled.nodes) {
    const key = controlKey(node);
    if (controls[key]) continue;
    const row = {slotPath: node.path, itemId: node.item, socketId: Number(node.socketId), hostItemId: node.host};
    controls[key] = (pack.parts[node.item]?.tuneIds ?? []).map(id => {
      const control = curves.c(pack, row, id);
      if (!control) return {tune_id: id, present: false};
      const range = control.range ?? {};
      return {
        tune_id: id, present: true, enabled: control.enabled !== false,
        default_value: Number(range.defaultValue) || 0,
        min: numberOrNull(range.minValue), max: numberOrNull(range.maxValue),
        notch: control.sliderType === 'Discrete' && control.notch > 0 ? control.notch : null,
        grid: curves.n(control),
        functions: (control.functions ?? []).map(f => ({
          writes: route('StaticAttributeModify', f.target), modifier: MODIFIERS[f.modifier] ?? 'none',
          curve: curveRef(f.curveId), velocity: f.target === 'GBullet_Velocity'})),
      };
    });
  }

  // Main-attribute curve mappings, in the calculator's order.
  const mainBase = pack.weapon.attributes.mainAttrValues;
  const mappings = [];
  for (const key of MAIN_KEYS) {
    const rule = pack.attributeRules?.weaponOverrides?.[key] || pack.attributeRules?.defaults?.[key];
    for (const mapping of rule?.curveMappings ?? []) {
      const curveId = mapping.curveIds?.[mode];
      if (!pack.curves?.[curveId]) continue;
      const points = [...pack.curves[curveId].points ?? []];
      const anchor = target => pack.weapon.attributes.independentCurve ? 0
        : points.filter(p => Math.abs(p.outputValue - target) < 1e-9)
          .sort((a, b) => Math.abs(a.inputValue) - Math.abs(b.inputValue))[0]?.inputValue || 0;
      const type = {AbsoluteMapping: 'absolute', AbsoluteMappingThenScale: 'absolute_then_scale',
        DeltaMapping: 'delta', DeltaMappingThenScale: 'delta_then_scale'}[mapping.mappingType];
      if (!type) continue;
      for (const target of [mapping.target, ...fired.has(mapping.target) ? [fired.get(mapping.target)] : []]) mappings.push({
        main: intern(`WeaponMainAttribute.MainAttrValues.${key}`), main_base: Number(mainBase[key]) || 0,
        type, target: intern(target), curve: curveRef(curveId),
        anchor: type === 'delta' ? anchor(0) : type === 'delta_then_scale' ? anchor(1) : 0});
    }
  }
  for (const key of MAIN_KEYS) intern(`WeaponMainAttribute.MainAttrValues.${key}`);
  for (const name of SCORED_TARGETS) intern(name);

  // Base targets (calculator `targets`): fixed values plus per-profile tables, chosen by the resolved references.
  const handling = pack.handling ?? {}, weapon = pack.weapon;
  const behavior = handling.weaponBehaviorProfiles?.[weapon.references.weaponBehaviorProfileId];
  const fixedTargets = native.targets(pack, {});
  const profileTargets = {
    bulletProfileId: [pack.combat?.bulletProfiles ?? {}, p => ({GBullet_Range: p?.validDistanceCm || 0, GBullet_Velocity: p?.initialSpeedCmPerSecond || 0})],
    movementProfileId: [handling.movementProfiles ?? {}, p => ({GMovement_ADSSpeed: p?.adsMovementModifier || 0, GMovement_SilentWalkSpeed: p?.silentMoveSpeedCmPerSecond || 0})],
    aimingProfileId: [handling.aimingProfiles ?? {}, p => ({GAiming_ADSTime: p?.adsOnTimeSeconds || 0})],
    waistSpreadProfileId: [handling.spreadProfiles ?? {}, p => ({GSpread_Hip: p?.baseSpreadDegrees?.horizontal || 0, GSpread_Hip_Continuous: p?.maximumSpreadDegrees?.horizontal || 0})],
  };
  const baseTargets = {fixed: {}, by_reference: {}};
  for (const [name, value] of Object.entries(fixedTargets)) {
    baseTargets.fixed[intern(name)] = value;
    if (fired.has(name)) baseTargets.fixed[intern(fired.get(name))] = value;
  }
  for (const [key, [table, read]] of Object.entries(profileTargets)) {
    const missing = Object.fromEntries(Object.entries(read(undefined)).map(([name, value]) => [intern(name), value]));
    const profiles = {};
    for (const [id, profile] of Object.entries(table)) {
      profiles[id] = Object.fromEntries(Object.entries(read(profile)).map(([name, value]) => [intern(name), value]));
    }
    baseTargets.by_reference[key] = {missing, profiles};
  }
  // Cross-check the split against the calculator on the stock references.
  const stockTargets = native.targets(pack, baseReferences);
  for (const [name, value] of Object.entries(stockTargets)) {
    const index = intern(name);
    let expected = baseTargets.fixed[index];
    for (const [key, {missing, profiles}] of Object.entries(baseTargets.by_reference)) {
      if (index in missing) expected = (profiles[baseReferences[key]] ?? missing)[index];
    }
    if (!Object.is(expected, value)) throw Error(`Base target split disagrees for ${name}`);
  }

  const recoilProfile = profile => {
    const phase = p => p && {
      HorizontalRecoils: p.horizontalValues ? p.horizontalValues.map(finiteOrNull) : null,
      VerticalRecoils: p.verticalValues ? p.verticalValues.map(finiteOrNull) : null,
      HorizontalScale: finiteOrNull(p.horizontalScale), VerticalScale: finiteOrNull(p.verticalScale)};
    return {ContinueShootRecoil: phase(profile.continuousFire), SingleOrBurstShootRecoil: phase(profile.singleShot),
      ContinueShootRecoilLoop: phase(profile.loop)};
  };

  const profile = special.weaponProfile;
  const sdk = weapon.fireControl.sdkTiming;
  const fireControl = {
    SuppportFireModes: [...weapon.fireControl.supportedModes ?? []],
    FireInterval: weapon.fireControl.fireIntervalSeconds,
    burst_count: numberOrNull(weapon.fireControl.burstCount),
    profile: profile ? {supported_modes: profile.supportedModes ? [...profile.supportedModes] : null,
      rules: Array.isArray(profile.fireScheduleRules) ? profile.fireScheduleRules.map(exportRule) : [],
      schedule_status: profile.scheduleStatus || null, trigger_delay_ms: Number(profile.triggerDelayMs) || 0,
      display_fire_rate_rpm: numberOrNull(profile.displayFireRateRpm)} : null,
    unmodeled_weapon: Boolean(special.explicitlyUnmodeled?.weapon),
    sdk: sdk ? {FireRateMode: typeof sdk.fireRateMode === 'string' ? sdk.fireRateMode : null,
      FireInterval: numberOrNull(sdk.fireInterval), FireCD: numberOrNull(sdk.fireCd),
      FireDelayTime: numberOrNull(sdk.fireDelayTime), ChamberTime: numberOrNull(sdk.chamberTime),
      BurstFireBulletCount: numberOrNull(sdk.burstCount), BurstFireCD: numberOrNull(sdk.burstFireCd),
      BurstFireInterval: numberOrNull(sdk.burstFireInterval), AutoFireSingleInterval: numberOrNull(sdk.autoFireSingleInterval)} : null,
  };
  function exportOverride(override) {
    return {requires: (override.requiresItemIds ?? []).map(String),
      supported_modes: override.supportedModes ? [...override.supportedModes] : null,
      schedule_policy: override.schedulePolicy ?? null,
      rules: override.fireScheduleRules ? override.fireScheduleRules.map(exportRule) : null,
      has_rules: Boolean(override.fireScheduleRules?.length),
      trigger_delay_modifier_ms: Number(override.triggerDelayModifierMs) || 0,
      fire_rate: Number(override.baseStatModifiers?.fireRate) || 0,
      // `Number(value) || 0` per modifier, as the calculator reads them (`overrideProduct` stats).
      base_stat_modifiers: Object.fromEntries(Object.entries(override.baseStatModifiers ?? {})
        .map(([key, value]) => [key, Number(value) || 0]))};
  }
  // A schedule rule: its raw mode (the calculator tests raw modes) and its normalized form, or null.
  function exportRule(rule) {
    const normalized = curves.d(rule);
    return {raw_mode: typeof rule?.mode === 'string' ? rule.mode : null, rule: normalized && {
      mode: normalized.mode, shots: normalized.shots ?? null, rpm: normalized.rpm ?? null,
      sustained_rpm: normalized.sustainedRpm ?? null, inter_burst_ms: normalized.interBurstIntervalMs ?? null,
      scale_with_rate: normalized.scaleWithFireRateModifier !== false,
      interval_scales: normalized.intervalScales ?? null, sustained_scale: normalized.sustainedIntervalScale ?? null}};
  }

  const recoilProfiles = {};
  for (const [id, p] of Object.entries(handling.recoilProfiles ?? {})) {
    recoilProfiles[id] = {...recoilProfile(p), random: scorer.randomMultiplier(id),
      // How long a shot pushes the aim, in ms, before it recovers (`recoveredPoints`); null without a spring.
      ease_ms: weapon.recoilRecovery && p.easeSeconds > 0 ? p.easeSeconds * 1000 : null,
      // [pitch, yaw] ADS camera-shake amplitude (`shakeSquared`); 0 when absent.
      shake: [p.cameraShake?.pitch?.amplitude ?? 0, p.cameraShake?.yaw?.amplitude ?? 0]};
  }

  // Exact ordinary's automatic-search policy (excluded accessory sockets, the bipod grip), applied as
  // `prepareExactOrdinary` does, so the Rust solver answers the same question.
  createChoiceGroups({pack, mode, shop, prices, kernel, curves, preset: scorer, fixed: request.fixed ?? [],
    forbiddenItems: new Set(request.forbidden_item_ids ?? [])}).constrain(compiled, {preserveIdentities: true, preserveBundled: true});

  // The compiled mount graph: purchasable choices, mount nodes with their activation expressions, and the
  // linear constraints of compileMounts plus the policy above.
  const ref = value => typeof value === 'number' ? value : String(value);
  const model = compiled.model;
  // What each part counts as when two builds are compared (Operations' alternates).
  const difference = createDifference({pack, mode, kernel, costs: mode === 'bd' ? shop.partCosts : prices});
  const mounts = {
    budget: compiled.budget,
    players: [...compiled.players.values()].map(p => ({path: p.path, item: p.item, var: ref(p.value), cost: p.cost ?? null,
      ...(difference.part(p.path, p.item) ?? {family: null, label: null})})),
    nodes: compiled.nodes.map(n => ({path: n.path, item: n.item, host: n.host, socket_id: Number(n.socketId),
      equipped: ref(n.equipped), default_mounted: ref(n.defaultMounted), active: ref(n.active), controls: controlKey(n)})),
    groups: compiled.groups.map(g => ({key: g.key, path: g.path, host: g.host,
      slots: g.slots.map(s => ({path: s.path, socket_id: Number(s.socket.socketId),
        nodes: s.nodes.map(n => compiled.nodes.indexOf(n))}))})),
    booleans: Object.fromEntries([...model.booleanNodes].map(([name, node]) => [name, {kind: node.kind, args: node.args.map(ref)}])),
    constraints: model.constraints.map(c => ({name: c.name, terms: [...c.expression.terms], sense: c.sense, bound: c.bound})),
  };

  const body = {
    weapon_id: pack.weaponId, mode, targets, weapon_ops: weaponOps, items, curves: curveTable, controls,
    mappings, base_targets: baseTargets,
    references: Object.fromEntries(REFERENCE_KEYS.map(key => [key, baseReferences[key] ?? null])),
    recoil_profiles: recoilProfiles,
    AimingOnAnimTime: Object.fromEntries(Object.entries(handling.aimingProfiles ?? {}).map(([id, p]) => [id, finiteOrNull(p.adsOnTimeSeconds)])),
    profile_ids: Object.fromEntries([['bullet', pack.combat?.bulletProfiles], ['movement', handling.movementProfiles],
      ['aiming', handling.aimingProfiles], ['spread', handling.spreadProfiles], ['recoil', handling.recoilProfiles]]
      .map(([name, table]) => [name, Object.keys(table ?? {})])),
    fallbacks: {kick_random: behavior?.kickScales?.randomKickScale ?? 1, kick_spring: behavior?.kickScales?.springKickScale ?? 1,
      SprintToFireSpeed: weapon.timings.sprintToFireSeconds},
    fire_control: fireControl, pattern, baseline: scorer.baseline, mounts,
    // Lowest Recoil kick (`tools/kick_score.mjs?v=76aede3cc1ba5ac6` `kickScore`): Rust repeats its operation order bit for bit.
    kick_score: scorer.kickCoefficients,
    // The recovery spring per axis [H, V], each [Hz, damping ratio] (`tools/timed_recoil.mjs?v=76aede3cc1ba5ac6` `recoveryFactor`).
    recovery: [weapon.recoilRecovery?.horizontal ?? [0, 0], weapon.recoilRecovery?.vertical ?? [0, 0]], recovery_delay_ms: RECOVERY_DELAY_MS,
    // Perceived recoil (`tools/perceived_recoil.mjs?v=76aede3cc1ba5ac6` `perceivedSum`): the scale and the reference kick.
    perceived: {pattern_scale: scorer.solverPlan.perceived.patternScale, string_ms: scorer.solverPlan.perceived.stringMs, shake_form: scorer.solverPlan.perceived.shakeForm,
      shake_scale: scorer.solverPlan.perceived.shakeScale, kick2_ref: PERCEIVED_REFERENCE.kick2, kick_to_units2: KICK_TO_UNITS2,
      stock_string_ms: scorer.solverPlan.perceived.stockStringMs, fade_ms: scorer.solverPlan.perceived.fadeMs, fade_rate: KICK_FADE_RATE,
      default_weights: {...defaultRecoilWeights}},
  };
  // Detailed stats (builder/detailed-stats.mjs), each with its computation compiled for Rust (solver/rust/src/
  // stats.rs): parts that read no build state are evaluated here with the registry's own interpreter; pack data read
  // through a reference becomes a table by profile id; `ratioToBase` carries its stock-build denominator;
  // `recoilSpan` carries whether the stock build fires Single only (the replot of a converted weapon).
  const unavailable = new Set(unavailableDetailedStats(pack));
  const baseState = kernel.u(pack, curves.o(pack, []), {mode, tacticalEffective: false, tunes: {}, includeAmmo: false,
    ammoItemId: null});
  const numberOrUndefined = (value, where) => {
    if (value === undefined || typeof value === 'number') return value ?? null;
    throw Error(`Detailed stat ${where}: non-numeric pack value ${JSON.stringify(value)}`);
  };
  // [full-auto, single/burst] recoil value; one no build can use repeats the other, so the solver bounds one target.
  const spanScales = (axis, auto) => {
    const target = `TriggerRecoil_${axis === 'x' ? 'H' : 'V'}`;
    const burst = fired.size && modeSets.some(triggerOnly) ? {...auto, target: intern(target)} : auto;
    return [modeSets.every(triggerOnly) ? burst : auto, burst];
  };
  const compileStat = (id, e) => {
    const rowsOf = x => x[0] === 'read' && detailedStatSources[x[1]].rows?.table.reduce((at, key) => at?.[key], pack);
    const dynamic = x => Array.isArray(x) && (['value', 'overrideProduct', 'ratioToBase', 'recoilSpan'].includes(x[0]) ||
      (x[0] === 'read' && Boolean(detailedStatSources[x[1]].reference || rowsOf(x))) ||
      (x[0] !== 'read' && x[0] !== 'num' && x.slice(1).some(dynamic)));
    // Pack data by the build's firing-animation row, `fallback` applied to each value (`??`).
    const rowRead = (x, fallback = v => v) => {
      const {rows, object} = detailedStatSources[x[1]];
      const dig = keys => keys.reduce((at, key) => at?.[key], pack);
      const at = row => fallback(x.slice(2).reduce((value, key) => value?.[key], row));
      return {op: 'row_read', target: intern(rows.target), own: dig(rows.own) ?? 0,
        own_value: numberOrUndefined(at(dig(object)), id), values: Object.fromEntries(Object.entries(rowsOf(x))
        .map(([row, data]) => [row, numberOrUndefined(at(data), id)]))};
    };
    if (!dynamic(e)) {
      return {op: 'const', value: numberOrUndefined(evaluateDetailedStat(pack, e, {state: {references: {}, value: () => NaN}}), id)};
    }
    switch (e[0]) {
      case 'value': return {op: 'value', target: intern(e[1]), fallback: compileStat(id, e[2])};
      case 'read': {
        if (rowsOf(e)) return rowRead(e);
        const source = detailedStatSources[e[1]];
        const table = source.table.reduce((at, key) => at?.[key], pack) ?? {};
        return {op: 'read', reference: source.reference, values: Object.fromEntries(Object.entries(table)
          .map(([profile, row]) => [profile, numberOrUndefined(e.slice(2).reduce((at, key) => at?.[key], row), id)]))};
      }
      case 'or': case 'add': case 'mul': case 'div': case 'fround': case 'floor': case 'abs':
        return {op: e[0], args: e.slice(1).map(x => compileStat(id, x))};
      case 'ratioToBase': return {op: 'ratio_to_base', args: [compileStat(id, e[1])],
        base: numberOrUndefined(evaluateDetailedStat(pack, e[1], {state: baseState}), id)};
      case 'overrideProduct': return {op: 'override_product', field: e[1]};
      case 'coalesce': {
        // Only a row read with a static fallback: Rust has no `??`, so the fallback is folded into each row.
        if (!rowsOf(e[1]) || dynamic(e[2])) throw Error(`Detailed stat ${id}: unsupported dynamic coalesce`);
        const fallback = evaluateDetailedStat(pack, e[2], {state: {references: {}, value: () => NaN}});
        return rowRead(e[1], v => v ?? fallback);
      }
      case 'recoilSpan': {
        return {op: 'recoil_span', axis: e[1], shots: e[3] ?? recoilSpanShots, stock_single_only: stockModes.length === 1 && stockModes[0] === 'Single',
          args: spanScales(e[1], compileStat(id, e[2]))};
      }
      default: throw Error(`Detailed stat ${id}: unknown expression ${e[0]}`);
    }
  };
  body.detailed_stats = Object.entries(detailedStats).filter(([, stat]) => stat.solver.includes('rust'))
    .map(([id, stat]) => ({id, direction: stat.direction, available: !unavailable.has(id), value: compileStat(id, stat.value)}));
  // Stat floors (`minimum_stats`) read `mainAttr[k]`: the main-attribute bucket over the raw base.
  body.main_attr_bases = Object.fromEntries(MAIN_KEYS.map(key => [key, numberOrNull(pack.weapon.attributes.mainAttrValues?.[key])]));
  // Patch packages, layer 3 (pruning_proofs.md#patch-packages): how raising each main stat alone moves each reader a
  // request can have (tools/stat_directions.mjs, the detailed stats' from the registry). The solver combines the
  // readers of its own request; a stat whose attribute rule this pack does not match is `any`.
  body.stat_directions = {
    main_stat_ids: mainStatIds,
    objectives: presetObjectiveReaders('recoil', scorer.objectiveNames) ?? null,
    pattern: patternStatDirections,
    floors: Object.fromEntries(mainStatKeys.map(key => [key, floorStatDirections(key)])),
    detailed: Object.fromEntries(Object.keys(detailedStats).map(id => [id, detailedStatDirections(id)])),
    rule_matches: Object.fromEntries(mainStatKeys.map(stat => [stat, statRuleMatches(pack, mode, stat, curves.r)])),
  };
  const dataHash = modelHash(JSON.stringify(body));
  return {schema: RUST_MODEL_SCHEMA,
    stamp: {schema: RUST_MODEL_SCHEMA, runtime_hash: stamp.runtimeHash ?? null, data_version: stamp.dataVersion ?? null,
      data_hash: dataHash, exporter: 'tools/rust_model.mjs?v=76aede3cc1ba5ac6'},
    ...body};
}
