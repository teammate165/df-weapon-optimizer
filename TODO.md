# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest: [2026-12-23](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

- [ ] **Rust Custom: two-sided stat-limit bands** (2026-12-20; hip spread and M4A1 shake fixed 2026-12-21; limit shaving and the pin cutoff 2026-12-22). Root cause (2026-12-22, later): the box kept shared factors apart. Exact shaving, product shaving, coupled targets and Mult_A lattices took vertical kick lower's bound from 82.7 to the true floor 95.000; certificates identical. Left: nodes with a curve-mapped main open (the lattice needs a point Mult_C), and constant objectives (gun kick on M4A1) finding their first build late ([2026-12-22, later](docs/sweeps/rust_profile_stalls.md#2026-12-22-later-two-sided-bands-the-box-lost-what-the-limits-pin)). Done when the M4A1 band cases certify within 10 s with unchanged certificates.
- [ ] **Research: judge WASM by its answers at 30 s** (user, 2026-12-22: later): WASM at 30 s is the default, but the gates only judge finished proofs. Idea: a `tools/bench_wasm.mjs` comparing about five weapons' Best found rows with their certificates, and a rule that they may not get worse (today `working-agreements.md`: time to a better build doesn't count). Done when the user has decided the rule.
- [ ] **Solver drops a lock on a hidden part** (2026-12-24). Locking the M249's HVK Chainsaw Kit (`13020000590`, hidden in Detonation) certifies a build without it; likely cause: the `fixed` constraint has no terms left and is never checked. Done when such a request ends as no build or an error in every search method, with a test.
- [ ] **Speed up tight ADS limits and the QJB201** (user, 2026-12-25: later session, together). Kick fade and recovery slowed both: AKM ≤ 300 ms with the Silent Suppressor allowed or locked (1.3 s to over 75 s), and the QJB201 (Detonation, one thread as in the browser: at 40/20/40 about 6 s before, Max unproven after 90 s now; at the default weights unproven after 45 s; benchmark 0.16 to 2.0 s, accepted in the baseline for now), whose bound takes the slowest schedule until its gas block is chosen ([measurements](docs/sweeps/rust_profile_stalls.md#2026-12-25-tight-ads-limits-under-recovery-open)). Done when AKM ≤ 300 ms with the suppressor locked certifies within 10 s and the QJB201 within 0.5 s, certificates unchanged.
- [ ] **Investigate slow Warfare solves** (user, 2026-12-25). SG552, Warfare, Lowest Recoil, ADS time ≤ 300 ms, fire-rate parts excluded, Holographic Sight and 45-Round Extended Mag locked: WASM took 432.7 s (3,415,129 nodes) to certify Max. Local Rust takes 4.7 s (1.8M nodes), and 0.08 s without the ADS limit. The user suspected the ammo slot, but forbidding its one part (`13550000004`) changes neither time nor nodes. Look at the tight ADS limit and at why WASM is about 90 times slower. Done when the cause is recorded and the case certifies in WASM within 30 s, or the limit is explained.

Known gaps left by finished items:
- Rust: M4A1 alternates at 260 to 280 ms ADS, and gun kick with a second priority or muzzle velocity under an ADS limit, are still slow; recovery in the pattern and the kick fade make tight ADS limits slower (AKM 300 ms: 1.3 s to over 75 s with the Silent Suppressor allowed or locked, 0.7 s without it, [2026-12-25](docs/sweeps/rust_profile_stalls.md#2026-12-25-tight-ads-limits-under-recovery-open)) ([stall log](docs/sweeps/rust_profile_stalls.md#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed)).
- FS-12 pump mode is not scored ([limitation](docs/mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode)).
- The Desert Eagle's fixed left offset is unexplained; it does not affect its score ([analysis](docs/recoil/random_recoil.md#confounded-by-camera-shake-2026-12-20)).

## Client validation (Global/Garena)

- [ ] **Validate perceived recoil metrics and weights in the client.** First ranking (2026-12-21, isolation builds): pattern ≫ camera shake > kick ([result](docs/research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21)). Camera shake (2026-12-25): 39% more is clearly worse on the M4A1, most of all when switching targets in automatic fire ([test](docs/optimization/recoil_generator.md#camera-shake-test-2026-12-25)). An equal-score pair (more shake against more recoil) felt equal when switching targets and slightly favored less recoil on a still target; weights 15 to 25 pick the same builds, so 25 stays. An equal-score AK-12 pair (sideways against vertical recoil) tied on a still target and when tracking ([test](docs/optimization/recoil_generator.md#tracking-test-2026-12-25)). Burst and single fire count sideways recoil [4 times](docs/optimization/recoil_generator.md#burst-and-single-fire-2026-12-25) after one M16A4 test; single shots untested. Compare the RM277's best builds before and after the [steeper kick](docs/optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24) (kick 0.72 → 0.65, pattern 16% → 23%). Compare AN-94 and M250 builds before and after [recovery in the pattern](docs/optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24). [G3 fire-rate check](docs/optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24) (2026-12-25): order as scored on a still target, not when tracking. Repeatable ADS comparisons for horizontal and vertical recoil, camera shake and sight kick, recording stance, FOV, distance and cadence. Test sustained Auto and repeated trigger pulls, validate component scales and the 40/20/40 default weights, and publish stock rankings with component scores. Keep source timing distinct from measured client behavior. [Draft score](docs/recoil/perceived_recoil_score.md) · [Timed paths](docs/recoil/timed_recoil_paths.md) · [Burst capture](docs/optimization/problem_definition.md#burst-cadence-and-recoil-recovery-capture)

- [ ] **Kick of the .357 Revolver and M700** (user, 2026-12-23: later). Both show kick as *Not measured*, and their parts' kick does not count. Compare the .357 in game with and without the Zephyr Stock, other parts equal: clearly less kick without it means its stock 0 is real and the part's row can count again. The M700 needs its fixed firing animation (`WeaponFiringAnimSingleTable`) imported and scaled. [Kick sizes](docs/recoil/absolute_kick_and_sway_sources.md#kick-sizes-2026-12-06)

## Done

One line each; details and older items are in the [history](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo).

- [x] Sideways recoil counts 8 times vertical in Lowest Recoil, in place of the 1/4/6/10 speed steps; the user's four grip tests agree (2026-12-25). [Rule and tests](docs/optimization/recoil_generator.md#sideways-weight-2026-12-25)
- [x] Part kick factors work in game at full size: the red dot moved 1.30 × (predicted 1.32, QCQ171) and 1.48 × (1.45, CI-19) (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#red-dot-kick)
- [x] Part shake factors work in game, vertical confirmed on video; the Stability panel leaves them out (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#hand-stop-video)
- [x] Breathing sway: tolerable to 0.30°, not quite at 0.34° (QCQ171, one tester); size and motion confirmed on video (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#sway-ladder)
- [x] Operations: Max plus two alternates, one total budget (2026-12-22). [Evidence](docs/optimization/category_rules.md#operations-max-and-alternates-2026-12-22)
- [x] Lowest Recoil perceived recoil score (2026-12-22). [Evidence](docs/optimization/recoil_generator.md#perceived-recoil-score-2026-12-21)
- [x] Custom objectives on the live site (2026-12-22). [Evidence](docs/superpowers/specs/2026-12-12-priority-objective-design.md)
- [x] Node solver (Exact ordinary) retired, phase 2 (2026-12-21). [Evidence](docs/superpowers/specs/2026-12-07-live-wasm-solver-design.md)
- [x] Adopt client data as the primary source (2026-12-20). [Evidence](.claude/reference/research.md#source-order-2026-12-20-dfttk-limited-2026-12-22)
- [x] Packs without the dfttk snapshot (2026-12-22). [Evidence](docs/mechanics/game_client_weapon_mechanics.md)
- [x] Random recoil in the score (2026-12-20). [Evidence](docs/recoil/random_recoil.md#built-2026-12-20)
- [x] Solver model on the client fields (2026-12-20).
- [x] Rust: M4A1 camera-only takes 7.4 s (2026-12-21). [Evidence](docs/sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only)
- [x] Rust: very tight ADS limits (2026-12-23). [Evidence](docs/sweeps/rust_profile_stalls.md#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed)
- [x] Rust: slow Balanced proofs (2026-12-23). [Evidence](docs/sweeps/rust_profile_stalls.md#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed)
- [x] Kick stats a part brings (2026-12-23). [Evidence](docs/recoil/absolute_kick_and_sway_sources.md)
- [x] Rust: perceived recoil stalls (2026-12-21). [Evidence](docs/sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only)
- [x] Custom: refuse opposite directions inside one substat family (2026-12-22). [Evidence](https://claude.ai/artifact/MuQi9efAreLHEpgJTUpBE4#custom)
- [x] Workshop UI overhaul (2026-12-22). [Evidence](docs/superpowers/specs/2026-12-22-workshop-ui-overhaul-design.md)
- [x] Builder stat displays from client data (2026-12-21). [Evidence](https://claude.ai/artifact/MuQi9efAreLHEpgJTUpBE4#builder)
- [x] Release retro 2026-12-22 (2026-12-22).
- [x] Worktree and subagent workflow (2026-12-04). [Evidence](.claude/reference/repo-and-workflow.md#parallel-workers-ui-solver-data)
- [x] Recoil pattern of weapons without full auto (2026-12-22). [Evidence](docs/mechanics/game_client_weapon_mechanics.md#m16a4-burst-check-2026-12-22)
- [x] Recoil chart of weapons without full auto (2026-12-22).
- [x] In-game checks of the display-only stats (2026-12-23). [Evidence](docs/mechanics/game_client_weapon_mechanics.md)
- [x] In-game checks of inferred native rules (2026-12-22). [Evidence](docs/mechanics/game_client_weapon_mechanics.md#gunsmith-panel-check-2026-12-22)
