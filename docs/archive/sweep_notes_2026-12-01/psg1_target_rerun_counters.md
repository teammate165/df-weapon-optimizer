> Archived 2026-12-02: verbatim from `origin/source` (2026-12-01). Condensed into [sweeps/history.md](../../sweeps/history.md).

# PSG-1 and M4A1 Detonation proof counters

The targeted rerun certified PSG-1 in 7,087.43 s and M4A1 in 3,578.02 s at the 800-point cap. The Max phase accounted for 91% of PSG-1 wall time and 70% of M4A1 wall time. Both logs show the final Max loss at the first one-second update and every subsequent Max update (PSG-1 36.67657799294315, M4A1 30.10938408197974). The rerun used native replay of archived witnesses, six workers and 32 partitions per weapon, and up to four weapons concurrently. PSG-1 used its audited mount-bound signature table. M4A1 used the baseline snapshot. [Run setup](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/snapshot.json) · [PSG-1 log](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/18050000031-bd-1.log) · [M4A1 log](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/18010000001-bd-1.log)

| Phase | Weapon | Wall time (s) | Mount nodes | Layouts | Layout-root loss cuts | Full evaluations |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Max | PSG-1 | 6,442.89 | 115,882,085 | 8,914,864 | 8,914,855 | 10 |
| Max | M4A1 | 2,492.65 | 25,207,004 | 280 | 260 | 16 |
| Minimum | PSG-1 | 45.86 | 957,096 | 68,774 | 68,773 | 2 |
| Minimum | M4A1 | 18.95 | 293,913 | 16,304 | 16,298 | 4 |
| Balanced | PSG-1 | 598.63 | 47,227,977 | 3,324,055 | 3,324,048 | 7 |
| Balanced | M4A1 | 1,066.33 | 19,697,145 | 1 | 0 | 1 |

## Where Max proof work accumulated

PSG-1 traversed 4.60 times as many Max mount nodes and reached 8.91 million layouts. Its mount phase made 3.94 million score cuts and 6,649 budget cuts. M4A1 made 16.34 million score cuts and 4.42 million budget cuts on its smaller traversal. PSG-1's stronger, fully resolved layout bound then rejected all but nine of its layouts at the calibration root. The layout callback accounted for 13,318.74 of 35,529.76 summed PSG-1 partition seconds (37.5%), versus 14.15 of 11,624.72 summed M4A1 partition seconds (0.12%). These are sums of elapsed worker timers, and the callback includes native resolution, control and bound preparation, and any remaining tuning work. The low evaluation count localizes the PSG-1 bottleneck to proof traversal and rejection of completed layouts. [PSG-1 report](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/18050000031-bd-1.json) · [M4A1 report](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/18010000001-bd-1.json) · [Frozen layout and mount callbacks](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg-source/tools/exact_ordinary.mjs#L465)

Work was spread across PSG-1's Max partitions. Its median partition elapsed was 1,133 s and its eight longest exceeded 1,394 s. Shards 23 (stock `13040000129`) and 14 (stock `13040000106`) took 2,114 and 1,889 s and together resolved 1,079,843 layouts with zero full scores. M4A1's median partition elapsed was 299 s, with a sharper tail in shards 20 and 21 (stock `13040000114`, split by the secondary path) at 1,494 and 1,373 s. The next M4A1 shard took 545 s. PSG-1 crossed 31/32 Max partitions in the 6,075 s update. M4A1 crossed that mark in the 2,407 s update. PSG-1 finished Balanced faster despite reaching millions more layouts, so layout volume alone does not predict phase wall time across weapons or host load.

The counters establish where the Max proof ran out of early cuts. They do not identify which particular PSG-1 scoring term or choice combination weakens the partial mount enclosure. A candidate explanation is independent relaxation of terms or remaining choices whose best values cannot coexist. Measure the gap between the mount lower bound and fully resolved layout lower bound under matched restrictions and cutoffs before selecting a tighter enclosure. The signature table targets lookup cost. Earlier matched shard closures support that speedup locally, and this whole-weapon run had no matched baseline to isolate its effect. [Prior paired closures](../../psg1_detonation_proof.md#completed-time-to-close-experiment)


## Matched mount and layout bounds

An isolated audit paired the mount floor with the subsequent layout root for the first 512 legal layouts that reached layout preparation in each of two stock partitions, 14 and 23, after fixing barrel `13020000512`. The cutoffs and native source match the targeted sweep. All 1,024 audited layouts passed the mount bound and failed the layout-root bound. Pattern and camera floors matched exactly in every pair. The mount kick floor was zero throughout, while the native layout kick contribution accounted for the entire loss gap.

| Stock partition | Sampled layouts | Layout loss minus mount loss |
| --- | ---: | ---: |
| 14 | 512 | 30.70?31.92 |
| 23 | 512 | 30.40?31.61 |

The native operation trace for the barrel returned a fixed random kick multiplier of 0.92 and a fixed spring kick multiplier of 0.88. The mount kick helper requires both factors to match, and declines each audited branch when it encounters this barrel. The portable norm fallback then contributes zero for varying inputs. The resolved-layout bound can enclose the asymmetric pair, but by then the solver has already mounted the build and prepared its calibration constraints. The audit isolates an actionable core issue on the two slow stocks with this barrel. It does not estimate what fraction of the full 8.91 million rejected layouts came from that barrel. [Audit script](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg1-surviving-leaf-audit.mjs) ? [Paired data](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg1-surviving-leaf-audit.json) ? [Barrel operation replay](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg1-barrel-kick.mjs) ? [Same-factor guard](../../../tools/branch_native_ranges.mjs#L128)

## Shared mount-bound fix

The shared finite kick bound now tracks positive fixed random and spring factors separately, including factors that affect only one axis. It encloses both native fold orders while keeping the calibration sum and Stability scale shared. This applies across the catalog wherever the finite kick path is supported. Inputs outside the existing proof and work limits still use the conservative fallback. [Implementation](../../../tools/branch_native_ranges.mjs#L125) · [Fold-order tests](../../../tests/branch_native_ranges.mjs) · [Native PSG-1 fixture](../../../tests/exact_ordinary_mount_bounds.mjs)

The matched Detonation Max trial replayed the certified cutoff and fixed barrel `13020000512` in both stock subtrees. Both arms used the same checkout and signature lookup, with only the kick bound changed. The baseline remained open at its 12-second limit in both trials. The new bound closed both subtrees.

| Stock partition | Baseline layouts in 12 s | New layouts to close | New elapsed |
| --- | ---: | ---: | ---: |
| 14 | 15,213 | 0 | 3.90 s |
| 23 | 13,113 | 2 | 3.51 s |

The trials cover the barrel-conditioned subtrees. Closure time for the intact stock partitions and the full PSG-1 solve remains unmeasured. [Comparison script](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg1-paired-kick-comparison.mjs) · [Raw comparison](../../../.scratch/detonation-over-ten-minute-rerun-20261129-155937/psg1-paired-kick-comparison.json)
