# Development environment and sweep tooling

The `source` branch contains the builder, solver, studies and validation code. Read the [project backlog](../../TODO.md) for open requirements and the [documentation index](../README.md) for maintained contracts.

## Restore the local environment

1. Install Python 3 and Node.js. Download the synced SQLite dataset from the Library links in [research.md](../../.claude/reference/research.md) and place it at `delta_force_weapons.sqlite` in the repository root. If the Library copy predates the pinned snapshot, copy the working database from the original machine or follow [catalog sync and prices](../mechanics/catalog_sync_and_prices.md).
2. Run `python tools/verify_calibration_reference.py` to prepare the model runtime under `.scratch/calibration-check/`.
3. Run `python tools/builder_server.py` for the local builder (`http://127.0.0.1:8766`): the live site as it would deploy, plus Accelerated (local) and Custom (`--dev` serves `builder/` raw instead). For a local static preview, run `python tools/build_github_pages.py --output .scratch/pages-catalog-exact`, then `python tools/serve_github_pages_preview.py --directory .scratch --port 8770` and open `http://127.0.0.1:8770/pages-catalog-exact/`. The preview helper serves `.mjs` files with a browser-compatible MIME type.
4. For browser checks, use the [GitHub Pages deployment and browser validation guide](github_pages.md#catalog-exact-ordinary-search).

## Live solver monitor

Run `node tools/solver_monitor.mjs <sweep-dir> 8775` (for example `.scratch/detonation-arsenal-webgpu-20261130-021217`) and open `http://127.0.0.1:8775`. The second argument is optional and selects the loopback port. The monitor reads the sweep manifest, plan, logs, and available proof reports; it refreshes every five seconds and does not control solver processes.

For a local builder exact run, `python tools/builder_server.py --port 8766` streams aggregate progress to the browser. Streamed `/api/optimize` requests now also write one JSONL trace per run under `.scratch/exact-ordinary-tracking/`: the request, timestamped progress events, and final result. The local tracking files can contain the full request and result; keep them in ignored `.scratch/` and share only a redacted copy. The solver monitor above remains a read-only viewer for sweep artifacts and does not display these builder traces.
