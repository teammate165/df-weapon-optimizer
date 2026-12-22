# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest snapshot: [2026-12-02 trim](docs/archive/project_todo_history.md#2026-12-02-trim)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

Research phase (2026-12-20): work happens on the local Rust solver; the live site stays as is until research concludes, then one port. "Done when live" items wait for that port.

- [ ] **Lowest Recoil perceived recoil score** (2026-12-21, local; replaces the kick-only default; Highest Agility removed): [generator](docs/optimization/recoil_generator.md#perceived-recoil-score-2026-12-21). Solvers renamed Rust and WASM, names and paths (2026-12-21, [follow-on](docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md#follow-on-work-in-order-each-its-own-plan)). Done when live: waits for the research-phase port (user, 2026-12-21).
- [ ] **Custom objectives on the live site** (local only; [design](docs/superpowers/specs/2026-12-12-priority-objective-design.md)). Done when Pages matches local certificates.
- [x] **Retire Node Exact ordinary (phase 2)** (2026-12-21, local): `tools/exact_ordinary*.mjs`, WebGPU starts and their tests removed; the Rust solver (native, WebAssembly) is the only exact solver, with no Node fallback; oracle is `tests/native_oracle.mjs`; runtime-splitting branch deleted (was `4d876e8`). [Design](docs/superpowers/specs/2026-12-07-live-wasm-solver-design.md).
- [x] **Adopt client data as the primary source** (2026-12-20; [source order](.claude/reference/research.md#source-order-2026-12-20), [client-data skill](.claude/skills/client-data/SKILL.md), [write-up](docs/mechanics/game_client_weapon_mechanics.md)). Packs build from the client; dfttk supplies no values the client has. Inferred: the breath base's 0.4. Named limitation: the [FS-12 pump mode](docs/mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode).
- [x] **Random recoil in the score** (2026-12-20): mean drift folded into pack values, multiplier on the pattern terms ([built](docs/recoil/random_recoil.md#built-2026-12-20)); oracle passes, benchmark certificates re-accepted. In-game check (QSZ-92G, Desert Eagle): `[0, 1]` ranges are real ([check](docs/recoil/random_recoil.md#placeholder-ranges)). Those were confounded by camera shake; the .357 Revolver (no shake, same other inputs as the Desert Eagle) varies on both axes, so the ranges are fresh draws and the model stands ([analysis](docs/recoil/random_recoil.md#confounded-by-camera-shake-2026-12-20)). Per-shot ranges replace the section range for their shot (inferred, [rule](docs/recoil/random_recoil.md#per-shot-ranges)). Open: the Desert Eagle's fixed left offset (no effect on its score: zero pattern, centred range).
- [x] **Solver model on the client fields** (2026-12-20): model schema 8 names client-sourced fields as the client does (`model.rs` `serde(rename)`); `verify_rust` 13/13, 16/16 certificates identical.
- [x] **Rust: M4A1 camera-only takes 7.4 s** (2026-12-21): plateau pins; Detonation search 0.88 s for all three phases (Max 1.06 → 0.80 s), certificates identical, `verify_rust` 13/13. Operations Max 6.3 → 5.1 s. [Stall log](docs/sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only)
- [ ] **Rust Custom: two-sided stat-limit bands** (2026-12-20; hip spread and M4A1 shake fixed 2026-12-21). Pins spend their time proving the limits infeasible (one loss leaf, ~2 M bounds per pin); needs joint limit tuning, not a pruning patch. Done when the M4A1 band cases certify within 10 s with unchanged certificates. [Stall log](docs/sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only)
- [x] **Rust: perceived recoil stalls** (2026-12-21): SR9 at 60/25/15 certifies in 0.6 s (random multipliers in the pattern bounds); M4A1 [ADS time, perceivedRecoil] + shake limit certifies ADS 88 in 18–24 s. Both are benchmarks. [Stall log](docs/sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only)
- [ ] **Worktree and subagent workflow (retro 2026-12-04).** Open, items 4–7: `snapshot_code --from <commit>`; sequential timing rule; starts-file guard; teardown in every spec. Done when each fix in [the retro](docs/workflow_retro_2026-12-04.md) is in place.

## Client validation (Global/Garena)

- [ ] **Validate perceived recoil metrics and weights in the client.** First ranking (2026-12-21, isolation builds): pattern ≫ camera shake > kick ([result](docs/research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21)). Repeatable ADS comparisons for horizontal and vertical recoil, camera shake and sight kick, recording stance, FOV, distance and cadence. Test sustained Auto and repeated trigger pulls, validate component scales and the 40/20/40 default weights, and publish stock rankings with component scores. Keep source timing distinct from measured client behavior. [Draft score](docs/recoil/perceived_recoil_score.md) · [Timed paths](docs/recoil/timed_recoil_paths.md) · [Burst capture](docs/optimization/problem_definition.md#burst-cadence-and-recoil-recovery-capture)
- [x] **In-game checks of inferred native rules** (closed 2026-12-22; no solver change: every rule tested matches the model except the AN-94 reset, which the solver does not use):
  - [Gunsmith panels](docs/mechanics/game_client_weapon_mechanics.md#gunsmith-panel-check-2026-12-22): Detonation reads `FloatCurve` (M4A1), as we do; the Stability panel's hit row is `GunSwayBeHitScale`; main stats above 100 keep counting; calibration bonuses add to part bonuses.
  - [AKM in a match](docs/mechanics/game_client_weapon_mechanics.md#akm-limit-check-2026-12-22): `WeaponAttributeLimitTable` does not clamp recoil (16% of stock climb, model 18%, clamp 40%).
  - [Recordings](docs/mechanics/game_client_weapon_mechanics.md#fire-rate-recordings-2026-12-22): M250 Monolith curve indexing and M700 Whirlwind Auto (420 RPM).
  - AN-94: the fast opening restarts 280 ms after the last shot, not 180 ([recordings](docs/recoil/an94_automatic_timing.md#reset-recordings-2026-12-22)).
  - Left inferred, not worth testing: calibration slider step rounding; [malformed recoil tokens](docs/mechanics/game_client_weapon_mechanics.md#malformed-recoil-tokens-2026-12-22) (PSG-1 builds do not depend on them).

## Done

- [x] English names for all 69 weapons and 585 attachments, verified against the client's Global `en` localization (2026-12-20; `tools/import_client_names.py`, 51 corrected). [Translation desk](translation/README.md)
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
