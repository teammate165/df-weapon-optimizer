# Operations Max and Alternates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Operations, return Max plus up to two certified alternates that differ in at least 3 counted parts, under one total budget that includes the weapon.

**Architecture:** One JavaScript module decides what each part counts as. The model exporter passes that to Rust, where a single search phase proves all three results together. The page turns the total budget into an attachment budget before the request, so solvers and command-line tools keep their budget meaning.

**Tech Stack:** Plain Node 24 ES modules, Python 3.11, Rust (`solver/` only), no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-operations-max-alternates-design.md`

## Global Constraints

- Operations (`sol`) only. Detonation keeps Max, Balanced, Min; Warfare stays Max only; `max_only: true` still returns Max alone.
- Result labels, exactly: `Max`, `Alternate 1`, `Alternate 2`. `proven` and phase keys: `maximum`, `alternate1`, `alternate2`.
- Difference threshold: 3 counted families, for every weapon, against every earlier result.
- Field label "Budget", default `500000`, weapon price included.
- No per-weapon special cases; no name matching.
- Every result is labelled *certified* or *Best found*.
- New `tools/*.mjs` solver modules go in the `modules` list of `tools/build_github_pages.py`.
- Changes stay uncommitted until the user asks for a commit.

## Counted families

A build's value in a family is the sorted set of its counted labels. Two builds differ in a family when those sets differ. Slot paths are ignored, so moving a part inside its family is no difference.

| Family | Socket ids | Label |
|---|---|---|
| grip | 1, 43, 53, 56, 68 | item id |
| stock | 3, 28, 29, 38, 67, 75 | item id |
| barrel | 2, 39, 72 | item id |
| handguard | 4, 27, 37, 46, 65 | item id |
| muzzle | 6, 77 | item id |
| foregrip | 8 | item id |
| bipod | 10, 36 | item id |
| magazine | 5, 12, 66 | resulting capacity; no label when it equals the weapon's default |
| rail | 14-20, 70, 71 | item id |
| not counted | 7, 9, 11, 13, 21, 24-26, 31, 40, 41, 45, 50, 58, 63, 64, 69 (sights); 30, 32-35 (patches); 44 (mag assists); 150 (charm) | none |
| any other socket | itself | item id |

Whatever its socket, a laser or light, patch, mag assist or sight is not counted, using the existing tests in `tools/choice_groups.mjs` (`kernel.l`, `patchIds`, `magwellIds`, `isOptic`).

## Why one search proves all three

- A node is alive if it could beat Max; or beat Alternate 1 and still reach 3 differences from Max; or beat Alternate 2 and still reach 3 from both. A missing alternate counts as beatable by anything.
- "Still reach" is an upper bound: a family counts as different if any of its slots is undecided, otherwise by its real value.
- A dead node is parked. When the frontier is empty and Max or Alternate 1 changed since the last full pass, parked nodes are tested again (or the search restarts from the root if parking overflowed). When neither changed, every node has failed all three final tests, so all three are proven.
- Improving Alternate 2 alone only tightens its test, so it needs no new pass.
- Max or Alternate 1 can be replaced only by a better build, so passes end.
- The archive keeps the best row per counted signature. Builds with one signature have the same differences from everything, so the picks can always be recomputed from it.
- Patch symmetry and patch packages exchange uncounted parts only, so they stay valid. Parts dropped as equal twins are treated as the same part, as the spec says.

## Review Focus

- A budget below or equal to the weapon price: refused with the weapon's price named, no solve started (Task 4).
- Locked slots that leave fewer than 3 free families: Max plus a reason, not an error or an endless search (Task 2).
- Switching mode after an Operations run: Detonation must not inherit the 500k budget or the alternate labels (Task 4).
- Stopping early: any alternate shown must still obey the 3-part rule and say *Best found* (Task 2).
- Saved or older results labelled Balanced or Min in Operations: they still open under their old names (Task 4).

---

### Task 1: The difference rule

**Files:**
- Create: `tools/build_difference.mjs`, `tests/build_difference.mjs`
- Modify: `tools/choice_groups.mjs` (export its part-kind test for reuse), `tools/rust_model.mjs` (players, schema 11), `tools/build_github_pages.py` (`modules`)

**Interfaces:**
- Produces: `createDifference({pack, mode, kernel, shop, prices}) -> {part(slotPath, itemId) -> {family: string, label: string} | null, signature(config) -> string, count(configA, configB) -> number}`
- Produces: `MIN_DIFFERENCE = 3`
- Produces: every `mounts.players[]` entry gains `family: string|null` and `label: string|null`

- [ ] **Step 1: Write `tests/build_difference.mjs`** on the M4A1, K416 and SR9 packs. Assert `count` for each pair:
  - 0: Badger assist Sand to Black; 0: optic to riser; 0: handguard panel swap on `4/19`; 0: PEQ-2 moved from `4/19` to `4/17`; 0: AR 30-Round Polymer to 5.56x45 30-Round; 0: AR 30-Round Polymer removed.
  - 1: 30-round to the 45-round magazine; 1: stock changed and cheek pad dropped; 1: cheek pad alone dropped; 1: pistol grip changed and grip piece dropped; 1: Resonant MKII to Daybreak foregrip.
  - 2: M4A1 stock, cheek pad, pistol grip and grip piece replaced by the Restricted Zone Integral Stock (slot 38).
  - 2: barrel and its muzzle both changed.
- [ ] **Step 2: Run** `node tests/build_difference.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the module.** Capacity: apply the item's own `GMagCapacity` operations for the mode to `pack.weapon.ammunition.clipCapacity`, through the calculator's fold.
- [ ] **Step 4: List every socket and item kind** that lands in "any other socket" or `rail` across all 69 packs, and check that none is a patch, sight, laser or mag assist. Record the list in the test as the expected set.
- [ ] **Step 5: Export `family` and `label` per player**, bump `RUST_MODEL_SCHEMA` from 10 to 11 here and in `model.rs`, add the module to `modules`.
- [ ] **Step 6: Run** `node tests/build_difference.mjs` and `node tests/rust_scoring.mjs`. Expected: PASS.

### Task 2: One Rust search for three results

**Files:**
- Create: `solver/rust/src/differ.rs`
- Modify: `solver/rust/src/{lib,model,search,main}.rs`, `tools/rust_core.mjs`, `tests/native_oracle.mjs`, `tests/rust_session.mjs`, `docs/optimization/pruning_proofs.md`

**Interfaces:**
- Consumes: `family`, `label` from Task 1.
- Produces: `Differ::new(&Model, &Legality) -> Differ`; `Differ::signature(&self, assign: &[u16]) -> Vec<u32>`; `Differ::most(&self, assign: &[u16], depth: usize, other: &[u32]) -> usize` (upper bound on differing families)
- Produces: request-line key `alternates: true`, set by `prepareSolve` when the mode is `sol` and `max_only` is not true
- Produces: result rows labelled per Global Constraints; each alternate has `differences: [number, ...]`, one per earlier result; `alternates_note: string` when fewer than 2 exist and the search is complete

- [ ] **Step 1: Oracle fixtures.** For `sol` cases, compute the expected three picks by brute force: sort all rows by the certificate order, take the first, then the first with `count >= 3` against every earlier pick. Add one fixture whose locks leave under 3 free families (expected: Max only, with the note) and one where the final Max conflicts with an earlier good build, so parked nodes must reopen.
- [ ] **Step 2: Run** `node tests/native_oracle.mjs .scratch/local-site/data --rust --rust-only`. Expected: the `sol` fixtures FAIL on labels.
- [ ] **Step 3: Implement `differ.rs`** with unit tests: `most` never falls below the true count over every completion of a small legality tree, and equals it at a leaf.
- [ ] **Step 4: Add `Stage::Top`** to `search.rs`: the three-way alive test, the signature archive, picks recomputed on each offer, the reopen loop above, and keys as for Max. `loss_cutoff` returns the largest loss any of the three tests accepts, `None` while an alternate is missing. A fully decided signature whose archived row is strictly better drops the node for good.
- [ ] **Step 5: Early stop.** Per result, `proven` is true only if no open or parked node passes that result's test and every earlier result is proven; parked overflow leaves the alternates unproven. Hook lines mark Max certified once every open bound is worse than Max.
- [ ] **Step 6: Output.** Labels, `proven`, phases, gaps in loss, `differences`, the note, and `ph: "top"` in progress lines. Checkpoints save and restore the new state.
- [ ] **Step 7: Replay.** `checkResult` recounts differences with `createDifference`; a mismatch is a replay failure.
- [ ] **Step 8: Session test.** Stop an M4A1 Operations solve early: every alternate present still has 3 differences and is `best_found`.
- [ ] **Step 9: Write the proof** in `pruning_proofs.md`.
- [ ] **Step 10: Run** `cargo test --release --manifest-path solver/Cargo.toml`, the oracle and `node tests/rust_session.mjs`. Expected: PASS, with 1 and 24 threads giving the same three certificates.

### Task 3: Coordinate passes

**Files:**
- Modify: `tools/pass_optimizer.mjs`, `tools/coordinate_cross_check.mjs`
- Test: `tests/optimizer_selection.mjs`

**Interfaces:**
- Consumes: `createDifference`, `MIN_DIFFERENCE`.
- Produces: the same labels, `differences` and note as Task 2, always `best_found`.

- [ ] **Step 1: Test** that an M4A1 Operations run returns only the three labels, each alternate at least 3 parts from every earlier row, none scoring better than Max, and that the Detonation labels are unchanged. Run; expected: FAIL.
- [ ] **Step 2: Implement:** after Max, run `search` once per alternate, accepting only builds with 3 differences from every earlier result; start from Max and from stock, as today's target searches do.
- [ ] **Step 3: Run** `node tests/optimizer_selection.mjs` and `node tests/coordinate_cross_check.mjs`. Expected: PASS.

### Task 4: Budget and results on the page

**Files:**
- Modify: `builder/index.html:16`, `builder/app.js` (99, 501, 524, 538-557, 574, 628-650), `builder/generate-run.mjs`, `builder/wasm-solver.mjs:192`, `builder/static-worker.js`, `tools/rust_core.mjs` (`PHASE_LABELS`, `PHASES`, `PHASE_OF_LABEL`, row order)
- Test: `tests/generate_run.mjs`, `tests/builder_ui_browser.cjs`, `tests/rust_workshop_browser.cjs`, `tests/wasm_solver_browser.cjs`

**Interfaces:**
- Produces: `attachmentBudget(total: number, weapon: {name, price}) -> number` in `builder/generate-run.mjs`. Throws `The weapon alone costs 838,419, which is over your budget of 500,000.` or `<name> has no Operations price, so a total budget can't be checked.`

- [ ] **Step 1: Unit tests** for `attachmentBudget`: 500000 with 129953 gives 370047; a budget equal to the price gives 0; the AWM and an unpriced weapon throw the exact messages. Run; expected: FAIL.
- [ ] **Step 2: Implement it** and call it where `input.budget` is set, using the catalog price already refreshed from live prices.
- [ ] **Step 3: Update the page:** label "Budget", helper text "Includes the weapon", value 500000. Results show total cost with "weapon X + attachments Y", and each alternate shows "N parts differ from Max" and its score difference. Show `alternates_note` when present. Progress reads "Proving Max and alternates". Keep the old label names in `solutionName` for saved results.
- [ ] **Step 4: Browser tests:** the default and label; AWM refusal with no request sent; three Operations results; Detonation still showing Max, Balanced, Min after switching mode; a WASM Operations run whose rows equal the native ones.
- [ ] **Step 5: Run** the four test files. Expected: PASS.

### Task 5: Tools, docs, verification and measurement

**Files:**
- Modify: `tools/{proof_digest,proof_progress_line,compare_proofs,custom_objective_sweep,prove_weapon,solver_monitor}.mjs`, `tools/solver_monitor/monitor.mjs`, `tools/run_sweep.py`, and their tests; `TODO.md`, `docs/optimization/category_rules.md`, `docs/optimization/solver_performance.md`, `docs/builder/{ui_standards,solution_preview}.md`, `.claude/reference/architecture.md`, `builder/README.md`

- [ ] **Step 1: Teach the tools the new labels** and the `top` phase; extend `tests/proof_digest.mjs` with one Operations report. Old reports must still read.
- [ ] **Step 2: Run** `node tools/verify_rust.mjs --data .scratch/local-site/data` on a freshly built export. Expected: Detonation and Warfare certificates and every Operations Max identical; the only differences are Operations Balanced and Min replaced by alternates. Then rerun with `--accept`.
- [ ] **Step 3: Run the full suite** with `python tools/run_tests.py --all`. Expected: PASS.
- [ ] **Step 4: Measure** M4A1, CAR-15, Vector, SR9 and K416 at a 500k total: old three phases, Max only, and the new search, native and WASM. Record the times, peak parked nodes and number of passes in `solver_performance.md`. If parking overflows on any of them, report it before trying the spec's fallback.
- [ ] **Step 5: Update the docs** and add the finished item to `TODO.md`.
