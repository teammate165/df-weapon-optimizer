# Lean solver rewrite: principles, measurements and plan (2026-12-29)

**Question (user):** which design and mathematical principles would carry a much smaller rewrite of the solver, and which of today's rules can go? Nothing in the solver was changed. Code measured: `4f4c9ea`.

## Short answer

- Speed comes from five ideas ([below](#what-does-the-work)). Nearly every other rule is worth a few percent in total but saves a few rare questions from taking 2 to 14 times as long.
- **Deleting rules is not where the lines are.** Only one 18-line rule is safe to drop today. The size comes from structure: several bounds, several search modes, two copies of the score formula, and thread, checkpoint and parking machinery.
- Size today: 15,900 lines of Rust, about 12,800 without comments, blanks and tests.

## The problem in one form

1. **One shape for every stat:** `(start + sum of adds) x (1 + sum of Mult_A) x product of Mult_C x curve(whole-number main stat)`. In logarithms most of it is one number per part, added up. Recoil and limits are sums of positive products, so their logarithms are convex.
2. **Prices on limits** (Lagrangian relaxation, `priced.rs`): give each limit a weight of at least 0 and add all into one total. Its least value splits per slot and per slider. Above 0, no build exists. Any weights and any tangent point are sound; poor ones only cost time.
3. **The same weights rule out single choices** and suggest which build to try first.
4. **Dominated and impossible choices leave before the search** (`dominance.rs`, `Legality::settle`).
5. **Pinning:** once no open choice can change the loss, solve the sliders exactly once for that core and reuse it.
6. **One question type:** "is there a build with recoil at most X and goal below Y?" A closed branch stays closed for every tighter question (`Tree`), so presets are loops of questions.
7. **A total order** (loss, tail, price, key) makes the answer independent of search order.
8. **Finders only offer real, exactly scored builds.** Only bounds may claim that none exists.

## Measurements

**Method.** One thread, pinned to a fast core. Versions run back to back in rotating order. Cost is the process's own CPU cycles (`QueryProcessCycleTime`), and the solver's time limits count those cycles too, so other programs cannot use them up. The control run twice agrees within 0.1% in total. Do not compare wall times or "unfinished" counts from a busy PC.

### What does the work

First pass, 112 typical questions. The limits here were 4 to 8 s of wall time on a busy PC, so read "unfinished" loosely.

| Switched off | Effect |
|---|---|
| Priced bound | 19 unfinished, half of them past 69x the nodes |
| Slot order by influence | 15 unfinished, half past 7x |
| Dominated choices | 10 unfinished, half past 12x |
| Sloped-line chart bound (`pattern_lower_affine`) | 15 unfinished, 9 past their normal node count |
| Pinning | 25 unfinished, 8 past their normal node count |
| Goal floor (`goal_floor`) | nothing on typical questions; 3 of 28 benchmarks unfinished at 57x to 679x |

### Rules to keep, small but real

| Switched off | Effect |
|---|---|
| Whole-choice tables (`priced.rs` `whole`) | **tiers questions +55% CPU**; others about 0 |
| `improve` (looks for a build before a tuning) | trade +17%, tiers +6% |
| `alike` (cores with equal shares) | trade +12%, worst 2.1x |
| Coupled pairs, shaving | one benchmark (`f393df81`) 14x the nodes each |
| Split trades, main-stat split | the same benchmark about 2.3x each |
| Slider narrowing (`restrict`) | one question 10x the nodes |
| Shared curves | nothing here, but the ±5% limits need them ([stall log](../sweeps/rust_profile_stalls.md#2026-12-27-last-which-older-rules-the-priced-bound-replaces)) |
| Joint kick | plain questions +24% CPU, tiers -5% |
| Bans from prices | 1.2x the nodes, 2.3x on Quick |
| Symmetry and patch packages | 1.1x the nodes |

### Rules that look idle, and what they save

Off one by one on 72 to 112 questions, each of these five is within about 1.5% in total. On the slowed questions of the full run, most turn out to be needed:

| Rule | Without it, worst case found | Verdict |
|---|---|---|
| `split_sliders` | `0e147afb` (trade) 4x the CPU; `d15478c8` (tiers) 12.5 G cycles to unfinished at 48 G | Keep |
| Flat pins (`loss_mappings_flat`) | three of seven slowed questions 2 to 3x, though typical plain and Custom ones get 4 to 6% faster | Keep, or replace |
| Plateau pins (`plateau`) | 1.2 to 1.4x on two of them | Weak: retest in the rewrite |
| Reuse of tied tunings | 1.3 to 1.4x on two of them | Weak: retest |
| Product shaving (`shave_products`) | none found | Can go (18 lines) |

**All five off at once:** 1,158 questions: 2% less CPU, 9 newly solved, 6 lost, 0 contradictions. 28 benchmarks: 23% less CPU, 1 newly solved, 0 lost. A total can hide a question that no longer finishes, so check the slowest ones by hand.

### Corrected on the way

- A sample of 112 questions said six rules could go. The full set showed otherwise for most of them (tiers +49% without the whole-choice tables). **Judge a rule on every question kind and on its worst question, not on one sample or a total.**
- **The priced bound on plain searches** (best build as the cap): 0.5% less CPU over 1,158 questions, nothing lost. The stall log had found about 1%. Not a speed gain; only worth it if it lets another bound go.

### WebAssembly and threads

- **WebAssembly:** 112 of 112 questions solved, 111 with the native result. The other is a tiers question where Balanced costs 760 in place of 780: both allowed, as trades are compared to 3% (`TIER_PRECISION`). Two questions differ in node counts. Likely cause, unchecked: `ln` and `exp` differ in the last bit between the two builds.
- **Eight threads:** 40 of 40 solved, 1.5% more nodes and 0.8% more CPU than one thread, same plain and Custom results. Quick, trade and tiers may return another allowed build.
- **Native, one thread, is fully repeatable:** same nodes and rows on all 1,116 solved questions.

## Suggested shape

1. **Model:** each part and slider position is one row of numbers.
2. **Score formula written once,** used by scorer and bound. Today `Ctx::loss` in `priced.rs` is a second copy, and one that is too high certifies wrong builds.
3. **Reductions:** impossible, then dominated choices. Try to express symmetry and patch packages (756 lines) as dominance; not proven possible.
4. **Bounds:** priced bound, chart bound, goal floor. Keep the box bound's repair rules (about 600 lines) until the priced bound covers their cases.
5. **Search:** one question type, one exact slider solve.
6. **Presets:** small loops of questions. Today `solve` (521 lines), `Search::run` (377) and `bound_after` (269) mix these jobs.

Plain depth-first search (`--dive 0`) took 1.3x the nodes, 1.65x on plain and Custom, and lost nothing on 112 questions. It would remove the queue, parking and work sharing. Its CPU cost was not measured with the good method.

## Plan

Each step has a gate; stop and report when it fails.

1. **Decisions:** settled, see below.
2. **Model, formula, reductions.** Gate: `tests/rust_scoring.mjs` bit-exact; the same dominated choices as today.
3. **Bounds, no search.** Gate: `--check-bound` finds no violation on every gun, and root bounds are compared with today's on the recorded questions.
4. **Search with one question type.** Gate: `tests/native_oracle.mjs`, then `tools/replay_questions.mjs` against `.scratch/rust/rel-3.exe`: 0 different, 0 lost.
5. **Presets as loops, then WebAssembly.** Gate: `verify_rust`, `diff_rust`, `bench_wasm`, and `solver.wasm` under its size limit.

First thing to learn, as it decides about 600 lines: can the priced bound alone handle the questions that need special rules?

- `f393df81` (benchmark): coupled pairs, shaving, split trades.
- `0e147afb`, `d15478c8`: `split_sliders`.
- `5d5f4aea`, `851bf807`, `226eb261`, `becd3b16`: flat pins.
- `0485e5a8`: slider narrowing.

A rewrite that solves these eight and the 28 benchmarks as fast as today has probably replaced the rules; then run the full set.

## Carry over

- Round bounds outward; the chart's 5-decimal rounding needs its own derived allowance (a fixed one dropped tied best builds).
- An empty required slot is not free: pricing it 0 banned valid parts (M1014).
- Compare ties exactly; a plateau's representative must lie on the plateau.
- Allocation is a real cost: reuse buffers in the priced bound, tables and sliders.
- Nodes miss work inside slider tuning. Read `tune_bounds` too, and CPU cycles above both.
- The seven-question checklist in the [pruning proofs](../optimization/pruning_proofs.md); more than half of that file is about the retired Node solver.
- Tried without gain, do not retry: joining two halves, learning from dead ends, choosing the next slot per node by prices, starting a bound from its neighbour's mix, stopping once a mix breaks no limit, approximate `exp`/`ln`, GPU ([CPU notes](../optimization/rust_cpu_speed.md)).

## Decisions (user, 2026-12-29)

- **New crate** beside the old solver in `solver/`. It reads the same model and request and prints the same result, so the old binary stays the control until the last gate passes.
- **Native drops checkpoints and resume; threads stay** (first dropped, put back the same day: they matter for research). A stopped local solve cannot be continued. Sweeps can still run one process per weapon. Before the old solver goes, find what uses `--threads`, `--checkpoint` and `--resume` (`run_sweep.py`, the local server, tests) and change it.

## Tools and data (local only)

`.scratch/lean-rewrite-20261229/`: keep it.

- `paired.py` runs versions back to back in CPU cycles; `prep.py` summarises, with contradictions between versions. `wpair.py` and `wchild.mjs` do the same for WebAssembly.
- `solver-with-switches/` is the solver of `4f4c9ea` with rules switched off by `LEAN=<bits>` and the cycle clock (`clock.rs`). `patch.py` lists the bits. For measuring only: never ship it.
- `results/`: raw answers. `benchmark-questions/`: the recorded questions of `data/rust_benchmarks.json`.

```
cargo build --release --locked            # in solver-with-switches, CARGO_TARGET_DIR outside the repo
python paired.py <repo> <solver.exe> out.jsonl 10 2,4,6,8,10,12,14 all 1 "base|;base2|;new|6,10"
python prep.py out.jsonl
```

CPUs 0 to 15 are the fast cores of this PC, two per core: use only even ones. A full run takes 10 to 35 minutes; `sample.json` (112 questions) takes a few.

## Not checked

- The rules of the first table with the good method, or on the full set.
- Dropping rules under two-sided limits beyond the 28 benchmarks.
- WebAssembly on all questions, or in a real browser. Not worth running on the old solver; run it on the new one at step 5. Look for lost certificates, memory growth and allowed-but-different picks.
