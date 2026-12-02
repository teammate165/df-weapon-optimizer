> Archived 2026-12-02: verbatim from `origin/source` (2026-12-01). Condensed into [sweeps/history.md](../../sweeps/history.md).

# PSG-1 Detonation proof investigation

PSG-1 was the slowest certified weapon in the latest fixed-layout sweep at 8,908.87 seconds (2h 28m 29s). Max took 7,230.67 seconds, Minimum 53.61 seconds, and Balanced 1,624.47 seconds. Its Max loss was 36.67657799294315 at the 800-point Detonation cap. [Certified report](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000031-bd-1.json) · [Sweep log](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000031-bd-1.log)

## Two distinct costs

1. **Finding a tight incumbent.** The earliest log with the winning Max recorded 4,089 seconds and 17 of 32 partitions closed. The previous first-minute loss was 43.649, and the result was still improving after an hour. Max finished another 3,142 seconds later at the same 4,796 full evaluations. Replay the certified start as a control before measuring proof throughput. For a new catalog where such a witness is unavailable, test prioritizing the witness's stock and barrel neighborhood during seeding and validate any candidate natively.
2. **Proving the remaining subtrees.** Max traversed about 124.65 million mount nodes. Of 9,619,121 prepared layout bounds, 9,618,566 rejected at the calibration root. Partition 14 (stock 13040000106) took 2,436.95 seconds and resolved 608,797 layouts with zero full evaluations. Partition 23 (stock 13040000129) took 2,393.55 seconds and resolved 524,990 layouts, also with zero scores. Those same stock subtrees were slow in Balanced. Balanced resolved 3.68 million layouts and made only 216 full evaluations. Faster per-build scoring cannot address the bulk of this work. [Partition counters](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18050000031-bd-1.json)

## Fixed-incumbent probes

The frozen solver ran partitions 14 and 23 for 12 seconds apiece with their full legal sets. At the certified Max cutoff, the partitions made 87,250 and 89,545 mount cuts with zero resolved layouts. At the first-minute cutoff, they resolved 66 and 152 layouts, and partition 23 scored 56 candidates. All probes remained open. This isolates cutoff sensitivity in two prefixes, with no evidence that replay alone would eliminate the long proof tail. [Certified cutoff](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-fixed-cutoff-probe.json) · [Earlier cutoff](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-early-cutoff-probe.json)

In the certified-cutoff CPU profile, 86.6% of samples included the mount score bound. Its lower-component function alone had 41.0% self-time, the short native fold 10.3%, additive group folding 8.1%, and mount interval lookup 7.0%. Since the sampled prefix resolved no layouts, these percentages describe the mount-bound-heavy prefix. They should not be applied to the entire 2h Max phase, where layout-bound preparation accounted for roughly a third of summed partition time. [CPU profile](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-max-14-23.cpuprofile) · [Mount bound](../../../tools/branch_score_bounds.mjs) · [Layout bound](../../../tools/exact_ordinary_bounds.mjs)

A scratch A/B disabled cache-hit recency updates. In this implementation that also freezes admissions at capacity, so it is **not FIFO**, despite the scratch variant label. Across two alternating eight-second paired trials on partition 14, the frozen-admission variant visited 70,899?72,546 nodes versus 75,467?78,083 with the existing LRU. All runs stayed open. Keep LRU for now and target key formation rather than simply turning off recency. [Cache replay](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-cache-replay.json) ? [Script](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-cache-replay.mjs)

## Experiments to prioritize

1. **Replay the existing winner before traversal.** Use identical budgets, objective, partitions and scorer, then measure Max wall time with and without the known start. The paired 12-second prefixes establish earlier pruning but no measured time-to-close gain.
2. **Reduce the cost of a bound cache hit.** The hot path rebuilds branch possibility arrays and sorts semantic groups before looking up the bound. Test a compact, incrementally maintained signature for unchanged branch intervals. Include remaining budget and actual affordable choice identities when the priced bound uses them. Verify every bound against the original on the same prefix before checking elapsed time to close.
3. **Move repeatable layout rejection earlier.** Audit whether the prepared loss programs repeat across variants that change only cost or Handling. Build a cheap key only from native-order scoring inputs and remaining tune positions. Cache a strict rejection, never a computed candidate or legality result, and verify representative coverage against full native preparation. In Balanced, include the price-dependent cutoff and reuse only when it is at least as strict.
4. **Split the proven long stock subtrees earlier.** Test subdividing stocks 13040000106 and 13040000129 by an independent root slot and scheduling their jobs early. Validate disjoint coverage and report total nodes and maximum worker tail. This can lower wall time even if total proof work does not fall. [Partition planner](../../../tools/exact_ordinary_partitions.mjs)

The fastest route to actionable timing evidence is to compare stock partitions 14 and 23 at the certified cutoff, then extend successful changes to Balanced. Preserve exact witness replay and certificate parity. A short prefix with better counts is not a full proof benchmark.


## Completed time-to-close experiment

All four unlimited runs closed at the certified Max cutoff. Baseline and signature-table treatment matched node counts, resolved layouts, zero full evaluations and archives within each pair.

| Max partition | Baseline | Signature table | Wall time reduction |
| --- | ---: | ---: | ---: |
| 14 | 1,041.80 s | 934.36 s | 10.3% |
| 23 | 1,055.27 s | 956.16 s | 9.4% |

The pairs ran concurrently on the same host. These are two partition-level timing comparisons. End-to-end Max, Balanced and other weapons remain unmeasured. [Status and results](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-time-to-close/status.json) ? [Audit](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-table-audit.json) ? [Replay driver](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/psg1-time-to-close.mjs)
