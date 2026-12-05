# Architecture

**One model, two hosts.** The same ES modules in `tools/` run both in Node (local server) and in browser Web Workers (static site). Keep `tools/*.mjs` that the solver imports free of Node-only APIs, or guard them. `tools/build_github_pages.py` copies a hard-coded `modules` list of them into the export's `model/`. A new solver module must be added to that list, or the live site breaks while the local builder still works.

**Calibration runtime.** The stat math is DFTTK's own calculator (`curves.mjs`, `kernel.mjs`, `attributes.mjs`), pinned in `.scratch/calibration-check/` (gitignored, prepared by `tools/prepare_project_runtime.py` / `verify_calibration_reference.py`). Code receives it as `modules = {curves, kernel, calculate}`. Native replay means re-evaluating a returned build through this calculator. The export copies it into `runtime/`.

**Request flow.**
- `builder/app.js` → `deployment.js` picks `local-client.js` (POST `/api/optimize` and `/api/evaluate` to `tools/builder_server.py`) or `static-client.js`.
- The Pages build swaps in `pages-deployment.js`, so the static client runs `static-worker.js` in the browser.
- UI code follows `docs/builder/ui_standards.md`. Use the shared modules in `builder/ui/` (dialogs, popovers, toggle groups, formatting, SVG) and the stat registry `builder/stat-definitions.js`; do not re-implement them.
- The server spawns `node tools/builder_bridge.mjs`. For `search_method` `exact_ordinary(_staged)` it runs `exact_ordinary_node_pool.mjs` (32 partition jobs across `exact_ordinary_thread.mjs` workers, optional WebGPU starts). Otherwise it calls `builder_model.mjs` → `optimizer_engine.mjs` → `pass_optimizer.mjs` (Coordinate passes) or `anytime_optimizer.mjs`.
- Streamed requests are logged to `.scratch/exact-ordinary-tracking/*.jsonl`.

**Data.**
- `tools/builder_server.py` `pack(weapon_id)` / `catalog()` assemble per-weapon packs from the pinned DFTTK snapshot (`tools/sync_dfttk_database.py`, `tools/vendor/delta_gun_tierlist/`) plus SQLite prices and translations.
- Local overlays live there too: parts missing upstream, such as the M250 Monolith Magazine, and compatibility fixes.
- The Pages export serializes the same packs to `data/weapons/<id>.json` + `data/catalog.json`, so any overlay must also hold up in the export.
- Modes: `bd` Detonation, `sol` Operations, `mp` Warfare (unpriced, Max only).

**Exact ordinary (staged).**
- Three phases: prove Max, then Min using Max's score, then Balanced inside the certified price window.
- Each phase is split into partitions, ordered by firing schedule, then cycle time, then combo/slot-adding attachments (`docs/optimization/problem_definition.md#exact-search-partition-identity`).
- Within a partition it walks mounts with bound-based cuts (`exact_ordinary_bounds.mjs`, `exact_ordinary_mount_bounds.mjs`, `branch_score_bounds.mjs`), then scores full candidates.
- Every pruning bound must be sound (`docs/optimization/pruning_proofs.md`). The oracle (`tests/exact_ordinary_native_oracle.mjs`) checks results against exhaustive fixtures, and it is also the engine behind sweeps.

**Misleading names that are live:** `tools/scip_mount_model.mjs` (mount compiler), `tools/scip_linear_model.mjs`, and `docs/optimization/{deterministic-norm,ordered-axis-intervals,chart-fixture-runtime}.mjs` (shipped as `optimization/`, imported by the Exact ordinary solver). The SCIP solver itself is retired, in `tools/archive/`.

**Accelerated solver (Rust, `solver/`).** A local rebuild of Exact ordinary (spec: `.scratch/solver-rebuild/spec.md`, local-only).
- `solver/` is a Cargo workspace (crate `accelerated`): the only place Cargo and crates.io are allowed, with a committed `Cargo.lock`; `target/` is gitignored. It stays out of the Pages export until a deliberate port-back (wasm).
- JS stays the source of truth for data. `tools/accelerated_model.mjs` (dual-host, not yet in the Pages `modules` list) exports one model per weapon and mode, stamped with schema, runtime hash, data version and data hash. `tools/export_accelerated_model.mjs` writes it to `.scratch/accelerated/models/`.
- Rust ports only the arithmetic: fold, curves, fire control, recoil chart, norms and loss, bit-exact with V8 (JS `Math.round`, `Math.hypot` as `sqrt(1 + r*r) * max`, no FMA). `tests/accelerated_scoring.mjs` checks random builds bit for bit against the calculator; run it after changing the runtime, the exporter or Rust scoring.
- `accelerated solve` (milestone 2) answers Exact ordinary's question (the model carries its search policy as constraints): budget-indexed summary tables (`bound.rs`) bound open slots, `boxeval.rs` turns a contribution box into a sound loss/handling lower bound with outward rounding, `search.rs` runs Max, Min, Balanced in turn over one best-first frontier, and `tune.rs` finds each layout's best tuning. A node whose open slots cannot change the loss is pinned to its exact loss. `tools/accelerated_solve.mjs` replays every witness in JS; a result is *certified* only if the search finished and the replay is identical. After changing a bound, run `accelerated solve --check-bound N` (sampled soundness) and the oracle's `--accelerated` fixtures.
- Milestone 3 adds stat limits (`adsTime`, `randomKick`, `springKick`, `gunStability*Rms`; any other limit id, stat floors and pattern caps are refused), Gun Stability RMS (`rms.rs`, V8 `exp` in `exp.rs`), Operations prices (300,000 default budget, quantized price levels) and two reductions in `symmetry.rs` (interchangeable patch slots, equivalent items). Decision order puts the barrel's subtree (root socket 2) right after the barrel (ticket 03 ruling; `--blocks none` turns it off). Proofs: `docs/optimization/pruning_proofs.md`, Accelerated sections. After changing RMS or the exporter, also run `tests/accelerated_exp.mjs --models <model.json,...>`, which checks every reachable `exp` argument.
