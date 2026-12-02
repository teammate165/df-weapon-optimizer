> Archived 2026-12-02: verbatim from `origin/source` (2026-12-01). Condensed into [sweeps/history.md](../../sweeps/history.md).

# Slow certified Detonation searches

The frozen fixed-layout sweep used Lowest Recoil, 20 shots, each weapon's catalog budget, unlimited runtime, up to four concurrent weapons, six worker threads per weapon, and 32 partitions per phase. This review covers every certified weapon over 600 seconds except PSG-1, which has a separate investigation. The runs share the host, so partition elapsed times include contention. [Sweep status](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/status.json) · [Frozen revision and source hashes](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/snapshot.json).

| Weapon | Total (s) | Max (s) | Min (s) | Balanced (s) | Final Max loss first logged (s) | Evidence |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| M4A1 | 3,397 | 2,323 | 26 | 1,049 | 1,204 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000001-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000001-bd-1.log) |
| PTR-32 | 2,613 | 1,933 | 13 | 667 | 1,264 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000024-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000024-bd-1.log) |
| SR-25 | 2,435 | 1,318 | 103 | 1,014 | 542 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000007-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000007-bd-1.log) |
| SVD | 2,093 | 1,113 | 21 | 960 | 903 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000004-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000004-bd-1.log) |
| AKM | 1,906 | 1,191 | 15 | 699 | 301 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000006-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000006-bd-1.log) |
| K416 | 1,713 | 925 | 146 | 641 | 362 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000013-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000013-bd-1.log) |
| G3 | 1,703 | 1,144 | 31 | 528 | 121 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000023-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000023-bd-1.log) |
| M16A4 | 1,685 | 681 | 50 | 953 | 483 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000014-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000014-bd-1.log) |
| CAR-15 | 1,192 | 438 | 42 | 712 | 61 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000031-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000031-bd-1.log) |
| AK-12 | 764 | 376 | 26 | 363 | 121 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000018-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000018-bd-1.log) |
| SCAR-H | 679 | 259 | 99 | 321 | 61 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000021-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000021-bd-1.log) |
| SMG-45 | 677 | 306 | 87 | 284 | 241 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18020000006-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18020000006-bd-1.log) |
| SVCH | 620 | 260 | 53 | 307 | 121 | [Report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000033-bd-1.json) · [Log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000033-bd-1.log) |

Phase durations come from the phase reports. Total and log timestamps use the solve clock. Values are rounded independently. The first log showing the final Max loss is an upper bound on when the witness was found. For example, G3 had its final Max loss by 121 s and closed Max at 1,144 s. SVD reached its final logged Max loss much later, at 903 s in a 1,113 s phase. Faster starts have different potential in those two cases.

Partition durations are individual wall times and can overlap. The frozen solver's `calibration_ms` wraps layout scoring for enumerated layouts, including preparation and any root bound that exits before a full recoil evaluation. Layout-root loss cuts count rejection after a layout is reached. Boolean evaluations count instructions evaluated by the feasibility machinery and are reported for Min and Balanced. Use these counts and cache evictions to choose profiling targets and measure exclusive CPU time in the replay. [Frozen layout timing](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/exact_ordinary.mjs#L628) · [Frozen Boolean checks](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/source/tools/mount_search.mjs#L49).

## M4A1

Max partitions 20 and 21 both fix stock `13040000114`, with separate path `11` choice groups. They took 1,360 s and 1,250 s, respectively. Partition 20 visited 4.50M nodes, spent 3.6 s in layout scoring, and recorded 2.14M bound-cache evictions even at 32,768 entries. The same two partitions led Balanced (495 s and 506 s) and reached zero layouts in that phase.

Split the two stock/optic partitions along another independent mount path. Compare completion with the same six workers and check the cost of lost cache locality. Test a smaller exact cache key separately. An older barrel-partition replay reduced a fixed 100,000-node prefix from 5.20 to 4.47 s with a larger cache, while the latest slow Max shard already uses that larger limit. [Historical cache test](../../development_handoff.md#ak-12-m4a1-and-ptr-32-proof-speed-experiments).

## PTR-32

Max rejected 1,833,953 of 1,834,316 layouts at their loss root. Stock `13040000128` alone occupied partition 21 for 859 s, including 287 s in layout scoring, with 150,152 layouts and zero full scores. Balanced reached 791,348 layouts and layout scoring occupied 42% of summed partition time.

Replay the earlier asymmetric random/spring kick bound on latest Max partition 21. First count whether barrel `13020000512` and the same-factor guard account for its root rejections. The earlier partition 26 prefix cut 89,802 branches versus 711 and reached 32 layouts versus 8,078, while its 100,000-node run took 4.70 s versus 4.20 s and stayed open. Also test an early exact rejection key for Balanced. [Historical kick test](../../development_handoff.md#dynamic-mount-bound-cache-and-ptr-32-kick-probe).

## SR-25

Max partition 8 (stock `13040000107`, path `11` group) spent 439 s across 1.37M nodes with zero resolved layouts or full scores. Balanced logged 2.65B Boolean evaluations, the largest count in this group, with just 440 reached layouts. Its slowest partition was 2 (stock `13040000104`, 342 s).

Profile exact feasibility and bound-key work on Balanced partition 2. A/B a cheap price/score cut before compatibility checks and an incremental Boolean feasibility pass, holding the phase cutoffs fixed. Keep the Max partition 8 replay as a separate cache-key/work-per-node test.

## SVD

The default path `2` choice with a path `11` group (partition 0) took 526 s in Max and 536 s in Balanced. Its layout-scoring times were 209 s and 252 s. Across both phases 2,342,199 layouts reached scoring, and 2,340,287 registered strict loss cuts at the layout root.

Port the audited first-rejection group certificate to latest partition 0 and measure it independently in Max and Balanced. Require the identical loss-relevant suffix and a valid phase cutoff across every retained member. The earlier SVD certificate took 7.54 s versus 16.57 s for the same 889 groups against a deferred-order baseline and stayed open in a timed continuation. [Audit](../../../.scratch/detonation-global-sweep/svd-investigation/certificate-audit.json) · [Fixed-work trial](../../../.scratch/detonation-global-sweep/svd-investigation/certificate-fixed-use.json).

## AKM

Max partitions 17 and 24 (stocks `13040000113` and `13040000181`) took 298 s and 295 s with 31 and nine layouts, and zero full scores between them. Max logged 8.39M cache evictions on 16.73M bound requests. Balanced spent 699 s resolving only 392 layouts and issued 1.24B Boolean evaluations.

Replay exact cache key compression on Max 17 and 24 and report calls, misses, evictions and fixed-work time. For Balanced partition 11, measure a cheap correlated loss/price cut before feasibility. Historical Max budget tightening at full budget directly cut only 54 branches in a five-second probe. [Historical budget probe](../../development_handoff.md#budget-aware-detonation-max-mount-bounds).

## K416

Max partitions 6 and 16 (stocks `13040000107` and `13040000112`) took 357 s and 262 s and never reached layout scoring. Partition 6 also led Balanced at 258 s. Min accounted for 146 s, with 202,983 root loss cuts across 202,994 layouts. Its two longest partitions both fixed stock `13040000106`.

Split Max/Balanced partition 6 within its optic group after verifying complete coverage. Test moving the strict Min layout-root rejection ahead of full layout setup on Min partitions 4 and 5, where setup consumed 53 s and 47 s.

## G3

Max partitions 22 and 23 (stocks `13040000128` and `13040000129`) took 496 s and 376 s, reached 124,025 layouts together, and registered zero full scores. Max cut 919,223 of 919,442 layouts at the root. Balanced partition 22 still reached 37,497 layouts with 89 s in layout scoring and zero full scores.

Probe missing mount-level loss terms against layout roots on both stocks, and test strict rejection reuse over locally equivalent layouts before tuning setup. The hot stock overlaps PTR-32, which makes it a comparison fixture for a shared mechanism. Stock overlap alone leaves the cause open.

## M16A4

Balanced visited 38.60M nodes with 72 full scores. Partition 2 (stock `13040000104`, one path `11` group) led both Max and Balanced. In Balanced it took 424 s, spent 6.8 s in layout scoring, and recorded 568,151 bound-cache evictions.

Measure the Burst joint barrel/muzzle bound in latest Balanced partition 2 at the actual Balanced cutoffs. Compare whole-subtree closure to cheap incremental feasibility and bound-cache variants. Historical joint conditioning raised Max root floors but left both measured partitions open, and a post-setup rejection cache made the 95,000-node prefix slower. [Joint bound](../../development_handoff.md#m16a4-joint-barrel-and-muzzle-bound-probe) · [Rejection reuse](../../development_handoff.md#m16a4-equivalent-layout-rejection-probe).

## CAR-15

Balanced took 712 s, visited 11.90M nodes, and reached 166 layouts. Partitions 2 and 6 (stocks `13040000104` and `13040000106`, with path `11` groups) led both Max and Balanced. They took 281 s and 268 s in Balanced. That phase applied 5.29M mount cuts and recorded 5.02M bound-cache evictions.

A/B a compact exact key for the Balanced mount bound and measure whether pruning earlier by cost saves key construction. Use partitions 2 and 6 to check that speed gains hold across the two stocks.

## AK-12

Max and Balanced took 376 s and 363 s. The longest Max partition (30, stock `13040000225`) took 94 s and reached three layouts. The longest Balanced partition (21, stock `13040000119`) took 101 s and reached one. Balanced recorded 2.96M cache evictions on 5.21M bound requests.

Try a memory-capped Balanced cache sizing or locality change first. The historical Max barrel-partition test improved 100,000-node time from 4.23 to 3.09 s at 32,768 entries. Repeat on the current stock partitions to establish whether reuse transfers. [Historical cache test](../../development_handoff.md#ak-12-m4a1-and-ptr-32-proof-speed-experiments).

## SCAR-H

Balanced took 321 s and performed 628M Boolean evaluations for 194 resolved layouts. Max partitions 31 and 30 reached none, as did Balanced's longest partitions 28 and 27. Min took 99 s, with 101,652 layout-root rejections and the lowest average number of active partitions among these Min phases (4.2 of six).

Profile Balanced partition 28 for feasibility and cache-key cost. For Min, queue smaller disjoint splits of partitions 8 and 12 (stocks `13040000104` and `13040000106`), each of which reached 11,721 layouts. Compare whether splitting or moving the root test earlier saves more wall time.

## SMG-45

Max and Balanced reached only 756 and 321 layouts. Balanced partition 8 (stock `13040000092`, path `11` group) and 28 (stock `13040000185`) each spent about 74 s and reached zero layouts. In Min, partitions 14 and 10 each reached 13,202 layouts and spent about 20 s inside layout scoring.

A/B a narrower Min root rejection program before full setup on partitions 14 and 10. Profile Balanced partition 8 separately for cache keys and feasibility. Its 34% bound-cache hit rate makes increasing capacity alone an untested choice.

## SVCH

Balanced visited 4.40M nodes and performed 1.52B Boolean evaluations with just 61 layouts. Its slowest partition 7 (stock `13040000105`, path `11` group) spent 76 s with 0.12 s inside layout scoring. Max partition 31 took 79 s and reached no layouts.

Prioritize incremental or compiled feasibility checks on Balanced partition 7, measuring changed constraint states and time per fixed subtree. Use the current Max partition 31 to validate any check-order change independently of the old sweep's loose root-bound diagnosis.

## Verification for the proposed changes

Replay the listed partitions with the final certified witnesses and each phase's original cost and loss rules. Compare completion of the same legal subtree and record mount nodes, bound calls and evictions, Boolean evaluations, layouts, full recoil evaluations, and wall time. For partition splitting, verify disjoint coverage and test at the original six-worker concurrency. For reused rejections or changed bounds, verify all affected cases against a reduced exhaustive oracle and replay the three final witnesses and costs. Then time representative complete solves to capture cache memory and worker contention. This review used archived reports and logs. The proposed changes have no new closure or end-to-end timing measurements.
