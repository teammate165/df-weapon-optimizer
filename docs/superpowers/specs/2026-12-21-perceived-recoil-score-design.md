# Perceived recoil score: pattern, camera shake and kick, squared against a reference scale

Status: design, awaiting approval (2026-12-21). Replaces the default weights of the
[2026-12-07 kick score](2026-12-07-lowest-recoil-kick-design.md); keeps its kick inputs.

## Why

The user fired the [recoil isolation builds](../../research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21)
(AKM, Operations, one element moved at a time, holding still, no mouse compensation) and ranked how hard each element
makes it to hold the sight picture: **pattern ≫ camera shake > kick**. Shake and kick are close, but shake is clearly the
more annoying. Improvements have **diminishing returns**, so the score must trade between elements, not rank them
strictly.

Lowest Recoil today scores kick only (`builder/optimizer_weights.mjs`: pattern 0, camera 0, kick 1). That came from a
2026-12-07 test of kick builds alone. Its kick term already has diminishing returns (squared); the pattern and camera
terms are linear and stock-relative, and the camera term reads only the shake multipliers (`GRecoil_HShake`/`VShake`),
not the amplitude, so it misses parts that swap a weapon's recoil row.

## Goals

1. Lowest Recoil minimizes one perceived recoil score with pattern, camera shake and kick, weighted 60 / 25 / 15 by
   default (user, 2026-12-21). Weights stay editable in the builder.
2. Each element's contribution is squared, so cutting a large element earns more than cutting a small one.
3. One scale for every weapon: a weapon whose shake is already small gets little credit for cutting it further.
4. Custom priority lists can use the same score as an entry (e.g. "perceived recoil lower, then ADS time lower").
5. Highest Agility is removed.
6. Exactness as today: results labelled *certified* or *Best found*; the Accelerated solver and the JS scorer agree
   bit for bit.

## Non-goals

- The live site. Research phase (2026-12-20): this lands on the local Accelerated solver, JS scorer and local builder;
  the live site gets it in the one port at the end.
- Node Exact ordinary. Node support is dropped entirely (user, 2026-12-21): this change does not touch it, and its
  removal is the next project (see Follow-on work), so nothing here needs a Node path or a Node refusal.
- Hip-fire recoil, recoil recovery, fire rate. Not in the test, not in the score.
- New measures: pattern, kick and shake are computed exactly as today (pattern from the 20-point ADS chart, kick from
  the firing-kick row, shake as the registry's amplitude stats).
- Per-entry weights inside Custom lists.

## Anti-goals

- No per-weapon special cases and no per-weapon tuning of the weights or scale.
- No precomputed answers: the reference scale is three constants, not looked-up builds.
- Do not silently rescore saved builds: saves made under an earlier scoring keep their stamp and are flagged stale, as
  the 2026-12-07 change did.

## The score

```
S   = w_p · (P / P_ref)² + w_s · (Sh² / Sh_ref²) + w_k · (K² / K_ref²)
loss = 100 · S(build) / S(stock of this weapon)        (stock scores 100; `100 − loss` is the reduction from stock)
```

- **P, pattern:** the current Lowest Recoil pattern measure, unchanged: `V·m_V + tier(speed)·H·m_H` from the 20-point
  ADS chart (vertical excursion, horizontal distance from the origin, horizontal speed tier, random-recoil multipliers;
  `tools/optimizer_presets.mjs` `raw`, `horizontalPatternLoss`).
- **Sh², camera shake:** `adsCameraShakeVertical² + adsCameraShakeHorizontal²`, the registry's ADS amplitudes
  (`builder/detailed-stats.mjs` `cameraShake`). Replaces the camera term `hypot(GRecoil_HShake, GRecoil_VShake)`.
  **The amplitude follows the build's ADS recoil row** (user, 2026-12-21): today the registry reads the weapon's own
  `cameraShakeProfile` only, but parts that swap in a recoil row carry their own shake (`data/client_rows.json`, 27 part
  ADS rows; 5 change shake in Operations: AKM Performance Barrel Combo 0.793/0.314 → 0.397/0.157, AR SpecOps
  Integrally Suppressed Combo on M16A4 and CAR-15, HVK Whirlwind Enhanced Gas Block on M700, HVK Weasel SMG Kit on
  93R). Change the registry stat to read the build's `adsRecoil` row (the reference is already in
  `detailedStatSources`), as kick follows firing-animation rows; this also fixes the builder's shake rows, shake limits
  and Custom shake entries. The Rust shake bound takes the least value over the rows a box can select, as the kick
  bound does for firing-animation rows. Hip-fire shake follows the hip row the same way.
- **K², kick:** `H² + V²` with H, V = random + spring kick per axis in units, the inputs of today's kick score
  (`tools/kick_score.mjs`). Today's `(H/0.2)² + (V/0.2)²` is the same quantity times a constant; the 0.2 level is
  absorbed into the reference scale.
- **Reference scale:** the stock AKM (`18010000006`, Operations) values, frozen as constants in code and model, never
  recomputed from data: `P_ref = 28.30644688687803`, `Sh_ref² = 0.793² + 0.314² = 0.727445`,
  `K_ref² = 0.88² + 0.95² = 1.6769` (re-derive to full precision from the stock AKM once, at build time of this change,
  and pin them). The AKM is the reference because the 60/25/15 judgement was made on it: the weights read as "shares of
  the score on a stock AKM". Name it a reference scale in code, not AKM units.
- **Weights:** default `pattern 60, camera 25, kick 15` (builder labels: Recoil Pattern, Camera Shake, Kick). Any
  non-negative weights with a positive sum; the normalizer is `S(stock)`, so the total does not matter.
- **Ties:** unchanged: Handling loss (ADS and sprint-to-fire), then cost, then canonical order.

### Special cases (the builder's calls, marked as such)

- **Semi-auto and burst weapons** (trigger-pattern protocols, e.g. SR-25): P is a one-trigger measure on another scale.
  *Call:* their pattern term is `w_p · (P / P_stock)²`, against their own stock, so it carries the reference share at
  stock. Shake and kick use the reference scale as for automatics.
- **Legacy pattern fallback** (unsupported protocols, `legacy-multiplier-v1`): same as semi-auto, against own stock.
- **Weapons without firing-kick data** (9: SV-98, R93, M700, AWM, M870, QSZ-92G, .357, Desert Eagle, Compound Bow):
  today's gun-kick form scores stock as 2 in `(·/0.2)²` units. *Call:* convert that value to the reference scale the
  same way (`kick_felt · 0.04 / K_ref²`), so a firing-animation swap that adds felt kick still adds on the same scale.
- **No shake amplitude** (weapons without a camera-shake profile, if any remain): *Call:* shake against own stock,
  using the multiplier form, as the builder's stat rows already fall back.
- **Research builds made before the row fix** have wrong shake leakage where they use those parts: the AKM pattern
  H vs V down build (shake about −50%, not +2%) and the M16A4 pattern H vs V up build (about +14%, not +4%). Re-score
  them in the isolation doc once the stat is fixed.

## Custom objectives

Add one Custom entry stat, `perceivedRecoil` (direction `lower`; label "Perceived recoil"), whose value is `loss`
above with the default weights. It can sit anywhere in a priority list and takes the usual exact-tie semantics (ties go to later entries, then cost,
not to Handling as in Lowest Recoil; a user who wants the same tiebreak adds ADS time as the next entry).
It is not a detailed-stat limit (no `stat_limits.perceivedRecoil`) unless the builder finds it free to add.
The Accelerated Custom engine (`solver/accelerated/src/objective.rs`) needs it as an entry with bounds; the JS
`tools/custom_objective.mjs` must compute it identically for replay.

## Highest Agility removal

Remove the preset everywhere it is offered or scored: `tools/optimizer_presets.mjs` (`agility`), the builder preset
list and weight controls (`builder/app.js`, `builder/index.html`, `builder/optimizer_weights.mjs` `defaultAgilityWeights`,
`legacyRecoilWeights`), the Coordinate passes path (`tools/pass_optimizer.mjs`), bounds (`tools/branch_score_bounds.mjs`),
stat directions, and its tests (`tests/agility_optimizer.mjs` and agility cases in the shared tests). Saved builds made
with Highest Agility still load and show their build; their score is shown as from a removed preset (no rescoring).
Docs: `docs/optimization/agility_optimizer.md` moves to the archive with a dated note.

## Where it lands

1. JS scorer (`tools/optimizer_presets.mjs`, `tools/kick_score.mjs`): the new score and constants; the model export
   (`tools/accelerated_model.mjs`) carries the reference scale and the shake amplitude inputs.
2. Accelerated solver (`solver/accelerated/src/scorer.rs`, `bound.rs`, `objective.rs`): Lowest Recoil scores S; bounds
   for the squared pattern and shake terms (each is monotone in its non-negative base, so an interval on the base
   squares to an interval on the term). Custom gets the `perceivedRecoil` entry.
3. Builder (local): weights 60/25/15, labels, Custom entry, Highest Agility gone, scoring stamp bumped.
4. Docs: `docs/optimization/recoil_generator.md` gets a dated "Perceived recoil score (2026-12-21)" section;
   the 2026-12-07 section is marked superseded as to weights.

## Follow-on work (in order, each its own plan)

1. **Drop Node Exact ordinary entirely** (user, 2026-12-21; done 2026-12-21): remove the `tools/exact_ordinary*.mjs` solver, its
   builder and server paths and its tests; the Rust solver (native) and its WebAssembly build (browser,
   `builder/accelerated-wasm*.mjs`) become the only exact solvers. Supersedes the TODO item "Retire Node Exact
   ordinary (phase 2)" and phase 2 of the [live WASM solver design](2026-12-07-live-wasm-solver-design.md). About 54
   source files reference it. Coordinate passes (JS heuristic) stays.
2. **Rename the solvers when this work completes** (user's note, 2026-12-21): "Accelerated" becomes **Rust** (the
   native solver) and the browser build becomes **WASM**, in code, UI, docs and skills (about 110 files mention
   Accelerated). Do it last, so the rename does not collide with the two changes above.

## Verification

- Oracle and fixtures: `node tools/verify_accelerated.mjs --data <export>/data` passes with the new objective;
  certificates change by design, so accept a new baseline only after the targeted checks below.
- Targeted weapons ([targeted cases](../../../.claude/reference/working-agreements.md)), Operations, default weights:
  AKM, M4A1, QJB201 (speed tier 6), SR-25 (single-trigger pattern), M700 (no firing-kick data). Each certifies within
  60 s, the JS re-score of the certified build equals the solver's loss bit for bit, and stock scores 100.
- A test pins the reference constants and the AKM stock component shares (60/25/15 at stock with default weights).
- Custom: "perceivedRecoil lower" alone reaches the same loss as Lowest Recoil with default weights (the build may
  differ on exact ties, which break differently).
- Shake row: the AKM with the Performance Barrel Combo reads shake 0.397 / 0.157 times its multipliers, in the builder
  stat, the JS scorer and the Rust solver.

## Approaches considered

- **A. Every element squared against one fixed reference scale (chosen).** Diminishing returns, same meaning on every
  weapon, builds on the kick design already in place. The scale is a choice; anchoring it on the tested weapon makes
  the weights read as shares at its stock.
- **B. Every element squared relative to its own stock, fixed weights.** Simpler, no scale to pick, but a weapon with
  tiny stock shake would weigh shake as much as one with large shake, and kick loses its absolute meaning.
- **C. Reweight the current terms (pattern and camera linear).** Rejected: no diminishing returns.

## Left to the builder

Bound derivations and code layout; how the row-following shake amplitude enters the Rust model; exact UI wording; how the removed-preset saves are labelled.
