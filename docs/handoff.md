# Handoff: make All-Round fast enough for the site (2026-12-28)

## State

- **Branch `one-search`** (worktree `df-weapon-optimizer-pairs`, from `all-round` at 3c9ab84). Everything is committed, local only: nothing pushed, merged or deployed. `source` must stay a true exhaustive solver; merge or deploy only when the user asks.
- **The design is settled** by in-game play (user, 2026-12-28: "good enough"). Do not reopen it while optimizing. In [`tools/all_round.mjs`](../tools/all_round.mjs):
  1. *Goal:* least felt recoil × `snapPace` (ADS time 45, ADS movement 45, sprint to fire 10, against stock).
  2. *Limits:* felt recoil at most 35% of a stock AKM (burst and single fire: 55% of own stock), breath 0.36, movement sway 0.8, ADS movement at least 2.15 m/s if any build fits.
  3. *Tie-break* (`steadiest`): of the builds within 3% of the best trade, the lowest felt recoil, but no further down than 28% of a stock AKM (own scale: 44%, assumed).
- **How it runs:** a trade search proven to 1% (`trade_search` in `solver/rust/src/main.rs`), then more trade searches at lower recoil limits, from 28% up by halves. Every one starts from nothing.
- **Certificates:** the row is certified when no build that fits trades over 3% better. `all_round.steadiest` says whether the tie-break is proven too (to 1% of felt recoil).
- **Checked:** project tests (`run_tests.py --changed`), brute force on the trade search, random real-gun cases (none wrong). **Not run** on this branch: `verify_rust`, `diff_rust`, `bench_wasm`, `run_tests.py --browser`, the builder page, Detonation and Warfare on whole guns.

## Next action

Use the `solver-experiment` skill. The target is the site's setting: one thread, 30 s, trade and tie-break both proven.

Baseline (native binary, 1 thread, 30 s, Operations, ten runs at once, one run each). WebAssembly, which the site runs, is slower: the MP5 with the sight took 27 s against 11 s (one run, other solves running), so measure with `--engine wasm` before calling a target met:

| | Trade certified | Tie-break proven too |
|---|---|---|
| Holographic Sight locked, 12 guns | 10; not M4A1, M1014 | 6: SKS 8 s, AN-94 10 s, MP5 11 s, M249 17 s, AKM 19 s, SCAR-H 24 s |
| No sight locked, 8 guns | 4: AKM, PTR-32, MP5, Vector | 1: MP5 15 s |

First step: rerun one case alone for a clean time, then profile where the M4A1 and SCAR-H spend theirs without a locked sight:

```
node tools/solve_at.mjs --all-round --weapon M4A1 --threads 1 --seconds 30     # --sight "Holographic Sight" locks it; --engine wasm runs the site's solver
```

Stop when all 12 guns prove both parts in WebAssembly (1 thread, 30 s) without a locked sight, or when the user accepts less. Then: `bench_wasm`, the release checks listed above, and the design doc for the user's approval.

## Evidence

- [Research log](research/2026-12-27-one-search.md): every result, in-game verdict and measurement. [Pruning proofs](optimization/pruning_proofs.md) for the bounds.
- Local only: `.scratch/all-round-speed/` (`base.txt`, `solve.mjs`, `random_check.mjs`), `.scratch/all-round-holo/` (`builds.md`, solved builds), `.scratch/strafe-test/`.
- Oracle: `node tests/native_oracle.mjs <export>/data --trade` compares the trade search with brute force. `node tests/all_round.mjs --data <export>/data` tests the preset and the tie-break. Export: `.scratch/github-pages-site/data`.

## Open questions (all unverified)

- Doing the tie-break inside `trade_search` should save most of its time. It already splits recoil into bands and has a goal to prune with, so after the best trade is known one pass from the lowest band up could replace the repeated solves.
- Passing the known best trade to the later solves as a limit should let them prune from the start. It comes from the same run, so it is not a stored answer.
- The M16A4, CI-19 and M1014 leave the tie-break open even at 170 s on 5 threads. Not diagnosed; many builds close to the 3% line may be the cause.
- The first trade solve is now proven to 1% instead of 3%. That may cost the M4A1 its certificate at 30 s.
- The user allows at most 4 cores on the site, and only if one core cannot do it (2026-12-26).
