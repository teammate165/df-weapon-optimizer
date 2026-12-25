# Optimization problem definition

The [current category rules](category_rules.md) supersede the original threshold and balanced utility below.

## Current implementation

| Concern | Source and entry point |
| --- | --- |
| Catalog | `tools/client_packs.py` builds weapon and part records, effects, mounting and tuning contexts from the game client data (`data/client_*.json`). The [upstream map](../delta_gun_tierlist_repo_map.md) describes a separate reference model. |
| Legal mount graph | `tools/scip_mount_model.mjs::compileMounts`, `tools/mount_search.mjs::createMountSearch`, and pinned `curves.mjs::o` compile, traverse and resolve paths. Parent/provider sockets, defaults, forced mounts, occupancy/coupling, mode and locks affect available choices. `tools/optimizer_mounts.mjs::completeRiserOptics` handles sight completion. `tools/choice_groups.mjs` defines automatic eligibility and grouping; explicit locks can override some exclusions. |
| Stat evaluation | `tools/builder_model.mjs::executeModel` resolves mounts and tunes and calls pinned `attributes.mjs::t` and `kernel.mjs::u`; `tools/builder_bridge.mjs` loads the same exported calculator locally. `tools/shared_stats.mjs::createSharedStatEvaluator` preserves native operation order for supported caching (below). |
| Calibration | `curves.mjs::c` resolves controls by mounted path and host context; `curves.mjs::n` generates UI positions. The retired SCIP study compiled supported numeric operations in `tools/archive/scip_stat_model.mjs::compileStats`. |
| Performance | `tools/optimizer_presets.mjs::presets.recoil.create` returns `raw`, `score`, and `objectives`. Recoil is lower-is-better, followed by Handling in the preset comparator. Supported protocols use `tools/timed_recoil.mjs::timedRecoil` and weight sideways recoil 8 times vertical. |
| Cost | `tools/scip_mount_model.mjs::compileMounts` consumes mode-specific shop/prices; the search modules use the same mode inputs. Detonation uses shop points; Operations uses snapshot attachment quotes, excluding base weapon cost. Warfare uses zero attachment cost in the compiled model. An unquoted purchasable attachment is unavailable in the studied domain. No validated calibration fee is modeled. |
| Production search | The Workshop offers two search methods: the Rust solver (`solver/`, shown as **WASM** and, on the local builder, **Rust (local)**; the default) and **Coordinate passes** (`tools/pass_optimizer.mjs::generatePasses`). `tools/optimizer_engine.mjs::generate` runs Coordinate passes, also for a request that names no method; the exact search goes through `tools/rust_core.mjs`. `tools/optimizer_selection.mjs::selectCategories` applies the [category rules](category_rules.md). `builder/static-worker.js` is the production browser worker. [Pages workflow](../builder/github_pages.md) |
| Retired studies | The SCIP solver (`tools/archive/scip_optimizer.mjs::generateSCIP`) was retired 2026-11-16; `tools/scip_mount_model.mjs` is still the live mount compiler. The exact DAG (`tools/archive/optimized_exact_dag.mjs`) is archived; `tools/exhaustive_attachment_gate.mjs::exhaustiveAttachmentGate` still ranks default layouts for studies. [SCIP reference](../archive/scip_reference.md), [exact DAG screening](../archive/exact_dag_screening.md). |
| Verification | `tests/calibration_reference.mjs`, `tests/scoring_bounds.mjs`, `tests/native_oracle.mjs` and `tests/wasm_solver_browser.cjs`. Historical study harnesses moved to `tests/archive/` and `tools/archive/`; see the [archived benchmark summary](../archive/optimization_benchmark_results.md). |

### Shared native stat calculation

`tools/shared_stats.mjs` lets default-calibration evaluation reuse ordered attachment-operation prefixes and complete stat cores without changing results. Both native presets opt in as read-only consumers. Numeric effects are never pre-summed: a hash-pinned runtime shim (installed by `tools/prepare_project_runtime.py`) resumes the original numeric folding from a cloned prefix and runs the same source operations in the same order. Calibration, tuning, requested ammo, changed contexts, unsupported values and unknown runtime revisions fall back to native whole-state evaluation; cache saturation computes uncached results exactly. Tests: `node tests/shared_stats.mjs`, `node tests/shared_gate.mjs`. [Contract, cache limits and timings](../archive/shared_stat_calculation.md)

## Release gates

These gates come from the initial [solver recommendation](../archive/solver_recommendation.md) and still define what an exact-support claim must show.

| Release gate | Acceptance evidence |
| --- | --- |
| Category behavior | Min must reach 60% of Max's improvement. Balanced must cost strictly between the certified endpoint prices and improve strictly on Min. Operations alternates must differ from every better result in at least three main parts. Verify strict comparisons, empty windows, and partial results. Decide whether players need a meaningful gain floor beyond a strict increase, using in-game measurement and clear units. |
| Scope and formulas | Exhaustively check small cases against the native resolver, legal tuning grid, prices and scorer. Cover unlockable optics, tactical effects, explicit locks, stat floors, other weapons and modes before advertising exact support for them. A guard failure must route to a conservative search or a best-found fallback. |
| Browser budget | Test desktop browsers from the actual static export. Measure end-to-end wall time, peak memory, responsiveness and time to first witness. Verify cancel, restart, initialization failure, and a 300-second wall-clock cap with final updates and termination. |
| Certificates and UI | Verify per-output proof against oracle values after forced stops. Distinguish proven optimality, bounded results, best found, proved absence and unresolved results. Replay every returned build with the pinned source model. |
| Game validation | Check recoil and camera movement against reproducible in-game comparisons and document the game build, region, score units and price snapshot. Describe the published score as modeled recoil gain until the perception proxy is validated. |

## Model and evidence

The source-model audit pins dfttk data version `20261108-an94-bd-shop.1` and runtime `09f820e0d3ada199`. Enabled UI controls have 3–101 positions per context in the audit. UI positions define the finite research domain; programmatic continuous input can clamp without snapping. Mount selection changes available sliders and some references. Within a fixed context, slider effect tables can be precomputed at legal positions, including source conversion. Stacking and objective evaluation still combine their effects. Source numeric buckets include additions, multipliers and initial/reference behavior; the dedicated velocity path applies float32 conversion. Single/burst overlays, strongest-per-stat laser selection, panel response curves and order-sensitive folding defeat an unconditional sum of final attachment deltas. [Source trace and calibration audit](../mechanics/weapon_calibration.md), [native stat reuse](#shared-native-stat-calculation), [price ingestion](../mechanics/catalog_sync_and_prices.md).

Score uses default-normalized pattern, camera and kick losses with default weights 40/20/40, with a legacy multiplier-norm fallback for unsupported firing protocols. Pattern includes max horizontal displacement (weighted 8 times) and vertical excursion. Camera and kick use norms. Magnitude is monotone in a component only while its sign stays fixed; caps, direction, extrema, reference replacement and differing protocol branches require per-target proofs. Handling rewards lower ADS and sprint-to-fire times in its normalized aggregate. Agility also rewards lower idle hip spread. Panel response curves are weapon/mode/target-specific and may flatten or change effective slope. No blanket order on raw stats follows. The proposed client-perception metric still needs calibrated scales, camera/sight measurements and region/patch verification. [Presets](../../tools/optimizer_presets.mjs), [response curves](../mechanics/weapon_stat_response_curves.md), [perceived recoil proposal](../recoil/perceived_recoil_score.md).

## Research contract

Let `x` select an allowed item/default/empty at each active path and let `c` choose a legal position for each enabled control. A build is legal if the resolved mount graph, mode, locks, policies, calibration and any hard stat floors all hold. For one immutable catalog, prices, weapon, firing mode and objective version, evaluate final state `S(x,c)`, score `P(S)` (larger is better, e.g. negative recoil loss) and cost `K(x,c)`. Unknown fees/prices need explicit eligibility policy. Use native replay as the reference for feasibility and final result values.

1. Maximize P subject to K ≤ B.
2. Minimize K subject to P ≥ Pmin. This follows the handoff's equation without a budget cap. Report if the minimum exceeds B. A shared-budget product interpretation would add K ≤ B and needs confirmation.
3. Prototype balanced utility is U = P − λK, with finite fixed λ > 0 in score units per mode currency unit, and K ≤ B. Set λ before search. An optional hard minimum score needs a product decision.

These rules replace the moving threshold and candidate-dependent knee only in this research contract. Ties in the prototype accept any equal-value feasible witness; a production lexicographic Handling/cost/identity tie-breaker must participate in pruning or force continued search on equality. Outputs can coincide. Feasible-set emptiness is separate for each query.

Under these rules, whole-build dominance (higher/equal P, lower/equal K) preserves the three objective values; a Pareto frontier is sufficient but finding all its points is unnecessary. Existing strict recoil/Handling ranking needs additional tie dimensions. The default top-percentile gate has a separate population and identity contract that requires preserving multiplicity. [Ranking semantics](../archive/exact_dag_screening.md).

## Burst cadence and recoil recovery capture

The optimizer fixes the pattern window from the stock firing protocol. Burst scores every round in one burst, Single one round. Each round reads the client's single/burst recoil value (the last one repeats), times the recoil multipliers including single/burst bonuses ([in-game check](../mechanics/game_client_weapon_mechanics.md#m16a4-burst-check-2026-12-22)). Both measure maximum absolute horizontal displacement and vertical excursion from settled aim. The pattern counts sideways recoil [4 times](recoil_generator.md#burst-and-single-fire-2026-12-25) and omits between-trigger recovery. Camera and kick keep their regular recoil weights, and Handling breaks recoil ties. A flat source trace falls back to the native horizontal and vertical recoil multipliers. Supported automatic protocols use the existing 20-point abstract profile, including for smaller magazines. These source metrics await in-game validation.

Start with stock M16A4 in the Delta Force firing range, explicitly in burst mode. Fix stance, ADS zoom, FOV and distance to a wall marker. Record the patch, region, mode, date, build and recording frame rate. Use 120 fps or higher if available, retain game audio, and keep aim input still after the first trigger press.

1. Record ten isolated bursts, waiting for the view to settle at the marker before each trial. This measures shots per burst and within-burst timing without carryover.
2. For a separate recovery study, record ten pairs each at short, medium and long pauses. Start with roughly 100, 200 and 400 ms between bursts and use the observed interval in analysis. Include a separate fully settled control. If testing the earliest legal retrigger, record trigger timestamps to distinguish player input from the game's cooldown.
3. Mark the shot onset and the marker's horizontal and vertical screen position immediately before each shot. Use the same onset cue and recording settings throughout. For variable-frame-rate clips, use video presentation timestamps. Game audio can improve shot timing if it is aligned to the video. If the marker is obscured, discard that trial and record why.

Save one observation CSV per weapon and capture condition with header `clip,trial,burst,shot,t_ms,x_px,y_px`. Use unique trial IDs within a clip, one-based burst and shot numbers, and shot-onset timestamps relative to the clip start. Then run:

```powershell
python tools/analyze_burst_capture.py observations.csv --rounds 3
```

The report records shot-to-shot timing, the interval from the last shot of burst one to the first shot of burst two, and the pre-shot marker displacement when the second burst begins. Compare per-trial residuals at their observed gaps and against the fully settled group. Screen pixels quantify camera motion under the fixed capture settings. Bullet impact positions require separate observations. Report the timing resolution and displacement noise from the recording. A correlation in the raw SDK timing fields alone does not establish what event starts the cooldown or how recoil recovers.
