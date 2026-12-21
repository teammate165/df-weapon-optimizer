# Solver performance: standards and workflow

How to make the solver engines faster without weakening their proofs, and what was measured on 2026-12-02. Most of this page measures the Node Exact ordinary solver, retired on 2026-12-21 (its modules are in git history); the Accelerated solver's workflow is the `solver-experiment` skill and [accelerated_cpu_speed.md](accelerated_cpu_speed.md). Exactness rules are in [working agreements](../../.claude/reference/working-agreements.md); bound soundness is in [pruning_proofs.md](pruning_proofs.md).

## Where proof time goes (2026-12-02)

CPU profiles of single Max partitions (`tools/profile_exact_partition.mjs`, 20–25 s each, one thread). The cost moves with the request, so profile the case you are fixing.

| Case | Hot spot | Share of CPU | Cause |
|---|---|---|---|
| AKM Detonation, no limits (partitions 28/30/31) | `lowerComponents`, `tools/branch_score_bounds.mjs` (mount-level score bound) | 37–68% self | 99.6% of calls hit the cache, but every call rebuilt `[lo,hi]` arrays for all relevant rows and rescanned all signature groups to form the cache key (~12 µs per call). |
| AN-94 + vertical RMS + ADS limits, older export (pack has no `firingKickProfile`, so no RMS stat bound) | `createCalibrationStatEvaluator`, `tools/shared_stats.mjs` | 77% | Every tuning combination refolded every native operation and re-ran the main-stat curve mapping. |
| Same request, current export (RMS stat bound active) | `verticalRmsLowerBound`, `tools/gun_stability.mjs` | 45% self | 3.88M calls in 10 s, 99.98% cache hits on 726 distinct inputs; each call serialized a ~20-number JSON key. |
| Any | `performance.now()` in the deadline checkpoint | ~4% | Clock read on every node. |

The pattern: **cache hits were not cheap**. Most cost was building the key that finds the cached answer.

## Changes and measured effect

All are pure performance changes except the row marked as a pruning change: the same inputs give bit-identical bounds, states and scores, so pruning decisions are unchanged.

| Change | File | Evidence | Effect |
|---|---|---|---|
| Allocation-free mount-bound key: one reused `Uint8Array` of row states and flattened group indices. Row `[lo,hi]` arrays are built only on a cache miss. The semantic key string is unchanged. | `tools/branch_score_bounds.mjs` | AKM p9/p14/p16 close with identical node, cut, layout and evaluation counts | Mount nodes per 20 s: p28 1.12–1.17M → 2.00–2.35M, p30 0.66–0.85M → 1.56M (**~1.9–2.0×**); p31 (real misses) 1.14× |
| Compiled calibration evaluator: fold the layout's fixed operations once and refold only buckets that tune operations write, in native order. Tune operations are cached per (slider, position). The main-stat mapping is memoized per main-attribute vector and replayed as single writes (valid because no pack maps a target twice, checked at setup). The full bucket `Map` is built only on request. | `tools/shared_stats.mjs` (`createCompiledCalibrationStatEvaluator`; the old evaluator remains as `createFoldingCalibrationStatEvaluator` and the fallback) | 0 mismatches over 27,840 sampled states (all buckets, main/display attributes, mapped values, 15 targets, recoil score) against both `kernel.u` and the old evaluator, 4 weapons × 2 modes; `scoring_fast_paths` passes on the older export (69 weapons × 3 modes) | 20–21 µs → 8.6–9.8 µs per tuned evaluation (**2.1–2.4×**); AN-94 limited partition (older export) 763k → 1.96M scored builds per 25 s (**2.6×**) |
| RMS bound cache keyed by timeline identity, then by the six range endpoints in nested numeric maps (no string key) | `tools/gun_stability.mjs` | Same function of the same inputs | With the next row: AN-94 limited partition (current export) per 20 s: loss cuts 3.5M → 8.0M, stat-limit cuts 2.2M → 4.7M (**~2.3×**) |
| Deadline clock read on the first checkpoint and every 64th | `tools/exact_ordinary.mjs` | `exact_ordinary_workers` deadline cases pass | Included in the row above |
| Native stat folds in the mount bound (2026-12-03): (1) *integer-addend fast path*: when every atom a target can receive is a safe-integer Addend (no Mult_A/Mult_C/initial) and the summed magnitudes stay below 2^52, every partial sum is an exact binary64 integer, so the fold is [static + Σ group minima, static + Σ group maxima] in one allocation-free pass (same occupancy error); (2) *per-target bucket memo* keyed by the 2-bit act codes of the rows feeding that target (packed 7 per char; no floats in the key), skipped when a price key is in play. Memory: at most 8,192 entries per target, cleared when full, and dropped with the bound instance. Counters `integer_folds`, `target_memo_hits`, `target_memo_misses` in the bound's `getStats()`. | `tools/branch_score_bounds.mjs` (`integerAddendPlan`, `integerAddendFold`) | Prototype: 43,426 sampled folds equal under `Object.is`. `tests/integer_addend_fold.mjs`: 20,000 randomized folds (incl. occupancy errors) + edge cases (empty groups, 2^52 − 3 magnitude, fallbacks). M4A1 (18010000001) Detonation Max `--scan --seconds 10`, one thread, new vs pre-change copy run back to back: all 18 partitions that closed in both have identical counters; full suite passes | Paired, alternating 20 s runs on a loaded machine (two 6-worker proofs + a sweep running), mount nodes: p31 491–502k → 638–644k (**1.27–1.31×**), p7 751–756k → 831–839k (1.10×), p26 297–298k → 305k (1.02×). Closed partitions: same total wall time within noise (43.6 s → 45.0 s). The prototype's ~2.5× on p31 was not reproduced under this load |
| Audit items #1, #2, #5 ported (2026-12-03, [computation audit](computation_audit.md)): (1) mount-bound LRU eviction through one persistent live `Map` iterator, and shared frozen `[lo,hi]` rows in a reused array on a cache miss; (5) mount-bound activations read by variable index (`activationAt`, rows resolved once per index map; unknown names keep the name path); (2) large kick tree (`nodes > 16384`): allocation-free singleton evaluation (`singletonValue`, same binary64 operations in the same order), integer mixed-radix prefix key (string key kept if the prefix count is not a safe integer), one sweep per prefix (`singletonSweep`) that adds the later terms in program order, and the terminal select reuses that prefix's per-position value when the box prefix is the same all-singleton box. No new counters; the `AUDIT_*` switches were not ported. | `tools/branch_score_bounds.mjs`, `tools/mount_search.mjs`, `tools/exact_ordinary_bounds.mjs`, `docs/optimization/ordered-axis-intervals.mjs` | Full solver dumps (every counter but timings, mount-bound evictions included) identical on every partition that closed: M4A1 cold `--scan --seconds 10` 11 of 11; certified-Max incumbent (audit probe `--certificate`): M4A1 p22, p23 and CI-19 p24. CI-19 has no partition that closes cold in 10 s. Full suite passes (known failures only) | One thread, idle machine. Cold scans, open partitions, mount nodes per 10 s: M4A1 21 partitions median 1.26× (1.09–3.35×; p22 3.35×, p25 1.95×), CI-19 32 partitions median 1.06× (1.02–1.21×). Closing runs: CI-19 p24 (inc) 4.58 → 3.01 s, M4A1 p22 (inc) 2.68 → 2.26 s, p23 (inc) 67.1 → 48.5 s; M4A1 cold closed partitions 7.0 → 5.6 s in total. Alternating 20 s runs, two rounds: M4A1 p25 (inc) 548–555k → 737–751k nodes (+33–37%), M4A1 p12 (cold) 1.07–1.08M → 1.18M (+9–10%), CI-19 p27 (cold) 1.49–1.52M → 1.63M (+7–10%). Whole proofs: [below](#whole-weapon-check-audit-port-2026-12-03) |
| Coordinate passes: cache tuning-control resolution per mounted context `(itemId, slotPath, socketId, hostItemId, source)` and tune id. Positions (`curves.n`) are resolved on first use. `cleanTunes`, the effective-tune signature and `tune()` read the cache instead of calling `curves.c`/`curves.n` on every evaluation. | `tools/pass_optimizer.mjs` (`controlsOf`, `positionsOf`) | `curves.c` reads only `pack.tunes[id]` and the row's itemId/socketId/hostItemId, and `curves.n` reads only the control. The pack is fixed per request and nothing mutates cached controls. Full `generatePasses` output (sha256, timing removed) and evaluation counts are identical on M4A1, SR-25, CI-19, QJB 201, MP5 (`bd`, 12 passes) and AN-94 with vertical RMS ≤ 0.2 + ADS ≤ 300 ms, two rounds each. The browser Coordinate passes run matches Node | Five weapons: 4.1–4.8k → 9.5–11.9k evaluations/s (**2.3–2.7×**, e.g. M4A1 15.1 s → 6.2 s). AN-94 limited: 16.9/15.8 s → 3.9/3.7 s (**4.2×**). The next target is `evaluateSingle` self time (25.7%: key and signature `JSON.stringify`, mount filters) |
| Coordinate passes: evict the oldest evaluation-cache entry through one persistent live `Map` iterator instead of `cache.keys().next()` per eviction (same pattern as audit #1). | `tools/pass_optimizer.mjs` (`oldestKey`) | The cache is insertion-ordered and only ever loses its oldest entry, so the iterator returns the same key `cache.keys().next()` did. Full `generatePasses` output (timing removed) identical on CI-19, M4A1 and MP5 (`bd`), 3 rounds each (2026-12-04, `.scratch/pass-ab/`) | Paired old/new runs, mean of 3: CI-19 −13%, M4A1 −8%, MP5 −1% (machine shared with two subagent proofs, so noisy) |
| Audit item #4 (2026-12-03, [computation audit](computation_audit.md)): mount-bound semantic key built incrementally. Each signature group, reference target and feature keeps its JSON fragment from the previous call. Only owners that read a row whose act code changed are rebuilt (CSR row→owner lists), with the expressions the full build uses. Group codes are kept sorted by binary insertion. The plain key string is reused while unchanged, so it is hashed once. The key text is byte-identical to `JSON.stringify([codes.sort(),refCode,featureCode,…])`. | `tools/branch_score_bounds.mjs` | Old key computed beside the new one on every call: 0 mismatches over 5.78M keys (M4A1 p12/p23/p25, CI-19 p24/p27, SR-25 p20), 69k in the test suite, 300k synthetic `mainIntervals`/`priceKey` keys. Full solver dumps identical (cache hits, evictions and key-chars peak included) on CI-19 p24 (inc) and M4A1 p23 (inc), two rounds each. Full suite passes (known failures only) | Paired runs, two rounds. Closing: CI-19 p24 (inc) 3.0 → 2.7 s (−10%), M4A1 p23 (inc) 32.5/29.1 → 27.3/25.0 s (−14 to −16%). Mount nodes per 20 s: M4A1 p25 (inc) +10–12%, M4A1 p12 (cold) +4%, CI-19 p27 (cold) +6–8%, SR-25 p20 (cold) +7–8% |
| Kick-tree memo key: the position tables are encoded as raw binary64 bits after a small JSON header, and each table is encoded once (per-table `WeakMap`), instead of JSON-stringifying every table for each layout (audit #6) | `docs/optimization/ordered-axis-intervals.mjs` (`inputKey`) | One-to-one with the old JSON key: 88,311 keys over 5 probes and 300 synthetic −0/+0 programs, 0 mismatches. Identical counters on 27 closing MP5 partitions and M4A1 p0 | SR-25 p0 cold +14.5% mount nodes per 20 s; QJB 201 p24 cold +6.5–8%, with incumbent +1.6–1.9% (+5–6.5% layouts); M4A1 p12 cold +3% |
| Legality constraints flattened: `possible()` reads each constraint's terms from `Int32Array`/`Float64Array` pairs and skips `bounds(i)` when its own early return would fire (audit #9) | `tools/mount_search.mjs` (`possible`) | Same arithmetic in the same order; identical counters on AN-94 limited Balanced p9 (3 runs), M4A1 p0 and 27 MP5 partitions | AN-94 limited Balanced p9 −7.5 to −8.2% wall (`possible` + `bounds` self −11%); AN-94 limited cold Max p9 +2–4% nodes; MP5 32-partition scan −6% closed wall (both changes) |
| Audit #7, #8 (2026-12-03): one default-tuning native state per layout (`fixedState()` in `scoreLayout`), shared read-only by the ADS/speed reduction, the layout stat bound and the score bound. Stat checks rerun only when one of their controls has a newer `setRange` stamp, and each verdict is memoized per layout under an integer key of the [lo, hi] positions; `range()` and the RMS memo hit path no longer allocate | `tools/exact_ordinary_bounds.mjs`, `tools/exact_ordinary.mjs`, `tools/gun_stability.mjs`; test `tests/exact_ordinary_stat_checks.mjs` | Full p13 proof: 60.9M check calls (18.6M stamp skips, 41.8M memo hits), 0 mismatches against direct evaluation; shared state deep-compared with a fresh `kernel.u` over 37k layouts, 0 mismatches. Identical counters on AN-94 limited p13, Balanced p9 and all 32 Min partitions | AN-94 limited (vertical RMS ≤ 0.2, ADS ≤ 300 ms, scope locked) cold p13: 24.1 → 8.5 s and 26.0 → 10.1 s (**−61 to −67%**). Cold p9 +2–7% nodes per 20 s. Unlimited M4A1 p12 +0.3% (no change) |
| Patch packages (2026-12-04, **pruning change**, not pure performance; [proof](pruning_proofs.md#patch-packages)): (1) drop a pure-patch assignment when a legal assignment of the same slots has equal Addend totals at a lower price or earlier key; (3) drop it when one covers it under the declared stat directions (`tools/stat_directions.mjs`, guardrail `tests/stat_directions.mjs`), and cut a layout when the optimistic patch fill of its rest has a root bound above the cutoff (one bound per rest). | `tools/exact_ordinary_patch_packages.mjs`, `tools/stat_directions.mjs`, `tools/exact_ordinary.mjs` | Oracle patch fixtures; identical certificates on MP5, M4A1, CI-19 (QJB 201 whole proof not run); same best row on CI-19 p5 and QJB 201 p24 | CI-19 p5 Max with certified incumbent: 13.56M nodes, 1,058 s → 2.58M nodes, 68 s (219k of 220k layouts cut by the forecast). Whole proof (6 workers, GPU, old and new concurrent): CI-19 1,342 → 200 s (Max 1,294 → 138 s); M4A1 336.6 → 336.7 s; MP5 45.9 → 44.9 s. Layer 1 alone removes about 12% of nodes; the gain is the forecast on weapons with many patch slots. |
| Split running work for idle workers (2026-12-04, **scheduling change**: same search domain, work redistributed; [design and proof](problem_definition.md#splitting-an-open-partition)): an idle worker asks the longest-running job for its untried walk siblings at the shallowest open depth, as a new partition; pieces split again; replaces the Node pool's one-time tail helpers | `tools/mount_search.mjs` (`split`), `tools/exact_ordinary_partitions.mjs` (`splitExactPartition`, `validateExactPartitionSplits`), `tools/exact_ordinary.mjs` (`combineExactOrdinarySplit`), `tools/exact_ordinary_node_pool.mjs`, `tools/exact_ordinary_thread.mjs` | Forced splits on a synthetic model and on CI-19 enumerate every layout once and give the same results (`tests/exact_ordinary_workers.mjs`); with the certified Max as incumbent, MP5 partitions split into 1–13 pieces score the same layouts and builds as whole (mount nodes +≤ 91 for re-walked prefixes); whole proofs certificate-identical | [Tail splitting](#tail-splitting-2026-12-04): QJB 201 362 → 259 s, CI-19 175 → 129 s |
| Proof process priority (2026-12-04, **scheduling only**, default since 2026-12-04; `DF_PROOF_PRIORITY=normal` opts out): `DF_PROOF_PRIORITY=above_normal` / `prove_weapon.mjs --priority above_normal` raise the process priority class so Windows keeps a windowless proof on performance cores instead of efficiency cores only; phases report `worker_use` (busy, thread CPU, idle) | `tools/exact_ordinary_node_pool.mjs` (`applyProofPriority`), `tools/exact_ordinary_thread.mjs`, `tools/prove_weapon.mjs` | Search untouched; certificates identical in 8 old/new pairs and to the tail-splitting references | [Core use](#core-use-2026-12-04): CI-19 alone 125–138 → 61–69 s; under load 2.5–3.6× |
| Fixed-factor product sets for riser layouts (2026-12-04, **pruning change**, a tighter bound; [proof](pruning_proofs.md#fixed-factor-product-sets)): optic risers `13210000012`/`…013` write `Mult_C` 1.04 to camera and kick. With three or more fixed camera factors the mount bound's product enclosure was no longer a point, so the finite norm grid fell back to a zero camera floor (MP5 p18 riser leaf: bound 46.44, layout bound 63.89, cutoff 46.58). The bound now lists every native fold value of fixed factors (each alternative and order, subset recursion) and takes the native norm over every pair. The kick floor uses the same recursion and allows 10 factors instead of 6 (two risers reach 7) | `tools/branch_native_ranges.mjs` (`finiteProductValues`, `kickProducts`), `tools/branch_score_bounds.mjs` (bucket fold, finite-grid values, `mappedNorm`) | Brute-force set equality (`tests/branch_native_ranges.mjs`, 504 sets, seven-factor kick); riser oracle fixture (every leaf bound at or below its exhaustive optimum and within 2; staged 1 and 4 jobs equal the exhaustive certificate). Max probes with the certified incumbent, old/new run concurrently: CI-19 p5 2.58M → 46k nodes, 219,740 → 730 layouts, 119 → 6.2 s; MP5 p18 57.9k → 46.7k nodes, 7.0 → 6.3 s; M4A1 p23 1.49M → 1.46M nodes, 70.9 → 71.7 s; same best row on each. Balanced CI-19 p24: 241k → 180k nodes, 11.6 → 10.0 s | Whole proofs (6 workers, GPU, concurrent old/new pairs on a loaded machine, about twice the reference times), identical certificates on all four: CI-19 379 → 245 s (Max 262 → 75 s), MP5 98 → 93 s, M4A1 636 → 615 s, QJB 201 678 → 511 s (Max 489 → 266 s). Balanced took longer on CI-19 (112 → 163 s) and QJB 201 (182 → 235 s) despite 6–27% fewer nodes; the single-partition Balanced probe was faster, so this is attributed to load (unverified). Evidence: `.scratch/parallel-work3/riser-cut/evidence/` |

**Tried and rejected:** memoizing row states → key string in the mount bound (FNV hash over the row-state array plus full compare). On SG552 partitions 7 and 29, paired runs (same load) did 12–20% *fewer* mount nodes per 20 s. Hashing every row on every call costs more than the group scan it replaces. On SG552 the remaining `lowerComponents` cost (~43% self) is the cache-miss key build (`Set`, sort, `JSON.stringify`); the next attempt should make the key incremental along the mount walk rather than recomputed per call.

**Tried and rejected (2026-12-04): structural classes for nested selections.** Splitting a socket-providing attachment (multipurpose riser `13210000013`, the other risers, optics with a sub-socket) into classes by which sub-sockets are filled and with what kind of part, as partition identities or as a walk decision after the parent. Max with the certified incumbent, one thread, nodes (seconds):

| Partition | Intact | Split by optic-slot item | Split by class (33 boxes) | Sub-sockets decided right after the parent |
|---|---:|---:|---:|---:|
| CI-19 p5 | 2.58M (70 s) | 2.58M (93 s; riser `…013` 1.92M, `…012` 0.61M) | 4.39M (113 s; largest 0.70M) | 3.65M (143 s) |
| MP5 p18 | 57.9k (1.5 s) | 61.2k | 135.8k | 64.6k |
| M4A1 p23 | 1.49M (39 s) | 1.67M | 5.06M (222 s) | 8.12M (136 s) |

Without risers the same partitions need 54k (CI-19 p5), 3.4k (MP5 p18) and 1.21M (M4A1 p23) nodes: the riser region is most of the work on CI-19 and MP5, but because its layouts are near the optimum (the forecast, not the mount bound, cuts them), not because of the sub-socket choices. Correction: the layouts were not near the optimum; the mount bound left their camera term at zero (fixed by the product-set row above). Each class repeats the parent's walk, so classes add work everywhere; they only help balance when a planner already knows which partition is heavy. Reasoning and the patch-package boundary: [partition identity](problem_definition.md#exact-search-partition-identity).

Whole-weapon matched proof (staged Max → Min → Balanced, 4 workers, 32 partitions, WebGPU off, Detonation, sequential runs on an idle machine): see [results](#whole-weapon-check).

## Solver standards

1. **Classify every change.** A *performance* change must leave bounds, states and scores bit-identical. Show identical counters on partitions that close and identical certificates on whole proofs. A *pruning* change alters what is cut: it needs a soundness argument in [pruning_proofs.md](pruning_proofs.md), the oracle, and native replay. Never mix the two in one change.
2. **Hot-path rules** (anything called per mount node, per tuning-range split or per scored build):
   - No `JSON.stringify`, string concatenation of floats, or `Array.map` allocation to build cache keys. Key by object identity (`WeakMap`), small integers, typed arrays, or nested `Map`s of numbers.
   - Memo checks compare values, or identities that are guaranteed stable. A "same as last call" memo that compares freshly allocated arrays never hits.
   - Reuse scratch arrays; build rich objects only on a cache miss.
   - Do not read the clock per node.
3. **Every bound accounts for itself.** Report calls, cache hits, cuts and (when profiling) time. A bound enters the hot path only with measured *cuts per millisecond* on the cases it targets, and without slowing the cases it doesn't (the AN-94 RMS regression on 2026-12-02 was a bound added without this).
4. **Fast paths are guarded, and failures are counted.** Check the pinned runtime contract (`screeningStateContract`, `screeningChartContract`, exported primitives), fall back to `kernel.u`/`calculate`, and count fallbacks (`native_fallbacks`). A `catch` that disables a bound must increment a counter. A bound that throws only weakens pruning, so nothing else will notice: on 2026-12-02 a `ReferenceError` in the mount bound turned every call into `declined` and the only symptom was a slower search. Every catch site listed in the [review](solver_modularity_review.md#3-robustness) now increments a `pruning.*_errors` counter (created only when something throws). `tests/native_oracle.mjs` asserts that every `*_errors` key, mount-bound `declined` and calibration `native_fallbacks` are zero; `tools/profile_exact_partition.mjs` prints `mount_bound_declined`.
5. **No per-weapon or per-slot special cases.** Derive behavior from the catalog (operations, mappings, sockets). The hard-coded Detonation slot priority list in `tools/exact_ordinary.mjs` (`['2', '2/6', '1', '4/8', ...]`) violates this and should be replaced by a catalog-derived order.
6. **Both hosts.** Solver modules stay free of Node-only APIs. A new module must be added to the `modules` list in `tools/build_github_pages.py`.

## Workflow for a speed change

1. **Reproduce on one partition.** Find slow partitions with `node tools/profile_exact_partition.mjs --data <export>/data --weapon <id> --scan --seconds 10` (add `--request '<json>'` for locks and limits). Use a current export: stored solver starts change what dominates.
2. **Profile.** `node --cpu-prof --cpu-prof-dir=.scratch/prof/<name> tools/profile_exact_partition.mjs ... --partition <n>`, then `node tools/summarize_cpu_profile.mjs .scratch/prof/<name> --lines <hotFunction>`. Look at line ticks before guessing; in all three cases above the cost was key construction, not the math.
3. **Count before optimizing.** Instrument a scratch copy to count calls, cache hits and distinct inputs of the hot function. High hit rates with high cost point to key construction; many distinct inputs point to the computation itself.
4. **Prototype exactly.** Compare the fast path against the native result field by field with `Object.is` over thousands of sampled states. Any mismatch blocks the change.
5. **Measure throughput, then counts.** On open partitions compare work done in a fixed time (nodes, layouts, evaluations, cuts), alternating builds, solo, at least twice. On partitions that close, counts must be identical.
6. **Run the suite.** `python tools/run_tests.py --data <export>/data`, which includes `native_oracle`. Run `scoring_fast_paths` whenever you touch `shared_stats.mjs`.
7. **Prove a few hard weapons, not the arsenal.** Use the regression set below; run a full sweep only when asked (a 47-case Detonation sweep takes 4–5 hours).

   | Case (Detonation, staged) | Why it is in the set |
   |---|---|
   | M4A1 `18010000001` | many patch options; mount-bound cache misses dominate (Max 43 min, Balanced 46 min in the 2026-12-03 sweep) |
   | SR-25 `18050000007` | same pattern; Max 94 min |
   | CI-19 `18010000038` | six-slot handguard panels; layout scoring dominates (48 min) |
   | QJB 201 `18040000004` | machine gun with patches (111 min) |
   | MP5 `18020000001` | short control case (about 1 min); catches partition-order effects |

   Run old and new concurrently, one case pair at a time when the case is long.

8. **Prove a whole weapon.** Freeze the original code with `node tools/snapshot_code.mjs <dir> --ref <commit>` (or without `--ref` to freeze the working tree), then run `node tools/prove_weapon.mjs --weapon <id> --gpu --code <dir> --out a.json --progress a.progress` and the same without `--code` for the changed code, back to back (or concurrently, so both see the same load). The defaults match the sweep: 6 workers, 32 partitions; `--gpu` turns start ranking on (it falls back to CPU ranking without a GPU). `node tools/compare_proofs.mjs a.json b.json` prints whether certificates are identical and the per-phase time and node table; `node tools/replay_build.mjs --result a.json --weapon <id> --code <dir>` replays a build with another tree's `evaluate`; `node tools/show_partition_plan.mjs --weapon <id>` prints the partition plan; `node tools/compare_sweeps.mjs <new sweep> <old sweep>` compares certificates across sweeps. Never use an old sweep time as the baseline for a weapon without replaying its certificate: CI-19 Detonation "certified" in 214 s in the 2026-11-30 sweep, but that Max (loss 23.2705) was wrong (see below), so the honest proof is much longer. Certificates (category, proof, cost, loss, handling, build, tunes) must be identical; report wall time per phase. Single runs vary because workers share incumbents with nondeterministic timing. A hand-copied code tree needs `data/solver_starts/` (or it runs without stored starts) and the `.scratch/node-gpu-benchmark` link (or start ranking falls back to CPU); `tools/snapshot_code.mjs` provides both. Compare wall times only between runs that shared the same load: SG552 did identical work (9.01M Max nodes) in 310 s on an idle machine and ~1,150 s beside three other 6-worker proofs (2026-12-03). Node counts, not seconds, show whether work changed.

## Hardware acceleration (WebGPU)

**Off by default since 2026-12-07** (`webgpu=1` or the checkbox turns it on): it ranks by pattern only, and default Lowest Recoil weights are kick only, so it ranked nothing. The live site may use the GPU. Today it is used narrowly: `tools/ordinary_gpu_rank.mjs` scores at most 4,096 sampled recoil charts once at startup (`f32`) to choose starting builds per partition. Proof work runs on the CPU.

Constraints that decide where a GPU can help:

- **No certified arithmetic.** WGSL has no `f64`. The native calculator is `f64` and order-sensitive, so a GPU result can never be the certified score. A GPU can only (a) suggest builds that the CPU then scores exactly, or (b) filter with a rigorously widened error margin, leaving every survivor to the CPU.
- **Latency vs. work per item.** A dispatch and readback costs on the order of milliseconds (in Node it runs in a forked process). A CPU scored build now costs ~9 µs and a cached bound check well under 1 µs. A GPU batch must replace thousands of CPU operations to pay off.
- **The mount search is sequential.** Depth-first traversal with cached per-node bounds has no large independent batches.

**Verdict (hypothesis until measured):** the GPU is not the next lever for proof time. The best fit is **better incumbents sooner**. Evaluate full tuning grids of the most promising layouts on the GPU, re-score the top candidates exactly on the CPU, and publish them as incumbents. This is sound because the GPU never certifies anything. Incumbent quality visibly drives work: on SG552 Detonation Max, the run without stored starts (`data/solver_starts/`) scored 3,091 builds, the run with them 28. A sound GPU *filter* (interval-widened `f32` with the speed-tier thresholds treated as intervals) is possible for tuning grids but needs its own error proof before use.

**The 2026-11-30 sweep certified a wrong CI-19 Max (found 2026-12-03, verified).** The sweep's code (`e64cc62`) certified CI-19 Detonation Max at loss 23.2705 (cost 980). The current solver finds a legal build at loss 21.3787 (cost 1,060) within 62 s, and `e64cc62`'s own `evaluate` replays it at 21.3787 with every part mounted. The difference is six handguard panels (Ranger Handguard in 4/17 and 4/19, Modular Handguard Panel in 4/20, 4/32, 4/34, 4/35) plus a 4/8 swap; without the panels the same build scores 23.884. Panel effects are only `MainAttrValues`/`DisplayAttrValues` Addends, which some rule in the old solver did not let improve the score. What looked like a CI-19 regression is the current code proving the true optimum: with the same data and starts, `e64cc62` finishes in 485–1,472 s depending on load, while `64294cc`, HEAD and the working tree are still in Max after 2,400–3,600 s. Root cause: `e64cc62` `prepareExactOrdinary` (`tools/exact_ordinary.mjs:59`) restricted every tactical choice (`choice_groups.mjs` `isTactical`: patch sockets 30–35, any patch item wherever mounted, lasers) to 0 unless locked, and only Coordinate passes put them back. Exact ordinary still labelled its result Proven optimal. No pruning bound was unsound. `64294cc` (2026-12-01) removed the restriction, so HEAD searches patches and lasers. 44 of 67 Detonation weapons offer a patch that adds control or stability, and their 2026-11-30 certificates count as Best found until re-run. Confirmed wrong so far: CI-19 (23.2705 → 21.3787), 725 (31.4674 → 30.3392), R93 (61.8550 → 57.8686). An oracle panel fixture now covers this. The true CI-19 proof became practical with the interchangeable-patch-slot symmetry cut (`pruning_proofs.md#interchangeable-patch-slots`): concurrent runs, 6 workers, GPU starts — CI-19 certified in 1,687 s (Max 1,410 s, 21.9M nodes) where the code without it was still in Max at 3,600 s (100.6M nodes); 725 Max 8.6 s → 2.2 s (271k → 73k nodes), R93 1.0 s → 0.6 s (86k → 21k nodes), certificates identical.

**Start ranking was timing out (fixed 2026-12-03).** The 2026-11-30 sweep reported `WebGPU startup or scoring timed out` with 0 shortlisted starts on every weapon checked. `tools/ordinary_gpu_rank.mjs` capped the whole step at 2,500 ms, CPU sampling could use ~1,700 ms of it, and only then was the GPU process forked, leaving ~750 ms for Node + Dawn startup (0.8–1.0 s under load). Now the GPU process is forked and warmed (adapter, device, shader) before sampling, sampling is capped at min(1,700 ms, span/8), and the wait ends at min(5,000 ms, span/4); the browser limit in `builder/static-client.js` was raised the same way. Under load 8 of 8 rankings return `ranked` (was 6 of 8), with 7–26 ms waited after sampling. Whole proofs with GPU on vs off (concurrent, 6 workers): MP5 163.9 s vs 161.4 s, SG552 1,197 s vs 1,185 s (machine shared with other proofs), certificates identical. Stored starts already supply the incumbents for these weapons, so ranked starts add nothing there. The remaining cost of this step is the CPU sampling (0.7–1.7 s while Max workers wait); running the ranking alongside Max and feeding later partitions is the next GPU step, then GPU tuning-grid search for weapons without stored starts.

Related: GitHub Pages cannot send COOP/COEP headers and no service worker adds them, so `crossOriginIsolated` is false on the live site. `builder/static-client.js` then creates no `SharedArrayBuffer`, and browser workers prune against their own incumbents, where the Node pool shares one. A service worker that adds the headers would enable sharing (verified in code; effect not measured).

## Whole-weapon check

SG552 Detonation (`18010000017`), staged Max → Min → Balanced, 4 workers, 32 partitions, WebGPU off, stored starts loaded, run back to back on an idle machine (original = HEAD code with the same `data/solver_starts`).

| Phase | Original | Changed | Builds scored (both) |
|---|---:|---:|---:|
| Max | 264.8 s | 221.2 s | 28 |
| Min | 4.6 s | 3.8 s | 39 |
| Balanced | 86.9 s | 84.9 s | 88 |
| **Total wall** | **356.4 s** | **310.0 s (−13%)** | |

Certificates are identical: Max 600 / loss 43.8094, Balanced 400 / 52.3687, Min 240 / 65.4544, all *certified* (proven optimal), same builds and tunes. The gain is smaller than the per-partition throughput gains because SG552 Max finishes on a few partitions of 1.8–4.0M mount nodes (ids 7, 29, 31), and Balanced was not profiled. Those are the next profiling targets.

AN-94 Detonation (`18010000052`) with vertical RMS ≤ 0.2 and ADS time ≤ 300 ms, scope `13110000042` locked; same settings, both runs concurrent (same machine load, which was also running other benchmarks), replay fix applied to both:

| Phase | Original | Changed | Builds scored (orig / changed) |
|---|---:|---:|---:|
| Max | 1,814.0 s | 918.2 s | 2,251 / 2,361 |
| Min | 98.7 s | 100.1 s | 202 / 202 |
| Balanced | 318.4 s | 321.4 s | 173 / 173 |
| **Total wall** | **2,231.2 s** | **1,339.7 s (−40%)** | |

Certificates are identical: Max 800 / loss 44.7158, Balanced 660 / 50.0163, Min 480 / 66.2767, all *certified*. The gain is in Max, where the RMS stat bound and calibration evaluations dominate; Min and Balanced are unchanged, so their cost lies elsewhere (not profiled).

Browser check (Chrome, Playwright, current export): `tests/exact_ordinary_browser.cjs --staged` passes apart from a checkbox-layout assertion from in-progress UI work (see [tests/README.md](../../tests/README.md)). The staged browser proof with an ADS limit returns *certified* results that meet the limit, using the new evaluator in browser workers.

Tail helpers work in the browser. The earlier failure was a stale fixture: with the 32-job default, the `18010000001` fixture plans 4 partitions that all have a secondary path, so `planExactOrdinaryTail` has nothing to split and the stall hook never fires. The fixture now pins `exactOrdinaryJobs: 4`. A full browser SG552 Detonation solve (4 workers, 32 jobs, WebGPU on) certified all three phases in 807 s, with helpers closing partition 7 in each phase. The browser helps as soon as any worker is idle and can split helpers again. Since 2026-12-04 the Node pool splits running work instead of using helpers ([tail splitting](#tail-splitting-2026-12-04)).

Measurement pitfall found on the way (moot since stored starts were removed on 2026-12-07): `tools/exact_ordinary_node_pool.mjs` loaded `data/solver_starts/<id>.json` relative to the code root. A copy of `tools/` without `data/` silently runs without stored starts (3,091 builds scored in Max instead of 28), which looks like a behavior change.

## Whole-weapon check (audit port, 2026-12-03)

Audit items #1, #2 and #5 against the pre-change tree (`tools/snapshot_code.mjs .scratch/port-audit/old`). Detonation, staged, 6 workers, 32 partitions, `--gpu` (both ranked), `.scratch/score-speed-export/data`. Each old/new pair ran concurrently, M4A1 first, then CI-19. The full test suite ran during part of the M4A1 pair, so both runs carried that load.

| Weapon | Phase | Old | New | New/old | Nodes old / new |
|---|---|---:|---:|---:|---|
| M4A1 `18010000001` | Max | 235.5 s | 165.3 s | 0.70 | 8,432,497 / 8,426,858 |
| | Min | 11.9 s | 10.5 s | 0.89 | 152,947 / 152,814 |
| | Balanced | 202.6 s | 206.2 s | 1.02 | 8,577,670 / 8,576,863 |
| | **Wall** | **450.1 s** | **382.1 s** | **0.85** | |
| CI-19 `18010000038` | Max | 1,536.5 s | 1,469.2 s | 0.96 | 21,454,033 / 21,454,087 |
| | Min | 1.6 s | 1.9 s | 1.14 | 16,553 / 16,568 |
| | Balanced | 56.6 s | 58.1 s | 1.03 | 4,548,793 / 4,548,494 |
| | **Wall** | **1,594.8 s** | **1,529.2 s** | **0.96** | |

Every certificate is identical (`tools/compare_proofs.mjs`), and all are *certified*:
- M4A1: Max 800 / 22.8100, Balanced 560 / 30.8876, Min 240 / 52.9422.
- CI-19: Max 1,060 / 21.3787, Balanced 640 / 31.2231, Min 260 / 52.2018.

Node counts differ by under 0.1% because workers share incumbents with nondeterministic timing. The gain is in Max, where the mount bound's cache misses dominate. Balanced was not profiled in the audit and is unchanged. CI-19 Max is dominated by layout scoring, where these items do little. Evidence: `.scratch/port-audit/proofs/`.

## Anytime: tactical/patch moves merged into the attachment search (2026-12-03)

The project is merging tactical/patch search into the ordinary attachment search in every engine. Exact ordinary already searches patches and lasers with everything else (since `64294cc`), and Coordinate passes (`tools/pass_optimizer.mjs`) has no tactical code. Anytime (`tools/anytime_optimizer.mjs`) is now merged too. This is *Best found* search, so the bar is no quality loss, not identical results.

**What was wrong (verified).** `64294cc` folded the `search_tactical` phase into `search_attachments`, but `searchTactical()` ran only after the ordinary walk, and the mount tree pauses at the phase deadline. On large weapons it started after the deadline and evaluated nothing: M4A1 Detonation at 5 s had `grouped_tactical_configs` 0. Without stored starts, CI-19's 5 s Anytime then returned no build better than the default (Max loss 100, Balanced and Min unavailable). `tactical_evaluated` stayed 0 because it counted by phase name.

**Change.** One loop (`searchAttachments`) schedules every move under one deadline and one evaluation cache:
- *Tactical moves:* the grouped patch-count assignments of `choice_groups.tacticalConfigs`, or the socket walk when grouping is off. Every layout gets them as soon as it enters the top 16 of the layout pool, with a time share of 1/32 of the remaining phase.
- *Ordinary moves:* single-socket changes of pooled layouts (the first 60% of the phase).
- *Mount-tree leaves:* in resumable slices of 1/16 of the remaining phase.

When the tree is exhausted, the remaining layouts get their tactical moves. Layouts stay pooled without tactical items; their tactical moves feed the complete pool as before. `tactical_evaluated` is retired; `choice_groups.grouped_tactical_configs` still counts grouped tactical evaluations. Progress stages are `search_attachments`, then `calibration`.

**Quality check** (Detonation, recoil preset, stored starts on, `.scratch/score-speed-export/data`, old = pre-change tree, each old/new pair run concurrently, two rounds; rounds were identical). Loss, lower is better; *–* means unavailable. Balanced and Min sit at different price points, so they are not like-for-like.

| Weapon | Limit | Max old → new | Balanced old → new | Min old → new |
|---|---:|---|---|---|
| M4A1 `18010000001` | 20 s | 25.786 → 25.786 | 37.056 → 25.786 | 43.567 → 37.056 |
| M4A1 | 60 s | 25.786 → 25.786 | 37.056 → 26.426 | 43.567 → 37.056 |
| SR-25 `18050000007` | 20 s | 44.668 → 42.230 | 52.696 → 52.696 | 55.156 → 55.156 |
| SR-25 | 60 s | 44.668 → 40.958 | 52.696 → 42.230 | 55.156 → 55.156 |
| CI-19 `18010000038` | 20 s / 60 s | 23.281 → **21.379** (certified Max 21.3787) | 33.722 → 33.722 | 42.067 → 42.067 |
| QJB 201 `18040000004` | 20 s | 21.198 → 14.234 | – → 15.861 | 30.378 → 30.378 |
| QJB 201 | 60 s | 21.198 → 14.234 | – → 14.234 | 30.378 → 30.378 |
| MP5 `18020000001` | 20 s / 60 s | 56.952 → 46.576 | – → 47.633 | 62.762 → 62.762 |

New is equal or better in every cell. Mean change (new − old): Max −4.46, Balanced −5.39, Min −1.30. Without stored starts, CI-19 at 5 s now finds Max 26.54 with three panels (the old code returned no improvement). `tests/archive/anytime_optimizer.mjs` checked this case (archived with Anytime on 2026-12-06). Evidence: `.scratch/port-audit/quality.jsonl` (harness `.scratch/port-audit/anyq.mjs`).

## Correctness bug found by the AN-94 matched proof (2026-12-03)

The first matched AN-94 proof (vertical RMS ≤ 0.2 and ADS time ≤ 300 ms, scope locked) crashed on **both** original and changed code with `Exact ordinary result failed detailed stat replay`.

**Cause (verified):** `createDetailedStatEvaluator` (`tools/detailed_stat_values.mjs`) reused scratch variables across limits:

- `current` held either the full calculator result or a partial `{weaponStats, recoil}` object built for Gun Stability RMS. With an RMS limit listed before a calculator limit, the later limit read the partial object. ADS time came back `null` (an infinite violation) on all 1,500 sampled AN-94 builds when replayed without a state. Search uses the ADS projection, so it accepted builds that replay then rejected.
- `kick` held either the kick details (`randomKick`, `springKick`) or the native state (RMS). With kick limits before an RMS limit, Gun Stability received the kick details and threw. This was the documented `scoring_fast_paths` known failure, previously attributed to `gun_stability.mjs`.

During search the same mix-up could make a calculator-based limit listed after an RMS limit read `null` and reject feasible builds, silently. That would make a certificate wrong rather than crash (hypothesis: not observed in a run, but the code path is the same).

**Fix:** separate variables for the stability object, the full calculator result, the kick details and the native state. `tests/detailed_stat_limit_order.mjs` checks that every limit evaluates identically alone, combined, in either order, and with or without a supplied state, and that search and replay agree. It fails on the old code. `scoring_fast_paths` now passes on current exports.

## Tail splitting (2026-12-04)

**Problem.** Exact ordinary proofs often spent most of a phase on the last open partition while workers sat idle. Before patch packages: CI-19 had 31/32 Max partitions closed at 746 s and the last closed at about 2,000 s; QJB 201 p24 was still open at 2,520 s while the process used about 2.3 of 6 cores.

**Why the Node tail helpers recovered so little** (from `tools/exact_ordinary_node_pool.mjs` before this change and the progress files below):

1. **Late.** Helpers started only when exactly one partition was left. With two to five partitions open, idle workers got nothing; QJB Balanced ran 20 s at 3 cores with three partitions open.
2. **Too few helpers.** There were at most 3 (`Math.min(3, workers - 1)`; `planExactOrdinaryTail` refuses more), so at least 2 of 6 workers stayed idle.
3. **Coarse, one-time split.** One root slot was split into 3 children, once. When the cheap children closed, the heavy child and the owner ran alone, and nothing was split again. The old tails show 4 jobs listed but 1.9–2.5 cores used.
4. **Duplicated work.** The owner kept walking the whole partition, and the helpers restarted the children from scratch, including the part the owner had already walked. Only one of the two results was kept.

Bound and incumbent sharing was not the cause: in Node, helpers already shared the incumbent buffer.

**Change.** See [splitting an open partition](problem_definition.md#splitting-an-open-partition). Every idle worker asks the longest-running job for the untried siblings at the shallowest open depth of its walk. The owner hands them over and skips them, so no work is duplicated. Pieces can be split again, and splitting applies with any number of partitions open. The browser keeps its helpers (no `SharedArrayBuffer` on GitHub Pages).

**Domain evidence.**
- `tests/exact_ordinary_workers.mjs`:
  - forced splits on a synthetic model enumerate every layout exactly once, including a required slot whose empty choice is walked first;
  - forced splits on CI-19 shards give the same results;
  - the staged pool with `splitAfterMs: 0` gives the same results;
  - the coverage validator rejects overlapping, outside or missing pieces.
- Fixed-incumbent probes (certified Max as incumbent, one thread, `split_probe.mjs` in the evidence folder):

| Partition | Jobs | Layouts | Builds scored | Mount nodes | Archive |
|---|---:|---:|---:|---:|---|
| CI-19 p5 whole / split | 1 / 5 | 219,740 / 219,740 | 65 / 65 | 2,583,730 / 2,583,782 | same |
| MP5 p18 whole / split | 1 / 12 | 639 / 639 | 12 / 12 | 57,853 / 57,930 | same |
| MP5 p21 whole / split | 1 / 14 | 611 / 611 | 0 / 0 | 56,883 / 56,974 | same |

The extra nodes are the pinned prefixes that pieces walk again.

**Whole proofs.** Detonation, staged, 6 workers, 32 partitions, `--gpu`, `.scratch/score-speed-export/data`. Old is the base tree; each old/new pair ran concurrently. Certificates are identical in every pair, and identical to the patch-packages reference proofs for M4A1, CI-19 and MP5. *Tail* is the time from 31/32 partitions closed to the end of Max. *Cores* is process CPU time over wall time, from `--progress-seconds 5` lines (`cpu_ms`).

| Weapon | Wall old → new | Max old → new | Max tail old → new | Cores in tail old → new |
|---|---:|---:|---:|---:|
| QJB 201 `18040000004` | 362.1 → 259.1 s (0.72) | 293.9 → 180.6 s (0.61) | 172.0 → 55.9 s | 2.45 → 4.89 |
| CI-19 `18010000038` | 174.6 → 129.1 s (0.74) | 129.4 → 79.0 s (0.61) | 76.4 → 25.6 s | 2.27 → 5.34 |
| M4A1 `18010000001` | 319.0 → 277.0 s (0.87) | 151.4 → 113.6 s (0.75) | 35.5 → 5.2 s | 2.25 → 5.31 |
| MP5 `18020000001` | 32.5 → 32.9 s (1.01) | 13.4 → 13.7 s | no tail | – |

QJB 201 now certifies in under 5 minutes. Its 31/32 point in Max is unchanged (124–129 s); the remaining partition p24 closed 56 s later with all 6 workers busy, instead of 172 s later.

**Reading the numbers.**
- **Balanced looks slower but is not.** QJB Balanced was 66 → 76 s and CI-19 43 → 48 s, because new's Balanced overlapped old's Max tail while old's Balanced ran alone after new had finished. QJB Balanced progress lines show the same mount nodes at the same closed-partition count (7.7M at 26/32 in both). The CPU seconds were also equal (old 41 s at 6.4 cores, new 51 s at 5.2 cores). From 26/32 to the end, new took 20 s against old's 25 s.
- **Node totals are not comparable across the change.** The old pool dropped the losing side of each tail race (owner or helpers), so its totals leave out duplicated work. The new totals count every node walked.
- **Other evidence.** Progress, logs and comparisons are in `.scratch/parallel-work2/runtime-split/evidence/`. `run1-complement-pieces/` holds an earlier variant, in which pieces took every parent choice the owner had not walked. It also gave identical certificates (QJB 400 → 297 s).

## Patch packages in Min and Balanced (2026-12-04)

The CI-19 whole-proof pairs showed Balanced at 46 s before patch packages and 60 s after, with fewer nodes (4.55M → 4.39M). Single-partition probes settle it: packages make Balanced faster. The wall-time difference came from running two proofs side by side. Probes start from the certified incumbents (`tools/profile_exact_partition.mjs --phase balanced --certificate <proof> --options '<JSON>'`), one thread, and both partitions close:

| CI-19 Balanced | Packages off | Dominance on, forecast off | All on |
|---|---:|---:|---:|
| p25 | 19.3 s, 365k nodes, 6,091 layouts | 13.3 s, 324k, 4,140 | 12.5 s, 324k, 4,140 |
| p23 | 20.8 s, 277k nodes, 4,257 layouts | 16.5 s, 260k, 2,789 | 14.8 s, 260k, 2,789 |

Dominance does most of the work in Balanced. The forecast leaves nodes and layouts unchanged here and saves another 6–10% of time. Evidence: `.scratch/minbal-probe/`.

## Core use (2026-12-04)

**Question.** Whole proofs with `--workers 6` reported 3.5–5 cores (process CPU / wall) even while 6 jobs were busy ([tail splitting](#tail-splitting-2026-12-04)). Where does the rest go?

**Answer: Windows, not the pool.** On this machine (hybrid CPU: 8 performance cores with 2 threads each, logical CPUs 0–15, and 8 efficiency cores, logical CPUs 16–23; High performance plan) Windows 11 moves a windowless background process (a proof started by an agent, a sweep case started with `CREATE_NO_WINDOW`, the Workshop bridge) onto the efficiency cores only, about 3 s after it starts. Two concurrent proofs then share 8 slow cores, so each gets about 4. Measured:

- *Pure compute, 6 worker threads* (`rate.mjs`, work units per second): 4,700–5,000 for the first 3 s, then 2,400–2,460 for the rest of the run, at 6.0 cores of CPU time throughout. With 12 threads the process drops to 7.8 cores (the 8 efficiency cores) and 3,200 units/s. Raising the priority class to above normal mid-run brings it back to 5,900–6,000 (12 threads: 12 cores, 10,000 units/s). Explicitly setting normal priority changes nothing.
- *One thread pinned* to a performance core vs an efficiency core: about 2× the work per CPU second (busy loop 3,900 vs 1,800; CI-19 p5 walk 42k vs 21k mount nodes per CPU second). So process CPU time overstates throughput on efficiency cores: cores used is not proof speed.
- *Thread states* sampled every 100 ms during a CI-19 proof at normal priority: the 6 worker threads were Running 78–81% and **Ready** (runnable, not scheduled) 19–22%, never waiting on the pool; logical CPUs 16–23 at 98–100% while CPUs 0–15 were 22–58% busy; no core parked. At above-normal priority: Running 91–98%, the rest a short wait between jobs.
- *Pool time per worker* (new `worker_use`, CI-19, above normal, solo): Max 32.1 s with 0.3–1.1 s idle per worker (2%), thread CPU / busy wall 0.99; Balanced 27.4 s, idle 3%. Main thread event-loop use 0.7%; split answers in ≤ 6 ms; mount-cache waits ≤ 10 ms per worker per phase; GC pauses 2–3% of each worker's wall time; per-job setup (prepare, cover reuse, symmetry, packages, seeds) about 35 ms, 1.7% of worker time in Max.

**Change (process scheduling only; search, bounds and certificates unchanged). Default since 2026-12-04 by user decision; `DF_PROOF_PRIORITY=normal` or `prove_weapon.mjs --priority normal` opts out. The text below describes the first, opt-in version.** `DF_PROOF_PRIORITY=above_normal` makes `runExactOrdinaryNodePool` raise its process to the above-normal priority class (`tools/exact_ordinary_node_pool.mjs`, `applyProofPriority`); `prove_weapon.mjs --priority above_normal` does the same before importing either code tree. It is off by default: above-normal proof threads take performance cores ahead of normal-priority programs (a game, the browser). `run_sweep.py` passes its environment to every case, so `$env:DF_PROOF_PRIORITY='above_normal'` before `python tools/run_sweep.py run` opts a sweep in; the same before `python tools/builder_server.py` covers Workshop solves. Each phase of a pool result now reports `worker_use` = `{busy_ms, cpu_ms, idle_ms}` summed over workers; `cpu_ms` well below `busy_ms` means runnable threads waited for a core.

**`splitAfterMs` stays 1,000 ms.** Concurrent same-code pairs (above normal), Max phase:

| Weapon | splitAfterMs | Max s | Splits | Worker idle in Max |
|---|---:|---:|---:|---:|
| CI-19 | 1,000 / 250 | 56.6 / 55.2 | 82 / 150 | 5.6% / 0.8% |
| CI-19 | 500 / 2,000 | 54.7 / 61.9 | 99 / 83 | 2.3% / 6.3% |
| CI-19 | 500 / 1,000 | 75.4 / 62.8 | 168 / 77 | 1.5% / 2.6% |
| QJB 201 | 1,000 / 250 | 121.2 / 122.4 | 81 / 158 | 1.6% / 1.1% |

Shorter waits remove idle time but add splits (each about 35 ms of setup plus the re-walked prefix), and incumbent timing moves Max by ±10% between runs of the same setting (CI-19 Max nodes 8.0M–9.0M). No value was better beyond that noise, so the default is unchanged.

**Whole proofs.** Detonation, staged, 6 workers, 32 partitions, `--gpu`, `.scratch/score-speed-export/data`. Old is `ac2e66a`; each old/new pair ran concurrently, first both at normal priority, then both with `--priority above_normal`. Another agent's proofs ran on the machine throughout at normal priority, so the above-normal pairs also took cores from it: on a quiet machine expect about 2× (CI-19 alone: 125 and 138 s normal, 61 and 69 s above normal). Certificates are identical in every pair and identical to the [tail splitting](#tail-splitting-2026-12-04) reference proofs. *Cores* is process CPU / wall over the Max phase; *CPU/busy* is new's worker thread CPU over worker busy wall in Max.

| Weapon | Normal: wall old / new | Cores, CPU/busy | Above normal: wall old / new | Cores, CPU/busy |
|---|---:|---:|---:|---:|
| MP5 `18020000001` | 56.3 / 56.0 s | 2.9, 0.34 | 22.5 / 22.7 s | 8.6, 0.95 |
| CI-19 `18010000038` | 393.9 / 392.4 s | 1.9, 0.30 | 126.3 / 124.3 s | 6.4, 0.97 |
| QJB 201 `18040000004` | 725.3 / 725.7 s | 1.9, 0.29 | 221.0 / 222.6 s | 6.4, 0.97 |
| M4A1 `18010000001` | 467.7 / 466.7 s | 2.0, 0.30 | 128.8 / 127.7 s | 6.6, 0.98 |

At normal priority the code change does nothing to speed (old and new within 0.4%); at above normal the same proofs finish 2.5–3.6× sooner under this load. Evidence (progress, logs, comparisons, probe scripts): `.scratch/parallel-work3/core-use/evidence/`.
