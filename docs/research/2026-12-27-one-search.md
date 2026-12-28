# One search with recoil as a budget (experiment, 2026-12-27)

**Question (user):** can Low Recoil and All-Round treat felt recoil as a budget, like money, and return the proven fastest build from one search? Soundness first, speed later.

## Idea

Today `quick_search` keeps recoil as the goal and tightens a speed limit in steps, each a new search. The test makes speed (`snapPace`) the goal, felt recoil the second goal (ties only), and money, recoil and sway budgets. The best build found so far tightens the speed limit while the search runs.

## Prediction (written before coding)

- **Same answer:** at least as fast as today's 0.1% runs on the five guns, never faster than their proven bound.
- **Faster to an exact proof** on the K416 (today 53.9 s at 0.1%, about 20 s of it in restarts) and SR-25 (43.1 s). One thread, native.
- **M4A1 and SCAR-H stay open at 60 s:** their time goes into one long last proof, which this does not change.
- **Rejected if** any check below finds a faster build under the budgets, or no gun gets faster.

## Change

`quick.single` on the request (`single_search`, `solver/rust/src/main.rs`); nothing sends it yet. The goal is a Custom list, `snapPace` then perceived recoil, with the recoil cap as one more limit. A first build comes from today's first step and local improvement.

## Why it is sound

- **Recoil as a limit:** a pinned group of parts now fixes the recoil inputs too (`loss_targets`), so its cached tuning holds for every build that shares them. The exact check already refused builds over the cap.
- **The falling speed limit** (`Evaluator::best_so_far`) is always the raw speed of a build already offered. A build it removes is strictly slower, so it ranks after that build; an equal one stays and competes on recoil and price. A refuted node or ruled-out choice stays refuted, as the limit only falls.
- **Cached tunings stay valid** because the goal is the limited value itself: the least speed under a looser limit is the same number, or is already beaten. This fails with recoil as the goal, as today: a cached tuning may miss the tighter speed limit.
- Only Max runs, so no later phase needs a dropped node.

## Results

Site settings (Operations), All-Round's first recoil limit, native, one run each. Today's search was asked for 0.1%, the new one has no margin.

| Gun | Threads | Today, 0.1% | One search, exact |
|---|---:|---:|---:|
| MP5 | 1 | 1.3 s | 0.9 s |
| K416 | 1 | 53.9 s | 32.3 s |
| SR-25 | 1 | 43.1 s | 43.1 s |
| M4A1 | 1 | open at 60 s | open at 60 s, within 7.0% |
| SCAR-H | 1 | open at 60 s | open at 60 s, within 6.0% |
| M4A1 | 8 | 26.2 s | 32.9 s |
| SCAR-H | 8 | 49.4 s | 30.1 s |

**Weak point:** cut short, it knows less. On one thread the M4A1 is within 7.0% after 60 s, where today's search proves 3% in 25.8 s. The prediction held on one thread except for the SR-25, which was no faster. On 8 threads the M4A1 was slower than today at 0.1%.

**Checks**
- Brute force (`tests/native_oracle.mjs --one-search`): 89 fixtures, 1,346 questions on 1 and 4 threads, all equal, tied builds included.
- Against the unchanged solver, on random guns, banned parts, attachment budgets and recoil limits: 203 agree, 0 differ, 13 ran out of time.
- Two solvers broken on purpose: a speed limit set 1% too low was caught by the random cases (19 times), a pinned group that ignores recoil by brute force only.
- The oracle's ordinary questions on the changed solver: all 89 fixtures pass. Low Recoil's searches on five guns: all certified, as before. `cargo test`: 17 passed.

**Verdict:** sound on every check, and it works on all five guns. Speed is mixed; optimizing comes next.

**Next goal** (user, 2026-12-27): percent for percent, [below](#percent-for-percent).

- Not run: `verify_rust`, `diff_rust`, the browser build, Detonation and Warfare on whole guns.

## Percent for percent

**Goal** (user, 2026-12-27): the least felt recoil × `snapPace` under one ceiling: 35% of a stock AKM's felt recoil, or 55% of own stock for burst and single fire. Giving up 1% more recoil must buy over 1% more speed. `quick.trade` (`trade_search`, `solver/rust/src/main.rs`); All-Round sends it on branch `one-search` only.

**How:** the recoil range, from the proven least to the ceiling, is cut into bands of 8% felt recoil. Each band is one search, and all share the best score so far.

**Why it is sound**
- In a band whose least recoil is R, a build that scores as well as the best has `snapPace` ≤ best / √R. That is the live speed limit, with 1e-12 of slack. A build with less recoil than R may be cut there, but another band covers it.
- Node bound: √(least recoil) × least pace. Both steps only grow with their inputs.
- Priced bound: ½·ln(recoil) + ln(pace) is a sum of the forms it already has. A flat form becomes a log through its chord, which lies below the log over the band.
- The ordering is score, recoil, price, then the smallest key, inside a band and between bands.

**Checks**
- Brute force (`tests/native_oracle.mjs --trade`): 89 fixtures, 1,346 questions, all equal.
- Real guns with random banned parts, attachment budgets and ceilings, against the unchanged solver's least recoil at eight speeds: 76 agree, 0 wrong, 41 ran out of time.
- Two solvers broken on purpose: a priced sum 2% too high was caught by the random cases (8 times), a speed limit 2% too low by brute force only.
- `tests/all_round.mjs` and `cargo test` pass; Low Recoil still certifies its five guns.
- Not run: `verify_rust`, `diff_rust`, the browser and its WebAssembly build, Detonation and Warfare on whole guns, the other weapons.

**Results** (3% margin on the score; native, one run each)

| Gun | Felt recoil | ADS | 30 s, 1 thread: score above the best known | Proven |
|---|---:|---:|---:|---|
| MP5 | 31.3% | 184 ms | 0.9% | 3.8 s, 1 thread |
| K416 | 32.9% | 166 ms | 1.0% | 48.2 s, 1 thread |
| SR-25 | 44.6% of own | 188 ms | 0.8% | 55.9 s, 7 threads |
| SCAR-H | 32.7% | 160 ms | 0.1% | 76.4 s, 7 threads |
| M4A1 | 26.2% | 183 ms | 3.3% | 61.2 s, 20 threads |

**Verdict:** sound on every check, and it stops where the earlier table put it. Too slow: on one thread only the MP5 is proven in 30 s. Most of the time goes to the bands below the best build, where the limit on speed is loose.

### In-game verdict and the ceiling (2026-12-28)

Thirteen guns with the Holographic Sight, all certified in under 10 s. User: "every gun looks very good", except the Vector, which "climbs a bit too fast".

**Vector:** the pattern score counts 20 shots, not time. Upward pattern per second: Vector 5.85, CI-19 with the Rapid Gas Block 5.34, the other seven guns compared with the AKM 2.7 to 3.8. One complaint cannot place a limit; at a 30% ceiling the Vector climbs 5.28 per second with 223 ms ADS instead of 179.

**Without the ceiling** (200% of a stock AKM or own stock, never reached) the trade stops by itself:

| Gun | Felt recoil, with → without | ADS, with → without |
|---|---:|---:|
| AKM | 35.0 → 43.1% | 289 → 204 ms |
| CI-19, Rapid Gas Block | 35.0 → 41.6% | 234 → 192 ms |
| Vector | 34.7 → 37.4% | 179 → 148 ms |
| MP5 | 35.0 → 36.0% | 154 → 151 ms |
| M1014 | 54.9 → 65.5% of own | 300 → 236 ms |
| Desert Eagle | Low Recoil build → 58.7% of own | 207 → 212 ms |

The other seven stop below it either way; their small changes are inside the 3% margin.

**AKM** (user, 2026-12-28): not that bad, but the Performance Barrel Combo's movement is off-putting and takes attention; it is the one pattern that pulls down repeatedly, which the score does not count. Without that barrel (all certified, about 7 s):

| Ceiling | Felt recoil | ADS | ADS movement |
|---|---:|---:|---:|
| 35% | 35.0% | 282 ms | 2.30 m/s |
| 38% | 38.0% | 249 ms | 2.75 m/s |
| 40% | 40.0% | 212 ms | 2.93 m/s |
| none | 41.0% | 209 ms | 3.17 m/s |

With it and no ceiling, the trade still picks that barrel (43.1%, 204 ms). To test in game: the 41.0% build.

**Second look** (user, 2026-12-28): the Vector's main issue is side to side wobble and "a big jolt at the end" with a 40-round magazine; the 41% AKM is "too bouncy"; the CI-19 "was actually fine". This rejects climb per second as the cause: the CI-19 is second there.

- **Wobble:** the score takes the farthest sideways offset, not the distance travelled. Sideways travel over 20 shots, model units: AKM with the Performance Barrel 3.06, Vector 2.92; the other seven chart guns 1.25 to 1.74 (CI-19 1.74), the AKM without that barrel 1.26 to 1.46. The two patterns the user disliked are the two far above the rest. By farthest offset they are 0.92 and 0.80, no more than the PTR-32 (0.90), which was fine.
- **Jolt:** the score stops at shot 20. In the model the Vector's pattern starts over at shot 30: climb per shot goes from about 0.2 to 0.56, with the opening's sideways flips.
- **Ceiling:** the AKM without the barrel was acceptable at 35% (2026-12-27) and too bouncy at 41%, so the ceiling stays. The 41% build has the highest pattern term of the set; its kick term is not (MP5), so the cause of the bounce is open.
- **Proposed, not built:** count sideways travel, and more than 20 shots. Both change Low Recoil too and need the sideways weight checked against the earlier in-game pairs.

**Vector, revised** (user, 2026-12-28): most of the spray was manageable; the user suspects an unlucky run of random kicks that stack at its fire rate. The score's fade estimate allows it: 52% of a Vector kick is left at the next shot, the most of the nine chart guns (CI-19 46%, AKM 39%, SCAR-H 30%). Independent kicks then spread 17% wider than one alone, against 12% on the CI-19, so the usual effect is small and only streaks stand out. The fade was measured on one gun, and stacking itself is inferred.

This weakens the sideways-travel idea: the Vector (2.92) is manageable, which leaves the AKM's Performance Barrel as its only case. Not built. **Test:** several full 40-round sprays. A jolt near shot 30 each time is the pattern starting over; one that moves around is random kick.

**Vector jolt settled** (user, 2026-12-28): it jolts vertically about 8 to 5 bullets before the end of 40, so shots 33 to 36; sideways was luck. That is the pattern starting over (modeled shots 30 to 36). Late jolts are rare: over the 42 stock guns with a modeled pattern and a magazine above 20 (28 others skipped, first 60 shots only), four shots after shot 20 against the six before them climb 2.8 times as fast on the Vector (shot 30) and 2.0 times on the MP7 (shot 50); the rest stay below 1.5. No score change: parts scale the whole pattern, so they cannot remove it. A 30-round magazine ends as it starts.

**AKM barrel, without a ban** (2026-12-28): a sudden drop in climb now counts in the pattern ([rule and evidence](../optimization/recoil_generator.md#sudden-drops-2026-12-28)). A first version counted every downward shot; the user rejected it, as a gentle dip is no problem.

### What speed is worth (user, 2026-12-28)

- Sprint to fire matters much less than ADS time and ADS movement speed.
- ADS movement above about 3 m/s (the user is not sure of the number) switches to another third-person strafing animation, with a slight head bob, "which is very good". Faster than that is a plain, small gain.
- None of the three follows Handling in a straight line. Confirmed on the stock M4A1 (Handling 58): from 40 to 60 points ADS movement rises 0.38 m/s, from 60 to 80 0.82, from 90 on nothing. The solver scores the resulting ms and m/s, so the curves are already in; what a gain is worth is not.
- The client tables searched for the animation switch (movement, animation and character tables) do not hold it; it needs an in-game test.
- Dropping sprint to fire alone (`aimPace`) speeds up ADS on eight of twelve guns by 5 to 40 ms, but takes the M4A1 from 3.35 to 2.85 m/s and the SKS from 3.09 to 2.95. The movement step has to come with it: with 3 m/s required, ten of the twelve have a build under the ceiling, and the AKM and M1014 have none (proven).

**Built** (`tools/all_round.mjs`, in `source` since 2026-12-28): All-Round first asks for at least 3 m/s while aiming (`MOVE_GOAL`, a placeholder). Builds that fit are scored by ADS time 80, movement 10, sprint to fire 10 (`strafePace`); when none fits, ADS time 45, movement 45, sprint to fire 10 (`snapPace`). The weights are a first guess, not measured. Checks: brute force on 1,394 questions with `snapPace`; on real guns with `strafePace` 11 random cases agree, 0 wrong, 26 ran out of time.

| Gun (Holographic Sight, Operations) | Felt recoil | ADS | ADS movement |
|---|---:|---:|---:|
| AN-94 | 28.9 → 31.7% | 202 → 155 ms | 3.49 → 3.18 |
| CI-19, Rapid Gas Block | 35.0 → 34.9% | 234 → 249 ms | 2.80 → 3.00 |
| PTR-32 | 34.7 → 35.0% | 196 → 190 ms | 3.02 → 3.00 |
| SKS | 47.2 → 47.7% of own | 185 → 182 ms | 3.10 → 3.00 |
| M4A1 | 26.2 → 26.5% | 189 → 162 ms | 3.32 → 3.00 |
| M16A4 | 51.7 → 55.0% of own | 199 → 161 ms | 3.73 → 3.00 |
| SCAR-H | 31.5 → 35.0% | 173 → 140 ms | 3.36 → 3.09 |
| MP5 | 35.0 → 35.0% | 154 → 153 ms | 3.69 → 3.68 |
| Vector | 34.7 → 34.6% | 179 → 160 ms | 3.70 → 3.27 |
| M249 | 27.0 → 30.2% | 192 → 161 ms | 3.16 → 3.02 |

The AKM and M1014 cannot reach 3 m/s and keep their ADS time and movement. Not played.

**Ceiling** (user, 2026-12-28): the AKM's bounce at 35% is "already rather annoying", "borderline", so it does not go up.

**Strafe test, first ladder** (user's recordings, 2026-12-28; one M4A1, six slider settings from 2.80 to 3.32 m/s, client version not recorded). The user filmed the operator's shadow on the floor; the helmet's top edge was tracked at 60 FPS.

- The floor stripe crosses the screen 18.8% faster in clip 6 than in clip 1; the model says 18.6%. The clips are in order and the speeds are right.
- The helmet bobs in all six: median swing 35, 28, 29, 26, 33 and 28 px (540-line frame), 1.6 px standing still. No step up between speeds.
- So the bob starts below 2.80 m/s, if there is a switch at all. `MOVE_GOAL` 3 is too high. A second ladder from 1.85 to 2.75 m/s is with the user.

**Second ladder** (seven more recordings, 2026-12-28, same M4A1 without the laser, and without the stock for the first four). Helmet swing is the median over 0.6 s windows; standing still is 1.6 px.

| Set speed, m/s | Floor stripe, px/s per m/s | Helmet swing, px |
|---:|---:|---:|
| 1.85 | 376 | 11 |
| 2.00 | 371 | 8 |
| 2.15 | 375 | 26 |
| 2.30 | 378 | 27 |
| 2.45 | 390 | 32 |
| 2.60 | 382 | 32 |
| 2.75 | 326 | 37 |

- **The switch lies between 2.00 and 2.15 m/s**: a slow, shallow drift below it, the full bob above it. `MOVE_GOAL` is now 2.15, the slowest speed seen to bob. Measured on one weapon and one operator.
- The last clip moved at about 2.4 m/s, not 2.75 (cause unknown, perhaps a slider). It does not affect the switch.
- Every test build already passed 2.15, so the goal rarely decides a build. The weights now do. With the goal at 2.15, `strafePace` (80/10/10) gives the M4A1 28.3% felt recoil, 136 ms, 2.69 m/s; `snapPace` (45/45/10) gives 22.8%, 198 ms, 2.85 m/s. `strafePace` slows the AKM to 2.18 m/s, and the user already called about 2.30 low. The weights are open.

**Client assets** (read with `dfx`, 2026-12-28; not in the table export). The third-person rifle set `BS_AR_M_3P_StandMove` holds two moving animations for each direction, `AR_M_3P_Walk*` and `AR_M_3P_Run*`. They sit at 100 (walk), 200 (run) and 300 (sprint) on a 0 to 400 axis, which is a gait scale, not cm/s. Native code turns the real speed into that scale (`NormalizedSpeed`), so the walk-to-run speed is **not in the assets read**. Two values that look like it are not evidence:
- `bSpeedMoreThan200` in `Player_BaseLocomotion_3P_New` drives transitions, and its movement machines (`MoveSM`) have the states Run and Sprint. It probably means "above run" on the gait scale, not 200 cm/s.
- `ZoomAnimSpeedInfo.MaxMoveSpeed` 227 on `BP_DFMCharacter` is a cap or reference speed for aiming; the bob is already full at 2.15 m/s.

The recordings are the evidence for the switch. `MOVE_GOAL` stays at 2.15, the slowest speed seen to bob.

**Weights settled** (user, 2026-12-28): of the two M4A1s the user picked B, equal weights. All-Round now scores `snapPace` (ADS time 45, ADS movement 45, sprint to fire 10) for every weapon, still asking for 2.15 m/s first; `strafePace` is removed. All 13 test builds are certified:

| Gun (Holographic Sight, Operations) | Felt recoil | ADS | ADS movement |
|---|---:|---:|---:|
| M4A1 | 22.8% | 198 ms | 2.85 |
| M249 | 24.6% | 223 ms | 2.95 |
| AN-94 | 33.6% | 160 ms | 3.60 |
| SCAR-H | 33.6% | 157 ms | 3.35 |
| CI-19, Rapid Gas Block | 34.4% | 237 ms | 2.76 |
| PTR-32 | 34.6% | 187 ms | 2.87 |
| Vector | 34.9% | 176 ms | 3.70 |
| MP5 | 35.0% | 153 ms | 3.69 |
| AKM | 35.0% | 282 ms | 2.30 |
| SKS | 47.2% of own | 182 ms | 3.11 |
| M16A4 | 51.4% of own | 195 ms | 3.70 |
| M1014 | 54.9% of own | 300 ms | 2.68 |

The Desert Eagle has no build with this sight under 55% and gets its Low Recoil build.

**Equal weights played** (user, 2026-12-28): AN-94 at 33.6% "very bad to control now (sideways wobble again)"; SCAR-H at 33.6% "bouncier and camera shake more noticeable". The user asked for ADS time 60, movement 30, sprint to fire 10.

- The weights are not the main cause. With 60/30/10 and the 35% ceiling the AN-94 still came out at 33.9% (trade score 322.6), while a 28.8% build scores better (317.9). The 3% certificate margin lets the solver stop at either.
- What separates the liked and disliked builds is the pattern part of the score: AN-94 17.3 → 21.5, SCAR-H 16.4 → 21.7. Kick and camera shake barely rose or fell (SCAR-H camera 11.7 → 9.6, although the user felt more shake).
- **Tie-break tried:** the lowest felt recoil among builds that trade at least as well as the certified one. Exact with Low Recoil solves: limit the pace to G/√loss, raise the loss floor to each proven result, repeat until the build's own trade is within G. AN-94: 33.3 → 27.5%, 34 s on 3 threads. It needs up to 24 solves, and the M4A1, SCAR-H and CI-19 did not finish at 60 s a solve, the M16A4 not in 280 s; it needs a place in the Rust search.
- Not built into All-Round yet; waiting for the user's verdict on AN-94 27.5% (199 ms, 3.15 m/s) and SCAR-H 29.0% (183 ms, 2.99 m/s; not proven to be the lowest).

**Tie-break accepted** (user, 2026-12-28): both guns "feel controllable again". The user went back to equal weights (45/45/10), keeping the tie-break. Rule under test: find the best trade, then take the lowest felt recoil whose trade is within 2% of it, by lowering the recoil limit. Holographic Sight, Operations; 10 s to 3 min a gun on 4 threads; prototype only, not in `tools/all_round.mjs`.

| Gun | Best trade: felt, ADS ms, m/s | Steadiest within 2% | Proven lowest possible |
|---|---|---|---:|
| M4A1 | 22.8%, 198, 2.85 | 19.6%, 220, 2.42 | 18.2% |
| M249 | 26.4%, 191, 3.01 | 24.6%, 223, 2.94 | 22.8% |
| AN-94 | 28.0%, 192, 3.16 | 27.0%, 209, 3.15 | 26.5% |
| SCAR-H | 30.4%, 170, 3.13 | 28.3%, 195, 2.99 | 27.3% |
| MP5 | 35.0%, 153, 3.69 | 30.5%, 194, 3.53 | 30.2% |
| PTR-32 | 35.0%, 178, 2.85 | 32.4%, 205, 2.74 | 32.1% |
| Vector | 35.0%, 174, 3.70 | 33.4%, 193, 3.62 | 33.1% |
| CI-19, Rapid Gas Block | 34.8%, 226, 2.74 | 33.6%, 248, 2.74 | 33.3% |
| AKM | 35.0%, 282, 2.30 | 34.7%, 288, 2.24 | 34.4% |
| SKS (own) | 41.0%, 215, 2.95 | same | 40.6% |
| M16A4 (own) | 50.0%, 195, 3.50 | 45.1%, 212, 3.04 (Best found) | 44.3% |
| M1014 (own) | 54.9%, 300, 2.68 | same | 53.9% |

The best trade was not proven to 0.3% in 45 s for the M4A1, M249, CI-19 and Vector, so their 2% is measured from the best build found.

**Built: steadiest build, down to 28%** (user, 2026-12-28: the SCAR-H "feels good", sight housing wobbles while moving, "nothing too serious"; "lets go with 28%"). `steadiest` in `tools/all_round.mjs`: the best trade is proven to 1%; then the recoil limit drops to 28% of a stock AKM and rises by halves until the lowest limit that still holds a build within 3% of the best trade is known to 1%. A gun whose best trade is already under 28% keeps it. Burst and single fire stop at 44% of own stock recoil, the same share of their 55% limit (assumed, not played). `all_round.steadiest` says whether the second part is proven.

Thirteen guns on 5 threads: nine finish in under 26 s, the PTR-32 in 50 s; the M16A4, CI-19 and M1014 run out of 170 s with the trade certified and the steadiest part open.

## Fast enough for the site (2026-12-28)

**Verdict: target met.** All 12 test guns prove the trade and the tie-break in WebAssembly, one thread, 30 s, Operations, with and without the Holographic Sight locked. One run each, one at a time:

| | No sight locked | Holographic Sight locked |
|---|---:|---:|
| AKM | 5.7 s | 4.3 s |
| AN-94 | 3.7 s | 2.1 s |
| CI-19, Rapid Gas Block | 14.1 s | 10.6 s |
| M1014 | 6.7 s | 5.9 s |
| M16A4 | 16.5 s | 20.1 s |
| M249 | 6.1 s | 5.8 s |
| M4A1 | 18.4 s | 11.8 s |
| MP5 | 2.1 s | 1.7 s |
| PTR-32 | 5.7 s | 4.2 s |
| SCAR-H | 20.2 s | 3.7 s |
| SKS | 4.3 s | 2.1 s |
| Vector | 3.7 s | 5.1 s |

Before, on the faster native binary, 1 of 8 guns did so without a sight and 6 of 12 with one.

**What did it**
- *A tighter bound* on trades ([proofs](../optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28)): slider ranges cut into pieces, lasers counted as the strongest one, required slots.
- *The tie-break inside the solver.* It reuses the best trade as its cutoff; before, every step solved from nothing.
- *Finding good builds.* Proofs had become fast, and the time went into poor builds. The bound computes a near-best blend of parts at every step; trying the parts of that blend first took the M16A4 from 52 s to 6 s (native).

**Every weapon** (native, one thread, 30 to 60 s, up to 6 at once; bolt actions and the bow are left out by design). Weapons where no build gets under the recoil limit give the Low Recoil result.

| Mode | Not proven in full |
|---|---|
| Operations | AS Val, and AS Val with part 13020000561 |
| Detonation | the same two, M4A1, M16A4, SMG-45 |
| Warfare | M4A1: trade certified, tie-break open |

That table is native. In WebAssembly on one thread (`bench_wasm.mjs --all-round`, 2026-12-28: 104 Operations cases, conversion kits included, median 2.4 s) 99 prove both parts. Open: both AS Vals, the K416 and the S12K (trade), and the SVCH with the Carbon Fiber Long Barrel and Chrome-Plated Burst Bolt (tie-break only). The last three are open run alone too.

They are labelled Best found, or keep the trade's certificate with the tie-break reported as open.

That table and the open list are superseded by the next section for Operations.

**Tried and dropped:** climbing from the first build a dive reaches, without the leaps (native: M16A4 52 s, M4A1 open at 60 s).

**Mistakes the checks caught or missed**
- The first required-slot rule certified a wrong M1014 (see the proofs). The bound sampler and the random check both catch it.
- The only-child shortcut also ran in plain searches. It kept every answer but made the M4A1's Detonation search take 7.8 s instead of 0.9, with no build in the first 5 s. The all-weapon comparison ran Operations only and missed it; a browser test caught it. It is now limited to trades, and 207 of 207 cases (every weapon, three modes) are identical to the solver before this work, at the same speed.

## Every step started over (2026-12-28, later)

**Verdict: all 104 Operations cases prove the trade and the tie-break** in WebAssembly, one thread, 30 s (99 before). Total 490 to 382 s, worst 32.0 to 24.3 s, median 2.4 to 2.5 s, four at once, one run each.

**The trend.** The open guns stalled in different places (priced bound, tunings, tie-break), but all of them repeated finished work: `trade_search` asks a chain of questions, each a little tighter, and each began at the root. S12K ran one 4 s search three times, node for node; the AS Val ran one five times; the SVCH kit tried 20 caps from nothing. Earlier speed-ups each shortened one step. Quick build already continued its steps (`Saved::tighter`), the trade search never did.

**What changed**
- *Open nodes are carried* from a stopped step to every tighter one ([proof](../optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28)).
- *One climb, and no leap once nodes are carried:* finding the next build from them takes K416 0.3 s, another climb 2 s.
- *A stalled cap is continued* once before its neighbours are tried.
- *The priced bound now covers patterns without a chart.* It had answered "does not apply" at every node of both AS Vals, so tunings of 500,000 bounds did its work. `rust_bounds.mjs` now fails when the bound does not apply under a limit.

| Operations, WebAssembly | Before | After |
|---|---:|---:|
| K416 | open | 24.3 s |
| S12K | open | 17.2 s |
| SVCH, long barrel and burst bolt | open | 12.0 s |
| AS Val | open | 3.6 s |
| AS Val, Assassin Premium Barrel | open | 2.2 s |
| SCAR-H | 11.8 s | 3.9 s |
| M7 | 13.7 s | 7.1 s |

Slower by over 0.2 s: 20 cases, the most the SR-25 with the short barrel and trigger stock (8.5 to 11.4 s) and the PSG-1 with a precision trigger (2.3 to 4.2 s). 14 builds changed; none breaks the other solver's claims.

**Other modes** (native, one thread, 30 s, 20 guns at once, conversion kits included): Detonation 8 cases open to 3 (M4A1, M16A4, SMG-45), Warfare 5 to 1 (M4A1's tie-break); none lost. With six at once the SMG-45 proves in 28 s; the M4A1 is on the edge.

**Locked Holographic Sight** (WebAssembly, before the last change of cap order): 11 of the 12 test guns prove both parts, 17.4 s at most, and so does the CI-19 with the Rapid Gas Block (10.4 s). The plain CI-19 with that sight lacks the tie-break, as before this work.

**Tried, dropped:** starting the tie-break in the middle of its range instead of at the floor. K416 31 to 24 s, but the SCAR-H and AK-12, which reach the floor, no longer finish. Trying a cap three times before its neighbours: the MDR in Detonation went from 8 s to open. Operations alone did not show it, so compare every mode.

**Checks:** `ACCEL_CHECK_CARRIED=1` asks every question that carried nodes prove empty again from the root. No build turned up: 35 questions in Operations, and 53 in Detonation and 59 in Warfare (those two before the last change of cap order). A copy that carries nodes to looser caps fails it twice in 35. `random_trades.mjs` and a comparison of both solvers' claims missed that copy, so they say little about carried nodes. A copy that lowers the goal while a step winds down was not caught by any check; that rule rests on the proof. `diff_rust` against `ef434d8`: plain 207 of 207 identical; limits and other weights 150 identical, 6 open in both; Custom 34 of 34; Quick 69 of 69 certified, 57 with another build inside its precision. `random_trades` 29 agree, 0 wrong. The site's Quick search: 69 of 69 certified, same builds, 262.4 and 262.2 s. The new pattern term made 10% too high fails with 4,283 violations.

## Near misses and wasted rounds (2026-12-28, evening)

**Verdict:** natively (one thread, 30 s, 20 guns at once) every gun proves both parts in Operations and Warfare. In Detonation the M16A4 and SMG-45 are left; alone they take 30.8 and 27.8 s.

| Gun, native | Before (`72b871a`) | After |
|---|---:|---:|
| M4A1, Warfare | open at 60 s | 4.8 s |
| M4A1, Detonation | 22.2 s | 15.3 s |
| M16A4, Detonation | 59.5 s | 30.8 s |
| K416, Operations | 18.2 s | 15.9 s |

WebAssembly, All-Round: 104 of 104, total 367 to 348 s, worst 24.4 to 22.1 s. Slower: M4A1 10.8 to 17.1 s, CI-19 6.2 to 9.9 s.

**Causes and fixes** (98% of the M16A4's trade time was the priced bound; 34 of 37 s of the Warfare M4A1's tie-break were tunings)
- *Each bound started from the middle of its box* though it differs from the last by one part. It now starts where the last one ended (`Priced::warm`): on the M4A1 over half of the refutations take one round.
- *The mix's line search shrank its step blindly*, five tries a move. One failed try and the slope now give the next.
- *Before a tuning the bound stopped after 8 rounds*, 0.1% short of refuting layouts that then took up to 2.5 s to tune. Where no range is left to cut, it now goes on to 40.
- *Layouts where the mix fits* have a real tuning beside it. `tune::polish` rounds the sliders and nudges one or two at a time: 114 of 124 near fits became builds on the CI-19. The tuner had walked 500,000 bounds without one.
- *Time slices, goal detours and cap hopping* worked around those two, and are gone.

**Tried, dropped:** deeper leaps (1,000 and 3,000 nodes) and a leap per barrel (better first builds, more time than they save); blending the first point into the second round (luck: M16A4 29 to 61 s); caching which slots must be filled (keyed on nearly every slot, no hits); other round and move counts; link-time optimization (no change).

**Seen, not kept:** taking the node with the most room first (the priced bound's own value) cut the SMG-45 from 28.9 to 17.3 s and the S12K from 10.7 to 7.3 s, but the M16A4 took 37 s: every cap proven empty throws its work away, as it says nothing about a higher cap. About 12% of all time goes there. Next: one tree whose closed branches remember what they were closed for.

**Checks:** `verify_rust` 34 of 34; `diff_rust` against `72b871a`: plain 207 of 207 identical, limits and other weights 150 identical and 6 open in both, Custom 34 of 34, Quick 69 of 69; `random_trades` 0 wrong; bounds 69 of 69 under `aimPace` and `adsTime`; `ACCEL_CHECK_CARRIED` 24 questions, 0 violations; neither solver's builds break the other's claims (247 guns, three modes).

## One tree (2026-12-28, night)

**Verdict:** natively (one thread, 30 s, 20 guns at once) 305 of 306 cases prove both parts in the three modes, conversion kits included. (Corrected: "306" missed the .357 Revolver in Warfare, which gave no build at all, before and after.) Alone, the M16A4 in Detonation takes 28.7 s (30.8 before) and the SMG-45 16.2 s (27.8).

**The cause.** Every question threw away what the last "none" had shown, unless the next one was stricter. Now all questions share one list of branches, and a closed branch remembers the cap and goal it was closed for ([proof](../optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28), "One tree"). That made three simpler rules possible:
- *The branch with the most room first* (the priced bound's own value).
- *The tie-break only asks stricter questions:* 1% less felt recoil than the last build, until there is none. It no longer halves the range.
- *No leap after the first question.* That uncovered two faults the leap had hidden:
  - A tuning that ran out of budget waited, but the next layout like it got four times the budget at once: 32,000, 128,000, 512,000, then 2 million bounds in a row, with builds a few branches away. Such a layout now waits too.
  - `tune::polish` ignored the stat limits: it stopped at tunings that broke the sway limit and reported no build. The CI-19 with a locked Holographic Sight went from open at 30 s to 9.6 s.

**Eight hard guns, native, sum:** 125 s before, 109 s with the tree, 96 s with only stricter questions.

**Holographic Sight locked**, 59 guns in three modes, a new grid: two cases stay open at 30 s, both in Warfare and both open before: the SCAR-H (tie-break: one layout at the edge of the cap takes over 3 million tuning bounds) and the .357 Revolver (no build in time). The M16A4 in Detonation takes 26 s alone; before, it was open at 40 s.

**WebAssembly, All-Round, one run:** 104 of 104, total 348 to 318 s, worst 22.1 to 15.6 s (K416). M4A1 17.1 to 10.1 s; slower: AK-12 6.6 to 11.1 s, SVD 6.3 to 9.1 s. The locked CI-19 proves both in 12.0 s. The plain site search: 69 of 69 certified, 256 s.

**A measuring fault:** `solve_at --engine wasm` showed the K416 at 25 s where `bench_wasm` had 15. Windows moves a windowless process to the efficiency cores; only `bench_wasm` raised its priority. `solve_at` now does too.

**Checks:** `verify_rust` 34 of 34; `diff_rust` against `70e2a11`: 0 different, 0 lost (plain 207, limits and weights 156, Custom 221, Quick 69); `random_trades` 0 wrong in 6 seeds; `ACCEL_CHECK_TREE` 54 questions, 0 violations, against 18 and 1 in two broken copies; neither solver's builds break the other's claims.

## Outliers (2026-12-28, later)

**Why:** the M16A4 in Detonation "proved in time" at 80,000 nodes, where the median gun needs under 1,000. The user asked why. `tools/solver_outliers.mjs` now asks it of every gun: it reruns the slowest with one rule taken away at a time.

| Gun, native, one thread | Before (`d7cd8c9`) | After |
|---|---:|---:|
| M16A4, Detonation | 28.8 s | 13.1 s |
| SMG-45, Detonation | 16.1 s | 8.7 s |
| M4A1, Detonation | 14.4 s | 13.1 s |
| .357 Revolver, Warfare | no build in 30 s | 0.3 s |

- *Shares of parts.* The priced bound charged the attachment budget per point, so its mix could buy 40% of one barrel and 60% of another and land on 600 exactly. Where few price levels are left it now takes whole parts only ([proof](../optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28), "Whole parts within the budget"). At 1,000 points the old solver took 6.5 s.
- *Builds thrown away.* A tuning that ran out of budget offered its best build only if its list of ties had not overflowed. The revolver has thousands of exact ties, so it found builds and dropped them all.
- *Tests that could not see it.* `rust_bounds` and `random_trades` ran Operations only; both now take `--mode`.

**Tried, dropped:** going down to a whole build before the next branch: the M16A4's first find fell from 10 to 2.4 s, but the K416 took twice as long.

**Checks:** all 306 cases certified (0 uncertified, counted by status); `verify_rust` 35 of 35; `diff_rust` against `70e2a11`: 0 different, 0 lost; `random_trades` 0 wrong in 5 seeds, 4 in Detonation; `rust_bounds` 69 of 69 in both modes; `ACCEL_CHECK_TREE` 42 questions, 0 violations. WebAssembly not run yet.

## Half the time went to the local search (2026-12-28, evening)

**Trend:** summed over all cases, the local search took 51% of the time in every mode and the last "none" 12 to 18%. No single gun showed it, as every gun paid.

- *Leaner local search.* It no longer tries every pair of slots or fully tunes what a quick polish missed, and its leaps look at 100 partial builds, not 300. All 306 cases: 1,111 to 941 s.
- *Cutting slider ranges* (`Priced::split`, [proof](../optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28)). The leaner search left the K416 in Operations open: one layout at the edge of its limits took over 4 million tuning bounds. When a core's tuning has run out of budget, its sliders' ranges are now cut where the bound's mix disagrees with itself, one test per 80 bounds already spent. K416: open to 14.0 s. AK-12, Warfare: 9.3 to 5.3 s. S12K, Warfare: 7.8 to 8.9 s.

| Native, one thread, 20 at once | `52a3f34` | Now |
|---|---:|---:|
| All 306 cases | 1,063 s | 956 s |
| Certified | 306 | 306 |
| Over 10 s | 15 | 12 |

"Now" ran with the game open, so the real gain is a little larger.

**Tried, dropped** (side-by-side runs, same load):
- *Asking from below* (an impossible goal first, then rising): M4A1 in Operations 21 to 10 s, but K416, S12K and SMG-45 slower; 8 guns 179 to 184 s at best, 204 at worst.
- *A faster priced bound.* It takes 80 to 95% of a slow gun's time. Scoring each distinct part once (569 parts, 87 distinct), cheaper table joins, remembering which slots must be filled, link-time optimization, fewer mixing steps, fewer range cuts: each within 5% over 8 guns. Its cost is spread evenly, so the next gain needs fewer nodes, not faster ones.
- *Splitting on every core*, or with a fixed 2,000 tests: the S12K took 27 to 68 s.

**Method:** timings taken while the game runs are worthless alone (the same binary: 941 and 1,297 s). Run old and new at the same moment on the same gun.

**Checks:** `verify_rust` 35 of 35; `diff_rust` against `52a3f34`: 0 different, 0 lost (one lost under load, identical alone); `random_trades` 0 wrong in 5 seeds; `rust_bounds` 69 of 69 in both modes; 42 tree questions rechecked, 0 violations; 496 trade claims against the old solver's builds, 0 wrong.

**WebAssembly** (one thread, 30 s, game closed): All-Round in Operations 104 of 104 certified, 318 to 278 s in all, the slowest 15.6 to 13.9 s; the standing baseline is updated. Quick 69 of 69. Detonation, timed there for the first time, on four slow guns: M16A4 20.2 s, M4A1 18.0 s, SMG-45 10.6 s, CAR-15 8.5 s, all certified.

## Cheaper builds in Detonation (2026-12-28)

All-Round now returns Min and Balanced in Detonation ([rules](../optimization/category_rules.md#all-round-in-detonation-2026-12-28), `trade_tiers` in `solver/rust/src/main.rs`).

**Min at stock speed or faster** (user, 2026-12-28): the first version's Min had no speed limit, and 76 of its 81 Mins were slower than the stock weapon by `snapPace` (M4A1: 473 ms to aim, 302 stock). With the limit Min costs a median 80 points more (M4A1 240 to 320, SCAR-H 260 to 340, MP5 280 to 400).

**Site settings** (WebAssembly, one thread, 30 s, four at once, game closed): of the 83 cases All-Round covers, all settle Min and 79 settle Balanced (certified, or proven that there is none); 78 show a Min, 72 a Balanced. No Min exists for the M14, RM277, S12K, QBZ95-1 and Bizon. Balanced stays open on the M4A1, M16A4, K416 and SMG-45, and is slower than stock on 3 guns. Max is the same build as before on all 120 cases.

**Tried** (native, one thread, whole search):

| Way to find Balanced | M4A1 | SCAR-H | AKM | SMG-45 | M249 | SR-25 |
|---|---:|---:|---:|---:|---:|---:|
| The solver's own Min and Balanced phases on the trade | open at 58 s | open | 40.8 s | open | open | open |
| Best trade at each middle price | 49.0 s | 20.2 s | 5.9 s | 39.1 s | 14.2 s | 37.1 s |
| One question per span of prices (kept) | 46.4 s | 8.8 s | 5.9 s | 25.7 s | 9.6 s | 24.5 s |

The times are from the version without Min's speed limit.

**Checks:** brute force on 2,678 Min and Balanced questions, 360 with a Balanced; `tests/all_round.mjs`; the affected tests and the browser suite; 39 ordinary searches identical to the old solver. Not run: the release checks listed in TODO.md. Not played.

## In-game check of the 35% limit (user, 2026-12-28)

Detonation, builds that spend almost the whole limit on speed:

- CAR-15 at 400 points (35.0% of a stock AKM's felt recoil, 219 ms ADS) and AR-57 at 440 points (34.9%, 218 ms): fine.
- M4A1 at 420 points: first called borderline, then "probably fine": the M4A1's viewmodel sits closer to the camera, which made it look worse. Which of two 420-point builds was tried is not certain; one had the Restricted Zone stock, which the game no longer calibrates.
- M4A1 at 500 points (32.0%, 229 ms) was clearly better than that build.

Decision: the 35% limit and Balanced's price rule stay.
