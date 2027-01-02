# Rust sweep stalls: AKM and ASh-12 (2026-12-06)

**Reading guide:** 11000 words, so list the sections with `grep -n '^## ' <this file>` and read only the one you need. Entries run oldest to newest, and each heading says whether the stall was fixed. For a new stall, start with `2026-12-26: the open slowdowns, six causes` and the entries after it.

The first all-mode Rust sweep (`.scratch/arsenal-accel-20261206-170632`, schema 5, default recoil weights 0.4/0.2/0.4) was cancelled after 3 certified and 8 skipped cases.

## Cause 1: the chart bound ignored which ADS profile a layout uses (fixed)

- **AKM Detonation:** Max was open after 5.3 h at gap 3.38. Long stretches went by with the node count frozen.
- **ASh-12 Detonation:** from 80 s to 280 s no counter moved (11,937 nodes, 24 workers active).

`ACCEL_PROFILE=1` on ASh-12 put 719.6 of 720 worker-seconds in pinned tunings. `ACCEL_TRACE_TUNE=1` showed single layouts taking 11.9 s to tune: 5 controls × 101 positions, 512k bound evaluations and 440k exact loss leaves. With every loss control fixed, the tuning bound sat a mean 4.43 (max 5.0) below the exact loss. At full points the gap was either about 1e-13 or 3.9–5.3. The chart bound took the least over both reachable ADS profiles (pattern floor 4.47 vs 5.78 at the same H and V), so layouts on the higher profile were bounded by the other profile's chart. Fix and proof: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-the-boxs-ads-recoil-profile-2026-12-06).

| Case | Before | After |
|---|---|---|
| ASh-12 bd, 50/50 weights | open at 120 s, gap 3.39 | certified, 0.06 s search |
| ASh-12 bd, sweep weights | open at 280 s, gap 2.71 | certified, 0.09 s search |
| AKM bd, 50/50 weights | not run | certified, 0.12 s search |
| AKM bd, sweep weights | open at 5.3 h, gap 3.38 | certified, 0.28 s search; equals Node's 2026-12-03 certificate |
| Benchmarks (8 cases) | — | certificates and node counts identical |

## Cause 2: per-case oracle startup (fixed 2026-12-07)

Each sweep case runs `tests/native_oracle.mjs`, which verifies every brute-force fixture before its one catalog case. SG 552 took 173 s of wall time for a 0.97 s solve, so a 204-case sweep would spend about 10 hours on startup. A 30-second skip rule therefore skipped SG 552, K416, M16A4, AUG, M4A1 and AK-12 before they printed a progress line, and those skips say nothing about the solver. Fixed: `run_sweep.py run` now verifies the fixtures once per sweep (with `--rust` for Rust sweeps; result in `fixtures.json` and `fixtures.log`), and each case passes `--skip-fixtures`. The same SG 552 case then took 1.5 s instead of 173 s.

The next run also found a front-door bug: Warfare replays priced the build with the Operations table (`cost js=320554 rust=null`), so AKM Warfare failed. Warfare cost is now null in `tools/rust_solve.mjs`, as in `builder_model` and the Coordinate cross-check.

Evidence: sweep logs `18010000006-bd-1.log` and `18010000012-bd-1.log` in the sweep directory.

## 2026-12-07 sweep: trigger patterns and a Warfare refusal

`.scratch/arsenal-accel-20261207-000203` (fixtures once per sweep; from case 44, 4 cases at once with 6 threads each; skip after 60 s of solve). Cancelled after 85 certified, 20 skipped and 1 failed.
- **Skips (fixed):** all 20 were trigger-pattern weapons: burst M16A4 and MK4, and single-trigger shotguns, marksman rifles, snipers and the .357. Most sat at gap 0 with nothing left to prune. The box evaluator had no trigger-pattern bound (−∞), so the search was close to exhaustive.
- **Failure (fixed):** ASh-12 Warfare was refused as "a non-integer or non-additive write to a curve-mapped main attribute". ASh-12 itself runs in every mode, and its Detonation and Operations cases certified. The cause was one operation that only its Warfare effect set has: a `Set` of main attribute 5 to 56. Five other weapons have the same kind of Warfare operation and would have been refused the same way: M7 (4 and 5), K437 (5), Vector (4), SR-3M (5) and M14 (5).
- **Not real failures:** four Operations cases that showed "failed" were the cases running at cancellation (exit −1).

Fixes and evidence: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-trigger-patterns-and-weapon-level-main-sets-2026-12-07).

## 2026-12-07: sweep start-up and queue gaps

- **Fixture step 340 s → 65 s.**
  - **Cause:** one fixture (CI-19 patch packages, 1,736 layouts, 544,600 builds) took 280 s. That was almost all in the oracle's brute-force reference, enumerated three times: once per Rust weight set and once for Exact ordinary.
  - **Fix in `tests/native_oracle.mjs`:** each build's weight-free part (fold, raw components, stats, detailed values) is computed once per pack and request, then weighted per pass. Each layout's resolved build, mount checks and tuning grids are shared by its tunings, and `tuneGrid` computes each control's positions once.
  - **Checks:** the fixture report is identical apart from timings. Every fixture's build compared equal before and after scoring (608,828 builds), and the Node-only and `--rust-only` oracles pass. The CI-19 fixture now takes 34 s. Each fixture's time is `fixture_ms` in the report.
- **Queue gaps.** Most Rust cases take 1–3 s, but `run_sweep.py` refilled slots on a 2 s tick, so one case started every 2–4 s. It now polls every 0.1 s, and Rust sweeps default to 4 cases at once with a quarter of the logical CPUs each (results do not depend on the thread count).

## 2026-12-07: stall at a pattern weight of exactly 0 (fixed)

**Report.** M4A1 with weights `{pattern: 0, camera: 0, kick: 1}` in Detonation and Operations stopped at about 7,000 nodes with no incumbent. All workers stayed busy (about 15 cores), so it was not a deadlock. A pattern weight of 1e-6 certified in 0.2–2.8 s.
- **Cause:** `Evaluator::core_loss_targets` always counted the pattern's H and V, and the kick terms, as loss targets, whatever their weight. With the pattern unweighted, the pattern-only tuning controls stayed in each core's pinned tuning but could not change any bound. They tied, nothing pruned, and each pinned tuning ran out of budget, was deferred and retried with 4× the budget without end.
- **Fix:** a zero-weight term reads no targets, as camera already did. A pattern cap still reads H and V, and stat limits still add their own reads.

**Evidence.**
- **M4A1 Detonation, kick only:** certified in 190 ms. All three categories match the JS Exact ordinary proof (`.scratch/kick-extremes/min_result.json`) exactly in cost, loss and Handling.
- **M4A1 Operations, budget 1e9:** certified in 228 ms, with the same costs as the 1e-6 run.
- **Oracle:** now also brute-forces every fixture at kick-only weights and passes. Its fixtures are too small to stall, so `tests/rust_interface.mjs` adds check 6, M4A1 Detonation kick only within 30 s. It fails on the pre-fix binary and passes now.
- **Unchanged:** `cargo test` and all 8 benchmark certificates.

**Camera only (fixed, then sped up).** M4A1 `{0, 1, 0}` did not certify in 60 s. Unread terms kept nodes from pinning, so camera ties never reached the Handling tiebreak. There were three causes:
- **Schedule:** a known firing schedule was required even with the pattern unread.
- **Decision order:** a zero-influence group that can only worsen camera was decided last.
- **Saturation:** stability past the curve's clamp left every patch combination at the same camera, yet the open patches blocked pinning.

The fixes and their proofs are in [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-unread-terms-and-flat-main-attribute-mappings-2026-12-07). Max now certifies at 6.8 M nodes in 10.6 s; the certificates are unchanged from the 40 s run.

**Still open:** nodes whose stability range straddles the clamp are neither flat nor prunable. A bound that splits the range at the plateau would need the plateau's exact loss.

## 2026-12-14: 20-shot recoil span limits never cut (fixed)

- **Report:** SKS Detonation with Holographic Sight, SKS Advanced Handguard and Silent Suppressor locked, limits `vertical` 8 and `adsTime` 300. Rust hit the 300 s limit (and a 1000 s run) without finding a build. Node Exact ordinary proved the request infeasible in 4 s.
- **Cause:** `boxeval.rs` compiled `StatExpr::RecoilSpan` to a full interval, so a Horizontal or Vertical recoil limit was checked only on finished builds and never pruned a box. Node's preflight and mount bounds already bound the span (`tools/recoil_span.mjs` `recoilSpanVariantRange`).
- **Fix:** `BExpr::Span` encloses the span over the box's scale range, for the box's decided ADS profile (or every reachable one) and every chart variant. Soundness: [pruning_proofs.md](../optimization/pruning_proofs.md#20-shot-recoil-span). The WASM build compiles the same crate, so the site's Rust route gets the same bound.

| Case | Before | After |
|---|---|---|
| SKS bd, locks, `vertical` 8 + `adsTime` 300 | open at 300 s and 1000 s | certified infeasible, 2 ms search |
| SKS bd, locks, `vertical` 8 (benchmark "SKS vertical limited") | certified, 319 s (Min 246 s) | certified, under 1 s; identical builds |

Follow-up the same day: an impossible-limit grid (each of the 14 detailed limits at 0 or 1e6, each of the 4 major minimums at 1000; M4A1, SKS, MP5, AN-94, M250, M1014) certified 107 of 108 cases at the root. M1014 `vertical` stayed open because its profile's all-zero automatic opening spans 0, and the bound included that chart although no M1014 build fires Auto. The bound now includes only the variants of reachable fire-mode sets. M1014 `vertical` 0.5 went from open at 10 s to certified infeasible at 1 node, and all 108 cases certify. Muzzle velocity's `overrideProduct` is still unbounded when a special-fire override changes velocity, but no part in the current data does.

## 2026-12-20: Custom recoil-span entries tuned unread sliders (fixed)

- **Report:** recoil isolation research, Custom objective `[vertical lower]`, M4A1 Operations. No build in 120 s; Lowest Recoil on the same weapon certifies in 91 ms. `ACCEL_WHY`: every kept node `no incumbent`, `proposals` 0, 165 of 193 pinned tunings deferred. Stack samples: `tune::best_tuning::recurse`.
- **Cause:** `core_loss_targets` counted every recoil input (pattern, the six kick inputs, both camera-shake inputs) as an input of any entry that reads a 20-shot span (`reads_recoil`). A span reads only its own scale, the schedule (`uses_timing`) and the profile (reference flags). Kick-only sliders (`thickness`, some `position`) therefore became loss controls: their 101 positions tie on the span, the tie record overflowed, and each layout's tuning walked the plateau.
- **Fix:** a span entry adds pattern H and V; a Gun Stability entry adds the kick inputs; no entry adds camera shake. Two smaller changes in the same pass: a pinned node proposes its completion even when its tie record overflowed (`search.rs`), and a pin whose tie record overflowed skips children that can only tie (`tune.rs`; the pin keeps only the exact loss).

| Case (Operations, one entry, 10 s) | Before | After |
|---|---|---|
| M4A1 vertical lower | no build | certified 12 ms |
| AKM vertical lower | no build | certified 12 ms |
| M4A1 / AKM / MP5 / CI-19 horizontal higher | open | certified 2.5 s / 29 ms / 75 ms / 3.8 s |
| MP5, CI-19 vertical lower | certified 575 ms, 884 ms | certified 9 ms, 13 ms; same loss, parts and price, sliders the span does not read left at default (tie) |

Gate: `verify_rust` 13/13; `diff_rust` 36/36 identical; a Custom grid of 4 weapons × 6 single-entry objectives, Operations, lost nothing. New benchmark: "M4A1 Operations Custom vertical". Still open at 10 s: Gun Stability lower, camera shake higher, hip spread on M4A1 and AKM, and any second priority entry that every slider writes (for example `adsTime` as a tie-break).

## 2026-12-20: Custom exact ties and tie-break entries (fixed in part)

- **Report:** the open cases of the section above. Single-entry Custom on stats with few distinct values (gun kick, fire rate): the value is proven at once, then 3.3M nodes are kept as exact ties (AKM lowest horizontal gun kick, no certificate in 10 s). Any second entry, for example ADS time as a tie-break: no build in 10 s.
- **Causes, and fixes, in order:**
  1. *A pinned node's tail bound was widened below its exact key.* The pin knows the exact loss, but the node's tail still started at `0.7743999…` against the incumbent's `0.7744`, so no tie was ever dropped. `Pin::Exact` now carries the primary's key and lifts the tail's first entry to it (`search.rs`, `Tail::lift_first`).
  2. *Every entry's inputs were loss inputs.* With an ADS-time tie-break, each ADS slider became a loss control, and its 101 positions tied on the primary: 31k loss leaves per layout, 126 of 151 pins deferred. Later entries' inputs are now Handling inputs (`tail_targets`), tuned after the loss as Lowest Recoil tunes Handling. Simply dropping them from the loss inputs is wrong: their sliders were then never tuned, and the oracle caught a worse ADS time (233 instead of 224).
  3. *Tie-break tuning walked every tied tuning.* ADS time is a whole number of ms, so thousands of tunings tie on the whole tail, and `tunes_key` decides among them. `tail_tuning` (`tune.rs`) finds the best tail first, then walks in key order and stops at the first tuning that reaches it. Its bound needed the same first-entry lift as in 1: 3 s per layout became milliseconds.
  4. *ADS parts were decided last.* Influence counts the loss only, so parts that move only ADS time came last and tied nodes kept a loose ADS bound. At equal loss influence, slots now order by their effect on the first tie-break (`slot_tail_influence`).

| Case (10 s) | Before | After |
|---|---|---|
| AKM Operations, gun kick H lower | open, 3.3M nodes | certified 3 ms |
| AKM / M4A1 / MP5 / CI-19 Operations, fire rate lower | open | certified 2–4 ms |
| AKM Operations, gun kick H lower, then ADS time | no build | certified 1.5 s |
| AKM Operations, vertical lower, then ADS time | no build | certified 21 ms |
| MP5 Operations, hip spread lower, then ADS time | open | certified 79 ms |

Gate: `verify_rust` 13/13; `diff_rust` 36/36 identical (×0.95). Custom grid, control `44d4d89` vs new, 4 weapons × 16 objectives (8 single entries, each also with an ADS-time tie-break) × Operations and Detonation, 10 s each: 78 open→certified, 17 identical, 0 lost, 27 open in both. 6 differ, all `vertical lower`, all the tie described in the section above (same loss, parts and price; the sliders vertical does not read are left at default). New benchmark: "AKM Operations Custom gun kick then ADS time".

Still open at 10 s:
- **Gun Stability (vertical RMS) lower:** every weapon, both modes, with or without a tie-break.
- **Hip spread lower:** M4A1 and AKM.
- **M4A1 vertical camera shake:** stalls even with one entry. The kept nodes are unpinned (`loss< unpinned`, `open loss slot` on the six rail slots 4/17–4/35) and their bound sits about 3e-14 below the optimum: exact ties that only a pin can drop, and the rail slots are decided last.
- **Fire rate, then ADS time:** on M4A1 and CI-19.
- **Two-sided bands** (the isolation research's ±5% on every other element): pinned tunings take the time (190 s summed in 8 s, 40 deferrals, 430 pins). Under stat limits, every limit input is a loss input for pinning, so each pin's tuning searches 18 limits at once. This needs its own design, not a pruning patch.

## 2026-12-21: perceived recoil, Custom stall classes and camera only

Three TODO items from the 2026-12-21 review, fixed in this order. Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-perceived-recoil-custom-stall-classes-and-plateau-pins-2026-12-21).

**SR9 at the default weights (60/25/15).**
- **Report:** about 283 s to certify; at 10 s Best found with a gap of 4.17 in both Detonation and Operations.
- **Cause:** the pattern bounds ignored random recoil's multipliers (`m ≥ 1`), so every trigger-pattern node was bounded as if `m = 1`. The 2026-12-20 note had listed this as "not needed for soundness". On SR9 it is the whole gap.
- **Fix:** the chart, affine and trigger pattern bounds multiply by the profile's own `m` (`boxeval.rs` `pattern_lower`, `pattern_lower_affine`, `trigger_pattern_lower`).

**M4A1 Operations, Custom [ADS time, perceived recoil] with vertical camera shake ≤ 0.6.**
- **Report:** Best found (ADS 153) at 15 s; 88 certified in 98 s by the old Node solver.
- **Causes, and fixes, in order:**
  1. *Perceived recoil's inputs were never tie-break inputs.* With perceived recoil below the first entry, its pattern, kick and shake inputs reached neither the loss targets nor `tail_targets`, so its sliders went unread. They now join the tail targets (`boxeval.rs` `recoil_targets`); the primary reads them only when perceived recoil is first.
  2. *Every pin tuned the tie-break.* A pinned node's value needs only the exact loss; the tail it reports is the node bound's, raised by the tie bounds. Pins and proposals now tune the loss and limit controls and score the tie-break controls at their defaults (`TuneStats::loss_only`).
  3. *One worker dove alone.* The last open subtree ran on one worker while the others slept. A dive now hands its remaining siblings to the pool when a worker sleeps and the queue is empty (`search.rs` `dive`).
- **After:** ADS 88 found at once, certified in 20–24 s over five runs (was 16–52 s before fix 3), cost 276,668, objective [88, 75.1398], identical every run.

**Custom: hip spread lower (M4A1, AKM).**
- **Cause:** barrel 13020000355 swaps the waist-spread profile, and the bound took the hull over every reachable profile even when the writers were decided.
- **Fix:** the ADS-profile tracking of 2026-12-06 generalized to every reference a loss or limit reads (`BExpr::Read`, `Bounder::refs_of`).
- **After:** AKM Operations certified in 0.31 s (Best found 1.9165 with gap 10 before). It found a better build than the old Best found: 1.8344 at cost 299,138. M4A1 Operations went from 5 s to 1.3 s with the same certificate (1.8665, cost 276,640).

**Custom: M4A1 lowest vertical camera shake.**
- **Cause:** the optimum sits on a stability plateau (0.645 × 0.76³ × 0.12). The bound is about 3e-14 below it, so only a pin can drop the ties, and the six rail slots stayed open.
- **Fixes:**
  - The tie bounds are skipped for a one-entry list, whose tail is its exact key after the lift.
  - Nodes whose open parts move only curve-mapped mains may pin under Custom too (main-only pins), when the primary reads no mapped main directly.
  - The plateau pins below also apply.
- **After:** Operations 13.3 s → 8.1 s (12.3 M nodes), Detonation 1.6 s; same certificate (0.0339767424 at cost 169,462).

**Camera only, M4A1 `{0, 1, 0}`.**
- **Cause:** see "Still open" in the 2026-12-07 section. Nodes whose stability range straddles the curve's clamp are neither flat nor prunable.
- **Fix:** plateau pins (`Bounder::plateau`). The plateau around the decided part's own value is flat, so every completion on it shares the representative's exact loss. Every completion off it is bounded in slabs, and the pin holds only when each slab's bound is strictly above that loss.
- **After:** Detonation Max 1,056 ms → 829 ms (all three phases 0.91 s). Operations Max 6.3 s → 5.1 s. Certificates identical.
- **What remains in Operations:** `open loss slot` now leads the pin failures, from the rail slots of other attachments.

**Two-sided stat-limit bands** (isolation research, ±5 % on every other element): still open at 10 s on M4A1 (vertical spring kick, fire rate lower, horizontal gun kick higher, shake, vertical pattern).
- The restrict step now iterates to a fixpoint (`tune.rs` `restrict`). With it, fire rate lower finds a build, but none of these cases certifies.
- In vertical spring kick lower, each slow pin evaluates about 2 M bounds over 5 s, and its single loss leaf has no feasible completion: the time goes to proving the limits infeasible.
- This still needs its own design: tuning the limit controls jointly, with bounds per limit pair, and not as a pruning patch.

**Caught in review.**
- *Plateau representative off its plateau.* The first plateau pin anchored on the decided part's range, which counts an open slot's default part that the representative does not mount. On QJB 201 Operations, kick only, it certified a Max with worse Handling (100.06 against 98.81, same loss). `diff_rust` flagged it as `different`. The pin now checks the representative itself before claiming, and the case is a benchmark.
- *Stop during the tail tuning's second pass.* A run stopped in that pass exited with "no tuning reaches the best tail". This predates the changes, but perceived recoil's tie-break inputs make the pass long enough to hit it (3 errors in the Custom grid). A stopped pass now returns nothing.

**Gate:**
- `verify_rust` 13/13: the 16 standing benchmark certificates are identical, and 5 cases were added (SR9 default weights, M4A1 ADS time then perceived recoil under a shake limit, AKM hip spread, QJB 201 Operations kick only, M4A1 vertical camera shake).
- The oracle now also brute-forces perceived recoil, first and as a tie-break, and vertical camera shake.
- `diff_rust` against `ff5c918`, benchmark weapons × bd/sol/mp × default/pattern/camera/kick, 30 s: 132 cases, 123 identical, 9 new (SR9), 0 different or lost; wall time ×1.02.
- Custom grid against `ff5c918`, 10 s: 4 weapons (M4A1, AKM, MP5, CI-19) × bd/sol × 17 lists (8 single entries, each also with an ADS-time tie-break, plus [ADS time, perceived recoil]). Results:
  - 102 identical, 21 new, 7 open in both, 0 different.
  - The 3 errors are the stop race above (fixed).
  - 3 "lost" are slowdowns with unchanged certificates, rerun at 30 s.

**Slower, certificates unchanged** (CI-19; the main-only pins under Custom pin 197 k more nodes, and their tunings cost more than the splits they save: pinned tunings 73 → 128 core-s, deferrals 308 → 1,231):

| CI-19 case | Before | After |
|---|---|---|
| Detonation, horizontal higher | 3.5 s | 5.8 s |
| Detonation, horizontal higher, then ADS time | 3.2 s | 6.3 s |
| Operations, fire rate lower, then ADS time | 6.7 s | 10.9 s |

The trade is kept for M4A1 shake (11.0 → 8.1 s) and the plateau pins under Custom; a cheaper pinned tuning for flat cores would recover it.

## 2026-12-22: two-sided stat-limit bands

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-limit-shaving-and-loss-only-pin-cutoff-2026-12-22). Cases: `.scratch/recoil-isolation/run2-recheck.mjs` (the isolation script on the renamed tools), M4A1 Operations, ±5 % band on every other element, 10 s.

**Report:** still open after 2026-12-21. Before: 10 of 18 cases with no build, 7 Best found, 1 certified (pattern H higher). In vertical kick lower, pinned tunings took 238 of 239 core-s.

**Cause.** One target feeds a limit and the objective on different axes: the kick targets (`KICK_RANDOM`, `KICK_SPRING`) carry both the horizontal kick under a floor and the vertical kick being lowered, and pattern H and V share their tune multipliers. This is the substat-family coupling from the Custom refusal, inside the solver. `limits_possible` tests each limit alone, and the loss bound ignored the floor, so every pin proved by enumeration that the bound's loss was out of reach: a single loss leaf, then about 400 limit-control nodes each refuted only at its last control (`restrict` never failed: each control passes against the others' hulls).

**Tried and dropped** (measured on vertical kick lower):
- Joint k-d bisection of the limit controls' positions in the tuning: pinned tunings 238 → 24 core-s, but the cost moved to full leaf tunings at 120 k bounds per refuted layout, and once shaving was in it lowered the pin count (97 vs 316 in 30 s).
- Bisecting the box's mapped main ranges inside the limit test: no change; the failing layouts have their mains decided.

**Fixes:**
- *Limit shaving* (`boxeval.rs` `shave`): each slot a limit and the loss or a later entry read has its `mult_a` interval cut, by bisection, to the part where the limits can hold. A thin-piece test first skips an end that cannot be cut; without it AN-94 limited went 2.06 → 3.18 s and SKS vertical limited 23 → 100 ms.
- *Pin cutoff* (`tune.rs`): a pin's tuning stops completing a loss leaf once a row meets the limits at that loss. Proposals keep the full tail; applying the cutoff to them lost two Custom grid cases at 10 s.

**After:** 4 no build, 12 Best found (vertical kick lower 95.06 at 10 s, 95.049 at 30 s), 1–2 certified (horizontal gun kick higher certifies in about 7 s on some runs). Vertical kick lower now spends its time in full leaf tunings (630 core-s in 30 s): 48 loss-tied combinations each search the tail entry (vertical random kick) over the limit controls.

**Gate:** `verify_rust` 13/13, benchmark certificates identical. `diff_rust` against `3cf32a2`: weights 44 cases, 43 identical, 1 open in both; Custom grid at 10 s, 187 cases, 170 identical, 2 new, 3 lost at the cutoff, all 3 identical at 30 s (treatment ×0.44 and ×0.91); 0 different.

**Still open:** no band case certifies in 10 s, so none joined the benchmarks. Next: the tied leaf tunings, i.e. a tail bound that carries the limits jointly, or shaving `addend` and `mult_c` too.

## 2026-12-22 (later): two-sided bands, the box lost what the limits pin

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-exact-shaving-products-coupled-targets-and-mult_a-lattices-2026-12-22). Case: M4A1 Operations, vertical kick lower (spring, then random), ±5 % band on every other element; scratch model `.scratch/recoil-isolation/band/m4-sol.json`, request `band/kickV-lower.req`. The 18-case runner is `.scratch/recoil-isolation/run4.mjs` (`BIN`, `OUT`).

**What the problem is.** In M4A1's data the kick targets move as one factor. Every kick slider writes the same Mult_A curve to `GGunkickRandom` and `GGunkickSpring` (22 of 22 controls), the Control main scales both through the same curve, and the parts that write Mult_C write both. The gun-kick axis targets are constant (no part writes them). So random and spring kick, horizontal and vertical, are all one factor `f = (1 + m)·c` times constants: the horizontal floors pin `f ≥ 0.95` and the objective is `f`. The pattern has the same shape: 165 of 165 pattern sliders write the same curve to `GRecoil_V` and `GRecoil_H`. The box treats every target's Mult_A and Mult_C as independent intervals, so it lost this in four places:

| Gap | Seen as | Fix |
|---|---|---|
| Shave precision | six dyadic halvings cut spring kick's Mult_A to −0.06; the floor is at −0.043. The best build's own leaf bound was 93.31 under a 95.06 build | binary search for the cut, testing only the limits that read the slot |
| Products | with the Control main open, Mult_C is wide, and a floor on `(1 + m)·c` cuts neither factor. Node bound 82.7 down the best build's path, 95.0 only at depth 17 | shave the product (`shave_products`) |
| Shared targets | a floor on random kick never reached spring kick; a V band and an H band that cannot both hold each passed alone | coupled pairs: a difference sum per pair in `Contrib`, intersected after shaving |
| Discreteness | the optimum is the smallest reachable `f` above 0.95, while every box across the edge kept 0.95 as its bound: 458 k open nodes at 95.000 under a 95.04 build | Mult_A lattices: every slider and part value is a multiple of 0.0008 (kick) or 0.0004 (pattern), so a shaved range rounds inward to the lattice |

**After, vertical kick lower** (10 s): bound 82.74 → 95.000 (the true floor), best 95.06 → 95.04; 20 s: 95.0149. Still Best found: the open nodes are those with the Control main undecided, where `c` is an interval and the lattice cannot apply.

**After, all 18 cases** (10 s, one run each; run to run, the counts move by one or two):

| Binary | No build | Best found | Certified |
|---|---|---|---|
| control (shaving as of the section above) | 5 | 12 | 1 (pattern H higher, 4.5 s) |
| new | 7 | 10 | 1 (pattern H higher, 3.0 s, same build) |

Where both found a build, the new one is at least as good: pattern V lower 5.178 (control: none), pattern H lower 2.047 (2.096), vertical kick lower 0.5226 (0.5228), vertical kick higher 0.5773 (0.5771). The new binary misses gun kick H/V higher, gun kick V lower and fire rate higher, which the control found. On M4A1 those objectives are constant over every build (no part writes the gun-kick axis targets), so the run is a pure search for any feasible build and then the cheapest: equal bounds everywhere, and the tighter bound costs about 3× per node (42 against 13 µs on gun kick H lower), so fewer leaves are reached in 10 s.

**Tried and dropped:** deeper-first order among equal frontier keys. Gun kick H lower found a build at once, but vertical kick lower then found none: its bounds differ by rounding noise, so they never tie. A primal heuristic (try the stock build first) would settle the constant-objective cases, but it is specific to bands around stock.

**Gate:** `verify_rust` 13/13, the 21 standing benchmark certificates identical. The three limited benchmarks, 3 runs each, control → new: AN-94 limited 2.25 → 2.23 s, SKS vertical limited 54 → 55 ms, M4A1 [ADS time, perceived recoil] under a shake limit 20.8 → 19.4 s. `diff_rust` against the control, benchmark weapons × default/pattern/camera/kick: 44 cases, 43 identical, 1 open in both (M4A1 bd default at 30 s, as before), wall time ×0.99. The Custom grid was not rerun: it has no stat limits, and every rule here runs only under them.

**Still open:**
- *Nodes with a curve-mapped main open:* the lattice needs a point Mult_C. Splitting the box per main value would make the bound exact per value, at one evaluation per value.
- *Constant objectives under bands:* best-first with every key equal finds its first build late.
- None of the band cases certifies in 10 s, and the band requests need the scratch model's `__floor` twins, which the benchmark file cannot express. Pattern H higher certifies in 3 s with an identical build under both binaries and would make a good benchmark once floors on cap-direction stats are requestable.

## 2026-12-22: slow Balanced proofs (CAR-15, M4A1; fixed in part)

- **Report:** CAR-15 at the default weights ended Best found after 30 s on WebAssembly, with a Balanced score of 57 (certified best: 74.65).
- **Cause 1, wasted tunings (fixed):** a pinned tuning ran even when the node's own bound already killed it. CAR-15 ran 71k tunings; 13k were needed.
- **Cause 2, late incumbent (fixed):** best-first order reached a good Balanced row only after 44 s on WebAssembly. `climb_balanced` now hill-climbs from the best row when the phase starts.
- **Cause 3, loose merit bound (open):** the Balanced bound pairs the score of filling the optional rail slots with the price of leaving them empty. Bounding each price band separately cut CAR-15's Balanced nodes from 645k to 203k (34 s to 27 s), but M4A1's gap at 60 s grew from 0.98 to 1.57, so it is not in the solver. Closed 2026-12-23 by [price shaving](#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed).

| Case, one native thread | Before | After |
|---|---|---|
| CAR-15 bd, all phases | certified, 84 s | certified, 28 s |
| CAR-15 sol, Balanced gap at 45 s | 1.56 | 0.07 |
| M4A1 bd, Balanced gap at 45 s | 1.84 | 1.01 |
| M4A1 sol, Balanced gap at 45 s | 1.41 | 0.19 |

Regression checks: `tests/rust_session.mjs` (early Balanced score) and the benchmark case "CAR-15 default weights".

## 2026-12-22: AKM Operations with an ADS time limit, alternates never certify (fixed)

- **Report:** AKM Operations, 300,000 attachments, `adsTime` at most 300. Custom [perceived recoil, ADS time] certifies Max in about 5 s; its alternates are open after 100 s. Lowest Recoil with the limit stalls too, so Custom and the ADS tie-break are not the cause.
- **Cause:** the bound handles the loss and the limit separately. Some sliders trade recoil against ADS time (the stock position goes from 98 to 2 on the build below). The bound lets each slider take its best recoil, checks the limit apart, and never charges recoil for meeting it. Each pinned tuning then searches the slider combinations in between: 277 of 287 core-seconds.

| Build's parts (loss, perceived recoil) | Bound, no limit | Bound, 300 ms limit | True best, 300 ms limit | Gap |
|---|---:|---:|---:|---:|
| Max | 7.786 | 7.786 | 7.800 | 0.014 |
| Alternate 1 (10 s run) | 8.329 | 8.329 | 8.693 | 0.364 |
| Alternate 2 (10 s run) | 7.642 | 7.642 | 8.815 | 1.173 |

- **Why the alternates suffer:** Max's best sliders nearly meet the limit already. Alternates sit on it, and their higher cutoff keeps every layout whose bound is below them alive. In 10 s: 24,946 pins and 26.3 M tuning bounds, against 7,111 and 0.1 M for the whole solve without a limit.
- **Ruled out:** patches (without any it still stalls, 23.7 M tuning bounds), and one unlucky limit (280 to 400 ms all stay open at 10 s).
- **Fix** (proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-exact-shaving-products-coupled-targets-and-mult_a-lattices-2026-12-22)), AKM at 300 ms, all threads:

| Step | Max alone | With both alternates |
|---|---:|---:|
| Before | about 5.6 s (4.7 to 9.0) | open at 100 s |
| `restrict` tests only sliders that write a limit input, without computing the loss | 0.8 s | open at 12 s, 8 times the nodes |
| Weighted pairs: recoil + k × ADS time carried as one sum | 0.2 s | 1.7 s |
| Trading sliders first, split trades, position blocks | not measured | 1.6 s; tunings 13 to 0.3 core-s |

- **Also faster:** M4A1 Operations without a limit, about 0.8 to 0.36 s (position blocks).
- **A bug caught on the way:** the first version of the position blocks certified wrong M4A1 builds. The blocks were built before the joint kick sums were set. Comparing a request without limits against the control build showed it; the limited cases did not.
- **`--check-bound` false alarms:** it reported 110 `PIN` violations in 600 M4A1 samples, before this change too. It ignored that a plateau pin holds only on its plateau; it now applies the search's condition and reports 0.
- **Still open:** M4A1 Operations at 300 to 340 ms, far below its best build's ADS time (tunings with three trading sliders are deferred by the thousand; Max is not proven in 10 s), and Custom horizontal gun kick under an ADS limit (open before and after). [Fixed 2026-12-23](#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed).

## 2026-12-23: tight ADS limits and slow Balanced proofs (fixed)

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-tight-limits-and-price-shaving-2026-12-23).

**Custom horizontal gun kick under an ADS limit.** Every build ties at the lowest kick, so only price ranks them. Three causes: leaves walked 101^4 tied slider positions; the widened node bound sat just below the exact value, so ties stayed alive at any price; and the frontier took ties in arrival order. Now the leaf stops at the first valid tie, nodes carry the exact goal floor, and equal losses are searched cheapest first.

**M4A1 Operations.** Three to five sliders trade recoil or gun kick for ADS time. Six slices left the bound loose, 6,392 of 6,454 pins ran out of budget, and the real builds those tunings had found were thrown away, so the search had no good incumbent.

| Case (all threads, 10 s) | Before | After |
|---|---|---|
| Gun kick, AKM 300 and 340 ms, M4A1 320 ms | open | 0.01 s |
| M4A1 Operations 300 / 320 / 340 ms | open | 4.3 / 2.8 / 2.6 s |
| M4A1 Operations 280 ms | alternates open | Max certified, last alternate open (gap 0.5) |
| M4A1 Operations 260 ms | open | Max certified, alternates open (gaps 0.3, 0.9) |

- **Tried and dropped:** 64 slices on every node still alive. It removed about 10 % of the nodes and doubled the time.
- **Lost and recovered:** the first guard against two values rounding to one loss kept exact ties alive at any price, and the gate lost five Custom certificates (lowest fire rate). The least value is now taken exactly.
- **Gate:** 546 cases against the previous build: 469 identical, 28 newly certified, none different or lost.
- **Still open at 6 s:** gun kick followed by ADS time or perceived recoil, and muzzle velocity, under an ADS limit (M4A1, MP5; open before too).

**Balanced.** The bound paired the score of a full budget with the price of an empty one. Price shaving drops the prices that can no longer win and bounds the score again at the price left.

| Detonation, one thread, all phases | Before | After |
|---|---:|---:|
| AUG | 48.1 s | 0.75 s |
| M4A1 | 55.1 s | 44.3 s |
| CAR-15 | 20.7 s | 16.5 s |
| SCAR-H | 18.2 s | 14.0 s |
| MCX LT | 15.9 s | 15.1 s |
| K416 | 13.2 s | 10.2 s |

All certificates are identical.

## 2026-12-25: tight ADS limits under recovery (open)

`verify_rust` flags AKM Operations with ADS at most 300 ms: search 1.3 s to 41 s, still certified with identical replays. Max certifies within 12 s; the alternates take the rest.

- **Cause:** [recovery in the pattern](../optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24). Without it in the model the case ends in 1 s; without the steeper kick it stays slow. The fire rate is decided second, and at each depth checked the bound is as close to the build's loss as before. The Silent Suppressor's builds (loss 9.99 to 8.39) now compete with the best ones, so their whole family has to be ruled out.
- **Spread** (Operations with alternates, ADS at 90% of stock, 6 s cap, 9 weapons; "before" is the model without recovery and the steeper kick): ASh-12 ends at once both ways. AKM (1.7 s) and MDR (3 s) ended before and are open now. AK12, G3, CAR-15 and MCX-LT were open before too, now with larger or unknown gaps. PTR-32 and KC17 are open now; their "before" runs gave no result.
- **Kick fade makes it worse** (later the same day, [score](../optimization/recoil_generator.md#kick-fade-2026-12-25)): the same request is open after 75 s, Max included (gap 0.34; alternates 0.54 and 0.62). Suppressed builds gain again. The benchmark case therefore stopped certifying.
- **Sweeps and benchmarks now forbid the Silent Suppressor** (user, 2026-12-25; `SHARED_SUPPRESSORS`), and the page excludes fire-rate parts by default. Then the AKM request certifies in 0.7 s.
- **The slowdown is still there, inside the suppressed builds.** With the suppressor locked, AKM at 300 ms is open after 25 s (Max gap 0.26) and M4A1 at 320 ms leaves its alternates open. Without an ADS limit six locked weapons certify in under 0.2 s (AKM, M4A1, CI-19, M250, PTR-32, MP5). AKM locked at 300 ms by weights: pattern only 0.1 s, kick only 0.2 s, shake only 1.1 s, pattern and shake without kick 11.7 s, all three open. So the kick is not the cause alone; the trade between pattern and shake under the limit is what the bound misses.
- **QJB201 benchmark (Detonation, 50/50 pattern and kick), 0.16 to 2.0 s:** the kick fade times the choice of fire rate. Median of 3, suppressor forbidden: 2.1 s; without the fade 0.5 s; with the gas blocks and feed kit forbidden too, 0.1 s with or without the fade. While the fire rate is undecided, the bound takes the slowest schedule for the kick. Still certified.
- **Not affected:** 42 default solves (Operations, no limit) all certify, with and without the fade.

## 2026-12-26: two-sided bands, shared curves

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-shared-curves-and-curve-values-2026-12-26). Cases: the 18 M4A1 Operations ±5% band cases of 2026-12-22 on the current game data; requests and model in `.scratch/recoil-isolation/band-20261226`, runner `.scratch/recoil-isolation/bandrun.sh`.

**Where it stood:** 7 of 18 certified before this change. The six with a constant objective or fire rate had been closed by the exact goal floor of 2026-12-23.

**Cause.** One Stability curve scales vertical and horizontal shake, and one Control curve both pattern axes and both kick targets. The box linked their Mult_A sums but not their Mult_C products, so a band on horizontal shake never reached vertical shake.

**Fixes:** *shared curves* carry the ratio of the two products, in which the curve cancels. *Curve values* test each integer value of a main against every target it scales, so a bound no longer sits between two reachable values.

| Case (one run each) | Gap before (10 s) | Gap after (7 to 8 s) |
|---|---|---|
| Shake V lower | no build | 1.2e-12 |
| Shake H lower | no build | 1.2e-12 |
| Shake V higher | 17.6 | 1.14 |
| Shake H higher | 17.6 | 0.52 |
| Pattern H lower | 21.3 (loss 95.00) | 2.67 (loss 83.34) |
| Pattern V lower | 2.45 | 0.24 |
| Kick V lower, kick H lower | 0.03 | 0.03 |
| Kick V higher, kick H higher | 14.4 | 14.3 |
| Pattern V higher | 45.7 | 35.0 |
| Seven certified cases | certified, 1.6 to 3.1 s in all | certified, same loss and price; search 0.04 to 1.1 s |

**Still open (11 cases, none newly certified):**
- *Shake lower:* exact ties. The bound sits 1.2e-12 below the best loss, and only a pinned node can prune a tie; the open stability parts prevent the pin.
- *Kick higher, pattern V higher:* time goes to tunings under about 18 limits (227 of 240 core-s on pattern V higher before this change).
- *Kick lower:* the gap of 0.03 did not move, so the undecided Control value was not its cause.

**Gate:** `verify_rust` 25/25, every benchmark certificate identical. `diff_rust` against `ff0dd0d`, benchmark weapons × Detonation and Operations at the default weights, unlimited and with ADS time −4%, vertical shake −10% or vertical −5%, 6 s cap: 104 cases, 95 identical, 8 open in both, 1 lost at the cutoff, 0 different; wall time ×0.96. The lost case (M4A1 Operations, ADS −4%) certified in all four solo reruns, and on one thread both builds take exactly 362,956 nodes, so it was thread timing. The sampled bound check (`tests/rust_bounds.mjs --band`, ±20%, Operations, 8 to 60 builds a check) found 0 violations on all 68 weapons for shake and pattern, and on 59 for kick; 8 have no random-kick value, and on 1 too few random builds met the band. Full ±5% searches were run on M4A1 only.

## 2026-12-26 (later): exact shake values and tied tails

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-goal-values-and-fixed-tails-2026-12-26). Same 18 cases, 8 s.

- *Shake ties.* No slider writes camera shake, so a build's shake is one of a short list of exact values. Raising each node's bound to the next value on the list lets equal builds fall to the price.
- *Tied tails in kick.* Random and spring kick move as one factor, so the second entry is fixed with the first. The leaf still walked every tuning of the limit controls (1.2M in 7 s), each looking 1e-14 better. It now takes the first that meets the limits.

| Case | Before | After |
|---|---|---|
| Shake V / H lower | open, gap 1.2e-12 | certified 1.4 s |
| Shake V / H higher | open, gaps 1.14 / 0.52 | certified 2.3 / 2.4 s |
| Kick V / H lower | best 95.023 | best 95.013, open |
| Kick V / H higher | best 95.0016 / 95.0349 | best 95.0016, open |
| M4A1 Operations, vertical shake lower, no limits | 8.8 s, 9.2M nodes | 0.03 s, 20k nodes, same certificate |

**11 of 18 certify. Still open:**
- *Kick lower (2):* sliders reach values densely above the 0.95 floor, so almost every part combination can come within the gap of 0.02.
- *Kick higher (2), pattern V higher:* pins and leaves cannot find or refute a tuning that meets about 18 limits (deferred pins hold the bound at 80.7 and 44.7). Needs a joint feasibility test over the sliders.
- *Pattern lower (2):* the time goes to node bounds with loss slots open (gaps 0.24 and 2.67).

**Gate:** `verify_rust` 25/25, benchmark certificates identical; the WASM build equals native. `diff_rust` on the Custom grid against `97aab76` (M4A1, AKM, MP5, CI-19, Detonation and Operations, unlimited and ADS time −4%, 4 s cap): 272 cases, 206 identical, 5 new, 58 open in both, 2 errors in both (no baseline to set the limit from), 1 lost, 0 different. The lost case (CI-19, fire rate then ADS time) certifies in 0.3 to 2.0 s alone with the same certificate, and takes 1,815,923 nodes in both builds on one thread.

## 2026-12-26: the open slowdowns, six causes

Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-lasers-and-writes-that-change-nothing-2026-12-26). Every slow case in TODO.md was run again on `a724009` first. One was already fast: AKM at 300 ms with the Silent Suppressor allowed (0.04 s) or locked (1 s), and `ff0dd0d` was too. The likely reason is that the kick's steeper term was removed that day (not tested).

| Cause | Fix | Case |
|---|---|---|
| A locked slot counted as possibly empty until it was decided, 16th (bound 22.5 to 26.6) | Locked slots are decided first | SG552 Warfare |
| An open firing schedule counts as the slowest one; the gas block was decided 9th (bound 1.6 to 5.3) | Slots that change a schedule the score reads come next | QJB 201 |
| Lasers added up over the rail slots; the game keeps the strongest | The bound keeps the strongest | Tight ADS limits |
| An open rail slot counted a point of Control, of Handling and of Stability; a panel gives one of them | The box carries their sums and is split on them, under limits only | M4A1, 260 to 320 ms |
| Nearly every part writes velocity +0%, so each counted as an input: 160,000 goal floors in 5 s | Writes that change nothing are left out | Muzzle velocity |
| A proposal walked every slider position tied on whole-millisecond ADS time (4 s each) | It stops at the first tie | Gun kick, then ADS time |

| Case | Before | After |
|---|---|---|
| SG552 Warfare, WASM | 432.7 s (user's run) | 1.8 s |
| QJB 201 Detonation 40/20/40 and default, one thread | open at 50 s | 0.6 and 0.7 s |
| QJB 201 Detonation 50/50, one thread | 18 s | 0.9 s |
| AKM 300 ms, suppressor locked | 1.0 s | 0.16 s |
| M4A1 muzzle velocity, ADS 320 ms | open | 0.01 s |
| M4A1 gun kick then ADS time, ADS 320 ms | open | 0.3 s |
| M4A1 260 / 270 / 280 ms | open / open / 5 s | 9 / 5 / 4 s |
| M4A1 320 ms, suppressor locked | open | 11 s |
| MP5 gun kick then perceived recoil, ADS 230 ms | open | open |

**Why WASM was 90 times slower:** it is one thread against 24, and about twice as slow per node. Nothing else.

**Two lessons.**
- The rail sums were first tried before the laser fix, looked useless and were dropped. The lasers' +64 handling hid them; tried again afterwards they closed four cases. Without a limit they changed no node count and cost up to twice the time, so they stay off there.
- The first laser rule replaced the old one and lost 11 Custom certificates (highest ADS movement speed): it forgot that a laser's bonus comes with its own penalty. The box now takes the tighter of the two rules (CI-19 0.52 to 0.09 s).

**Tried and dropped:** the finer split trades for perceived recoil as a second priority (MP5): still open at 12 s.

**Still open:** MP5 gun kick then perceived recoil. Every build ties on the first entry, 120,000 pins in 12 s are tuned, and the perceived recoil of a tuning is bounded about 1.5 below what it can reach.

**Checks:** `verify_rust` 25/25. `diff_rust` against `a724009`: four weight sets with ADS limits, 156 cases, 8 new, 0 lost, 0 different; Custom grid on four weapons, 272 cases, 17 new, 0 different, 1 lost at the 4 s cutoff that both builds certify alone in 1.6 s. Sampled bounds under an ADS limit at stock: 0 violations on all 69 weapons; a copy with the rail sums one point too tight fails on all 69.

## 2026-12-26: the site's 30 seconds

Low Recoil in Operations on the site (WebAssembly, one thread, 30 s): 3 of 8 test weapons certified Quick and both alternates. Proofs: [pruning_proofs.md](../optimization/pruning_proofs.md#rust-solver-slider-ends-and-the-recoil-cap-2026-12-26).

**Cause.** 85 to 97% of the time went to pinned tunings, and nearly all of that to `restrict`, which tested all of about 101 positions of every limited slider, up to 8 passes, for a hull that only needs the outermost two. Splitting the work over browser workers would have shared that waste out, so it was not built.

| Fix | Effect |
|---|---|
| `restrict` cuts from the slider ends, block by block | Bounds per proof 20 times fewer, same nodes (CI-19 2.1M to 0.1M) |
| Tables built once, not again for the decision order; positions compared by bits, not text | WebAssembly setup 2.7 to 0.65 s (M4A1), 4.6 to 1.3 s (K416); it runs twice per search, outside the 30 s |
| Fields a part never writes are skipped | About 10 to 15% in WebAssembly |
| The recoil cap is a cutoff before any build is found | CI-19 8% fewer bounds, others none |
| The last bisection step tests the promised 2%, not the midpoint | CI-19 0.9 s |

That certified 50 of 69 weapons. On the other 19 a second round, 14 s native on one thread:

| Cause | Fix | Effect |
|---|---|---|
| Bisection steps stopped at their 20% time share: 3 to 13 of about 19 per weapon proved nothing | Every step tests the promised 2%; `quicken` first takes the found build as far as swaps and retuning go | At most 3 steps out of time |
| The alternates' least recoil ran on tables built for limits it does not have, so every part that writes ADS time was tuned | Its own `Bounder` without them | Under 0.5 s on M4A1 and G3, was over 2.3 s unfinished |
| Less recoil at the final pace, which is not claimed, could take all the time left | 5% of it | Time goes to the alternates |
| `restrict` ignored the recoil cap | Positions must leave room for it too | Half the tuning bounds on many proofs, about 4% less time |

| `bench_wasm.mjs`, four at once | Before | After |
|---|---|---|
| AKM, MP5 | all certified, 18.8 and 14.1 s | all certified, 3.8 and 3.3 s |
| K416 | all certified, 25.1 s | all certified, 16.9 s |
| CI-19, RM277, QCQ171 | Best found, about 30 s | all certified, 16.7, 9.7 and 14.2 s |
| M4A1, AK-12 | Best found | Quick certified, alternates Best found |
| All 69 weapons | not run | 50 all certified, 65 Quick certified; median 11.7 s |

After the second round: 66 of 69 certify every result, 68 Quick, median 6.0 s. M4A1 25.8 s, AK-12 19.7 s, CI-19 and K416 12.3 s, RM277 7.2 s, QCQ171 7.0 s, AKM 3.4 s, MP5 2.4 s.

**The benchmark was wrong too.** Windows moved the windowless Node process to the efficiency cores after about 3 s: the same proof took 2.1, then 3.6 s. `bench_wasm.mjs` now runs above normal priority (1.9 s every time). Both columns use that; a slower computer than this one certifies fewer weapons.

**Tried and dropped:** whole-program optimization and WebAssembly SIMD (3% together).

**The last three** (M249, .357 Revolver, QBZ95-1), native, one thread:

| Cause | Fix | Effect |
|---|---|---|
| The barrel's subtree was decided as one choice, so every mix of patches and lasers was bounded | Off by default | .357 second alternate 38 to 2 s (last proof 980k to 955 nodes); VSS 10 to 3 s, AS Val 3.9 to 0.7 s; no weapon slower |
| Builds that tie on recoil were tuned in full, blind to the best build so far | Tunings and nodes are dropped by loss, handling and price together | .357 first alternate's least recoil 8.8 to 1.6 s |
| Each quick step restarted at the root | The next step continues with the open nodes | M4A1 16.4 to 13.1 s, CAR-15 17.4 to 13.0 s, M249 21.5 to 18.1 s |
| The first alternate got half of the time, though the second cannot be certified without it | 80% | M249 certifies |

Result on the site: 68 of 69 weapons certify every result and all 69 Quick, median 4.4 s. M249 28.8 s, .357 13.6 s, M4A1 19.8 s, AK-12 16.4 s.

**QBZ95-1's alternates** needed about 31 s native; fixed [below](#2026-12-26-later-sliders-of-a-partial-build).

**Tried and dropped:** deciding by influence alone, without the parts that tell alternates apart first: the alternates' least recoil went from 0.1 to 4.8 s (QBZ95-1) and past its time (M249).

**Checks:** `verify_rust` 25/25, certificates identical. `diff_rust` against `18a6174`: 392 cases, 4 new, 0 lost, 0 different, wall time about ×0.55. Sampled bounds under an ADS limit at stock: 69 of 69 weapons pass. Both ran before the second round, which only changes searches with a recoil cap. After it: `verify_rust` 25/25 again, and the quick requests of all 69 weapons against `18a6174` (12 s, 5 threads): neither solver found a build the other had proven impossible; 68 fully certified, was 32. After the last round, the same two checks again (69 fully certified), and `diff_rust` against `418ef43`: 416 cases, 6 new, 0 lost, 0 different.

## 2026-12-26 (later): sliders of a partial build

**Report:** QBZ95-1 left both alternates Best found in the site's 30 s.

**Cause.** In its last Quick proof only 144 nodes were left once the main parts were chosen, but they fanned out through sights, patches and rail parts to 173,000. All 19,446 pinned tunings in that proof ended the same way: no slider setting meets the limits and the cap. The sliders of the main parts already ruled each other out. The node bound cannot see that, because it takes every slider at its whole range at once.

**Fix.** Before a node is expanded, the sliders of its mounted parts are set one by one with the open slots kept as a box (`tune::refuted`; replaced on 2026-12-27 [below](#2026-12-27-priced-trade-offs)).

| QBZ95-1, native, one thread | Before | After |
|---|---|---|
| Nodes, Quick's last proof | 173,000 | 8,300 |
| Nodes, alternate 1's last proof | 448,000 | 1,600 |
| Quick and alternates | about 36 s | 7.8 s |

Checked on every node it slowed M4A1, K416 and M249, where it seldom refutes: M4A1 and K416 lost certificates. So the last surviving setting is tried first, and a depth where under a third of the checks refute is only sampled.

| Quick and alternates, native, one thread | Before | After |
|---|---|---|
| Vityaz | 22.5 s | 9.8 s |
| AK-12 | 12.5 s | 8.0 s |
| G3 | 8.6 s | 6.3 s |
| M249 | 15.2 s | 13.1 s |
| CAR-15 | 11.8 s | 12.0 s |
| M4A1 | 12.2 s | 12.8 s |
| CI-19 | 7.9 s | 9.0 s |
| K416 | 4.6 s | 7.0 s |

**On the site:** all 69 weapons certify every result (was 68), median 4.9 s (was 4.4 s). QBZ95-1 13 s. M249 alone takes 30 s with preparation (34 s with the solver before this change, same conditions): the least room of all.

**Still a trade:** the easy weapons pay for checks that find nothing, and the constants were chosen on 6 to 11 hard weapons. The TODO item on a universal bound is the way out.

**Checks:** `verify_rust` 25/25. `diff_rust` against `c2a60d7`: Quick on all 69 weapons, 156 cases with ADS limits and 221 Custom cases, 0 lost, 0 different (one case in each of the last two missed its cutoff under load and was identical alone). Wall time ×1.07, ×0.97 and ×1.00. Sampled bounds under an ADS limit: 69 of 69 weapons pass, and a copy that forgets the open slots fails.

## 2026-12-27: priced trade-offs

**Cause.** The node bound takes each stat's best on its own, so one slider counts as both low recoil and fast ADS. The partial slider check of 2026-12-26 patched one form of this, and needed a budget and a sampling rule because it slowed M4A1, K416 and M249.

**Fix.** One bound sets recoil, the limits and the price against each other ([proof](../optimization/pruning_proofs.md#rust-solver-priced-trade-offs-2026-12-27)). It runs at every open node under a limit and before each new exact tuning. The slider check is removed.

| Site search, WebAssembly, one thread, four weapons at once | Before (`706e781`) | After |
|---|---|---|
| All 69 weapons | 420 s | 305 s |
| Worst (M249) | 26.8 s | 22.4 s |
| M4A1 | 20.3 s | 15.2 s |
| The 65 weapons the constants were not chosen on | 349 s | 249 s |

Three runs before and four after, within about 0.3% in total. Every weapon certifies everything. SR9 is the only one slower by more than 0.1 s (2.4 to 2.6 s). Five weapons return another Quick build or alternate; its aim value is equal or up to 0.07% lower (2% is allowed).

**What made it cheap:** the first version spent 50 s on four weapons, 83 to 95% of it in re-mixing the choices, which allocated on every step. Fixed arrays, one hull per main and round, and 8 rounds of 5 steps in place of 4 of 80 brought that to about 8 s.

**Bug found on the way:** a fixed margin for the chart's 5-decimal rounding dropped tied best builds at low recoil (MP5 under an ADS limit, a certified row 8 credits too dear). The allowance is now derived from the rounding.

**Tried and dropped** (ten weapons, one run each): the best build so far as the cap in place of the recoil cap, about 1%, for more code; the old slider check as a fallback, no effect. Deciding slots that switch others on first: 265 to 278 s over 69 weapons, native (AKS-74 1.8 to 11.1 s), though K416 gains 36% from slot 38 first.

**Checks:** `verify_rust` 24/24. `diff_rust` against `706e781`: limits 312 cases, custom goals 442, Quick 69: 2 new, 0 lost, 0 different. Custom goals under an ADS limit take about 4% longer. Sampled bounds: 69 of 69 weapons.

## 2026-12-27, later: ruled-out choices and the patch table

**Ruled-out choices.** The priced bound already prices every choice of every open slot. Choices it proves impossible are now dropped for the whole branch ([proof](../optimization/pruning_proofs.md#rust-solver-priced-trade-offs-2026-12-27)), so they are not tried again under another sight or patch. This is far cheaper than the conflict memory sized before, and has no constant.

**Patch table.** `Packages::new` compared every pair of patch combinations. On M249 (over 24,000 combinations) that took 2.8 s, twice per search. Twins that fill the same slots drop most combinations, so they are now checked first; the table is the same.

| Site search, WebAssembly, one thread, four weapons at once | Priced bound | With both |
|---|---|---|
| All 69 weapons | 307 s | 263 s |
| Worst (M249) | 22.5 s | 17.4 s |
| QBZ95-1 | 9.8 s | 5.7 s |
| Median | 3.0 s | 2.5 s |

One run each. Every weapon certifies everything, and none is slower by more than 0.2 s.

**Decision order per branch: tried, dropped.** Each node chose its next slot by measured progress.

| Rule | Result (native) |
|---|---|
| Try every open slot, score by recoil and priced slack | Proofs up to 8 times fewer nodes (M4A1 alternate 1: 62,900 to 7,300), but each trial costs about 150 µs: M4A1 11.5 to 15.8 s |
| Average progress per slot, or the parent's ranking | No gain in time |
| The bound's own prices, with trials only for slots that switch others | 69 weapons: 214 to 250 s. M700 10.6 to 7.4 s, but Thompson 3.1 to 24.2 s and M14 3.1 to 18.3 s |
| The same, leaving the fixed order only for a clear gain | At every margin some weapons lose what others win |

A cheaper trial (under about 30 µs) would reopen this.

**Checks:** `verify_rust` 24/24. Sampled bounds at every prefix: 69 of 69 weapons. `diff_rust` against `706e781`: Quick on 69 weapons, 156 cases with ADS limits and 442 Custom cases, 0 lost, 0 different (two missed their cutoff under load and were identical alone).

## 2026-12-27, last: which older rules the priced bound replaces

**None.** Each rule was switched off alone against `896d65b`. Each one still earns its place somewhere.

| Rule | Without it |
|---|---|
| Coupled pairs | M4A1 Operations at 320 and 260 ms ADS: 2.8 and 10.7 s to not certified in 30 s |
| Split trades | The same two cases: 2.8 to 11.4 s and 10.7 to 20.7 s |
| Shared curves | No effect on Quick or one-sided limits. M4A1 ±5% bands (4 threads, three at once): fire rate lower 1.2 to 10.4 s, gun kick H lower 0.4 to 6.2 s, and the shake lower bounds fall from 72 to 9 |
| Joint kick | Site search over 69 weapons 265.3 to 267.0 s, worst (M249) 17.4 to 17.7 s, all certified. 8 weapons over 0.2 s slower (MP7 2.3 to 2.9 s, G3 3.8 to 4.4 s), 2 faster |

Joint kick was measured with its code deleted (about 400 lines), the others with a switch. Its cost falls on searches without limits, where the priced bound does not run. One run each for the ADS cases, the bands and the site search; five weapons were repeated three times natively for joint kick, with the same result (MP7 +20%, M4A1 +0%).

**Lead: coupled pairs slow down Quick.** Without them Quick walks the same nodes in less time (native, one thread, medians of three): QBZ95-1 4.68 to 3.67 s, SG552 3.74 to 3.12 s, K416 5.36 to 4.69 s. Followed up in the next section.

## 2026-12-27, coupled pairs in Quick

**Cause.** Not the pairs themselves but what they switch on (QBZ95-1, 3.9 s of search). They add the limited inputs, such as ADS time, to the shaving list: 0.70 s of searching for cut points by 12 halvings. The shaved box then sets off split trades: 0.49 s of slicing boxes, mostly ones that slicing cannot rule out.

**Fixes** ([proofs](../optimization/pruning_proofs.md#rust-solver-exact-shaving-products-coupled-targets-and-mult_a-lattices-2026-12-22)). The cut point is interpolated in place of halving. Slicing stops when one point on the trade already scores within the target: 251,000 slices became 89,000 on QBZ95-1.

| Site search, WebAssembly, one thread, four weapons at once | Before (`896d65b`, two runs) | After (one run) |
|---|---|---|
| All 69 weapons | 264.3 and 265.3 s | 253.0 s |
| Worst (M249) | 17.3 and 17.4 s | 17.3 s |
| M700 | 13.0 s | 11.1 s |
| QBZ95-1 | 5.7 s | 5.2 s |

21 weapons are over 0.2 s faster and none is over 0.1 s slower. One result changed: S12K's second alternate aims in 621 ms, not 622. M4A1 Operations at 320 and 260 ms ADS: medians of three 3.4 to 2.8 s and 10.2 to 9.8 s.

**Tried, dropped: no pairs under a recoil cap.** 8% less in total on the old code (222 to 203 s, native), but it trades weapons. On the new code, medians of three: QBZ95-1 3.9 to 3.6 s, but AUG 2.1 to 3.2 s, S12K 1.6 to 3.0 s and AK-12 3.7 to 4.3 s.

**Checks:** `verify_rust` 27/27. Sampled bounds under an ADS and an aim limit: 69 of 69 weapons each. `diff_rust` against `896d65b`: Quick on 69 weapons and 312 cases with and without ADS limits, 0 lost, 0 different; 442 Custom cases with and without ADS limits, 1 new, 0 lost, 0 different.

## 2026-12-27, a simpler joint kick

Removing joint kick slows searches without limits ([above](#2026-12-27-last-which-older-rules-the-priced-bound-replaces)). Can something simpler do its work?

**Kept: the same bound, rewritten** ([proof](../optimization/pruning_proofs.md#rust-joint-kick-bound-2026-12-07), `kick.rs`). Its weights and entropies were the tangent plane of ln(kick) at the stock gun, which takes a few lines. 367 lines became 152, and each part carries 3 numbers in place of 8.

| 69 weapons | Before | After |
|---|---|---|
| Nodes in steps without limits (native) | 1,849,268 | 1,849,354 |
| Site search, WebAssembly | 252.6 s | 251.8 s |
| Worst (M249) | 17.3 s | 17.3 s |

One run each. No weapon is over 0.1 s slower.

**Tried, dropped** (Quick, native, one thread; nodes in steps without limits):

| Idea | MP5 | G3 | CAR-15 | Verdict |
|---|---|---|---|---|
| Joint kick | 7k | 37k | 161k | |
| None | 58k | 86k | 195k | |
| The priced bound in its place, with the best build so far as the cap | 58k | 80k | 133k | Best-first search finds a good build last, so the cap comes too late |
| One number per part for the whole loss, priced once at the root | 58k | 86k | 195k | Nothing conflicts at the root; the trades appear deeper |
| A curve trade for each input that a main scales (pattern, shake, kick) | 27k | 67k | 184k | Pattern and shake add nothing; kick needs all six inputs linked |
| Joint kick and the priced bound with that cap | | | 99k | 24% fewer nodes over 69 weapons, but no time saved |

**Checks:** `verify_rust` 27/27. `diff_rust` against `3a13397`: Quick on 69 weapons and 234 cases (default, kick only and pattern + kick, three modes, with and without an ADS limit), 0 lost, 0 different. The site search returns the same builds on all 69 weapons. Sampled bounds: 69 of 69 weapons; a copy with the bound 10% too high fails with 252 violations on M4A1 and 403 on MP5.

## 2026-12-30: All-Round slower with the new recoil score

**Report:** with the steady kick counted as climb and sideways weight 6, All-Round took 279 s for 140 searches against 246 s for the live site (one thread each, side by side). Most slowed, all Detonation: CAR-15 6.1 to 14.1 s, AK-12 10.7 to 16.5 s, M249 1.8 to 5.6 s, M4A1 21.0 to 25.1 s.

**Cause:** more builds nearly tie; no bound got clearly looser. Goals well below the best (0.6 to 0.9 of it) take about as many nodes as before; the last few percent take 1.3 to 5 times as many. Each part of the score adds to it (thousand nodes, medians without the climb limit):

| Gun | Old score | Sideways 6 alone | Steady kick alone | Both |
|---|---|---|---|---|
| CAR-15 | 21 | 24 | 33 | 47 |
| AK-12 | 24 | 45 | 58 | 58 |
| M249 | 5 | 9 | 10 | 18 |

CAR-15's Max is no slower than before. The extra time is Balanced: several prices are now almost equally good, and each must be ruled out.

**Fix, in part:** Min and Balanced started from nothing. Each looked for a first build again and tried goals that Max had already ruled out. They now start from Max's findings (`pruning_proofs.md`, "What Max hands on"). On 18 guns 509 to 472 thousand nodes; CAR-15 47 to 38, K416 53 to 44, M249 21 to 25. Time: 279 to 271 s; CAR-15 14.1 to 13.0 s.

**Tried without gain:** a high corner for products of three factors; the exact least recoil, or a short search for it, as the floor (up to 3 times the nodes); only a rough first build before the search for every price (M4A1 142 to 220 thousand); a short search for better builds before that proof (no change). A 5% claim for Balanced instead of 3% saves about 6%, not worth a weaker claim. The slot order does not change with the steady kick.

## 2026-12-30, later: a rare wrong certificate on many threads (fixed)

**Report:** `tests/quick_build.mjs` failed once: MP5 Operations, Low Recoil, Alternate 1 was certified at pace 150.007 while a build at 147.013 fits, 2.04% faster against a claim of 2%. Under load 4 of 188 runs did so, also with the solver from before that day's changes.

**Cause:** a search that ends at its first row (`Request::first`) must leave every other branch open, because the next question is tighter than that row. When another thread found the row, `time_up` took it up through `sync` but did not say that the search was over. The thread went on, judged its node against the new row and dropped it (`settle`). The next question then never saw that branch.

**Fix:** `time_up` also answers for a search that is done, and `settle` keeps every node of one. Counted in the search itself over 20 runs on four guns: 66 branches dropped before, none after. The MP5 case: 0 of 189 runs.

**Kept caught:** `another_threads_row_drops_no_branch` (`search.rs`, run by `verify_rust.mjs`) hands a search another thread's row and a worse branch; it fails with either half of the fix taken out.

**Reach:** native runs with several threads. One thread takes up nobody else's rows, and dropped none in 20 runs, so the site was never affected.

## 2027-01-02: one allowance for twin layouts, not for their slider split (fixed)

**Report:** Auto budget on the G3 with its Platform Marksman Barrel Combo took 30 s, 29 s of it in one goal question with 28 nodes and 5.5 million tuning bounds.

**Cause:** five layouts of the same parts, one rail part on another slot, lie at the edge of the goal. Such twins share what their tunings have spent (`classes`), so each got four times the last one's budget. `split_sliders`, tried first, read only the layout's own first 8,000 bounds: 100 tests every time, spent with about 10 pieces left.

**Not the cause:** the goal asked. Every goal between the two that got stuck took 5 to 10 million bounds.

**Fix:** the split reads the shared amount too, and `SPLIT_SHARE` went from 80 to 10 bounds a test. No rule changed, only how long a sound test may run.

| | Before | After |
|---|---:|---:|
| G3 combo, tuning bounds | 5,558,837 | 110,367 |
| G3 combo, one thread | 30.4 s | 7.1 s |
| 128 Auto budget questions, G cycles | 715.6 | 663.9 |
| 253 All-Round questions with a budget, G cycles against the live solver | 661.6 | 661.3 |

**Kept caught:** the G3 check in `tests/auto_budget.mjs`.

## 2027-01-02: M4A1 with pattern only, without end (fixed)

Found by `verify_rust` on the way back to the scoring of 2026-12-29: the benchmark case "M4A1 pattern only" stood at a gap of 0.00003 for over 7 minutes, with 0.2 s for each tuning of the decided parts.

- **Cause:** the scoring of 2026-12-30 counts the steady upward kick in a chart pattern, so `recoil_targets` and the pattern cap read the kick's targets. The restored scoring does not, but the solver still listed them. Tunings that change only an unread target tie in every bound and are listed one by one (the fault of 2026-12-07 again).
- **Fix:** `steady_kick` in `bounds.rs`: these targets are read only when a model has a steady kick in its pattern (`v.climb`).
- **After:** 1.4 s on one core, 100,823 nodes, the same as the solver of 2026-12-29. Any search with the kick weight at 0 was open to it; the default weights read the kick anyway.

## 2027-01-02: Auto budget, M16A4 slow and RM277 never done (fixed)

Report: the M16A4 takes 33 s with Auto budget in All-Round, Operations. That was the native solver with the fire-rate parts that the site leaves out; the site itself took 26 s. Running every gun with Auto budget (`bench_wasm.mjs --all-round --auto`, new) also showed the RM277 open at 30 s, on the released solver too. Two causes:

- **Shares of parts (M16A4, K416, M4A1, SVCH).** With over 100 price levels left, the priced bound could buy 40% of one barrel and 60% of another, so hopeless nodes looked good. Now the money left is cut into 24 levels, prices rounded down, and only whole parts are bought (`ROUGH_LEVELS`). Finer steps save more nodes but cost more each: at 128 the M16A4 took twice as long.
- **Tunings at the edge (RM277).** 60 of 65 s went to 348 tunings in the search for the cheapest Min: layouts right at the recoil limit, most of which have no tuning that fits. All-Round's own questions cut the slider ranges first (`Priced::split`); this search did not. Now it does, from a layout's second tuning on. Before the first one it gained nothing more.

| WebAssembly, one thread, Auto budget | Before | After |
|---|---|---|
| RM277 | open at 30 s | 16.4 s |
| M16A4 | 26.1 s | 19.5 s |
| K416 | 17.4 s | 13.2 s |
| M4A1 | 16.1 s | 12.1 s |
| SVCH | 16.4 s | 15.2 s |

Tried and dropped: the whole-part table only in the last round (most of the gain lost), and best-first order in the search for the cheapest Min (M16A4 19.5 to 22.8 s).

**Kept caught:** the RM277 check in `tests/auto_budget.mjs`, and the standing baseline of `bench_wasm.mjs --all-round --auto`.
