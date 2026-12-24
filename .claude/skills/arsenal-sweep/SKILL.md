---
name: arsenal-sweep
description: Launch, check, halt, skip or resume a certified sweep (Rust solver) across all weapons. Use when the user says "run a (detonation/full arsenal) sweep", "how far along are we", "progress", "halt <weapon>", "skip <weapon>", or "reattempt the sweep".
---

# Arsenal sweep

All sweep control goes through `tools/run_sweep.py`. It snapshots the solver source into the sweep directory, so editing `tools/` mid-sweep never changes the code being measured, and re-running `run` resumes (re-adopting live solver processes).

Sweeps are for re-certifying the catalog when the user asks. To test a solver change, use the regression set in `docs/optimization/solver_performance.md` instead.

## Defaults (use unless the user says otherwise)

Detonation (`bd`) only, Compound Bow excluded, no time limit (`--seconds 0`), 4 cases at once, each with logical CPUs / 4 threads. Every sweep runs the Rust solver; Node Exact ordinary was retired on 2026-12-21, and `run` refuses its old sweeps. The cases come from `tools/sweep_cases.mjs`: every stock weapon plus each compatible set of its own fire-rate parts, locked, with all other fire-rate parts forbidden (so never the Silent Suppressor). In Operations each entry gets the smallest total budget of 500,000, 1,000,000 or 1,500,000 that leaves 200,000 for its free parts; entries nobody can buy are left out and listed. An Operations sweep takes about 2 min, but it still runs only when asked. For a solver change use `tools/diff_rust.mjs` instead. Warfare (`mp`) is unpriced: Max only. A slow sweep is a solver question, not a thread-count question.

## Launch

```powershell
python tools/run_sweep.py new detonation --mode bd [--first 18040000003,18040000004]
python tools/run_sweep.py run .scratch/detonation-<stamp>        # run_in_background
node tools/solver_monitor.mjs .scratch/detonation-<stamp> 8775   # optional live monitor
```

`new` builds a fresh export for the data unless `--data <export>/data` is given. Use a data export that matches the current code: a stale export trips the oracle's fixture self-checks. `run` verifies those fixtures once per sweep before the first case (about a minute; each fixture's time is `fixture_ms` in the log; `fixtures.json`/`fixtures.log`; a failure stops the sweep), then each case runs with `--skip-fixtures`. `--first` front-loads known-slow weapons so stalls surface early.

## Check progress

`python tools/run_sweep.py status <sweep> [--slowest 5]` prints one table (planned / certified / failed-open / active / queued / skipped), active cases with their last progress line, failures, and the slowest certified cases, plus diagnostics lines: non-zero `*_errors` / `declined` / `native_fallbacks` counters, and the Coordinate cross-check tally (each certified Max is checked against a short Coordinate passes solve, a few seconds; `coordinate beats certificate` fails the case; `new --no-cross-check` disables it). Report that table plus links to `status.json` and the active `.log` files. Give no ETA or percentage for an open proof: the gap is the only honest progress measure. For a stalled-looking or failed case, run `node tools/proof_digest.mjs <sweep> <weapon-id>` first (at most 10 lines: phase times, closed/total, stall, errors); then, only if needed, sample its log with the [read-logs-efficiently](../read-logs-efficiently/SKILL.md) skill, comparing two progress samples from the same phase. Check by reading files when asked. No polling loops, watchers or desktop pop-ups.

## Halt / skip one weapon

"Halt X" or "skip X" means stop that case only and keep the sweep running:
`python tools/run_sweep.py skip <sweep> <weapon-id> [--mode bd] --reason "<why>"`. It kills the process tree and records it in `skipped.json`. The runner refills the slot. To re-include a skipped weapon, remove its row from `skipped.json` and rerun `run`. Halting the whole sweep: stop the runner PID from `status.json` and every active PID, then confirm no `node` solver processes remain.

## Stop rules the user may set

Implement user stop rules (e.g. "if a third case passes 20 minutes, cancel the sweep") as a check you run when asked or at the end. Restate the rule back in one line before launching. The user has had to correct rules like this three times before.

## Finish

Record results in `docs/sweeps/README.md` (counts table + slowest cases + link to the sweep dir) and open follow-ups in TODO.md. For slow cases, hand off to the [diagnose-rust-stall](../diagnose-rust-stall/SKILL.md) skill.
