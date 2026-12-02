# Exhaustive gate speed layers (2026-11-16)

Historical benchmarks for the superseded two-stage top-5% exhaustive screen. The underlying modules ([`tools/mount_search.mjs`](../../tools/mount_search.mjs), [`tools/scoring_bounds.mjs`](../../tools/scoring_bounds.mjs), [`tools/branch_score_bounds.mjs`](../../tools/branch_score_bounds.mjs)) were subsequently adapted for Anytime and Exact ordinary search.

## Cached legality counting and bounded source scoring (`optimizer_screening_speed`)

- `mount_search.mjs` compiled a request-local mounting plan, simplified Boolean residual constraints, memoized subtree counts (`BigInt`, up to 20,000 count entries / 50,000 Boolean AST nodes), and multiplied remaining independent domain sizes (`2^60` checked in one node; 583,569-config domain in 298 nodes).
- `scoring_bounds.mjs` reused equivalent primary-score groups (up to 2,048 entries) using a pinned calculator hook in `prepare_project_runtime.py` (`attributes.unmodified.mjs` preserved).
- **Speedups (5% gate, screening only):** P90 Detonation 80: `8,558 ms → 2,593 ms` (3.30×; 711/939 candidates cut by bounds, 20 distinct bounds calculated); P90 Detonation 20: `429 ms → 172 ms` (2.49×); G18 Detonation 200: `112 ms → 73 ms` (1.54×).
- Persistent evidence: [`data/optimizer_validation/subtree_bounds_20261116.json`](../../data/optimizer_validation/subtree_bounds_20261116.json).

## Incremental legality and branch score bounds (`incremental_branch_screening`)

- `mount_search.mjs` precomputed reverse Boolean dependencies so only affected constraints/bounds were re-evaluated on choice/restore.
- `branch_score_bounds.mjs` enclosed numeric bucket intervals, mutually exclusive path choices, Bezier cubic curve hulls, and firing timelines, pruning at 2–4 remaining layers (budgeted to 5% of elapsed screening time) once the top-5% heap filled.
- **M4A1 40-point Detonation medians:** Lowest Recoil `1,367 ms → 394 ms` (3.47×; incremental-only `399 ms`); Highest Agility `1,192 ms → 338 ms` (3.52×; incremental-only `321 ms`). Rank constraint checks dropped from ~8.2M to 348,000. Incremental legality provided the main speedup at 40 points.
- Persistent evidence: [`data/optimizer_validation/branch_screening_20261116.json`](../../data/optimizer_validation/branch_screening_20261116.json).
