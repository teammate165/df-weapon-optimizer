# AS Val Detonation proof stall

## Certified follow-up

The audited Windows x64 Node v24.18.0 run with only `--jitless` closed all 32 Max partitions, completed Min and Balanced, and replayed all winners through the native calculator in 223.83 seconds. It started from the saved 600-point witness and certified a better Max at 720 points and loss 48.26063491341081. Partition 22 took 177.42 seconds from dispatch and was last to close. It visited 859,084 mount nodes, resolved 56,976 layouts and made 1,644 full evaluations. [Certificate](../../../.scratch/detonation-handoff-replay/asval.json) · [Partition log](../../../.scratch/detonation-handoff-replay/asval.log)

Matched 65-second replays at the saved loss of 48.7030157566859 used the same runtime and mount restrictions. With the audited enclosure, partition 0 closed in 4.84 seconds at a root loss floor of 23.8729 without resolving a layout. Partition 31 closed in 39.46 seconds with a root loss floor of 21.1009 and 10,166 layouts. With the enclosure disabled, both remained open with zero root floors and resolved 26,034 and 34,351 layouts, respectively. The runtime guard remains in effect. [Partition 0 audited](../../../.scratch/detonation-handoff-replay/asval-0-audited.jsonl) · [Partition 0 portable](../../../.scratch/detonation-handoff-replay/asval-0-portable.jsonl) · [Partition 31 audited](../../../.scratch/detonation-handoff-replay/asval-31-audited.jsonl) · [Partition 31 portable](../../../.scratch/detonation-handoff-replay/asval-31-portable.jsonl)

## Max partition 22 barrel split

We replayed stock `13040000110` with the certified Max witness and the audited Node v24.18.0 runtime. The split covered all slot-2 choices in the staged plan. All four replays closed and agreed on the native-replayed winner at loss 48.26063491341081, Handling 128.23363721486706, and 720 points. [Replay](../../../.scratch/detonation-handoff-replay/asval-barrel-replay.mjs) · [Comparison check](../../../.scratch/detonation-handoff-replay/verify-asval-barrel.mjs)

| Job | Wall time | Mount nodes | Root loss floor |
| --- | ---: | ---: | ---: |
| Intact stock | 210.02 s | 791,618 | 19.2459 |
| Default barrel | 4.97 s | 53,261 | 34.9519 |
| Barrel `13020000410` | 40.31 s | 143,886 | 20.6146 |
| Single/Burst barrel `13020000561` | 148.08 s | 594,480 | 19.3197 |

The longest child was 29.5% faster than the intact job in the overlapping replay. The three children together visited nine more mount nodes and matched all 51,696 layouts and 1,616 full evaluations. This supports splitting to distribute work in this stock partition. A matched whole-weapon worker-pool comparison remains open. [Intact](../../../.scratch/detonation-handoff-replay/asval-p22-intact.jsonl) · [Default](../../../.scratch/detonation-handoff-replay/asval-p22-barrel-null.jsonl) · [Barrel 13020000410](../../../.scratch/detonation-handoff-replay/asval-p22-barrel-13020000410.jsonl) · [Single/Burst](../../../.scratch/detonation-handoff-replay/asval-p22-barrel-13020000561.jsonl)

## Coordinate passes comparison

At the full Detonation cap, the stock start, slot-2-first traversal, and stock start plus three barrel-locked searches produced identical loss, Handling and cost at 6, 12 and 20 passes. The additional searches shared the evaluated frontier. All outputs replayed through the native calculator.

| Variant | Full evaluations at each pass setting |
| --- | ---: |
| Current order | 25,642 |
| Barrel first | 26,345 |
| Three additional barrel-locked starts | 42,841 |

Max used the Single/Burst barrel and reached loss 48.99894116169796 at 640 points. Balanced reached 51.51563159729411 at 400 points and Min reached 66.45421731630354 at 180 points. The Coordinate Max held a higher loss than the certified 720-point Max. Keep the current Coordinate traversal based on this comparison. [Harness](../../../.scratch/detonation-handoff-replay/asval-coordinate.mjs) · [Standard baseline](../../../.scratch/detonation-handoff-replay/coordinate-baseline-12.jsonl) · [Barrel first](../../../.scratch/detonation-handoff-replay/coordinate-barrelFirst-12.jsonl) · [Barrel starts](../../../.scratch/detonation-handoff-replay/coordinate-multistart-12.jsonl)

## Earlier attempts

The repaired unlimited retry was stopped at the user's request. Its last logged Max snapshot showed 8/32 closed partitions at 3,788 seconds, 235,554,971 mount nodes, and 8,057 full scores. The incumbent loss was 48.7030157566859. The firing-mode crash did not recur in this run. [Skip record](../../../.scratch/as-val-detonation-retry/skipped.json) · [Max log](../../../.scratch/as-val-detonation-retry/18010000037-bd-1.log)

## Why the proof stayed open

The mixed-mode fix uses a common recoil-multiplier norm for stock Auto and the alternate Single/Burst barrel. The portable proof has no positive lower bound for a varying `Math.hypot` input pair. By design it returns zero unless the pair is fixed or the runtime supplies an audited norm enclosure. The normal Node retry did not qualify for that enclosure. Later layout-level proofs could still reject, but required resolving the mount first. [Branch norm](../../../tools/branch_score_bounds.mjs) · [Runtime guard](../../optimization/v8-norm-floor.mjs)

In six-second normal-runtime runs at the final logged cutoff, Max partitions 0 and 31 resolved 13,591 and 13,556 layouts, respectively. Their mount root loss floors were zero. They made 1,282 and 51 mount cuts, while the repeated loss-program cache stopped 10,533 and 13,536 layouts after setup. Full scoring was sparse.

## Isolated runtime comparison

These replays used the same frozen solver, full Detonation budget and final logged cutoff, under the same audited Windows x64 Node runtime with `--jitless`. The only switch was whether the existing audited norm enclosure was supplied to the solver.

| Max partition | Root loss floor without → with | Layouts without → with | Mount cuts without → with | Closed with |
| --- | ---: | ---: | ---: | --- |
| 0 | 0 → 23.87 | 3,106 → 0 | 696 → 27,736 | 4.83 s |
| 31 | 0 → 21.10 | 2,860 → 0 | 9 → 27,738 | Open at 6 s |

The no-floor runs both stayed open. A 25-second audited run of partition 31 still stayed open. It made 80,598 mount cuts and resolved 4,708 layouts after the initially layout-free prefix. [Longer replay](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/asval-audited-norm-p31-longer.json) The reduced staged oracle also passed under the audited runtime. These runs isolate one concrete source of wasted proof work. Full-weapon and Balanced closure are still unmeasured. Keep the runtime identity guard. A later bounded multi-partition validation should compare same-request closure and native replay before scheduling another unlimited run. [Without floor](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/asval-jitless-without-floor.json) · [With floor](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/asval-audited-norm-probe.json) · [Reduced oracle](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/asval-jitless-reduced-oracle.json)

## Initial experiments for the other slow groups

The six-second samples used the latest frozen sweep, each recorded certified cutoff and the corresponding original phase. They establish where to focus next. [Replay](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-initial-probes.mjs) · [Raw counters](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-initial-probes.json)

- **Repeated layout rejection, SVD / PTR-32 / G3.** SVD Max partition 0 resolved 8,803 layouts, all rejected at their root, with one full evaluation overall. The same root cuts disappeared when the diagnostic zeroed kick. An earlier exact rejection key must preserve kick inputs as well as pattern and camera. First audit matches on the same traversal prefix.
- **Mount-heavy group.** M4A1 Max partition 20 resolved zero layouts. The PSG-1 signature-table prototype visited 141,394 nodes versus 143,959 for baseline in one timed sample. This does not reproduce the PSG-1 speedup. Prioritize splitting this heavy stock/optic partition, then compare the worker tail and cache locality on disjoint validated subtrees.
- **M16A4 Balanced.** Partition 2 visited 207,667 nodes, reached 306 layouts and made no full evaluations in baseline. With the signature table it visited 224,998 nodes and reached the same 306 layouts. This is one short pair. Preserve the certified endpoints and compare time to close with a cheaper price/merit rejection before Boolean feasibility.

The [slow-group fix plan](history.md) adds runnable fixed-witness fixtures and acceptance criteria for each group.

A four-partition audited sample replicated closure of partition 0 and kept partitions 8, 16 and 31 open at six seconds. The root lower losses were 23.87, 21.59, 20.85 and 21.10. No layout was resolved in those four prefixes. The unlimited AS Val solve remains stopped. [Additional probes](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/asval-audited-norm-four.json)


## Bounded rerun validation

The audited runtime closed five of eight sampled partitions within 15 seconds at the stopped solve's logged cutoff. A separate staged, full-budget run allowed 75 seconds on four workers. It closed 16 of 32 Max partitions and returned the same Max loss, 48.7030157566859, at 600 points. The native checker replayed that build and the price alternatives. This gives the next solve a reproducible starting witness. [Eight-partition status](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/status.json) ? [Replayed witness and phase report](../../../.scratch/as-val-detonation-retry/bounded-audited-75s.json)

At that witness, an extra replay closed partition 8 in 9.69 s. Partition 31 was still open at 60 seconds, with 82,623 mount cuts and 9,845 resolved layouts. Start a targeted retry on the frozen repaired source with the native-audited Windows x64 Node version, only `--jitless`, and the saved witness replay. This evidence supports retrying, while the long tail and the later phases may still take substantial time. The unlimited AS Val run remains stopped pending the rerun decision. [Partition 8](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/asval-witness-p8.json) ? [Partition 31](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/asval-witness-p31.json)
