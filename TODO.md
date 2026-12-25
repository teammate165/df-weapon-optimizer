# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest: [2026-12-23](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

- [ ] **Rust Custom: two-sided stat-limit bands** (2026-12-20; hip spread and M4A1 shake fixed 2026-12-21; limit shaving and the pin cutoff 2026-12-22). Root cause (2026-12-22, later): the box kept shared factors apart. Exact shaving, product shaving, coupled targets and Mult_A lattices took vertical kick lower's bound from 82.7 to the true floor 95.000; certificates identical. Left: nodes with a curve-mapped main open (the lattice needs a point Mult_C), and constant objectives (gun kick on M4A1) finding their first build late ([2026-12-22, later](docs/sweeps/rust_profile_stalls.md#2026-12-22-later-two-sided-bands-the-box-lost-what-the-limits-pin)). Done when the M4A1 band cases certify within 10 s with unchanged certificates.
- [ ] **Site: certify most searches within 30 s** (user, 2026-12-26, in place of a quality gate, which was refused). Low Recoil in Operations, one thread, `tools/bench_wasm.mjs`: AKM, K416 and MP5 certify all three builds; M4A1, CI-19, AK-12, RM277 and QCQ171 end Best found. Next session, with the speed items below. Idea, untested: the slow part asks whether any build fits a limit, which needs no shared memory, so split the builds into disjoint groups (barrel, stock) over several browser workers. First test how evenly M4A1 and CI-19 split; M4A1's last proof took about 9 s on 8 threads. If badly, speed up the proof itself. Needs your approval: using several cores of a visitor's computer (proposed: half, at most 8). Done when most weapons certify Max and both alternates.
- [ ] **Solver drops a lock on a hidden part** (2026-12-24). Locking the M249's HVK Chainsaw Kit (`13020000590`, hidden in Detonation) certifies a build without it; likely cause: the `fixed` constraint has no terms left and is never checked. Done when such a request ends as no build or an error in every search method, with a test.
- [ ] **Speed up tight ADS limits and the QJB201** (user, 2026-12-25: later session, together). Kick fade and recovery slowed both: AKM ≤ 300 ms with the Silent Suppressor allowed or locked (1.3 s to over 75 s), and the QJB201 (Detonation, one thread as in the browser: at 40/20/40 about 6 s before, Max unproven after 90 s now; at the default weights unproven after 45 s; benchmark 0.16 to 2.0 s, accepted in the baseline for now), whose bound takes the slowest schedule until its gas block is chosen ([measurements](docs/sweeps/rust_profile_stalls.md#2026-12-25-tight-ads-limits-under-recovery-open)). Done when AKM ≤ 300 ms with the suppressor locked certifies within 10 s and the QJB201 within 0.5 s, certificates unchanged.
- [ ] **Investigate slow Warfare solves** (user, 2026-12-25). SG552, Warfare, Lowest Recoil, ADS time ≤ 300 ms, fire-rate parts excluded, Holographic Sight and 45-Round Extended Mag locked: WASM took 432.7 s (3,415,129 nodes) to certify Max. Local Rust takes 4.7 s (1.8M nodes), and 0.08 s without the ADS limit. The user suspected the ammo slot, but forbidding its one part (`13550000004`) changes neither time nor nodes. Look at the tight ADS limit and at why WASM is about 90 times slower. Done when the cause is recorded and the case certifies in WASM within 30 s, or the limit is explained.

Known gaps left by finished items:
- Rust: M4A1 alternates at 260 to 280 ms ADS, and gun kick with a second priority or muzzle velocity under an ADS limit, are still slow; recovery in the pattern and the kick fade make tight ADS limits slower (AKM 300 ms: 1.3 s to over 75 s with the Silent Suppressor allowed or locked, 0.7 s without it, [2026-12-25](docs/sweeps/rust_profile_stalls.md#2026-12-25-tight-ads-limits-under-recovery-open)) ([stall log](docs/sweeps/rust_profile_stalls.md#2026-12-23-tight-ads-limits-and-slow-balanced-proofs-fixed)).
- The Desert Eagle's visible firing animation (gun up and left, 2° camera roll) is a baked clip our exporter cannot read, so its kick score leaves it out ([recordings](docs/recoil/random_recoil.md#desert-eagle-recordings-2026-12-26)).
- Kick of the M700 and .357 Revolver stays *Not measured* (user, 2026-12-26: not worth scoring). The M700's Whirlwind Frame about halves the gun's movement in game and gets no credit ([recordings](docs/mechanics/game_client_weapon_mechanics.md#kick-without-a-row-2026-12-26)).

## Client validation (Global/Garena)

- [ ] **Release the Quick build** (built 2026-12-26: [rule and in-game check](docs/optimization/category_rules.md#quick-build-2026-12-26)). The user set the recoil gap in game: 2.8% felt the same on M4A1, 2.9% on MP5 should be a bit smaller, so it is 2%. Checked and committed 2026-12-26. Left: try it in a local preview, then push and deploy (user's go). Also in it: Low Recoil shows Quick as Max, its Operations alternates are quick too, a riser always carries a sight, and the page reminds the user to keep a sight. Done when released or dropped.

## Done

One line each; details and older items are in the [history](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo).

- [x] Sideways weight 4 kept for burst and single fire: the user preferred more climb over more sideways on the SKS, as scored (2026-12-26). [Tests](docs/optimization/recoil_generator.md#burst-and-single-fire-2026-12-25)
- [x] Steeper kick above 0.5 removed from Lowest Recoil: the user preferred less climb over less kick on the ASh-12 and M14 (2026-12-26). AN-94, M250 and RM277 comparisons dropped: too small or mixed to feel. [Tests](docs/optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24)
- [x] FS-12 pump mode is its own weapon, "FS-12 Shotgun (Pump)", at 71 rpm (2026-12-26). [Values and rules](docs/mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode)
- [x] Perceived recoil weights 60/25/15 (pattern/shake/kick) settled for one player (user, 2026-12-26): [ranking](docs/research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21), [shake](docs/optimization/recoil_generator.md#camera-shake-test-2026-12-25), [sideways](docs/optimization/recoil_generator.md#tracking-test-2026-12-25). Both follow-ups are done; [what was dropped](docs/archive/project_todo_history.md#2026-12-26-recoil-validation-item-closed).
- [x] Sideways recoil counts 8 times vertical in Lowest Recoil, in place of the 1/4/6/10 speed steps; the user's four grip tests agree (2026-12-25). [Rule and tests](docs/optimization/recoil_generator.md#sideways-weight-2026-12-25)
- [x] Part kick factors work in game at full size: the red dot moved 1.30 × (predicted 1.32, QCQ171) and 1.48 × (1.45, CI-19) (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#red-dot-kick)
- [x] Part shake factors work in game, vertical confirmed on video; the Stability panel leaves them out (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#hand-stop-video)
- [x] Breathing sway: tolerable to 0.30°, not quite at 0.34° (superseded 2026-12-26 by the recheck above; QCQ171, one tester); size and motion confirmed on video (2026-12-25). [Evidence](docs/research/2026-12-25-kick-fade-and-sway-tests.md#sway-ladder)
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
