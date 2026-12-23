# Sweeps

A sweep runs the exact solver over many weapons and replays every certified build natively. Run one with the `arsenal-sweep` skill. Raw manifests and logs live in `.scratch/` and are local evidence.

- [Rust solver stall log](rust_profile_stalls.md): every stall found, its cause and its fix
- [Sweeps of the retired Node solver](../archive/sweeps/node_sweeps.md) and [their history](../archive/sweeps/history.md)

**Older certificates answer older questions.** Lowest Recoil has scored the [perceived recoil score](../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21) since 2026-12-21, so only the Operations sweep below gives current answers. Earlier ones still record solver behaviour and timing.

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
