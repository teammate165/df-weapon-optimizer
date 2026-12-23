# Exact ordinary sweep history

Historical record of earlier catalog sweeps, slow-case profiles, and solver iterations prior to the latest [sweep status](../../sweeps/README.md). Merges the former `history.md` and `history.md` (2026-12-02).

## 1. Five-minute release checks and early 204-case sweep (2026-11-21)

- **Tuned CI-19 Detonation:** Certified Max at 940 points, Min at 560, Balanced at 640 in 159.64 s ([request](../../../data/optimizer_validation/catalog_handoff_20261121/ci19-release-gate-request.json), [strict report](../../../data/optimizer_validation/catalog_handoff_20261121/ci19-strict-finite-kick.json)).
- **M4A1 Detonation:** Timed out at 300 s with 4 workers, then certified in 692.57 s (Max/Min/Balanced) with 8 workers and 32 partitions ([gate report](../../../data/optimizer_validation/catalog_handoff_20261121/catalog-release-gate-final.json)).
- **Reduced oracle & smoke:** 207 reduced native oracle pairs and 138 priced short full-budget smoke cases passed ([oracle](../../../data/optimizer_validation/catalog_handoff_20261121/catalog-exact-final-new-native.json), [smoke](../../../data/optimizer_validation/catalog_handoff_20261121/catalog-exact-full-budget-smoke.json)).
- **Halted 204-case unlimited sweep:** Certified M4A1 Detonation (692.57 s) and M4A1 Operations (1,921.49 s), then halted during M4A1 Warfare Max with 202 cases remaining.

## 2. Priced Detonation + Operations GPU sweep and 10-case rerun (2026-11-22)

Ran 136 cases (68 weapons × `bd`/`sol`, Compound Bow excluded, 4 concurrent, 6 CPU workers, 32 partitions, RTX 3070 Ti WebGPU starts). Canceled at 22 certified cases and 4 interrupted during Max.

Longest certified cases in that sweep:

| Case | Total (min) | Max (min) | Min (min) | Balanced (min) | Search nodes |
|---|---:|---:|---:|---:|---:|
| AKM Operations | 167.6 | 112.9 | 2.9 | 51.8 | 428.1 M |
| AK-12 Operations | 113.2 | 85.1 | 0.5 | 27.6 | 324.7 M |
| K416 Operations | 99.8 | 50.6 | 18.8 | 30.4 | 349.7 M |
| AKM Detonation | 76.3 | 46.3 | 0.2 | 29.8 | 189.4 M |
| AKS-74 Operations | 63.2 | 31.1 | 5.4 | 26.7 | 360.2 M |
| AK-12 Detonation | 39.5 | 22.9 | 1.1 | 15.6 | 57.6 M (Max) |

Interrupted cases at cancellation: Ash-12 Detonation (8h 56m 57s, 5.79M nodes, 57.29M full scores), M16A4 Detonation (7h 26m 49s, 216.76M nodes, 1,343 scores), M16A4 Operations (6h 29m 51s, 1.792B nodes, 4,817 scores), G3 Operations (1h 27m 15s, 337.04M nodes, 4,419 scores).

Key changes introduced after profiling those 10 cases:
- Shared cheapest eligible Min price and strongest positive Balanced merit across Node workers; split AKS-74 Operations to 64 partitions.
- Reused native chart/diagnostics across consecutive tuning states and cached projected charts across layouts (`tools/exact_ordinary.mjs`, `tools/branch_score_bounds.mjs`).
- Added `--start-report` witness replay.
- **Ash-12 offset slider (`13020000603`):** Skipped enumeration of the 31-position `ParallelBulletAimOffsetCm`-only calibration slider in exact proof traversal (closing the subtree in 4.1 s / 42,614 nodes vs. 2.31M full scores over 26m).
- **Optic calibration:** Reduced `ScopeCameraTuneDistance` and `ScopeZoomTuneRate`-only sliders to a single legal position in exact tuning.
- **Targeted 10-case rerun:** Re-certified AKM Operations in 174.9 min (Max 156.5m, Min 2.7 s, Balanced 18.3m, 246.0M Max nodes, 32 full scores vs. 293.2M and 4,737 earlier) before cancellation.
- **Audited V8 norm floor (`--jitless`):** On Windows x64 Node 24.18.0/24.22.0 with `--jitless`, `docs/optimization/v8-norm-floor.mjs` replaced the zero fallback on varying `Math.hypot` inputs, cutting M16A4 layouts entering calibration from 5,398 to 66 (`bd`) and 5,664 to 1,032 (`sol`) in paired 8 s probes.

## 3. November 23 Detonation proof sweep (34 certified, top six analysis)

Certified 34 of 68 cases after explicit skips for short-magazine weapons (subsequently solved via abstract 20-point profile comparison), Burst weapons (subsequently solved via one-trigger Burst/Single vertical/excursion scoring), and M250/QJB 201 timing stalls (subsequently resolved in [M250 & QJB 201 stalls](m250_qjb201_proof_stalls.md)).

Six longest certified Detonation cases in that sweep:

| Rank | Weapon and ID | Total (s) | Max (s) | Min (s) | Balanced (s) | Budget | Certified Max / Min / Balanced cost |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | AKM `18010000006` | 5,107.90 | 3,808.36 | 2.71 | 1,296.75 | 800 | 800 / 140 / 460 |
| 2 | AK-12 `18010000018` | 2,275.31 | 1,512.54 | 2.52 | 760.08 | 800 | 800 / 140 / 500 |
| 3 | MP7 `18020000010` | 2,142.84 | 1,905.37 | 6.80 | 230.59 | 2,000 | 900 / 240 / 560 |
| 4 | K416 `18010000013` | 2,111.13 | 1,468.71 | 25.34 | 616.88 | 2,000 | 860 / 240 / 480 |
| 5 | M4A1 `18010000001` | 2,054.20 | 1,528.49 | 6.68 | 518.93 | 800 | 800 / 160 / 560 |
| 6 | PTR-32 `18010000024` | 1,718.00 | 1,124.92 | 4.16 | 588.79 | 600 | 600 / 160 / 360 |

Counters (Max / Balanced):

| Weapon | Mount nodes (M) | Mount cut % | Bound calls (M) | Cache hit % | Calibration % | Resolved layouts | Full evaluations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AKM | 119.35 / 37.88 | 80.0 / 85.9 | 101.95 / 36.88 | 61.6 / 63.2 | 0.59 / 0.05 | 51,403 / 832 | 23 / 3 |
| AK-12 | 54.24 / 24.67 | 82.0 / 87.6 | 47.37 / 23.89 | 60.9 / 63.6 | 0.41 / 0.14 | 15,917 / 1,602 | 26 / 3 |
| MP7 | 330.59 / 30.93 | 40.6 / 30.7 | 156.33 / 12.57 | 95.6 / 75.7 | 2.00 / 0.14 | 85,885 / 556 | 11,700 / 6 |
| K416 | 33.38 / 14.25 | 91.7 / 87.5 | 32.93 / 14.05 | 46.7 / 46.7 | 1.32 / 0.16 | 60,128 / 1,911 | 683 / 3 |
| M4A1 | 39.24 / 12.13 | 82.5 / 84.5 | 34.79 / 11.88 | 51.8 / 53.1 | 0.60 / 0.01 | 5,558 / 31 | 20 / 1 |
| PTR-32 | 31.10 / 11.00 | 13.1 / 25.5 | 14.56 / 8.00 | 76.4 / 74.7 | 46.11 / 40.87 | 1,319,245 / 574,467 | 2,641 / 218 |

Follow-up improvements validated from these profiles:
- **Budget-aware Detonation Max bounds:** Tightened mount score floor when <=220 points remain by excluding unaffordable explicit options and bounding shallow integer main-stat addends (`tools/branch_score_bounds.mjs`).
- **Dynamic mount-bound cache:** Staged Detonation Max workers grow from 8,192 to 32,768 entries (shared 96 MiB process allowance) when eviction rate and >=40% hit rate justify growth.
- **Shared proof heuristics:** Removed weapon-ID gates from CI-19/AKS-74 scheduling, M250/AK score-first policy, and M4A1 optional kick contributors; prioritized stock partitions on uncapped Detonation and optics-primary Operations splits.

## 4. November 29 fixed-layout sweep & earlier Handling-60 Anytime benchmark

- **Nov 29 fixed-layout sweep:** Certified 65 of 68 weapons (M250 and QJB 201 skipped on request, AS Val errored/retried). Slowest 13 cases and PSG-1 follow-ups are documented in [slow-weapon investigations](history.md) and [PSG-1 proof](psg1_detonation_proof.md).
- **Nov 30 global Detonation sweep:** Certified 56 weapons, skipped 11 (slow Burst/legacy/DMR cases), 1 AS Val error; led to the M16A4/SVD/PTR-32/AS Val probes and the subsequent 68/68 completion in [Detonation sweep status](../../sweeps/README.md).
- **AN-94 & CI-19 Detonation Handling >= 60 anytime benchmark:** With one standard Anytime worker (30 s budget, 35/35/30 weights, Handling >= 60, release `9140cb5453153f4a`), AN-94 (`800` cap, Insight 2x locked at `11`) reached Max `800 / 48.03548` (61 Handling), Balanced `620 / 54.86917`, Min `460 / 67.55134` in 29,609 evaluations; CI-19 (`2,000` cap, Prism 2x at `11` + High Flow Gas Block at `2/47`) reached Max `980 / 34.90607` (64 Handling), Balanced `820 / 43.07692`, Min `760 / 48.82587` in 16,383 evaluations (best found).

## 5. November 29 slow-weapon investigations and worker experiments

This document consolidates the slow-certified Detonation shard profiles, the multi-weapon closure fix plan, and three isolated proof-strategy worker experiments (G3 early muzzle floor, M16A4 selective calibration LP, and Operations Max leaf-cover subtree reuse).

### Slow certified Detonation cases (2026-11-29 sweep)

The frozen fixed-layout sweep used Lowest Recoil, 20 shots, each weapon's catalog budget, unlimited runtime, up to four concurrent weapons, six worker threads per weapon, and 32 partitions per phase. Below are the 13 certified weapons over 600 s (excluding PSG-1, covered in [PSG-1 proof investigation](psg1_detonation_proof.md)):

| Weapon | Total (s) | Max (s) | Min (s) | Balanced (s) | Final Max loss first logged (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| M4A1 | 3,397 | 2,323 | 26 | 1,049 | 1,204 |
| PTR-32 | 2,613 | 1,933 | 13 | 667 | 1,264 |
| SR-25 | 2,435 | 1,318 | 103 | 1,014 | 542 |
| SVD | 2,093 | 1,113 | 21 | 960 | 903 |
| AKM | 1,906 | 1,191 | 15 | 699 | 301 |
| K416 | 1,713 | 925 | 146 | 641 | 362 |
| G3 | 1,703 | 1,144 | 31 | 528 | 121 |
| M16A4 | 1,685 | 681 | 50 | 953 | 483 |
| CAR-15 | 1,192 | 438 | 42 | 712 | 61 |
| AK-12 | 764 | 376 | 26 | 363 | 121 |
| SCAR-H | 679 | 259 | 99 | 321 | 61 |
| SMG-45 | 677 | 306 | 87 | 284 | 241 |
| SVCH | 620 | 260 | 53 | 307 | 121 |

Key shard bottlenecks from that sweep:
- **M4A1:** Max partitions 20 and 21 (stock `13040000114`, path `11` groups) took 1,360 s and 1,250 s (2.14M bound-cache evictions at 32,768 entries); also led Balanced (495 s and 506 s) with zero layouts.
- **PTR-32:** Max rejected 1,833,953 of 1,834,316 layouts at their root. Stock `13040000128` occupied partition 21 for 859 s (287 s layout scoring, 150,152 layouts, 0 full scores). Balanced reached 791,348 layouts (42% time in layout scoring).
- **SR-25:** Max partition 8 (stock `13040000107`) spent 439 s across 1.37M nodes with 0 layouts. Balanced logged 2.65B Boolean evaluations with 440 layouts (slowest partition 2: 342 s).
- **SVD:** Default path `2` + path `11` (partition 0) took 526 s in Max and 536 s in Balanced; across both phases 2,342,199 layouts reached scoring and 2,340,287 registered strict loss cuts at the layout root.
- **AKM:** Max partitions 17 and 24 took 298 s and 295 s (8.39M cache evictions on 16.73M calls, 0 full scores). Balanced spent 699 s resolving 392 layouts and 1.24B Boolean evaluations.
- **K416:** Max partitions 6 and 16 took 357 s and 262 s (0 layouts). Min took 146 s with 202,983 root loss cuts across 202,994 layouts.
- **G3:** Max partitions 22 and 23 (stocks `13040000128`, `13040000129`) took 496 s and 376 s, cut 919,223 of 919,442 layouts at root, 0 full scores.
- **M16A4:** Balanced visited 38.60M nodes (72 full scores); partition 2 (`13040000104`) took 424 s.
- **CAR-15 / AK-12 / SCAR-H / SMG-45 / SVCH:** Dominated by Balanced mount traversal, Boolean evaluations (1.52B on SVCH, 628M on SCAR-H), cache evictions (5.02M on CAR-15, 2.96M on AK-12), or Min layout-root rejections (SCAR-H, SMG-45).

### Matched closure trials (SVD, M4A1, M16A4)

- **SVD early layout-rejection reuse:** On frozen SVD Max at certified cutoffs, an audit verified 6,355 reused keys against full loss programs with zero mismatches. Unlimited matched closures:
  - Partition 0: baseline `165.46 s` → reuse `124.18 s` (`-24.95%`), identical 2,151,230 nodes, 132,243 layouts, 1 full evaluation, and archives.
  - Partition 11: baseline `204.64 s` → reuse `160.50 s` (`-21.6%`), identical 1,518,885 nodes, 76,304 layouts, 0 full evaluations, skipping 68,587 repeated bound preparations.
  - Earlier 50,000-node group-certificate prototype (checking all loss-relevant mounts fixed before reusing a group's first rejection) reduced resolved layouts from 12,204 to 889 and time from 16.57 s to 7.54 s over 889 completed groups, leaving partition 0 open in a 30 s run.
- **M4A1 Max partition 20 barrel split:** Unlimited runs at the certified cutoff closed intact in `510.84 s`, while the two barrel halves closed concurrently in `346.76 s` and `275.24 s` (`-32.1%` slower-half wall time, `+21.8%` summed elapsed time, 4,503,111 vs. 4,503,089 nodes, 122 layouts, 0 full evaluations, identical merged archives).
- **M16A4 Balanced:**
  - Moving suffix-price rejection before Boolean feasibility produced only 3 early cuts in 6 s (178,458 vs. 189,415 nodes) and was set aside.
  - One-sided feasibility endpoint computation on partition 2 closed in `215.12 s` vs. `216.81 s` (`0.8%` difference, 2,390,617 nodes, 2,714 layouts) and was not adopted.

### Isolated proof-strategy worker experiments

Three bounded worker experiments tested candidate speedups on G3, AKM, AK-12, and M16A4 without editing tracked solver code:

#### 1. G3 Operations muzzle-child pattern floor (`early-bound`)

- **Verdict: do not adopt** (keep current score-before-legality path).
- **Setup:** Called native chart interval machinery immediately below muzzle path `2/6` with camera and kick zeroed, using strict Max loss rejection (`41.35380156084688` at 300,000 budget).
- **Results:** In four serial 12 s ABBA single-worker probes on G3 Operations, the extra floor cut only 48 of ~20,000 muzzle-child calls (0.24%) while mean mount-node progress fell 6.8% (`307,476` / `293,910` vs. `325,391` / `319,641` control nodes). On the no-barrel partition 0 in 8 s probes, mean node progress fell 20.4% (`317,273` / `321,472` vs. `395,964` / `406,594`), cutting 0.98% (`2,112 / 216,064–217,594`). Tractable fixture parity passed (`69.023782` at release weights, `61.245330` pattern-weighted with 55/56 cuts).

#### 2. M16A4 selective calibration LP (`relaxation`)

- **Verdict:** Analytical cell-floor cutoff saves 2–13% median wall time on small portable grids (`6/7` eligible layouts cut, up to 28.27 loss-floor gain), **but makes 0 extra cuts with the audited V8 floor** (`v8-norm-floor.mjs`). Calling SCIP WASM per layout took 21.32 ms median (19.49–65.30 ms) — slower than an entire baseline fixture run (4.97–5.85 ms).
- **Setup:** M16A4 (`18010000014`) reduced 3- and 5-notch grids (1,821 and 33,853 exhaustive tuples) across `bd`, `bd 30%`, and `sol` when pattern-control domain size is 2–27. Both stock and selective staged Max matched exhaustive loss `42.59206527552`, Handling loss `153.59543239660985`, and cost `520` / `156,999`. SCIP reproduced all 30 sampled nonempty LP optima within `1e-9`.

| Runtime | Notches | Request | Exhaustive (ms) | Baseline (ms) | Selective (ms) | Hook (ms) | Extra layout cuts |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Portable | 3 | `bd` / `bd 30%` / `sol` | 72.6 / 47.9 / 58.8 | 4.971 / 3.663 / 3.826 | 4.671 / 3.597 / 3.478 | 0.047 / 0.028 / 0.027 | 6/7 |
| Portable | 5 | `bd` / `bd 30%` / `sol` | 827.4 / 761.7 / 756.3 | 5.139 / 3.965 / 3.491 | 4.774 / 3.435 / 3.278 | 0.084 / 0.048 / 0.039 | 6/7 |
| Audited | 3 | `bd` / `bd 30%` / `sol` | 194.0 / 180.4 / 180.0 | 5.566 / 5.521 / 5.240 | 5.576 / 5.701 / 5.289 | 0.032 / 0.029 / 0.028 | 0/1 |
| Audited | 5 | `bd` / `bd 30%` / `sol` | 3279.1 / 3259.3 / 3251.8 | 5.762 / 5.849 / 5.539 | 5.530 / 5.873 / 5.577 | 0.064 / 0.066 / 0.066 | 0/1 |

#### 3. Operations Max leaf-cover subtree reuse (`subtree`)

- **Verdict: defer adoption.**
- **Setup:** Replaced rail covers `13160000007` (39,582) and `13160000016` (52,092) with cheaper equivalent cover `13160000008` (7,850) on slots `4/19` and `4/20` in Operations Max after verifying identical Boolean non-budget constraint multisets, host occurrences, and ordered native operations.
- **Results:** On a reduced G3 fixture (192 mount candidates; 1,080 and 4,440 tuning tuples at 60,000 and 300,000), both baseline and reuse certified identical Max (`loss 94.86738735736644`, Handling `75.44630453553816`, cost `24,935`), cutting nodes `119 → 69` (60k) and `287 → 69` (300k) and wall time `46.65 → 27.12 ms` at 300k. On untrimmed 300,000-point 200k-node probes, G3 omitted 964 and 3,042 sibling entries on partitions 0 and 1 (`4.732 → 4.428 s` and `4.566 → 4.630 s`), while AKM and AK-12 partitions 0 and 1 omitted 0 entries (`3.952 → 4.098 s` / `4.011 s` and `5.157 → 5.351 s` / `5.472 s`), leaving all sampled proofs open.

## Full 2026-12-01 investigation notes

The verbatim write-ups this page condenses were removed from the tree on 2026-12-23. Read them at commit `19110f2`: the [development handoff](https://github.com/teammate165/df-weapon-optimizer/blob/19110f2/docs/archive/development_handoff_2026-12-01.md) (Ash-12, M16A4, G3, AK-12, PTR-32, M250 and QJB 201 probes, mount-bound experiments, the ten-case rerun) and the [per-topic sweep notes](https://github.com/teammate165/df-weapon-optimizer/tree/19110f2/docs/archive/sweep_notes_2026-12-01).
