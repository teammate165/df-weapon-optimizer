# Documentation index

Use the maintained documents below for current behavior. Research findings describe pinned source snapshots; they do not establish Global/Garena-client verification. [TODO](../TODO.md) owns open requirements and progress; it is not a runtime specification. Terms are defined in the [glossary](../GLOSSARY.md).

The Workshop offers two search methods: the Rust solver as **WASM** (default; exact) and **Coordinate passes** (heuristic; also the engine for requests that name no method). The local builder adds **Rust (local)**, the same solver run natively. The SCIP solver was retired on 2026-11-16, but `tools/scip_mount_model.mjs` is still the live mount compiler.

Documents marked *generated* are written by a script; refresh them through that script rather than editing by hand.

## Builder and deployment

- [Builder setup, interaction and validation](../builder/README.md)
- [Development environment](builder/development_environment.md): local setup, live solver monitor and exact-search traces
- [GitHub Pages deployment](builder/github_pages.md): export, preview and catalog exact checks; dated releases are in the [release log](archive/pages_release_log.md)
- [Progress reporting](builder/progress_reporting.md): compact reporting formats and token measurements
- [Solution preview](builder/solution_preview.md): shared solution presentation and context lifecycle
- [Workshop UI standards](builder/ui_standards.md): shared UI modules (dialogs, popovers, toggles, charts, stat registry), CSS tokens and layout rules for live-site changes
- [Weapon composition](builder/weapon_composition.md): composed art, [portrait loading/cache](builder/weapon_composition.md#portrait-loading-and-browser-caching) and [portrait audit](builder/weapon_composition.md#builder-portrait-audit)

## Optimization

- [Problem definition](optimization/problem_definition.md): current implementation map, release gates, research contract and burst capture protocol
- [Category rules](optimization/category_rules.md): Max, Min (60%) and Balanced for Detonation, Max and alternates for Operations
- [Pruning proofs](optimization/pruning_proofs.md): soundness obligations for bounds and pruning
- [Solver performance](optimization/solver_performance.md): standards for speed changes, regression set and core use on Windows
- [Rust solver GPU stages](optimization/rust_gpu_stages.md): milestone 5 verdict (no GPU stage adopted), GPU round-trip cost, incumbent and filter ceilings
- [Rust solver CPU speed](optimization/rust_cpu_speed.md): milestone 6, thread scaling and m5 vs m6 per benchmark case, deferred tunings, bounded frontier, closed gaps
- [Equivalent attachment groups](optimization/equivalent_attachment_groups.md): equivalent sights, lasers, magwells and patches
- [Recoil generator](optimization/recoil_generator.md): Lowest Recoil objective, sideways weight, perceived recoil score, Coordinate passes and request format
- [Highest Agility](archive/agility_optimizer.md) (removed 2026-12-21)

## Sweeps

- [Sweep status](sweeps/README.md)
- [Rust solver stall log](sweeps/rust_profile_stalls.md)

## Recoil research

- [Perceived-recoil score proposal](recoil/perceived_recoil_score.md): unfinished measurement definition, separate from the implemented optimizer loss
- [Absolute kick and sway sources](recoil/absolute_kick_and_sway_sources.md): Gun Stability RMS display and source trace
- [Timed recoil paths](recoil/timed_recoil_paths.md) and [recoil chart mannequin scale](recoil/mannequin_scale.md)
- [QJB 201 firing schedule](recoil/qjb201_firing_schedule.md) and [AN94 automatic timing](recoil/an94_automatic_timing.md) ([spatial trace](recoil/an94_automatic_timing.md#an94-opening-recoil-source-trace), [reset-delay evidence](recoil/an94_automatic_timing.md#an94-accelerated-sequence-reset-delay))
- [Hip accuracy and spread](recoil/hip_accuracy_and_spread.md)
- Horizontal recoil: [20-shot origin distance](recoil/horizontal_recoil.md) (*generated*, includes the historical span-metric appendix), [selected fastest-200 ms metric and window trials](recoil/horizontal_window_speed_trial.md) (*generated*). Superseded but still linked: [10-shot comparison](recoil/horizontal_recoil_first_10.md) (*generated*) and [total travel speed diagnostic](recoil/horizontal_recoil_speed.md) (*generated*). The recoil generator owns production scoring.

## Game mechanics and catalog

- [Weapon mechanics from the game client](mechanics/game_client_weapon_mechanics.md): one trigger pull from the client's own tables (recoil, spread, kick, attachments), and what it confirms in our model
- [Weapon calibration](mechanics/weapon_calibration.md) ([precision](mechanics/weapon_calibration.md#calibration-precision-and-optimization), [deployed source trace](mechanics/weapon_calibration.md#dfttk-calibration-deployed-source-trace))
- [Catalog sync and prices](mechanics/catalog_sync_and_prices.md): database synchronization, Operations price refresh and Garena data-fetching assessment
- [Special effects and lasers](mechanics/special_effects_and_lasers.md): laser stacking policy and special-effect coverage gaps
- [DFTTK builder capabilities](mechanics/dfttk_builder_capabilities.md) and [main-stat effects](mechanics/dfttk_stat_effects_source.md)
- [Minor stat relationships](mechanics/minor_stat_relationships.md): which detailed stats move together, trade off, or are fixed copies, measured over every single change and random builds on all weapons
- [Simulated test player](research/2027-01-02-simulated-test-player.md): a mouse-motion model fires the played builds; it does not beat the felt recoil score; closed and archived
- [Lean solver rewrite](research/2026-12-29-lean-solver-rewrite.md): principles behind the solver, what each rule is worth in CPU cycles, and the plan for a smaller one
- [Recoil isolation builds](research/2026-12-20-recoil-isolation-builds.md): which recoil stats move together, and AKM and M4A1 builds that move one element (pattern size, pattern shape, kick, shake) with the rest within ±5%, for in-game testing
- [Weapon base perceived recoil](research/2026-12-24-weapon-base-perceived-recoil.md): absolute perceived recoil score of every stock weapon, and of each weapon with the parts that change its fire rate, fire mode or firing schedule
- [Kick, fire rate and sway tests](research/2026-12-25-kick-fade-and-sway-tests.md): how low kick needs to be, how fast it fades between shots, and what sway does, from matched builds in game
- [Weapon recoil ceiling](research/2026-12-24-weapon-recoil-ceiling.md): the certified least perceived recoil each of those entries can reach, in all three modes
- [Weapon stat response curves](mechanics/weapon_stat_response_curves.md) and the [interactive curves page](../data/stat_curves/index.html)
- [Upstream repository map](delta_gun_tierlist_repo_map.md)

## Translation and validation worksheets

- [Translation desk](../translation/README.md) and [weapon identity/duplicate audit](translation/translation_duplicate_audit.md)
- Accessory names: [official wiki ID matching](translation/official_wiki_accessory_matching.md) (*generated* by `tools/match_official_accessories.py`)
- Firearm names: [community-source matching](translation/firearms_wiki_matching.md) (*generated*; its script is archived as `tools/archive/match_wiki_names.py`)
- [Manual calibration checklist](validation/calibration-game-checklist.md) and [translation worksheet remainder](validation/untranslated-items.md): working evidence; outstanding client checks are tracked in TODO

## Lessons, agents and archive

- [Solver lessons](lessons/README.md): diagnose slow exhaustive searches, with the [solver-log checklist](lessons/solver-log-checklist.html)
- [Local issue conventions](agents/issue-tracker.md), [triage labels](agents/triage-labels.md), [domain document layout](agents/domain.md)
- [Research archive](archive/README.md): superseded solver studies, the SCIP reference, the exact DAG, release logs and TODO history
