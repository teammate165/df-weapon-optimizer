# Architecture: hosts, request flow, stats, UI

Weapon data is in [weapon-data.md](weapon-data.md), the exact solver in [rust-solver.md](rust-solver.md), terms in the [glossary](../../GLOSSARY.md).

## One model, two hosts

The same ES modules in `tools/` run in Node (local server) and in browser Web Workers (static site). Keep every `tools/*.mjs` the site imports free of Node-only APIs, or guard them.

`tools/build_github_pages.py` ships the modules in its hard-coded `modules` list into the export's `model/`. Add a new shipped module there; the pre-commit import check names one you missed.

**Calibration runtime.** The stat math is DFTTK's own calculator (`curves.mjs`, `kernel.mjs`, `attributes.mjs`): saved in `tools/vendor/dfttk_calculator/`, prepared into `.scratch/calibration-check/` by `tools/verify_calibration_reference.py`, copied into the export's `runtime/`. Code receives it as `modules = {curves, kernel, calculate}`. Native replay means re-evaluating a returned build through it.

## Which client runs

`builder/app.js` imports `deployment.js`, which decides where a request goes:

| Host | Client | Exact search | Everything else |
| --- | --- | --- | --- |
| Live site (the export swaps in `pages-deployment.js`) | `static-client.js` | WASM | `static-worker.js` in the browser |
| `builder_server.py` | `local-site-deployment.js` | WASM, or Rust (local) through `/api/optimize` | `static-worker.js` in the browser |
| `builder_server.py --dev` | `local-client.js` | Rust, on the server | `/api/optimize`, `/api/evaluate` |

The request value `exact_ordinary_staged` means "exact search" and is the Workshop default. A request that names no method runs Coordinate passes.

## Exact search in the browser (WASM)

1. `static-client.js` `wasmRoute` sends worker action `rust-solve`.
2. `tools/rust_core.mjs` (`workshopConstraints`, `prepareSolve`) and `rust_model.mjs` build the model. Both are host-neutral.
3. `builder/wasm-solver.mjs` runs `solver.wasm` in a nested worker, over a hand-written WASI shim.
4. `solveAndCheck` (`rust_core.mjs`) runs the steps, shared with `rust_solve.mjs` and `bench_wasm.mjs`: solve, `checkResult`, then the quick build. `checkResult` replays every row; `workshopResult` returns them with `solver.engine: 'wasm'`.

- **Stop:** `client.stop(run_id)` sends `rust-stop` outside the worker's queue, which terminates the nested worker and keeps the last `--hook-ms` rows as Best found.
- **Failure** (load, refusal, replay mismatch) is the search's error. No other exact solver exists to fall back to.

## Searches on the local server

The server spawns `node tools/builder_bridge.mjs`, which picks the engine by `search_method`:

- **`rust`, `exact_ordinary`, `exact_ordinary_staged`:** `tools/rust_workshop.mjs` runs the native solver through `rust_solve.mjs` on the server's own pack and returns the Workshop result shape (rows with `proof`, `certified`, `gap`; `solver.name: 'Rust'`).
- **Anything else:** `builder_model.mjs` → `optimizer_engine.mjs` → `pass_optimizer.mjs` (Coordinate passes).

- **Rust (local)** appears only where the client declares `capabilities.rustSolver`. The live site does not, so its `app.js` carries that code inert.
- **Stop:** the page posts its `run_id` to `/api/stop`, the server writes `{"cmd":"stop"}` to the bridge's stdin, and the solver answers with Best found rows.
- **Refusals** (binary not built, unsupported preset or request) are errors the page shows.
- Streamed requests are logged to `.scratch/exact-ordinary-tracking/*.jsonl`.

## Detailed stats

`builder/detailed-stats.mjs` is the one registry of detailed stats, used for stat limits, Custom objectives and the detail panel. An entry declares its label, unit, direction, display path, value expression (over kernel buckets and pack data), the main stats that feed it, and the solvers that support it. Whether a weapon has a stat is derived from the pack data its expression reads (`unavailableDetailedStats`).

Every consumer reads the registry, the Rust exporter included, so adding or removing a stat is a one-entry change. `tests/detailed_stat_registry.mjs` checks each expression against the calculator. An expression that needs a new operation also needs solver code: see [rust-solver.md](rust-solver.md#model-export).

## Builder UI

Follow `docs/builder/ui_standards.md`. Build with the shared modules in `builder/ui/` (dialogs, popovers, toggle groups, formatting, SVG) and the stat registry `builder/stat-definitions.js`.

## Live files with retired-sounding names

- `tools/scip_mount_model.mjs`: the mount compiler, used by the Rust exporter.
- `tools/scip_linear_model.mjs`: its linear model.
- `docs/optimization/deterministic-norm.mjs`: the oracle's portable norm.

The SCIP solver itself is retired, in `tools/archive/`.
