# Live site: the Accelerated solver as WebAssembly (design, 2026-12-07)

## Intent

The live site's Lowest Recoil search (Node Exact ordinary in browser workers) is 5–90× slower than the Accelerated (Rust) solver run as WebAssembly on one thread, with identical certificates ([spike](../../optimization/accelerated_wasm_spike.md)). Ship the Rust solver to the site so visitors get certified Lowest Recoil builds in seconds. Once it matches the Node solver's coverage on the site, retire Node Exact ordinary, so each bound is written once, in Rust ([ADR 0002](../../adr/0002-accelerated-solver-rust-native-and-wasm.md)).

## Goals

- Lowest Recoil on the live site certifies through the Rust solver compiled to WebAssembly, for every request Exact ordinary accepts today, in every mode (Detonation, Operations, Warfare).
- Certificates identical to the native Accelerated binary.
- Stop, progress and time limits work as they do now; a stopped search returns its rows as Best found.
- Every returned row is re-checked by the JavaScript calculator; a disagreement downgrades it to Best found (as `accelerated_solve.mjs` does locally).
- Node Exact ordinary stays as the fallback until phase 2.

## Non-goals

- Highest Agility (stays on Coordinate passes).
- Multi-worker parallel search (a later step; v1 is one worker).
- Changing scoring, bounds or certificates.

## Anti-goals

- A solver that silently gives a different answer from the native binary.
- Any stored or seeded answer.
- A page that hangs or breaks when WebAssembly fails to load.

## Constraints

- GitHub Pages: static files, no special headers, so no cross-origin isolation, no shared memory, no WebAssembly threads.
- Cargo only inside `solver/`; no npm, no bundler; no new build tool outside Cargo.
- Release only on "push to live".
- Plain Python 3.11 / Node 24; files with LF endings.

## Approaches considered

1. **Compile to `wasm32-wasip1` and run it with a small hand-written WASI shim (chosen).** The spike already built and ran it, and Rust's clock, file and output calls keep working through about ten imported functions. It needs no new tooling. Cost: the shim must implement exactly the imports the module uses.
2. **`wasm32-unknown-unknown` with `wasm-bindgen`.** It generates the JavaScript glue, but needs the `wasm-bindgen` CLI outside Cargo, and `std::time::Instant` panics on that target, so every clock call would need rewiring.
3. **Port the Rust ideas to Node one by one.** This is the status quo. It is slower to land, doubles every bound, and never closes the per-node gap.

## Design

**Session API in Rust.** The browser worker can't receive a stop message while WebAssembly runs: there is no shared memory, and the call is synchronous. So the solver runs in slices:
- `session_new(model, request)` returns a handle.
- `session_step(handle, ms)` runs for about `ms` and returns JSON: progress, or the final result.
- `session_stop(handle)` ends the search with Best found rows.

The page checks for a stop between slices, and each slice reports progress. The slice is built on the existing pause/resume path, kept in memory, never serialized. Its overhead must be measured: under 5% on QJB 201 at 250 ms slices, or the slice grows.

**Host-neutral JavaScript core.** Request mapping (pattern cap, stat limits, minimums), the row re-check (`replayRow`) and result conversion (`exactOrdinaryResult`, `workshopResult`) move out of the Node-only modules into a host-neutral `tools/accelerated_core.mjs`. The Node CLI and local Workshop import it from there.

**Browser runner** (`builder/accelerated-wasm.mjs`). It does five things:
- loads `accelerated.wasm`
- provides the WASI shim
- builds the model with `accelerated_model.mjs`, which already runs in Chrome and matches Node's output
- runs the session loop
- re-checks each row

**Routing** (`static-client.js` / `static-worker.js`). A Lowest Recoil Exact search runs on WebAssembly when the module loads and accepts the request; otherwise it runs Node Exact ordinary, and the result says which engine ran (`solver.engine`). `engine=node` in the URL forces the old path for tests and comparison. The menu keeps one exact method.

**Build** (`build_github_pages.py`). It runs the stripped `wasm32-wasip1` release build and copies `accelerated.wasm` (about 0.5 MB gzipped) and the new modules into the export. A missing toolchain fails the build loudly.

## Phases

1. Ship WebAssembly with Node as the fallback (this plan).
2. Retire Node Exact ordinary after phase 1 has run live and been compared on the targeted weapons (separate plan). It removes the `tools/exact_ordinary*.mjs` search, bound and partition modules, GPU start ranking, their tests, and TODO items that only existed to port bounds to Node.

## Left to the builder

- Shim details and slice size.
- How progress lines map to the existing progress UI (`workshopProgress` already maps them for the local Workshop).
- Test fixtures and weapon choice within the targeted set (AKM, M4A1, SG552, CI-19, QJB 201).
