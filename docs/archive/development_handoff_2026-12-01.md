> Archived 2026-12-02: verbatim `docs/development_handoff.md` from `origin/source` (2026-12-01 snapshot), preserved during the merge. Current sweep status is in [sweeps/README.md](../sweeps/README.md); condensed history in [sweeps/history.md](../sweeps/history.md).

# Development handoff

The [Detonation session handoff](../detonation_session_handoff.md) records the latest sweep outcome, the M250 and AS Val investigation paths, and the implemented optimizer upgrades.

The `source` branch contains the builder, solver, studies and validation code. Read the [project backlog](../../TODO.md) for the remaining requirements and the [documentation index](../README.md) for current contracts.

## Restore the local environment

1. Install Python 3 and Node.js. Download the synced SQLite dataset from the project Library links in [AGENTS.md](../../AGENTS.md) and place it at `delta_force_weapons.sqlite` in the repository root. If the Library copy predates the pinned snapshot, copy the working database from the original machine or follow the [database sync guide](../dfttk_database_sync.md).
2. Run `python tools/verify_calibration_reference.py` to prepare the model runtime under `.scratch/calibration-check/`. For an identical offline run, copy that directory from the original machine.
3. Run `python tools/builder_server.py` for the local builder. For a local static preview, run `python tools/build_github_pages.py --public --output .scratch/pages-catalog-exact`. The research export without `--public` also needs `python tools/fetch_highs_runtime.py`.
4. For browser checks, use the [deployment and browser validation guide](../github_pages.md#catalog-exact-ordinary-preview).

## Resume catalog certification

The staged exact preview proves Max first, then Min and Balanced against the certified endpoints. It keeps the normal recoil scoring, locks and stat floors. It supports the optional 5% reduction relative to the equipped build. Warfare has one unpriced Max. The existing public M4A1 beta is a separate, scoped route.

### Optional GPU shortlist for staged Max

Set `DF_GPU_STARTS=1` in the environment of the Node catalog gate or local builder server to try GPU ranking with the staged exact search. Install the pinned Dawn binding in the ignored scratch directory. Clear the variable for a CPU-only control run.

```powershell
npm.cmd install --prefix .scratch/node-gpu-benchmark --save-exact webgpu@0.6.2
$env:DF_GPU_STARTS = '1'
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --staged-parity --require-gpu-starts
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --weapon=18010000001 --mode=bd --seconds=15 --workers=4 --partitions=8
Remove-Item Env:DF_GPU_STARTS
```

The [sampler](../../tools/exact_ordinary.mjs) reads up to 128 legal mount layouts per partition in round-robin order, using the preferred legal tuning positions and the native 20-shot chart and firing schedule. Across all partitions it samples at most 4,096 layouts. The [WebGPU process](../../tools/ordinary_gpu_pattern_process.mjs) computes the vertical excursion and the horizontal-distance penalty using the fastest 200 ms window. The [ranker](../../tools/exact_ordinary_gpu_starts.mjs) combines the approximate pattern with the CPU camera and kick terms using the request's weights. Each CPU worker re-scores up to four shortlisted layouts in its own partition, checks every constraint and publishes any eligible incumbent through the existing search path. The exact CPU bounds and traversal produce the certificate. Near a horizontal-speed tier boundary, float32 arithmetic can change the shortlist order.

Sampling, startup and ranking share a budget of at most 2.5 seconds or one quarter of the remaining search time, whichever is smaller. Node uses a separate GPU process. The Pages test switch uses a dedicated browser worker and the same scoring shader. An adapter failure, missing package or timeout falls back to CPU traversal. Check `solver.gpu_starts` for the outcome, fallback reason, candidate and shortlist counts, and available adapter and timing fields. A skipped result can occur when the request has no pattern weight or modeled chart, when the sample contains no eligible layouts, or when too little time remains. [Pages test switch](../github_pages.md#webgpu-testing)

The Windows bench used Node 24.18.0, Dawn 0.6.2 and Direct3D 12 on an RTX 3070 Ti. A synthetic 16,384-row pattern batch took 0.38 ms on the GPU including transfers versus 6.14 ms on one CPU worker. A 65,536-row batch crashed the Node process, so the integration uses smaller batches and process isolation. That microbenchmark excluded trajectory generation, process startup and the rest of the optimizer. Compare end-to-end time to certify with and without the shortlist on the same request before enabling it for a sweep. [Microbenchmark results](../../.scratch/node-gpu-benchmark/report.json)

The reduced M4A1 fixture matched the exhaustive CPU Max, Min and Balanced objectives and passed native replay with a fixed attachment, Control floor and pattern cap. Running the same fixture with `NODE_OPTIONS=--no-addons` confirmed CPU fallback. In the unrestricted 15-second M4A1 Detonation comparison, GPU preparation and ranking took 374 ms for 384 candidates and produced 12 starts. Both runs had zero replay errors, found Max loss 26.78645 and reached the deadline with the proof open. [Parity report](../../.scratch/node-gpu-benchmark/staged-gpu-parity.json) · [Fallback report](../../.scratch/node-gpu-benchmark/staged-gpu-fallback.json) · [CPU run](../../.scratch/node-gpu-benchmark/m4-cpu.json) · [GPU run](../../.scratch/node-gpu-benchmark/m4-gpu.json)

### Current unlimited Detonation and Operations sweep

The November 22 run covers 136 cases across 68 weapons. It excludes Compound Bow and Warfare, retains the two certified M4A1 cases, and uses four concurrent cases with six CPU workers and 32 requested partitions per case. Every case uses `--seconds=0`. The previous 20-minute overrun is retained in the manifest as historical data. This run has no overrun cutoff.

The [runner](../../.scratch/arsenal-priced-gpu/run.py) uses the frozen catalog and calibration runtime from the earlier sweep with the current GPU-enabled solver copied into its snapshot. The reduced GPU parity check passed. The first four cases reported WebGPU ranking on the RTX 3070 Ti before entering the exact CPU search. The initial launch failed because its snapshot lacked the builder weight module. The corrected launch requeued the affected cases and kept the failed attempt logs.

The [status manifest](../../.scratch/arsenal-priced-gpu/status.json) records active PIDs, completed reports and pending count. The [resume log](../../.scratch/arsenal-priced-gpu/resumed.log) records case starts and completions. Individual case logs report GPU status and exact search progress.

### Cancellation and slowest completed cases

The sweep was canceled with 22 certified cases, four interrupted during Max and 110 still queued. The runner and all four solver process trees were stopped. The [manifest](../../.scratch/arsenal-priced-gpu/status.json) preserves completed and interrupted cases. Ash-12 Detonation was the longest interrupted case, with its last progress sample at 8 h 57 min.

Phase times below are wall-clock minutes from the five longest certified reports. Each report includes successful replay and certifies Max, Min and Balanced.

| Case | Total | Max | Min | Balanced | Search nodes |
|---|---:|---:|---:|---:|---:|
| [AKM Operations](../../.scratch/arsenal-priced-gpu/18010000006-sol-2.json) | 167.6 | 112.9 | 2.9 | 51.8 | 428.1 M |
| [AK-12 Operations](../../.scratch/arsenal-priced-gpu/18010000018-sol-2.json) | 113.2 | 85.1 | 0.5 | 27.6 | 324.7 M |
| [K416 Operations](../../.scratch/arsenal-priced-gpu/18010000013-sol-2.json) | 99.8 | 50.6 | 18.8 | 30.4 | 349.7 M |
| [AKM Detonation](../../.scratch/arsenal-priced-gpu/18010000006-bd-2.json) | 76.3 | 46.3 | 0.2 | 29.8 | 189.4 M |
| [AKS-74 Operations](../../.scratch/arsenal-priced-gpu/18010000010-sol-2.json) | 63.2 | 31.1 | 5.4 | 26.7 | 360.2 M |

- **AKM.** Operations visited 2.26 times as many nodes as Detonation. Both certified Max loss 28.19649 and used the same barrel `13020000357`, with different builds. Partition 15, which includes that barrel, was the slowest Max partition in both modes. It took 58.9 min in Operations and 15.7 min in Detonation.
- **AK-12.** Max took 75% of total runtime. Two Max partitions for barrel `13020000369` took 38.6 and 36.2 min, against a partition median of 12.4 min.
- **K416.** Min took 18.8 min, the longest Min in the group. Its two slowest Min partitions used barrel `13020000362` and took 15.7 and 12.3 min.
- **AKS-74.** Slot 11 partition 1, covering choices `13110000040` and `13210000013`, took 31.06 of the 31.08 Max minutes and 26.73 of the 26.75 Balanced minutes. Splitting that partition is a testable candidate for reducing the wall time of both phases.

WebGPU ranked 256 candidates and produced eight starts for each case in 0.48 to 1.14 seconds. The CPU proof visited 189 to 428 million nodes per case, with 5,144 to 43,554 full evaluations per case. The recorded phase times show Max and Balanced as the main costs. The reports establish the cost of GPU ranking itself. Measuring its effect on certification time requires a matched CPU-only run.

### Expanded slow-case investigation

The investigation pool contains the six slowest certified cases and all four cases interrupted during Max. The added certified case is **AK-12 Detonation**, at 39.5 min (Max 22.9, Min 1.1, Balanced 15.6). Its Max proof visited 57.6 million nodes and completed 4,280 full scores. The slowest Max partition took 5.9 min for barrel `13020000369`, the same barrel implicated in Operations. Its median Max partition took 4.1 min, so this run showed a smaller partition imbalance than Operations. Balanced still took 39% of total time. [Certificate](../../.scratch/arsenal-priced-gpu/18010000018-bd-2.json)

The four interrupted cases were also replayed as separate 30-second probes using the frozen sweep snapshot, GPU starts, six workers and 32 requested partitions. All four returned valid partial reports with Max open. Calibration shares below are summed worker calibration time divided by summed worker partition time for the returned partitions. The probes sampled the start of each case. The original progress logs contain aggregate counters without partition IDs or calibration timers.

| Interrupted case | Last logged time | Mount nodes | Full scores | Early probe calibration share |
|---|---:|---:|---:|---:|
| [Ash-12 Detonation](../../.scratch/arsenal-priced-gpu/18010000012-bd-2.log) | 8h 56m 57s | 5.79M | 57.29M | 2.7% |
| [M16A4 Detonation](../../.scratch/arsenal-priced-gpu/18010000014-bd-2.log) | 7h 26m 49s | 216.76M | 1,343 | 65.0% |
| [M16A4 Operations](../../.scratch/arsenal-priced-gpu/18010000014-sol-2.log) | 6h 29m 51s | 1.792B | 4,817 | 67.1% |
| [G3 Operations](../../.scratch/arsenal-priced-gpu/18010000023-sol-2.log) | 1h 27m 15s | 337.04M | 4,419 | 12.6% |

- **Ash-12 Detonation shifted from mount traversal to full tuning scores.** In the second half of the original run it added about 26.9 million full scores while advancing by just 3,648 mount nodes. The early probe recorded zero fallback layouts but only three root loss cuts among 309 bounded layouts. It sampled 12 returned partitions, with the `13020000378` barrel partitions using the most time. A calibration-heavy continuation is supported by the long-run counters. The precise layout, partition, and bound behavior responsible for the late burst remain unknown. [Probe](../../.scratch/arsenal-priced-gpu/investigation/18010000012-bd.json)
- **M16A4 spent substantial early time bounding tuning combinations.** Both modes use the legacy recoil multiplier because M16A4 lacks a modeled continuous cadence, so the chart-based GPU sampler skipped both. The probes recorded about 6.94 million loss cuts each with zero fallback layouts. The Detonation full-score count had already reached its final 1,343 by the midpoint, yet the proof visited another 52.2 million mount nodes. Operations added 815 million mount nodes and only 165 full scores in its second half. Operations visited 8.3 times as many mount nodes as Detonation by its last sample. Both large mount traversal and the cost of bounding resolved layouts are supported. Their late wall-time split is unmeasured. [Detonation probe](../../.scratch/arsenal-priced-gpu/investigation/18010000014-bd.json) and [Operations probe](../../.scratch/arsenal-priced-gpu/investigation/18010000014-sol.json)
- **G3 Operations was dominated by mount traversal in the probe.** Its first six returned partitions were all no-barrel stock groups, with 0.89 million price-bound evaluations across 1.24 million mount nodes. In the second half of the original run it added 174.3 million nodes and just 111 full scores. This supports focusing on branch traversal and bound cost. The late logs do not identify the active stock or barrel partitions. [Probe](../../.scratch/arsenal-priced-gpu/investigation/18010000023-sol.json)

### Solver changes after the slow-case investigation

- Staged Node workers now share the cheapest eligible Min price and the strongest positive Balanced merit. Each bound comes from a scored witness. Equal price or merit remains searchable for tie-breaking.
- AKS-74 Operations now uses at least 64 partitions for oversubscribed staged requests. The two optic choices from the former slow partition are separate and scheduled first. The full catalog partition plan passed disjoint coverage validation.
- The resolved-layout scorer reuses the native chart and its pattern diagnostics across consecutive tuning combinations with identical chart inputs. It builds the stat summary only when checking floors or retaining a result.
- A single staged gate can accept earlier witnesses with `--start-report=<path>`. It replays mount legality, calibration positions, prices, stat floors, pattern cap and objective under the new request. A reused witness supplies an incumbent, while the new traversal still has to produce the certificate.

The worker regression tests, staged GPU parity and 207-case reduced catalog oracle passed. In four updated 30-second probes using each original probe as a start report, Max kept the same best loss and remained open with zero replay errors. Full-score counts dropped from 3,173 to 11 for Ash-12 Detonation, 488 to 37 for M16A4 Detonation, 454 to 25 for M16A4 Operations and 2,799 to 127 for G3 Operations. These compare the original cold probes to the updated warm probes, so they measure the combined changes and seed reuse over the same time budget. They do not establish time to certify. [Validation reports](../../.scratch/arsenal-priced-gpu/fix-validation)

### Recoil and proof hot-path changes

Ash-12 and other modeled charts can now reuse an exact projected chart across mount layouts within a worker. The bounded cache keys the native profile, shot timestamps and exact horizontal and vertical inputs. Pattern diagnostics follow the cached chart. M16A4's legacy calibration bounds use precomputed score weights and normalization inputs, preserving the native arithmetic order. G3 and the other traversal-heavy cases reuse precomputed branch signature data and copy mount configurations only when emitting a legal layout. AKS-74 Operations retains the 64-partition plan with the expensive optic choices queued first.

Five 30-second warm probes covered Ash-12 Detonation, both M16A4 modes, G3 Operations and AKS-74 Operations. All retained the prior Max loss and passed native replay. All five Max proofs remained open. The probes verify the optimized paths against the saved witnesses. Certification speed still needs full runs. [Probe reports](../../.scratch/arsenal-priced-gpu/hot-path-validation)

The shared recoil scorer also applies the precomputed normalization to the other burst-capable weapons. The pinned Detonation and Operations catalog uses the legacy multiplier for M16A4, Vector, MK4 and 93R, and the chart model for SG 552, AK-12 and MP5. Reduced native fixtures exercise the guarded calibration bounds for Vector, MK4 and 93R in both modes and compare the results to exhaustive tuning. [Burst regression](../../tests/exact_ordinary_bounds.mjs)

### Ten-case rerun

The targeted rerun covers the six slowest previously certified weapon and mode pairs plus all four interrupted cases. The four interrupted cases were launched first. It uses a frozen copy of the updated solver with the prior catalog and calibration runtime, saved witnesses replayed under each request, four concurrent cases, six CPU workers per case and no time limit or overrun cutoff. Ash-12 Detonation and G3 Operations confirmed RTX 3070 Ti ranking at launch. Both M16A4 cases use the legacy recoil model and skipped chart ranking. The six previous certificates are retained as references and each case must certify again.

The [plan](../../.scratch/arsenal-slow-rerun/plan.json) lists each witness source. The [status](../../.scratch/arsenal-slow-rerun/status.json) records active PIDs and new certificates. The [progress log](../../.scratch/arsenal-slow-rerun/progress.log) records starts and completions.

### Ash-12 Detonation skip and tuning investigation

Ash-12 was removed from the active ten-case rerun on request. Its last sample at 26 min 6 s showed 5,542,340 mount nodes and 2,314,264 full evaluations. It added 420,326 full evaluations over the last four minutes while visiting only 44 additional mount nodes. The runner recorded the terminated process as an unsuccessful attempt and launched AKM Operations in the freed slot. The other active cases continued. [Skip record](../../.scratch/arsenal-slow-rerun/ash12-skipped.txt) and [case log](../../.scratch/arsenal-slow-rerun/18010000012-bd-1.log).

A targeted probe reproduced the behavior on the slot-2 subtree for part `13020000603`. Its 31-position calibration writes only `ParallelBulletAimOffsetCm` as an addend. The current mount bound declines that calibration write, and the resolved-layout bound falls back to native tuple scoring. The unchanged solver scored 14,898 tuples in eight seconds while visiting just 43 mount nodes. Native replay at all 31 positions across two legal configurations observed 31 distinct offsets and identical modeled recoil components and main stats for each configuration.

A scratch trial kept the native operation and omitted the offset-only slider from the proof model. With the same validated Max cutoff, the mount bound became available and exhausted the targeted subtree after about 3.1 seconds and 42,614 mount nodes, with zero full evaluations. The aggregate long-run log lacks layout and partition identifiers, so the probe reproduces a plausible cause of the late scoring burst. Full-case certification and a source-backed proof that the offset cannot affect modeled scoring or stat floors across all compatible configurations remain open. [Diagnostic script and results](../../.scratch/arsenal-slow-rerun/ash12-investigation).

The exact solver now skips enumeration of that offset slider for Ash-12 part `13020000603` only when its sole write matches the observed native addend. The solver retains the requested legal position or uses the native default. The mount bound recognizes the same condition. Native manual tuning and exhaustive reference enumeration retain the full slider. The production subtree closed in 4.1 seconds after 42,614 mount nodes and zero full scores with the original validated cutoff. Ash-12 remains skipped in the active rerun. [Production subtree report](../../.scratch/arsenal-slow-rerun/ash12-investigation/production-subtree.json).

### Optic calibration in exhaustive tuning

Exact tuning uses a single legal position for controls whose effects are entirely eye relief (`ScopeCameraTuneDistance`) or zoom (`ScopeZoomTuneRate`). This applies to exhaustive fallback as well as bounded search, and preserves a requested legal position or the native default. The full native grid remains available in the manual builder. The active rerun uses a frozen solver snapshot.

### Live solver monitor

Run `node tools/solver_monitor.mjs .scratch/arsenal-slow-rerun 8775` and open [Solver monitor](http://127.0.0.1:8775). The second argument is optional and selects the local port. The first argument can point at a different sweep directory. The monitor reads the manifest, plan, logs and available proof reports. It does not control solver processes.

Search or filter the case list and select a case to inspect its runtime, current stage, activity graphs, GPU starts, previous runtime and log. Finished proof reports add witnesses and per-partition breakdowns. The service listens on loopback and refreshes every five seconds. Open proof logs expose work counters rather than a known total search size, so the monitor uses stage states and activity trends in place of a percent or ETA.

### G3 and M16A4 branch CPU profiles

Three 10-second single-partition Max probes used the frozen rerun solver, the saved Max witnesses as cutoffs and the full case budgets. In G3 Operations, 69.7% of sampled CPU time was under the mount score bound and 0.1% under resolved-layout tuning and scoring. In M16A4 Detonation and Operations, mount bounds took 26.7% and 26.5%, while resolved-layout tuning and scoring took 40.9% and 35.4%. The latter samples performed one and seven full evaluations, so this measures setup and bound work around tuning, including native curve and attribute operations. Outside the score bound, mount legality and Boolean range evaluation accounted for another 11?14% in each case.

The samples cover the first partition only. The aggregate rerun logs cannot attribute current CPU time to individual partitions. [CPU profiles and summary](../../.scratch/arsenal-slow-rerun/branch-profile).

### Why the Max proofs stay open

The ten-case rerun was canceled with one fresh certificate (AKM Operations), one previously skipped case (Ash-12 Detonation), four interrupted Max proofs, and four cases still queued. All rerun solver process trees were stopped. The three longest open proofs were M16A4 Detonation at 162.2M mount nodes, M16A4 Operations at 768.4M, and G3 Operations at 593.8M. AK-12 Operations was also stopped in Max at 27.0M nodes. [Rerun manifest](../../.scratch/arsenal-slow-rerun/status.json)

The study instruments two partitions per case in an isolated copy of the rerun solver. It records the number of mount bound calls and their outcomes by remaining mount-group count. Each probe uses an eight-second budget and the saved incumbent. These samples explain observed proof behavior under those cutoffs. They do not cover the entire search.

| Case | Observed pruning behavior |
|---|---|
| G3 Operations | In sampled partition 0, 12,130 calls with 13 groups remaining made zero cuts and had mean surviving lower loss 18.31 versus the 41.35 incumbent. With 12 remaining groups, 99.8% of 180,885 calls cut. The second sample showed a similar transition. The solver spends CPU expanding and bounding the children individually. |
| AK-12 Operations | In the sampled partition for barrel `13020000369`, none of 9,517 calls at 16 remaining groups cut. All 177,254 calls at 15 groups cut. The no-barrel partition showed the same transition. |
| AKM Operations | In the sampled partition for barrel `13020000357`, none of 7,899 calls at 15 remaining groups cut. All 157,690 calls at 14 groups cut. The other sample showed the same transition. |
| M16A4 Detonation and Operations | At resolved layouts in all four samples, the mount bound cut zero layouts and its legacy pattern lower bound was zero. The same samples spent 51?71% of solver wall time inside calibration and scored 0?43 full tuples. Native intervals preserve score correctness but use a zero floor when varying norm inputs lack a tighter portable bound. |

AKM Operations proves how little a strong starting score guarantees about runtime. The rerun certified the same result with 246.0M Max nodes and 32 full scores, versus 293.2M and 4,737 in the earlier run. Its Max proof still lasted 156.5 min, up from 112.9 min. Balanced fell from 51.8 min to 18.3 min and Min fell from 2.9 min to 2.7 s. Total time increased from 167.6 min to 174.9 min. The runs had different concurrent cases, so the wall-time comparison does not isolate code changes. [New certificate](../../.scratch/arsenal-slow-rerun/18010000006-sol-1.json) and [original certificate](../../.scratch/arsenal-priced-gpu/18010000006-sol-2.json)

The observed pruning transitions support testing a grouped child bound or a cheaper rejection check before full child enumeration for the chart-based cases. The M16A4 evidence supports testing an exact finite or rigorously conservative legacy-norm lower bound before resolved-layout setup. Each change needs matched proof and timing checks. [Study scripts and reports](../../.scratch/arsenal-slow-rerun/proof-study)

### Earlier pruning experiments

More detailed probes identified muzzle path `2/6` as the choice that made most late child bounds rejectable for G3, AKM and AK-12 Operations. Moving the muzzle decision earlier had mixed results, including more G3 layouts reaching tuning. The production search retains its previous decision order.

The Max search for those three Operations cases now evaluates its conservative score bound before the full attachment legality check, preserving the same pruning and eligibility requirements. Paired eight-second probes used the same saved starts and two partitions per case. AKM traversed 13?15% more nodes and AK-12 traversed 6?12% more. G3 changed by about ?2% to +3%. Because the reordered checks can reject an infeasible branch by score first, a higher score-cut count alone does not measure stronger pruning.

The Node worker can also replace the legacy zero floor with the source-audited V8 norm floor on supported Windows x64 builds launched with `--jitless`. This includes Node 24.18.0 and 24.22.0 with their corresponding audited V8 versions. The scorer still uses native Math.hypot. Other runtimes keep the portable floor. [Audited Node 24.18.0 norm builtin](https://raw.githubusercontent.com/nodejs/node/v24.18.0/deps/v8/src/builtins/math.tq) and [x64 lowering](https://raw.githubusercontent.com/nodejs/node/v24.18.0/deps/v8/src/compiler/backend/x64/instruction-selector-x64.cc).

In paired JIT-disabled probes for M16A4, the tighter bound reduced the number of layouts entering calibration from 5,398 to 66 in Detonation and from 5,664 to 1,032 in Operations, across two eight-second partitions per mode. Full proofs stayed open. The exhaustive reduced bound regression, the 207-case staged reduced oracle, and a real JIT-disabled M16A4 worker smoke passed. [Probe and validation reports](../../.scratch/arsenal-slow-rerun/proof-study)

### Detonation WebGPU sweep with proof gaps

The November 23 sweep runs 68 Detonation cases and excludes the Compound Bow. It uses each weapon's Detonation budget, four concurrent cases, six CPU workers per case, 32 requested partitions, and an unlimited deadline. Known winners from the previous Detonation run are natively replayed as starts. Four starting cases confirmed WebGPU ranking on the RTX 3070 Ti. WebGPU ranks chart-based starting builds. CPU replay and traversal produce the certificate. Legacy recoil cases may skip GPU ranking.

The solver now removes dominated rail-cover choices in Max when native ordered writes, legal mount constraints and host occurrences are equivalent and the representative is cheaper. It also screens up to 27 exact recoil-axis cells for a resolved legacy layout after ordinary bounds pass, without invoking a numerical LP solver. G3 replay matched the independent reduced oracle in both priced modes and removed four choices per reduced case. The selective M16A4 experiment matched exhaustive Max with and without a cap in both priced modes and made six selective cuts per reduced fixture. The 207-case reduced oracle and staged WebGPU parity passed. Full-case time to certify remains unmeasured.

The [live monitor](http://127.0.0.1:8775) reads the [new sweep manifest](../../.scratch/detonation-proof-sweep/status.json). Its Max range uses the best natively scored incumbent and conservative root bounds for all open partitions. Unknown roots contribute zero. Closing a partition removes its bound from the minimum. A zero loss gap can still leave Handling and cost ties to prove. For a restart, use `node tools/solver_monitor.mjs .scratch/detonation-proof-sweep 8775`. [Run plan](../../.scratch/detonation-proof-sweep/plan.json), [progress log](../../.scratch/detonation-proof-sweep/progress.log), and [validation reports](../../.scratch/detonation-proof-validation).

### Four Detonation skips and legacy-proof investigation

M16A4, AS Val, SR-3M and Vector were skipped on request. Their four solver process trees were stopped and the runner filled their slots with Vityaz, MP7, QCQ171 and MK4. The monitor reads the [explicit skip record](../../.scratch/detonation-proof-sweep/skipped.json). The runner's raw manifest retains the original nonzero exits. The logs at the stop recorded 170.4M, 625.5M, 225.4M and 498.9M mount nodes respectively, with 10, 12, 16 and 27 of 32 Max partitions closed. The aggregate logs do not identify the remaining partitions.

All four used the legacy recoil proxy and skipped WebGPU starts. Stock M16A4 selected Burst, which the continuous-hold chart rejects. AS Val, SR-3M and Vector instead selected modeled Auto, with stock magazines of 15, 15 and 17. The 20-shot chart eligibility check alone rejected those three. A separate probe produced modeled 15-, 15- and 17-shot natural traces, all longer than the 200 ms scoring window. It also produced abstract 20-point traces when explicitly allowed. A stock-length chart is a candidate new scoring objective. Validating it requires using the same shot count for stock and candidates and auditing the CPU replay, bound and WebGPU paths. The burst-specific M16A4 objective remains a separate issue. [Stock chart check](../../.scratch/detonation-proof-sweep/investigation/stock-chart-check.json)

Two six-second representative Max partitions per weapon used the unchanged frozen solver and its last logged loss cutoff. In the CPU samples, roughly 40?54% of sampled time was under resolved-layout tuning and 20?30% under mount-score bounds. These probes scored at most one complete tuple each. None invoked the selective small-grid legacy check. AS Val showed particularly weak resolved-layout pruning in the first sample, with zero root calibration loss cuts across 3,124 completed layouts. Vector had 27 of 32 partitions closed when skipped. Its remaining partition identities are unknown. [Probe scripts and CPU profiles](../../.scratch/detonation-proof-sweep/investigation)

### Short magazines and the burst vertical objective

The existing frozen Detonation sweep now excludes 30 unfinished cases whose resolved stock magazine holds fewer than 20 rounds. The previous M16A4 skip remains in place. The coordinator changed while the eligible MP7 and MK4 solver processes stayed alive. Earlier certificates were preserved, and replacement jobs continue using the frozen scoring snapshot. [Current monitor](http://127.0.0.1:8775), [skip log](../../.scratch/detonation-proof-sweep/skipped.json), and [coordinator log](../../.scratch/detonation-proof-sweep/continued-2.log).

New optimizer solves use the existing abstract 20-point source chart whenever the automatic protocol supports it, even below stock magazine capacity. The diagnostic shot graph still enforces the actual magazine unless explicitly asked for an abstract trace. The native exact and anytime recoil paths use vertical-only scoring for selected Burst mode. M16A4 and MK4 use the maximum absolute pre-shot vertical source displacement. The 93R source chart is flat, so it uses the vertical multiplier. The optional SCIP research model rejects the burst objective rather than scoring under its legacy two-axis formulation.

All 207 stock scoring cases, the reduced staged catalog oracle, and the reduced exact-bound tests passed. Short full-budget probes replayed valid builds for AS Val, SR-3M, Vector and M16A4. AS Val and SR-3M ranked starts on WebGPU. Vector produced chart candidates and the first startup timed out safely. These probes left Max open. [Test artifacts](../../.scratch/stock-magazine-burst-validation)

### One-trigger recoil scoring and MK4 skip

The frozen Detonation sweep excludes MK4 at the user's request because an optional barrel enables Auto. MP7 remains eligible with a 20-round stock magazine. The active eligible jobs were adopted without restarting their solves. [Monitor](http://127.0.0.1:8775), [skip log](../../.scratch/detonation-proof-sweep/skipped.json), and [coordinator log](../../.scratch/detonation-proof-sweep/continued-3.log).

New Exact and Anytime recoil solves retain the regular camera and kick weights and Handling tie-break. The stock Burst pattern ends after one burst, and stock Single ends after one shot. These traces measure horizontal distance and vertical excursion from settled aim. The optional SCIP research model does not compile one-trigger patterns. [Scoring definition](../optimization/problem_definition.md#burst-cadence-and-recoil-recovery-capture).

All 207 stock scoring checks passed. Reduced exhaustive comparisons matched for M16A4, MK4, Mini-14 and 93R, including an M16A4 pattern cap. [Stock checks](../../tests/horizontal_speed.mjs), [exact fixtures](../../tests/exact_ordinary_bounds.mjs), and [reduced results](../../.scratch/stock-magazine-burst-validation/trigger-single-bounds.json).

### M250 and QJB 201 Max proof stalls

Both active solves were stopped on request. The final logged M250 snapshot showed 0/32 Max partitions closed after 1,325 seconds, with 227,968,410 mount nodes and 6,054 full scores. QJB 201 showed 0/32 after 1,205 seconds, with 63,508,329 nodes and 4,984 full scores. Neither logged a lower loss above zero. The monitor takes the minimum of partition root bounds and substitutes zero for unseen partitions, so its published gap is a conservative root-bound display rather than a measure of the work left. The sweep finished with 34 certificates and zero active solves. [Skip and log evidence](../../.scratch/detonation-proof-sweep/skipped.json), [final sweep status](../../.scratch/detonation-proof-sweep/status.json).

Two 20-second full-budget Detonation probes used the frozen solver, two workers, 32 partitions, WebGPU starts, and Node CPU profiles. Each sampled the first two partitions. M250 cut 2.53 million of 2.98 million mount nodes during Max, about 85%. About 97% of bound calls hit the cache, but branch-state checks and cache-key work still dominated the profiles. Layout calibration took about 5% of the combined partition wall time. QJB 201 made zero mount-level score cuts. The bound rejected the reachable special-fire overrides: barrel 13020000529 inherits the schedule, while 13120000380 and its dependent parts 13390000006 and 13390000007 replace the opening intervals. Calibration accounted for about 89% of the two measured partition times, with time spread over tune resolution, native stat calculations and interval bounds. Full recoil scoring was sparse in both original runs. [Profiles and reports](../../.scratch/detonation-proof-sweep/lmg-investigation).

For uncapped M250 Detonation Max, the solver now tries the existing conservative score bound before mount feasibility. Branches that survive still pass the same legality check. A reduced staged fixture with 100 exhaustive evaluations matched the independent oracle. In paired 25-second full-budget probes with the same starting witnesses and two workers, the new order visited 5.96 million nodes versus 4.40 million and reached loss 45.26 versus 46.36. Both probes left Max open with zero replay errors. [Probe and parity artifacts](../../.scratch/detonation-proof-sweep/lmg-investigation/18040000003).

QJB 201's next experiment is to condition mount bounds on the reachable firing schedule so ordinary subtrees can prune and altered schedules can be bounded separately. Full proof times remain unmeasured.

### Why the mount bounds stay loose

The Max mount proof evaluates the score floor using Boolean possibility intervals. It builds separate relaxed ranges for numeric targets, allowing each range to draw its extremum from a different attachment or tune. The final score can combine optimistic recoil pattern, camera and kick values from mutually incompatible completions. The traversal checks feasibility and cost separately. Although later phase pruning combines a loss bound with a price bound, the score calculation itself has no remaining-budget input. [Mount score bound](../../tools/branch_score_bounds.mjs), [phase cut](../../tools/exact_ordinary_phase.mjs).

One-second probes replayed the frozen solver with the same slow partition and the certified Max loss as the cutoff. Halving budget from 800 to 400 for AKM partition 20, 2,000 to 1,000 for MP7 partition 21, and 600 to 300 for PTR-32 partition 26 left root loss floors identical at 2.545, 5.532 and 3.579 respectively. The original certified losses were 28.196, 31.502 and 32.239. The half-budget runs use the original cutoff only as an experimental control and do not certify results. The probes establish that the current score enclosure misses budget information in these partitions. They do not measure how much of the gap comes from budget versus correlations between stats, or how much a tighter enclosure would reduce total proof time. [Budget probe](../../.scratch/detonation-top-six-certified/budget-root-probe.mjs), [probe outputs](../../.scratch/detonation-top-six-certified/budget-root-probe.jsonl), and [original proof counters](../../.scratch/detonation-top-six-certified/report.md).

### Budget-aware Detonation Max mount bounds

Detonation Max now refines the mount score floor at the partition root and on branches that survive the ordinary score bound with at most 220 points left and mount choices still open. The refinement excludes unaffordable explicitly paid options, preserving options that may arrive bundled. A shallow integer-main-stat bound also limits the combined addends that remaining purchases can provide. It relaxes socket compatibility and bounds different main stats separately, so this is a partial tightening of the joint problem. A separate cache key preserves paid versus unpaid context where total spend affects the bound. [Implementation](../../tools/branch_score_bounds.mjs) and [pruning integration](../../tools/exact_ordinary_mount_bounds.mjs).

Reduced staged oracle and exact-bound parity passed. In the half-budget probes, AKM's loss floor rose from 2.545 to 3.216 and PTR-32's from 3.579 to 4.531. MP7's sampled root stayed at 5.532. At full budget the three sampled root floors stayed flat. In five-second, single-partition full-budget probes with the same certified loss cutoffs, the refinement itself cut 54 AKM branches, 724 MP7 branches, and zero PTR-32 branches. It also reduced observed node throughput in these samples. The runs use different traversals under a fixed time cap, so they do not determine the net effect on certification. [Root probes](../../.scratch/detonation-top-six-certified/budget-tightened-probe.jsonl), [paired probes](../../.scratch/detonation-top-six-certified/budget-paired-probe.jsonl), and [staged parity](../../.scratch/detonation-top-six-certified/budget-staged-parity.json).

### Schedule-aware QJB 201 mount bounds

QJB 201 now builds the source timing contexts from reachable mounted occurrences, retaining distinct occurrences of each gas block on Fang and HVK. It enumerates the possible resolver orders within a bounded set and uses the native resolver for override precedence and the base clock. Equivalent timestamp arrays share one timeline. The mount bound restricts those timelines using the branch's Boolean availability and then takes the minimum score across the remaining schedules. It reuses source chart coefficients across timelines. Resolved-layout scoring also caches identical shot geometry separately from the timed chart. Unknown override kinds and oversized context sets still decline pruning. [DFTTK comparison](../../.scratch/qjb201-dfttk-research/report.md), [solver code](../../tools/branch_score_bounds.mjs).

Reduced staged parity matched independent enumeration for nine QJB 201 layouts and 33 tune evaluations, and the timing contexts covered every legal fixture layout's source timestamps. The full reduced catalog checked 207 cases. In paired full-budget 20-second Detonation probes with two workers, 32 partitions, shared starting witnesses and WebGPU, 1,060 modeled ordering contexts collapsed to 34 distinct timelines per measured partition. The two active partitions cut 228,134 mount branches versus zero, visited 30,223 layouts versus 75,186, and spent 15.73 versus 34.32 combined seconds in calibration. Max loss reached 20.044 versus 24.471. Both probes had zero replay errors and zero closed Max partitions. These probes do not establish time to certify. [Baseline](../../.scratch/detonation-proof-sweep/lmg-investigation/18040000004/schedule-baseline.json), [schedule-aware probe](../../.scratch/detonation-proof-sweep/lmg-investigation/18040000004/schedule-final.json), [oracle](../../.scratch/detonation-proof-sweep/lmg-investigation/18040000004/schedule-parity.json).

### AK-12, M4A1 and PTR-32 proof speed experiments

Single-worker Detonation Max probes used the production solver as baseline, the frozen catalog and each certified Max loss as a fixed cutoff. Scratch module variants only changed cache limits, check order or mount order. All probes ended with open partitions. [Reproduction and outputs](../../.scratch/detonation-solve-followup).

- AK-12 shard 11 (barrel 13020000369) visited 148,015 nodes in eight seconds. Expanding the 8,192-entry mount-bound cache to 32,768 visited 208,384. Score-first visited 169,583. On shard 12, the cache variant completed the same 100,000 nodes and 94,496 cuts in 3.09 seconds instead of 4.23, with zero versus 31,691 bound-cache evictions.
- M4A1 shard 17 (barrel 13020000349) visited 118,416 nodes in eight seconds. The larger cache visited 165,531 and score-first visited 130,197. On shard 12 (barrel 13020000347), the same 100,000 nodes and 93,264 cuts took 4.47 seconds instead of 5.20, with zero versus 41,171 evictions. The larger cache used around four million key characters per worker on the eight-second samples. Total heap and multiworker effects remain unmeasured.
- PTR-32 shard 26 (barrel 13020000512) rejected all 10,447 resolved layouts at their root, with zero full scores. Giving muzzle and grip paths priority cut fewer mount branches and sent more layouts to setup. Score-first called the mount bound about 204K times versus 130K while visiting fewer nodes. The cheap layout cutoff without kick rejected zero layouts. Preserving the kick floor while moving the equivalent rejection ahead of repeated layout preparation is the next performance hypothesis for this case.

Production now permits 32,768 entries and 16 Mi key characters per worker for the AK-12 and M4A1 Detonation Max phase score bound. The cache fills on demand and reports its limits in the shard diagnostics. The other bounds keep 8,192 entries and 4 Mi key characters. Reduced staged parity passed. Cache gains are measured on Max partition prefixes. Multiworker memory, Balanced and full certification remain unmeasured. [Original certificates and counters](../../.scratch/detonation-top-six-certified/report.md).

### Dynamic mount-bound cache and PTR-32 kick probe

Staged Detonation Max workers start with an 8,192-entry score cache. After 1,024 evictions, a hit rate of at least 40% can trigger growth in 8,192-entry steps through 32,768. A coordinator in each Node process grants requests from a shared 96 MiB allowance for estimated growth beyond the base caches, including across pools running in that process. It reclaims the grant on partition settlement or worker exit. The estimate charges two bytes per permitted key character and 160 bytes per entry. The limit is a growth allowance, not a JavaScript heap cap, and separate Node processes use separate allowances. The inline solver keeps its validated fixed sizes. A four-worker AK-12 run granted ten increments (92.5 MiB total estimated growth); two workers stopped at 24,576 entries when their further requests were denied and two grew to 32,768. Reduced staged and worker parity passed. Throughput and end-to-end proof time under contention remain unmeasured. [Worker artifacts](../../.scratch/detonation-solve-followup).

PTR-32 Max partition 26 rejects at the layout root but the mount bound lacks a kick contribution. The active barrel 13020000512 writes 0.92 for random kick and 0.88 for spring kick, triggering the same-factor guard. The original code declined every measured finite kick request in the 100,000-node prefix for that barrel. Enlarging the layout kick-tree memo from 32 to 256 entries eliminated 245 evictions, but both runs took 4.22 seconds and rejected all 8,078 resolved layouts. The instrumented time was split between resolving mounts (0.56 s), preparing the layout bound (0.80 s) and running the root bound (0.77 s).

A scratch-only mount-bound prototype enumerates the random and spring factor products separately, conservatively combining them while retaining shared calibration and stability inputs. At the same 100,000 visited node cap it pruned 89,802 mount branches versus 711 and resolved 32 layouts versus 8,078. Elapsed time per prefix was 4.70 versus 4.20 seconds, with different portions of the search reached. Reduced staged PTR-32 parity matched exhaustive enumeration. Full proof speed and portability across asymmetric kick writers remain unverified. [PTR-32 scratch probes](../../.scratch/detonation-solve-followup).

### Shared proof heuristics

Removed weapon ID gates from the CI-19 and AKS-74 scheduling heuristics, the M250 and AK-family Operations score-first policy, and M4A1's second optional kick contributor. Eligible Detonation runs can load and replay a matching stored start catalog. Uncapped staged Detonation prefers stock partitions when enough choices exist and prioritizes common recoil-changing paths in Max and Balanced. Oversubscribed Operations searches can split further when optics are the primary partition axis, prioritizing partitions with more downstream mount choices. Score-first ordering applies to uncapped priced Max. Inline Detonation Max uses the larger fixed cache, while Node workers continue to draw from the existing shared dynamic allowance.

Reduced staged parity, the 207-case native catalog oracle and worker parity passed. The partition sweep exercised stock selection on 42 Detonation cases and extended scheduling on eight optics-primary Operations cases. Full proof speed under the shared policy remains unmeasured. [Partition plans](../../.scratch/detonation-solve-followup/global-partition-plans.json), [native parity](../../.scratch/detonation-solve-followup/global-staged-parity.json), [worker parity](../../.scratch/detonation-solve-followup/global-workers-parity.json).

### M16A4 halt and Burst Max proof profile

M16A4 was skipped in the new Detonation sweep on request. The last log showed 0/32 Max partitions closed at 482 seconds, 7,608,680 visited mount nodes, 112 complete scores, and incumbent loss 36.86354, first logged at 61 seconds. The remaining worker processes continued and AUG took the open slot. The M16A4 solver used the one-trigger Burst pattern, and the continuous Auto WebGPU starter skipped it. [Skip record](../../.scratch/detonation-global-sweep/skipped.json) and [monitor](http://127.0.0.1:8776).

A 15-second two-worker frozen snapshot profile had 64,837 nodes and 347 mount cuts. Its 119,586 mount bound calls hit the cache about 92.5% of the time with no evictions. The bound and Boolean mount checks dominated worker self-time. Downstream, 4,377 of 4,383 layouts failed the root loss bound. Production captures finite joint kick tables for continuous timed charts only, so the Burst mount bound misses a contribution that is available at the tune-aware layout root. A fixed-cutoff, 25,000-node scratch probe enabling this capture for Burst raised mount cuts from 6,070 to 20,530 and reduced layout visits from 386 to 61, while the segment took 8.62 versus 2.90 seconds and neither partition closed. The root loss floor was unchanged at 3.24. The prototype remains outside production. The runs used the same partition and incumbent but reach different portions of the search. [Profiles and counterfactual](../../.scratch/detonation-global-sweep/m16a4-investigation).

### M16A4 direct kick-bound closure test

A scratch variant uses the existing source-audited V8 norm enclosure on the mount bound's Burst recoil factor intervals. It uses the frozen sweep catalog and original partitions, stock budget, and fixed incumbent loss 36.86354. Both variants ran under the audited Windows Node `--jitless` configuration. A reduced native oracle matched 190 tune evaluations across six layouts. In the 40-second partition 23 comparison, the root floor rose from 2.49 to 7.34, mount cuts rose from 5,430 to 8,594, and resolved layouts fell from 289 to zero. The baseline visited 20,880 nodes and the variant visited 10,278 nodes. Neither exhausted the partition. The variant left partition 0 open after 30 seconds with 10,491 mount cuts and 48 layouts. No production solver changes were made. [Probe and oracle artifacts](../../.scratch/detonation-global-sweep/m16a4-investigation).

### M16A4 joint barrel and muzzle bound probe

The scratch experiment conditions on the feasible explicit choices at barrel slot 2 and muzzle slot 38, including the default choices. It keeps each conditioned recoil bound separate and takes the minimum across them. The prototype runs at the partition root and on selected shallow losing branches. It passed the same reduced exhaustive fixture covering six layouts and 190 tuning evaluations.

With the original partition plan, full budget, source-audited runtime and unchanged incumbent loss 36.86354, the joint bound raised the partition root loss floor from 7.345 to 14.863 on partition 23 and from 8.562 to 14.817 on partition 0, relative to the factored kick test. It directly pruned 424 and 183 branches respectively. Neither partition exhausted within its 40- or 30-second limit. The probe changes stayed in scratch. [Profiles, probe scripts and parity](../../.scratch/detonation-global-sweep/m16a4-investigation).

### M16A4 equivalent layout rejection probe

The frozen partition 0 prefix at loss cutoff 36.86354 visited 95,000 mount nodes and resolved 5,480 layouts. The exact layout loss-program key identified 315 distinct programs and 5,165 repeat strict rejections. A scratch cache reused all those rejections, passing the six-layout, 190-evaluation reduced oracle. The cache key was generated after layout preparation and took 4.27 seconds in the cache run. The same prefix took 36.15 seconds with reuse and 30.91 seconds in the uninstrumented baseline, during the continuing sweep. Both remained open. The bounded, contended timings do not establish a full-proof effect. The reuse rate supports testing an earlier key that can bypass layout preparation. The late-key cache remains outside production. [Probe artifacts](../../.scratch/detonation-global-sweep/m16a4-investigation).

### M16A4 early rejection reuse probe

An early key made from equivalent raw leaf effects found no matches in the first 50,000 nodes of partition 0. Differences among layouts with the same exact loss program clustered in slots 5, 5/44, 4/19 and 4/20. The second scratch key omits proven neutral capacity, reload, Handling and zero-effect writes for the tested one-trigger scorer. It keys resolved mounts before building layout calibration bounds. Cached hits reuse only strict Max loss rejections at an equal or tighter cutoff.

At an identical 50,000-node prefix and loss cutoff 36.86354, the second key reused 1,685 of 2,052 rejections and prepared only 367 layouts. The audit independently recomputed the full loss key and strict rejection for every hit. Key generation took 48 ms. End-to-end prefix time was 11.28 seconds versus the uncached 14.10 seconds during the concurrent sweep. The reduced native oracle matched Max, Min and Balanced across 90 layouts and 4,218 tuning evaluations. Partition 0 stayed open at the node cap, and the change remains in scratch. [Baselines, audit and reduced oracle](../../.scratch/detonation-global-sweep/m16a4-investigation).

### Earlier unlimited full arsenal sweep

The sweep is halted at the user's request. On explicit resume, continue the same 204-case plan in catalog order, running Detonation (`bd`), Operations (`sol`) and Warfare (`mp`) serially for each weapon. Exclude Compound Bow (`18150000001`). The original run used the frozen solver and catalog under `.scratch/arsenal-unlimited-batch-01/source`, eight workers, and 32 requested partitions. Detonation uses the weapon's own cap, Operations uses the gate's default budget of 300,000, and Warfare is unpriced.

| Case | Recorded result |
|---|---|
| M4A1 Detonation | Certified in 692.57 s |
| M4A1 Operations | Certified in 1,921.49 s, the first 20-minute overrun |
| M4A1 Warfare | Halted during Max. Restart this case from the beginning. |

The [status manifest](../../.scratch/arsenal-unlimited/status.json) records the two certificates and the first overrun. Keep both completed JSON reports, the manifest, and the [progress log](../../.scratch/arsenal-unlimited/progress.log). There are 202 cases left. The interrupted search has no saved solver state.

Before restarting the batch, add resume handling to the [local sweep runner](../../.scratch/arsenal-unlimited/run.py). It currently starts with empty results and opens case output files for writing. Initialize from the halted manifest, retain the existing overrun history, skip certified weapon/mode pairs, and save each new result and overrun as it happens. Preserve prior output and use fresh files for the restarted Warfare attempt. Check that the old runner and solver PIDs are gone before launch. If moving machines, copy the manifest, certificates and frozen snapshot together so the resumed cases use the same inputs.

Each case uses `--seconds=0`. Count a case when it first reaches 1,200 seconds. Let the first two such cases run to completion. At the third, terminate the active solver and end the sweep, preserving completed reports and recording the canceled case. With one overrun already recorded, the **second new overrun** triggers cancellation. Verify the resume and stop behavior with a short process test before launching the long run.

The next pending case uses this command from the frozen snapshot. The batch runner applies the overrun rule around this command.

```powershell
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --require-certificates --weapon=18010000001 --mode=mp --seconds=0 --workers=8 --partitions=32
```

### Earlier five-minute release checks

- The [tuned CI-19 Detonation case](../../data/optimizer_validation/catalog_handoff_20261121/ci19-release-gate-request.json) certified Max at 940 points, Min at 560 and Balanced at 640 in 159.64 seconds. [Strict report](../../data/optimizer_validation/catalog_handoff_20261121/ci19-strict-finite-kick.json)
- Unrestricted M4A1 Detonation at 800 points hit 300 seconds with all four Max partitions still open in the earlier fail-fast gate. With eight workers and 32 partitions, the updated solver found the eventual certified Max within five minutes and completed all proofs in the unlimited run. [Earlier gate report](../../data/optimizer_validation/catalog_handoff_20261121/catalog-release-gate-final.json) · [Updated proof](../../.scratch/solver-core-scaling/m4a1-three-kick/full-unlimited.json)
- The reduced native oracle covered 207 weapon and mode pairs, and the short full-budget smoke covered 138 priced cases. Full-budget catalog certification and rollout remain open. [Native oracle](../../data/optimizer_validation/catalog_handoff_20261121/catalog-exact-final-new-native.json) · [Smoke report](../../data/optimizer_validation/catalog_handoff_20261121/catalog-exact-full-budget-smoke.json)

Run these after building the static preview to repeat the five-minute M4A1 and tuned CI-19 checks.

```powershell
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --require-certificates --weapon=18010000001 --mode=bd
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --require-certificates --weapon=18010000038 --mode=bd --request-overrides=data/optimizer_validation/catalog_handoff_20261121/ci19-release-gate-request.json
```

The validation files linked here travel with the source branch. Older backlog links into `.scratch/` and `.scratch-archive/` refer to artifacts on the original machine.

The raw partial-state census and three full exact-DAG survivor exports remain local. The study documents and compact validation summaries are included.
