# Accelerated sweep stalls: AKM and ASh-12 (2026-12-06)

The first all-mode Accelerated sweep (`.scratch/arsenal-accel-20261206-170632`, schema 5, default recoil weights 0.4/0.2/0.4) was cancelled after 3 certified and 8 skipped cases.

## Cause 1: the chart bound ignored which ADS profile a layout uses (fixed)

- **AKM Detonation:** Max was open after 5.3 h at gap 3.38. Long stretches went by with the node count frozen.
- **ASh-12 Detonation:** from 80 s to 280 s no counter moved (11,937 nodes, 24 workers active).

`ACCEL_PROFILE=1` on ASh-12 put 719.6 of 720 worker-seconds in pinned tunings. `ACCEL_TRACE_TUNE=1` showed single layouts taking 11.9 s to tune: 5 controls × 101 positions, 512k bound evaluations and 440k exact loss leaves. With every loss control fixed, the tuning bound sat a mean 4.43 (max 5.0) below the exact loss. At full points the gap was either about 1e-13 or 3.9–5.3. The chart bound took the least over both reachable ADS profiles (pattern floor 4.47 vs 5.78 at the same H and V), so layouts on the higher profile were bounded by the other profile's chart. Fix and proof: [pruning_proofs.md](../optimization/pruning_proofs.md#accelerated-solver-the-boxs-ads-recoil-profile-2026-12-06).

| Case | Before | After |
|---|---|---|
| ASh-12 bd, 50/50 weights | open at 120 s, gap 3.39 | certified, 0.06 s search |
| ASh-12 bd, sweep weights | open at 280 s, gap 2.71 | certified, 0.09 s search |
| AKM bd, 50/50 weights | not run | certified, 0.12 s search |
| AKM bd, sweep weights | open at 5.3 h, gap 3.38 | certified, 0.28 s search; equals Node's 2026-12-03 certificate |
| Benchmarks (8 cases) | — | certificates and node counts identical |

## Cause 2: per-case oracle startup (fixed 2026-12-07)

Each sweep case runs `tests/exact_ordinary_native_oracle.mjs`, which verifies every brute-force fixture before its one catalog case. SG 552 took 173 s of wall time for a 0.97 s solve, so a 204-case sweep would spend about 10 hours on startup. A 30-second skip rule therefore skipped SG 552, K416, M16A4, AUG, M4A1 and AK-12 before they printed a progress line, and those skips say nothing about the solver. Fixed: `run_sweep.py run` now verifies the fixtures once per sweep (with `--accelerated` for Accelerated sweeps; result in `fixtures.json` and `fixtures.log`), and each case passes `--skip-fixtures`. The same SG 552 case then took 1.5 s instead of 173 s.

The next run also found a front-door bug: Warfare replays priced the build with the Operations table (`cost js=320554 rust=null`), so AKM Warfare failed. Warfare cost is now null in `tools/accelerated_solve.mjs`, as in `builder_model` and the Coordinate cross-check.

Evidence: sweep logs `18010000006-bd-1.log` and `18010000012-bd-1.log` in the sweep directory.

## 2026-12-07 sweep: trigger patterns and a Warfare refusal

`.scratch/arsenal-accel-20261207-000203` (fixtures once per sweep; from case 44, 4 cases at once with 6 threads each; skip after 60 s of solve). Cancelled after 85 certified, 20 skipped and 1 failed.
- **Skips (fixed):** all 20 were trigger-pattern weapons: burst M16A4 and MK4, and single-trigger shotguns, marksman rifles, snipers and the .357. Most sat at gap 0 with nothing left to prune. The box evaluator had no trigger-pattern bound (−∞), so the search was close to exhaustive.
- **Failure (fixed):** ASh-12 Warfare was refused as "a non-integer or non-additive write to a curve-mapped main attribute". ASh-12 itself runs in every mode, and its Detonation and Operations cases certified. The cause was one operation that only its Warfare effect set has: a `Set` of main attribute 5 to 56. Five other weapons have the same kind of Warfare operation and would have been refused the same way: M7 (4 and 5), K437 (5), Vector (4), SR-3M (5) and M14 (5).
- **Not real failures:** four Operations cases that showed "failed" were the cases running at cancellation (exit −1).

Fixes and evidence: [pruning_proofs.md](../optimization/pruning_proofs.md#accelerated-solver-trigger-patterns-and-weapon-level-main-sets-2026-12-07).

## 2026-12-07: sweep start-up and queue gaps

- **Fixture step 340 s → 65 s.**
  - **Cause:** one fixture (CI-19 patch packages, 1,736 layouts, 544,600 builds) took 280 s. That was almost all in the oracle's brute-force reference, enumerated three times: once per Accelerated weight set and once for Exact ordinary.
  - **Fix in `tests/exact_ordinary_native_oracle.mjs`:** each build's weight-free part (fold, raw components, stats, detailed values) is computed once per pack and request, then weighted per pass. Each layout's resolved build, mount checks and tuning grids are shared by its tunings, and `tuneGrid` computes each control's positions once.
  - **Checks:** the fixture report is identical apart from timings. Every fixture's build compared equal before and after scoring (608,828 builds), and the Node-only and `--accelerated-only` oracles pass. The CI-19 fixture now takes 34 s. Each fixture's time is `fixture_ms` in the report.
- **Queue gaps.** Most Accelerated cases take 1–3 s, but `run_sweep.py` refilled slots on a 2 s tick, so one case started every 2–4 s. It now polls every 0.1 s, and Accelerated sweeps default to 4 cases at once with a quarter of the logical CPUs each (results do not depend on the thread count).

## 2026-12-07: stall at a pattern weight of exactly 0 (fixed)

**Report.** M4A1 with weights `{pattern: 0, camera: 0, kick: 1}` in Detonation and Operations stopped at about 7,000 nodes with no incumbent. All workers stayed busy (about 15 cores), so it was not a deadlock. A pattern weight of 1e-6 certified in 0.2–2.8 s.
- **Cause:** `Evaluator::core_loss_targets` always counted the pattern's H and V, and the kick terms, as loss targets, whatever their weight. With the pattern unweighted, the pattern-only tuning controls stayed in each core's pinned tuning but could not change any bound. They tied, nothing pruned, and each pinned tuning ran out of budget, was deferred and retried with 4× the budget without end.
- **Fix:** a zero-weight term reads no targets, as camera already did. A pattern cap still reads H and V, and stat limits still add their own reads.

**Evidence.**
- **M4A1 Detonation, kick only:** certified in 190 ms. All three categories match the JS Exact ordinary proof (`.scratch/kick-extremes/min_result.json`) exactly in cost, loss and Handling.
- **M4A1 Operations, budget 1e9:** certified in 228 ms, with the same costs as the 1e-6 run.
- **Oracle:** now also brute-forces every fixture at kick-only weights and passes. Its fixtures are too small to stall, so `tests/accelerated_interface.mjs` adds check 6, M4A1 Detonation kick only within 30 s. It fails on the pre-fix binary and passes now.
- **Unchanged:** `cargo test` and all 8 benchmark certificates.

**Camera only (fixed, then sped up).** M4A1 `{0, 1, 0}` did not certify in 60 s. Unread terms kept nodes from pinning, so camera ties never reached the Handling tiebreak. There were three causes:
- **Schedule:** a known firing schedule was required even with the pattern unread.
- **Decision order:** a zero-influence group that can only worsen camera was decided last.
- **Saturation:** stability past the curve's clamp left every patch combination at the same camera, yet the open patches blocked pinning.

The fixes and their proofs are in [pruning_proofs.md](../optimization/pruning_proofs.md#accelerated-solver-unread-terms-and-flat-main-attribute-mappings-2026-12-07). Max now certifies at 6.8 M nodes in 10.6 s; the certificates are unchanged from the 40 s run.

**Still open:** nodes whose stability range straddles the clamp are neither flat nor prunable. A bound that splits the range at the plateau would need the plateau's exact loss.

## 2026-12-14: 20-shot recoil span limits never cut (fixed)

- **Report:** SKS Detonation with Holographic Sight, SKS Advanced Handguard and Silent Suppressor locked, limits `vertical` 8 and `adsTime` 300. Accelerated hit the 300 s limit (and a 1000 s run) without finding a build. Node Exact ordinary proved the request infeasible in 4 s.
- **Cause:** `boxeval.rs` compiled `StatExpr::RecoilSpan` to a full interval, so a Horizontal or Vertical recoil limit was checked only on finished builds and never pruned a box. Node's preflight and mount bounds already bound the span (`tools/recoil_span.mjs` `recoilSpanVariantRange`).
- **Fix:** `BExpr::Span` encloses the span over the box's scale range, for the box's decided ADS profile (or every reachable one) and every chart variant. Soundness: [pruning_proofs.md](../optimization/pruning_proofs.md#20-shot-recoil-span). The WASM build compiles the same crate, so the site's Accelerated route gets the same bound.

| Case | Before | After |
|---|---|---|
| SKS bd, locks, `vertical` 8 + `adsTime` 300 | open at 300 s and 1000 s | certified infeasible, 2 ms search |
| SKS bd, locks, `vertical` 8 (benchmark "SKS vertical limited") | certified, 319 s (Min 246 s) | certified, under 1 s; identical builds |

Follow-up the same day: an impossible-limit grid (each of the 14 detailed limits at 0 or 1e6, each of the 4 major minimums at 1000; M4A1, SKS, MP5, AN-94, M250, M1014) certified 107 of 108 cases at the root. M1014 `vertical` stayed open because its profile's all-zero automatic opening spans 0, and the bound included that chart although no M1014 build fires Auto. The bound now includes only the variants of reachable fire-mode sets. M1014 `vertical` 0.5 went from open at 10 s to certified infeasible at 1 node, and all 108 cases certify. Muzzle velocity's `overrideProduct` is still unbounded when a special-fire override changes velocity, but no part in the current data does.
