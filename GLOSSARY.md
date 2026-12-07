# Glossary

## Detonation

The game mode with fixed item costs and a weapon-tier-dependent attachment budget.
Aliases: blasting, demolition, Black Tide demolition.
Use **Detonation** in project documentation.

## Operations

The game mode whose items are priced in its own market currency.
Aliases: firefight, Firefight.
Use **Operations** in project documentation.

## Search methods

### Coordinate passes

The default Workshop search method (`search_method: "coordinate_passes"`, `tools/pass_optimizer.mjs`). Starting from locks and a calibrated seed, it revisits each unlocked slot, tries removal and compatible replacements, sweeps tuning, and repeats until a pass stops improving or hits the Quick/Standard/Thorough limit of 6/12/20 passes. Results are best found, not certified.

### Exact ordinary

The staged exact Workshop search method (`exact_ordinary_staged`, `tools/exact_ordinary.mjs`) for Lowest Recoil. It proves Max first, then Min using Max's exact score, then Balanced inside the certified price window, across disjoint partitions run by workers. "Ordinary" refers to the grouped ordinary attachment domain it searches; the exact origin of the term is not documented (uncertain).

### Accelerated solver

A planned local-only rebuild of Exact ordinary for this machine's CPU cores and GPU, aimed at the fastest certified proof time. It answers the same Lowest Recoil question as Exact ordinary; it does not run in the browser. Being charted in `.scratch/solver-rebuild/map.md` (not yet built).

### Anytime

Retired 2026-12-06. The bounded top-K heuristic search, archived in `tools/archive/anytime_optimizer.mjs`. Requests without a search method, including `tools/generate_builds.py`, now run Coordinate passes; old saved builds that name `anytime` load as Coordinate passes. [Archived guide](docs/archive/anytime_optimizer.md)

## Results and proofs

### Max / Balanced / Min (build variants)

The three published builds. **Max** (Maximum Performance) maximizes modeled score within the budget. **Min** (Minimum Acceptable) is the cheapest build reaching 60% of Max's modeled improvement over stock. **Balanced** costs strictly between Min and Max and improves strictly on Min, maximizing gain above the line between the two endpoints. Warfare is unpriced and returns Max only.

### Certificate vs Best found

A **certificate** is a completed exact proof that no legal build in the declared domain beats the returned one for that variant, with the witness replayed natively. **Best found** labels a feasible, replayed build without such a proof (heuristic search, timeout or an open partition).

### Incumbent

The best feasible build found so far in a search phase. Its score or price is the cutoff that bounds prune against; workers share phase-specific incumbents, and a saved witness can seed a rerun.

### Partition

A disjoint piece of the legal attachment domain, identified by attachment restrictions (slot path, permitted item IDs, implicit default choice). Exact ordinary splits each phase into partitions (32 requested by default in sweeps) whose union is exactly the parent domain; a phase is certified only when every partition closes. See [problem definition](docs/optimization/problem_definition.md#exact-search-partition-identity).

### Mount node

One visited state in the exact solver's traversal of the legal mount graph (a partial attachment assignment). Progress reports count mount nodes and mount-bound cuts separately from resolved layouts and full tuned scores.

### Native replay

Re-evaluating a returned build through the pinned native DFTTK builder model and calculator to confirm its legality, cost and objective values before publishing or applying it.

## Validation and tooling

### Oracle (207-case native oracle)

`tests/exact_ordinary_native_oracle.mjs`, which compares exact-solver results against exhaustive native evaluation on reduced fixtures. Its catalog run covers 207 reduced weapon/mode cases (presumably 69 weapons × 3 modes; inferred from the count); "207 catalog cases passed" refers to this check.

### Sweep

A catalog-wide batch run of Exact ordinary per weapon and mode (usually Detonation at full cap), with native replay of every witness and frozen source/data snapshots. Status and history are in [sweeps](docs/sweeps/README.md).

### Hardware acceleration

The Workshop checkbox (default on) that ranks starting builds on the GPU through WebGPU before the CPU proof ("WebGPU starts"; `DF_GPU_STARTS=1` in Node). CPU workers re-score the shortlist and produce the proof, and take over if WebGPU is unavailable.
