# Accelerated solver: GPU stages (milestone 5)

Verdict (2026-12-06): **no GPU stage adopted.** In the current architecture neither the incumbent search nor the frontier-batch filter can beat the CPU solver on the benchmark weapons. The GPU work they could take over is a small share of solve time, and each GPU call costs more than the CPU work it would replace. This follows the spec's adoption rule (spec §6: a stage is adopted only on a measured wall-time win). With no GPU path, certificates are trivially identical with the GPU on or off. Built on branch `solver-m5`.

All measurements: this machine (RTX 3070 Ti on Vulkan, 24 logical CPUs), 50/50 weights with camera 0, 24 threads, Detonation, release build.

## GPU round-trip cost (measured)

`cargo run --release --features gpu --bin gpu_latency` (in `solver/`; the optional `gpu` feature leaves the default binary unchanged). It times a WGSL kernel about the size of one box evaluation: a 20-shot loop per element, with upload, dispatch, copy and mapped readback.

| Batch | 1 thread, µs/call | µs/element |
|---:|---:|---:|
| 64 | 78 | 1.22 |
| 1,024 | 84 | 0.082 |
| 16,384 | 143 | 0.009 |
| 262,144 | 1,560 | 0.006 |

- **Device ceiling:** about 27–30k calls/s in total, whether 4 or 24 threads share the device. With 24 threads each call waits about 0.8–0.9 ms.
- **Device setup:** 0.56 s.

## Incumbent search (stage 1)

- **Ceiling.** Each case was restarted at the root with the final certified rows already known (`.scratch/m5/oracle_seed.mjs` turns a checkpoint into a seeded one).

  | Case | Search, normal | Search, rows known | Nodes, normal | Nodes, rows known |
  |---|---:|---:|---:|---:|
  | AN-94 limited | 23.3 s | 7.8 s | 2,463,197 | 2,456,450 |
  | M4A1 | 1.07 s | 0.84 s | 368,297 | 360,751 |
  | CI-19 | 0.21 s | 0.15 s | 50,773 | 40,384 |
  | QJB 201 | (equal) | (equal) | 9,978,414 | 9,977,011 |

  Only AN-94 limited stands to gain much. Its Max phase drops from 16 s to 1.7 s, and pinned-tuning CPU time from 321 to 85 CPU-s.
- **Why AN-94 limited is slow.** The incumbent is 50.25 at 2 s and reaches the optimum (48.11) only at 8–10 s. Meanwhile all 24 workers sit in pinned tunings of up to 16 s, and the same core was tuned on 4 workers at once. A known incumbent prunes those nodes before they are ever tuned.
- **Things that did not help:**
  - offering pinned-tuning rows as incumbents;
  - re-reading the Max incumbent as the tuning cutoff during a tuning ("live cutoff"). The leftover long tunings prove that limits can't be met below the incumbent's loss, so no cutoff stops them.
- **Proposer probe.** A CPU probe tried greedy and randomized completion by node bound, then coordinate-descent tuning scored exactly (code in `.scratch/m5/incumbent_probe.rs`, local).
  - Greedy completion from the root dead-ends on AN-94 limited and gives 33.9 on M4A1 (optimum 25.5).
  - Randomized completion on one thread reaches 49.71 on AN-94 limited in 3 s; the search itself reaches 48.11 at about 8 s.
  - About 85% of the probe's time is spent completing layouts with CPU node bounds, which the GPU cannot take over. Only the tuning descent is GPU-shaped.
- **Not built:** a GPU stage would only speed up the smaller half of a proposer that already loses to the search.

## Frontier-batch filter (stage 2)

- **Where QJB 201's node bound goes** (CPU-s summed over workers, about 460 in total):
  - table composition (cells plus cost Minkowski): 197;
  - mount-tree visit: 130;
  - legality session: 88;
  - box evaluation: 36, of which the chart is 33.
- **What a GPU filter could save.** It needs the box, which the CPU visit and tables build first, so it can replace only the box evaluation: about 3.6 µs per node, at most about 8% of node time. Expansions bound about 2–27 children each, so a GPU call (76 µs or more) costs more than the evaluation it replaces at any batch size the search produces.
- **AN-94's tuning bounds** are box evaluations too (26M, about 12 µs each). They come in batches of about 100 positions, and each batch depends on the previous one (limit-restricted hulls). 26M bounds would be about 260k calls, at least 8.7 s at the device ceiling, while a known incumbent alone removes about 74% of those bounds.
- **Not built.** Taking over more than box evaluation would mean porting the legality session, the mount-tree visit and the summary tables to WGSL, which is a new design rather than a filter.

## What would move the benchmarks instead (CPU, not GPU)

- QJB 201: speed up table composition and the visit (93% of node time).
- AN-94 limited: an early incumbent (the ceiling above), and a marker so each pinned core is tuned only once at a time.
- Wall times vary between runs on identical inputs. AN-94 limited Max took 16–28 s over runs on the same binary, depending on which long tunings are scheduled first. Compare speed changes on several runs, or on node and bound counts.
