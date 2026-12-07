---
name: diagnose-slow-solve
description: Find and fix why an Exact ordinary solve or sweep case is slow or stalled. Use when the user pastes a progress line ("Proving Maximum / 1304s ... partitions closed"), says a weapon is "stalling", "stuck", "investigate why it took so long", "find the root issue", or reports a regression after a solver change.
---

# Diagnose a slow solve

The goal is a shorter **time to close** (certified proof) with results that stay exact. The question is never "how fast was a better build found". Worker count and missing data are not the answer: the user runs the same worker counts every time, and the fixtures (including M250 with the Monolith overlay) exist locally.

## Steps

1. **Ask what changed first.** Find the last fast run of the same case (`docs/sweeps/`, `TODO.md`, old sweep `status.json`), then `git log`/`git diff` the solver files since then (`tools/exact_ordinary*.mjs`, `tools/branch_score_bounds.mjs`, `tools/scoring_bounds.mjs`, `tools/gun_stability.mjs`, `tools/detailed_stat_values.mjs`). Before bisecting, replay the current code's best build through the baseline commit's evaluate (`tools/replay_build.mjs`): if it beats the baseline's certificate, the fast run was wrong, not fast (CI-19, 2026-12-03), and you diagnose the current proof as it stands. A regression with a recent diff and a valid baseline is a bisect, not a research project. Done when you can name a baseline (run + commit) whose certificate survives that replay.
2. **Read the evidence, not the headline.** Start with `node tools/proof_digest.mjs <log | progress file | out json>` (or `<sweep dir> <weapon id>`): at most 10 lines with phase times, closures, stalls and errors. Open a log only for a counter the digest lacks. Sources:
   - UI solves: `.scratch/exact-ordinary-tracking/<run>.jsonl` (request + progress events)
   - Sweep cases: `<sweep>/<id>-<mode>-N.log` and `.json`
   - How to read them: the [read-logs-efficiently](../read-logs-efficiently/SKILL.md) skill (sample counters, compare two samples) and the [solver-log checklist](../../../docs/lessons/solver-log-checklist.html)

   Identify the phase (Max → Min → Balanced) and the closed/total partitions. Then separate mount traversal (mount nodes, bound evaluations, cache hits, cuts) from full candidate scoring. Known traps: "builds scored/s" is not progress, and the displayed Max loss gap comes from stale initial partition root floors, so it is not the live frontier. Done when you can state which counter grows without closing partitions.
3. **Reproduce small.** Replay one slow partition with the frozen solver, the recorded incumbent and the same cutoff, as a finite probe of 8–40 s. Profile split: mount bound / layout tuning / legality. Done when the probe reproduces the slow counter.

   For the Accelerated solver, rerun the case for 5–10 s with `ACCEL_WHY=1` before adding any instrumentation. Its stderr line tallies why Max keeps nodes (`loss< unpinned` on a near-tie means the Handling tiebreak cannot prune yet) and why nodes fail to pin, with the open loss slots as `d<n>`, the n-th group (from 0) of the printed `decision order`. A progress `df` that climbs while `n` stands still is a pinned tuning retried without end. `ACCEL_PROFILE=1` gives the time split. To see where threads spend time, sample stacks from the running solver with `cdb` (WinDbg, installed 2026-12-07), from PowerShell: `& (Join-Path (Get-AppxPackage Microsoft.WinDbg).InstallLocation 'amd64\cdb.exe') -pv -p <pid> -y solver	argetelease -c '~*k 6; qd'`. Count the `accelerated!` frames; the release build carries debug info. The first sample found the pattern bound computed at pattern weight 0.
4. **Fix globally.** Keep the fix free of per-weapon branches (the user rejects them). It must cover both search methods (Exact ordinary and Coordinate passes) and preflight, for all 4 major and 10 detailed stat limits. Prototype in `.scratch/` until it passes step 5.
5. **Prove it is exact and faster.**
   - Matched baseline vs treatment on the same partition and incumbent: compare time to close (and node counts)
   - Reduced exhaustive parity fixtures
   - The native oracle on a current export: `node tests/exact_ordinary_native_oracle.mjs <export>/data --catalog`
   - Native replay of returned builds

   Measure on the regression set in `docs/optimization/solver_performance.md` (workflow step 7), old and new under the same load; full sweeps only when the user asks.

   For the Accelerated solver (`solver/`), measure with `node tools/bench_accelerated.mjs --only <cases> --runs 5 --baseline <summary>`: the baseline check gates certificates. Read the spread line, not only the median. A flagged spread means comparing each run's node counts and wall times in `runs[]` before blaming machine load: the 2026-12-06 spread of 7.5–15.3 s was a race between solver threads ([write-up](../../../docs/optimization/accelerated_cpu_speed.md)).

   A broad bound that is "valid but slower" is a regression: revert it. Done when time to close drops and every certificate matches.
6. **Record.** One section per case in `docs/sweeps/<case>.md` (or the existing stall report): cause, evidence paths, before/after numbers, and what remains unmeasured. Add or close the matching TODO.md item.

## Report

Lead with the verdict in one line ("Root cause: X; fix cuts Max close time 2,369 s → N s; certificates identical"). Then a table of measured numbers. Say plainly when something is instrumentation rather than a speed fix, or still unmeasured, and remind the user that a running solve needs a new Generate to pick up the code.
