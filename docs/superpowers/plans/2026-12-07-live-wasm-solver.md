# Live WebAssembly Solver (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lowest Recoil Exact searches on the live site run the Accelerated (Rust) solver compiled to WebAssembly, with Node Exact ordinary as the fallback.

**Architecture:**
- Rust gains a sliced session API (`session_new` / `session_step` / `session_stop`), built for `wasm32-wasip1` as a reactor module.
- A hand-written WASI shim plus runner (`builder/accelerated-wasm.mjs`) drives it in a browser worker.
- A host-neutral JS core (`tools/accelerated_core.mjs`) does request mapping, row re-checks and result conversion for both the Node CLI and the browser.
- The static client routes Lowest Recoil Exact requests to WebAssembly and falls back to Node Exact ordinary.

**Tech Stack:** Rust (Cargo, `solver/` only), plain ES modules, Python 3.11 build script, Playwright browser tests.

**Spec:** `docs/superpowers/specs/2026-12-07-live-wasm-solver-design.md` (phase 1 only). Evidence: `docs/optimization/accelerated_wasm_spike.md`.

**Branch:** `live-wasm-solver`, cut from `live-solver-cleanup` (it carries the stored-start removal and the spike).

## Global Constraints

- Certificates identical to the native Accelerated binary (`solver/target/release/accelerated.exe`) on every compared case.
- Every row returned by WebAssembly is re-checked by the JavaScript calculator; a disagreement downgrades it to Best found.
- No stored, seeded or precomputed answers; no per-weapon special cases.
- Cargo only inside `solver/`; no npm, bundler or `wasm-bindgen`; LF line endings (Python writes with `write_bytes`).
- GitHub Pages: static files, no special headers, so no shared memory and no WebAssembly threads; v1 is one worker.
- A stopped search returns its rows as Best found; a page where WebAssembly fails to load still solves through Node.
- Release only on "push to live".
- Targeted weapons only: MP5 `18020000001`, CI-19 `18010000038`, SG552 `18010000017`, AKM `18010000006`, M4A1 `18010000001`, QJB 201 `18040000004`.

## Review Focus

1. **Stop during a long Max**, such as QJB 201 at 3 s: the page must return Best found rows with a gap, not hang or lose the incumbent (Task 4 test `stop returns best found`).
2. **WebAssembly fails to load** (a 404 on `accelerated.wasm`, or an old browser): the search must run on Node and say so (`solver.engine === 'node'`; Task 4 test `fallback on load failure`).
3. **Requests the Rust solver refuses or that Lowest Recoil does not cover**: Highest Agility and Coordinate passes must never be routed to WebAssembly (Task 4 test `routing`).
4. **Operations and Warfare modes**: quantized prices, and Warfare's Max-only search, must certify identically to native (Task 3 compares `sol` and `mp` cases).
5. **A time limit that expires inside a slice**: the result must respect `time_limit_seconds` within one slice (Task 1 test `deadline honoured`).

---

### Task 1: Rust session API and reactor build

**Files:**
- Create: `solver/accelerated/src/session.rs`, `solver/accelerated/src/bin/wasm_reactor.rs` (or a `cdylib` lib target, whichever builds cleanly on `wasm32-wasip1`)
- Modify: `solver/accelerated/src/lib.rs`, `solver/accelerated/src/main.rs` (move the post-search JSON assembly into `session.rs` so `solve` and the session share it), `solver/accelerated/src/search.rs` (resumable run), `solver/accelerated/Cargo.toml`
- Test: `tests/accelerated_session.mjs` (Node, runs the native binary's new `session-check` subcommand)

**Interfaces:**
- Produces, in Rust: `pub struct SolveSession`, `SolveSession::new(model_text: &str, request_text: &str, opts: SessionOptions) -> Result<SolveSession, String>`, `fn step(&mut self, budget_ms: f64) -> StepOut`, and `fn stop(&mut self) -> serde_json::Value` (the final result, rows Best found).
  - `enum StepOut { Progress(serde_json::Value), Done(serde_json::Value) }`
  - `SessionOptions { seconds: f64 }`; threads are always 1.
  - The `Done` value is exactly the JSON `accelerated solve` prints today as its last line.
- Produces, as WebAssembly exports (reactor, no `_start`):
  - `alloc(len: u32) -> u32` and `dealloc(ptr: u32, len: u32)`
  - `session_new(model_ptr, model_len, request_ptr, request_len, seconds: f64) -> u32`: a handle, 0 on error
  - `session_step(handle: u32, budget_ms: f64) -> u32`: a pointer to a length-prefixed UTF-8 JSON reply `{"progress":{...}}` or `{"done":{...}}` or `{"error":"..."}`
  - `session_stop(handle) -> u32` (same reply format) and `session_free(handle)`
- Native subcommand `accelerated session-check --model <f> --request <json> --slice-ms <n>`: runs one session in slices and prints the same last line as `solve --threads 1`.

- [ ] **Step 1: Write the failing test** `tests/accelerated_session.mjs`. For MP5 and CI-19 Detonation 50/50 (exported through `exportModel`), plus AKM kick-only, it asserts:
  - `session-check --slice-ms 5` and `solve --threads 1` give identical `results` (label, status, cost, loss, config, tunes) and identical per-phase `nodes`;
  - `session-check --slice-ms 5 --seconds 0.05` on QJB 201 kick-only returns every row `best_found` with `interrupted: true`, within 0.05 s plus one slice (test `deadline honoured`);
  - QJB 201 kick-only with `--slice-ms 250` takes at most 1.05 × the `solve --threads 1` wall time, median of 3.
- [ ] **Step 2: Run it.** `cargo build --release` in `solver/`, then `node tests/accelerated_session.mjs --data .scratch/cleanup-export/data`. Expected: FAIL, unknown subcommand `session-check`.
- [ ] **Step 3: Implement `SolveSession`.**
  - Keep the search state alive across `step` calls. Do not route slices through `Saved`/`--resume`: a resume re-bounds every open node, which is about 1M nodes on QJB 201.
  - The single-thread path (`workers[0].work()`) already checks a deadline. Make `run` return at a slice deadline with its frontier, incumbents and stage intact, and continue on the next `step`.
  - `read_commands` and the progress-reporter thread are not used by sessions; on `target_os = "wasi"` they compile to no-ops.
  - Progress JSON is `progress_line` at slice end.
- [ ] **Step 4: Implement the reactor exports** and build: `cargo build --release --target wasm32-wasip1 --bin wasm_reactor` (or the lib target), with `-C link-arg=--export-dynamic` or `#[unsafe(no_mangle)]` exports, and `CARGO_PROFILE_RELEASE_DEBUG=false CARGO_PROFILE_RELEASE_STRIP=true` for the shipped artifact. Record the stripped and gzipped sizes in the commit message.
- [ ] **Step 5: Run the test.** Same command. Expected: PASS. `node tools/verify_accelerated.mjs --data .scratch/cleanup-export/data` also passes (the `solve` path is unchanged).
- [ ] **Step 6: Commit.** `git add solver tests/accelerated_session.mjs && git commit -m "Accelerated: sliced solve session and wasm32-wasip1 reactor build"`

### Task 2: Host-neutral JS core

**Files:**
- Create: `tools/accelerated_core.mjs`
- Modify: `tools/accelerated_solve.mjs`, `tools/accelerated_workshop.mjs`, `tools/export_accelerated_model.mjs` (stamp hash: take a `hash(text) -> hex16` function argument; Node passes its `node:crypto` one)
- Test: `tests/accelerated_core.mjs`

**Interfaces:**
- Produces, in `tools/accelerated_core.mjs` (imports nothing from `node:*`):
  - `prepareSolve({pack, mode, request, modules}) -> {weights, solverRequest, patternConstraint, limits, minimums}`: the mapping `solveAccelerated` does today, including validation and refusal of unsupported keys (it throws `The Accelerated solver does not model request keys: …`).
  - `replayRow(args)`, unchanged signature.
  - `checkResult(out, {pack, mode, weights, modules, shop, prices, limits, minimums, patternConstraint}) -> out`: replays every row, sets `replay`, downgrades mismatches, sets `replay_ok` and `exit`. This is the logic now inside `solveAccelerated`.
  - `exactOrdinaryResult(out, {weights})` and `workshopResult(out, {...})`, unchanged signatures (moved).
  - `workshopProgress(line)`, unchanged (moved).
- `accelerated_solve.mjs` and `accelerated_workshop.mjs` re-export these names, so callers are unchanged.

- [ ] **Step 1: Write the failing test** `tests/accelerated_core.mjs`:
  - Import `tools/accelerated_core.mjs`, and assert its source and its whole relative import graph contain no `from 'node:`. Walk the imports with a regex, as `tools/check_syntax.py` does for its import check.
  - Assert that `prepareSolve` on CI-19 with `pattern_reduction_percent: 10` gives the same `solverRequest` as today's `solveAccelerated` path: capture it before refactoring, then assert it after.
  - Assert that `prepareSolve` with `{search_method_unknown: 1}` throws `/does not model request keys/`.
- [ ] **Step 2: Run it.** `node tests/accelerated_core.mjs .scratch/cleanup-export/data`. Expected: FAIL, module not found.
- [ ] **Step 3: Move the code.** Move, don't rewrite: the functions keep their bodies.
- [ ] **Step 4: Run the tests.** `node tests/accelerated_core.mjs …`, `node tests/accelerated_interface.mjs --data …`, `node tests/accelerated_scoring.mjs --data …`. Expected: all PASS.
- [ ] **Step 5: Commit.** `"Accelerated: host-neutral core for request mapping, replay and results"`

### Task 3: WASI shim and runner

**Files:**
- Create: `builder/accelerated-wasm.mjs`
- Test: `tests/accelerated_wasm.mjs` (Node: loads the module through this runner, not `node:wasi`)

**Interfaces:**
- Consumes: Task 1's exports and reply format; Task 2's `prepareSolve`, `checkResult` and `workshopResult`.
- Produces: `export async function loadAcceleratedWasm(source: URL | ArrayBuffer) -> {solve}`, where `solve({model, solverRequest, seconds, sliceMs = 250, signal, onProgress}) -> Promise<out>`. `out` is the native `solve` JSON. An aborted `signal` calls `session_stop` and resolves with Best found rows; it never rejects for a stop.
  - The shim implements only the WASI imports the module declares: read them from `WebAssembly.Module.imports`. An unknown import throws at load, naming it.
  - `fd_write` to fd 2 goes to `console.debug`. Clock imports use `performance.now()`. `random_get` uses `crypto.getRandomValues`.
  - Each `step` returns to the event loop (`await new Promise(r => setTimeout(r, 0))`), so stop messages are handled between slices.

- [ ] **Step 1: Write the failing test** `tests/accelerated_wasm.mjs`. For MP5 (`bd`, `sol`), CI-19 `sol`, SG552, AKM, M4A1 (all kick-only `bd`), and ASh-12 `18010000012` `mp`:
  - export the model, run native `solve --threads 1` and `loadAcceleratedWasm(file).solve(...)`;
  - assert identical `results` and per-phase `nodes`;
  - assert that an abort after 50 ms on QJB 201 resolves with every row `best_found`.
- [ ] **Step 2: Run it.** `node tests/accelerated_wasm.mjs --data …`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the runner.**
- [ ] **Step 4: Run it.** Expected: PASS. Add both new tests to `tools/run_tests.py`'s data-needing group.
- [ ] **Step 5: Commit.** `"Builder: WebAssembly runner for the Accelerated solver"`

### Task 4: Worker and client routing

**Files:**
- Modify: `builder/static-worker.js` (new action `accelerated-solve`), `builder/static-client.js` (routing, fallback, `engine=node`), `builder/app.js` (only to show `solver.engine` in the result status line)
- Test: `tests/accelerated_wasm_browser.cjs`

**Interfaces:**
- Consumes: Task 3's `loadAcceleratedWasm`; Task 2's `prepareSolve`, `checkResult` and `workshopResult`; `buildAcceleratedModel` from `model/accelerated_model.mjs`.
- Produces: worker action `accelerated-solve`, which takes the Workshop request and returns the Workshop result shape, with `solver.engine: 'wasm'`. Client routing:
  - Use WebAssembly when `preset === 'recoil'`, `search_method` is `exact_ordinary_staged`, the URL has no `engine=node`, the module loads, and `prepareSolve` accepts the request.
  - Otherwise use today's Node path, with `solver.engine: 'node'`, plus `solver.engine_reason` when it fell back.
  - The time limit becomes `seconds`; the AbortSignal maps to stop.
  - The worker compiles the module once and caches it.

- [ ] **Step 1: Write the failing browser test** `tests/accelerated_wasm_browser.cjs` (Playwright, `STATIC_SITE_URL`):
  - `certifies`: AKM `bd` kick-only through `createStaticClient` gives `solver.engine === 'wasm'`, every row `Proven optimal`, and costs and losses equal to the native binary's (expected values read from a native run done by the test in Node first).
  - `stop returns best found`: QJB 201 aborted at 3 s resolves within 1 s, with rows labelled Best found and `solver.engine === 'wasm'`.
  - `fallback on load failure`: with `**/accelerated.wasm` routed to 404, AKM still certifies, with `solver.engine === 'node'` and an `engine_reason` mentioning the load.
  - `routing`: `preset: 'agility'` never posts `accelerated-solve` (spy on `Worker.prototype.postMessage`); `engine=node` forces Node.
- [ ] **Step 2: Run it** against a fresh export (Task 5 adds the files to the export; until then, copy `accelerated.wasm`, `accelerated-wasm.mjs`, `model/accelerated_core.mjs` and `model/accelerated_model.mjs` into the export by hand). Expected: FAIL, `engine` undefined.
- [ ] **Step 3: Implement the routing.**
- [ ] **Step 4: Run it, then the existing browser tests** `exact_ordinary_browser.cjs` and `exact_ordinary_webgpu_browser.cjs`: they exercise the Node path, so give them `engine=node` in their URLs. Also `preset_weights_browser.cjs`, `github_pages.cjs` and `builder_ui_browser.cjs`. Expected: all PASS.
- [ ] **Step 5: Commit.** `"Builder: Lowest Recoil Exact runs the Accelerated solver as WebAssembly, Node as fallback"`

### Task 5: Export build and docs

**Files:**
- Modify: `tools/build_github_pages.py` (build and copy `accelerated.wasm`; add `accelerated_core` and `accelerated_model` to the module list; fail loudly if `cargo` or the `wasm32-wasip1` target is missing, naming `rustup target add wasm32-wasip1`), `docs/builder/github_pages.md`, `.claude/reference/architecture.md` (request flow), `docs/optimization/accelerated_wasm_spike.md` (link the shipped design), `TODO.md` (close the port item; add "Retire Node Exact ordinary (phase 2)", within budget)
- Test: `tests/github_pages.cjs` (asserts `accelerated.wasm` is served with `application/wasm` and is under 2.5 MB)

- [ ] **Step 1: Write the failing assertion** in `tests/github_pages.cjs`, as above.
- [ ] **Step 2: Run it** on a fresh export. Expected: FAIL, 404.
- [ ] **Step 3: Implement the build.** If `serve_github_pages_preview.py` doesn't send `.wasm` as `application/wasm`, add that MIME type too.
- [ ] **Step 4: Run** a fresh `--public` export, `python tools/run_tests.py --data <export>/data`, and every browser test from Task 4. Expected: all PASS.
- [ ] **Step 5: Commit.** `"Pages export: ship the Accelerated solver as WebAssembly"`

### Task 6: Measure on the targeted weapons

**Files:**
- Modify: `docs/optimization/accelerated_wasm_spike.md` (add a "Shipped (phase 1)" table)

- [ ] **Step 1: Measure in Chrome on the local export**, one run at a time: MP5, CI-19, SG552, AKM, M4A1 and QJB 201, Detonation, kick-only. Record wall time on `engine=wasm` and on `engine=node`, and certificate equality with native. Use the Task 4 test harness with a `--measure` flag, or a script under `docs/optimization/wasm-spike/`.
- [ ] **Step 2: Record** the table. Done when every case shows identical certificates. QJB 201 on Node may stop at a 15-minute cap.
- [ ] **Step 3: Commit.** `"Docs: live WebAssembly solver timings"`

Release follows the `deploy-live` skill, only when the user says "push to live". Phase 2 (retire Node Exact ordinary) is a separate plan.
