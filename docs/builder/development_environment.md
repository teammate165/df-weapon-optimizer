# Development environment and sweep tooling

The `source` branch contains the builder, solver, studies and validation code. Read the [project backlog](../../TODO.md) for open requirements and the [documentation index](../README.md) for maintained contracts.

## Restore the local environment

1. Install Python 3 and Node.js. Download the synced SQLite dataset from the Library links in [research.md](../../.claude/reference/research.md) and place it at `delta_force_weapons.sqlite` in the repository root. If the Library copy predates the pinned snapshot, copy the working database from the original machine or follow [catalog sync and prices](../mechanics/catalog_sync_and_prices.md).
2. Run `python tools/verify_calibration_reference.py` to prepare the model runtime under `.scratch/calibration-check/`.
3. Run `python tools/builder_server.py` for the local builder (`http://127.0.0.1:8766`). For a local static preview, run `python tools/build_github_pages.py --public --output .scratch/pages-catalog-exact`, then `python tools/serve_github_pages_preview.py --directory .scratch --port 8770` and open `http://127.0.0.1:8770/pages-catalog-exact/`. The preview helper serves `.mjs` files with a browser-compatible MIME type. The build no longer bundles HiGHS or SCIP vendor runtimes; `--public` is a no-op kept for CLI compatibility.
4. For browser checks, use the [GitHub Pages deployment and browser validation guide](github_pages.md#catalog-exact-ordinary-search).

## Optional GPU shortlist for staged Max

Set `DF_GPU_STARTS=1` in the environment of the Node catalog gate or local builder server to try WebGPU ranking with the staged exact search. Install the pinned Dawn binding in the ignored scratch directory. Clear the variable for a CPU-only control run.

```powershell
npm.cmd install --prefix .scratch/node-gpu-benchmark --save-exact webgpu@0.6.2
$env:DF_GPU_STARTS = '1'
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --staged-parity --require-gpu-starts
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --weapon=18010000001 --mode=bd --seconds=15 --workers=4 --partitions=8
Remove-Item Env:DF_GPU_STARTS
```

- The [sampler](../../tools/exact_ordinary.mjs) reads up to 128 legal mount layouts per partition in round-robin order (up to 4,096 layouts total), using preferred legal tuning positions and the native 20-shot chart and firing schedule.
- The [WebGPU process](../../tools/ordinary_gpu_pattern_process.mjs) computes vertical excursion and horizontal-distance penalty using the fastest 200 ms window.
- The [ranker](../../tools/exact_ordinary_gpu_starts.mjs) combines approximate pattern with CPU camera and kick terms using the request's weights. Each CPU worker re-scores up to four shortlisted layouts in its own partition, checks all constraints, and publishes eligible incumbents through the existing search path. Exact CPU bounds and traversal produce the certificate.
- Sampling, startup and ranking share a budget of at most 2.5 s or 1/4 of remaining search time, whichever is smaller (with a 750 ms child reserve in the latest trial). Node uses a separate GPU process; the Pages test switch uses a dedicated browser worker with the same shader. Adapter failure, missing package, or timeout falls back to CPU traversal.
- Windows benchmark (Node 24.18.0, Dawn 0.6.2, D3D12, RTX 3070 Ti): a 16,384-row synthetic pattern batch took 0.38 ms on GPU (including transfers) vs. 6.14 ms on one CPU worker; a 65,536-row batch crashed Node, motivating smaller batches and process isolation. [Microbenchmark](../../.scratch/node-gpu-benchmark/report.json) · [Pages WebGPU testing](github_pages.md#hardware-acceleration-testing)

## Live solver monitor

Run `node tools/solver_monitor.mjs <sweep-dir> 8775` (for example `.scratch/detonation-arsenal-webgpu-20261130-021217`) and open `http://127.0.0.1:8775`. The second argument is optional and selects the loopback port. The monitor reads the sweep manifest, plan, logs, and available proof reports; it refreshes every five seconds and does not control solver processes.

For a local builder Exact ordinary run, `python tools/builder_server.py --port 8766` streams aggregate progress to the browser. Streamed `/api/optimize` requests now also write one JSONL trace per run under `.scratch/exact-ordinary-tracking/`: the request, timestamped progress events, and final result. The local tracking files can contain the full request and result; keep them in ignored `.scratch/` and share only a redacted copy. The solver monitor above remains a read-only viewer for sweep artifacts and does not display these builder traces.
