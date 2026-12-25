# Sweeps

A sweep runs the exact solver over many weapons and replays every certified build natively. Run one with the `arsenal-sweep` skill. Raw manifests and logs live in `.scratch/` and are local evidence.

- [Rust solver stall log](rust_profile_stalls.md): every stall found, its cause and its fix
- [Sweeps of the retired Node solver](../archive/sweeps/node_sweeps.md) and [their history](../archive/sweeps/history.md)

**Older certificates answer older questions.** Lowest Recoil has scored the [perceived recoil score](../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21) since 2026-12-21, without the [steeper kick above 0.5](../optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24) of `perceived-v4` since 2026-12-26 (`perceived-v5`). No sweep below has been rerun under it. They still record solver behaviour and timing.

## Recoil ceiling with timing parts (2026-12-24)

`.scratch/lowest-ceiling/all`: Rust solver, Lowest Recoil 60/25/15, Max only, all three modes, Operations without a budget, Compound Bow excluded. One solve per stock weapon and per set of parts that change its fire timing ([results](../research/2026-12-24-weapon-recoil-ceiling.md)).

| Planned | Certified | Failed/open | Skipped |
| --- | --- | --- | --- |
| 357 | 357 | 0 | 0 |

- **Slow solves:** 9 were open at 15 s. Slowest, with other solves running: QCQ171 with the Rapid Bolt (Operations 517 s, Warfare 135 s, Detonation 58 s) and QJB201 with the Rapid Gas Block in Warfare (236 s).
- **Dropped lock:** the solver certified an M249 build without its locked, Detonation-hidden Chainsaw Kit ([TODO](../../TODO.md)). That entry was removed.

## Operations sweep on the new list (2026-12-25)

115 of 115 entries certified, all passed the Coordinate cross-check; about 1 min 40 s, slowest 0.2 min (.357 Revolver). Score `perceived-v4` with [kick fade](../optimization/recoil_generator.md#kick-fade-2026-12-25), uncommitted tree.

- **The list** (`tools/sweep_cases.mjs`): the entries of the [base weapon tables](../research/2026-12-24-weapon-base-perceived-recoil.md), each stock weapon plus each set of its own fire-rate parts, locked. All other fire-rate parts are forbidden, so the Silent Suppressor never decides a case.
- **Budgets** include the weapon: 500,000, or 1,000,000 or 1,500,000 where less than 200,000 would be left for the free parts. With 300,000 for parts, 46 of 108 best builds spent at least 290,000. Five HVK kit entries (ASh-12, M249, three QJB201) had no Operations price and were left out; at a placeholder of 40,000 (user) they certify too, which makes 120 entries.
- **Cross-check fix:** Coordinate passes fills accessory sockets, which certified searches leave empty unless locked; on the M82 that beat the certificate (23.6 against 25.0, with the Colossus Stabilizer). The check now compares builds without them.

## Operations sweep: Max and alternates (2026-12-22)

`.scratch/operations-alternates-20261222-142509`: Rust solver, Lowest Recoil 60/25/15, 500,000 total budget with the weapon, 60 s search limit, 4 cases at once with 6 threads each, Compound Bow included.

| Planned | Certified | Failed/open | Skipped | Cross-check |
| --- | --- | --- | --- | --- |
| 68 | 68 | 0 | 0 | 68 passed |

- **Results per weapon:** Max and two alternates on 66; Max alone on SV-98 and QSZ-92G (no other build differs in 3 main parts).
- **Solve time:** median 0.25 s, 58 under 1 s, 66 under 10 s. Slowest: .357 Revolver 48.3 s, M700 22.2 s, CAR-15 2.7 s.
- **Score below Max:** Alternate 1 median 0.68 (worst 31.1, 725 Double-Barrel), Alternate 2 median 1.10 (worst 43.1, Desert Eagle).
- **AWM** (838,419 alone) does not fit; at 1,200,000 it certified in 0.3 s with one alternate (score 15.8 against 62.7).

## Rust all-mode sweep (2026-12-07)

`.scratch/arsenal-accel-20261207-012235`: Rust solver, Detonation, Operations and Warfare, Compound Bow excluded, 4 cases at once with 6 threads each, 60 s skip rule (never triggered).

| Planned | Certified | Failed/open | Skipped | Cross-check |
| --- | --- | --- | --- | --- |
| 204 | 204 | 0 | 0 | 204 passed |

- **Wall time:** 62 s of oracle fixtures, then 130 s for all 204 cases. The median solve took 0.95 s and the 90th percentile 3.0 s.
- **Slowest solves:** QJB 201 Detonation 10.6 s, M4A1 Detonation 6.3 s, CAR-15 Operations 5.2 s, K416 Operations 5.2 s, QBZ95-1 Operations 4.7 s.
- **Fixes since the cancelled runs:** see the [stall report](rust_profile_stalls.md).
