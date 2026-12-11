# Accelerated solver as WebAssembly: spike (2026-12-07)

Question: should the live site run the Accelerated (Rust) solver compiled to WebAssembly instead of the Node Exact ordinary solver, as [ADR 0002](../adr/0002-accelerated-solver-rust-native-and-wasm.md) planned?

Shipped as phase 1 of the [live WebAssembly solver design](../superpowers/specs/2026-12-07-live-wasm-solver-design.md) (2026-12-08).

**Verdict: yes.** On one thread, WebAssembly runs 1.1–1.5× slower than native, and it is still 5× to 90× faster than the live Node solver on 3 workers, with identical certificates. QJB 201, which Node does not certify in 15 minutes, certifies in 95 s.

## Method

- **Build:** `cargo build --release --target wasm32-wasip1 --bin accelerated`. The only code change is that `read_commands` returns early on WASI, which has no threads (branch `spike-wasm`). With `--threads 1` the search already runs on the calling thread, and the progress reporter only starts with `--progress`.
- **Host:** Node's built-in WASI host (`node:wasi`), one instance, model file through a preopened directory. A browser would run the same module with a small WASI shim or a `solve(model, request)` export.
- **Request:** Detonation, default Lowest Recoil weights (kick only), no limits, no time limit.
- **Data:** a fresh `--public` export of `source` at `f963ada`.
- **Native:** the same commit, release build, `--threads 1`.
- **Node:** `tools/prove_weapon.mjs`, 3 workers, 32 jobs, GPU off.

Runs were back to back on an idle machine (24 logical CPUs). Scripts: [run.mjs](wasm-spike/run.mjs) (native vs WebAssembly) and [browser-model.cjs](wasm-spike/browser-model.cjs) (the model built in Chrome).

## Results

| Weapon | Native, 1 thread | WebAssembly, 1 thread | WebAssembly / native | Node, 3 workers | Node / WebAssembly |
|---|---:|---:|---:|---:|---:|
| SG552 (`18010000017`) | 0.56 s | 0.62 s | 1.11 | 3.1 s | 5 |
| CI-19 (`18010000038`) | 0.61 s | 0.72 s | 1.18 | 14.9 s | 21 |
| AKM (`18010000006`) | 0.84 s | 1.07 s | 1.27 | 32.3 s | 30 |
| M4A1 (`18010000001`) | 1.72 s | 2.38 s | 1.38 | 209 s | 88 |
| QJB 201 (`18040000004`) | 65.2 s | 95.4 s | 1.46 | not certified in 900 s | over 9 |

- **Certificates:** WebAssembly and native agree on every result and on the node count of every phase. Where Node certified, its Max, Min and Balanced rows (cost and loss) are identical to them as well.
- **Size:** stripped, the module is 1.80 MB, or 0.54 MB gzipped. With debug info it is 16 MB.
- **Model export in the browser:** `tools/accelerated_model.mjs` has no Node-only imports, and the site already ships everything it imports. Built in Chrome from the static export, the AKM, M4A1 and QJB 201 models take 30–43 ms and are identical to Node's, apart from the stamp. The stamp's runtime hash uses `node:crypto`; the browser would use `crypto.subtle` or the export's version string.

## What a port needs

1. **Entry point:** a browser-callable `solve(model, request, onProgress)`. Either keep WASI with a small shim (`fd_write`, args, clock, one file), or move to `wasm32-unknown-unknown` with exports.
2. **Stop and pause:** posted from the page in place of the stdin command thread, through a shared flag or a check between nodes.
3. **Parallelism:** GitHub Pages cannot send the headers for cross-origin isolation, so there is no shared memory and no WebAssembly threads. Options:
   - one instance per worker, each solving a partition of the root, merged as Node does today
   - a service-worker header workaround
   - one thread only, which is already faster than Node on every case above
4. **Replay:** keep the JavaScript replay of every returned row (`accelerated_solve.mjs`), so a disagreement downgrades the row to Best found, as it does locally.
5. **Constraints:** the Accelerated solver refuses some requests (Lowest Recoil only, a fixed set of request keys). Highest Agility and any refused request stay on the Node solver.
6. **Release:** build steps for `build_github_pages.py` (the module plus `accelerated_model.mjs`), and browser tests on the export.

## Shipped (phase 1, 2026-12-08)

Lowest Recoil Exact in Chrome on a local `--public` export, Detonation, kick only, one run at a time, through `createStaticClient` with 4 workers ([live-timings.cjs](wasm-spike/live-timings.cjs)). WebAssembly runs one thread; Node Exact ordinary was capped at 300 s.

| Weapon | WebAssembly | Node (`engine=node`) | WebAssembly certificate |
|---|---:|---:|---|
| MP5 (`18020000001`) | 0.86 s | 15.8 s | identical to native |
| CI-19 (`18010000038`) | 1.28 s | not certified in 300 s | identical to native |
| SG552 (`18010000017`) | 1.29 s | 18.6 s | identical to native |
| AKM (`18010000006`) | 1.57 s | 46.4 s | identical to native |
| M4A1 (`18010000001`) | 3.48 s | not certified in 300 s | identical to native |
| QJB 201 (`18040000004`) | 111 s | not certified in 300 s | identical to native |

Where Node certified, its rows equal native as well. The times include the model build and the JavaScript replay of every row.

**Stop and time limits (2026-12-12).** Hook lines carry `proven` per phase. A phase ends only when it is proven, so every phase before the current one is proven, and a stop keeps those rows certified (Proven optimal); the open phase's rows are Best found. The first hook line is printed as soon as a Max incumbent exists, so a stop right after the first build is found still returns rows. A stop before any build exists returns an unresolved row ("Search incomplete"). A time limit ends the search natively (`--seconds`) with the same labels. Once a run falls back to Node, the Stop button cancels again. Tests: `tests/accelerated_session.mjs`, `tests/accelerated_wasm.mjs`, `tests/accelerated_wasm_browser.cjs`.
