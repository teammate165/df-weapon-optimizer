# Rust solver: CPU speed and known gaps (milestone 6)

Built on branch `solver-m6` (2026-12-06, spec §10 item 6). The milestone makes the CPU solver scale across threads and closes the gaps milestones 4–5 left open. Every certificate is identical to `solver-m5`'s. Soundness notes: [pruning proofs, "CPU speed changes"](pruning_proofs.md#rust-solver-cpu-speed-changes-milestone-6).

All measurements were taken on this machine (24 logical CPUs) with the release build and `tools/bench_rust.mjs` (50/50 weights, camera 0). The m5 binary was frozen from `solver-m5` and run back to back with m6 on an idle machine. Times are search time.

## Result

| Case | m5, 24 threads | m6, 24 threads | ratio | m5, 1 thread | m6, 1 thread | ratio | m6 speed-up, 1→24 threads |
|---|---:|---:|---:|---:|---:|---:|---:|
| MP5 | 0.08 s | 0.08 s | ×0.96 | 0.19 s | 0.15 s | ×0.80 | 1.9× |
| CI-19 | 0.21 s | 0.17 s | ×0.80 | 1.29 s | 0.79 s | ×0.61 | 4.6× |
| SG552 | 0.10 s | 0.08 s | ×0.81 | 0.43 s | 0.32 s | ×0.75 | 4.0× |
| AN-94 limited | 22.90 s | 7.77 s | ×0.34 | 98.5 s | 72.5 s | ×0.74 | 9.3× |
| M4A1 | 1.06 s | 0.74 s | ×0.70 | 8.39 s | 6.65 s | ×0.79 | 9.0× |
| QJB 201 | 25.21 s | 14.75 s | ×0.59 | 186.8 s | 123.7 s | ×0.66 | 8.4× |
| MP5 Operations | 0.12 s | 0.07 s | ×0.64 | 0.32 s | 0.13 s | ×0.40 | 1.9× |
| CI-19 Operations | 0.20 s | 0.12 s | ×0.60 | 1.50 s | 0.61 s | ×0.41 | 5.1× |

- The 24-thread columns are the median of 3 runs. The 1-thread columns are one run each. Every run of every case certified Max, Min and Balanced with a certificate identical to m5's (`--baseline`). All six Node references are identical.
- Under m5, 1→24 threads gave 4.3× on AN-94 limited and 7.4× on QJB 201.
- Single-thread cost recovered: m6 is faster than m5 at one thread on every case. Milestone 5 measured the sharing overhead at about 7%.
- QJB 201 peak frontier: 2.57M nodes (m5) vs 1.05M (m6), held at `--frontier-cap`. A Balanced-phase checkpoint is now 17.2 MB, against 36 MB at m4. It resumes to the same certificate.
- QJB 201 walks more nodes (11.5M vs 10.0M), because nodes past the cap are dived rather than expanded best-first.

## What changed, in order of effect

1. **Deferred pinned tunings** (AN-94 limited). A pinned tuning that exceeds 8,000 bound evaluations stops. Its node keeps the plain bound and waits in a deferred queue. Workers take that queue only when the main frontier is empty, and each retry gets 4× the budget. By then incumbents are usually good enough to prune the node without tuning it.
   - AN-94 limited by budget (5 runs each): 4k 9.0 s, 8k 8.5 s, 16k 8.1 s, 25k 10.8 s. The default is 8,000 (`--tune-budget`): close to the best, with less work per deferral than 16k. Only AN-94 limited was swept.
2. **Sharded frontier** (`Pool`): 2×threads locked heaps. A push goes to a random heap, and a pop takes the better top of two. The exact termination counter `pending` covers queued and held nodes. Incumbents sit behind their own lock with a version counter.
3. **Faster node bounds.**
   - Word-level min-plus composition of cost-level sets.
   - No allocation in `visit`.
   - Sharded firing-schedule and Gun Stability caches.
   - Incremental legality: only the rows that the changed decision group reaches are checked. On M4A1 at one thread, legality fell from 2.1 s to 0.4 s of 8.4 s.
4. **One tuning per pinned core** (`PinCache`). A worker that reaches a core already being tuned waits for the result instead of tuning it again. Under m5 the same core was tuned on 4 workers at once.
5. **Bounded frontier** (spec §5.2). Past `--frontier-cap` (default 2^20) a popped node is dived. Past `--park-cap` (default 2^21) parking stops and the next phase restarts from the root.
6. **Early incumbents.** A freshly pinned node that is still alive is completed cheapest-first to a legal build, which is tuned and offered as a real row (`--no-propose` turns this off). This made no measurable difference on AN-94 limited (19.0 s without, 19.6 s with, before deferral) and helps a little on CI-19 and M4A1. It was kept because it is sound and it is a spec item.

## Known gaps closed

- **Why QJB 201's patch-slot class was rejected.** `4/32` is offered under three hosts (15 mount nodes), while `4/34` and `4/35` are offered under two (10). Exchanging `4/32` with either one is therefore not a legality automorphism, so the full class was correctly rejected.
  - A failing class is now split into sub-classes of mutually swap-invariant slots. QJB 201 gets `{4/34, 4/35}`.
  - The effect is small: 11.6M → 11.47M nodes, same certificate.
  - `ACCEL_TRACE_SYMMETRY=1` prints the reason each pair fails.
- **Ctrl+C test.** `tests/test_rust_ctrl_c.py` sends a real console control event (`CTRL_BREAK_EVENT` to a new process group) to a 1-thread QJB 201 solve after 2 s.
  - It checks exit 2, Best found rows and a checkpoint, then resumes the checkpoint to all *certified*.
  - Mutation check: a handler that ignores Ctrl+Break makes the test fail.
- **Stop push-back of cut-short tunings, mutation-tested.**
  - New test hook: `--stop-after tune:<bounds>` stops inside a tuning.
  - `tests/rust_interface.mjs` stops at five points inside tunings and resumes to the same certificate. It also takes its stop points from each thread count's own full run (56 checks).
  - Two mutations are caught:
    - Dropping a leaf whose tuning was cut short: "stopped in max". Max finishes with a node lost.
    - Treating a pinned tuning cut short as final: the resumed certificate differs.

## Tried and not adopted

- **mimalloc allocator:** about 3% faster. Not worth a new dependency.
- **Live tuning cutoff in Max:** AN-94 limited slowed to 31 s. The tighter "Above cutoff" results cannot be reused by Min and Balanced.
- **Dedup of AN-94's slowest tunings:** the slowest were the same rail items permuted across `4/17`, `4/19` and `4/20`. These are tuned items, so dedup would need the fold to be independent of order, which does not hold in general. Deferral covers them instead.

## Open (as of milestone 6; both researched and fixed 2026-12-06, below)

- At 24 threads a QJB 201 node bound costs about 22 µs, against 7–9 µs at one thread. Milestone 6 attributed this to memory and cache pressure plus hyper-threading and E-cores. The cause was subnormal arithmetic on the E-cores: see Gap B.
- Wall times vary between identical runs (AN-94 limited by up to ±20%). The cause was stale tuning cutoffs, not machine load: see Gap A.

## Gap A: run-to-run variance (stale pinned-tuning cutoffs)

Verdict: **not machine load.** A race in the solver gave stale tuning cutoffs. Fixed: AN-94 limited takes 7.48–7.88 s over 20 runs (SD 0.11 s), against 7.54–15.30 s before (SD 2.53 s). Certificates are identical.

**Load hypothesis tested first (refuted).** AN-94 limited was run 20 times back to back, twice. Each run recorded the solver's own CPU time (`GetProcessTimes`) and the machine's busy time over the same window (`GetSystemTimes`), so background load = machine − solver, including processes that start mid-run. Every scheduled task's `LastRunTime` was snapshotted before and after each batch. (Task Scheduler history is disabled on this machine, so the original milestone 6 runs cannot be checked after the fact.)

- Background load was 0.25–1.2 logical CPUs, no higher in slow runs. One run had the Max phase at 10.8 s with 0.35 background CPUs; runs with Discord using 0.5–0.9 CPUs were fast. corr(Max time, background) = 0.07 in the batch with exact CPU accounting (0.41–0.87 background CPUs), and 0.29 in the first batch, which sampled per-process counters with `typeperf`.
- No scheduled task ran during either batch. The effective clock (`% Processor Performance`) did not drop in slow runs.
- Slow runs did more work: corr(Max time, tune bounds) = 0.79, corr(Max time, idle worker time) = 0.94. Min and Balanced were steady (about 1.2 s and 2.9 s). All the variance was in Max.

**Cause.** Every run finds the optimum incumbent (48.112) by 0.2–0.4 s and empties the frontier. The rest of Max is a tail of a few deferred pinned tunings. A worker reads its view of the incumbents only when it pops a node, and the pinned cutoff came from that view. A worker that popped a node before the optimum was known, and then waited in `PinCache::claim` behind another worker's tuning of the same core, tuned with the old cutoff (50.25 instead of 48.11). In one traced slow run, core `0c2201f8…` (loss bound 48.006) was tuned at the 512k budget with cutoff 50.25 and used 512,171 bounds (4.3 s) before deferring. The next worker, with cutoff 48.11, closed it in 10,302 bounds (0.09 s). These tunings run back to back while the other workers wait, so a stale claim adds 3–8 s to Max. Whether one happens depends on thread timing, which gives the bimodal times seen in milestone 6 (about 8 s, sometimes 11–16 s).

**Fix.** `Worker::refresh_view` re-reads the view before a pinned claim and again once the claim makes the worker the tuner. The tuning reads it once, at its start, which is different from the rejected "live tuning cutoff" (proof: [pruning_proofs.md](pruning_proofs.md#rust-solver-fresh-incumbents-for-pinned-tunings-exact-zero-sums-2026-12-06)).

| AN-94 limited, 24 threads, 20 interleaved pairs | Max phase min / median / max | Search min / median / max | Search mean ± SD | Tune bounds (median) |
|---|---|---|---|---|
| m7 code | 3.39 / 4.00 / 11.09 s | 7.54 / 8.16 / 15.30 s | 9.40 ± 2.53 s | 8.37M |
| with refresh | 3.34 / 3.52 / 3.73 s | 7.48 / 7.67 / 7.88 s | 7.67 ± 0.11 s | 7.50M |

All 40 certificates are identical.

**Still open (measured, not changed).** The rest of the Max tail is the deferral ladder: a core deferred at 8k, 32k and 128k bound evaluations is re-tuned from scratch each time. On AN-94 each of the four 47.468 cores spends 352k bounds over the ladder (8,383 + 32,320 + 128,270 + 183,113), about 1.9× the 183k of the final tuning, and each step runs on the critical path. Resuming a deferred tuning instead of restarting it would shorten the tail. That needs a proof that the cut-short search state stays valid under a tighter cutoff, so it is a proposal only.

## Gap B: node bound cost at 24 threads (subnormal interval sums)

Verdict: **subnormal floats on the E-cores**, not memory or cache pressure. Fixed: QJB 201 at 24 threads takes 9.4 s instead of 13.3 s (×0.71), with identical certificates. The node bound costs 14.9 µs instead of 22.9 µs; what remains is ordinary hyper-threading and E-core speed.

**Topology.** 8 P-cores with hyper-threading (logical 0–15) and 8 E-cores (16–23). A pure-Python loop runs 2.15× slower on an E-core than on a P-core.

**Decomposition (QJB 201, each process created suspended with its affinity mask; µs = node-bound seconds summed over workers ÷ nodes).**

| Configuration | µs/node, m7 | µs/node, fixed | Search, m7 | Search, fixed |
|---|---:|---:|---:|---:|
| 1 thread, P-core | 8.2 | 7.4 | 129.3 s | 118.2 s |
| 8 threads, one per P-core | 8.8 | 8.1 | 17.5 s | 15.5 s |
| 16 threads, P-cores with HT | 14.9 | 13.4 | 14.3 s | 13.0 s |
| 8 threads, E-cores | 145 | 16.5 | 224.9 s | 32.9 s |
| 1 thread, E-core (20 s probe) | 245 | 14.4 | | |
| 24 threads, all | 22.9 | 14.9 | 13.3 s | 9.4 s |

- In-process sharing costs little: 7.4 → 8.1 µs from 1 thread to 8 threads on separate P-cores. The 1.6 KB `Contrib` does not cause cache pressure here.
- Legality ran 1.8× slower on E-cores, which is normal. Node bounds ran 16.6× slower and tie bounds 15.8×, so the problem was inside the bound path.
- The old 22.9 µs was an average: 16 HT threads at about 15 µs, plus 8 E-core threads at 145 µs that filled a third of the summed seconds while bounding about 5% of the nodes.

**Cause.** A sampling profile of a 1-thread run on an E-core (RIP samples of running threads, symbolized from the PDB) put 86% of samples on two lines of `Contrib::plus`, the `Sum::add` of `add` and `mult_a`; on a P-core the same lines take 15%. `Sum::add` rounded every sum outward, including 0 + 0, which gives the subnormal −5e-324. Most scored targets are empty in most contributions, so every `plus` did dozens of subnormal additions. Gracemont (E-core) takes a microcode assist on subnormal operands where Golden Cove (P-core) does not. The values never mattered, because `widen` of an empty sum is exactly 0.

**Fix.** A zero addend makes a float sum exact, so `add_down`/`add_up` skip the rounding then (proof: [pruning_proofs.md](pruning_proofs.md#rust-solver-fresh-incumbents-for-pinned-tunings-exact-zero-sums-2026-12-06); test `empty_and_zero_sums_stay_exact`). After the fix, E-cores run at 2.0× the P-core cost, and QJB 201 scales 1→24 threads 12.6×, against 9.7× before.

**What remains is hardware.** Hyper-threading gives a P-core 1.2× more throughput (8.1 µs → 13.4 µs per thread at two threads per core), and an E-core is 2× slower. Shrinking `Contrib` (only targets a contribution writes) would cut work per node on every core. It is no longer a fix for contention.

## Benchmark with both fixes (2026-12-06)

`node tools/bench_rust.mjs --runs 3 --baseline final-m6-24.json`, idle machine, 24 threads:

| Case | m7 code (median) | both fixes (median) | ratio |
|---|---:|---:|---:|
| AN-94 limited | 8.1 s | 7.2 s | ×0.89 |
| QJB 201 | 14.4 s | 9.7 s | ×0.67 |
| M4A1 | 0.8 s | 0.7 s | ×0.88 |
| MP5, CI-19, SG552, both Operations cases | 0.1–0.2 s | 0.1 s | noise |

All eight cases are certified, with replays and Node references identical and m6 baseline certificates identical in every run. The m7 column is a single median of 3 and does not capture AN-94's slow tail. The 20-pair A/B above does.

Evidence (local): `.scratch/solver-rebuild/build-evidence/gaps/` in the main checkout. It holds the load batches `an94-a1/` and `an94-a2/` (runs, typeperf, task snapshots), the pinned-tuning traces `trace/`, the A/B `ab/`, the affinity runs `gapb/`, the bench summaries `bench-old.json`, `bench-new.json` and `bench-fixed.json`, the oracle log, and the harness scripts (`repeat2.py`, `load.mjs`, `pins.mjs`, `gapb.py`, `sampler.py`, `topology.py`, `corespeed.py`).

## Joint kick bound (2026-12-07)

Rewritten more simply on 2026-12-27 with the same node counts ([numbers and what else was tried](../sweeps/rust_profile_stalls.md#2026-12-27-a-simpler-joint-kick)).

The node kick bound now also takes a joint bound in which each option holds its effect on all six kick inputs at once ([proof](pruning_proofs.md#rust-joint-kick-bound-2026-12-07)). Root bound, kick only (loss units): QJB 201 0.08 → 0.61 (optimum 3.35), M4A1 1.12 → 5.18 (11.42), AKM 3.50 → 10.67 (17.02). The decision order still reads the plain bound.

| Case | control | treatment | Max nodes |
|---|---:|---:|---:|
| QJB 201 kick only, 1 thread | 83.5 s | 57.8 s (×0.69) | 6.57M → 4.21M |
| QJB 201 kick only, 24 threads | 8.03 s | 7.02 s (search ×0.86) | 4.81M → 4.21M |
| QJB 201 50/50, 24 threads | 10.09 s | 9.06 s (search ×0.89) | 5.64M → 5.02M |
| M4A1 kick only, 24 threads | 1.45 s | 1.39 s (search ×0.95) | 53.0k → 36.1k |
| M4A1 50/50, 24 threads | 1.67 s | 1.67 s (search ×0.96) | 50.3k → 32.9k |
| AKM kick only, 24 threads | 1.01 s | 0.99 s (search ×0.87) | 6.6k → 6.7k |

All times are medians of 5 runs, with control and treatment run back to back. The machine slowed about 40% during the session, so absolute times are not comparable with earlier sections. Certificates are identical. In `diff_rust`, 31 cases are identical and 1 is new: QJB 201 default certifies where the control timed out.

**Still open:**
- **QJB 201's remaining gap is decision order** (closed 2026-12-20 by the gating-aware order below). Slot 72's default barrel and slot 2's barrels are exclusive through the slot 5 magazine (`equip_27`), but the relaxation counts both subtrees. Deciding slot 5 first cut QJB 201 kick-only Max from 6.57M nodes to 76k at 1 thread (probe only).
- **An order computed from the joint bound is mixed:** M4A1 Max improves 12× and QJB 201 50/50 gets worse.
- Both belong to the next experiment.

## Gating-aware decision order (2026-12-20)

A slot *gates* another when an item's activation reads the slot's decision and the item carries the other slot (its own slot or one in its subtree), not counting the slot's hosts. The decision order now ranks a gating slot with the most influential unplaced slot it gates and puts it first at that rank (`main.rs`; `Legality::atom_groups`, `Bounder::activation_links`). On QJB 201 the slot 5 magazine (`equip_27` switches slot 72's default barrel on and slot 2's barrels off) now goes first, so the bound stops counting both barrel subtrees.

| Case | control | treatment | nodes |
|---|---:|---:|---:|
| QJB 201, 1 thread | 74.5 s | 3.1 s | 7.09M → 120k |
| QJB 201, 24 threads (median of 5) | 7.5 s | 1.1 s | 6.99M → 165k |
| M4A1, 1 thread | 3.1 s | 2.5 s | 171.8k → 92.1k (Max 30.2k → 3.7k) |
| M4A1 kick only, 1 thread | 1.8 s | 1.5 s | 134.1k → 57.4k |
| CI-19, MP5, AKM Custom, 1 thread | same | same | identical (order unchanged) |

Certificates: 16/16 benchmark cases identical to the standing baseline; `diff_rust` 40/40 identical (wall ×0.83 geometric mean; QJB 201 kick only 15.3 → 1.1 s). Note: `.scratch/solver-rebuild/research/16-gating-decision-order.md` (local).

## Price tables skip repeated splits (2026-12-23)

`Table::compose` (`bound.rs`) tried every pair of price levels, 256 × 256 per socket under Operations' quantized prices, though cells change only where a part becomes affordable. It now skips a split whose two cells equal the previous split's; a hull (min and max) is unchanged by a repeated member, so tables are identical (unit test `compose_equals_every_split`).

- Operations preparation: MP5 1.34 → 0.56 s, CI-19 1.31 → 0.54 s, M4A1 Custom 2.44 → 0.94 s. Preparation was most of the wait in easy Operations solves.
- `diff_rust` on every weapon, Operations and Detonation, default weights: 135 of 136 identical, 1 open in both builds (.357 Revolver Operations, certified in 10 s alone); wall time ×0.70.
- `verify_rust`: 484 → 116 s, together with one shared fixture queue (`--claims`) and two instead of three tuning positions in the CI-19 patch fixture, half of the oracle's time. CI-19 itself is an easy weapon (0.1 s of search).

## Dominated choices leave the problem (2026-12-29)

Before the search is built, each choice that another one of its slot makes needless is forbidden ([proof](pruning_proofs.md#rust-solver-dominated-choices-2026-12-29)). About 100 choices per gun go: 22 of the M4A1's 32 sights, most lasers of one slot, handguard panels that change nothing the goal reads. This replaces the old rule for equivalent items, which needed equal prices and equal unread stats. The check takes 0.1 to 0.3 s.

| Website engine, one thread | before | after |
|---|---:|---:|
| All-Round, 121 cases: proven | 118 | 121 |
| All-Round, total | 384 s | 310 s |
| Quick, 69 guns: total | 255 s | 177 s |
| Quick, slowest gun | 15.8 s | 10.0 s |
| M700 with the Whirlwind frame (3 cases) | not proven in 30 s | 18 to 31 s |

Native: plain searches ×0.85, Custom goals ×0.77. SMG-45 Detonation (all three price points) was open after 45 s and takes 22 s. The K416 hardly changes: few of its nodes hold a needless part. 14 All-Round cases are over 0.2 s slower, the PSG-1 most (1.7 to 3.3 s): another first build, another path.

Dropped in the same study: listing all builds that pass a node's price vectors instead of branching (Carlyle, Royset and Wood 2008) would save at most 2%.

## Locked parts on parts, and Balanced in one search (2026-12-29)

- **Impossible choices go first** (`Legality::settle`, [proof](pruning_proofs.md#rust-solver-impossible-choices-leave-the-problem-2026-12-29)). The M700 with the Whirlwind frame goes from 35 slots to 18, and preparation takes half the time.
- **A lock on a part's own slot is now seen.** The Whirlwind's gas block replaces the recoil profile, but it sits on the frame, so it was decided 11th and every bound before it allowed for both profiles. Now it goes first: 45 s to 0.6 s. The same holds for the gas blocks of the CI-19 and QJB201.
- **Balanced is one search over all prices** ([proof](pruning_proofs.md#rust-solver-all-round-trades-2026-12-28), "All-Round by price"), not about 25, one per span of prices.

| Website engine, one thread | before | after |
|---|---:|---:|
| All-Round Operations, 121 cases: total | 310 s | 198 s |
| the slowest | 30.6 s | 11.1 s |
| Quick, 69 guns: total | 177 s | 149 s |

| Detonation, all three prices, native, one thread | before | after |
|---|---:|---:|
| K416 | 45.5 s | 12.8 s |
| SMG-45 | 48.6 s | 10.8 s |
| M4A1 | 42.6 s | 26.5 s |
| 50 guns, total (before the handed-on proof) | 440 s | 282 s |

## Bold goals, and a cheaper priced bound (2026-12-29)

Proofs that no build exists were cheap; finding the build was dear. All-Round climbed by local search to a mediocre build, then asked for 1% better again and again (M4A1 in Detonation: 11 s for the first answer).

- **Bold goals first** (`trade_search`). It asks for a build halfway between the best one and half of it, for at most 500 nodes, then halves what is left. A goal far out of reach is refuted at once, and one in reach skips the builds between. The local search is gone.
- **Which slots may stay empty** (`Session::may_be_empty`) reads only the rows an empty slot can break.
- **`Priced::whole` keeps its tables in one buffer.** They hold 9-12 levels each, so allocating over 100 of them per call cost more than filling them.

The last two leave every node count as it was. All 249 All-Round questions, native, one thread, both builds side by side:

| | before | after |
|---|---:|---:|
| Detonation, all three prices: total | 534 s | 405 s |
| Operations: total | 185 s | 161 s |
| the slowest | 31.5 s | 21.0 s |
| proven within 30 s | 248 | 249 |

The website engine (one thread, 30 s limit), on a busy machine: Detonation 833 to 685 s in total and 118 to 120 of 120 cases fully certified; Operations 311 to 273 s, all certified.

- **Slower:** the SMG-45 and the SVCH in Operations, by up to 4 s: after a bold question without an answer it goes down in single steps. Doubling the stride after each find fixes those and costs as much in Detonation.
- **Rejected:** choosing the next slot at each node by the bound's prices (10-30% slower than the fixed order), more or fewer cuts per node (no effect).

## Cheap memory (2026-12-29)

The search is the same node for node; only its memory is cheaper. A CPU profile of the WebAssembly build (`node --cpu-prof`) showed what the native one hides: 15% of the time went to growing the heap 64 KB at a time.

- **Freed blocks are kept and handed out again** (`alloc.rs`): a bound makes hundreds of short lists. Blocks up to 8 KB go in one list per size and thread. A search thread gives its blocks back when it ends; without that the peak memory at 24 threads doubled.
- **WebAssembly grows its memory 32 MB at a time**, and only once it is full.
- **Slider corners are made once per `Bounder`**, not for every search. Equal slider positions are found by order instead of hashing.
- **`whole` finds what each held choice costs only when the bound did not already refute the node.**

| Case | Before | After |
|---|---:|---:|
| WebAssembly, 18010000013 Detonation | 32.3 s | 22.5 s |
| WebAssembly, 18010000018 Detonation | 31.9 s | 22.2 s |
| WebAssembly, 18020000006 Detonation | 25.4 s | 18.3 s |
| Native, 24 threads, 18010000001 Detonation | 5.3 s | 2.9 s |
| Native, 24 threads, 18020000006 Detonation | 3.6 s | 2.1 s |

WebAssembly times are side by side, nine at once. Peak memory of the native cases: 490 to 498 MB and 385 to 394 MB.

| Site engine, one thread, 4 guns at once, all certified before and after | Total before | Total after | Slowest gun |
|---|---:|---:|---:|
| Low Recoil, Operations (69) | 156.1 s | 118.6 s | 8.8 to 6.9 s |
| All-Round, Operations (121) | 196.3 s | 118.9 s | 8.8 to 7.0 s |
| All-Round, Detonation (120) | 532.7 s | 259.2 s | 25.7 to 16.2 s |

No gun is over 0.2 s slower. On all 1,158 recorded questions the node count of both builds is the same, and 8 more certify in 20 s.

**Tried without gain:** joining two halves of the gun (each half keeps millions of layouts, and the shared recoil line drops almost none of the pairs), starting a bound from its neighbours' mixes, stopping it once a mix breaks no limit, approximate exp and ln. Learning from dead ends was measured, not built: the repeats are cheap nodes, at most 28% of the bound's time, and finding each cause costs about six more bounds.

## All-Round's three builds in one call (2026-12-29)

One solver call prepares once and hands proofs and builds from each result to the next ([rule](category_rules.md#standard-for-new-presets-user-2026-12-29), [proof](pruning_proofs.md#all-round-alternates-2026-12-29)).

| 121 Operations cases, site engine, one thread, four at once, all certified | Three calls | One call |
|---|---:|---:|
| Total | 432.0 s | 328.0 s |
| Slowest | 25.3 s | 20.2 s |
| K416 | 24.9 s | 19.5 s |
| SVCH (no kit, barrel kit, both kits) | 21.5, 25.3, 25.3 s | 12.2, 20.2, 17.7 s |

Max is the same build in every case, and certified 0.08 s later on average (86 guns, native; at most 0.6 s). The rest of the time is the alternates' own proofs and tie-breaks: their goals are looser than Max's, so most branches closed for Max open again.

**Tried without gain** (86 guns, native, 12 at once; totals of the version each was tried on):

| Idea | Without | With |
|---|---:|---:|
| Always pass Alternate 1's tree on (kept only where the trade is already proven) | 289.7 s | 296.8 s |
| Bolder tie-break steps | 295.3 s | 304.8 s |
| Bold tie-break tries of 200 nodes | about 295 s | 335.7 s, one open |
| Raise the recoil floor by questions first | about 295 s | 335.7 to 368.7 s |

Sharing Max's tables is impossible: the alternates keep parts that Max's search drops, on all 86 guns.

## Commands

```sh
node tools/replay_questions.mjs --control <old exe> --binary <new exe>[,...] [--hard 16]   # recorded questions: all, or a side-by-side race on the slowest
node tools/bench_rust.mjs --runs 3 --data <data> --reference <dir> --baseline <m5-summary.json>
node tools/bench_rust.mjs --runs 1 --threads 1 --data <data> --binary <m5.exe> --out m5-1.json
ACCEL_PROFILE=1 solver/target/release/solver solve --model <model> --request '<json>' --threads 1
ACCEL_CHECK_LEGALITY=1 ...   # compare every incremental legality check with the full one
```
