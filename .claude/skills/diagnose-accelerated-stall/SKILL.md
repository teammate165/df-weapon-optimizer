---
name: diagnose-accelerated-stall
description: Find and fix why the Accelerated (Rust) solver stalls, never certifies, or slowed down. Use when an Accelerated solve or sweep case "stalls", "never finishes", ends Best found with a tiny gap, shows a progress line (`{"t":..,"ph":"max","gap":..,"n":..,"df":..}`) whose `n` stops growing, or got slower after a solver change.
---

# Diagnose an Accelerated stall

The goal is a certified result in less time, with certificates unchanged. The Accelerated solver is the certification reference: check against its oracle fixtures and earlier Accelerated certificates, never Node proofs. Instrument with the built-in diagnostics first; temporary counters in the Rust code come last.

## Steps

1. **Reproduce.** Pin the case to one command that runs for a fixed time:
   `node tools/accelerated_solve.mjs --weapon <id> --mode <bd|sol|mp> --weights '<json>' --data <export>/data --seconds 10 --progress`
   It prints the catalog name. Name the weapon from that line, never from memory (18010000001 is M4A1). For repeated runs, reuse the exported model and call the binary directly: `solver/target/release/accelerated.exe solve --model <model.json> --request '{"weights":{...}}' --seconds 10 --progress`, with weights as a map. Done when the stall shows in a 10 s run.
2. **Find the class.** Rerun with `ACCEL_WHY=1`. The stderr `why:` line, printed with each progress line, and the progress keys name the class:

   | Signal | Class | Where to look |
   |---|---|---|
   | `df` climbs while `n` stands still | A pinned tuning is deferred and retried without end: some loss input stays undecided | `search.rs` pinned tunings, `boxeval.rs` `core_loss_targets` |
   | Gap about 1e-13 for a long time, `loss< unpinned` dominates `max keep` | Exact ties that only the Handling tiebreak can prune, and nodes cannot pin | `pin` tally: which failure reason leads |
   | `pin`: `open loss slot` leads | Open slots that reach the loss block pinning | the sample's `d<n>` groups in the printed `decision order`: why they are open, why they count as loss |
   | `pin`: `mapping not flat` leads | A main-attribute curve that is not flat over the node's range | `bound.rs` `loss_mappings_flat`; a range straddling a clamp |
   | `pin`: `schedule or RMS unknown` leads | The firing schedule is unknown where it is read | `boxeval.rs` `uses_timing` |
   | Nodes grow, gap shrinks slowly | A loose bound | `ACCEL_PROFILE=1` time split, then the bound in `boxeval.rs` |
   | Refused at preparation | An operation the model cannot express | the refusal message; check that it tests only mountable items |

   Done when one row explains the counters, or the counters fit none (then go to step 3).
3. **Sample stacks** when time goes somewhere unexpected. From PowerShell, during a run:
   ```powershell
   $cdb = Join-Path (Get-AppxPackage Microsoft.WinDbg).InstallLocation 'amd64\cdb.exe'
   & $cdb -pv -p <pid> -y solver\target\release -c '~*k 6; qd'
   ```
   Count the `accelerated!` frames across threads. The release build carries debug info. Work done for a term the weights do not read is a finding: the first sample found the pattern bound computed at pattern weight 0. Done when the hot frames are named.
4. **Fix globally.** Fix the class, not the weapon: no per-weapon branches, no stored answers. Answer the [soundness checklist](../../../docs/optimization/pruning_proofs.md#checklist-for-a-new-bound-pin-or-pruning-rule) for any bound, pin or pruning change. Before rebuilding, copy the current binary to `.scratch/accelerated/control-<sha>.exe`. Done when the 10 s reproduction certifies.
5. **Gate.**
   - `node tools/verify_accelerated.mjs --data <export>/data`: every check plus the benchmark certificates against the standing baseline, about 2 min.
   - `node tools/diff_accelerated.mjs --control .scratch/accelerated/control-<sha>.exe --data <export>/data --weights default,pattern,camera,kick`: the benchmark weapons at each weight set alone. Add `--weapons all --modes bd,sol,mp` when the fix touches request handling.

   Expected: no `different` or `lost` cases; the stalled case shows as `new`. A `tie` is an equally optimal build; it needs a look only if the change was meant to keep tie-breaking. Done when both pass.
6. **Keep it caught.** Add the stalled request to `data/accelerated_benchmarks.json` (or a check to `tests/accelerated_interface.mjs` when it needs a time limit). Then rerun verify with `--accept` so the case joins the standing baseline. Done when the benchmark carries the case.
7. **Record.** A section in `docs/sweeps/accelerated_profile_stalls.md`: report, cause, fix, before/after numbers, what remains. Add the soundness argument to `pruning_proofs.md`, and close or add the TODO.md item. Done when the next reader can find the cause from the stall report.

## Report

Lead with one line: "Root cause: X; M4A1 camera-only 60 s+ → 7.4 s; certificates identical (verify 13/13, diff: 0 different, 3 new)". Then the before/after table and anything left open. Say plainly when something is instrumentation rather than a fix.
