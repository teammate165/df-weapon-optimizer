# Lowest Recoil rework: score kick in units, squared against a felt level

Status: design, awaiting approval (2026-12-07).

## Why

The user's in-game testing (AKM with the APX Hybrid Sight, lowest-kick and highest-kick builds, 2026-12-07) found:

- Kick is what players feel as recoil. The 20-shot ADS pattern stops mattering once it is small enough.
- Fire rate does not change how kick feels: two builds with the same kick at different fire rates feel the same. Gun Stability RMS gives slower fire credit for kick settling between shots, so it does not measure what players feel.
- Per axis (random + spring kick, in model units), about 0.4 is far too noticeable, mid-0.2 to low-0.3 is tolerable, and about **0.2 is the desirable level**.

Today the Lowest Recoil preset scores `pattern 0.4 / camera 0.2 / kick 0.4`, where kick is `hypot(GGunkickRandom, GGunkickSpring)`: two intensity multipliers, divided by the stock build's value. That misses the 11 parts that change only horizontal or only vertical kick (`GGunkickH`/`GGunkickV`), and it treats kick the same however close it already is to imperceptible.

## Goals

1. The Lowest Recoil preset minimizes perceived kick by default.
2. Kick is one combined term that is easy to use: one weight, not separate horizontal and vertical weights.
3. The axis that stands out above the felt level dominates the score.
4. Gun Stability RMS is no longer shown anywhere a user picks or reads stats.
5. Exactness is kept: results are labelled *certified* or *Best found* as today, and all three solvers (Accelerated, Node Exact ordinary, browser) score the same objective.

## Non-goals

- No built-in pattern cap. The 20-shot horizontal and vertical limits (`stat_limits.horizontal` / `.vertical`) already exist and stay opt-in per weapon. The user's ~8 vertical / ~1.2 horizontal numbers are ballparks; a built-in cap would make some weapons infeasible (the AKM's horizontal span cannot go below about 2.5).
- No change to how kick, the pattern or Gun Stability are *computed*. `tools/gun_stability.mjs` and the RMS bounds stay; they are only hidden.
- No new UI control for the felt level.

## Anti-goals

- Per-weapon special cases (AGENTS.md: fixes are global).
- An objective that reaches back to fire rate or Gun Stability, for example through a time-based kick.
- Seeding or looking up known builds (each run solves from scratch).

## Decisions (made by the user)

- **Approach A:** rework Lowest Recoil in place. No second preset, no limits-only workaround.
- **One combined kick term**, not separate horizontal and vertical weights.
- **Nonlinear: squared per axis, measured against a level the user can feel in game.**
- **Felt level L = 0.2 units**, from in-game testing.
- **Hide Gun Stability** from the builder page and from the optimizer's detailed stats.

## The objective

Per axis, in the firing-kick model's units (`builder/detailed-stats.mjs`, `randomKick…` and `springKick…`):

```
H = randomKickHorizontal + springKickHorizontal
V = randomKickVertical   + springKickVertical
kick = (H / L)² + (V / L)²        L = 0.2
```

- Below L an axis contributes less than 1 and shrinks quickly when squared, so imperceptible kick barely counts. Above L it grows fast, and a lopsided build loses to an even one with the same total.
- **Kick is absolute, not divided by the stock build.** Dividing by stock would cancel L, so the kick term is used as is. Pattern and camera keep their stock-relative normalization. The preset's score becomes `100 × S(build) / S(stock)`, with `S = w_kick·kick + w_pattern·pattern/pattern₀ + w_camera·camera/camera₀`. *Ruling during implementation:* dividing by `S(stock)` instead of `Σw` keeps the stock build at 100, so the 60% cheapest gate and the displayed reduction keep their meaning. With kick only, the loss is `100 × kick / kick₀`; L still sets kick against camera and pattern inside `S`. (Consequence: at stock the AKM's kick term is about 42, against 1 for camera, so turning camera or pattern up only matters once kick is near L. That is intended.)
- Each unit kick is a product of non-negative multipliers (intensity × `GGunKick`/`GGunkick` axis scale × profile constants). The sum per axis and its square are monotone increasing in every multiplier, so interval bounds come from evaluating at the multiplier box's endpoints. This replaces today's two-factor hypot bound.

**Default weights:** kick 100, camera 0, pattern 0. Camera and pattern stay settable weights. This supersedes the open TODO item "Lowest Recoil default weights: pattern / kick 50/50, camera 0".

**Weight key:** the request's `weights` keeps its three keys (`pattern`, `camera`, `kick`). The UI label for `kick` changes from "Gun Stability" to "Kick" (`builder/app.js:363`).

**Weapons without a firing-kick profile** (9 of 69: M870, SV-98, R93, M700, AWM, QSZ-92G, .357 Revolver, Desert Eagle, Compound Bow) have no kick in units: the upstream release has no firing-kick profile for them. All 9 fire Single only. *User decision (2026-12-07):* they use the same squared shape, relative to their own stock kick:

```
h = (GGunkickRandom + GGunkickSpring) × horizontal axis scale   ÷   the same at stock
v = (GGunkickRandom + GGunkickSpring) × vertical axis scale     ÷   the same at stock
kick = h² + v²
```

The axis scale is `GGunKickH × GGunkickH / reference` (and V), as in `gunKickScale` in `builder/detailed-stats.mjs`, so the per-axis kick parts count here too. There is no felt level on these weapons, so every reduction counts the same. Defaults are the same as everywhere else (kick 100, camera 0, pattern 0), and the pattern weight stays settable. The result names the relative form. Units can replace it later if in-game testing calibrates these weapons.

**Highest Agility is unchanged.** *Call made in the design:* Highest Agility builds the recoil preset internally (`legacyRecoil: true`, `tools/optimizer_presets.mjs:18`) and uses its score as the 20% recoil part. It keeps exactly today's recoil component: the old weights pinned inside the agility preset, the old hypot kick and stock normalization. The new absolute kick term (about 42 at AKM stock, against about 1 for the other terms) would swamp handling and accuracy. Bringing agility onto the new kick term is a separate TODO item.

## Hiding Gun Stability

- **Builder page:** remove the Horizontal/Vertical Gun Stability rows from the stat panels and part comparisons (`builder/stat-definitions.js`, `builder/part-comparisons.js`, `builder/app.js`).
- **Optimizer detailed stats:** remove `gunStabilityHorizontalRms` and `gunStabilityVerticalRms` from the stat-limit choices the builder offers (`builder/detailed-stats.mjs` registry; mark them hidden instead of deleting, so the server API and scripts keep working).
- **Saved state:** a saved build or URL that carries a Gun Stability limit drops it on load and says so once, so no hidden limit stays in force.

## Exactness and invalidation

- The Accelerated (Rust) solver is the certificate truth. Its scorer (`solver/accelerated/src/scorer.rs`) and bounds (`bound.rs`) change first. Node Exact ordinary (`tools/optimizer_presets.mjs`, `tools/exact_ordinary_bounds.mjs`, `tools/exact_ordinary_mount_bounds.mjs`, `tools/scoring_bounds.mjs`) and the browser follow with the same objective.
- Certificates, stored solver starts and benchmarks computed under the old objective are stale. *Call made in the design:* label them stale; do not mix them with new results, and do not recompute them as part of this work. A recertification sweep runs only when the user asks (working agreements: targeted cases, not full sweeps).
- **Saved builds and URLs** keep their stored weights and replay under the new objective, with a one-time note that they were saved under the old Lowest Recoil scoring. *Call made in the design:* weights are not migrated automatically.
- **Release:** the work ends with code, tests and docs on `source`. It goes to the live site only when the user says "push to live" (the user's 2026-12-05 decision in TODO.md).
- Docs to update: `docs/optimization/recoil_generator.md`, `docs/recoil/perceived_recoil_score.md`, TODO.md.

## Approaches considered

- **A. Rework Lowest Recoil in place (chosen).** Fixes the default that testing showed is wrong; one preset to maintain. Costs new bounds in three solvers and stale certificates.
- **B. A separate "Lowest Kick" preset.** Nothing existing breaks, but the objective testing showed is wrong stays the visible default, and there are two presets to maintain.
- **C. Stat limits only.** Almost no code, but a limit can only cap kick, never minimize it.

Within A, the nonlinearity options were: squared per axis (chosen), a threshold that is linear below a comfort level and steep above it, or both. The squared form anchored to L gives both effects with one number.

## Left to the builder

- Exact bound structure for the squared kick term in each solver, provided it is sound and proven in `docs/optimization/pruning_proofs.md`.
- Where L lives in code (one constant shared by all solvers).
- How the fallback is labelled in results for weapons without a firing-kick profile.
- Verification: per the working agreements, targeted weapons (AKM, M4A1, AN-94, a weapon with an axis-only kick part, one fallback weapon), not a full sweep.
