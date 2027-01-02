# Archived research tools

Retired solver experiments, study runners, reports and runtime fetchers, moved
here on 2026-12-02 (last changes between 2026-11-16 and 2026-11-26). No live
builder, server, Pages export or live test imports them; they are not shipped
and not maintained. Relative imports were rewritten (`./x.mjs` -> `../x.mjs`
for live modules, `../.scratch|vendor|data` -> `../../...`, Python
`parents[1]` -> `parents[2]`) so they still resolve when run from the
repository root, but results are not revalidated. The `vendor/scip-7e68f9ca`
and `vendor/highs-1.15.4` runtimes they use stay on disk.

SCIP / HiGHS / MILP:
- `scip_optimizer.mjs`: historical SCIP-based exact-screen + calibration optimizer. See `docs/archive/scip_reference.md`, `docs/archive/browser_solver_engines.md`.
- `scip_runtime.mjs`: CLI/worker adapter around the pinned SCIP WebAssembly build. See `docs/archive/browser_solver_engines.md`.
- `scip_stat_model.mjs`: linear main-stat and laser-operation model for SCIP. See `docs/archive/scip_reference.md`.
- `scip_objective_model.mjs`: linear outer approximations of recoil objectives for SCIP. See `docs/archive/scip_reference.md`.
- `highs_runtime.mjs`: HiGHS adapter for the same linear models. See `docs/archive/browser_solver_engines.md`.
- `calibration_engine_benchmark.mjs`: fixed-fixture SCIP vs HiGHS calibration benchmark. See `docs/archive/browser_solver_engines.md`.
- `milp_finite_table.mjs`: exact finite-domain MILP table encoding trial. See `docs/archive/milp_browser_trial.md`.
- `fetch_scip_runtime.py` (fetch/verify the pinned SCIP distribution): Removed 2026-12-12 with the vendored SCIP/HiGHS runtimes (`vendor/`); recover them from git history (`git log --diff-filter=D -- vendor`). See `docs/archive/scip_reference.md`.
- `fetch_highs_runtime.py`: fetch the pinned highs-js artifact. No archive doc (mentioned in `docs/builder/development_environment.md`).
- `report_calibration_engines.py`: report for the engine comparison; its browser runner `run_calibration_engine_browser.cjs` was removed 2026-12-12 with the vendored SCIP/HiGHS runtimes (`vendor/`); recover them from git history (`git log --diff-filter=D -- vendor`). See `docs/archive/browser_solver_engines.md`.

Early heuristic search:
- `attachment_gate.mjs`: heuristic attachment screening gate. See `docs/archive/attachment_gate_trial.md`, `docs/archive/top5_attachment_search.md`.
- `optimizer_exploration.mjs`: multistart structural exploration heuristic. See `docs/archive/multistart_optimizer.md`.

Exact DAG screening:
- `optimized_exact_dag.mjs`: layered exact decision-DAG screening kernel. See `docs/archive/exact_dag_screening.md`, `docs/archive/exact_dag_research_notes.md`.
- `exact_recoil_scorer.mjs`: exact recoil scorer used by the DAG kernel. See `docs/archive/exact_dag_screening.md`.
- `exact_dag_storage.mjs`: bounded interning, caches and locality queues for the DAG. See `docs/archive/exact_dag_screening.md`.
- `exact_input_diagnostics.mjs`: disk-backed analysis of scoring cache misses. See `docs/archive/exact_dag_screening.md`.
- `run_optimized_exact_dag.mjs`, `report_optimized_exact_dag.py`, `report_exact_dag_cache.py`: study runner and reports. See `docs/archive/exact_dag_screening.md`.

Merged / exhaustive screening and reductions:
- `merged_screening.mjs`, `ranked_screening_heap.mjs`, `run_merged_screening_study.mjs`, `report_merged_screening.py`, `monitor_merged_screening.py`: merged ranked screening study, its global top-K heap, runner, report and resource monitor. See `docs/archive/m4a1_merged_ranked_screening.md`.
- `validate_exhaustive_screening.mjs`, `run_exhaustive_screening_browser.cjs`, `plot_exhaustive_screening.py`, `monitor_screening_resources.py`: exhaustive screening validation, browser runner, plots and resource sampler. See `docs/archive/m4a1_exhaustive_screening_feasibility.md`.
- `dominance_reduction.mjs`: opt-in M4A1 dominance reduction profile. See `docs/archive/m4a1_dominance_prototype.md`.
- `partial_state_merging_study.mjs`, `investigate_partial_state_roots.mjs`: partial-state collision census. See `docs/archive/m4a1_partial_state_merging_study.md`.
- `analyze_layout_reductions.mjs`: read-only M4A1 layout reduction experiments. See `docs/archive/m4a1_layout_reduction_options.md`.
- `count_m4_grouped_configurations.mjs`: exact weighted M4A1 grouped configuration count. See `docs/optimization/equivalent_attachment_groups.md`.
- `benchmark_solver_browser.cjs`, `plot_solver_study.py`: browser worker-count benchmark and plots. See `docs/archive/m4a1_solver_efficiency_20261117.md`.

- `anytime_optimizer.mjs`: Anytime bounded top-K search, retired 2026-12-06 (requests without a method run Coordinate passes). Imports resolve to the live `tools/` modules. See `docs/archive/anytime_optimizer.md`.

Simulated player:
- `simulated_player.mjs`, `client_kick_curves.json`: a player model that says which of two builds is easier to hold, archived 2027-01-02 because the user's blind ratings did not repeat. Run `node tools/archive/simulated_player.mjs --played` (imports the live `tools/` modules). The curves are frozen at the client version in their `source`; commit `5e40ee7` has the version of `tools/import_client_firing_anim.py` that writes them. See `docs/research/2027-01-02-simulated-test-player.md#blind-repeat`.
- `spray_turn.py`, `spray_ring.py`: how steady the user holds a spray, from a recording: the camera's turn, then the sight ring by template match. They need OpenCV and write to `.scratch/sim-player/clip/`. Same note.

Misc:
- `audit_horizontal_origin.mjs`, `base_horizontal_spans.mjs`: compatibility entry points that just re-run `tools/horizontal_recoil_reports.mjs`. No dedicated doc.
- `match_wiki_names.py`: one-off seeding of missing translation names from a wiki. No archive doc (writes `docs/translation/firearms_wiki_matching.md`).
