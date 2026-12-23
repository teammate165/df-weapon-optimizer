# PSG-1 Detonation proof investigation

PSG-1 (`18050000031`) was the slowest certified weapon in the November 29 fixed-layout sweep at 8,908.87 s (2h 28m 29s: Max 7,230.67 s, Min 53.61 s, Balanced 1,624.47 s; Max loss `36.67657799294315` at 800 points). In the targeted rerun with its audited mount-bound signature table, PSG-1 certified in 7,087.43 s (Max 6,442.89 s, Min 45.86 s, Balanced 598.63 s), and in the subsequent Nov 30 WebGPU sweep it certified in 10m 06s.

## Where Max proof work accumulated

In the fixed-layout sweep, PSG-1 traversed 124.65M Max mount nodes and prepared 9,619,121 layout bounds, of which 9,618,566 rejected at the calibration root. Stock partitions 14 (`13040000106`) and 23 (`13040000129`) took 2,436.95 s and 2,393.55 s with zero full evaluations; Balanced also resolved 3.68M layouts with only 216 full evaluations.

In the targeted rerun (compared against M4A1):

| Phase | Weapon | Wall time (s) | Mount nodes | Layouts | Layout-root loss cuts | Full evaluations |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Max | PSG-1 | 6,442.89 | 115,882,085 | 8,914,864 | 8,914,855 | 10 |
| Max | M4A1 | 2,492.65 | 25,207,004 | 280 | 260 | 16 |
| Minimum | PSG-1 | 45.86 | 957,096 | 68,774 | 68,773 | 2 |
| Minimum | M4A1 | 18.95 | 293,913 | 16,304 | 16,298 | 4 |
| Balanced | PSG-1 | 598.63 | 47,227,977 | 3,324,055 | 3,324,048 | 7 |
| Balanced | M4A1 | 1,066.33 | 19,697,145 | 1 | 0 | 1 |

PSG-1's layout callback accounted for 13,318.74 of 35,529.76 summed partition seconds (37.5%), versus 14.15 of 11,624.72 s (0.12%) for M4A1.

## Fixed-incumbent probes and signature table closure

- **Cutoff sensitivity:** At the certified Max cutoff in 12 s probes, partitions 14 and 23 made 87,250 and 89,545 mount cuts with zero resolved layouts; at the first-minute cutoff (`43.649`), they resolved 66 and 152 layouts (partition 23 scored 56 candidates).
- **CPU profile:** At the certified cutoff, 86.6% of samples fell under the mount score bound (`lowerComponents` 41.0% self-time, short native fold 10.3%, additive group folding 8.1%, mount interval lookup 7.0%).
- **LRU vs. frozen admission:** Disabling cache-hit recency updates (freezing admissions at capacity) reduced 8 s node progress from 75,467–78,083 to 70,899–72,546 nodes; LRU was retained.
- **Precomputed signature table:** In unlimited matched closures at the certified Max cutoff (identical node counts, resolved layouts, zero full evaluations, and archives):

| Max partition | Baseline | Signature table | Wall time reduction |
| --- | ---: | ---: | ---: |
| 14 | 1,041.80 s | 934.36 s | 10.3% |
| 23 | 1,055.27 s | 956.16 s | 9.4% |

## Matched mount/layout bounds and asymmetric kick fix

An isolated audit paired the mount floor with the layout-root floor on the first 512 legal layouts entering layout preparation in partitions 14 and 23 after fixing barrel `13020000512`. All 1,024 layouts passed the mount bound and failed the layout-root bound. Pattern and camera floors matched exactly in every pair; the mount kick floor was zero throughout while layout kick added 30.70–31.92 (partition 14) and 30.40–31.61 (partition 23) loss points.

Barrel `13020000512` emits fixed `0.92` random kick and `0.88` spring kick multipliers, triggering the old same-factor guard in `tools/branch_native_ranges.mjs`.

The shared finite kick bound in [`tools/branch_native_ranges.mjs`](../../../tools/branch_native_ranges.mjs#L125) now tracks positive fixed random and spring factors separately (enclosing both native fold orders while sharing calibration sum and Stability scale). Matched barrel-`13020000512` Max trials at the certified cutoff:

| Stock partition | Baseline layouts in 12 s (open) | New layouts to close | New elapsed |
| --- | ---: | ---: | ---: |
| 14 | 15,213 | 0 | 3.90 s |
| 23 | 13,113 | 2 | 3.51 s |

Validated in [`tests/branch_native_ranges.mjs`](../../../tests/branch_native_ranges.mjs) and [`tests/exact_ordinary_mount_bounds.mjs`](../../../tests/exact_ordinary_mount_bounds.mjs). Whole-weapon intact partition timing under the shared fix was subsequently observed in the Nov 30 WebGPU sweep (10m 06s total).
