# Solver performance: standards and workflow

How to make the Rust solver faster without weakening its proofs. To test an idea, follow the [`solver-experiment` skill](../../.claude/skills/solver-experiment/SKILL.md); to find out why a case is slow, the [`diagnose-rust-stall` skill](../../.claude/skills/diagnose-rust-stall/SKILL.md). Results so far: [CPU speed](rust_cpu_speed.md), [GPU stages](rust_gpu_stages.md), [stall log](../sweeps/rust_profile_stalls.md). Measurements of the retired Node solver: [archive](../archive/node_solver_performance.md).

## Standards

1. **Classify every change.** A *performance* change leaves bounds, states and scores bit-identical. A *pruning* change alters what is cut: it needs a soundness argument in [pruning_proofs.md](pruning_proofs.md), the oracle and native replay. Keep the two in separate changes.
2. **Every bound earns its place.** Measure its cuts per millisecond on the cases it targets, and check that the other cases do not slow down.
3. **Every fallback is counted.** A bound that fails only weakens pruning, so the one symptom is a slower search.
4. **Rules come from the data,** never from a weapon or slot id.
5. **Count before optimizing.** A high cache hit rate at high cost points to building the key; many distinct inputs point to the computation itself.

## Regression set

`data/rust_benchmarks.json` holds the cases and `node tools/verify_rust.mjs` gates every one against the standing baseline. Use it for solver changes; run a full sweep only when asked. The weapons that have caused the most trouble:

| Weapon | Why it is in the set |
| --- | --- |
| M4A1 `18010000001` | many patch options; tight and two-sided stat limits |
| CI-19 `18010000038` | six-slot handguard panels |
| QJB 201 `18040000004` | machine gun with patches and its own firing schedule |
| MP5 `18020000001` | short control case |

## Core use on Windows

Windows 11 moves a windowless background process onto the efficiency cores about 3 s after it starts, at roughly half the speed per core. The Rust solver opts out of that itself (`main.rs`). For any other long process, CPU time overstates throughput, so compare wall times from sequential runs. [Measurements](../archive/node_solver_performance.md#core-use-2026-12-04)
