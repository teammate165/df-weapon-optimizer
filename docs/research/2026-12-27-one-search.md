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

**Next goal, proposed (user, 2026-12-27, "rather good actually"):** percent for percent, the least felt recoil × pace, with the recoil limit as a ceiling. Not built.

- Not run: `verify_rust`, `diff_rust`, the browser build, Detonation and Warfare on whole guns.
