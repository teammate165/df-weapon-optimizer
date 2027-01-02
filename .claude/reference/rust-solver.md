# Rust solver (`solver/`)

The only exact solver: native beside the local server, WebAssembly on the site. Its code is `solver/lean`, built as `solver`. `solver/rust`, built as `solver-old`, is the solver before it (until 2026-12-29), kept as the control: do not change it. Commands are in [commands.md](commands.md); how a request reaches it is in [architecture.md](architecture.md).

Read these when the task needs them:
- [Pruning proofs](../../docs/optimization/pruning_proofs.md): before adding or changing a bound, pin or pruning rule. It opens with a checklist.
- [CPU speed](../../docs/optimization/rust_cpu_speed.md): measured on `solver/rust`; before changing threads or tuning.
- [Rewrite](../../docs/research/2026-12-29-lean-solver-rewrite.md): design, and ideas tried without gain.
- [Stall log](../../docs/sweeps/rust_profile_stalls.md): when a case stalls or slows down.

## Rules

- **Every bound is sound.** After changing one, run `tests/rust_bounds.mjs` (`--weapon all` under a limit) and the oracle's fixtures.
- **One rule, one module.** Each file opens with what it does; keep the map below true.
- **A row is certified** only if the search finished and its JS replay is identical.
- **JS is the source of truth for data.** Rust ports only the arithmetic, bit-exact with V8: JS `Math.round`, `Math.hypot` as `sqrt(1 + r*r) * max`, no FMA. Run `tests/rust_scoring.mjs` after changing the runtime, the exporter or Rust scoring.
- **Certificates are the same for any thread count;** node counts are not.
- `solver/` is the only place Cargo is allowed, with `Cargo.lock` committed. The `gpu` feature builds only the `gpu_latency` measurement binary; the solver has no GPU path ([verdict](../../docs/optimization/rust_gpu_stages.md)).

## Module map

| Concern | File (`solver/lean/src/`) |
| --- | --- |
| Command line, scoring service | `main.rs` |
| Preparing a question, running its goals, result | `solve.rs`, `request.rs` |
| Search tree, threads, incumbents, stopping | `search.rs` |
| All-Round; Low Recoil's quick build | `trade.rs`; `quick.rs` |
| Decision order | `order.rs` |
| Bound of a node; tables that bound open slots | `nodes.rs`, `tables.rs` |
| Bounds of loss, goal and stats over ranges, rounded outward | `bounds.rs`, `expr.rs`, `chart_bound.rs` |
| Joint kick bound: one number per part for all six kick inputs | `kick.rs` |
| One bound on recoil cap, stat limits and price together; choices it rules out | `priced.rs` |
| Best tuning of a layout; looking for real builds | `tune.rs`; `find.rs` |
| Felt-recoil formula, written once; scoring of a build | `formula.rs`; `scorer.rs` |
| Exact stats of one build: write order, strongest laser, main-attribute curves | `fold.rs` |
| Which choices are still possible, locked slots | `legal.rs`, `mounts.rs` |
| Stat limits, floors, pattern cap | `stats.rs` |
| Ranking of rows, Custom objectives | `objective.rs` |
| Interchangeable slots, dominated choices, patch packages | `symmetry.rs`, `reduce.rs`, `packages.rs` |
| How far two Operations builds differ | `differ.rs` |
| Bounds tested on random builds (`--check-bound`) | `check.rs` |
| Model format | `model.rs` |

## Model export

`tools/rust_model.mjs` exports one model per weapon and mode, stamped with schema, runtime hash, data version and data hash. `tools/export_rust_model.mjs` writes it to `.scratch/rust/models/`.

- **Schema:** `RUST_MODEL_SCHEMA` (exporter) and `SCHEMA` (`model.rs`) change together.
- **Names:** fields the game client supplies keep the client's names (`ContinueShootRecoil`, `FireInterval`…), mapped from the pack once in the exporter.
- **Detailed stats:** the exporter compiles each registry entry's `value` into the model, and Rust has no stat list of its own. A stat built from existing operations needs nothing. A new operation needs a case in `compileStat` (exporter), `stats::value` and `expr.rs`.
- **Random recoil:** packs fold its mean drift into the pattern values; each ADS profile's `random` [m_h, m_v] multiplies the pattern terms.

## Changing a score term

Low Recoil's score lives in several places; a change is done when each has been updated or ruled out:

- **Score:** `perceivedSum` (`tools/perceived_recoil.mjs`), its scale in `tools/optimizer_presets.mjs`, and `formula.rs` in the same operation order.
- **Model:** the `perceived` fields in `tools/rust_model.mjs` and `model.rs`, with both schema numbers.
- **Bound:** `formula.rs` also runs on ranges and on sums of products (`Num`), so the term must be bounded there too. Argue it in the pruning proofs.
- **Priced bound** (`priced.rs`): too high a value certifies wrong builds. Run `tests/rust_bounds.mjs --weapon all --limit aimPace=100%`.
- **Stamp:** `RECOIL_SCORING`, once per released change.
- **Readers:** both scripts in `docs/research/weapon_*.mjs`, the help text in `builder/app.js`, `recoil_generator.md`, `tests/perceived_recoil.mjs`.
- **All-Round's scale:** `ALL_ROUND_LEVELS` and `STEADY_LEVELS` (`tools/all_round.mjs`) are shares of a stock AKM's score, so a new score moves them.
- **Pinned numbers:** `git grep` the old reference scale and stamp, then run `python tools/run_tests.py --data` once and update every failure in one pass: a score change reaches about 15 tests. `tests/play_tests.mjs` holds the user's verdicts, so a failure there questions the score, not the test. Changed benchmark certificates are expected: `verify_rust.mjs --accept`.

## Changing which builds are legal

A rule that forbids or allows builds lives in several places; a change is done when each has been updated or ruled out:

- **Exact:** `compileMounts` (`tools/scip_mount_model.mjs`), which the exporter calls.
- **Coordinate passes:** `evaluate` in `tools/pass_optimizer.mjs`.
- **Brute force:** all four `selections(sockets)` loops in `tests/native_oracle.mjs`. Left out, the oracle reports a better build that the rule forbids.
- **Tests and docs:** `tests/special_effects.mjs`, `tests/test_special_effects.py`, `docs/mechanics/special_effects_and_lasers.md`.
- **Baseline:** check that every changed benchmark row's old build broke the rule, then `verify_rust.mjs --accept`.
- **Speed:** `tools/bench_wasm.mjs`, with a baseline from before the change. The riser rule slowed proofs on hard weapons with every gate green.

## Search

- **Questions.** Every preset is a loop of questions to one search ("is there a build better than X?", or "the best build"). What one question closes stays closed for a tighter one.
- **Decision order** goes by influence on the loss, hosts first. Operations decides the parts that count as a difference first.
- **Pinning.** A node whose open slots cannot change the loss is pinned to its exact loss. A tuning over its budget waits until nothing else is open, then gets 4× the budget.
- **Threads.** Others join a question after 2 ms. They share the open nodes and a log of new rows, which each takes up between two nodes only. WebAssembly has one thread. The process opts out of Windows power throttling itself.
- **Legality** is checked only on the rows the changed group reaches (`Session::possible_after`).

## Requests

- **Constraints:** `stat_limits` on any registered detailed stat, `minimum_stats` floors, `suppressed` (a build must mount a suppressor; one row in the mount model), `one_of` (a list of part ids: a build must mount at least one, equipped or default; ids the gun cannot mount are ignored), and the pattern cap, which the front door computes with `createPatternConstraint`.
- **Budget** is the attachment budget. Operations defaults to 300,000 here (`OPERATIONS_BUDGET`); the page sends its total budget minus the weapon's price.
- **Auto budget** (Operations, the page's default; [proof](../../docs/optimization/pruning_proofs.md#auto-budget-2027-01-02)): `solveAndCheck({auto: true})` returns Min, Balanced and Max with a budget above every build. All-Round sends `quick.cheapest`, Low Recoil and Custom `nearly`.
- **Operations alternates** ([design](../../docs/superpowers/specs/2026-12-22-operations-max-alternates-design.md), [proof](../../docs/optimization/pruning_proofs.md#operations-alternates-2026-12-22)): `alternates: true`, set by `prepareSolve` for `sol` unless `max_only`. `tools/build_difference.mjs` decides what counts as different, for Coordinate passes too; `checkResult` counts it again.
- **Quick build** ([rule](../../docs/optimization/category_rules.md#quick-build-2026-12-26)): `quick: {stat, precision}` with `recoil_max` bisects one stat limit in `quick.rs`. `tools/quick_build.mjs` builds the request from Max. With `quick.alternates` it then finds each alternate as the quick build among those that differ enough (`Options::apart`); the first solve runs as `firstRequest` (Max only).
- **All-Round** (`tools/all_round.mjs`; [results](../../docs/research/2026-12-27-one-search.md)): `quick.trade` makes `trade.rs` minimise felt recoil × the quick stat in one search. `solveAllRound` (`rust_core.mjs`) tries each recoil limit; `quick.steady` (slack, floor) makes the same call pick the steadiest near-best build ([proof](../../docs/optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28)). The row's certificate covers the trade to 3%; `all_round.steadiest` says whether the tie-break is proven. In Detonation `quick.tiers` (Min's highest pace) adds Min and Balanced (one question per span of prices). In Operations `quick.apart` adds both alternates in what is left of the time ([proof](../../docs/optimization/pruning_proofs.md#all-round-alternates-2026-12-29)); `max_only` leaves them out. A new preset follows the [standard](../../docs/optimization/category_rules.md#standard-for-new-presets-user-2026-12-29) of its mode. After a change run `tests/random_trades.mjs` and `bench_wasm.mjs --all-round`.
- **Custom** ([design](../../docs/superpowers/specs/2026-12-12-priority-objective-design.md)): `objective: [{stat, direction}]`, 1–8 main or registered detailed stats.
  - A row ranks as `(loss, tail)`. The loss is priority 1's `100·v/stock` (when higher is better, `200 − 100·v/stock`), and the tail holds every entry's raw key.
  - A stock value ≤ 0 runs Max only; an entry with no stock value is refused.
  - Coordinate passes refuses Custom (`optimizer_policy.mjs`).

## Running and stopping

`tools/rust_solve.mjs` is the native front door: it speaks the stdin protocol, forwards SIGINT and replays every row. The Workshop, `prove_weapon.mjs`, the oracle and `run_sweep.py` (which freezes the binary into its snapshot) all go through it.

- **Protocol:** `solver solve --stdin` reads the model line, the request line, then commands (`{"cmd":"stop"}`). Stdout carries compact progress lines and the result last; logs go to stderr; exit codes are 0 (certified), 2 (Best found) and 1 (error).
- **Stop** (command, Ctrl+C, `--seconds`): The result lists each phase's best row as Best found with its bound and gap.
- **No checkpoints:** `--checkpoint` and `--resume` are refused; only `solver-old` has them.
