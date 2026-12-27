---
name: solver-experiment
description: Test a solver idea (bound, search order, data layout, parallelism) on the local Rust solver (`solver/`) and record a measured verdict. Use when the user says "try X in the solver", "would Y be faster", "research a speed-up", "prototype a bound", or "launch a research into" a solver gap; also when an experiment should run in a background Orca agent.
---

# Solver experiment

The Rust solver is the research testbed: ideas are measured there, and winners ship with the next site export. Every experiment ends in a **verdict** (win, loss or no effect) backed by medians, spreads and identical certificates.

Standing rules: the Rust solver's certificates are the reference for certification: do not compare against old Node (Exact ordinary, retired) proofs or sweeps; results stay exact (*certified* or *Best found*); no per-weapon special cases; no stored, seeded or precomputed answers in the solver (within-proof caches derived from the request are fine); targeted benchmark cases only, never a full sweep unless asked; one timed run on the machine at a time; Cargo only inside `solver/`.

## Steps

1. **Hypothesis.** Write `.scratch/solver-rebuild/research/NN-<slug>.md` (next free number): the question, the change, the expected counter movement (nodes, µs per bound, phase time, and the `ACCEL_WHY=1` tally the idea should move, such as fewer `mapping not flat` pin failures), the cases, and the completion criterion, written before coding. Done when the note names a measurable prediction.
2. **Workspace.** Branch and worktree from `source`, then `python tools/worker_workspace.py setup <worktree>`, then `cargo build --release` inside `solver/`. Copy the built binary to `.scratch/rust/control-<sha>.exe` as the **control**. Done when the control runs one case.
3. **Measure.** Pick 3–5 cases from `data/rust_benchmarks.json` that exercise the idea (`--only`), always including the case that motivated it: "no effect" on cases the idea cannot touch is no verdict. Those cases hold no Quick search: for one, add `--quick` to the commands below (`--only` then names weapons). Its default eight weapons can hide a loss on another, so run `node tools/bench_wasm.mjs` on all of them before tuning further. Run the control with `node tools/bench_rust.mjs --only <cases> --runs 5 --binary <control> --out <control.json>`, build the treatment, then `--runs 5 --baseline <control.json> --out <treatment.json>`. Read medians, the spread line and node counts; a flagged spread is investigated (compare `runs[]`) before any conclusion. For per-node cost use `ACCEL_PROFILE=1` and `--threads`; A/B flags go through `--solver-args`. Done when both summaries exist with unflagged spreads, or the spread itself is the finding.
4. **Exactness.** Run `node tools/verify_rust.mjs --data <export>/data` (on a current export, once per candidate, in the background): it builds, runs `cargo test`, the oracle's brute-force fixtures in parallel shards, the scoring and interface tests, then gates every benchmark certificate against the standing baseline. Keep that baseline unchanged until the verdict, so it measures the change; `--accept` makes a passing run the new baseline once a change is adopted. Then run `node tools/diff_rust.mjs --control <control exe> --data <export>/data --weights default,pattern,camera,kick` for coverage beyond the benchmark, plus `--objectives grid --seconds 10` when the idea touches Custom objectives or pins, and `--quick --weapons all` for the site's Quick search: no `different` or `lost` cases allowed (a `different` goes to the diagnose-rust-stall skill's wrong-certificate steps). Answer the [soundness checklist](../../../docs/optimization/pruning_proofs.md#checklist-for-a-new-bound-pin-or-pruning-rule) and add the argument for any bound or pruning change to `pruning_proofs.md`. Done when both tools pass and the argument is written, or the idea is rejected as unsound.
5. **Record.** Fill the note's measurements (tables) and verdict with confidence; add one line to `.scratch/solver-rebuild/map.md` "Decisions so far" pointing at it. A kept change also gets a section in `docs/optimization/rust_cpu_speed.md` (or the topic's doc). Commit on the experiment branch; merge into `source` and push only when the user says so. Done when the note, the map line and the commit exist.
6. **Live site.** The site runs this same crate as WebAssembly (`builder/wasm-solver.mjs`; Node Exact ordinary was retired 2026-12-21), so a kept change ships with the next export. Run `node tools/bench_wasm.mjs`: no weapon may lose a certificate. If it changes the model schema or the WASI calls, run `tests/wasm_solver.mjs` and `tests/wasm_solver_browser.cjs`. Done when the report names any WebAssembly check it needed.

## Background mode

For a long experiment, run it in an Orca worker:

- **Ticket.** Write the brief to a file under `.scratch/` that holds the hypothesis, the rules above, and a numbered deliverables checklist (exact paths, the map section, commit on its own branch, no push or merge, stop its background processes).
- **Launch.** Start it with `orca worktree create ... --agent claude --prompt "Read and carry out <absolute ticket path>"`. A long inline prompt loses its scope.
- **Monitor.** Check progress with `orca terminal read --terminal <handle>`, without `--json`, and correct the worker's scope as soon as it drifts.
- **Finish.** Tick each deliverable against the checklist. Copy its local evidence out of the worktree, commit and merge, then run `python tools/worker_workspace.py teardown <worktree>` from outside it.

## Report

Lead with the verdict in one line, for example "Smaller Contrib: QJB 201 search 13.3 → 9.4 s at 24 threads; certificates identical". Follow it with a control vs treatment table: case, median, spread, nodes. Then give anything the user needs to decide.
