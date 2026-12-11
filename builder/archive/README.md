# Archived builder research pages

Retired standalone research pages and their workers, moved here on 2026-12-02
(last substantive changes 2026-11-21; the stat-limits draft redirect 2026-11-28).
They are not shipped by `tools/build_github_pages.py` (which skips this folder),
are not linked from the builder, and are not maintained. Relative imports were
rewritten to `../` so the pages could still resolve against a built site if
copied into an `archive/` subfolder of it, but several also need the retired
SCIP/HiGHS vendor runtimes and `tools/archive/` modules.

- The 16-worker SCIP vs HiGHS calibration comparison page (`calibration-engine-study.*`, `calibration-engine-worker.js`): Removed 2026-12-12 with the vendored SCIP/HiGHS runtimes (`vendor/`); recover them from git history (`git log --diff-filter=D -- vendor`). See `docs/archive/browser_solver_engines.md`.
- `exact-dag-study.html`, `exact-dag-study.js`, `exact-dag-worker.js`: eight-worker optimized exact-DAG screening study for M4A1. See `docs/archive/exact_dag_screening.md`.
- `screening-study.html`, `screening-study.js`: exhaustive ordinary-attachment screening feasibility page. See `docs/archive/m4a1_exhaustive_screening_feasibility.md` and `docs/archive/m4a1_dominance_prototype.md`.
- `solver-diagnostics.html`, `solver-diagnostics.js`: M4A1 worker-count and solver-efficiency diagnostics page. See `docs/archive/m4a1_solver_efficiency_20261117.md`.
- `exact-beta-client.js`, `exact-beta-pool.js`, `exact-beta-worker.js`: four-worker M4A1 Detonation exact beta behind `?exact-beta=1`, reachable only by a request with no search method and a 300 s budget, which the Workshop never sends. Archived 2026-12-02 in the live-site audit. See `docs/optimization/category_rules.md#four-worker-exact-beta`. The exporter now ships only the three `docs/optimization` modules that Exact ordinary imports.
- `stat-limits-draft.html`: redirect to the builder's Optimize tab used while drafting detailed stat limits; the matching `?stat-limits-draft` handler was removed from `builder/app.js`. No dedicated doc.
