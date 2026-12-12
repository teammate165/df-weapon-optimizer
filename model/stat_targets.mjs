// Named stat-target sets and patterns used by the live solver.
//
// Step 1 of refactor #4 (docs/optimization/solver_modularity_review.md §4):
// each entry reproduces exactly what its call site defined before the move,
// in the same order. Where two call sites disagree they keep separate entries;
// reconciling them changes what is pruned, so it is a pruning change that needs
// docs/optimization/pruning_proofs.md, the oracle and native replay.
//
// Known disagreements (kept on purpose, see the review's §2):
// - nativeTimingTargets has no GMagCapacity; ordinaryFireTimingTargets adds it.
// - branchFireTargetPattern has no ChamberTime or GMagCapacity, but matches
//   GFiremode, DefaultFireMode, SuppportFireModes (triple "p", unverified
//   against the data) and bEnableVariableFireRate, case-insensitively and as
//   a substring.
// - ordinaryOtherTargets includes GGunKickV/GGunkickV; mountOtherTargets
//   does not (and lists the same remaining targets in another order).
//
// Browser-safe: no Node APIs. Shipped to the static site's model/ directory
// (tools/build_github_pages.py `modules`). Object.freeze on a Set does not
// stop add/delete; treat every Set here as read-only.

const frozenSet = values => Object.freeze(new Set(values));

// Chart (pattern) axes. exact_ordinary_bounds.mjs `axes`.
export const chartAxisTargets = Object.freeze(['GRecoil_H', 'GRecoil_V']);
// Same targets as a Set. exact_ordinary_mount_bounds.mjs `chartTargets`.
export const chartTargetSet = frozenSet(chartAxisTargets);

// Gun-kick scale targets (random, spring), in that order.
// exact_ordinary_bounds.mjs and exact_ordinary_mount_bounds.mjs `kickTargets`.
export const kickTargets = Object.freeze(['GGunkickRandom', 'GGunkickSpring']);
// Every input of the Lowest Recoil kick score (tools/kick_score.mjs), in its formula order.
export const kickScoreTargets = Object.freeze([...kickTargets, 'GGunKickH', 'GGunkickH', 'GGunKickV', 'GGunkickV']);
// Inputs of the gun-stability vertical RMS limit. Both spellings of the
// vertical kick target are listed. exact_ordinary_bounds.mjs.
export const stabilityScaleTargets = Object.freeze([...kickTargets, 'GGunKickV', 'GGunkickV']);
// Inputs of each Gun Stability RMS axis (detailed-stat registry `['gunStability', axis]`): the kick scales and
// that axis's gun-kick targets, both spellings.
export const gunStabilityInputTargets = Object.freeze({
  horizontal: Object.freeze([...kickTargets, 'GGunKickH', 'GGunkickH']), vertical: stabilityScaleTargets});

// Kernel facts about single targets that detailed-stat bounds need (kernel.mjs):
// - tuning functions on the velocity target fold into separate velocity buckets, applied after the numeric value
//   (`value(t) = A(velocity, t, A(numeric, t, fallback))`), with fround values;
// - tuning on GMovement_ADSSpeed adds (Addend); other tuned stat targets use Mult_A.
export const velocityTuneTarget = 'GBullet_Velocity';
export const tuneModifierByTarget = Object.freeze({GMovement_ADSSpeed: 'Addend'});
// Tuned detailed-stat inputs whose controls Exact ordinary may cut to the limit's best extreme position
// (`reduceOrdinaryStatControls`): the recoil loss never reads them; `handling` is the handling tie-break's
// preference for the target (lower ADS time is better), which the cut must agree with.
export const reducibleLimitTargets = Object.freeze({GAiming_ADSTime: Object.freeze({handling: 'min'}),
  GMovement_ADSSpeed: Object.freeze({})});

// Firing-schedule targets, native calculator view. timed_recoil.mjs (also
// re-exported there) and branch_score_bounds.mjs. No GMagCapacity.
export const nativeTimingTargets = frozenSet(['FireInterval', 'GRateOfFire', 'FireRateMode', 'FireCD',
  'FireDelayTime', 'ChamberTime']);
// Firing-schedule targets for the ordinary kick-tree bound.
// exact_ordinary_bounds.mjs `fireTimingTargets`. Adds GMagCapacity.
export const ordinaryFireTimingTargets = frozenSet(['FireInterval', 'GRateOfFire', 'FireCD', 'FireDelayTime',
  'ChamberTime', 'FireRateMode', 'GMagCapacity']);
// Firing-schedule pattern for branch score bounds. branch_score_bounds.mjs
// `fireTarget`. Keep the "SuppportFireModes" spelling until verified.
export const branchFireTargetPattern = /(?:FireCD|FireInterval|GRateOfFire|FireDelayTime|FireRateMode|GFiremode|DefaultFireMode|SuppportFireModes|bEnableVariableFireRate)/i;

// Optic tuning targets. exact_ordinary_bounds.mjs `opticTargets`.
export const opticTargets = frozenSet(['ScopeCameraTuneDistance', 'ScopeZoomTuneRate']);
// Targets that never move the recoil score. exact_ordinary_bounds.mjs `inertTargets`.
export const ordinaryInertTargets = frozenSet(['GBreathScale', 'AimMoveGunSway', 'GBullet_Velocity',
  'GMovement_ADSSpeed', ...opticTargets]);
// Non-chart targets an ordinary bound may ignore. exact_ordinary_bounds.mjs `otherTargets`.
export const ordinaryOtherTargets = frozenSet([...stabilityScaleTargets, ...ordinaryInertTargets, 'GAiming_ADSTime']);

// Recoil targets bounded by the mount bound. exact_ordinary_mount_bounds.mjs `recoilTargets`.
export const mountRecoilTargets = frozenSet([...chartTargetSet, 'GRecoil_HShake', 'GRecoil_VShake', ...kickTargets]);
// Targets the mount bound ignores. exact_ordinary_mount_bounds.mjs `otherTargets`.
// Unlike ordinaryOtherTargets: no GGunKickV/GGunkickV.
export const mountOtherTargets = frozenSet(['GGunkickRandom', 'GGunkickSpring', 'GBreathScale', 'GAiming_ADSTime',
  'AimMoveGunSway', 'GBullet_Velocity', 'GMovement_ADSSpeed', 'ScopeCameraTuneDistance', 'ScopeZoomTuneRate']);

// Score targets of branch score bounds, in positional order.
// branch_score_bounds.mjs `targets`; the named slices replace its
// targets.slice(...) calls.
export const branchScoreTargets = Object.freeze(['GRecoil_H', 'GRecoil_V', 'GRecoil_HShake', 'GRecoil_VShake',
  'GGunkickRandom', 'GGunkickSpring', 'GAiming_ADSTime', 'GSprintToFireTime', 'GSpread_Hip']);
export const branchChartTargets = Object.freeze(branchScoreTargets.slice(0, 2));
export const branchRecoilTargets = Object.freeze(branchScoreTargets.slice(0, 6));
export const branchShakeKickTargets = Object.freeze(branchScoreTargets.slice(2, 6));
export const branchKickTargets = Object.freeze(branchScoreTargets.slice(4, 6));

// Targets that make a mount "affected" for Exact ordinary slot priority.
// exact_ordinary.mjs (priority-path ordering).
export const ordinaryPriorityTargetPattern = /^(?:GRecoil_|GGunkick|AimingId\.RecoilId|FireInterval|GRateOfFire|WeaponMainAttribute\.MainAttrValues\.[36]$)/;
