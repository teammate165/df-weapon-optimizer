# Exact ordinary sweeps

Catalog sweeps run the staged Exact ordinary solver per weapon and mode and replay every certified witness through the native evaluator. This page holds the current status; [sweep history](history.md) records earlier sweeps, slow-case profiles and worker experiments. Raw manifests and logs live in ignored `.scratch/` directories as local evidence.

**Stale objective (2026-12-21):** Lowest Recoil now scores the [perceived recoil score](../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21) (pattern, camera shake, kick at 60/25/15); before that the [kick score](../optimization/recoil_generator.md#kick-score-2026-12-07) (2026-12-07) and 40/20/40. Every Lowest Recoil certificate below, and in [sweep history](history.md), was made under an earlier objective. They still record solver behaviour and timing, but not current answers. The Rust benchmark baseline was re-accepted on 2026-12-21 (16/16 certified, under game load; the 2026-12-20 kick-only baseline is kept as `.scratch/rust/bench-baseline-2026-12-20-kick.json`).

## Index

| Document | Scope |
| --- | --- |
| [Sweep history](history.md) | 2026-11-21 to 2026-11-30 sweeps, slow-case profiles, matched closure trials and isolated worker experiments. |
| [AS Val Detonation proof stall](asval_detonation_stall.md) | Legacy multiplier proof stall and its certified follow-up. |
| [Rust AKM and ASh-12 stalls](rust_profile_stalls.md) | 2026-12-06/07 Rust sweeps: ADS profile hull, per-case fixtures, trigger-pattern bound, Warfare main `Set`s, fixture and queue speed-ups. |
| [M250 and QJB 201 proof stalls](m250_qjb201_proof_stalls.md) | Firing-schedule stalls, Monolith magazine order and shared exact timing order. |
| [PSG-1 Detonation proof](psg1_detonation_proof.md) | Max proof work and the asymmetric kick mount bound. |
| [Exact ordinary slow configurations](exact_ordinary_slow_configurations.md) | User-reported SVCH and AN-94 slow proofs. |

## Operations sweep: Max and alternates (2026-12-22)

`.scratch/operations-alternates-20261222-142509`: Rust solver, Lowest Recoil 60/25/15, 500,000 total budget with the weapon, 60 s search limit, 4 cases at once with 6 threads each, Compound Bow included.

| Planned | Certified | Failed/open | Skipped | Cross-check |
| --- | --- | --- | --- | --- |
| 68 | 68 | 0 | 0 | 68 passed |

- **Results per weapon:** Max and two alternates on 66; Max alone on SV-98 and QSZ-92G (no other build differs in 3 main parts).
- **Solve time:** median 0.25 s, 58 under 1 s, 66 under 10 s. Slowest: .357 Revolver 48.3 s, M700 22.2 s, CAR-15 2.7 s.
- **Score below Max:** Alternate 1 median 0.68 (worst 31.1, 725 Double-Barrel), Alternate 2 median 1.10 (worst 43.1, Desert Eagle).
- **AWM** (838,419 alone) does not fit; at 1,200,000 it certified in 0.3 s with one alternate (score 15.8 against 62.7).

## Rust all-mode sweep (2026-12-07)

`.scratch/arsenal-accel-20261207-012235`: Rust solver, Detonation, Operations and Warfare, Compound Bow excluded, 4 cases at once with 6 threads each, 60 s skip rule (never triggered).

| Planned | Certified | Failed/open | Skipped | Cross-check |
| --- | --- | --- | --- | --- |
| 204 | 204 | 0 | 0 | 204 passed |

- **Wall time:** 62 s of oracle fixtures, then 130 s for all 204 cases. The median solve took 0.95 s and the 90th percentile 3.0 s.
- **Slowest solves:** QJB 201 Detonation 10.6 s, M4A1 Detonation 6.3 s, CAR-15 Operations 5.2 s, K416 Operations 5.2 s, QBZ95-1 Operations 4.7 s.
- **Fixes since the cancelled runs:** see the [stall report](rust_profile_stalls.md).

## Regression-set recheck (2026-12-04)

All five regression weapons were certified on the merged code. That code adds audit items #1–#9 and #11, the RMS and riser rules, patch packages (layers 1–3) and runtime splitting of open partitions. Settings: Detonation, 6 workers, 32 partitions, GPU on, no time limit, 4 cases at once, Coordinate cross-check on. Certificates for M4A1, SR-25, CI-19 and QJB 201 match the [patch re-sweep](#patch-re-sweep-2026-12-03). MP5 was not in that sweep; it matches the 2026-12-04 pre-patch-package proof (`.scratch/patch-packages/proofs/old-18020000001.json`). The cross-check passed 5 of 5, with no errors or declines. Sweep: `.scratch/regression-20261204-063422`.

| Weapon | 2026-12-03 | 2026-12-04 | Certificates |
|---|---:|---:|---|
| SR-25 `18050000007` | 7,254 s | 603 s | identical |
| QJB 201 `18040000004` | 6,687 s | 578 s | identical |
| M4A1 `18010000001` | 5,363 s | 525 s | identical |
| CI-19 `18010000038` | 2,893 s | 383 s | identical |
| MP5 `18020000001` | – | 18 s | identical (proof) |

Both runs had 4 cases sharing the machine, so wall times are comparable only roughly.

## Patch re-sweep (2026-12-03)

The 2026-11-30 sweeps ran code (`e64cc62`) that removed every patch, handguard panel and laser from Exact ordinary yet still labelled results Proven optimal (fixed in `64294cc`; [details](../optimization/solver_performance.md)). Their Detonation certificates for weapons offering such parts are superseded by this re-sweep. It certified all 47 affected weapons with the current code, including the interchangeable-patch-slot symmetry cut, with sweep defaults (4 cases, 6 workers, 32 partitions, GPU starts). [Manifest](../../.scratch/detonation-patches-20261203-114711/status.json) · [Old vs new per weapon](../../.scratch/detonation-patches-20261203-114711/compare_20261130.txt)

| Category | Better than 2026-11-30 | Same | Higher loss |
| --- | ---: | ---: | ---: |
| Max | 43 | 4 | 0 |
| Min | 24 | 18 | 5 |
| Balanced | 17 | 23 | 7 |

Every Min or Balanced row with a higher loss is also cheaper: Min is the cheapest build reaching 60% of Max's gain, and Balanced sits between Min and Max, so both move when Max improves (for example CI-19 Max 23.2705 → 21.3787; M4A1 30.1094 → 22.8100; `18010000043` 28.6386 → 19.9792).

24 of 47 cases took over 10 minutes (15.9 CPU-case hours in all). Slowest:

| Weapon | Time | Note |
| --- | ---: | --- |
| SR-25 `18050000007` | 120.9 min | Max 94 min; mount-bound cache misses |
| QJB 201 `18040000004` | 111.5 min | |
| M4A1 `18010000001` | 89.4 min | Max 43 min, Balanced 46 min; mount-bound cache misses (47% hit rate) |
| K416 `18010000013` | 80.4 min | |
| Vector | 53.6 min | |
| M250 `18040000003` | 49.4 min | |
| CI-19 `18010000038` | 48.2 min | layout scoring dominates |

Follow-ups: the integer-addend fold and per-target memo in `branch_score_bounds.mjs` (1.27–1.31× on M4A1's heaviest partition, counters identical) and the combo-first partition order are being checked on these cases; see TODO.md.

## Arsenal sweep (2026-11-30; patch weapons superseded above)

The unlimited WebGPU-enabled sweep certified 67 of the 68 planned weapons. AS Val was stopped on request, Compound Bow was excluded, and no solver cases remain active. The sweep used four concurrent solves, six CPU workers per weapon, and 32 requested partitions. WebGPU ranked starting builds; CPU traversal and native replay produced the certificates. Keep the frozen source and data with the reports when comparing another run. [Sweep manifest](../../.scratch/detonation-arsenal-webgpu-20261130-021217/status.json) · [Runner](../../.scratch/detonation-arsenal-webgpu-20261130-021217/run.py) · [AS Val skip record](../../.scratch/detonation-arsenal-webgpu-20261130-021217/skipped.json)

| Weapon | Latest outcome | Max | Min | Balanced |
| --- | --- | ---: | ---: | ---: |
| M250 `18040000003` | Certified in 5h 18m 27s | 3h 50m 38s | 1m 08s | 1h 26m 41s |
| AS Val `18010000037` | Stopped in Max at 23/32 in last saved update | 5h 31m 41s logged | — | — |
| QJB 201 `18040000004` | Certified in 23m 10s | — | — | — |
| PSG-1 `18050000031` | Certified in 10m 06s | — | — | — |

The earlier PSG-1 targeted sweep took 1h 58m 07s; the newer sweep used a different snapshot and scheduling context. [M250 report](../../.scratch/detonation-arsenal-webgpu-20261130-021217/18040000003-bd-2.json) · [AS Val log](../../.scratch/detonation-arsenal-webgpu-20261130-021217/18010000037-bd-1.log)

### Follow-up certified solves

- **AS Val (223.83 s):** The Windows x64 Node v24.18.0 rerun with `--jitless` and the saved witness certified all three phases in 223.83 seconds (Max 201.25 s, partition 22 last to close). Native oracle replayed Max at 720 points (loss `48.26063491341081`), Min at 180 points (`66.45421731630354`), and Balanced at 420 points (`50.61563159729412`). [Certificate](../../.scratch/detonation-handoff-replay/asval.json) · [Partition log](../../.scratch/detonation-handoff-replay/asval.log) · [AS Val stall analysis](asval_detonation_stall.md)
- **M250:** Certified Max loss `30.959439111617428` at 1,020 points (762.9M nodes, 4,761 full scores), Balanced `39.414331493886785` at 540 points (453.3M nodes, 267 scores), and Min `58.25540038835977` at 260 points. Max partition 27 (4,327 s, 39.76M nodes) and Balanced partition 28 (1,544 s, 22.50M nodes) were later reduced to 8.11 s and 16.56 s using shared timing order. [M250 and QJB 201 stalls](m250_qjb201_proof_stalls.md#shared-exact-timing-order)
- **Full 68-weapon unlimited sweep:** A subsequent 68-weapon Detonation sweep (Compound Bow excluded) certified all 68 planned weapons; 11 took more than 10 minutes. GPU shortlisting ranked 15 cases, timed out in 26 (2.5 s shortlist budget), and skipped 27 (objective outside continuous 20-point chart sampler). [Manifest](../../.scratch/detonation-unlimited-20261130-103714/status.json) · [Frozen configuration](../../.scratch/detonation-unlimited-20261130-103714/snapshot.json)

## Partition trial rerun (`DF_EXACT_PARTITION_TRIAL=1`)

The rerun enabled `DF_EXACT_PARTITION_TRIAL=1` on the Node pool: for M4A1 it divided stock `13040000114` optic groups into two disjoint sets of legal barrel choices each and moved those jobs to the start of Max, while reserving up to 750 ms for WebGPU startup and scoring. [Rerun manifest](../../.scratch/detonation-partition-trial-20261130-124255/status.json) · [Snapshot configuration](../../.scratch/detonation-partition-trial-20261130-124255/snapshot.json)

The rerun ended with 67 certified cases matching the control's loss, Handling, and cost for every published category, plus one Windows access violation after G18 closed Max (separate G18 CPU and hardware-accelerated retries agreed and certified all three categories). M4A1 finished in 46m 10s versus 51m 57s in the control (Max fell from 36m 33s to 30m 09s).

### Hip-fire profile vs. integral stocks and occupied slots

Six of 67 certified weapons have a selectable Detonation attachment that replaces the stock waist-spread profile with a lower base spread; four exceeded 10 minutes (M4A1, AKM, M16A4, CAR-15), while Desert Eagle certified in ~2 s. Removing the waist-spread key from the recoil bound cache or removing CAR-15's hip-spread replacement preserved node/layout/bound counts and winners (peak key characters fell 4.4–11.4%). The real driver in M4A1, M16A4, and K416 shards was **integral stocks** (`13030000115`, `13030000178`) occupying both rear-grip socket 1 and stock socket 3: even when a shard required a normal stock on slot 3, the undecided integral-stock interval remained `[0, 1]` in the relaxed mount bound.

| Fixture | Baseline nodes | Diagnostic nodes | Baseline / diagnostic wall time |
| --- | ---: | ---: | ---: |
| M4A1 Max 20, integral stocks excluded | 2,921,642 | 68,691 | 172.24 / 11.59 s |
| M16A4 Balanced 20, integral stocks excluded | 2,122,528 | 139,964 | 87.02 / 23.28 s |
| K416 Max 6, integral stock excluded | 954,493 | 40,591 | 66.57 / 8.04 s |
| AKM Max 29, all extra-occupancy items excluded | 603,918 | 551,414 | 66.70 / 56.77 s |

The solver now derives impossible explicit root extra-occupancy choices from each partition's required mounts before building its bound, and the generic staged Detonation planner adds a combo branch and its complement (replacing the M4A1-specific barrel split). AKM's Performance Barrel Combo (`13020000355`) removes grip path `4/8` without explicit extra occupancy. Its coupling forces handguard `13050000203`, which provides no sockets, so the whole handguard subtree goes with it. Measured 2026-12-06 on the 2026-12-03 certificate (`.scratch/detonation-patches-20261203-114711/18010000006-bd-1.json`), its partitions took 54 s of Max and 53 s of Balanced, under 1% of 12,247 partition-seconds. The proof time is in the long barrel combos (`13020000357`, `358`, `490`, `491`; 6–11% each), which keep full handguard trees. Closed: no proof-time impact. [Browser check](../../tests/exact_ordinary_webgpu_browser.cjs) · [Conflict harness](../../.scratch/detonation-partition-trial-20261130-124255/hipfire-investigation/occupancy-conflicts.mjs)

## Hardware acceleration skips and timeouts

In the 68-weapon unlimited sweep, GPU shortlisting produced:

| GPU outcome | Cases | Candidates per case | Elapsed time |
| --- | ---: | ---: | ---: |
| Ranked on RTX 3070 Ti via D3D12 | 15 | 138–4,096 | 894–2,522 ms |
| Startup or scoring timed out | 26 | 2,080–4,096 | 2,523–2,552 ms |
| Skipped (`chartPattern=false`) | 27 | 0 | 4–59 ms |

- **Timeouts:** The 2.5 s shortlist budget leaves ~150 ms for the child GPU subprocess after sampling. On K416 (4,096 candidates), a 150 ms child allowance timed out in 3/3 subprocesses, while 750 ms succeeded in 3/3 (291–298 ms end-to-end, 31 ms GPU dispatch).
- **Skips:** All 27 skips had `chartPattern=false` (23 single-trigger charts, 2 burst-trigger charts, 1 burst-trigger multiplier, and AS Val's mode-changing legacy proxy). [Skip probe](../../.scratch/detonation-unlimited-20261130-103714/gpu-skip-probe.mjs)

## Eleven weapons over 10 minutes and matched closures

| Weapon | Total | Dominant phase | First investigation |
| --- | ---: | --- | --- |
| M4A1 | 51m 57s | Max, 36m 33s | Dispatch stock `13040000114` first; test barrel splits of optic shards 20 and 21. |
| AKM | 27m 09s | Max, 16m 55s | Profile stock shards 25 and 16. |
| M16A4 | 26m 14s | Balanced, 15m 32s | Test barrel/muzzle conditioning on stock `13040000179` in shards 20 and 21. |
| K416 | 22m 31s | Max, 12m 40s | Compare barrel splits in stock/optic shard 6. |
| CAR-15 | 16m 25s | Balanced, 9m 20s | Focus on stronger Balanced bounds (phase is near work limit). |
| SR-25 | 16m 08s | Max, 12m 18s | Inspect conservative recoil floors on stock/optic shards 4 and 8. |
| M250 | 14m 56s | Balanced, 8m 02s | Test magazine subdivision on remaining stocks. |
| AK-12 | 11m 51s | Max, 6m 10s | Compare stock shards 24/25 with Balanced shard 18. |
| SVD | 11m 22s | Max, 6m 24s | Check stock conditioning and mount-bound reuse. |
| SMG-45 | 10m 44s | Balanced, 4m 56s | Check Balanced shards 10/14 and longest Min jobs. |
| SCAR-H | 10m 05s | Balanced, 4m 34s | Test phase-specific queue order first. |

Matched isolated partition closures (same certified cutoffs and native-replayed winners):

| Fixture | Additional slot | Intact wall | Longest child | Intact / summed child CPU |
| --- | --- | ---: | ---: | ---: |
| M4A1 Max 20 | Barrel | 293.11 s | 169.78 s | 295.44 / 295.47 s |
| K416 Max 6 | Barrel | 56.43 s | 36.92 s | 59.08 / 68.94 s |
| CAR-15 Balanced 2 | Barrel | 47.98 s | 31.46 s | 50.99 / 50.94 s |
| M250 Balanced 26 | Magazine | 27.09 s | 23.03 s | 29.47 / 34.50 s |

## Upgrades implemented during the recent session

| Area | Implemented changes and evidence |
| --- | --- |
| Builder and request lifecycle | Shared feasibility policy for Anytime, Coordinate passes, and worker merge; pattern shortfalls sort before detailed stat shortfalls; `generate-run.mjs` request snapshot/cancellation; staged coordinator preserves earlier certificates on timeout. [Backlog](../../TODO.md) |
| Builder controls and data | Multiple detailed stat limits (including Gun Stability max), attachment exclusions, preflight errors for unpriced locked parts, recoil previews vs. equipped build, Coordinate slot replacement with removed-slot tune cleanup, M250 Monolith Detonation overlay. [Builder guide](../../builder/README.md) |
| Anytime workers | Calibration build ownership/handoff, resumable disjoint mount traversal, shared merge, unlimited browser option; live at `e64cc62`. [Worker efficiency](../archive/anytime_worker_efficiency.md) |
| Scoring fast paths | Linear horizontal speed scan, guarded points-only charts, native-state projection of ADS time/kick limits, fixed-layout calibration state reuse (1,740-case parity). [Worker efficiency](../archive/anytime_worker_efficiency.md#implemented-scoring-fast-paths) |
| Shared exact search | Staged coordination, shared incumbents, legal witness replay, guarded score-first traversal, stock/optic scheduling, dynamic mount-bound cache, resolved-layout chart reuse, budget-aware bounds, combo occupancy pruning. [Problem definition](../optimization/problem_definition.md#exact-search-partition-identity) |
| Weapon-specific proof coverage | AS Val common legacy multiplier, M250 Monolith schedule/rate coverage and rail-cover reduction, QJB 201 timing grouping, shared asymmetric finite kick bound (PSG-1). [AS Val](asval_detonation_stall.md) · [M250 & QJB 201](m250_qjb201_proof_stalls.md) · [PSG-1](psg1_detonation_proof.md) |
| Sweep tooling | Optional WebGPU shortlist with CPU fallback, report-based native witness replay, frozen run snapshots, live loopback solver monitor. [Local setup & monitor](../builder/development_environment.md) |
