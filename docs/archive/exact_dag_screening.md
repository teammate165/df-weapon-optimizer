# Exact DAG screening and top-0.5% ranking

Archived 2026-12-02: superseded by staged Exact ordinary ([category rules](../optimization/category_rules.md)).

2026-11-18. Eight compute workers, no dominance or score-based pruning, preserving exact native default-calibration scores and incoming path multiplicities. This is a separate local/static exact-screening study (`exact-dag-study.html`); the production Generate search uses Anytime, Coordinate passes, or Exact ordinary.

## Exhaustive contract and population

The fixed benchmark fixture is M4A1 (`18010000001`), Detonation (`bd`), Lowest Recoil, 800 attachment points, with Insight 3/7 (`13110000091`) locked at root socket `11`.

- **Current allowed population (with Collapsible Bipod Grip `13140000038` and socket 10/36 exclusions):** **12,268,642** ordinary grouped layouts, selecting `ceil(N/200) = 61,344` at 0.5% ([policy/count validation](../../data/optimizer_validation/bipod_grip_policy_20261118/validation.json)).
- **Historical pre-bipod-grip population (measured in full-run DAG benchmarks below):** **12,885,654** ordinary grouped layouts, selecting `ceil(12,885,654 / 200) = 64,429`.

## Implemented architecture (`optimized_exact_dag.mjs`)

Implemented across [`tools/archive/optimized_exact_dag.mjs`](../../tools/archive/optimized_exact_dag.mjs), [`tools/archive/exact_recoil_scorer.mjs`](../../tools/archive/exact_recoil_scorer.mjs), [`tools/archive/exact_dag_storage.mjs`](../../tools/archive/exact_dag_storage.mjs), and [`tools/archive/exact_input_diagnostics.mjs`](../../tools/archive/exact_input_diagnostics.mjs):

| Component | Implementation | Exactness condition |
| --- | --- | --- |
| Compact state storage | Copy-on-write native bucket maps, immutable interned tuples, monotonic IDs; packed `UInt32` provenance arcs; packed UTF-16 exact binary64 keys (4 code units/value). | Preserves binary64, signed zero, `undefined` values, and native operation order; IDs are never recycled. |
| Accumulated-state scoring | Finalizes raw state with native reference/target/mapping functions and invokes native recoil/timing routines. | Same preset objectives and unrounded Handling seconds; pinned source contract checked at construction. |
| Layered exact caches | Complete scorer-input memo (24 MiB/worker after reallocating the unused 8 MiB objective memo), plus geometry/timing/pattern/reference caches. | Native five-decimal trajectory rounding intact; every native timing read belongs to the input key; eviction recomputes. |
| Certified dead-write projection | Removes unread numeric operations (checked via native `c.numeric(pack, [op])` for alias writes) and projects backward closure of live targets. | Retains all reference replacements and live dependency closure; unsupported floors/tuning/overrides fall back. |
| Affinity & transition reuse | Worker-local persistent transition cache; deterministic remaining-program affinity queues with idle-worker stealing. | Reused numerical successors emit incoming arcs and BigInt mass; no shared mutable provenance. |
| Deferred identities | Scores terminal classes, retains weighted quality groups, reconciles global boundary, reconstructs qualifying identities in strict canonical order. | Whole boundary groups survive until reconciliation; no representative signature replaces aliases. |
| Native-order event DAG | Interleaves fixed attachment operations and nested leaf decisions in source assembly order. | Compares event schedule with native mounted order; unsupported cases retain full enumeration fallback. |

The source dependency certificate covers this immutable M4A1 default-calibration context without ammo, stat floors, or spam controls.

## Full-run measurements (8 workers, 12,885,654 layouts)

| Measurement | Initial DAG baseline | Cache/locality follow-up |
| --- | ---: | ---: |
| Represented original layouts | 12,885,654 | 12,885,654 |
| Batch terminal classes | 8,865,013 | 8,865,013 |
| Actual objective computations | 3,884,405 | **2,979,656** (-23.29%) |
| Input-cache evictions | 3,635,166 | 2,397,823 |
| Input-cache hit fraction | 56.18% | 66.39% |
| Optimized phase wall time (incl. full audit & selection) | 382.29 s | **187.22 s** (-51.03%) |
| Complete wall time (incl. planning, miss logs, native replay) | — | 200.47 s |
| Peak sampled aggregate Node RSS | 3.615 GiB | 3.294 GiB |
| Selected identities reconstructed (all passed uncached replay) | 64,429 | 64,429 |

Exact decomposition of the 2,979,656 objective computations (from complete miss logs across 64 hash-partitioned binary files):
- **Globally distinct certified scoring inputs:** **695,267**
- Additional first computations on other workers: **1,406,582**
- Recomputations after cache eviction: **877,807**

Reaching strictly below one million actual computations requires cross-worker terminal-key ownership with exact result retention or spill rather than larger per-worker caches.

Evidence: [initial full result](../../data/optimizer_validation/optimized_exact_dag_20261118/full/final.json), [cache follow-up result](../../data/optimizer_validation/exact_dag_cache_20261118/full/final.json), [input diagnostics](../../data/optimizer_validation/exact_dag_cache_20261118/full/input-diagnostics.json).

![Cache comparison](../../data/optimizer_validation/exact_dag_cache_20261118/full/cache-comparison.png)

## Ranking semantics (`tools/screening_rank.mjs`)

The exact screening gate uses versioned total-order contract `exact-shortfall-objectives-cost-code-unit-signature-v1` in [`tools/screening_rank.mjs`](../../tools/screening_rank.mjs):
1. BigInt integer threshold `K = (N + 199n) / 200n` (`ceil(N/200)`) independently for ordinary and per-base tactical stages (after minimum-stat floors in tactical).
2. Strict ascending total order: exact numeric floor violation, exact lexicographic objective values, numeric cost (unavailable Warfare cost treated as `0`), and canonical full-configuration key using code-unit comparison (replacing the historical non-transitive pairwise `1e-12` tolerance and `localeCompare`). Signed zero is normalized; nonfinite values are rejected.
3. Multiplicity & boundary ties: `N` is the sum of BigInt incoming path weights, not DAG nodes. A weighted class straddling `K` reconstructs and emits the exact leading alias identities under the total order.

16-worker validation passed all synthetic tie/boundary/BigInt checks and native two-stage suites (`node tests/screening_ranking_workers.mjs`; [`ranking_20261118/validation.json`](../../data/optimizer_validation/ranking_20261118/validation.json)).

## Bipod policy and all-pack mounting census

[`tools/choice_groups.mjs`](../../tools/choice_groups.mjs) automatically excludes dedicated rail bipods (socket `10`), barrel bipods (socket `36`, e.g., AUG `13170000005` and AK-12 `13170000008`), side sights (`31`), lens hoods (`45`), and Collapsible Bipod Grip (`13140000038`), while preserving explicit user locks and ancestor chains.

All-pack census of `assembly.coupling.*.rules` across 69 packs found four dedicated socket-`10` rules (none on `36`):
- RM277 `18010000049` (Barrel `13020000602` → forced `13170000015`)
- M249 `18040000002` (Handguard `13050000325` → forced `13170000010`)
- M250 `18040000003` (always → default `13170000009`)
- Barrett M82 `18060000033` (Handguard `13050000393`/`13050000395` → default `13170000012`)

`choice_groups.constrain` zeroes all excluded slot nodes so default/forced bipods cannot bypass policy. Remaining unimplemented exact-preserving DAG reductions include: (1) separating numeric state from cost-indexed provenance distributions, (2) normalizing continuation labels with per-edge provenance bijections, (3) folding interior deterministic event runs, and (4) component-level suffix liveness.

## Browser study and reproduction

The static export includes `exact-dag-study.html` (8 Web Workers, per-run/per-worker IndexedDB provenance spill, uncached native replay of survivors). Reduced 21,556-layout browser checks passed 108-survivor parity, IndexedDB round-trip, and cancellation cleanup ([`browser-validation.json`](../../data/optimizer_validation/exact_dag_cache_20261118/browser-validation.json)).

```powershell
node tests/archive/optimized_exact_dag_workers.mjs
node tools/archive/run_optimized_exact_dag.mjs
python tools/build_github_pages.py
node tests/archive/optimized_exact_dag_browser.cjs
python tools/archive/report_optimized_exact_dag.py data/optimizer_validation/exact_dag_cache_20261118/full
python tools/archive/report_exact_dag_cache.py
```

Historical research notes that preceded this implementation are compacted in [exact DAG research notes](exact_dag_research_notes.md).
