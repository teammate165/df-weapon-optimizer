# Anytime Web Worker efficiency

Archived 2026-12-02: superseded by Coordinate passes and Exact ordinary as Workshop search methods; Anytime is the fallback ([Anytime optimizer](../optimization/anytime_optimizer.md)).

Timed browser Anytime now reuses validated mounted builds during calibration, coordinates a bounded set of calibration starts, and resumes partitioned ordinary traversal during feedback. Each worker owns one root-choice partition. The single-worker path uses the same tuning reuse and resumable traversal. [Optimizer](../../tools/anytime_optimizer.mjs) · [Worker coordinator](../../builder/static-client.js)

## Implementation follow-up

The coordinator receives up to 16 starts per worker at each calibration handoff. It assigns each configuration and its distinct submitted tuning starts to one participating worker. Imported configurations are source-replayed before calibration. A short rendezvous timeout lets workers proceed with their local starts if the exchange cannot complete. The ordinary partition is fixed for each worker for the duration of a budget. Local neighborhoods and tactical completions can still overlap.

| Two-second four-worker runs | M4A1 baseline | M4A1 upgraded | K416 baseline | K416 upgraded |
| --- | ---: | ---: | ---: | ---: |
| Repeated calibration keys | 38–41% | 20–21% | 74–75% | 13–18% |
| Distinct scored candidates | 8,086–9,293 | 11,879–14,192 | 2,790–3,290 | 11,795–12,163 |

All upgraded trial Max results matched the source calculator on replay, with the same Max loss as the baseline within each fixture. Baseline and upgraded trials ran in separate sessions with two four-worker trials per weapon in each session. These figures describe the combined change and can reflect machine load and a different mix of scored work. [Baseline results](../../.scratch/anytime-worker-study/browser-results.json) · [Upgraded results](../../.scratch/anytime-worker-study/browser-upgraded.json)

Local validation covered one, four and eight Chrome workers, distinct partition assignments, calibration delegation, cancellation and recovery, companion-worker startup failures, source replay, and paused enumeration parity. Fixed-work profiling and broader quality and throughput comparisons remain open. [Browser validation](../../tests/parallel_search_browser.cjs) · [Traversal validation](../../tests/subtree_counting.mjs)

## Baseline search

The static client gives every prepared worker the same request and compute deadline, with a different search-order variant. Each independently runs attachment search, tactical completion, calibration and feedback, then sends its retained rows for a final merge. Progress carries counters and best losses. Workers receive no peer candidates during the search. Calibration iterates its local shortlist in objective order without variant-specific scheduling. [Static client](../../builder/static-client.js) · [Anytime solver](../../tools/anytime_optimizer.mjs)

The earlier Chrome study used the 800-point Detonation M4A1 with Insight 3/7 locked. Median gross throughput increased from 1,387 to 11,281 scored evaluations per second between one and eight workers. All 35 trials returned the same best loss of 22.9856 under that revision's objective. The result established gross throughput scaling on that fixture. [Historical study](m4a1_solver_efficiency_20261117.md)

## Browser overlap measurement

Instrumented the current local working tree (HEAD `21a446d` plus local changes) in Headless Chrome 158 on Windows. Two-second Detonation Lowest Recoil runs used the catalog cap, no locks and no detailed limits, alternating one and four workers in the order 1, 4, 4, 1 per weapon. Each trial used a fresh client. Instrumentation recorded the canonical mount-and-tune cache key on each successful source scoring call. The overlap rate is one minus the union size divided by the sum of worker-local distinct counts. It excludes repeats within one worker and can count a key in multiple phase rows. The trace adds allocation and message overhead.

| Four-worker overlap | M4A1 (18010000001) | K416 (18010000013) |
| --- | ---: | ---: |
| All scoring | 21–23% | 43–45% |
| Attachment search and feedback | 9–10% | 20–23% |
| Tactical completion | 14–15% | 22–23% |
| Calibration | 38–41% | 74–75% |

Four-worker runs scored 8,086–9,293 distinct M4A1 candidates and 2,790–3,290 distinct K416 candidates. The one- and four-worker trials found identical Max loss within each fixture (25.7856 and 39.1136). All eight Max results matched calculator stats and cost on replay, with zero source scoring errors. The sample is small and applies to these presets, weapons and deadlines. A sequential Node replay of the four variant orders also found calibration had the largest overlap on both fixtures. [Browser probe](../../.scratch/anytime-worker-study/browser.cjs) · [Browser data](../../.scratch/anytime-worker-study/browser-results.json) · [Node data](../../.scratch/anytime-worker-study/results.json)

From the repository root, export with `python tools/build_github_pages.py --public --output .scratch/anytime-worker-study/site`. Then use `node .scratch/anytime-worker-study/browser.cjs` for Chrome or `node .scratch/anytime-worker-study/study.mjs` for the Node probe. Chrome uses the existing scratch Playwright install. The regular private export hit a pinned HiGHS LICENSE checksum mismatch. The public export succeeded and exercised the production Anytime worker path.

## Raw search speed investigation

1. **Reuse a validated mounted build throughout calibration.** The evaluator resolves and checks mounts, computes cost, normalizes choices and cleans tunes before looking in the score cache. Calibration supplies the same mounts for every joint and single-control proposal. Carry the already validated build and cost into a calibration-specific evaluator, enumerate legal tune positions once per mounted layout, and reuse the candidate signature. Preserve the source calculation for new tuned states and replay final results. Add an exact-request cache ahead of resolution only if replay shows substantial benefit. Keep it scoped to the current budget and request context. Compare resolved build, canonical tunes, cost, scores and detailed-limit violations on the same proposals.
2. **Separately measure shortlist maintenance.** Calibration sorts and deduplicates the entire complete shortlist for each seed just to find one row by configuration. An indexed lookup can preserve the existing choice between score and diversity rows. Also test precomputed variant sort keys and per-config diversity hashes. A scratch index prototype produced mixed results in four alternating two-second Node runs per fixture. Median scored evaluations were 3,023 baseline versus 3,003 indexed on M4A1 and 2,111 versus 2,342 on K416. Best loss was constant within each fixture. These timed runs changed which candidates fit into each phase and leave the end-to-end gain unresolved. [Probe](../../.scratch/anytime-worker-study/study.mjs) · [Raw results](../../.scratch/anytime-worker-study/results.json)
3. **Preserve ordinary tree position across phases.** A deadline thrown from the mount generator's node callback closes the iterator. The next attachment phase then recompiles and restarts it. A deadline encountered between yielded leaves can also discard progress or leave a fetched leaf unscored. Add a cooperative checkpoint that can yield control among internal nodes, including long runs with zero legal leaves, and retain the iterator and any pending leaf until feedback. Track restarts and prefix overlap separately from pruning. [Anytime traversal](../../tools/anytime_optimizer.mjs) · [Mount enumeration](../../tools/mount_search.mjs)
4. **Profile before changing arithmetic or cache capacity.** Time resolver and policy checks, source scoring, tuning preparation, shortlist maintenance and traversal on a fixed trace. Record attempted proposals, source-score misses and distinct canonical configurations with tuning. Enlarging the existing score cache alone still leaves cache hits paying the validation and key-building costs.

## Worker cooperation investigation

1. **Assign one owner per calibration start.** At the first tactical-to-calibration handoff, send a small score- and price-diverse shortlist to a coordinator. Deduplicate starts by canonical configuration and tuning within each budget, order work using the existing comparator, and dispatch multiple short jobs per worker. Treat a whole coordinate pass on a seed as a unit so each job retains its improvements. Keep a common deadline and retain local candidates if a worker fails. Preserve a small amount of local exploration for starts outside the shared shortlist. Begin with calibration because it has the highest measured overlap.
2. **Partition broad ordinary traversal next.** Keep seed and neighborhood exploration flexible. Give ordinary tree walkers disjoint root-choice subtrees, with more jobs than workers and a queue to absorb uneven branch sizes. Reuse the exact solver's partition planner and validator with Anytime's compiled mount model after tactical and equivalence restrictions. Apply each partition to an isolated model or represent it in enumeration because the existing restriction helper can mutate constraints. Validate disjointness before normalization and measure residual duplicates after normalization. Once calibrated candidates are shared, assign tactical work by ordinary base as well. [Partition planner](../../tools/exact_ordinary_partitions.mjs)
3. **Exchange candidates at phase boundaries first.** Current worker search phases run synchronously. Inbound messages wait for the worker to yield to its event loop, so sending more frequent messages alone cannot change an active phase. Expose bounded resumable jobs first and share a few config/tune pairs with their budget and request identity. Replay them before treating them as search seeds and rank them with the existing constraint-aware objective. Keep each worker's ordinary shortlist cutoff local during the first experiment. A single peer's best tuned build is insufficient to prune a tree that also feeds cheaper and structurally diverse alternatives. [HTML worker messaging](https://html.spec.whatwg.org/multipage/workers.html)

## Released build worker-count probe

Headless Chrome on Windows ran 15 fresh-client trials against release `ae1ca1df6fda6df1` (source `e64cc62`). Each fixture used worker counts 1, 4, 8, 4, 1 and a two-second compute budget. M4A1 and K416 used Detonation, Lowest Recoil, the catalog cap and no locks. G18 used Operations, Highest Agility and a zero attachment budget. Every returned Max replayed with identical effective stats and cost. [Probe](../../.scratch/anytime-worker-study/architecture-release-efficiency.cjs) ? [Raw reports](../../.scratch/anytime-worker-study/architecture-release-efficiency.json)

| Fixture | Source evaluations at 1 / 4 / 8 workers | Unique retained rows at 1 / 4 / 8 workers | Prepare time at 1 / 4 / 8 workers |
| --- | --- | --- | --- |
| M4A1 | 3.45?6.03k / 11.38?12.51k / 12.68k | 396?398 / 1,303?1,346 / 1,194 | 35?54 / 73?92 / 218 ms |
| K416 | 3.11?3.25k / 11.27?11.93k / 12.17k | 393 / 1,089?1,126 / 1,141 | 51?113 / 92?100 / 192 ms |
| G18 | 1 / 4 / 8 | 1 / 1 / 1 | 42?50 / 76?87 / 141 ms |

All counts reached the same Max loss within each fixture. No rifle shard exhausted its ordinary tree. The G18 search exhausted all assigned ordinary work, evaluated one stock candidate per worker, and spent 30?48 ms in compute. Unique retained rows are the union of worker shortlist keys before merge. Gross evaluations count worker-local source calls and can repeat across workers. The eight-worker column is one trial per fixture, and the first M4A1 one-worker trial was materially faster than its repeat. These data support an experiment on worker admission and startup cost. They leave quality and scheduling gains at longer budgets open.

1. **Prototype fewer workers for small feasible spaces.** Start with the observed zero-budget fixture and separately test zero-cost, bundled and locked choices before trusting budget as a proxy for search size. For two-second rifle runs, compare a four-worker cap against the current hardware-based cap. Rank by wall time to first feasible and final Max, Balanced and Min as well as unique retained rows. [Worker admission](../../builder/static-client.js)
2. **Measure companion reuse across related runs.** The static client keeps the primary worker and terminates its companions after each search. Measure how much prepare time can be saved across the three-second detailed-limit preflight and the main search by retaining compatible companions for that pair. Track memory and ensure cancellation retires every worker involved. [Worker lifecycle](../../builder/static-client.js) ? [Generate preflight](../../builder/generate-run.mjs)
3. **Measure shard exhaustion and calibration waits before adding dynamic scheduling.** The rifle shards all had ordinary work left, and the G18 had too little work for more workers to help. Instrument timestamps for last useful ordinary work and calibration rendezvous wait, then test a longer or naturally uneven workload. A queued-subtree prototype can target the case where substantial profitable work remains in other shards. [Traversal and phase schedule](../../tools/anytime_optimizer.mjs)

The [scheduling source review](anytime_worker_efficiency.md) identifies the calibration waits, imported starts, and partition exit signals to instrument.

## Worker admission and handoff follow-up

An isolated copy of release `ae1ca1df6fda6df1` recorded worker-side calibration exchange time, from sending a handoff to reply or fallback. Chrome ran 18 fresh-client trials, in worker order 2, 4, 8, 8, 4, 2 per fixture. All published builds matched source stats and cost on replay. [Probe](../../.scratch/anytime-worker-study/admission-followup.cjs) ? [Raw reports](../../.scratch/anytime-worker-study/admission-followup.json)

| Fixture | Unique retained rows at 2 / 4 / 8 workers | Prepare time at 2 / 4 / 8 workers |
| --- | --- | --- |
| M4A1, Detonation Lowest Recoil, 1 s | 464?692 / 835?1,144 / 577?781 | 70?77 / 80?92 / 98?181 ms |
| K416, Detonation Highest Agility, Handling ?45, 3 s | 604?618 / 1,047?1,054 / 1,591?1,723 | 65?133 / 89?99 / 168 ms |
| G18, Operations Highest Agility, budget 0, 1 s | 1 / 1 / 1 | 52?72 / 78?81 / 133?135 ms |

The Max loss and cost were invariant within each fixture. The K416 eight-worker runs produced lower-priced Balanced and Min builds with higher losses. M4A1 Min also varied. Compare all three rows and their cost/loss trade-offs in future admission trials. No rifle shard exhausted. All 168 calibration exchanges received a reply, with a maximum measured wait of 17.2 ms across the three cases. That makes shorter timeouts a lower priority on this machine. The sample leaves contention and companion failure behavior open.

The next isolated treatment should cap the shortest timed runs at four workers and compare them against the existing hardware cap with the same requests, while leaving three-second and longer searches available to the larger pool. Evaluate a smaller pool for demonstrably narrow searches separately, including zero-cost upgrades and locked builds. Consider early shard exit and longer deadlines before investing in queued traversal.

## One-second four-worker cap experiment

An isolated Chrome A/B test compared the current eight-worker behavior with a cap of four when the requested compute budget was exactly one second. Each fixture ran three times per treatment in alternating order (baseline, cap, cap, baseline, baseline, cap). The scratch treatment also reported admitted workers separately from failed workers. A three-second control admitted eight, a two-worker control admitted two, and a cancelled capped run recovered successfully on retry. All published builds matched source stats and cost on replay. [Probe](../../.scratch/anytime-worker-study/cap-four-ab.cjs) ? [26-run report](../../.scratch/anytime-worker-study/cap-four-ab.json) ? [Scratch treatment](../../.scratch/anytime-workers-cap-four/static-client.js)

| One-second fixture | Median wall time, eight ? four | Median unique retained rows, eight ? four | Max loss, eight ? four |
| --- | ---: | ---: | ---: |
| M4A1, Detonation Lowest Recoil | 1,187 ? 1,113 ms | 618 ? 807 | 25.79 ? 25.79 |
| K416, Detonation Highest Agility, Handling ?45 | 1,213 ? 1,143 ms | 1,150 ? 1,300 | 45.95 ? 45.95 |
| M4A1, Detonation Lowest Recoil, Insight 3/7 locked, ADS time ?450 ms | 1,188 ? 1,121 ms | 708 ? 798 | 27.52 ? 28.61 |
| G18, Operations Highest Agility, budget 0 | 195 ? 110 ms | 1 ? 1 | 100 ? 100 |

The capped pool saved 67?85 ms median wall time. It did fewer gross source evaluations in every fixture. Max was weaker at the same 800-point cost in all three capped locked/detailed-limit trials. Category alternatives shifted as well. For K416, capped Balanced cost 560 at 54.00 loss, versus 660 at 52.71 in two baseline runs and 860 at 47.51 in the third. For locked M4A1, capped Min had lower loss and cost more. These shifts show why retained count alone is insufficient for choosing a cap.

Keep the production default. A one-second cap would affect direct client requests but neither the builder's five-second Quick choice nor its three-second detailed-limit check. For the next experiment, use the actual five-second Quick flow, and treat smaller admission for demonstrably small feasible spaces as a separate proposal. Include requests with free optional parts before using a zero attachment budget to predict a narrow search.

## Sustained search at 30 seconds

Anytime is intended for thorough exploration. The one-second trials measure startup sensitivity. Prioritize feasible result quality over elapsed compute time at the 30- and 120-second presets and during unlimited search.

Headless Chrome ran four 30-second searches on the instrumented copy of release `ae1ca1df6fda6df1`. The locked M4A1 with an ADS time limit ran four then eight workers. The K416 with a Handling floor ran eight then four. All published rows replayed with identical source stats and cost. Each fixture and worker count has one run. [Probe](../../.scratch/anytime-worker-study/thorough-30s.cjs) ? [Raw reports and progress](../../.scratch/anytime-worker-study/thorough-30s.json)

| Fixture | Workers | Gross evaluations | Unique retained rows | Calibration share of gross evaluations | Max loss / cost | Balanced loss / cost | Min loss / cost |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| M4A1, Lowest Recoil, Insight 3/7 locked, ADS ?450 ms | 4 | 172,753 | 817 | 50% | 26.69 / 800 | 28.93 / 720 | 43.57 / 380 |
| M4A1, same request | 8 | 254,156 | 1,211 | 51% | 26.69 / 800 | 28.93 / 720 | 42.33 / 500 |
| K416, Highest Agility, Handling ?45 | 4 | 808,746 | 1,063 | 77% | 45.95 / 980 | 46.61 / 920 | 48.91 / 800 |
| K416, same request | 8 | 1,301,649 | 1,504 | 81% | 45.95 / 980 | 48.91 / 800 | 52.61 / 780 |

Eight workers scored 47?61% more gross evaluations and retained 41?48% more distinct rows than four. The Max builds matched and the price/performance alternatives shifted. No ordinary shard exhausted. Most calibration exchanges completed within 20 ms. Four of the eight exchanges in the four-worker K416 run fell back, with a longest measured wait of 53 ms. These waits occupy a small part of a 30-second run. The progress loss is a shortlist metric and can represent an infeasible build when detailed limits are active.

Prioritize useful calibration work per compute second. First count distinct scored tune signatures and actual starting signatures by worker and coordinate round at 30 and 120 seconds. Then test one change at a time, starting with skipping repeated actual starts within a round while keeping distinct initial tunes. Compare feasible Max and cost/loss alternatives at fixed elapsed times, replay published rows, and track cache misses and unique coverage. Measure unlimited search separately. The current client disables timed partitioning and calibration exchange for unlimited runs, so the timed results cannot establish its scaling. [Calibration loop](../../tools/anytime_optimizer.mjs) ? [Timed worker coordination](../../builder/static-client.js)

## Repeated calibration starts at 30 and 120 seconds

An isolated Chrome A/B tested skipping a repeated actual starting signature within one worker and one coordinate round. The signature covers the mounted configuration and canonical tunes. Each round starts with an empty seen set, so distinct initial tunes and work in later rounds remain eligible. Both variants counted the starts they encountered. Eight workers ran each pair. The 30-second locked M4A1 with ADS ?450 ms ran baseline first. The 120-second K416 with Handling ?45 ran treatment first. [Probe](../../.scratch/anytime-worker-study/calibration-dedup-ab.cjs) ? [Raw A/B reports](../../.scratch/anytime-worker-study/calibration-dedup-ab.json)

| Fixture | Baseline starts / repeats | Treatment starts / repeats skipped | Baseline ? treatment calibration evaluations |
| --- | ---: | ---: | ---: |
| M4A1, Lowest Recoil, 30 s | 330 / 1 | 327 / 1 | 166,713 ? 164,203 |
| K416, Highest Agility, 120 s | 9,107 / 0 | 8,747 / 0 | 6,455,060 ? 6,197,554 |

Max, Balanced, and Min matched within both pairs, and every published row passed source replay and the active constraint checks. No ordinary shard exhausted. With one pair per fixture and no skipped starts on the 120-second run, the change in evaluation count gives no evidence of a speedup from the treatment. Keep the production calibration loop. The probe counted only repeated entry signatures within individual workers and rounds. It leaves open how often different workers evaluate the same tuned state or converge to it from distinct starts. Measure that overlap at sustained budgets before expanding ownership or introducing more synchronization.

## Cross-worker overlap in scored calibration states

An isolated Chrome probe used eight workers on the 30-second locked M4A1 with ADS ?450 ms and the 120-second K416 with Handling ?45. It selected approximately one in 256 canonical mount-and-tune signatures using a deterministic 32-bit hash and retained exact strings for comparison across workers. Only successful calibration scoring calls after cache misses entered the sample. All published rows passed source replay. [Probe](../../.scratch/anytime-worker-study/cross-worker-calibration-overlap.cjs) ? [Raw signature samples](../../.scratch/anytime-worker-study/cross-worker-calibration-overlap.json)

| Fixture | Gross calibration scores | Sampled scores | Worker-local distinct sum | Global distinct union | Same-worker repeat calls | Cross-worker duplicate signatures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M4A1, 30 s | 161,918 | 645 | 628 | 367 | 17 / 645 (2.6%) | 261 / 628 (41.6%) |
| K416, 120 s | 6,306,538 | 23,788 | 11,241 | 2,701 | 12,547 / 23,788 (52.7%) | 8,540 / 11,241 (76.0%) |

The same-worker column subtracts worker-local distinct signatures from sampled scoring calls. The cross-worker column subtracts the global union from the worker-local distinct sum, so each worker contributes at most one count per signature. On K416, 448 sampled signatures were scored by all eight workers. The eight most frequently scored mount configurations accounted for only 1,158 of its 23,788 samples, so the repetitions extend beyond a handful of builds.

This was one instrumented run per fixture. Hashing adds work, and the result cannot isolate deadline, weapon, and preset effects or predict wall-time savings. Repeated scores after cache misses show that existing worker-local reuse did not cover those re-evaluations. They motivate testing a bounded calibration cache policy on the long K416 run first. Track repeat distance and memory alongside misses before changing cache size. Separately test ownership by mounted configuration for a bounded calibration batch, keeping distinct submitted tunes and fallback on worker failure. Compare feasible cost/loss outcomes at the same elapsed budgets and replay all published rows. [Existing cache and calibration](../../tools/anytime_optimizer.mjs) ? [Coordinator](../../builder/static-client.js)

## Bounded calibration cache at 120 seconds

A Chrome A/B compared the existing 2,048-entry FIFO score cache with an 8,192-entry cap during calibration. The treatment restored the 2,048-entry limit when scoring resumed outside calibration. Both ran eight workers on the K416 Highest Agility request with a Handling floor of 45. Both instrumented approximately one in 256 canonical signatures and counted source evaluations between consecutive same-worker calibration probes, including probes that hit the cache. This interval measures elapsed scoring work, not distinct entries or exact eviction order. [Probe](../../.scratch/anytime-worker-study/calibration-cache-ab.cjs) ? [Raw A/B reports](../../.scratch/anytime-worker-study/calibration-cache-ab.json)

| Metric | 2,048-entry baseline | 8,192-entry calibration cap |
| --- | ---: | ---: |
| Calibration source scores | 5,754,750 | 9,725,022 |
| Calibration cache hits | 64,920 | 109,430 |
| Cache hits as a share of hits plus source scores | 1.12% | 1.11% |
| Sampled repeats below 2,048 intervening scores | 0 | 22 |
| Sampled repeats between 2,048 and 32,767 intervening scores | 0 | 0 |
| Sampled repeats at 32,768 or more intervening scores | 10,665 | 24,185 |
| Peak key characters in any one worker | 1,546,135 | 5,819,307 |
| Distinct retained rows before merge | 966 | 942 |

Max, Balanced, and Min matched, including cost and loss, and all published builds passed source replay and the Handling floor. The larger cache processed more source scores in this one timed pair while the hit share remained effectively flat and retained coverage fell slightly. This provides no evidence that the additional throughput came from reuse. Peak key characters measure the stored strings only and exclude cached row objects and runtime overhead.

Keep the current cache limit. Most sampled repeats were far outside either cap in this fixture. Measure where those long-gap repeats occur across calibration rounds and handoffs. If they come from rerunning complete calibration passes from the same start, test reusing the completed pass result with a compact task key. If they are mostly cross-worker, test bounded configuration ownership separately.

## Candidate ranking and comparison costs

A 12-second Node CPU profile of the K416 Detonation Highest Agility search with Handling ?45 attributed 67.3% of sampled time to stacks containing the source kernel or curves. Shortlist methods and the Anytime comparator appeared on 1.79% of stacks. Shared ranking policy appeared on 0.99%, which overlaps the shortlist number. Final Max/Balanced/Min selection was below the profiler's sampling resolution. These are inclusive stack measurements, and one Node run does not establish the browser breakdown. [Profile driver](../../.scratch/anytime-worker-study/comparison-profile.mjs) ? [CPU profile](../../.scratch/anytime-worker-study/comparison-baseline.cpuprofile)

A fixed K416 trace contained 27,841 shortlist adds, 339 sorted reads, and 125 lookups. The following isolated changes returned the same row identities and ordering at each read, including final contents, cutoff and peak. Seven alternating replays per variant gave these median times. [Trace recorder](../../.scratch/anytime-worker-study/comparison-trace.mjs) ? [Replay](../../.scratch/anytime-worker-study/comparison-replay.mjs) ? [Raw timings](../../.scratch/anytime-worker-study/comparison-replay-results.txt)

| Treatment | Median replay |
| --- | ---: |
| Existing behavior | 111.6 ms |
| Index retained core rows by build key and reuse sorted snapshots until mutation | 61.5 ms |
| Compare in one pass and enumerate minimum-stat entries once per request | 56.7 ms |
| Both | 34.8 ms |

Current adds scan the core even for rejected candidates. A retained-row map removes that scan from the common rejection path. An indexed row still needs an array splice when it improves or is inserted. A sorted snapshot can be reused when neither core nor diversity slots changed, while returning a copy for callers that append candidates. The current comparator calls the boolean policy in each direction for ties and builds stat-floor entry arrays during comparisons. A three-way comparison can resolve that ordering in one pass. Preserve pattern shortfall, detailed violation, effective floors, lexicographic tolerance, cost, and key ordering. Before adoption, extend replay to pattern and detailed-stat limits and test equal scores, cap equality, and the final worker merge.

Chrome ran baseline, combined, combined, baseline with four workers and a 15-second budget on the same K416 request. The combined prototype scored a median 802,556 evaluations versus 761,221 baseline (+5.4%). The ranges overlapped (784?821k versus 707?816k), and distinct retained counts also overlapped (1,017?1,052 versus 1,051?1,066). Max and Balanced matched in all runs. One treatment run found marginally lower Min loss at the same cost. All returned rows passed source replay and the Handling floor. The trace replay establishes a local speedup, while the browser sample does not establish a reproducible whole-search or quality gain. [Browser probe](../../.scratch/anytime-worker-study/comparison-browser-ab.cjs) ? [Raw results](../../.scratch/anytime-worker-study/comparison-browser-ab.json)

The higher-leverage algorithm experiment is to reuse work across tune evaluations on a fixed mounted layout. The existing shared-stat evaluator accelerates default tuning. Tuned candidates still invoke the full kernel. Test preparing invariant operations and references once for a layout, then reuse the native numeric fold around the operations changed by a tune. Preserve source operation order, dynamic references, and attribute mappings, with native fallback on unsupported contexts. Check fixed-trace exact score, reported stats and feasibility parity before timed browser trials. [Shared stat evaluator](../../tools/shared_stats.mjs) ? [Calibration scoring path](../../tools/anytime_optimizer.mjs)

## Fast paths for exact recoil scoring

For exhaustive search, measure exact scored builds per second at fixed work and time to certify the result. A conservative bound can establish that a branch cannot improve the result without scoring its leaves. If the requirement is a score for every legal build, preserve every build identity and reuse scores only when their complete scoring inputs are identical.

1. **Separate scoring from graph diagnostics.** The continuous chart branch in the regular preset calls the full timed recoil path even when it already has the kernel state. The exact layout scorer already uses a guarded points-only call with that state and checks native chart parity. Reuse this path where its contract applies. Generate graph diagnostics for published or inspected rows. Preserve native source rounding, shot timestamps and firing semantics, with native fallback when projection is unsupported. [Preset](../../tools/optimizer_presets.mjs) ? [Points-only path](../../tools/timed_recoil.mjs) ? [Exact layout projection](../../tools/exact_ordinary_bounds.mjs)
2. **Calculate the 200 ms metric in linear time.** The existing function sorts breakpoints and scans from the start of the path for each interpolation. The prototype merges the sorted shot times and the same times shifted by the window, while two moving cursors track the endpoint segments. It uses the same interpolation arithmetic and earliest-window tie handling. On 126 modeled stock weapon/mode paths and 2,000 synthetic paths, speed and window endpoints matched exactly. For 31,500 calls, median time was 151.2 ms for the existing function and 14.5 ms for the prototype. [Linear-scan benchmark](../../.scratch/anytime-worker-study/recoil-window-linear.mjs) ? [Raw times](../../.scratch/anytime-worker-study/recoil-window-linear-results.json)
3. **Reuse timeline and chart inputs across builds.** For a fixed profile and actual shot schedule, prepare the interpolation segment indices once. Cache exact chart metrics on profile, firing context and the native horizontal/vertical inputs, retaining distinct timing overrides. Never substitute rounded input bins for exact equality because a small speed change can cross a scoring tier. The pinned exact scorer already caches geometry and timing separately within its supported context. [Existing exact scorer](../../tools/archive/exact_recoil_scorer.mjs)
4. **Reuse the fixed part of the stats fold.** For supported fixed layouts, prepare the native-ordered operations and references that do not change across calibration positions. Recompute the affected operations and mappings in source order. Filter unsupported contexts through native fallback. Validate candidate stats, eligibility, objective and tie ordering on fixed native tune traces and reduced exact fixtures. [Default-state reuse](../../tools/shared_stats.mjs) ? [Reduced native oracle](../../tests/exact_ordinary_native_oracle.mjs)

A combined stock-path microbenchmark reused the already available state, called the existing points-only path, and used the linear window scan. All 126 point arrays matched the full path exactly. Across seven alternating samples of 7,560 chart and window calls each, the medians were about 1,378 ms for full path generation and 76 ms for points-only with a linear scan. This benchmark isolates the chart and window step on a repeated stock corpus and excludes the cost of obtaining the supplied state. It neither validates tuned candidates nor measures end-to-end search. The exact path already bypasses some of this work, so benchmark this change separately in the normal preset and exact search before claiming a solver speedup. [Chart benchmark](../../.scratch/anytime-worker-study/recoil-points-only-benchmark.mjs) ? [Raw times](../../.scratch/anytime-worker-study/recoil-points-only-results.json)

## Fast paths for the other preset criteria

The pinned calculator and current preset implementations separate the criterion arithmetic from the work of resolving state. [Preset definitions](../../tools/optimizer_presets.mjs) ? [Detailed limit evaluator](../../tools/detailed_stat_values.mjs)

| Criterion | How presets use it | Exact fast-path candidate |
| --- | --- | --- |
| Handling | Highest Agility weights the average of stock-normalized ADS and sprint-to-fire times. Lowest Recoil uses it as the tie-breaker. | Read the two targets once from the candidate state. Highest Agility currently reads them after the internal recoil calculation already produced them. Preserve division order and the existing fallback when the stock value is zero. |
| Hip-fire accuracy | Highest Agility scores idle horizontal hip-fire spread. Lowest Recoil can still receive an effective Accuracy floor. | Read `GSpread_Hip` with the resolved waist profile fallback. Effective Accuracy uses the native main-stat value and is a separate quantity. |
| Camera Stability | Lowest Recoil scores the native horizontal and vertical shake factors with the configured norm. Highest Agility includes the same quantity in its ADS recoil proxy. | Read the two targets from the state and retain the existing norm. Reuse an identical resolved pair if profiling supports a small cache. The source display's camera value uses a different formula. |
| Gun Stability | Lowest Recoil and Highest Agility's recoil proxy use the norm of random and spring kick. | Read both targets from the same state. Individual kick limits can reuse the state too, preserving the detailed evaluator's source fallback. The displayed Gun Stability ratio has its own aggregation and normalization. |
| Effective stat floors | Both can constrain Control, Handling, Stability and Accuracy. | Read the four native `mainAttr` values from the state and precompute the requested floor entries. Keep the existing threshold and tolerance. |
| Final weighted loss | Both derive the primary objective from the candidate components. | Reuse the primary loss already computed when constructing the objective tuple. Keep the Handling secondary value for Lowest Recoil and preserve floating-point operation order. |

A fixed-corpus probe used 1,329 native cases across 69 weapons and three modes, including 207 stock, 621 mounted and 501 legal tuned states. Starting from an available kernel state, an ADS time, random kick and spring kick limit projection matched the full detailed evaluator's values and combined violation exactly on all cases. Native ADS time uses `Math.floor(Math.fround(seconds) * 1000)`. The individual kick limit fallback uses `|| 1`, while the optimizer objective uses `?? 1`. This is a projection for those three limits. Other requested limits should continue to use the source calculator until their formulas are audited. [Probe](../../.scratch/anytime-worker-study/scoring-criteria-projection.mjs) ? [Timings](../../.scratch/anytime-worker-study/scoring-criteria-projection-results.json)

| 6,645 calls per sample, seven alternating trials | Median |
| --- | ---: |
| Full three-limit evaluator | 627.7 ms |
| Project the same three limits from the available state | 3.2 ms |
| Highest Agility component calculation and objective from available state | 4.8 ms |
| Highest Agility weighted objective from precomputed components | 0.27 ms |

The projection timing excludes obtaining the candidate state, which the scoring loop already does. The difference is an isolated cost, not an end-to-end speedup. The probe also verified that Agility's component values matched the existing legacy recoil scorer for ADS time, sprint-to-fire, camera, kick and proxy pattern. Both objectives returned the same primary value as their direct score. No production path changed.

For broad throughput gains, optimize the shared state computation across knobs of the same mounted layout. For searches with detailed limits, project ADS time and individual kick first, keeping all remaining criteria on the native path. Use the full calculator as the oracle for published rows. Fixed-work tests should cover both presets, locks, stacked tuning and mode-specific profile changes, and verify exact scores, effective floors and detailed violations before measuring builds per second or proof time.

## Implemented scoring fast paths

Candidate recoil scoring now reuses its kernel state and requests points only through the guarded native chart path. The speed window uses the linear scan. Detailed ADS time and individual kick limits project from the candidate state, with native fallback for unsupported detailed values and unrecognized calculator contracts. Highest Agility reuses Handling components from its recoil calculation, and both search methods reuse the primary objective already computed for ranking.

The parity suite passed 1,329 native cases with 501 tuned builds and 849 modeled charts, including mixed projected and full-calculator limits. The window suite passed 2,000 irregular traces and the existing 207 default cases. Native chart intervals, scorer bounds and the reduced exhaustive oracle passed, including 207 catalog cases. A public export passed Chrome builder and staged proof checks, and 12 published builds with mixed detailed limits replayed across both presets and both search methods. [Native parity suite](../../tests/scoring_fast_paths.mjs) ? [Window suite](../../tests/horizontal_speed.mjs) ? [Exact oracle report](../../.scratch/anytime-worker-study/scoring-fast-paths-oracle.json) ? [Browser replay](../../.scratch/anytime-worker-study/scoring-fast-paths-browser.cjs)

### Fixed-layout calibration state reuse

Anytime's validated tune evaluations and the exact search's repeated tuning of a resolved layout now reuse the native fixed operation blocks and resolved references. A changed slot refreshes its tune operations through the native collector. The evaluator preserves ordered operations and folds velocity tuning separately, as the native kernel does. Numeric mappings still run on each candidate. Unsupported runtimes or layouts fall back to the native calculator. Each live layout holds only its most recent tune block per slot. [State reuse](../../tools/shared_stats.mjs) ? [Anytime integration](../../tools/anytime_optimizer.mjs) ? [Exact integration](../../tools/exact_ordinary.mjs)

The expanded parity test checked 1,740 cases, including 705 tuned cases and combined mounts, with identical native operation lists, numeric state, mapped values, selected target values and preset results. All tested pinned-source states used the incremental path, and an unpinned runtime used the native fallback. [Parity suite](../../tests/scoring_fast_paths.mjs)

| Workload | Before fixed-layout reuse | With fixed-layout reuse |
| --- | ---: | ---: |
| Locked Detonation M4A1, Lowest Recoil, ADS ?450 ms, 30 s, eight workers | 1,825,710 scores | 3,044,000 scores (+67%) |
| Detonation K416, Highest Agility, Handling ?45, 30 s, eight workers | 3,137,962 scores | 3,538,578 scores (+13%) |
| Reduced exact M4A1, no pruning, 40,809 evaluations | 1,072 ms median (38.1k/s) | 955 ms median (42.7k/s) |
| Same reduced exact fixture, pruning enabled, 107 evaluations | 12.6 ms median | 10.6 ms median |

Browser baselines and final treatment runs were collected in separate sessions, one trial per fixture and variant. They used full Detonation attachment budgets with the stated constraints. Max matched within both fixtures, the price/performance alternatives moved, and each case passed native replay. Distinct retained counts declined from 951 to 843 for M4A1 and 987 to 957 for K416. Gross scores are distinct within a cache residency, and can repeat after eviction or across workers. Treat the throughput changes as single-run measurements. [Browser baseline](../../.scratch/anytime-worker-study/fixed-layout-browser.json) ? [Final browser results](../../.scratch/anytime-worker-study/fixed-layout-browser-final.json)

The certification benchmark alternated six runs per variant in each pruning mode and matched full certified rows and evaluation counts. The millisecond-scale pruned result is sensitive to timing noise. The 207-case catalog oracle, reduced staged proof and Node worker checks also passed. Full-arsenal time to certify remains open. [Certification driver](../../.scratch/anytime-worker-study/fixed-layout-certification.mjs) ? [Raw timings](../../.scratch/anytime-worker-study/fixed-layout-certification.json) ? [Oracle](../../.scratch/anytime-worker-study/fixed-layout-final-oracle.json)

## Validation before adoption

Run alternating baseline and treatment browser trials at 1, 2, 4 and 8 workers. Cover short and long deadlines, both presets, locks, floor-constrained requests, multiple budgets where supported and representative weapons. Compare time to first feasible and best feasible objective over time, final Max/Balanced/Min outcomes, unique scored candidates per compute second by phase, duplicate fraction, phase and merge overhead, and memory. Replay final stats and costs. Verify failure recovery and cancellation when jobs are queued or in flight. Benchmark each raw-speed and coordination change independently before combining them.

## Scheduling findings (published `e64cc62`)

Source review of published `origin/source` at `e64cc62364bb001c252fed6ee019a35d10665938`. The earlier measurements cover the combined tuning-reuse, coordination and traversal changes. The proposals below describe source-level opportunities whose runtime effects still need measurement. [Published revision](https://github.com/teammate165/df-weapon-optimizer/tree/e64cc62364bb001c252fed6ee019a35d10665938) · [Earlier worker study](anytime_worker_efficiency.md)

### Calibration

1. **Measure the wait separately and reserve time for calibration.** Both handoffs wait up to 50 ms. The coordinator starts its timer on message receipt and assumes a 5 ms margin, while each worker starts its own timer before sending. Under scheduling or main-thread delay, one participant can fall back locally while others accept the assignment. Exchange happens before the calibration phase timer starts, so existing phase timing misses that wait. On a one-second single-budget search, the final calibration window is 80 ms when the preceding phase uses its full slice. Record each worker's exchange wait and whether it received a full, partial, or fallback reply. Then test a shorter, phase-relative wait that leaves most of the final window for scoring. On worker failure, have the coordinator remove the failed member from the rendezvous count. [Coordinator](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/builder/static-client.js#L8-L53) · [Worker timer](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/builder/static-worker.js#L36-L43) · [Phase boundaries](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L303-L337)
2. **Prefer workers that already hold assigned starts.** The coordinator assigns each configuration by round-robin and discards the submitting workers' identities. Any owner without the exact signature in its local queue replays the imported row before processing its first calibration seed. At roughly equal assigned load, favor the submitting worker that already holds the most distinct signatures for that configuration. Keep distinct tuning starts and record how many import replays actually miss the score cache. Configuration count alone can hide uneven jobs because configurations have different numbers of starts and legal control positions. [Assignment](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/builder/static-client.js#L17-L29) · [Import and coordinate scoring](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L271-L301)
3. **Count duplicate calibration by configuration as well as signature.** Ownership applies to the submitted prefix of 16 rows per worker. A local row with the same mounted configuration and an unsubmitted tuning signature can still be calibrated by a different worker. From the second coordinate round onward, a start uses the worker's current best row for that configuration when available, so separate queue entries can also converge locally. Count actual start signatures and mounted configurations per coordinate round, then test skipping a repeated actual signature within a round. Distinct initial tuning starts can reach different endpoints and should be retained for the first pass. [Queue and iteration](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L263-L309)

### Ordinary traversal

The fixed planner balances numbers of root choices and prefers path `2` when it has at least two choices. Branches can differ in compatibility, budget feasibility and local pruning. A worker that exhausts its shard advances to later phases. Separately, the coordinator sees no ordinary-phase boundary event that distinguishes early exhaustion from a deadline stop, and a worker can have no assigned partition when the planner produces fewer partitions than ready workers. Add an ordinary slice summary at each phase exit with its partition, node and leaf deltas, elapsed time and terminal reason. Node skew alone can reflect pruning or different search orders. The decision to queue more jobs needs concurrent evidence of early exhaustion and unfinished ordinary work. [Planner](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/exact_ordinary_partitions.mjs#L3-L42) · [Traversal and scheduling](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L157-L202) · [Worker progress](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L89-L96)

If early exhaustion recurs, try a small queue of **unstarted** partitions before attempting to migrate active iterators. The planner already accepts a separate job count and validates root-choice coverage. The partition restriction helper can mutate the compiled model by requiring a non-default choice. Give each job an isolated compiled model or implement job restrictions directly in traversal, then measure setup overhead and preserve each worker's existing shortlist across jobs. A worker still needs to yield at a bounded checkpoint to receive scheduling decisions while traversing. [Partition validation and restrictions](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/exact_ordinary_partitions.mjs#L45-L98) · [Traversal checkpoints](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tools/anytime_optimizer.mjs#L174-L202)

Compare each change separately with alternating short and long browser runs. Include one worker as a control, at least four for coordination, and constrained searches that can change the preferred candidates. Compare exchange time, actual source-score misses and partition utilization alongside time to first feasible result and source-replayed Max, Balanced and Min outcomes. The existing worker test checks distinct assignments and observable delegation on one fixture and provides a starting point for late replies and early exhaustion tests. [Browser worker test](https://github.com/teammate165/df-weapon-optimizer/blob/e64cc62364bb001c252fed6ee019a35d10665938/tests/parallel_search_browser.cjs#L25-L40)
