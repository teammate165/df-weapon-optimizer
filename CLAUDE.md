# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

No package manager or bundler. Guardrail: `tools/check_syntax.py` runs as the pre-commit hook (enable once per clone: `git config core.hooksPath .githooks`) and in CI on `source`. Use plain Python 3.11 and Node 24 from the repo root (PowerShell on Windows).

```powershell
python tools/builder_server.py                       # local Workshop at http://127.0.0.1:8766 (needs delta_force_weapons.sqlite + .scratch/calibration-check)
python tools/verify_calibration_reference.py         # (re)create the calibration runtime in .scratch/calibration-check
python tools/build_github_pages.py --public --output .scratch/<dir>   # static site export (seconds)
python tools/serve_github_pages_preview.py --directory .scratch --port 8770   # serve an export (correct .mjs MIME)

python tools/local_inputs.py                         # check gitignored inputs; in a worktree, copy them from the primary checkout
python tools/run_tests.py                            # fast Node + Python suite (--known lists known failures)
python tools/run_tests.py --data .scratch/<dir>/data # + solver tests that need an export
python tools/run_tests.py <substring>                # filter by test name
node tests/<name>.mjs [args]                         # one Node test (args per tests/README.md)
python -m unittest discover -s tests -p test_<name>.py   # one Python test

python tools/run_sweep.py new|run|status|skip ...    # certified all-weapon sweeps (see arsenal-sweep skill)
```

`tests/README.md` maps tests and lists browser tests (`*.cjs`, Playwright from `.scratch/browser-qa/node_modules`, `STATIC_SITE_URL`).

## Architecture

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

**Branches/deploy:** see the `deploy-live` and `push-source` skills. The live site is the export pushed to `main`; `source` is everything else.
