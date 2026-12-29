# Project todo list

Rules: read this at the start of project work; keep each item to its requirement, acceptance criteria and links; mark `[x]` only when the stated validation is met.
Move dated progress, measurements and sweep tables to the linked doc or the [backlog history](docs/archive/project_todo_history.md) (latest: [2026-12-23](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo)).
Preserve source IDs, game versions, price provenance and reproducible evidence; keep missing prices distinct from zero; mark provisional translations and unverified interpretations as hypotheses.
A source-model match and a client measurement establish different things. Code import uses DeltaForceAPI (2026-12-15); code generation stays research: the API makes codes, but Garena rejected one (2026-12-28, [archive](docs/archive/weapon_import_codes.md#code-generation-through-deltaforceapi-2026-12-28)).

## Now

Known gaps left by finished items:
- Site, 30 s on one core: every weapon certifies. With the solver released 2026-12-29 the slowest is the M4A1 in Detonation, 16 s on this PC, so a computer half as fast can still leave it *Best found*. The user allows at most 4 cores, only if one core cannot do it (2026-12-26).
- **Price Worker, CPU time:** refreshes take at most 9 ms of the free plan's 10 since 2026-12-29 (was 10 to 20). The daily history save took 9 to 27 ms; since 04:19 UTC that day it asks 12 items a run in place of 45, not yet measured live (it next runs just after 00:00 UTC) ([numbers](docs/mechanics/catalog_sync_and_prices.md#price-worker-cpu-time-2026-12-29)). Done when a day of `node cloudflare/logs.mjs --runs --minutes 1440 --limit 2000` shows every run under 10 ms and no `exceededCpu`.
- Restricted Zone and Resonant 2 Integral Stocks are held untunable for now (user, 2026-12-28): the game stopped calibrating them though its tables still allow it. After a game update, check in game. If it works again, undoing is one edit: drop them from `untunable` in `data/pack_extras.json`, then rebuild the export and `verify_rust --accept` (4 benchmark certificates move back). [Evidence](docs/mechanics/game_client_weapon_mechanics.md#integral-stocks-and-bow-sights-cannot-be-calibrated-2026-12-28)
- Two-sided ±5% limits (only the recoil research script asks for them): 7 of the 18 M4A1 cases stay *Best found* at 10 s. Kick lower, kick higher, pattern V higher and pattern lower ([causes](docs/sweeps/rust_profile_stalls.md#2026-12-26-later-exact-shake-values-and-tied-tails)); closed by the user 2026-12-26.
- Rust: gun kick then perceived recoil under an ADS limit is still slow (MP5 at 230 ms: *Best found* after 12 s; [cause](docs/sweeps/rust_profile_stalls.md#2026-12-26-the-open-slowdowns-six-causes)).
- The Desert Eagle's visible firing animation (gun up and left, 2° camera roll) is a baked clip our exporter cannot read, so its kick score leaves it out ([recordings](docs/recoil/random_recoil.md#desert-eagle-recordings-2026-12-26)).
- Kick of the M700 and .357 Revolver stays *Not measured* (user, 2026-12-26: not worth scoring). The M700's Whirlwind Frame about halves the gun's movement in game and gets no credit ([recordings](docs/mechanics/game_client_weapon_mechanics.md#kick-without-a-row-2026-12-26)).

## Next

- [ ] **Lean solver rewrite** (user, 2026-12-29): one bound, one question type, one copy of the score formula. Done when `replay_questions` and `diff_rust` show 0 lost and 0 different against today's solver, and `bench_wasm` loses no certificate. [Principles, numbers, plan](docs/research/2026-12-29-lean-solver-rewrite.md)
- [ ] **Leaderboard button** (user, 2026-12-29): rank every gun by one unusual target, such as [felt recoil](docs/research/2026-12-24-weapon-recoil-ceiling.md), [hip spread](docs/research/2026-12-12-lowest-max-hip-spread.md) or [sprint to fire](docs/research/2026-12-27-sprint-to-fire.md). Done when a script builds the lists under the current scoring, each names mode, version and *certified* or *Best found*, and a click opens that build.
- [ ] **Weapon pictures from the game client** (user, 2026-12-29): export the part layers ourselves and serve them from our site, packed per gun, in place of dfttk.com, which is slow and unreliable for testers. Done when every gun and part draws, the M250 magazine and AN-94 muzzles included, with no request to dfttk.com. [How it draws now](docs/builder/weapon_composition.md)
- [ ] **Make the site workflow more intuitive** (user, 2026-12-28; live since 2026-12-29). Left: a speaker's review of the Vietnamese and Chinese page texts (59 items have no client name in them); check in game that tier colours match.

## Client validation (Global/Garena)

- [ ] **With the next solver change:** move All-Round's search (`trade_search`, `trade_alternates`, `trade_tiers`, `Carry`) from `main.rs` into its own file, a plain move: reading `main.rs` was 18% of what the last solver agent read. `solver.wasm` is 2.5 KB under its size limit, so that change may need to free room.
- [ ] **All-Round preset** (the default goal since 2026-12-28, user): the best trade of felt recoil for speed, and of the near-best builds the steadiest ([design](docs/superpowers/specs/2026-12-28-all-round-design.md), [results](docs/research/2026-12-27-one-search.md), [earlier tests](docs/research/2026-12-27-acceptable-recoil.md)). Bolt actions and the bow get the Low Recoil result. Every gun it covers proves the trade and the tie-break in WebAssembly in 30 s in all three modes. Left: the SCAR-H in Warfare with a locked sight ([handoff](docs/handoff.md)).

## Done

One line each; details and older items are in the [history](docs/archive/project_todo_history.md#2026-12-23-moved-from-todo).

- [x] **Fire rates, pictures, saves, warnings** (user, 2026-12-29): firing schedules show both rates, fire-rate parts combine in any order, lost pictures are asked for again, saves take under half the cookie space, and a part both kept and excluded says so.
- [x] **All-Round in Operations: up to 3 builds** (user; released 2026-12-29): one solver call, 121 of 121 cases certified with Max unchanged, 328 s in place of 432, worst 20.2 s. [Numbers](docs/optimization/rust_cpu_speed.md#all-rounds-three-builds-in-one-call-2026-12-29)
- [x] **Attachment meta analysis updated** (2026-12-29): all 2,092 results certified, prices of that morning. Detonation income, kill pay and kill classes are carried over from the same client version. Local: `.scratch/meta-20261229/report.md`.
- [x] **Faster solver: every idea of the handoff has a verdict** (released 2026-12-29): cheaper memory takes All-Round in Detonation on the site engine from 533 to 259 s, worst gun 25.7 to 16.2 s, same proofs. Two halves and dead ends do not pay. [Numbers](docs/optimization/rust_cpu_speed.md#cheap-memory-2026-12-29)
- [x] **Stock part named on its row, `app.js` split** (released 2026-12-29): results and saved builds are in `builder/results.js` and `builder/saved-builds-window.js`.
- [x] **Site in Vietnamese and Chinese** (2026-12-29): the choice is remembered; names come from the game client.
- [x] **All-Round at different prices in Detonation** (user, 2026-12-28): Min and Balanced beside Max; Min is never slower than the stock weapon. [Rules](docs/optimization/category_rules.md#all-round-in-detonation-2026-12-28), [numbers](docs/research/2026-12-27-one-search.md#cheaper-builds-in-detonation-2026-12-28)
- [x] **Effective range as a sub stat** (user, 2026-12-28): a limit and a Custom goal, `effectiveRange` in `builder/detailed-stats.mjs`.
- [x] **Suppressed only switch** (user, 2026-12-28): every build carries a suppressor; the three switches now share a Part rules list. [Design](docs/superpowers/specs/2026-12-28-suppressed-only-design.md)
- [x] Full-auto first shot reads the full-auto pattern, not the single-shot value (M14, 2026-12-28). [Evidence](docs/mechanics/game_client_weapon_mechanics.md#m14-first-shot-check-2026-12-28)
- [x] **No lasers switch** (user, 2026-12-27): off by default because lasers give tactical aiming. It bans the six devices with an enabled laser bonus; kept slots stay.
- [x] **Sideways kick counts double in Low Recoil** (2026-12-27): two fair AKM tests agree, and the new best AKM and Thompson builds feel better in game; 13 of 69 best builds change. [Tests and limits](docs/optimization/recoil_generator.md#horizontal-kick-test-2026-12-27)
- [x] **Price history** (2026-12-27): the price Worker keeps each day's trade prices for a year; since 2026-12-29 prices are the last hour's average trade, each item every 12 minutes ([how](docs/mechanics/catalog_sync_and_prices.md)).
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
