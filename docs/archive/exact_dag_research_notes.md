# Exact DAG research notes (2026-11-18)

Compacted summary of the five 2026-11-18 source-research documents that designed the [optimized exact DAG screening](exact_dag_screening.md) (`exhaustive_screening_improvements`, `exhaustive_scoring_research`, `exhaustive_state_sharing_research`, `exhaustive_storage_order_research`, `partial_state_merging_research`).

## Restored population and seven design pillars

After disabling dominance in all active study engines, the 16-worker exact counter reconfirmed **12,885,654** M4A1 grouped ordinary layouts and **64,429** top-0.5% survivors (`ceil(N/200)`), matching all 395 rows at 160 points ([`exhaustive_population_policy_20261118/validation.json`](../../data/optimizer_validation/exhaustive_population_policy_20261118/validation.json)). (Later bipod-grip policy reduced the allowed population to 12,268,642 / 61,344.)

The research series established seven design requirements implemented in [`tools/archive/optimized_exact_dag.mjs`](../../tools/archive/optimized_exact_dag.mjs) and [`tools/archive/exact_recoil_scorer.mjs`](../../tools/archive/exact_recoil_scorer.mjs):

1. **Compact copy-on-write state storage (`exact_dag_storage.mjs`):** Clone only buckets touched by a part's native alias-expanded write set; intern immutable tuples and ordered replacement/identity sequences (`Float64`/UTF-16 exact keys distinguishing `undefined` and signed `-0`); resolve hash collisions by exact equality; pack `UInt32` provenance arcs with `BigInt` path mass.
2. **Accumulated-state native scoring seam:** Finalize terminal `state.buckets` directly through native `F`/`P`/`L`/`R` (`kernel.mjs`) and trajectory `f` (`attributes.mjs`), bypassing redundant full-calculator `h`/`u` rebuilds and `timedRecoil` re-resolution.
3. **Preserve exact source semantics & rounding:** Native trajectory points are rounded to **five decimal places** (internal caller omits `preservePrecision`), secondary Handling uses unrounded seconds (not rounded display points), and firing schedules/SDK intervals determine fastest-200 ms speed tiers.
4. **Backward dependency closure for smaller certified keys:** Retain raw `initial`/`addend`/`multA`/`multC` buckets for all live scoring, mapping, reference, and fire-control targets (`GRecoil_H/V`, `GRecoil_HShake/VShake`, `GGunkickRandom/Spring`, `GAiming_ADSTime`, `GSprintToFireTime`, main stats `3`/`5`, timing reads). Equal scalar values with differing raw components are **not** equivalent under subsequent operations.
5. **Cross-batch sharing:** Batch-local DAG maps (16 prefixes/batch) miss identical terminal states across batches and workers; persistent worker-local transition caches and affinity routing reduce duplication, while true sub-million evaluation requires cross-worker key ownership.
6. **Deferred alias reconstruction:** Retain weighted terminal equivalence classes during ranking; reconstruct full alias identities only for winning/boundary classes and reconcile `K` globally in canonical code-unit signature order (`exact-shortfall-objectives-cost-code-unit-signature-v1`).
7. **Native-order event DAG:** Interleave fixed root operations and nested leaf choices in source assembly order rather than forcing fallback on every interleaved prefix.
