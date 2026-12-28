---
name: diagnose-rust-stall
description: Find and fix why the Rust solver stalls, never certifies, slowed down, or certified a wrong answer. Use when a Rust solve or sweep case "stalls", "never finishes", ends Best found with a tiny gap, shows a progress line (`{"t":..,"ph":"max","gap":..,"n":..,"df":..}`) whose `n` stops growing, got slower after a solver change, or `diff_rust` reports `different`. Also when the user asks for hidden solver faults, or a gun proves in time but takes far longer than others.
---

# Diagnose a Rust stall

The goal is a certified result in less time, with certificates unchanged. The Rust solver is the certification reference: check against its oracle fixtures and earlier Rust certificates, never Node proofs. Instrument with the built-in diagnostics first; temporary counters in the Rust code come last.

## Steps

0. **No gun named, or one that passes but is slow?** Run `node tools/solver_outliers.mjs` (about 3 min). It ranks every gun and reruns the slowest with one rule taken away at a time. A bold time names the rule to look at first: the M16A4 fell from 29 to 5 s without its budget, and the bound was buying shares of parts. "In time" is not "fine": ask why a gun needs far more nodes than the median, or than itself in another mode. The table is a hint: the best build moves too, and a fault that slows every gun alike does not show. Done when each outlier has a cause or a line in the handoff.
1. **Reproduce.** Pin the case to one command that runs for a fixed time:
   `node tools/rust_solve.mjs --weapon <id> --mode <bd|sol|mp> --weights '<json>' --data <export>/data --seconds 10 --progress`
   It prints the catalog name. Name the weapon from that line, never from memory (18010000001 is M4A1). A Custom case passes `--request '{"preset":"custom","objective":[...],"max_only":true}'` here; the wrapper fills the weights the binary needs. For repeated runs, export the model once (`tools/export_rust_model.mjs --weapon <id> --mode <m> --out <m.json>`) and call the binary directly: `solver/target/release/solver.exe solve --model <m.json> --request '{"weights":{...}}' --seconds 10 --progress`, with weights as a map. One build alone: add `--diag-config '[{"slotPath":..,"itemId":..},...]' --seconds 0.01` to print its leaf bound, box mains and best tuning (it then starts a solve, so keep the cutoff tiny); `ACCEL_DIAG_NO_TUNE=1` skips the tuning (minutes under tight two-sided limits) and goes straight to the bound at each depth. Done when the stall shows in a 10 s run.
2. **Find the class.** Rerun with `ACCEL_WHY=1`. The stderr `why:` line, printed with each progress line, and the progress keys name the class:

   | Signal | Class | Where to look |
   |---|---|---|
   | `df` climbs while `n` stands still | A pinned tuning is deferred and retried without end: some loss input stays undecided | `search.rs` pinned tunings, `boxeval.rs` `core_loss_targets` |
   | Gap about 1e-13 for a long time, `loss< unpinned` dominates `max keep` | Exact ties that only the Handling tiebreak can prune, and nodes cannot pin | `pin` tally: which failure reason leads |
   | `pin`: `open loss slot` leads | Open slots that reach the loss block pinning | the sample's `d<n>` groups in the printed `decision order`: why they are open, why they count as loss |
   | `pin`: `mapping not flat` leads | A main-attribute curve that is not flat over the node's range | `bound.rs` `loss_mappings_flat`; a range straddling a clamp |
   | `pin`: `schedule or RMS unknown` leads | The firing schedule is unknown where it is read | `boxeval.rs` `uses_timing` |
   | Nodes grow, gap shrinks slowly | A loose bound | `ACCEL_PROFILE=1` time split, then the bound in `boxeval.rs` |
   | `ACCEL_PROFILE=1`: pinned tunings dominate | Each pin's tuning is too big (limits, tie-break controls) | Divide the result's `tune_bounds` by `pinned`: about 1,000 means the setup (`tune.rs` `restrict`), far more means the search. `ACCEL_TRACE_TUNE=1` prints tunings over 100 ms with their layout: feed one to `--diag-config` |
   | `ph` is `bal` for most of the run: its gap shrinks slowly, or `inc` jumps late | A slow Balanced proof: many nodes at mid prices, a late first build, or a merit bound that pairs one completion's score with another's price | `why:` `dead, not tuned`; `search.rs` `climb_balanced`, `balanced_bound`; [2026-12-22 case](../../../docs/sweeps/rust_profile_stalls.md#2026-12-22-slow-balanced-proofs-car-15-m4a1-fixed-in-part) |
   | Last seconds on one busy worker, the rest idle | A dive tail: one subtree held by one worker | `search.rs` `dive` donation |
   | Refused at preparation | An operation the model cannot express | the refusal message; check that it tests only mountable items |

   Done when one row explains the counters, or the counters fit none (then go to step 3).
3. **Sample stacks** when time goes somewhere unexpected. From PowerShell, during a run:
   ```powershell
   $cdb = Join-Path (Get-AppxPackage Microsoft.WinDbg).InstallLocation 'amd64\cdb.exe'
   & $cdb -pv -p <pid> -y solver\target\release -c '~*k 6; qd'
   ```
   Count the `solver!` frames across threads. The release build carries debug info. Work done for a term the weights do not read is a finding: the first sample found the pattern bound computed at pattern weight 0. Done when the hot frames are named.
4. **Fix globally.** Fix the class, not the weapon: no per-weapon branches, no stored answers. Answer the [soundness checklist](../../../docs/optimization/pruning_proofs.md#checklist-for-a-new-bound-pin-or-pruning-rule) for any bound, pin or pruning change. Before rebuilding, copy the current binary to `.scratch/rust/control-<sha>.exe`. After each rebuild, first show that the change fires: a counter or the printed control order differs from the control's. Then compare bounds and nodes as well as seconds: one binary's wall time varies about 2× between runs. Test an idea that showed no gain again after each later fix: a bigger loose term can hide it (rail sums behind lasers, 2026-12-26). Done when the 10 s reproduction certifies.
5. **Gate.**
   Measure each rebuild on 3–5 targeted 10 s cases; run the gate once, when the fixes are done, in the background, and wait for its notification.
   - `node tools/verify_rust.mjs --data <export>/data`: every check plus the benchmark certificates against the standing baseline.
   - `node tools/diff_rust.mjs --control .scratch/rust/control-<sha>.exe --data <export>/data --weights default,pattern,camera,kick`: the benchmark weapons at each weight set alone. Add `--weapons all --modes bd,sol,mp` when the fix touches request handling, and run it again with `--objectives grid --seconds 10` when it touches a bound, a pin or Custom objectives: the default weights hide a bound that got looser for one stat. Add `--limits adsTime:-4%,adsTime:-10%` for any bound, tuning or stat-limit change.
   - `node tools/diff_rust.mjs --control <control> --quick --weapons all --seconds 12`, then `node tools/bench_wasm.mjs`: the site's Quick search and its 30 s.
   - For a bound change, `node tests/rust_bounds.mjs --weapon all --limit adsTime=100% --samples 100`. Check that the test reaches the rule at all (`--mode bd` for Detonation's price levels), and show it goes red: give the rule a name in `--raise` (`main.rs`) and run `node tests/rust_bounds.mjs --weapon <id> --raise <rule>:1.1`. It passes when the sampling finds the error.
   - `python tools/run_tests.py --changed <control sha>`: the tests `verify_rust` leaves out.

   Expected: no `different` or `lost` cases; the stalled case shows as `new`. A `tie` is an equally optimal build; it needs a look only if the change was meant to keep tie-breaking. A `lost` in the final counts is real: the tool has already rerun it alone. A `different` is a soundness bug: see [Wrong certificate](#wrong-certificate). Done when every one that applies passes.
6. **Keep it caught.** Add the stalled request to `data/rust_benchmarks.json` (or a check to `tests/rust_interface.mjs` when it needs a time limit). Then rerun verify with `--accept` so the case joins the standing baseline. Done when the benchmark carries the case.
7. **Record.** A section in `docs/sweeps/rust_profile_stalls.md`: report, cause, fix, before/after numbers, what remains. Add the soundness argument to `pruning_proofs.md`, and close or add the TODO.md item. Done when the next reader can find the cause from the stall report.

## Wrong certificate

Both witnesses replay in JavaScript, so both are real builds: the lexicographically better one (loss, then tail; Handling is a time ratio, lower wins) is the true optimum, and the other build pruned the node that held it.

1. **Bisect.** Rebuild with one new rule switched off at a time (a temporary env toggle in its `if`) and rerun the failing case. Done when one rule, or a pair, flips the answer.
2. **Trace the better build.** `ACCEL_TARGET=<slot=item,...>` (the better build's items, comma-joined) prints every node whose decided items belong to it: depth, bound, pin result, `alive`. The first line whose loss rises above the build's exact loss is the unsound node. If the error shows only with several threads, suspect the pin cache: compare `--threads 1`. Done when the node and its pin are named.
3. **Score both sides.** `--diag-config` the node's decided items (the pin's representative) and the full better build. A representative scoring differently from the completions it stands for breaks the pin's claim. Done when the false assumption is named; add the case to the benchmarks (step 6).

## Report

Lead with one line: "Root cause: X; M4A1 camera-only 60 s+ → 7.4 s; certificates identical (verify 13/13, diff: 0 different, 3 new)". Then the before/after table and anything left open. Say plainly when something is instrumentation rather than a fix.
