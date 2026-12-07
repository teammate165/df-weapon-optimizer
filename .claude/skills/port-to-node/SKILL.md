---
name: port-to-node
description: Port a proven Accelerated (Rust) solver win, such as a bound, pin or pruning rule, to the live Node Exact ordinary solver. Use when the user says "port X to Node", "bring the Accelerated fix to the live solver", when a TODO.md item asks for a port, or when a solver-experiment verdict says "port: yes".
---

# Port an Accelerated win to Node

The Accelerated solver (`solver/`) is the research testbed and the certification reference; the Node solver (`tools/exact_ordinary*.mjs`) runs the Workshop and the live site. A port carries one proven idea across and is measured on the Node side. Accelerated certificates are the answer key: a Node proof that disagrees with them is wrong.

## Steps

1. **Pin down the idea.** Read its section in `docs/optimization/pruning_proofs.md` and the Rust change (`git log -p -- solver/accelerated/src/<file>`). Write down in two lines what the rule assumes, and when it switches off. Done when the claim and its scope fit in those two lines.
2. **Find the counterpart.** Rust and Node split the work differently:

   | Rust | Node |
   |---|---|
   | `boxeval.rs` box bound (chart, trigger, kick, camera) | `tools/scoring_bounds.mjs`, `tools/branch_score_bounds.mjs` |
   | `bound.rs` slot tables, pins, loss-free items | `tools/exact_ordinary_mount_bounds.mjs`, `tools/exact_ordinary_bounds.mjs` |
   | `search.rs` frontier, ties, phases | `tools/exact_ordinary_phase.mjs`, `tools/exact_ordinary_partitions.mjs` |
   | `stats.rs` limits and floors | `tools/detailed_stat_values.mjs`, `tools/exact_ordinary_bounds.mjs` preflight |
   | `tune.rs` best tuning | `tools/exact_ordinary_subtrees.mjs`, `tools/exact_ordinary_patch_packages.mjs` |

   Read the Node code first: it may already have the rule, or have it in another form. Done when you can say "Node lacks it", "Node has it", or "Node has a weaker form", naming the file and line.
3. **Show the gap before porting.** Run the case that motivated the Rust change on both solvers: `node tools/prove_weapon.mjs --weapon <id> --data <export>/data --out node.json --progress node.progress`, and the same with `--solver accelerated --out accel.json`. Then `node tools/compare_proofs.mjs node.json accel.json`. Read the Node proof's progress with `node tools/proof_digest.mjs node.progress`. Cap long Node runs with `--seconds`: the measure is time to close or the gap at the cap, not a finished proof. Done when the Node cost is measured (for example "AKM Detonation Max 29 min").
4. **Port.** Answer the [soundness checklist](../../../docs/optimization/pruning_proofs.md#checklist-for-a-new-bound-pin-or-pruning-rule) for the Node code; Node's partitions and caches have their own inputs and keys. A module the solver imports must run in both hosts, and a new module must join the `modules` list in `tools/build_github_pages.py` (see `.claude/reference/architecture.md`). Keep Coordinate passes and preflight consistent with the new rule. Done when the port builds and its section in `pruning_proofs.md` names the Node code.
5. **Gate.**
   - `python tools/run_tests.py --data <export>/data`: includes the native oracle's brute-force fixtures.
   - `node tools/compare_proofs.mjs` of the new Node proof against the Accelerated one, on the motivating case and one control case. The certificates must match. A Node certificate that differs from the Accelerated one is a bug in the port.
   - The time to close on the regression set (`docs/optimization/solver_performance.md`, step 7), before and after, under the same load.

   Done when the certificates match and the motivating case closes faster.
6. **Record.** A row in `solver_performance.md` "Changes and measured effect", and close the TODO.md port item. A port reaches the live site only through `deploy-live`, on "push to live". Done when the item is closed with numbers.

## Report

Lead with one line: "Ported the ADS profile hull to Node: AKM Detonation Max 29 min → N min; certificates match Accelerated". Then the before/after table, and whether a release is needed.
