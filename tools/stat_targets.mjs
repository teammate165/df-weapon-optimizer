// Named stat-target sets shared by the scorers.
//
// Step 1 of refactor #4 (docs/optimization/solver_modularity_review.md §4). The Node Exact ordinary and branch-bound
// sets were removed with those solvers (2026-12-21).
//
// Browser-safe: no Node APIs. Shipped to the static site's model/ directory
// (tools/build_github_pages.py `modules`). Object.freeze on a Set does not
// stop add/delete; treat every Set here as read-only.

const frozenSet = values => Object.freeze(new Set(values));

// Every input of the Lowest Recoil kick score (tools/kick_score.mjs), in its formula order, then the firing-animation
// row that picks its coefficients (`FIRING_ANIM_TARGET`; parts write it, tunings never do).
export const kickScoreTargets = Object.freeze(['GGunkickRandom', 'GGunkickSpring', 'GGunKickH', 'GGunkickH',
  'GGunKickV', 'GGunkickV', 'WeaponAppearanceTable.FiringAnimId']);

// Firing-schedule targets, native calculator view. timed_recoil.mjs (also
// re-exported there). No GMagCapacity.
export const nativeTimingTargets = frozenSet(['FireInterval', 'GRateOfFire', 'FireRateMode', 'FireCD',
  'FireDelayTime', 'ChamberTime']);
