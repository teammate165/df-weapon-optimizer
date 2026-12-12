# Priority-list objectives for the Accelerated solver

Date: 2026-12-12. Status: approved 2026-12-12.

## Intent

Today the Accelerated (Rust) solver answers one question, Lowest Recoil. Questions like "lowest possible max hip
spread on every weapon" had to be answered by bisecting stat limits from outside: 13 to 26 full solves per weapon
and mode, each certifying recoil results nobody wanted. The engine does exhaustive search, so it should optimize
what the user asks directly, with a certificate, in one solve.

The engine's objective becomes an **ordered priority list of stats**, compared strictly in order (the first entry
decides; each later entry only breaks exact ties). Lowest Recoil is one instance of that list. A new **Custom**
preset lets the user build the list by drag and drop from any major or detailed stat.

## Goals

- One objective model in the Rust solver: a priority list of terms. Every preset is a list.
- Lowest Recoil = `[recoil loss (its weights), Handling objective]`, bit-identical certificates to today.
- Custom preset: any main stat (Control, Handling, Stability, Accuracy) or any registered detailed stat
  (`builder/detailed-stats.mjs`), each with a direction (lower / higher), in a user-chosen order.
- Stat limits (`stat_limits`) and main-stat floors (`minimum_stats`) keep working with every objective, as do
  locks, forbidden parts, budgets and the pattern cap (Lowest Recoil only).
- Max / Min / Balanced keep today's category rules, driven by a score taken from priority 1 (below).
- Local Workshop: Custom preset with a drag-and-drop priority list, on the "Accelerated (local)" method.
- Acceptance run: lowest max hip spread for every weapon, Detonation and Operations, one solve each, certified.

## Non-goals

- Live site (WebAssembly / Pages) support: a later port. The Pages client does not offer Custom.
- Node Exact ordinary support for Custom: it refuses the preset, as it does today for unknown presets.
- Weighted blends of stats and per-entry tie tolerances (user ruled strict ties, priority order only).
- Changing Lowest Recoil's results, weights or category rules.

## Anti-goals

- A slower or differently certified Lowest Recoil. Any change in its certificates or a benchmark slowdown blocks
  the work.
- Per-weapon or per-stat special cases in the search (fixes are global).
- Precomputed or seeded answers.

## Decisions (user)

- Combination = priority order, strict ties on exact (unrounded) values, drag-and-drop ordering in the UI.
- Custom entries are main and detailed stats only: no recoil-score entry, and no automatic tie-break after the
  user's list (ties go straight to price, then canonical keys).
- Lowest Recoil stays its own preset; Custom is a new preset.
- The priority list is the engine core for all presets (approach 1 below).
- Min / Balanced use rule A: the score is priority 1's improvement over the stock build.
- Local solver first; live port later.

## Approaches considered

1. **One general priority objective, recoil included (chosen).** The solver's (loss, handling) pair becomes a list
   of terms; search, tuning, pinning and reductions work off the list. One code path; recoil must stay
   bit-identical, checked by `tools/diff_accelerated.mjs` and `tools/verify_accelerated.mjs`.
2. A separate Custom path beside the recoil code. No risk to recoil, but duplicated search, tuning and pruning;
   every speed-up lands twice. Rejected.
3. Bisection with stat limits from outside (what was tried first). Minutes per weapon. Rejected.

## Design

### Request

`preset: 'custom'` with `objective: [{stat, direction}, ...]` (1 to 8 entries, no duplicates).
- `stat`: a main stat key (`control`, `handling`, `stability`, `accuracy`; `optimizer_policy.mjs` `statIds`) or a
  detailed stat id from the registry.
- `direction`: `lower` or `higher`. The UI defaults to the stat's natural direction (detailed: registry
  `direction` max → lower, min → higher; main stats → higher).
- Validation at the front door (`tools/accelerated_core.mjs` `prepareSolve`, `optimizer_policy.mjs`): unknown
  stats, bad directions, duplicates, empty lists, and stats the pack cannot measure
  (`unavailableDetailedStats`) are refused with a message.
- Lowest Recoil requests are unchanged on the wire; the front door maps them to the recoil list.

### Terms (Rust)

A term has an exact value on a build and an interval enclosure over a search box:
- **Recoil loss**: today's `objectives()` loss and its box bound (`boxeval.rs` `bound_with`).
- **Handling objective**: today's handling and its bound.
- **Main stat**: the build's main attribute value; over a box, the main's range (`b.mains`), as floors use today.
- **Detailed stat**: `stats::value` exactly, `BExpr` enclosure over the box (already used by stat limits).

Each term is minimized internally (a `higher` term is negated). Comparison is lexicographic over the terms,
then price, then canonical keys (today's tie order after handling).

### Score for Min and Balanced (rule A)

Score = priority 1's percent improvement over the stock build: `lower`: `100·(stock − v)/stock`; `higher`:
`100·(v − stock)/stock`. For Lowest Recoil this is today's `100 − loss` (stock loss is 100), so its categories do
not change. Min = cheapest build with score ≥ 0.6 × Max's score; Balanced as today on that score. When the stock
value is 0 or Max's score is not positive, Min and Balanced are reported empty with a reason, and Max stands.
Warfare stays Max only. An entry with no value on the stock build (not finite: the weapon cannot measure it) is
refused with a message naming it (ruling 2026-12-12, implementation).

### Search

- Node bounds become a vector of term lower bounds; pruning stays tie-safe (drop only when strictly worse on the
  first differing term, with later terms used only when earlier ones are exact and equal).
- Pinning: a node is pinned when its open slots cannot change any term (union of the terms' targets, generalizing
  `loss_targets`).
- Tuning (`tune.rs`): best tuning is lexicographic over the terms; tie lists keep their caps.
- Reductions (`symmetry.rs`, `packages.rs`): directions come from the terms' readers plus the limits' readers, as
  the exporter already writes per-reader tables (`tools/stat_directions.mjs`).
- Checkpoints: the request (objective included) is part of the stamp, so a checkpoint refuses another objective.

### Exporter and replay (JS)

- `tools/accelerated_model.mjs`: no new stat data (detailed expressions and main readers are already in the
  model); the request line carries the term list.
- `tools/accelerated_core.mjs` `replayRow`: computes every term natively (registry values via
  `detailed_stat_values.mjs`, main stats from `kernel` state) and compares bit for bit; *certified* only when the
  search finished and every term replays identically.
- Results report each row's term values and the score, labelled *certified* or *Best found*.

### Registry

Keep the `hipMaxSpread` entry ("Maximum hip spread", `waist.maxSpreadDeg`, from `GSpread_Hip_Continuous` over the
waist spread profile, with the `waistSpread` source keyed on `WaistShootSpreadId`). It must pass
`tests/detailed_stat_registry.mjs`; it also becomes a stat limit in the builder.

### Local Workshop UI

- Preset menu gains **Custom** only when the client declares `capabilities.acceleratedSolver` (local).
- Custom shows a priority list: drag handle, stat name, direction toggle, remove; "Add stat" picks from main and
  detailed stats not yet listed. Keyboard reordering (move up / down) for accessibility.
- Uses the shared `builder/ui/` modules and `stat-definitions.js`, per `docs/builder/ui_standards.md`.
- Results show each priority's value and the label; saved builds keep the objective.

### Command line

`tools/accelerated_solve.mjs --request '{"preset":"custom","objective":[{"stat":"hipMaxSpread","direction":"lower"}]}'`
and `prove_weapon --solver accelerated` accept the same request.

## Verification

- Lowest Recoil unchanged: `tools/diff_accelerated.mjs` vs the current binary over the default grid (identical),
  `tools/verify_accelerated.mjs` against the standing baseline, `tools/bench_accelerated.mjs --runs 3` with no
  slowdown beyond run-to-run spread.
- Soundness: `accelerated solve --check-bound N` extended to sample custom term bounds; brute-force oracle fixtures
  (`tests/exact_ordinary_native_oracle.mjs --accelerated`) gain custom-objective cases on small weapons.
- Replay: `tests/accelerated_scoring.mjs`-style random builds check each term bit for bit.
- Acceptance: lowest max hip spread, all weapons, `bd` and `sol`, one solve per case; spot-check against the
  bisection results already measured (M4A1 bd 1.881°, sol 1.866°, certified).
- UI: a browser test for the Custom list (add, reorder by drag and by keyboard, run, result shows priorities).

## Calls made in writing (correct if wrong)

- Lowest Recoil may run a specialized instance of the generic code (for example a fixed two-term list chosen at
  compile time), as long as it is the same logic and certificates stay identical; this keeps the hot loops fast.
- Acceptance run: 600 s per case. A case that ends *Best found* is recorded as such and investigated with the
  `diagnose-accelerated-stall` skill; it does not block shipping the feature. Solver changes are otherwise checked
  on 3 to 5 problem weapons, not full sweeps.
- The stock build for the score is the one recoil loss is measured against today.

## Left to the builder

- Internal representation of terms and how bounds are vectorized, as long as Lowest Recoil stays bit-identical.
- Exact refusal messages and the result JSON field names for term values.
- Whether `higher` terms are negated or compared with flipped order.
