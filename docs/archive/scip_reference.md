# SCIP reference optimizer and exhaustive staged screening

Archived 2026-12-02: superseded by Exact ordinary / Coordinate passes; SCIP retired 2026-11-16. `tools/scip_mount_model.mjs` remains the live mount compiler ([problem definition](../optimization/problem_definition.md#current-implementation)).

Historical/reference path: production Generate switched away from `generateSCIP` and exhaustive percentage screening on 2026-11-16 (now using Anytime and Exact ordinary / Coordinate passes). Both `generateSCIP` in [`tools/archive/scip_optimizer.mjs`](../../tools/archive/scip_optimizer.mjs) and [`tools/exhaustive_attachment_gate.mjs`](../../tools/exhaustive_attachment_gate.mjs) remain available as reference implementations and inform the open PySCIPOpt backlog item in [TODO](../../TODO.md).

## Reference search contract (`generateSCIP`)

Updated 2026-11-18 to **top 0.5%** (`ceil(N/200)`) at both screening stages, using strict total-order ranking (`tools/screening_rank.mjs`: floor shortfall, exact lexicographic objectives, cost, canonical code-unit signature order). Historical validation below used its original 5% policy.

1. **Ordinary screen:** Count all legal ordinary attachment configurations (unlocked patches/lasers excluded; locked tactical parts retained). Rank at default calibration and retain `ceil(N/200)` configurations.
2. **Tactical screen:** For each retained ordinary base, count and rank legal patch/laser completions (grip socket 30, directional sockets 32–35) at default calibration, enforcing minimum stat floors before ranking, and retain `ceil(N/200)` per base.
3. **SCIP calibration model:** Build a linear mixed-integer SCIP 10.0.2 model (`scip_mount_model.mjs`, `scip_stat_model.mjs`, `scip_objective_model.mjs`) limited to surviving complete configurations via sparse one-hot membership, preventing recombination into unscreened builds.

## Model encoding and source contract

- `scip_mount_model.mjs` models every supported selectable attachment at recursively available sockets, preserving defaults/forced rules, provider visibility, occupancy, parent dependencies, conflicts, fixed selections, mode eligibility, laser policy, required optics, and priced budgets.
- `scip_stat_model.mjs` encodes source effect ordering, strongest tactical effects, additive main stats, detailed multiplicative effects, and discrete calibration notches. Main-stat response curves use exact finite lookups across their source domain (including above 100).
- `scip_objective_model.mjs` models the fixed source chart window, five-decimal source coordinates, fire-timing regimes, horizontal speed tiers, and Euclidean camera/kick supporting cuts with iterative refinement. Returned incumbents are recalculated via the preserved source calculator; chart-rounding discrepancies add conditional cuts. It does not invoke the WASM interval-arithmetic path rejected in the earlier [feasibility trial](scip_wasm_feasibility.md).
- `data/solver_starts/` supplies optional primal hints (admitted only when their full configuration survives both screens).

## Time limits, tolerances, and claims

- Wait behavior: both exhaustive screens finish before the calibration timer starts; an interrupted or cancelled screen produces no claimed exact gate.
- `global_optimality` remains `false`: default-tuned attachment screening can discard the globally best calibrated build, and model accuracy is separate from actual client fidelity.
- Numerical tolerances: linear solver feasibility tolerance `1e-9`; incumbent source-field comparisons `1e-7`.

## Runtime supply

`vendor/scip-7e68f9ca/` includes the pinned single-threaded WASM loader, 6.4 MB WASM binary, upstream version, provenance, and third-party license notices (`python tools/archive/fetch_scip_runtime.py` verifies downloads).

## Historical validation

- **Pre-screening unrestricted SCIP (2026-11-16):** All 69 default mount graphs, 207 weapon/mode default stat encodings, 20 equipped/calibrated witnesses, 10 chart/objective witnesses, and 138 weapon/preset integration checks passed. [`data/optimizer_validation/scip_20261116.json`](../../data/optimizer_validation/scip_20261116.json)
- **Staged screening (5% baseline, 2026-11-16):** Independent G18 Cartesian enumeration matched (582 Detonation, 3,360 Operations/Warfare); 5 weapons at 20-point cap (21/24/51/21/9) and 138 small-budget matrix searches passed. [`exhaustive_staged_20261116.json`](../../data/optimizer_validation/exhaustive_staged_20261116.json)
- **Reference tests:** `node tests/exhaustive_attachment_gate.mjs`, `node tests/archive/scip_model.mjs`, `node tests/archive/scip_engine.mjs`, `python -m unittest discover -s tests -p test_exhaustive_stream.py`, `node tests/archive/scip_browser.cjs`.
