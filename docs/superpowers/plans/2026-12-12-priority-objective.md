# Priority-list objectives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Accelerated solver's objective an ordered priority list of stats (Lowest Recoil = one instance, bit-identical), add a Custom preset over any main or detailed stat, and answer "lowest max hip spread for every weapon" with one certified solve per case.

**Architecture:** The Rust engine keeps its two-slot shape: `loss` becomes priority 1's minimized key, and `handling: f64` becomes `tail: Tail`, a small `Copy` lexicographic key for priorities 2..N (Lowest Recoil: `[handling]`). Every `100.0 - loss` goes through `Objective::score(loss)`. A new `objective.rs` owns terms, exact values, box enclosures, target sets and reader directions; the rest of the engine only sees `(f64, Tail)`. The JS front door validates and replays every term bit for bit.

**Tech Stack:** Rust (crate `accelerated`, `solver/`), Node 24 ES modules (`tools/`), plain browser JS (`builder/`), Python 3.11 for the server.

**Spec:** `docs/superpowers/specs/2026-12-12-priority-objective-design.md`

## Global Constraints

- Cargo and crates.io only in `solver/`; no new crates. No package manager or bundler elsewhere.
- Lowest Recoil certificates bit-identical to the current binary; no benchmark slowdown beyond run-to-run spread.
- Strict ties on exact (unrounded) values; after the list: price, then canonical keys.
- Custom entries: main stats `control`, `handling`, `stability`, `accuracy` and registry detailed stats; 1 to 8 entries, no duplicates, directions `lower` / `higher`. No recoil entry, no automatic tie-break.
- Score = priority 1's percent improvement over the stock build (`lower`: `100·(stock − v)/stock`; `higher`: `100·(v − stock)/stock`); Min = cheapest with score ≥ 0.6 × Max's score; Balanced as today. Stock 0 or Max score ≤ 0: Min and Balanced empty with a reason. Warfare: Max only.
- Every result labelled *certified* or *Best found*; *certified* only when the search finished and every term replays identically.
- No per-weapon special cases; no precomputed answers.
- Local only: the Pages client must not offer Custom; Node Exact ordinary refuses `preset: 'custom'`.
- Enable hooks once: `git config core.hooksPath .githooks`.

## Review Focus

- A term the pack cannot measure (e.g. a Gun Stability stat on a weapon without firing-kick data): refuse with a message naming the stat, never return a build scored on `undefined`. Test in Task 4.
- Priority 1 whose stock value is 0: Max still certified; Min/Balanced empty with reason `stock value is 0`. Test in Task 4.
- The same stat as objective and as a stat limit (minimize `hipMaxSpread` with `hipMaxSpread ≤ 2`): result meets the limit and is the limited optimum. Test in Task 3.
- A `higher` detailed stat (`velocity`) and a `lower` main stat: reader directions flipped correctly, so patch packages and symmetry never drop the optimum. Brute-force test in Task 3.
- Warfare (`mp`) and an Operations budget with Custom: Max only in `mp`; the budget caps price in `sol`. Test in Task 4.

---

### Task 1: Objective terms in Rust (`objective.rs`)

**Files:**
- Create: `solver/accelerated/src/objective.rs`
- Modify: `solver/accelerated/src/lib.rs` (add `pub mod objective;`), `solver/accelerated/src/main.rs` (`SolveRequest` gains `#[serde(default)] objective: Option<Vec<TermSpec>>`)
- Test: unit tests in `objective.rs`

**Interfaces:**
- Produces:
  - `pub struct Tail { v: [f64; 7], n: u8 }` (`Copy`), `Tail::one(x: f64) -> Tail`, `Tail::from_slice(&[f64]) -> Tail`, `Tail::infinite(n: u8) -> Tail`, `fn cmp_lex(&self, o: &Tail) -> Ordering` (first differing entry by `<`; equal lengths assumed), `fn le_lex(&self, o: &Tail) -> bool`, `fn values(&self) -> &[f64]`, serde as a JSON array.
  - `#[derive(Deserialize)] pub struct TermSpec { pub stat: String, pub direction: String }`.
  - `pub enum Term { RecoilLoss, Handling, Main { key: String, target: u32, base: f64, higher: bool }, Detailed { stat: usize, higher: bool, gun_stability: bool } }`.
  - `pub struct Objective { pub primary: Term, pub tail: Vec<Term>, pub stock_primary: f64, pub custom: bool }`.
  - `pub fn Objective::recoil() -> Objective` (`[RecoilLoss, Handling]`, `custom: false`).
  - `pub fn Objective::parse(p: &Prepared, specs: &[TermSpec]) -> Result<Objective, String>`: validates ids (main keys via `stats::FLOOR_STATS`, detailed via `model.detailed_stats`), directions, duplicates, 1..=8 entries, `available`; computes `stock_primary` on the stock build (`p.baseline` state).
  - `pub fn Objective::key(&self, v: f64, higher: bool) -> f64` = `if higher { -v } else { v }` (the minimized key).
  - `pub fn Objective::score(&self, loss: f64) -> Option<f64>`: recoil `Some(100.0 - loss)` (exactly today's expression); custom `None` when `stock_primary == 0`, else `lower`: `100.0 * (stock - loss) / stock`, `higher`: `100.0 * (-loss - stock) / stock`.
  - `pub fn Objective::exact(&self, p: &Prepared, state: &State, c: &Components, recoil: (f64, f64), gun: &Gun) -> Result<Option<(f64, Tail)>, String>`: `None` when any custom term value is not finite.

- [ ] **Step 1: Write failing unit tests** in `objective.rs`:
  - `tail_lex_order`: `Tail::from_slice(&[1.0, 5.0]).cmp_lex(&Tail::from_slice(&[1.0, 6.0])) == Less`; `[2.0, 0.0]` vs `[1.0, 9.0]` is `Greater`; `Tail::one(x).cmp_lex(&Tail::one(y)) == x.partial_cmp(&y)` for x, y in `[-1.0, 0.0, 3.5]`.
  - `recoil_score_is_today`: `Objective::recoil().score(37.25) == Some(100.0 - 37.25)` bit for bit.
  - `custom_score`: stock 5.6, lower, loss 1.881 → `Some(100.0 * (5.6 - 1.881) / 5.6)`; higher stock 50, v 60 (loss −60) → `Some(20.0)`; stock 0 → `None`.
- [ ] **Step 2: Run** `cargo test --release --manifest-path solver/Cargo.toml objective` — expected FAIL (module missing).
- [ ] **Step 3: Implement** the types and functions above. Main term value: `stats::Limits::floor_value(state, &Floor{..})` semantics (main attribute of the folded state); detailed: `stats::value(p, state, &model.detailed_stats[stat].value, gun)` then `.num()`.
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `git add solver/accelerated/src/objective.rs solver/accelerated/src/lib.rs solver/accelerated/src/main.rs && git commit -m "Accelerated: objective terms and lexicographic tail"`

### Task 2: Engine on `(loss, Tail)`; Lowest Recoil bit-identical

**Files:**
- Modify: `solver/accelerated/src/tune.rs` (`Row.handling` → `Row.tail: Tail`; `compare_scores` compares `tail.cmp_lex`; `Row::score` removed in favour of `Objective::score`), `solver/accelerated/src/bound.rs` (`NodeBound.handling` → `tail`; `Bounder::exact*` return `Option<(f64, Tail)>`; `TuneControl.handling` → `tail`), `solver/accelerated/src/boxeval.rs` (`Bound.handling` → `tail`), `solver/accelerated/src/search.rs` (incumbents `(loss, Tail, ..)`; every `100.0 - loss` / `score()` / `score_ub()` through `Objective::score`, with `None` disabling Min and Balanced), `solver/accelerated/src/main.rs` (build `Objective::recoil()` when `objective` is absent; pass it into the Bounder/search; result JSON keeps `handling` for recoil rows = `tail[0]`)
- Test: existing `cargo test`, `tools/diff_accelerated.mjs`, `tools/verify_accelerated.mjs`, `tools/bench_accelerated.mjs`

**Interfaces:**
- Consumes: Task 1 `Tail`, `Objective`.
- Produces: `Row { loss: f64, tail: Tail, cost, config, tunes, config_key, tunes_key }`; `NodeBound { loss, tail, .. }`; `Bounder::exact(&self, p, mounted, tunes) -> Result<Option<(f64, Tail)>, String>`; the `Objective` reachable as `bounder.objective`.

- [ ] **Step 1: Keep a control binary:** `Copy-Item solver/target/release/accelerated.exe .scratch/accelerated-control.exe`.
- [ ] **Step 2: Refactor** the fields and comparisons above. Tie-safe pruning keeps today's rule with `n.handling <= m.1` replaced by `n.tail.le_lex(&m.tail)`. Elementwise lower bounds per tail entry are a lexicographic lower bound, so no other rule changes.
- [ ] **Step 3: Run** `cargo build --release --manifest-path solver/Cargo.toml; cargo test --release --manifest-path solver/Cargo.toml` — expected PASS.
- [ ] **Step 4: Run** `node tools/diff_accelerated.mjs --control .scratch/accelerated-control.exe --weapons bench --modes bd,sol,mp --weights default,pattern,camera,kick` — expected every case `identical`.
- [ ] **Step 5: Run** `node tools/verify_accelerated.mjs --data .scratch/hip-export/data` — expected all checks pass against the standing baseline.
- [ ] **Step 6: Run** `node tools/bench_accelerated.mjs --runs 3 --baseline .scratch/accelerated/bench-baseline.json` — expected no case slower beyond its min/max spread. If slower, specialize the recoil instance (fixed one-entry tail) per the spec's allowed call, then rerun Steps 4–6.
- [ ] **Step 7: Commit** `git commit -am "Accelerated: engine compares (loss, Tail); Lowest Recoil unchanged"`

### Task 3: Custom terms in bounds, pinning, tuning and reductions

**Files:**
- Modify: `solver/accelerated/src/objective.rs` (box enclosure, targets, readers), `solver/accelerated/src/boxeval.rs` (`bound_with` uses the objective: recoil path unchanged; custom: primary key lower bound and tail lower bounds from term enclosures), `solver/accelerated/src/bound.rs` (loss-free / main-only / `TuneControl` flags from the objective's target sets), `solver/accelerated/src/packages.rs` and `symmetry.rs` (`request_directions` reads the objective's readers), `solver/accelerated/src/main.rs` (`--check-bound` accepts a request with `objective`)
- Test: `objective.rs` unit tests; `tests/accelerated_custom_objective.mjs` (new, brute force)

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `pub fn Objective::enclose(&self, tb: &[TargetBox; SCORED], mains: &[(i64, i64)], main_bases: &[f64]) -> (f64, Tail)`: lower bounds of each term's minimized key; detailed terms via the compiled `BExpr` (as `limits_possible` uses), `higher` terms as `-hi`; main terms from `base + range`.
  - `pub fn Objective::targets(&self, p: &Prepared) -> (Vec<u32>, Vec<u32>)`: targets feeding primary and tail (`stats::value_targets`; main terms their main target).
  - `pub fn Objective::readers(&self, m: &Model) -> Vec<Reader>`: recoil → `m.stat_directions.objectives`; main term → `floors[key]`; detailed → `detailed[id]`; each flipped (`higher`↔`lower`) when the term's direction differs from the reader's natural direction.
- `tests/accelerated_custom_objective.mjs [--weapons a,b] [--modes bd,sol]`: for 3 small weapons (fewest legal layouts in `.scratch/hip-export/data`), enumerate every legal layout with JS (`curves.o`, `detailedStatValues`, kernel main stats, default tunes plus each tune grid when the layout has ≤ 64 tune combinations), find the lexicographic best for each request below, and assert the Accelerated Max row's terms equal it exactly and its label is `certified`:
  - `[{hipMaxSpread, lower}]`
  - `[{accuracy, higher}, {adsTime, lower}]`
  - `[{velocity, higher}]`
  - `[{control, lower}]`
  - `[{hipMaxSpread, lower}]` with `stat_limits: {hipMaxSpread: 2}` (row meets the limit).

- [ ] **Step 1: Write `tests/accelerated_custom_objective.mjs`** with the cases above; it uses `tools/accelerated_solve.mjs`'s exported `solve` path (or spawns it with `--out`).
- [ ] **Step 2: Run** `node tests/accelerated_custom_objective.mjs` — expected FAIL (custom objective not bounded).
- [ ] **Step 3: Implement** `enclose`, `targets`, `readers` and wire them into `bound_with`, the loss-free/main-only/`TuneControl` computations and `request_directions`.
- [ ] **Step 4: Run** `node tests/accelerated_custom_objective.mjs` — expected PASS; and `solver/target/release/accelerated solve --model <M4A1 bd model> --request '{"weights":{"pattern":0.5,"camera":0,"kick":0.5},"objective":[{"stat":"hipMaxSpread","direction":"lower"}]}' --check-bound 3000` — expected no soundness failure.
- [ ] **Step 5: Rerun** Task 2 Step 4 (`diff_accelerated`, identical) to confirm recoil is untouched.
- [ ] **Step 6: Commit** `git add -A solver tests/accelerated_custom_objective.mjs && git commit -m "Accelerated: custom objective terms in bounds, pinning, tuning and reductions"`

### Task 4: JS front door, replay, registry stat

**Files:**
- Modify: `builder/detailed-stats.mjs` (commit the `hipMaxSpread` entry and `waistSpread` source already in the working tree), `tools/optimizer_policy.mjs` (`policy` accepts `preset: 'custom'` with `objective`, validating per Global Constraints), `tools/accelerated_core.mjs` (`SUPPORTED_REQUEST_KEYS` + `objective`; `prepareSolve` allows `custom`, refuses unmeasurable stats, puts `objective` on the solver request line; `replayRow` computes each term natively and compares bit for bit; result rows carry `objective_values: [..]` and `score`), `tools/accelerated_solve.mjs` (prints term values), `tools/optimizer_engine.mjs` and the Exact ordinary entry (`tools/builder_bridge.mjs` dispatch) refuse `custom` with `Custom objectives need the Accelerated (local) solver`
- Test: `tests/detailed_stat_registry.mjs` (existing), `tests/accelerated_interface.mjs` (extend), `tests/accelerated_custom_objective.mjs` (extend)

**Interfaces:**
- Consumes: Task 3 solver behaviour; request line `{"objective":[{"stat","direction"}], ...}`.
- Produces: `prepareSolve({pack, mode, request, modules})` accepting `request.preset === 'custom'`; result row fields `objective_values: number[]`, `score: number | null`, `label`.

- [ ] **Step 1: Extend tests:**
  - `tests/accelerated_interface.mjs`: refusals — empty list, 9 entries, duplicate stat, unknown stat, bad direction, a Gun Stability stat on a weapon without firing-kick data (message names the stat); `mp` custom returns only Max; `sol` custom with `budget: 1000` returns rows with `cost ≤ 1000`.
  - `tests/accelerated_custom_objective.mjs`: a primary whose stock value is 0 (find one by scanning the registry on the test weapons; skip with a printed note if none exists) returns certified Max and empty Min/Balanced with reason `stock value is 0`.
  - Node refusal: `node tools/prove_weapon.mjs --weapon 18010000001 --request '{"preset":"custom","objective":[{"stat":"accuracy","direction":"higher"}]}'` exits non-zero with the refusal text.
- [ ] **Step 2: Run** `node tests/detailed_stat_registry.mjs; node tests/accelerated_interface.mjs; node tests/accelerated_custom_objective.mjs` — expected the new cases FAIL, the registry test PASS.
- [ ] **Step 3: Implement** the changes listed under Files.
- [ ] **Step 4: Run** the Step 2 commands plus `python tools/run_tests.py` — expected PASS (or only the known failures from `--known`).
- [ ] **Step 5: Commit** `git add -A builder/detailed-stats.mjs tools tests && git commit -m "Custom preset: front door, replay and Maximum hip spread stat"`

### Task 5: Local Workshop Custom preset

**Files:**
- Modify: `builder/app.js` (preset option `custom` shown only when `capabilities.acceleratedSolver`; priority list editor; request carries `preset: 'custom'`, `objective`; selecting Custom selects the Accelerated (local) method), `builder/index.html`, `builder/style.css`, `tools/accelerated_workshop.mjs` (pass `objective` through; result rows show `objective_values`), `builder/saved-builds.js` (persist `objective`)
- Create: `tests/accelerated_custom_workshop_browser.cjs`
- Test: the new browser test (starts its own server like `tests/accelerated_workshop_browser.cjs`)

**Interfaces:**
- Consumes: Task 4 request and result shapes.
- Produces: DOM ids `custom-objective-list` (an `ol`), items `li[data-stat][data-direction]` with a drag handle, a direction toggle and a remove button; `custom-objective-add` (a select of main + non-hidden detailed stats not yet listed); keyboard: `Alt+ArrowUp` / `Alt+ArrowDown` on a focused item moves it. Native HTML5 drag and drop; shared `builder/ui/` modules and `stat-definitions.js` labels per `docs/builder/ui_standards.md`.

- [ ] **Step 1: Write `tests/accelerated_custom_workshop_browser.cjs`:** choose M4A1, Custom; add Maximum hip spread, ADS time, Control; drag Control to the top and assert order `control, hipMaxSpread, adsTime`; move it back down with `Alt+ArrowDown` twice and assert `hipMaxSpread, adsTime, control`; run; assert a result row labelled `certified` whose hip spread text equals `1.88` (Detonation); assert the Pages export (`STATIC_SITE_URL`) has no Custom option.
- [ ] **Step 2: Run** `node tests/accelerated_custom_workshop_browser.cjs` — expected FAIL.
- [ ] **Step 3: Implement** the UI and pass-through.
- [ ] **Step 4: Run** the browser test and `node tests/accelerated_workshop_browser.cjs` — expected PASS.
- [ ] **Step 5: Commit** `git add -A builder tools/accelerated_workshop.mjs tests/accelerated_custom_workshop_browser.cjs && git commit -m "Workshop: Custom preset with a drag-and-drop priority list (local)"`

### Task 6: Acceptance run and the hip spread note

**Files:**
- Create: `tools/custom_objective_sweep.mjs` (one solve per weapon and mode, `--seconds 600`, writes JSONL to `.scratch/<dir>/results.jsonl`, resumable by skipping finished ids)
- Create: `docs/research/2026-12-12-lowest-max-hip-spread.md` (the human-readable note)
- Modify: `TODO.md` (record the feature and the live-port follow-up), `.claude/reference/architecture.md` (Accelerated section: objective list, `objective.rs`)

**Interfaces:**
- Consumes: Task 4 CLI request shape.

- [ ] **Step 1: Run** `node tools/custom_objective_sweep.mjs --objective '[{"stat":"hipMaxSpread","direction":"lower"}]' --modes bd,sol --out .scratch/hip-min-custom` — expected 69 weapons × 2 modes, each `certified` or `Best found`; M4A1 bd 1.881°, sol 1.866° (match the bisection results).
- [ ] **Step 2: Investigate** any *Best found* case with the `diagnose-accelerated-stall` skill; record the outcome, do not block.
- [ ] **Step 3: Write the note:** per mode, a table sorted by lowest max hip spread: weapon, category, stock, lowest, improvement %, label, and the build (attachment names from the catalog, tunes); a short "how this was computed" paragraph; Best found cases listed with their gap.
- [ ] **Step 4: Commit** `git add tools/custom_objective_sweep.mjs docs/research/2026-12-12-lowest-max-hip-spread.md TODO.md .claude/reference/architecture.md && git commit -m "Lowest max hip spread for every weapon (Custom objective)"`
