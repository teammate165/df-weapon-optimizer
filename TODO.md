# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest: [2026-12-23](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research ([archive](docs/archive/weapon_import_codes.md)).

## Now

Known gaps left by finished items:
- Site, 30 s on one core: every weapon certifies, but M249 has little time to spare (30 s with preparation; 9 s less since 2026-12-27), so a slower computer can leave its alternates *Best found*. The user allows at most 4 cores, only if one core cannot do it (2026-12-26).
- Two-sided ±5% limits (only the recoil research script asks for them): 7 of the 18 M4A1 cases stay *Best found* at 10 s. Kick lower, kick higher, pattern V higher and pattern lower ([causes](docs/sweeps/rust_profile_stalls.md#2026-12-26-later-exact-shake-values-and-tied-tails)); closed by the user 2026-12-26.
- Rust: gun kick then perceived recoil under an ADS limit is still slow (MP5 at 230 ms: *Best found* after 12 s; [cause](docs/sweeps/rust_profile_stalls.md#2026-12-26-the-open-slowdowns-six-causes)).
- The Desert Eagle's visible firing animation (gun up and left, 2° camera roll) is a baked clip our exporter cannot read, so its kick score leaves it out ([recordings](docs/recoil/random_recoil.md#desert-eagle-recordings-2026-12-26)).
- Kick of the M700 and .357 Revolver stays *Not measured* (user, 2026-12-26: not worth scoring). The M700's Whirlwind Frame about halves the gun's movement in game and gets no credit ([recordings](docs/mechanics/game_client_weapon_mechanics.md#kick-without-a-row-2026-12-26)).

## Next

- [ ] **Update the attachment meta analysis** once the solver update in progress ships (user, 2026-12-27). Rerun the builds in `.scratch/meta-20261227/` (local only) with the new solver, plus prices from the saved history. Done when every table, pick rate, price verdict and written claim on the page is rechecked and the artifact is updated.

## Client validation (Global/Garena)

- [ ] **How much recoil is acceptable** for faster aim: find the recoil level up to which the player can watch the enemy instead of the reticle. Done when the M4A1 ladder is rated in game and the level is checked on five more weapon archetypes ([sprint-to-fire test](docs/research/2026-12-27-sprint-to-fire.md) played 2026-12-27: felt, so counted) ([design](docs/superpowers/specs/2026-12-27-acceptable-recoil-design.md), approved 2026-12-27). [Speed tables](docs/research/2026-12-27-acceptable-recoil.md) done; M4A1 ladder rated 2026-12-27: the limit is between 32.5% and 40% of a stock AKM's felt recoil at 1.5x zoom, 25% to 32.5% at 3x; AKM and MP5 at 2x did not fit one level; the AKM pair, reversed at 2x, follows the score at 1.5x. Certified 30% builds at 1.5x: MP5 and Vector acceptable, M249 not (vertical jiggle), so a sideways-kick limit is ruled out. The M249 jiggle is the start of the burst. On a second look it bothered the user less. The fallback of 12% above the steadiest build failed on the AKM (36.5%) and M14 (37.8%). K (uneven) was worse at an equal score, but of 50 patterns only the AKM Performance Barrel Combo pulls down repeatedly, and Low Recoil's default search already avoids it. AKM with the Practical Long barrel at 35%: acceptable, so the working limit is 35% at 1.5x and 25% at 3x. Rule (user): 30% for every gun, up to 35% where 30% is out of reach, as a new preset for versatile weapons. Name: All-Round; a gun above 35% gets its best Low Recoil build. One search from the 30% cap works without a Rust change; the certificate allows 3% on speed (user). Burst and single fire: 55% of own stock recoil suits the M16A4 and SR-25; the M1014 failed at 75%. M1014 at 55% good; after weighing 45%, the user chose 55% for all of these guns. **Proof of concept** in the local builder (`tools/all_round.mjs`, [state](docs/research/2026-12-27-acceptable-recoil.md#proof-of-concept-2026-12-27)), on branch `all-round` only, not deployed: `source` stays exhaustive (user, 2026-12-27). Goal since 2026-12-27 (user): the best trade of recoil for speed, percent for percent, under one 35% ceiling, instead of the fastest build at 30% ([built on branch `one-search`](docs/research/2026-12-27-one-search.md#percent-for-percent), sound, too slow for the site's 30 s). Speed is now ADS time 45, ADS movement 45, sprint to fire 10, moving at 2.15 m/s or faster (user picked it in game, 2026-12-28). Next: make that proof faster; the user tests it in game (`python tools/builder_server.py --port 8766` in this worktree, method Rust (local)); then why the M4A1 and SR-25 run out of 30 s in the browser, the design doc for approval, `run_tests.py --browser`. Merge only when the user asks.

## Done

One line each; details and older items are in the [history](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo).

- [x] **Exclude lasers switch** (user, 2026-12-27): under the fire-rate checkbox in the optimizer, off by default because lasers give tactical aiming. It bans the six devices with an enabled laser bonus; kept slots stay. Not deployed.
- [x] **Sideways kick counts double in Low Recoil** (2026-12-27): two fair AKM tests agree, and the new best AKM and Thompson builds feel better in game; 13 of 69 best builds change. [Tests and limits](docs/optimization/recoil_generator.md#horizontal-kick-test-2026-12-27)
- [x] **Price history** (2026-12-27): the price Worker fetches at 07:00 and 19:00 UTC+7 and keeps each day's trade prices for a year ([how](docs/mechanics/catalog_sync_and_prices.md)).
- [x] **Detonation money in game** (user, 2026-12-27): win and first-loss income, armour prices, part points = money, savings and kill pay all match the client files ([values](docs/mechanics/game_client_weapon_mechanics.md)).
- [x] **Solver: special-case rules reviewed** (2026-12-27): coupled pairs, split trades, shared curves and joint kick all still make some search faster, so none was removed ([numbers](docs/sweeps/rust_profile_stalls.md#2026-12-27-last-which-older-rules-the-priced-bound-replaces)). Joint kick was rewritten with 215 fewer lines at the same speed ([what else was tried](docs/sweeps/rust_profile_stalls.md#2026-12-27-a-simpler-joint-kick)).
- [x] **Solver: coupled pairs no longer slow Quick as much** (2026-12-27): site benchmark 264 to 253 s, worst unchanged, no weapon slower. [Cause and numbers](docs/sweeps/rust_profile_stalls.md#2026-12-27-coupled-pairs-in-quick).
- [x] **Solver: one bound for recoil, limits and price** (2026-12-27): site benchmark over the 69 weapons 420 to 263 s, worst 26.8 to 17.4 s, all certified. [Proof](docs/optimization/pruning_proofs.md#rust-solver-priced-trade-offs-2026-12-27), [numbers and the dropped per-branch order](docs/sweeps/rust_profile_stalls.md#2026-12-27-later-ruled-out-choices-and-the-patch-table).
- [x] **Quick build released** (2026-12-27): fastest aim within 2% felt recoil ([rule and in-game check](docs/optimization/category_rules.md#quick-build-2026-12-26)), with the faster solver and the sight and magazine reminder.
- [x] **Site: certify most searches within 30 s** on one core (2026-12-26): all 69 weapons certify every result ([cause and numbers](docs/sweeps/rust_profile_stalls.md#2026-12-26-the-sites-30-seconds)).
- [x] The site's Quick search is guarded (2026-12-26): `diff_rust --quick` compares two solvers on it, and `bench_wasm.mjs` fails when a weapon loses a certificate it had in 30 s.
- [x] **Slow solves: tight ADS limits, QJB201, Warfare** (2026-12-26). SG552 Warfare in WASM 432.7 to 1.8 s, QJB201 over 50 to 0.6 s on one thread (0.8 s at 50/50; the user accepted this over the 0.5 s target), AKM 300 ms with the suppressor locked 0.15 to 0.3 s, M4A1 260 to 320 ms certified in 4 to 11 s ([causes](docs/sweeps/rust_profile_stalls.md#2026-12-26-the-open-slowdowns-six-causes)).
- [x] A lock on a part hidden in Detonation ends as no build in the Rust solver, native and WASM; Coordinate passes already refused it (2026-12-26). The lock had become a constant rule that no slot change ever triggered (`legal.rs`).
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
