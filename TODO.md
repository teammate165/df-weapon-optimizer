# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest snapshot: [2026-12-02 trim](docs/archive/project_todo_history.md#2026-12-02-trim)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

Research phase (2026-12-20): work happens on the local Accelerated solver; the live site stays as is until research concludes, then one port. "Done when live" items wait for that port.

- [ ] **Lowest Recoil kick score** (merged): [generator](docs/optimization/recoil_generator.md#kick-score-2026-12-07). Done when live.
- [ ] **Custom objectives on the live site** (local only; [design](docs/superpowers/specs/2026-12-12-priority-objective-design.md)). Done when Pages matches local certificates.
- [ ] **Retire Node Exact ordinary (phase 2)** once the WebAssembly solver runs live, which also drops the browser runtime-splitting patch (branch `worktree-agent-af560b24ba4847084`) ([design](docs/superpowers/specs/2026-12-07-live-wasm-solver-design.md)).
- [ ] **Adopt client data as the primary source** ([source order](.claude/reference/research.md#source-order-2026-12-20), [client-data skill](.claude/skills/client-data/SKILL.md)). Import per family with `tools/import_client_<family>.py`, comparing with dfttk and reporting mismatches: weapon attributes and fire control; part effects per mode (now missing: FS-12 TacticalEffective swaps, Whirlwind Warfare bullet swap); main-stat curves and display clamps; calibration (`TunePartFunctionTable`, `PartTuneCurve`); ammo spread and bullet rows (`AmmoDataTable`); movement and damage rows; per-shot random recoil (`HorizontalRandomRecoil`/`VerticalRandomRecoil` ranges on nearly every recoil row, not modeled); special-effect targets (shotgun ADS spread, hit sway). Move API-sourced stats to the client: camera shake (`WeaponRecoilTable`), magazine sizes (`WeaponClipCapacityTable`; M250 uses the API). Then refactor the solver model onto the client fields. Done when packs build from the client and dfttk/AVA supply only named gaps. Done 2026-12-20 ([audit](docs/mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)): numeric part effects; recoil, spread, aiming and bullet rows of weapons and parts.
- [ ] **Accelerated: M4A1 camera-only takes 7.4 s.** Nodes straddling the curve clamp stay open ([stall report](docs/sweeps/accelerated_profile_stalls.md#2026-12-07-stall-at-a-pattern-weight-of-exactly-0-fixed)). Idea: split the range at the plateau and pin the plateau part. Done when under 1 s with identical certificates (`tools/verify_accelerated.mjs`).
- [ ] **Accelerated Custom: open stall classes** (2026-12-20): hip spread lower on M4A1/AKM, M4A1 shake (unpinned exact ties on the rail slots), and two-sided stat-limit bands (each pin tunes every limit). Done when each certifies within 10 s with unchanged certificates. [Stall log](docs/sweeps/accelerated_profile_stalls.md#2026-12-20-custom-exact-ties-and-tie-break-entries-fixed-in-part)
- [ ] **Node Exact ordinary: port the Accelerated ADS profile hull and trigger-pattern bound** (AKM Detonation 29 min, AS Val over 30 min; [proofs](docs/optimization/pruning_proofs.md#accelerated-solver-the-boxs-ads-recoil-profile-2026-12-06)). Done when measured on AKM and a trigger weapon.
- [ ] **Node solver quick wins found by the solver-rebuild profile (2026-12-05).** The mount bound still computes the camera term at weight 0 (47–81% of worker CPU is mount bound); proofs use 6 workers on 24 logical CPUs. Done when zero-weight terms are skipped and the worker count is measured on the benchmark weapons with identical certificates. [Profile](.scratch/solver-rebuild/research/01-where-proof-time-goes.md) (local)
- [ ] **Worktree and subagent workflow (retro 2026-12-04).** Open, items 4–7: `snapshot_code --from <commit>`; sequential timing rule; starts-file guard; teardown in every spec. Done when each fix in [the retro](docs/workflow_retro_2026-12-04.md) is in place.
- [ ] **Finish the slow locked SVCH investigation.** Open: matched proof timing, partition-work evidence and coverage validation, and the next run's cut in bound evaluations and wall time from the price-ceiling bound reuse. Do not use the stored partition-root Max gap to claim weak live bounds. [Trace and investigation](docs/sweeps/exact_ordinary_slow_configurations.md)

## Solver

- [ ] **Complete the unlimited Detonation and Operations sweep.** Detonation certified all 68 planned weapons (Compound Bow excluded) on 2026-11-30; Operations certification remains open. [Sweep status](docs/sweeps/README.md) · [History](docs/sweeps/history.md) · [Earlier priced sweep](.scratch/arsenal-priced-gpu/status.json)
  - Measure full-proof time for the generalized heuristics, dynamic cache, budget-aware bounds and QJB 201 timing coverage. [Evidence](docs/sweeps/history.md#3-november-23-detonation-proof-sweep-34-certified-top-six-analysis)
  - Measure closure time for intact PSG-1 and PTR-32 partitions with the shared asymmetric kick bound. [PSG-1](docs/sweeps/psg1_detonation_proof.md#matched-mountlayout-bounds-and-asymmetric-kick-fix)
  - Validate early layout-rejection reuse (M16A4, SVD) for time to close and coverage across full partitions before adopting it. [M16A4 result](.scratch/detonation-global-sweep/m16a4-investigation/early-900s-partition0.json) · [Matched closures](docs/sweeps/history.md#matched-closure-trials-svd-m4a1-m16a4)
  - Investigate the SVD mount kick-floor fallback and validate a sound bound across legal completions; verify full-proof speed of joint-slot conditioning. [SVD gap](.scratch/detonation-global-sweep/svd-investigation/gap.json)
  - M250: find equivalent mount subtrees that can share a proof without changing feasibility, budget or objective ties; compare magazine-conditioned bounds with matched restrictions. [M250 profile](docs/sweeps/m250_qjb201_proof_stalls.md#gpu-retry-and-m250-mount-traversal)
  - Whole-weapon validation at the same worker count before changing defaults: GPU startup reserve, phase-specific dispatch and selective M4A1 splits; AS Val partition 22 barrel split; QJB 201 schedule-first order; ~~AKM Performance Barrel Combo proof-time impact~~ (closed 2026-12-06: under 1% of the proof, [measurement](docs/sweeps/README.md#hip-fire-profile-vs-integral-stocks-and-occupied-slots)). [Closures](docs/sweeps/README.md#eleven-weapons-over-10-minutes-and-matched-closures) · [Partition identity](docs/optimization/problem_definition.md#exact-search-partition-identity)
  - Test hardware acceleration on non-NVIDIA GPU vendors. [Testing guide](docs/builder/github_pages.md#hardware-acceleration-testing)
- [ ] **Speed up Exact ordinary proof work without changing certificates.** Open: make the mount-bound miss key incremental (SG552 Max, ~43% of CPU); profile AN-94 limited Min/Balanced (~100 s/~320 s); GPU incumbent search over tuning grids (sound because CPU re-scores). [Standards, workflow and evidence](docs/optimization/solver_performance.md) · [Log](docs/archive/project_todo_history.md#2026-12-20-todo-cleanup)
- [ ] **Work through the solver modularity review's top 10 refactors** (count every silent catch, native-contract module, stat-target registry, split the two oversized functions, typed incumbents, engine dispatch that rejects unknown methods). Done: every silent catch counts into `pruning.*_errors` and the oracle asserts zero (#1); stat-target registry step 1 (`tools/stat_targets.mjs`, exact copies; disagreements recorded for step 2) (#4); engine dispatch rejects unknown methods (#10, dispatch part); calibration stats are reported; the browser stored-starts weapon gate is removed. [Review §4](docs/optimization/solver_modularity_review.md#4-top-10-refactors-in-priority-order)
- [ ] **Computation audit follow-ups.** Open: the next Coordinate passes hotspot is the metrics-cache eviction at `pass_optimizer.mjs:154`; #10 needs a proof first. [Audit](docs/optimization/computation_audit.md)
- [ ] **Replace the hard-coded Detonation slot priority list** in `tools/exact_ordinary.mjs` (`['2', '2/6', '1', '4/8', ...]`) with a catalog-derived order (no per-slot special cases), validated by matched whole-weapon proofs. Candidate: the Accelerated gating-aware order (QJB 201 ×24 at 1 thread, [measurements](docs/optimization/accelerated_cpu_speed.md#gating-aware-decision-order-2026-12-20)). [Standard 5](docs/optimization/solver_performance.md#solver-standards)

## Modeling & catalog

- [ ] **Translate weapon and attachment names into English.** Match by ID to the client's string tables where possible, keep original names, flag provisional translations and preserve source IDs; default/internal components are out of scope. 69/69 weapons and 578/583 attachments done; five names and Global verification remain. [Translation desk](translation/README.md)

## Client validation (Global/Garena)

- [ ] **Validate perceived recoil metrics and weights in the client.** Repeatable ADS comparisons for horizontal and vertical recoil, camera shake and sight kick, recording stance, FOV, distance and cadence. Test sustained Auto and repeated trigger pulls, validate component scales and the 40/20/40 default weights, and publish stock rankings with component scores. Keep source timing distinct from measured client behavior. [Draft score](docs/recoil/perceived_recoil_score.md) · [Timed paths](docs/recoil/timed_recoil_paths.md) · [Burst capture](docs/optimization/problem_definition.md#burst-cadence-and-recoil-recovery-capture)
- [ ] **In-game checks of inferred native rules** (the client tables cannot show these; record patch, mode, build and a recording): [details](docs/mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)
  - `WeaponAttributeLimitTable` clamps in-match recoil? AKM −0.6 V / −0.4 H; our pattern-only Max build reaches −0.82/−0.47.
  - Detonation reads `FloatCurve` or `FloatCurve_MP`: M4A1 Control above 45 decides (9 weapons).
  - AN-94 180 ms reset counts from the last shot or trigger release ([timing](docs/recoil/an94_automatic_timing.md)).
  - M250 Monolith fire-rate curve shot indexing; M700 Whirlwind Auto cadence.
  - Calibration rounding and stacking, and main stats above the 0–100 display range.
  - Malformed recoil tokens read as C `atof` (`3`.7` → 3 on `18010000043` shot 38, `1.3-` → 1.3 on `18010000044` shot 11; dfttk read 0).

## Done

- [x] Kick stats follow part firing-animation swaps; Gun Stability RMS retired, a simulation and not client data (2026-12-20). `FireShakerID` swaps change only the gun model's roll jitter and are not modeled. [Proof](docs/optimization/pruning_proofs.md#firing-animation-rows-and-the-gun-kick-form-2026-12-20)
- [x] Detailed-stat limits in optimizer runs; client row swaps confirmed carried (2026-12-20); CI-19 wrong-Max fix and 47-weapon patch re-sweep (2026-12-03). [Log](docs/archive/project_todo_history.md#2026-12-20-todo-cleanup)
- [x] Draggable DFTTK mannequin with DFTTK distance ratio. [Scale](docs/recoil/mannequin_scale.md)
- [x] Exact ordinary detailed-stat limits, AWM stat feasibility fix and empty-riser support, published. [Release log](docs/archive/pages_release_log.md)
- [x] Detonation unlimited sweep certified 68/68 planned weapons (2026-11-30). [Sweep status](docs/sweeps/README.md)
- [x] Builder Generate lifecycle, attachment exclusions, result retention, Coordinate stop rule and M250 Monolith overlay. [Details](docs/archive/project_todo_history.md#2026-12-02-trim)
- [x] Optimizer weight controls, per-slot locks and Coordinate passes default. [Browser checks](tests/preset_weights_browser.cjs)
- [x] Lowest Recoil and Highest Agility presets, editable weights and saved-build replay. [Optimizer guide](docs/optimization/recoil_generator.md)
- [x] Staged exact Max, Min and Balanced proofs, native replay, progress monitor and optional WebGPU ranking. [Category rules](docs/optimization/category_rules.md)
- [x] Empty-riser and laser-stacking rules and automatic bipod grip exclusion. [Laser stacking](docs/mechanics/special_effects_and_lasers.md)
- [x] DFTTK catalog import and audit, calibration documentation and stat curves for 69 weapons and three modes. [Database sync](docs/mechanics/catalog_sync_and_prices.md)
- [x] Live workshop, GitHub Pages deployment and exact beta. [Release log](docs/archive/pages_release_log.md)
- [x] Documentation consolidated (2026-12-02). [Documentation index](docs/README.md)
- [x] Superseded: provable SCIP/PySCIPOpt MINLP optimizer — SCIP retired 2026-11-16; staged Exact ordinary certificates replace it. [Assessment](docs/optimization/recoil_generator.md#solver-upgrade-assessment-pyscipopt--historical)
- [x] Superseded: reduce exact DAG screening below one million scoring computations — exact DAG archived; Exact ordinary replaced it. [Prior results](docs/archive/exact_dag_screening.md)
