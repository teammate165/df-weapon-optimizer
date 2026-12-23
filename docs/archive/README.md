# Research archive

These reports record earlier experiments, benchmark configurations, historical TODO snapshots, release logs and withdrawn work. For current behavior and open validation, see the [documentation index](../README.md) and [project backlog](../../TODO.md). Archived code lives in `tools/archive/`, `tests/archive/` and `builder/archive/`.

## Solver roadmap and engines (archived 2026-12-02)

- [Solver recommendation](solver_recommendation.md): initial production-readiness plan and research roadmap; release gates moved to the problem definition.
- [Optimization algorithms and browser engines](algorithm_comparison.md): exact and heuristic approaches compared for screening, calibration and interactive search.
- [Optimization benchmark results](optimization_benchmark_results.md): three-output certificate prototype and game-model evidence; raw data in [optimization studies](optimization_studies/).
- [Browser solver engines](browser_solver_engines.md): SCIP/HiGHS 16-worker calibration benchmark, plus the merged MILP engine and CP/SMT/Pages hosting audits.
- [SCIP reference optimizer and staged screening](scip_reference.md): retired 2026-11-16; `tools/scip_mount_model.mjs` remains live.
- [Exact DAG screening and top-0.5% ranking](exact_dag_screening.md): superseded by staged Exact ordinary.
- [Anytime Web Worker efficiency](anytime_worker_efficiency.md): worker admission, calibration reuse and scoring fast-path measurements.
- [Shared native stat calculation](shared_stat_calculation.md): cache contract, limits and timings; a live summary is in the problem definition.
- [Optimization study outputs](optimization_studies/): unreferenced M4A1 study JSON outputs and the three-output benchmark scripts moved from `docs/optimization/`.

## Attachment screening and solver experiments

- [Attachment screening trial](attachment_gate_trial.md) and [five-weapon comparison](attachment_gate_five_weapons.md)
- [Top-5% gate and full-budget trials](top5_full_slot_and_budget_trials.md) and [Top-5% gate optimization search](top5_attachment_search.md)
- [Exhaustive gate speed layers](exhaustive_gate_speed_layers.md) and [multistart optimizer trial](multistart_optimizer.md)
- [Browser MILP trial](milp_browser_trial.md) and [SCIP/WASM feasibility](scip_wasm_feasibility.md)

## Earlier M4A1 screening studies

- [Exhaustive screening feasibility](m4a1_exhaustive_screening_feasibility.md), [layout reduction options](m4a1_layout_reduction_options.md), and [dominance prototype](m4a1_dominance_prototype.md). The [exact DAG research notes](exact_dag_research_notes.md) record the subsequent policy, scoring, state-sharing, and partial-state merging studies.
- [Worker efficiency study](m4a1_solver_efficiency_20261117.md) and [partial-state merging census](m4a1_partial_state_merging_study.md). See the [merged ranked screening report](m4a1_merged_ranked_screening.md) for the implemented repeat run.

## Withdrawn work and historical logs

- [GitHub Pages release log](pages_release_log.md): dated releases moved out of the deployment guide (2026-12-02).
- [Native weapon-code research and withdrawn implementation](weapon_import_codes.md)
- [Historical project TODO log](project_todo_history.md), including the [2026-12-02 trim](project_todo_history.md#2026-12-02-trim) snapshot
- Handoffs: [2026-12-04](handoff_2026-12-04.md), [2026-12-12](handoff_2026-12-12.md), [2026-12-20](handoff_2026-12-20.md); [workflow retro, 2026-12-04](workflow_retro_2026-12-04.md)
- [Implementation plans](plans/) of shipped features; their designs stay in [specs](../superpowers/specs/)

## Node solver, Exact ordinary (retired 2026-12-21)

- [Performance measurements](node_solver_performance.md), [computation audit](computation_audit.md) and [modularity review](solver_modularity_review.md)
- [Search partitions](exact_search_partitions.md) and [category rule studies](category_rule_studies.md) (G18 reference, M4A1)
- [WebAssembly spike](wasm_solver_spike.md): why the Rust solver replaced it on the site
- Sweeps: [2026-11-30 to 12-04](sweeps/node_sweeps.md), [earlier history](sweeps/history.md); stalls: [AS Val](sweeps/asval_detonation_stall.md), [M250 and QJB 201](sweeps/m250_qjb201_proof_stalls.md), [PSG-1](sweeps/psg1_detonation_proof.md), [SVCH and AN-94](sweeps/exact_ordinary_slow_configurations.md)
