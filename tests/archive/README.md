# Archived research tests

Tests and browser validations for retired research code, moved here on
2026-12-02 (last changes between 2026-11-16 and 2026-11-21). They are not part
of the maintained suite and are not expected to pass. Imports were rewritten to
resolve from this folder (`../../tools/...`, `../../tools/archive/...`,
`../../.scratch/...`); most need a prepared `.scratch/calibration-check`
runtime and `.scratch/github-pages-site/data`, and the browser `.cjs` files need
a site build that still contained the retired research pages.

- `attachment_gate.mjs`: heuristic attachment gate. See `docs/archive/attachment_gate_trial.md`.
- `optimizer_exploration.mjs`: multistart exploration heuristic. See `docs/archive/multistart_optimizer.md`.
- `multistart_browser.cjs`, `top5_engine.mjs`: compatibility shims for old validation commands. See `docs/archive/multistart_optimizer.md`, `docs/archive/top5_attachment_search.md`.
- `milp_finite_table.mjs`: finite-table MILP encoding. See `docs/archive/milp_browser_trial.md`.
- `scip_engine.mjs`: SCIP optimizer checks. `scip_model.mjs` (linear-model checks against the SCIP runtime): Removed 2026-12-12 with the vendored SCIP/HiGHS runtimes (`vendor/`); recover them from git history (`git log --diff-filter=D -- vendor`). See `docs/archive/scip_reference.md`.
- `scip_browser.cjs`: compatibility shim that runs `anytime_browser.cjs`. See `docs/archive/scip_reference.md`.
- `dominance_reduction.mjs`: dominance reduction profile. See `docs/archive/m4a1_dominance_prototype.md`.
- `merged_screening_components.mjs`: merged ranked screening heap vs full-sort oracle. See `docs/archive/m4a1_merged_ranked_screening.md`.
- `exhaustive_population_policy.mjs`: merged-screening population policy check (writes `data/optimizer_validation/exhaustive_population_policy_20261118`). No dedicated doc.
- `optimized_exact_dag_workers.mjs`, `optimized_exact_dag_browser.cjs`: exact-DAG worker and browser validation. See `docs/archive/exact_dag_screening.md`.
- `bipod_grip_policy.mjs`: bipod/grip policy check on the exact DAG. See `docs/optimization/category_rules.md`.
- `exhaustive_screening_browser.cjs`: screening study page validation. See `docs/archive/m4a1_exhaustive_screening_feasibility.md`.
- `exact_beta_pool.mjs`, `exact_beta_browser.cjs`: exact-beta merge rules and browser path (archived with `builder/archive/exact-beta-*.js` on 2026-12-02).
- `anytime_optimizer.mjs`, `parallel_search.mjs`, `anytime_browser.cjs`, `parallel_search_browser.cjs`, `exhaustive_local_browser.cjs`: Anytime engine and its parallel browser workers, archived 2026-12-06 with `tools/archive/anytime_optimizer.mjs`. See `docs/archive/anytime_optimizer.md`.
- `simulated_player.mjs`: simulated player, archived 2027-01-02; `node tests/archive/simulated_player.mjs <export>/data` passed then. See `docs/research/2027-01-02-simulated-test-player.md`.
- `solver_diagnostics_browser.cjs`: solver diagnostics page smoke test. See `docs/archive/m4a1_solver_efficiency_20261117.md`.
