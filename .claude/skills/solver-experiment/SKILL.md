---
name: solver-experiment
description: Test a solver idea (bound, search order, data layout, parallelism) on the local Rust solver (`solver/`) and record a measured verdict. Use when the user says "try X in the solver", "would Y be faster", "research a speed-up", "prototype a bound", or "launch a research into" a solver gap; also when an experiment should run in a background Orca agent.
---

# Solver experiment

The Rust solver is the research testbed: ideas are measured there, and winners ship with the next site export. Every experiment ends in a **verdict** (win, loss or no effect) backed by medians, spreads and identical certificates.

Standing rules: the Rust solver's certificates are the reference for certification: do not compare against old Node (Exact ordinary, retired) proofs or sweeps; results stay exact (*certified* or *Best found*); no per-weapon special cases; no stored, seeded or precomputed answers in the solver (within-proof caches derived from the request are fine); targeted benchmark cases only, never a full sweep unless asked; one timed run on the machine at a time; Cargo only inside `solver/`.

## Steps

1. **Hypothesis.** Write `.scratch/solver-rebuild/research/NN-<slug>.md` (next free number): the question, the change, the expected counter movement (nodes, µs per bound, and the `ACCEL_PROFILE=1` part the idea should move), the cases, and the completion criterion, written before coding. Done when the note names a measurable prediction.
2. **Workspace.** Branch and worktree from `source`, then `python tools/worker_workspace.py setup <worktree>`, then `node tools/build_solver.mjs control-<sha> --wasm`, which keeps the **control** in `.scratch/rust/`. Build each treatment the same way under a new name: a failed build then leaves nothing to time by mistake. Done when the control runs one case.
3. **Measure.** Pick 3–5 cases from `data/rust_benchmarks.json` that exercise the idea (`--only`), always including the case that motivated it: "no effect" on cases the idea cannot touch is no verdict. Those cases hold no Quick search: for one, add `--quick` to the commands below (`--only` then names weapons). Its default eight weapons can hide a loss on another, so before tuning further run `node tools/bench_wasm.mjs --wasm <control.wasm> --out <control.json>`, then the treatment with `--baseline <control.json>`: it prints total and worst time, weapons over 0.2 s apart and changed builds. `<control.wasm>` is step 2's. Run the control with `node tools/bench_rust.mjs --only <cases> --runs 5 --binary <control> --out <control.json>`, build the treatment, then `--runs 5 --baseline <control.json> --out <treatment.json>`. Read medians, the spread line and node counts; a flagged spread is investigated (compare `runs[]`) before any conclusion. For per-node cost use `ACCEL_PROFILE=1` and `--threads`; A/B flags go through `--solver-args`. Done when both summaries exist with unflagged spreads, or the spread itself is the finding.
4. **Exactness.** Once per candidate, on a current export. Long runs go in the background; the suites wait for each other. The control is step 2's binary.
   - **Everything at once:** `node tools/verify_rust.mjs`: build, `cargo test`, brute-force fixtures (plain and All-Round's trade), scoring, interface, sampled bounds, then every benchmark certificate against the standing baseline. Keep that baseline unchanged until the verdict; `--accept` replaces it once a change is adopted.
   - **Every kind of plain search:** `node tools/diff_rust.mjs --control <control exe> --weapons all --modes bd,sol,mp --weights default`. A shortcut for one kind of search once slowed plain Detonation searches, and only this shows it.
   - **Other weights:** the same on the default weapons with `--weights default,pattern,camera,kick`.
   - **The site's Quick search:** `--quick --weapons all`.
   - **Custom objectives:** `--objectives grid --seconds 10`, when the idea touches them or pins.
   - **All-Round:** `node tests/random_trades.mjs --control <control exe>` with several `--seed`s at once, when the idea touches `priced.rs`, a shared bound or `trade.rs`. For speed, `python tools/solver_cycles.py <control>,<treatment> <trades> --nudge 12`: one trade is luck, so judge the medians. S12K looked twice as slow on one question and was not (2026-12-29).
   - **A changed bound:** `tests/rust_bounds.mjs` as its header says, `--raise` included. Answer the [soundness checklist](../../../docs/optimization/pruning_proofs.md#checklist-for-a-new-bound-pin-or-pruning-rule) and add the argument to `pruning_proofs.md`.
   - **Last:** `python tools/run_tests.py --changed <control sha>`: `verify_rust` leaves out the page, stop and preset tests. Three of them failed on a solver that had passed every other gate (2026-12-29).

   The `diff_rust` grids are independent: start them together in one call, at most 10 `--concurrency` in total and `--seconds 8`, since they compare certificates, not time. Done when each check that applies passes with no `different`, `lost` or `WRONG` case and the argument is written, or the idea is rejected as unsound. A `different` or `WRONG` goes to the diagnose-rust-stall skill's wrong-certificate steps.
5. **Record.** Fill the note's measurements (tables) and verdict with confidence; add one line to `.scratch/solver-rebuild/map.md` "Decisions so far" pointing at it. A kept change also gets a section in `docs/optimization/rust_cpu_speed.md` (or the topic's doc). Commit on the experiment branch; merge into `source` and push only when the user says so. Done when the note, the map line and the commit exist.
6. **Live site.** The site runs this same crate as WebAssembly (`builder/wasm-solver.mjs`; Node Exact ordinary was retired 2026-12-21), so a kept change ships with the next export. Run `node tools/bench_wasm.mjs`, then again with `--all-round`, with `--all-round --auto` (Auto budget, the page's default) and with `--all-round --mode bd`: no weapon may lose a certificate. If it changes the model schema or the WASI calls, run `tests/wasm_solver.mjs` and `tests/wasm_solver_browser.cjs`. Done when the report names any WebAssembly check it needed.

## Fast check

`tools/replay_questions.mjs` replays about 1,160 recorded questions of every kind without JavaScript in between; its header has the flags (`--threads 6` for a change to threads). Use it between edits, before step 4's suites, which stay as they are.
- **Race ideas:** `--hard 16 --kind tiers --binary <a.exe>,<b.exe>` (1-2 min) runs all builds side by side. Compare only times from one such run: the load of the machine moves them by up to 2 times. Node counts do not move.
- **Screen a build:** without `--hard` (3-6 min, `--kind tiers` about 1 min): no `different`, no `lost`.
- **Record again** after a new export or model schema: `RECORD_QUESTIONS=<dir>` on the `diff_rust` grids of step 4 and `--record <export>/data`.

## Background mode

For a long experiment, run it in an Orca worker:

- **Ticket.** Write the brief to a file under `.scratch/` that holds the hypothesis, the rules above, and a numbered deliverables checklist (exact paths, the map section, commit on its own branch, no push or merge, stop its background processes).
- **Launch.** Start it with `orca worktree create ... --agent claude --prompt "Read and carry out <absolute ticket path>"`. A long inline prompt loses its scope.
- **Monitor.** Check progress with `orca terminal read --terminal <handle>`, without `--json`, and correct the worker's scope as soon as it drifts.
- **Finish.** Tick each deliverable against the checklist. Copy its local evidence out of the worktree, commit and merge, then run `python tools/worker_workspace.py teardown <worktree>` from outside it.

## Report

Lead with the verdict in one line, for example "Smaller Contrib: QJB 201 search 13.3 → 9.4 s at 24 threads; certificates identical". Follow it with a control vs treatment table: case, median, spread, nodes. Then give anything the user needs to decide.
