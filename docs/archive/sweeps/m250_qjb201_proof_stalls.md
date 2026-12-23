# M250 and QJB 201 Detonation Max proof stalls

## Fixed-witness magazine order

The M250 Detonation solver prioritizes the magazine during Max and Balanced traversal when the Monolith is available and the request has no pattern cap. In staged plans with multiple jobs, the two benchmarked stock choices (`13040000184` and `13040000185`) split by slot 5 when each has a singleton stock partition without a secondary split. At 32 requested jobs this gives 36 actual partitions, with the Monolith scheduled first within each stock group. We replayed the original Max partition 27 and Balanced partition 28 with the completed sweep's Max, Min and Balanced witnesses. Normal Node v24.18.0 scored and proved the three variants using the same frozen catalog and 2,000-point budget. [Planner and ordering code](../../../tools/exact_ordinary.mjs) · [Replay harness](../../../.scratch/detonation-handoff-replay/replay.mjs)

| Phase | Magazine-first nodes | Magazine-first wall time | Split total nodes | Split serial wall time | Longest split child |
| --- | ---: | ---: | ---: | ---: | ---: |
| Max | 4,473,408 | 80.05 s | 4,473,417 | 91.85 s | 84.52 s |
| Balanced | 1,481,486 | 48.97 s | 1,481,495 | 42.19 s | 28.81 s |

Every split child and both integrated trials closed. The default and 75-round choices raised the root loss floor to 2.0025 in Max and 2.0570 in Balanced. The Monolith root stayed at the intact floor of 0.2131 and 0.2233, respectively, with zero camera and kick contributions. The Monolith also accounted for most bound requests and mount nodes. The native replay reproduced the saved winners' losses, Handling and costs, and the closed shards produced empty candidate archives. The wall timings came from overlapping replay processes. [Max children](../../../.scratch/detonation-handoff-replay/m250-eager-maximum-magazine.jsonl) · [Balanced children](../../../.scratch/detonation-handoff-replay/m250-closure-balanced-magazine.jsonl) · [Integrated Max](../../../.scratch/detonation-handoff-replay/m250-integrated-maximum.jsonl) · [Integrated Balanced](../../../.scratch/detonation-handoff-replay/m250-integrated-balanced.jsonl) · [Native verification](../../../.scratch/detonation-handoff-replay/verify-m250.mjs)

Both original-order replays closed. Max took 1,008.00 seconds and visited 39,755,107 nodes. Balanced took 607.36 seconds and visited 22,504,226 nodes. Magazine-first reduced nodes by 88.7% in Max and 93.4% in Balanced. All three variants agreed at the same cutoff on loss, Handling and cost. The expanded M250 reduced oracle covered eight layouts including both magazine schedules, and the 207-case catalog oracle passed. [Original-order Max](../../../.scratch/detonation-handoff-replay/m250-eager-maximum-portable.jsonl) · [Original-order Balanced](../../../.scratch/detonation-handoff-replay/m250-closure-balanced-portable.jsonl) · [Verified comparison](../../../.scratch/detonation-handoff-replay/m250-comparison.jsonl) · [Catalog oracle](../../../.scratch/detonation-handoff-replay/native-catalog.json)

### Generalizing to other firing schedules

Use verified changes to the scorer's shot timeline to choose early mount slots. For a parallel split, keep the stock restriction and cover every legal explicit item at the selected slot, including the null choice for an implicit default. Keep distinct attachment identities even when their timelines match because their costs, constraints and other score inputs may differ. If several slots or host occurrences can override timing, fix one slot first and let the bound retain the remaining legal timing contexts. QJB 201 is the next comparison candidate because the bound already covers its interacting timing items. Compare intact, schedule-first, and disjoint split closure at the same replayed cutoff. Record summed work and the longest child before changing the worker plan. [Firing context enumeration](../../../tools/branch_score_bounds.mjs) · [Partition coverage checks](../../../tools/exact_ordinary_partitions.mjs)

### QJB 201 fire-rate priority trial

Matched Max replays used the frozen Detonation catalog, the original partition restrictions, normal Node v24.18.0, and the native-replayed 940-point Max witness at loss 15.686027000646362. Schedule-first prioritized the HVK magazine and the gas-block paths with their hosts. Rate-first prioritized the Silent Suppressor's two muzzle paths with their hosts. Schedule then rate used both in that order. All jobs closed at the same cutoff. Layout and full-evaluation counts agreed across variants for each partition. These timings cover individual replays running partly concurrently. [Replay harness](../../../.scratch/detonation-handoff-replay/qjb-rate-replay.mjs)

| Max partition | Current time / nodes | Schedule first | Rate first | Schedule then rate |
| --- | ---: | ---: | ---: | ---: |
| 2 | 12.80 s / 203,760 | 3.08 s / 49,683 | | 2.11 s / 42,011 |
| 4 | 13.79 s / 234,777 | 5.80 s / 106,250 | 81.61 s / 2,656,000 | 5.39 s / 118,486 |
| 5 | 13.35 s / 197,396 | 5.22 s / 87,412 | | 4.47 s / 97,424 |
| 27 | 20.30 s / 380,087 | 3.14 s / 56,316 | 156.70 s / 4,839,662 | 1.11 s / 15,180 |

Schedule-first reduced nodes on all four partitions. Adding earlier muzzle slots reduced nodes further on two partitions and increased them on two. Moving the muzzle slots ahead of the schedule inflated work on both tested partitions. The exact solver now uses schedule then rate for QJB 201 Detonation Max requests without a pattern cap. The integrated replays reproduced the experimental node counts and certified cutoff on all four partitions. The expanded native fixture covered 18 layouts and 66 tuned evaluations, and all 207 catalog cases passed. Whole-weapon performance remains unmeasured. [Integrated partition 27](../../../.scratch/detonation-handoff-replay/qjb-rate-p27-integrated.jsonl) · [Catalog oracle](../../../.scratch/detonation-handoff-replay/qjb-order-native-catalog.json)

### Shared exact timing order

Exact ordinary search now derives the visit order from the available attachment effects and schedule overrides for every weapon using chart-based recoil scoring. After partition slots, it visits schedule choices and their hosts, then fire-rate choices and their hosts. This applies to single-phase exact traversal and staged Max and Balanced. Trigger-delay-only writes are left to the normal order because opening delay does not change the inter-shot gaps. The order leaves the legal partition domains intact. [Timing order](../../../tools/timed_recoil.mjs) · [Exact integration](../../../tools/exact_ordinary.mjs)

The shared rule reproduced the QJB 201 node counts in all four prior closures. On the two M250 intact replays it closed Max partition 27 in 8.11 seconds at 189,184 nodes and Balanced partition 28 in 16.56 seconds at 416,303 nodes. The previous magazine-first replays took 80.05 and 48.97 seconds. Neither new M250 replay found a challenger to the native-replayed incumbent. The worker, mount-bound, reduced staged and 207-case catalog tests passed. The timings are partition measurements. [M250 Max](../../../.scratch/detonation-handoff-replay/m250-global-timing-maximum.jsonl) · [M250 Balanced](../../../.scratch/detonation-handoff-replay/m250-global-timing-balanced.jsonl) · [Catalog oracle](../../../.scratch/detonation-handoff-replay/global-timing-native-catalog.json)

### Coordinate passes timing-first trial

At 6 and 12 passes, timing-first used fewer evaluations on both full-budget Detonation requests, while raising Max loss. All results replayed through the native calculator. Coordinate passes retains its current order. The QJB 201 Coordinate Max uses five choices classified as tactical by the exact solver and excluded from its free search population, so its loss and the archived exact certificate describe different domains.

| Weapon | Current evaluations | Timing-first evaluations | Current Max loss | Timing-first Max loss |
| --- | ---: | ---: | ---: | ---: |
| QJB 201 | 63,528 | 36,869 | 15.1858 | 17.9824 |
| M250 | 79,663 | 57,363 | 32.7104 | 33.8681 |

[Harness](../../../.scratch/detonation-handoff-replay/timing-coordinate.mjs) · [QJB 201 current](../../../.scratch/detonation-handoff-replay/timing-coordinate-18040000004-12-baseline.jsonl) · [QJB 201 timing-first](../../../.scratch/detonation-handoff-replay/timing-coordinate-18040000004-12-timing.jsonl) · [M250 current](../../../.scratch/detonation-handoff-replay/timing-coordinate-18040000003-12-baseline.jsonl) · [M250 timing-first](../../../.scratch/detonation-handoff-replay/timing-coordinate-18040000003-12-timing.jsonl)

## Earlier investigations

Both solves hit firing-schedule coverage guards in the frozen sweep's mount-level score bound. The sampled partitions kept enumerating mounts and rejected most resolved layouts at the calibration root. This explains how the searches accumulated large node counts with few full scores. It leaves the time needed to close the remaining partitions unmeasured. [Frozen bound implementation](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/branch_score_bounds.mjs#L262) · [Partition probes](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-stall-probe.json)

## Sweep results

The November 29, 2026 sweep ran unlimited staged Lowest Recoil proofs at each weapon's catalog cap, 2,000 Detonation points for both weapons. It used six CPU workers and 32 partitions per weapon, with WebGPU starts disabled. The frozen export was `63a7d5adff2d4f82` from base revision `79e0c63d17111a086f3d3a980fc82d418960edff`. Both solves were skipped while still in Max. [Snapshot](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/snapshot.json) · [Runner](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/run.py) · [Skip records](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/skipped.json)

| Weapon | Last Max log | Closed | Mount nodes | Full evaluations | Incumbent loss |
| --- | ---: | ---: | ---: | ---: | ---: |
| [M250 `18040000003`](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18040000003-bd-1.log) | 5h 45m 48s | 0/32 | 3,205,239,671 | 11,577 | 38.81689 |
| [QJB 201 `18040000004`](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18040000004-bd-1.log) | 5h 43m 48s | 12/32 | 688,847,461 | 5,426 | 16.92141 |

The progress display takes the minimum of root bounds for open partitions and uses zero when a partition has yet to report. A mount bound that declines coverage also leaves its partition root at zero. Both effects can hold the displayed lower loss at zero while nodes are being processed and incumbents improve. The log's node count increments during mount traversal, while full evaluations count calls to the full tuning scorer. [Progress aggregation](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/exact_ordinary_node_pool.mjs#L54) · [Counters](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/exact_ordinary.mjs#L541)

## Partition replays

The six-second replays used the frozen packs and each final logged incumbent as a fixed starting cutoff. Both sampled partitions stayed open on each weapon. All four recorded zero mount score cuts. [Replay script](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-stall-probe.mjs) · [Replay results](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-stall-probe.json)

| Weapon and partition | Resolved layouts | Calibration-root loss cuts | Full evaluations | Layout scoring time |
| --- | ---: | ---: | ---: | ---: |
| M250 0 | 14,523 | 11,823 | 2,701 | 4.07 s |
| M250 31 | 7,043 | 7,043 | 0 | 4.42 s |
| QJB 201 0 | 11,501 | 11,201 | 301 | 4.94 s |
| QJB 201 31 | 7,593 | 7,593 | 0 | 5.16 s |

- **M250.** The local HVK Monolith Magazine (`local-m250-monolith-magazine`) has a replacement schedule and a legacy fire-rate modifier. The frozen solver enables schedule-aware override coverage only for QJB 201, and its supported override field list also excludes `baseStatModifiers`. M250 partitions 0 and 31 both reported `Special-fire override requires separate coverage`. The mount bound prepares once from all occurrences possible at the partition root, so an unsupported reachable option removes mount score pruning even for descendants that omit it. Making the Monolith unselectable in a scratch copy restored the partition-0 bound and produced 65,521 mount cuts, zero resolved layouts, and one full evaluation in six seconds. That experiment changed the legal search space and left the partition open. [Frozen M250 pack](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/.scratch/pages-catalog-exact/data/weapons/18040000003.json) · [Root preparation](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/exact_ordinary_mount_bounds.mjs#L120) · [Diagnostic replay](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-stall-diagnostics.json)
- **QJB 201.** The earlier schedule-aware probe fit within the solver's limits and made 228,134 mount cuts across two active partitions. In the latest frozen replays, partitions 0 and 31 both reported `Too many firing states`. The diagnostic for partition 0 found 14 possible mounted occurrences against an eight-occurrence limit, including Fang barrel `13020000529`, HVK `13120000380`, repeated occurrences of `13130000169`, and gas blocks `13390000006` and `13390000007`. The limit is applied before resolver-order enumeration and timeline deduplication. Fourteen is a count of possible occurrences, which can include mutually exclusive choices. The number of legal schedules that survive those constraints remains unmeasured. [Earlier probe](history.md#2-priced-detonation-operations-gpu-sweep-and-10-case-rerun-2026-11-22) · [Guard and timeline construction](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/branch_score_bounds.mjs#L329) · [Occurrence diagnostic](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-stall-diagnostics.json)

The next hypothesis to test is whether fixing the schedule-changing choices earlier lets the solver bound each resulting subtree with its reachable timing contexts. For M250, the Monolith branch needs explicit coverage of both the interval sequence and fire-rate modifier. For QJB 201, enumerate only resolver orders permitted by mount dependencies, then deduplicate by the resulting shot timestamps. Before a full retry, compare each proposed bound against native scoring on reduced fixtures and measure partition closure at the recorded cutoffs. The current data establishes the fallback on the sampled partitions and leaves coverage of the other partitions open.


## Schedule-bound prototype

The scratch prototype added guarded coverage for the M250 Monolith interval sequence and legacy fire-rate multiplier. It retained the magazine and conditioned permitted timelines on the branch's selected and possible timing features. For QJB 201 it grouped repeated occurrences of the same item at the same socket path, leaving different paths distinct. It retained all considered resolver orders within a bounded cap and deduplicated the resulting shot timestamps. The QJB 201 partitions shrank to eight timing groups, then produced 6,589 candidate orders and 34 distinct timelines. M250 produced 16 orders and six timelines. [Scratch implementation](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-timing-prototype/tools/branch_score_bounds.mjs)

Twenty-second comparisons used partition 0 and the final logged incumbent for each weapon. Both versions kept the full Detonation catalog and attachment budget.

| Weapon | Baseline ? prototype mount cuts | Baseline ? prototype resolved layouts | Baseline ? prototype full scores | Baseline ? prototype layout scoring time |
| --- | ---: | ---: | ---: | ---: |
| M250 | 0 ? 552,890 | 42,460 ? 0 | 2,701 ? 1 | 13.69 ? 0 s |
| QJB 201 | 0 ? 83,504 | 53,358 ? 0 | 625 ? 1 | 16.98 ? 0 s |

Both partitions stayed open at the same cutoff. The prototype changes where the proof spends time. The different traversal prefixes leave time to closure unverified. Six-second replays also restored mount cuts in partition 31 for both weapons. [20 s baseline](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-timing-baseline-longer.json) ? [20 s prototype](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-timing-prototype-longer.json) ? [6 s pairs](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-timing-prototype-results.json)

The reduced oracle passed with the added M250 stock/Monolith fixture, including native schedule coverage. The existing QJB 201 reduced fixture and all 207 catalog cases passed. Before adoption, verify compatible order coverage across more full-budget partitions and run longer matched replays to at least one actual closure. The prototype remains isolated from the production solver. [Oracle results](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-timing-prototype-oracle.json)

## GPU retry and M250 mount traversal

The two-worker WebGPU retries ranked 384 starting builds per weapon. At the halt, the last saved Max update showed M250 at 0/32 partitions and 30,110,735 mount nodes, with incumbent loss 44.95279. QJB 201 was at 16/32 and 7,045,241 nodes, with incumbent loss 16.92141. The halted retry wrote no final proof report for either weapon. [M250 log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-hour-gpu-20261130-014355/18040000003.log) · [QJB 201 log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/lmg-hour-gpu-20261130-014355/18040000004.log)

In five-second replays of M250's first two partitions, the timing-aware mount bound declined zero calls and passed zero layouts through to calibration. The result held at both the GPU retry cutoff and the tighter 38.81689 cutoff from the older sweep, with all four replays still open. A separate nine-second profile at the tighter cutoff visited 754,728 mount nodes. The bound had 759,131 calls and 726,857 cache hits (95.7%), with zero evictions. About 45% of CPU samples landed directly in the bound and 17% in the mount interval lookup. The most sampled bound lines scanned socket alternatives to recreate the cache signature. The cache paid for that work on hits as well as misses, and equivalent score signatures still led to separate mount traversal. [Cutoff comparison](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-cutoff-probe.json) · [CPU profile](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-root.cpuprofile)

Porting the existing PSG-1 precomputed signature tables to a scratch copy increased the nine-second partition-0 prefix from 776,768 to 859,408 nodes (10.6%) in one pair. The change reduces per-node work. A larger improvement needs to avoid revisiting equivalent mount subtrees, with feasibility, budget, and objective ties preserved. The cache hit rate establishes repetition of score bounds and does not by itself establish subtree equivalence. [Instrumented baseline](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-branch-audit.json) · [Signature trial](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-signature-audit.json)

## Shared solver integration

The shared exact bound now covers the M250 Monolith interval sequence and fire-rate multiplier. It also merges alternate host occurrences of the same QJB 201 timing item at the same socket path before enumerating orders. Distinct paths still get separate timing states. The reduced native oracle checks that the bound includes the actual stock and alternate schedules and reproduces the exhaustive results. [Implementation](../../../tools/branch_score_bounds.mjs) · [Native oracle fixture](../../../tests/native_oracle.mjs)

On the updated solver, the fixed-work check processed 250,001 mount nodes in each of the first two M250 partitions at the earlier 38.81689 cutoff. Both lookup implementations agreed on all output counters, including 217,590 and 217,741 mount cuts and zero layouts. The lookup table took 2.72 and 2.52 s versus 2.49 and 2.38 s for the existing encoder in this pair. A single-value shortcut also took longer in one pass. The shared solver retains the existing encoder. Both partitions remain open at this work limit. [Existing encoder](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-fixed-work-dynamic.json) · [Lookup table](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-fixed-work-table.json) · [Single-value shortcut](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-fixed-work-singleton.json)

## M250 equivalent rail covers

The Max proof now applies the existing rail-cover equivalence check to M250 Detonation slots 19 and 20. The 80-point cover `13160000008` has matching native operations and mount constraints for both 600-point alternatives at each slot. The rule checks host occurrences and verifies that swapping the choices preserves the mount constraints. Min and Balanced still use their original choice sets. [Implementation](../../../tools/exact_ordinary_subtrees.mjs) · [Native fixture](../../../tests/native_oracle.mjs)

For an M250 fixture with all three covers available on each supported slot, both versions closed at the same Max result. Visited mount nodes fell from 54 to 16, with 24 versus 8 resolved layouts. The staged fixture also matched the independent native oracle. [Matched closure](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-leaf-closure.jsonl)

Matched 45-second probes of the first two full-budget partitions at the 38.81689 cutoff all stayed open, with zero layouts reaching calibration in either arm. The prototype removed the same four choices as the scoped implementation. Traversal diverged after pruning, so the node counts at timeout do not measure a reduction in time to close. [Baseline](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-no-leaf-reuse-45s.json) · [Cover reuse](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-leaf-reuse-45s.json)

## One-hour M250 retry and partition audit

The live retry closed its first Max partition by the 361-second update after 40.24 million mount nodes and 1,875 full evaluations. Both workers started with the same default-stock choice and different slot-8 choice sets. Pending partitions contribute zero to the displayed global lower bound. A separate 800 ms probe per partition confirmed that the timing-aware mount bound initializes across all 32 partitions. No layouts reached calibration during those probes.

The two starting roots contribute 1.36 and 0.58 loss points, respectively, below the replay cutoff of 40.78. Both contribute zero for camera and kick. In four-second samples, most cuts occurred after the search had narrowed to seven remaining choice groups. A default-magazine-only diagnostic cut predominantly with twelve groups remaining, while a Monolith-only diagnostic still cut at seven. Those diagnostics use different secondary restrictions, so they motivate a matched magazine-conditioned trial rather than establishing a closure speedup. [Live log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-hour-gpu-20261130-020330/18040000003.log) · [32-partition scan](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-current-partition-scan.json) · [Bound audit](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m250-live-root-audit.json)
