# Solver modularity and robustness review (2026-12-02)

*Historical: it reviews the Node solver, Exact ordinary, retired on 2026-12-21. The files it names are in git history.*

A read-only review of the live solver modules (`tools/`, plus `builder/static-client.js` and `static-worker.js` where they drive the solver). Line numbers refer to the 2026-12-02 working tree. Standards it checks against are in [solver_performance.md](node_solver_performance.md#solver-standards). Status of follow-ups is tracked in [TODO.md](../../TODO.md).

## Verdict

The bounds look sound in design, but the solver is hard to change safely, for four reasons:

1. **Two god functions hold most of the logic.** `createBranchScoreBound` is 714 lines (`branch_score_bounds.mjs:214–927`) and `solveExactOrdinary` is 384 lines (`exact_ordinary.mjs:461–844`). Each owns setup, caching, key building, evaluation and accounting through closures.
2. **Bound errors are swallowed without a count.** At least 14 silent `catch` blocks quietly turn off or weaken a bound and leave no trace. This does not break soundness, because a skipped bound only means less pruning. It does break the "every bound accounts for itself" standard, and it hides slowdowns.
3. **Rules are written down many times, and the copies have drifted.** There are about 21 ad hoc native-contract checks of different strictness, 6 or more target lists that disagree with each other, 3 copies of the cost computation, and 3 copies of the progress schema.
4. **About 14 per-weapon or per-slot special cases** break solver standard 5, and one of them makes the browser and Node differ (stored starts).

Certificates can also change between runs when builds tie exactly, because shards are merged in the order they arrive.

## 1. Architecture as built

| Concern | Owner (file:line) |
|---|---|
| Request prep (policy, scorer, mount model, choice groups) | `prepareExactOrdinary` `exact_ordinary.mjs:49` (called again by plan, sample, combine, tail and phases) |
| Partitioning | `planExactOrdinaryPartitions` `exact_ordinary.mjs:92`; `exact_ordinary_partitions.mjs` (`partitionExactMounts`:3, `partitionExactIdentities`:66, `validateExactMountPartitions`:157); tail split `planExactOrdinaryTail` `exact_ordinary.mjs:251` |
| Phase logic (Max→Min→Balanced, merit, price ceiling) | `exactOrdinaryPhases` generator `exact_ordinary.mjs:384`; `createExactOrdinaryPhase` `exact_ordinary_phase.mjs:12` |
| Scheduling (Node) | `runExactOrdinaryNodePool` `exact_ordinary_node_pool.mjs:13` (270 lines: workers, tail helpers, cache leases, deadline race); `exact_ordinary_thread.mjs` |
| Scheduling (browser) | `createStaticClient`/`optimizeOrdinary` `builder/static-client.js:56/131` (a separate tail-helper implementation); `builder/static-worker.js:45–84` |
| Mount traversal | `createMountSearch().enumerate` `mount_search.mjs:91`; legality `compileMounts` `scip_mount_model.mjs:6` |
| Mount-level bounds | `createExactOrdinaryMountBound` `exact_ordinary_mount_bounds.mjs:151` → up to 4 `createBranchScoreBound` instances (handling, price/phase, pattern/loss, stat feasibility) |
| Layout and tuning bounds | `exact_ordinary_bounds.mjs`: `prepareOrdinaryBound`:515, `prepareOrdinaryStatBound`:66, `kickTree`:396, `reduceOrdinaryStatControls`:351, `cutsSmallLegacyGrid`:236 |
| State evaluation | `createCompiledCalibrationStatEvaluator` `shared_stats.mjs:207` (falls back to `kernel.u`) |
| Scoring | `presets.recoil.create` `optimizer_presets.mjs:47`; timing `timed_recoil.mjs`; RMS `gun_stability.mjs` |
| Shared incumbents | `sharedExactIncumbents` `exact_ordinary_incumbents.mjs:5` |
| Progress | `exact_ordinary_progress.mjs`, plus inline copies at `exact_ordinary.mjs:571–584` and `exact_ordinary_node_pool.mjs:67–78` |

**Exact ordinary (Node, staged) call path:**

1. `builder_bridge.mjs:14` → `runExactOrdinaryNodePool`. It loads `data/solver_starts` and calls `planExactOrdinaryPartitions`, which uses `prepareExactOrdinary` and `ordinaryPartitionRules` (`firingTimingChoices` + `exactComboChoices`).
2. `runExactOrdinaryPhases` → `exactOrdinaryPhases` (`replayOrdinaryStarts` first). For each phase, `runPass` runs:
   - optional `rankOrdinaryGpuStarts` → `sampleOrdinaryGpuStarts`;
   - a Worker → `solveExactOrdinary`, which sets up `createExactOrdinaryPhase` and `createExactOrdinaryMountBound`, then walks `search.enumerate(prune=stage.costCut‖mountBound.prune)`;
   - per layout, `scoreLayout` (controls → stat bound → score bound → `visit`/`visitRange` → `score()`).
3. `tryAssistTail` → `combineExactOrdinaryTail`, then `mergeShards` → `ordinaryResult` (native replay).

**Coordinate passes call path:** `builder_bridge` → `executeModel` `builder_model.mjs:58` → `generate` `optimizer_engine.mjs:6` → `generatePasses` `pass_optimizer.mjs:18` → `search()`:99 → `evaluateSingle` (`curves.o`, `kernel.u`, `raw`/`objectives`) → frontier → `selectCategories` → `publish` (`timedRecoil`). The browser path is the same, through `static-worker.js:85`.

## 2. Modularity problems

**Oversized functions.**

| Function | Location | Lines |
|---|---|---|
| `createBranchScoreBound` | `branch_score_bounds.mjs:214` | 714 |
| `solveExactOrdinary` | `exact_ordinary.mjs:461` | 384 |
| `lowerComponents` | `branch_score_bounds.mjs:592` | 332 |
| `createStaticClient` | `builder/static-client.js:56` | 305 |
| `generateAnytime` | `anytime_optimizer.mjs:58` | 280 |
| `runExactOrdinaryNodePool` | `exact_ordinary_node_pool.mjs:13` | 270 |
| `generatePasses` | `pass_optimizer.mjs:18` | 268 |
| `createExactOrdinaryMountBound` | `exact_ordinary_mount_bounds.mjs:151` | 231 (`prune` alone is 117) |
| `scoreLayout` | `exact_ordinary.mjs:594` | 208 |
| `prepareOrdinaryStatBound` | `exact_ordinary_bounds.mjs:66` | 167 |

- `createBranchScoreBound` takes 27 options. `jointHandling` makes it return a different object altogether (:529–531).
- `scoreLayout` captures about 35 outer variables and mutates `maximum`, `evaluated`, `archive` and `pruning`.
- Each layout's `controls` objects are mutated in order by `reduceOrdinaryStatControls`, then `restrictOrdinaryScoreRanges`, then the inert/handling reductions (:687–699), then `controls.sort`. The mutation order is load-bearing and implicit.

**Hidden coupling.**
- Shared-incumbent slot 0 holds three different quantities by phase: Max loss (`exact_ordinary.mjs:729`), Min *price* (`exact_ordinary_phase.mjs:107`, read as `lossAt(null)` at :18), and Balanced merit (`publishMerit`).
- `reuseEquivalentCoverSubtrees` mutates the caller's `restrictions` map (`exact_ordinary_subtrees.mjs:88`).
- `prepareExactOrdinary` is recomputed five or more times per request, with a `groupEquivalentPrices` flag that differs between call sites (planning passes `staged`; combine passes nothing).

**Duplicated logic.**
- **`stronger`:** `exact_ordinary.mjs:22` and `exact_ordinary_phase.mjs:1`.
- **The 60% Min rule:** `exact_ordinary.mjs:36`, `exact_ordinary_phase.mjs:17` and `optimizer_selection.mjs:1`.
- **Build cost:** `exact_ordinary.mjs:364`, `:599` and `pass_optimizer.mjs:52`. The semantics differ: Coordinate passes rejects a missing price, Exact throws "price disagree", and start replay skips the start.
- **Score aggregation:** recomputed in `branch_score_bounds.mjs:905` instead of calling `preset.score`.
- **Progress fields:** written out in 3 places.
- **Tail assist:** two implementations, `node_pool:93` and `static-client.js:193–265`. The documented "browser tail helpers never engage" problem lives in the browser copy only.
- **Stat-limit handling** is done 4 times: Coordinate passes (`detailedStatsFor` + `candidateConstraints`), the leaf checks (`exact_ordinary.mjs:715,723`), `prepareOrdinaryStatBound`, and `statFeasibilityFor` (`mount_bounds:71`), which has its own copies of the ADS, speed, kick and velocity projections (`mount_bounds:104–138` vs `bounds:139–219`).

**Contracts checked ad hoc.** About 21 `screeningStateContract`/`screeningChartContract` checks across 10 modules, with different strictness:
- some check the kernel keys `s,r,n,t,d,u` (`bounds:524`, `branch_score_bounds:219`, `timed_recoil:75`);
- others check only `chart.kernel.u` (`bounds:83,357`, `mount_bounds:79`), yet `mount_bounds:133` and `bounds:212` then use `kernel.s`.

**Target lists that disagree.**
- Timing targets:
  - `timed_recoil.mjs:1`: no `GMagCapacity`.
  - `exact_ordinary_bounds.mjs:10`: adds `GMagCapacity`.
  - `branch_score_bounds.mjs:15`: a regex without `ChamberTime`, but with `GFiremode`, `DefaultFireMode` and `SuppportFireModes`. The triple "p" is a typo to verify against the data (hypothesis).
- Priority regex: `exact_ordinary.mjs:507`.
- "Other", "inert" and "recoil" sets: `exact_ordinary_bounds.mjs:13–15` and `mount_bounds:5–9`.
- Positional slices: `targets.slice(0,6)` and `slice(4,6)` (`branch_score_bounds:233,277,766`).

*Refactor #4 step 1 done 2026-12-03 (performance change, no behavior change):* every list above now lives in `tools/stat_targets.mjs` under a named, frozen export, and the call sites import it. The disagreements are kept as separate entries that reproduce each site byte for byte:

| Registry entries | Disagreement kept |
|---|---|
| `nativeTimingTargets` (timed_recoil, branch_score_bounds) vs `ordinaryFireTimingTargets` (exact_ordinary_bounds) | Only the second has `GMagCapacity` |
| `branchFireTargetPattern` (branch_score_bounds) vs the two sets | No `ChamberTime`/`GMagCapacity`; adds `GFiremode`, `DefaultFireMode`, `SuppportFireModes`, `bEnableVariableFireRate`; case-insensitive substring match |
| `ordinaryOtherTargets` (exact_ordinary_bounds) vs `mountOtherTargets` (mount_bounds) | Only the first has `GGunKickV`/`GGunkickV` |

The positional slices are now `branchChartTargets`, `branchRecoilTargets`, `branchShakeKickTargets` and `branchKickTargets` (slices of `branchScoreTargets`). The slot-priority regex is `ordinaryPriorityTargetPattern`.

**Follow-up (step 2, a pruning change):** reconcile the three disagreements above, verify the `SuppportFireModes` spelling against the data, and add `classify(target)` (§5). Each needs a soundness argument in `pruning_proofs.md`, the oracle and native replay.

**Magic constants.**
- Mount-bound gates: `remainingBudget <= 220`, `depth <= 8`, `remaining >= 3` (`mount_bounds:262,265,330,349,351`), and `allowance <= 400` (`branch_score_bounds:645`).
- The `>= 16` cuts rule for program memos (`exact_ordinary.mjs:786,795`).
- Cache caps 1024, 2048, 8192 and 32768 spread over 8 files.
- The `1e-8` tolerance repeated 10 times.

**Per-weapon and per-slot special cases** (standard 5).

| Where | What |
|---|---|
| `exact_ordinary.mjs:494` | Detonation slot list `['2','2/6','1','4/8','2/47','1/43','11']` |
| `exact_ordinary.mjs:95,112,272`; `exact_ordinary_partitions.mjs:14,17` | Preferred partition paths `'3'` (bd), `'11'` (sol), `'2'` |
| `exact_ordinary_bounds.mjs:265` | **Fixed 2026-12-12:** `isAimOffsetOnly` skips any slider whose only effect is `ParallelBulletAimOffsetCm` (today Ash-12's `13020000603`) |
| `exact_ordinary_bounds.mjs:563` | **Fixed 2026-12-12:** the geometry memo runs for every pack with special-fire overrides |
| `branch_score_bounds.mjs:299,329` | **Fixed 2026-12-12:** `specialTiming` for any pack with `inherit`/`replace` schedule overrides; any fire-rate-only base modifier |
| `exact_ordinary_subtrees.mjs:4–6,67` | **Fixed 2026-12-12:** cover reuse in every slot offering two or more covers (cover ids remain) |
| `scip_mount_model.mjs:101` | CPW conflict for `18020000046`: kept, it mirrors the pinned calculator's own weapon-id rule (`curves.mjs` resolve drops the barrel); a shared-`extraOccupancy` rule is not equivalent (2026-12-12) |
| `builder/static-worker.js:32` | **Fixed 2026-12-02:** the gate is removed. Before that, Exact stored starts loaded only for `18010000038` in the browser. Node loads them for every Detonation weapon (`node_pool:20`), from a different directory name (`solver-starts` vs `solver_starts`). |

For the CPW conflict: answered 2026-12-12 — the resolver rejects it natively, by the same weapon-id rule, so Coordinate passes never returns the pair.

**Hot-path rule violations still present** (standard 2):
- `branch_score_bounds.mjs:653`: a `JSON.stringify` key, plus a `codes` array, sort and Set, on every call that misses the activation memo.
- `exact_ordinary_bounds.mjs:277`: chart memo key built by concatenating floats, on every tuning-range split.
- `exact_ordinary_bounds.mjs:576,579`: per scored build.
- `exact_ordinary_bounds.mjs:303`: `JSON.stringify` per mounted row, per layout.

## 3. Robustness

**Silent degradation with no counter.** *Fixed 2026-12-03: each site below now increments a `pruning.*_errors` counter and the oracle asserts they stay zero.* A thrown error weakened pruning but left no trace in any of these:

| Location | What the error does |
|---|---|
| `exact_ordinary.mjs:660` | `catch { bound = null; }` turns off the layout score bound for the rest of the layout |
| `exact_ordinary_bounds.mjs:126,134` | A stat check reports "unknown", or is dropped entirely |
| `exact_ordinary_bounds.mjs:197,202` | Same for the RMS check |
| `exact_ordinary_bounds.mjs:258` | The legacy grid check looks like "no cut" |
| `exact_ordinary_bounds.mjs:382` | No ADS reduction |
| `exact_ordinary_bounds.mjs:449,488` | No kick tree, so kick floor = 0 |
| `exact_ordinary_bounds.mjs:507` | No handling dominance |
| `exact_ordinary_bounds.mjs:635` | Counted only as `fallback_layouts`, merged with "unsupported" |
| `exact_ordinary_mount_bounds.mjs:92` | A stat check never cuts |
| `branch_score_bounds.mjs:524` | Handling program |
| `exact_ordinary_subtrees.mjs:80` | Cover pair skipped |

**Counted (fine):** `branch_score_bounds:922` (`declined`), `:926` (`onUnsupported` reason), `shared_stats.mjs:95`.

**Counted but never reported:** in `shared_stats.mjs:405`, the calibration evaluator counts `native_fallbacks`, but `solveExactOrdinary` never reads `calibrationStats.getStats()`. Standard 4, "assert zero fallbacks", cannot be checked from Exact output.

**Silent input loss:**
- Stale starts are skipped (`exact_ordinary.mjs:377`).
- A failed load of `data/solver_starts` is swallowed (`node_pool:24`). This is the documented "runs without stored starts" pitfall.
- Tail-helper failures are swallowed (`node_pool:144`, `static-client.js:264–265`).
- In the anytime optimizer, a failed starts load is swallowed (`anytime_optimizer.mjs:81`).

**Dispatch:** *Fixed 2026-12-03: `generate()` now uses an explicit table and throws on unknown or exact methods. Since 2026-12-06 the table holds only `coordinate_passes` (also the default); Anytime is archived.* Before, `optimizer_engine.mjs:7` sent any `search_method` other than `coordinate_passes` to `generateAnytime`, including a missing or misspelled one. Its comment about SCIP is stale.

**Nondeterminism:**
- `mergeShards` (`exact_ordinary.mjs:211`) merges shards in arrival order (`node_pool:221`), and `stronger` keeps the first row on a full (loss, handling, cost) tie. The reported certified build can therefore differ between runs when equal-score builds exist. `categories()` inherits the same order. **Fixed 2026-12-03:** one shared `compareOrdinaryRows`, shards sorted by partition, and certified witnesses taken from the proving phase ([exact ties](../optimization/pruning_proofs.md#exact-ties)).
- Shared-incumbent timing changes node counts (documented).
- `localeCompare` in partition ordering depends on the host locale. Low risk (hypothesis).

**Caches:** all the per-run caches I checked are bounded.
- One cliff: `tableCache.clear()` at 2048 (`exact_ordinary.mjs:606`) evicts kick-tree memos and chart enclosures all at once.
- `reservedMountCacheBytes` is module-global (`node_pool:11`).

**Deadline and abort:**
- The signal is checked on every checkpoint; the clock every 64th.
- The Node pool allows a 1.5 s grace period.
- `reserveMountCache` blocks the solver thread in `Atomics.wait` for up to 2 s (`exact_ordinary_thread.mjs:17`). No deadline check runs during that wait (minor overrun, hypothesis).
- The browser keeps `min(1500, duration/10)` ms in reserve.
- The browser shares only one incumbent slot (`static-client.js:171`). Node shares cap + 2 slots.

## 4. Top 10 refactors (in priority order)

| # | Change | Why | Exactness risk | Validate |
|---|---|---|---|---|
| 1 | Add an `errors`/`declines` counter at every catch site in §3 (e.g. `pruning.bound_errors`, `stat_check_errors`, `kick_tree_errors`). Surface `calibrationStats.getStats()` and the starts-load status in `solver`. | Makes silent slowdowns visible; enables standard 4 | None: counters only | Identical counts on closing partitions; new asserts of zero errors and fallbacks in `exact_ordinary_bounds`, `exact_ordinary_workers` and `scoring_fast_paths` |
| 2 | Deterministic tie-break: one shared `compareRows` (loss, handling, cost, then canonical `configKey` + tunes); sort shards by `partition_id` before merging | Certificates (build and tunes) reproducible across worker counts | Changes only *which* exactly-tied build is reported; scores identical. Announce it. | Same weapon proved twice at 4 and 6 workers gives identical builds; oracle |
| 3 | A `native_contract.mjs` that computes capabilities once per request | 21 drifting checks → one | Low, if each call site keeps its current predicate (start with per-site named predicates; tightening one is a pruning change) | Identical counters; `scoring_fast_paths` (older export); oracle |
| 4 | A `stat_targets.mjs` registry of named frozen sets (chart, camera, kick, timing, handling, inert, optic, limit inputs) that replaces the lists and regexes in §2 | One source of truth | Step 1 renames the existing sets exactly (no risk). Step 2 reconciles them (pruning change → `pruning_proofs.md`) | Oracle, native replay, matched whole-weapon proofs |
| 5 | Replace the special cases with catalog-derived rules: slot priority from the existing "affected" scan (`exact_ordinary.mjs:499–513`); Ash-12 via "control writes only inert targets"; cover reuse for any slot or item with equal programs and legality; `specialTiming` from `specialFire` overrides; CPW as a data overlay seen by both engines; a single starts loader for both hosts | Standard 5; host parity | Priority and order changes alter counts, not certificates (needs #2); the Ash-12 and cover generalizations are pruning changes | Matched whole-weapon proofs (standard 7), oracle, `exact_ordinary_choice_groups` |
| 6 | Split `solveExactOrdinary` into `ordinaryPriorityPaths`, a `LayoutScorer` with an explicit context object, and a `PartitionRunner` (checkpoint, progress, archive) | Testability; ends the 35-variable closure | Pure refactor; keep the order of control mutation | Identical counters on AKM p9/p14/p16; `exact_ordinary_workers`; throughput ±noise |
| 7 | Split `createBranchScoreBound` into `compileItemSemantics` (:301–370), `compileTimingContexts` (:371–436), `compileGeometry` (:437–446), a separate `createJointHandlingBound` (:460–531), `SignatureKey` (:548–654) and `evaluateEnclosure` (:662–921). Make the key allocation-free. | Biggest hotspot and readability problem | Key must map one-to-one to the current string, and the order of LRU eviction must match | `branch_native_ranges`, `branch_screening`, `exact_ordinary_mount_bounds`; identical counts; profile throughput |
| 8 | A bound interface with built-in accounting (§5). Rewrite `mountBound.prune` as an ordered pipeline with named gate constants (220, 8, 3, 400). | Self-reporting bounds (standard 3) | Keep the evaluation order (cache states depend on it) | Identical counters |
| 9 | Typed incumbent slots per phase (`maxLoss`/`minPrice`/`bestMerit` with a phase tag) | Removes slot-0 overloading | None (same encoding) | `exact_ordinary_workers` |
| 10 | Shared primitives across engines: `buildCost` (one missing-price policy), the Min rule constant, the progress schema, one tail-assist planner for both hosts, and an explicit engine dispatch table that throws on an unknown `search_method` | Removes drift between Coordinate passes, Exact and preflight | Exact must keep throw-on-disagree; Coordinate results may change (not certified) | `run_tests.py --data`, `test_builder_server`, `exact_ordinary_browser.cjs --staged` |

## 5. Proposed boundaries (short)

- **`native_contract.mjs`**: `resolveNative(modules) → Object.freeze({state, chart, chartKernel, compiledCalibration, policy})`. Pass it in; never re-check it.
- **`stat_targets.mjs`**: frozen sets plus `classify(target) → 'chart'|'camera'|'kick'|'timing'|'handling'|'limit'|'inert'|'optic'|'unknown'`. A bound applies when `scorer.reads ⊆ supported`.
- **State view for scorers**: `{value(target, base), reference(name), main(id)}`. Each scorer and each limit declares `reads: Set<target>`, so bounds and fast paths decide coverage from those declarations instead of from regexes.
- **Bound**: `{name, prepare(ctx) → ready|declined(reason), evaluate(branch) → {lower?, infeasible?}|DECLINE, stats: {calls, cache_hits, cuts, declines, errors, ms?}}`. A runner owns try/catch and counting, so no bound swallows its own errors.
- **Incumbents**: `{phase, publishWitness(row), cutoff()}`, with typed slots.
- **Engine registry**: `{coordinate_passes, exact_ordinary, exact_ordinary_staged}` (Anytime archived 2026-12-06); an unknown method throws.

Unverified, all marked above: the CPW divergence in Coordinate passes, the `SuppportFireModes` spelling, how often tied builds actually make certificates differ, the `Atomics.wait` overrun, and the locale-order risk.
