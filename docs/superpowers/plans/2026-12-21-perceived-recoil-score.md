# Perceived Recoil Score Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lowest Recoil (and a Custom entry) minimizes one perceived recoil score: pattern, camera shake and kick,
each squared against a fixed reference scale, weighted 60/25/15; camera shake follows the build's recoil row; Highest
Agility is removed.

**Architecture:** One JS module holds the score's constants and formula; `presets.recoil` and the Custom engine call it.
The Rust Accelerated solver gets the constants through the model export (schema 9) and repeats the formula bit for bit
in `scorer.rs`, with box lower bounds in `boxeval.rs`. The registry's camera-shake stats read the build's recoil row,
which fixes the builder, limits and the score together.

**Tech Stack:** Node 24 ES modules (no package manager), Rust (`solver/`, Cargo), Python 3.11 test runner.

**Spec:** `docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md`

## Global Constraints

- Score: `S = w_p·(P/P_n)² + w_s·(Sh²/Sh_ref²) + w_k·(K²/K_ref²)`, `loss = 100·S(build)/S(stock)`; `K² = kickScore·0.04`.
- Reference scale (stock AKM `18010000006`, Operations), frozen literals, never recomputed:
  `P_ref = 28.30644688687803`, `Sh_ref² = 0.7274450000000001`, `K_ref² = 1.6769`.
- `P_n = P_ref` for the chart pattern model (`ads-chart-speed-tier-v2`); `P_n = P(stock)` for trigger-pattern and
  legacy models; a zero `P_n` makes the pattern term 0.
- Default weights `{pattern: 60, camera: 25, kick: 15}`; builder labels Recoil Pattern, Camera Shake, Kick.
- Ties unchanged: Handling loss, then cost, then canonical order.
- No Node Exact ordinary work: do not edit `tools/exact_ordinary*.mjs`; Node support is dropped next.
- No per-weapon special cases; no precomputed builds.
- Research phase: local solver, scorer and builder only; nothing deploys.
- The data export for tests is `.scratch/github-pages-site/data` (rebuild with `python tools/build_github_pages.py
  --output .scratch/github-pages-site` if a test needs fresh packs; never hand-copy export files).

## Review Focus

- Weapons with zero shake amplitude (3 packs): shake term is 0, no division error, loss finite.
- Semi-auto and burst weapons (SR-25 `18050000007`, trigger pattern): pattern scored against own stock; stock 100.
- A stock pattern of 0 (Desert Eagle `18070000004`, zero pattern): pattern term 0, not NaN or a refusal.
- A saved Highest Agility build or a request with `preset: 'agility'`: loads/refuses with a plain message, no crash.
- Custom `perceivedRecoil` combined with a stat limit and a second entry: certifies and replays bit for bit.

---

### Task 1: Camera shake follows the build's recoil row

**Files:**
- Modify: `builder/detailed-stats.mjs` (`cameraShake`, `detailedStatSources`)
- Test: `tests/detailed_stat_registry.mjs`, `tests/accelerated_scoring.mjs` (detailed-stat parity, if it covers them; else `tests/accelerated_core.mjs`)

**Interfaces:**
- Produces: `adsCameraShakeVertical/Horizontal` read `read('adsRecoil', 'cameraShake', axis, 'amplitude')` times the
  shake multiplier; `hipCameraShake*` read a new `hipRecoil` source (reference `waistRecoilProfileId`; its
  `referenceTargets` are the hip recoil-row replacement targets in `kernel.mjs` P, found the way `adsRecoil`'s
  `AimingId.RecoilId` was). `requires` stays `['cameraShakeProfile']`.

- [ ] **Step 1: Write the failing test** in `tests/detailed_stat_registry.mjs`: AKM (`18010000006`, `sol`) with
  `{slotPath: '2', itemId: '13020000355'}` (AKM Performance Barrel Combo) gives
  `adsCameraShakeVertical === 0.3965 * GRecoil_VShake` and `adsCameraShakeHorizontal === 0.157 * GRecoil_HShake`
  (read the multipliers from the same state); stock AKM still gives `0.793` and `0.31399999999999995`.
- [ ] **Step 2: Run** `node tests/detailed_stat_registry.mjs .scratch/github-pages-site/data`. Expected: FAIL (0.793 read).
- [ ] **Step 3: Implement** the source change in `builder/detailed-stats.mjs`. The Rust model exporter already
  compiles `read` with a reference (`tools/accelerated_model.mjs` `rowRead`/reference reads); confirm the shake stats
  still export and the Rust `StatExpr::Read` path evaluates them.
- [ ] **Step 4: Run** the registry test, then `node tests/accelerated_scoring.mjs --weapons 18010000006,18010000014,18070000006`
  and `cargo build --release --manifest-path solver/Cargo.toml`. Expected: PASS; JS and Rust shake values identical.
- [ ] **Step 5: Commit** `git commit -m "Camera shake follows the build's recoil row"`.

### Task 2: The perceived recoil score in JS

**Files:**
- Create: `tools/perceived_recoil.mjs`
- Modify: `tools/optimizer_presets.mjs` (`presets.recoil`: components, `score`, `solverPlan`), `builder/optimizer_weights.mjs`
- Test: create `tests/perceived_recoil.mjs`; replace `tests/kick_preset.mjs` assertions that pin kick-only weights

**Interfaces:**
- Produces (`tools/perceived_recoil.mjs`, browser-safe, no Node APIs):
  - `export const PERCEIVED_REFERENCE = Object.freeze({pattern: 28.30644688687803, shake2: 0.7274450000000001, kick2: 1.6769})`
  - `export const KICK_TO_UNITS2 = 0.04` (`kickScore` is in `(·/0.2)²` units)
  - `export function perceivedSum(c, weights, patternScale): number` where `c = {pattern, shake2, kick}` (kick =
    `kickScore`), `patternScale` = `P_n`; returns `S`. Operation order fixed (Rust repeats it):
    `wp*((P/Pn)*(P/Pn)) + ws*(shake2/ref.shake2) + wk*((kick*0.04)/ref.kick2)`, terms with weight 0 skipped, pattern
    term 0 when `Pn === 0`.
  - `defaultRecoilWeights` in `builder/optimizer_weights.mjs` becomes `{pattern: 60, camera: 25, kick: 15}`.
- `presets.recoil` components gain `shake2` (sum of squares of the two ADS shake registry stats via
  `detailedStatValues`) and keep `camera` only as a diagnostic; `score(c) = 100 * perceivedSum(c) / perceivedSum(baseline)`.
  `solverPlan` carries `{kind: 'recoil', perceived: {patternScale}, weights, ...}`.

- [ ] **Step 1: Write failing tests** in `tests/perceived_recoil.mjs` (`node tests/perceived_recoil.mjs <export>/data`):
  - constants equal the literals above;
  - stock AKM: `pattern === 28.30644688687803`, `shake2 === 0.7274450000000001`, `kick*0.04 === 1.6769` (within 1e-12),
    and with default weights its three terms are exactly 60, 25 and 15 (sum 100) and `score(stock) === 100`;
  - stock M4A1, SR-25, QJB201, M700 (`18060000009`) and Desert Eagle (`18070000004`) score 100 with a finite loss; SR-25 uses `patternScale === P(stock)`;
  - a zero-shake pack and a zero-pattern pack give a finite loss;
  - AKM with the AKM Performance Barrel Combo has a lower shake2 than stock.
- [ ] **Step 2: Run** it. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `tools/perceived_recoil.mjs` and wire `presets.recoil`; drop the absolute-kick normalizer
  branch; update `tests/kick_preset.mjs` (default-weight assertions move to the new test; keep its row/gun-kick checks).
- [ ] **Step 4: Run** `node tests/perceived_recoil.mjs .scratch/github-pages-site/data`, `node tests/kick_preset.mjs .scratch/github-pages-site/data`,
  `node tests/kick_score.mjs .scratch/github-pages-site/data`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Perceived recoil score in the JS scorer"`.

### Task 3: The perceived recoil score in the Rust solver

**Files:**
- Modify: `tools/accelerated_model.mjs` (schema 9; export `perceived: {pattern_ref, shake2_ref, kick2_ref, pattern_scale, shake_stats: [v_index, h_index]}`),
  `solver/accelerated/src/model.rs` (`SCHEMA = 9`, struct), `scorer.rs` (`Components.shake2`, `objectives`),
  `boxeval.rs` (lower bound of `shake2` and the squared pattern term)
- Test: `tests/accelerated_scoring.mjs`, `cargo test --manifest-path solver/Cargo.toml`, `--check-bound`

**Interfaces:**
- Consumes: Task 2's formula and constants (exported, never duplicated as Rust literals).
- Produces: `scorer::objectives(c, baseline, weights, perceived) -> Result<(f64, f64), String>` returning
  `(100*S(c)/S(baseline), handling)`; `Components { pattern, camera, shake2, kick, ads_seconds, sprint_to_fire_seconds, horizontal_speed }`
  where `shake2 = v*v + h*h` of the two shake detailed stats (`stats::value`).
- Bounds: each term is monotone non-decreasing in its non-negative base, so the box lower bound squares the base's
  lower bound: pattern from the existing chart/trigger lower, `shake2` from the two shake stats' enclosures
  (`limit` machinery's detailed-stat `JIv` eval, row-aware), kick from `kick_lower`. Zero-weight terms read nothing.

- [ ] **Step 1: Write the failing check**: bump `ACCELERATED_MODEL_SCHEMA` to 9 and run
  `node tests/accelerated_scoring.mjs --weapons 18010000006,18010000001,18050000007,18040000004,18060000009 --count 3000`.
  Expected: FAIL (schema / loss mismatch).
- [ ] **Step 2: Implement** the export, model struct, `components`, `objectives` (same operation order as
  `perceivedSum`), and the box bound.
- [ ] **Step 3: Run** `cargo test --manifest-path solver/Cargo.toml`, `cargo build --release --manifest-path solver/Cargo.toml`,
  the scoring command above (bit for bit), and for AKM and SR-25
  `solver/target/release/accelerated solve --model <exported json> --check-bound 3000`
  (`node tools/export_accelerated_model.mjs --weapon <id> --mode sol`). Expected: all PASS, no bound violation.
- [ ] **Step 4: Run** `node tests/exact_ordinary_native_oracle.mjs .scratch/github-pages-site/data --accelerated --accelerated-only`.
  Expected: Accelerated matches the brute-force fixtures (fixture losses change by design: regenerate them with the
  oracle's own fixture command if it pins old losses, and say so in the commit).
- [ ] **Step 5: Commit** `git commit -m "Perceived recoil score in the Accelerated solver (schema 9)"`.

### Task 4: Custom entry `perceivedRecoil`

**Files:**
- Modify: `tools/custom_objective.mjs` (validate and value), `solver/accelerated/src/objective.rs` (`Objective::custom`:
  `perceivedRecoil` maps to `Term::RecoilLoss` with the default weights), `boxeval.rs` `custom_bound` (RecoilLoss entry
  uses the recoil bound), `builder/custom-objective.js` (label "Perceived recoil", direction `lower` only)
- Test: `tests/accelerated_custom_objective.mjs`

**Interfaces:**
- Consumes: Task 2 `perceivedSum`, Task 3 `objectives`.
- Produces: objective entry `{stat: 'perceivedRecoil', direction: 'lower'}`; its raw value is the Lowest Recoil loss
  with default weights (stock 100). `higher` is refused: "perceivedRecoil can only be lowered".

- [ ] **Step 1: Write failing tests**: on AKM `sol`, `[{stat:'perceivedRecoil',direction:'lower'}]` certifies with the
  same loss as Lowest Recoil default weights (builds may differ on exact ties); `[perceivedRecoil lower, adsTime lower]`
  with `stat_limits: {adsTime: 300}` certifies and the JS replay of the returned row equals the solver's keys;
  `direction: 'higher'` is refused with the message above.
- [ ] **Step 2: Run** `node tests/accelerated_custom_objective.mjs .scratch/github-pages-site/data`. Expected: FAIL.
- [ ] **Step 3: Implement** the entry in JS and Rust and the builder label.
- [ ] **Step 4: Run** the custom test and `cargo test --manifest-path solver/Cargo.toml`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Custom objective entry: perceived recoil"`.

### Task 5: Builder weights, labels and the saved-scoring stamp

**Files:**
- Modify: `builder/app.js` (preset template labels `{pattern: 'Recoil Pattern', camera: 'Camera Shake', kick: 'Kick'}`;
  drop `recoilWeightNote` use), `builder/optimizer_weights.mjs` (remove `recoilWeightNote`), `builder/saved-builds.js`
  (`RECOIL_SCORING = 'perceived-v1'`; note text: "This build was saved under an earlier Lowest Recoil scoring; it now
  scores pattern, camera shake and kick."), `tools/optimizer_presets.mjs` description text
- Test: `tests/saved_builds.mjs`, `tests/preset_weights_browser.cjs`

- [ ] **Step 1: Update tests**: saved-builds test expects the new stamp and note for a `kick-felt-v1` save; the browser
  weights test expects 60/25/15 defaults and the Camera Shake label.
- [ ] **Step 2: Run** `node tests/saved_builds.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes.
- [ ] **Step 4: Run** `node tests/saved_builds.mjs` and `python tools/run_tests.py --browser`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Builder: perceived recoil weights and scoring stamp"`.

### Task 6: Remove Highest Agility

**Files:**
- Modify: `tools/optimizer_presets.mjs` (delete `agility` and `legacyRecoil`/`oldKick` paths), `builder/index.html`
  (drop the option), `builder/app.js` (`presetTemplates.agility`), `builder/optimizer_weights.mjs`
  (`defaultAgilityWeights`, `legacyRecoilWeights`), `builder/saved-builds.js`, `tools/pass_optimizer.mjs`,
  `tools/branch_score_bounds.mjs`, `tools/stat_directions.mjs`, `tools/run_tests.py` (test list)
- Delete: `tests/agility_optimizer.mjs`; agility cases in the other tests the grep lists
  (`grep -rln -i agility builder tools tests --include=*.mjs --include=*.js --include=*.py --include=*.html`, excluding `tools/archive`)
- Move: `docs/optimization/agility_optimizer.md` → `docs/archive/` with a dated note (2026-12-21, removed)

**Interfaces:**
- Produces: `presets` has `recoil` and `custom` only. A request with `preset: 'agility'` is refused with
  "Highest Agility was removed (2026-12-21); use Custom". A saved build with `preset: 'agility'` loads its parts and
  tunes, selects Lowest Recoil and shows "Saved with Highest Agility, which was removed; not rescored."

- [ ] **Step 1: Write failing tests**: `tests/saved_builds.mjs` loads an agility save with the note above;
  `tests/test_builder_server.py` gets the refusal for `preset: 'agility'`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the removal, leaving `tools/exact_ordinary*.mjs` untouched (if one imports a removed symbol,
  stub nothing: report it, Node support is dropped next).
- [ ] **Step 4: Run** `python tools/run_tests.py` and `python tools/run_tests.py --known`. Expected: no new failures
  beyond the known list (Exact ordinary failures caused only by the removal are listed in the commit body).
- [ ] **Step 5: Commit** `git commit -m "Remove Highest Agility"`.

### Task 7: Verify on target weapons, accept the baseline, document

**Files:**
- Modify: `docs/optimization/recoil_generator.md` (dated section "Perceived recoil score (2026-12-21)"; mark the
  2026-12-07 kick section superseded as to weights), `TODO.md` (Lowest Recoil item points at the new section),
  `docs/research/2026-12-20-recoil-isolation-builds.md` (re-score the AKM pattern H vs V down and M16A4 pattern H vs V
  up cards with the row-following shake: `node .scratch/recoil-isolation/v2/cards.mjs` after the fix, or recompute the
  leakage row by hand from `objectiveValues`)

- [ ] **Step 1: Run** for AKM, M4A1, QJB201, SR-25, M700 (Operations, default weights)
  `node tools/accelerated_solve.mjs --weapon <id> --mode sol --seconds 60 --out .scratch/perceived/<id>.json`.
  Expected: each certified within 60 s, native replay equal, stock 100.
- [ ] **Step 2: Run** `node tools/verify_accelerated.mjs --data .scratch/github-pages-site/data`; certificates differ by
  design; when every other check passes, re-run with `--accept` and record the per-weapon timings.
- [ ] **Step 3: Write** the docs above.
- [ ] **Step 4: Commit** `git commit -m "Perceived recoil score: verification, baseline and docs"`.
