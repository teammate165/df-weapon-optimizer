# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest snapshot: [2026-12-02 trim](docs/archive/project_todo_history.md#2026-12-02-trim)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

Research phase (2026-12-20): work happens on the local Accelerated solver; the live site stays as is until research concludes, then one port. "Done when live" items wait for that port.

- [ ] **Lowest Recoil perceived recoil score** (2026-12-21, local; replaces the kick-only default; Highest Agility removed): [generator](docs/optimization/recoil_generator.md#perceived-recoil-score-2026-12-21). Next: drop Node Exact ordinary entirely, then rename the solvers Rust and WASM ([follow-on](docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md#follow-on-work-in-order-each-its-own-plan)). Done when live.
- [ ] **Custom objectives on the live site** (local only; [design](docs/superpowers/specs/2026-12-12-priority-objective-design.md)). Done when Pages matches local certificates.
- [ ] **Retire Node Exact ordinary (phase 2)** once the WebAssembly solver runs live, which also drops the browser runtime-splitting patch (branch `worktree-agent-af560b24ba4847084`) ([design](docs/superpowers/specs/2026-12-07-live-wasm-solver-design.md)).
- [x] **Adopt client data as the primary source** (2026-12-20; [source order](.claude/reference/research.md#source-order-2026-12-20), [client-data skill](.claude/skills/client-data/SKILL.md), [write-up](docs/mechanics/game_client_weapon_mechanics.md)). Packs build from the client; dfttk supplies no values the client has. Inferred: the breath base's 0.4. Named limitation: the [FS-12 pump mode](docs/mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode).
- [x] **Random recoil in the score** (2026-12-20): mean drift folded into pack values, multiplier on the pattern terms ([built](docs/recoil/random_recoil.md#built-2026-12-20)); oracle passes, benchmark certificates re-accepted. In-game check (QSZ-92G, Desert Eagle): `[0, 1]` ranges are real ([check](docs/recoil/random_recoil.md#placeholder-ranges)). Those were confounded by camera shake; the .357 Revolver (no shake, same other inputs as the Desert Eagle) varies on both axes, so the ranges are fresh draws and the model stands ([analysis](docs/recoil/random_recoil.md#confounded-by-camera-shake-2026-12-20)). Per-shot ranges replace the section range for their shot (inferred, [rule](docs/recoil/random_recoil.md#per-shot-ranges)). Open: the Desert Eagle's fixed left offset (no effect on its score: zero pattern, centred range).
- [x] **Solver model on the client fields** (2026-12-20): model schema 8 names client-sourced fields as the client does (`model.rs` `serde(rename)`); `verify_accelerated` 13/13, 16/16 certificates identical.
- [ ] **Accelerated: M4A1 camera-only takes 7.4 s.** Nodes straddling the curve clamp stay open ([stall report](docs/sweeps/accelerated_profile_stalls.md#2026-12-07-stall-at-a-pattern-weight-of-exactly-0-fixed)). Idea: split the range at the plateau and pin the plateau part. Done when under 1 s with identical certificates (`tools/verify_accelerated.mjs`).
- [ ] **Accelerated Custom: open stall classes** (2026-12-20): hip spread lower on M4A1/AKM, M4A1 shake (unpinned exact ties on the rail slots), and two-sided stat-limit bands (each pin tunes every limit). Done when each certifies within 10 s with unchanged certificates. [Stall log](docs/sweeps/accelerated_profile_stalls.md#2026-12-20-custom-exact-ties-and-tie-break-entries-fixed-in-part)
- [ ] **Accelerated: perceived recoil stalls** (2026-12-21 review). SR9 at 60/25/15 takes ~283 s to certify (trigger pattern + multiplier shake; loose bound, mean gap 24). Custom `perceivedRecoil` below the first entry makes every recoil input a loss input of entry 1 (`boxeval.rs` `weight()`): M4A1 [ADS time, perceivedRecoil] + shake limit is Best found (125, gap 14) at 150 s vs 88 certified in 98 s. Done when both certify within 30 s.
- [ ] **Worktree and subagent workflow (retro 2026-12-04).** Open, items 4–7: `snapshot_code --from <commit>`; sequential timing rule; starts-file guard; teardown in every spec. Done when each fix in [the retro](docs/workflow_retro_2026-12-04.md) is in place.

## Client validation (Global/Garena)

- [ ] **Validate perceived recoil metrics and weights in the client.** First ranking (2026-12-21, isolation builds): pattern ≫ camera shake > kick ([result](docs/research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21)). Repeatable ADS comparisons for horizontal and vertical recoil, camera shake and sight kick, recording stance, FOV, distance and cadence. Test sustained Auto and repeated trigger pulls, validate component scales and the 40/20/40 default weights, and publish stock rankings with component scores. Keep source timing distinct from measured client behavior. [Draft score](docs/recoil/perceived_recoil_score.md) · [Timed paths](docs/recoil/timed_recoil_paths.md) · [Burst capture](docs/optimization/problem_definition.md#burst-cadence-and-recoil-recovery-capture)
- [ ] **In-game checks of inferred native rules** (the client tables cannot show these; record patch, mode, build and a recording): [details](docs/mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)
  - `WeaponAttributeLimitTable` clamps in-match recoil? AKM −0.6 V / −0.4 H; our pattern-only Max build reaches −0.82/−0.47.
  - Detonation reads `FloatCurve` or `FloatCurve_MP`: M4A1 Control above 45 decides (9 weapons).
  - AN-94 180 ms reset counts from the last shot or trigger release ([timing](docs/recoil/an94_automatic_timing.md)).
  - M250 Monolith fire-rate curve shot indexing; M700 Whirlwind Auto cadence.
  - Calibration rounding and stacking, and main stats above the 0–100 display range.
  - Malformed recoil tokens read as C `atof` (`3`.7` → 3 on `18010000043` shot 38, `1.3-` → 1.3 on `18010000044` shot 11; dfttk read 0).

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
