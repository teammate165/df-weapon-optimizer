Archived 2026-12-02: superseded by the production Exact ordinary and Coordinate passes solvers ([problem definition](../optimization/problem_definition.md#current-implementation)); SCIP retired 2026-11-16. Merges the former `browser_milp_engine_research.md` and `browser_cp_hosting_research.md`.

# Browser solver-engine decision and calibration benchmark

Evaluates solver backends for exact ordinary screening and fixed-layout calibration in static browser Web Workers (`2026-11-18`).

## Recommendation

- **Ordinary screening:** Keep the custom JavaScript lossless decision DAG and native scorer (`tools/archive/optimized_exact_dag.mjs`). Portable `cpsat-js` (satisfaction/all-solutions mode in outer workers with JS scoring outside) is the main alternative if mount legality becomes a bottleneck.
- **Calibration:** Keep the pinned SCIP 10.0.2 WASM runtime as the calibration reference, with `highs-js` (`1.15.4`, native HiGHS `1.15.1`) as the measured challenger (`tools/archive/highs_runtime.mjs`). Neither engine speeds up screening, and neither has a universal advantage across all calibration fixtures.

## Engine comparison

| Engine | Browser/static-host evidence | Role here |
| --- | --- | --- |
| Custom JS DAG/enumerator | Browser worker traversal locally validated; preserves binary64 order, chart rounding, and multiplicity. | Best architectural fit for exact source scoring and state sharing. |
| Existing SCIP WASM (`10.0.2`) | Vendored single-thread WASM, pthreads OFF, deployed/reference-tested (`tools/archive/scip_runtime.mjs`). | Reference calibration backend; fresh runtime/CIP parse per solve. |
| HiGHS / `highs-js` (`1.15.4`) | Persistent sparse MILP model API in static Workers (`tools/archive/highs_runtime.mjs`). | Leading alternative calibration backend for linearized calibration. |
| Portable CP-SAT (`cpsat-js`) | Portable WASM without SharedArrayBuffer; all-solutions callbacks. | Candidate legality-enumeration experiment only; retain JS scoring outside. |
| GLPK.js | Browser/Node LP/MILP JSON wrapper; callback is LP-only. | Lower-priority secondary MILP candidate. |
| Z3 official JS | Official WASM bindings require SharedArrayBuffer / cross-origin isolation. | Targeted equivalence/proof checks only. |

Detailed historical source audits: [MILP engines](#milp-engine-source-audit-2026-11-18), [CP/SMT and hosting](#cp-smt-and-github-pages-hosting-audit-2026-11-18).

## 16-worker browser calibration adapter benchmark

Implemented in [`tools/archive/highs_runtime.mjs`](../../tools/archive/highs_runtime.mjs), [`tools/archive/calibration_engine_benchmark.mjs`](../../tools/archive/calibration_engine_benchmark.mjs), and [`builder/archive/calibration-engine-study.html`](../../builder/archive/calibration-engine-study.html).

All **16 browser workers** participated across four fixed-layout M4A1 examples (four repeats each). Both SCIP and HiGHS reported model optimality in all **64 calls** (primary recoil + conditional Handling phases), passed native replay, and matched final native objective vectors in all 16 pairs.

| Fixture | Primary SCIP / HiGHS median | Handling SCIP / HiGHS median |
| --- | ---: | ---: |
| Insight only, no scored tuning controls | 213.1 / 138.1 ms | 524.9 / 5.3 ms |
| Barrel/muzzle, 2 controls | 527.6 / 176.6 ms | 287.4 / 21.2 ms |
| Grip/magazine, 2 controls | 520.8 / 386.4 ms | 151.3 / 34.8 ms |
| Recorded 660-point ordinary best, 10 controls | 305.8 / 649.7 ms | 199.7 / 76.2 ms |

HiGHS's persistent adapter was faster in 7 of 8 fixture/phase medians (especially the second Handling phase), while SCIP won the complex 10-control primary solve. Because the comparison pairs fresh SCIP runtime/CIP parsing against persistent HiGHS sparse-model loading on small fixtures without triggering complex iterative cuts, **keep SCIP as the reference**.

![Paired browser solve timings](../../data/optimizer_validation/calibration_engines_20261118/calibration_engine_comparison.png)

Evidence: [`raw.json`](../../data/optimizer_validation/calibration_engines_20261118/raw.json), [`statistics.json`](../../data/optimizer_validation/calibration_engines_20261118/statistics.json), [`validation.json`](../../data/optimizer_validation/calibration_engines_20261118/validation.json), [`provenance.json`](../../vendor/highs-1.15.4/provenance.json).

Reproduce after `python tools/build_github_pages.py` and serving `.scratch` on port 8770:

```powershell
node tools/archive/run_calibration_engine_browser.cjs
python tools/archive/report_calibration_engines.py
```

## MILP engine source audit (2026-11-18)

Research date: 2026-11-18. Primary-source review only; no implementation changes, solves, tests or benchmarks. Browser package capabilities below describe the linked current sources, not guarantees about older npm releases. Pin the exact package, native solver and WASM artifact before implementation.

### Recommendation

Keep the custom JavaScript exhaustive evaluator/DAG for the mandated complete grouped-layout screening and exact percentile ranking. Keep SCIP as the working reference calibration backend. **HiGHS through `lovasoa/highs-js` is the strongest immediate alternative MILP backend to evaluate for calibration**, because its current browser wrapper supports the required linear/integer model and offers persistent models and direct sparse input. This is an engineering-fit recommendation, **not evidence that HiGHS runs faster or proves more optima on this workload**. No comparative measurements exist in this research.

GLPK.js is a technically feasible browser LP/MILP alternative, but its documented wrapper has a narrower control surface for repeated source-replay/cut refinement. Replacing SCIP solely because another engine runs in a browser is unnecessary: the repository already has a pinned single-threaded SCIP WASM artifact.

### What this repository actually runs

- [`tools/optimizer_engine.mjs`](../../tools/optimizer_engine.mjs) exports `generateAnytime` as production `generate`. A different solver backend would not automatically replace production search.
- [`tools/archive/scip_optimizer.mjs`](../../tools/archive/scip_optimizer.mjs) exposes the separate reference `generateSCIP`. It first runs exhaustive ordinary and per-survivor tactical gates; then SCIP optimizes calibration over survivors. It explicitly records `global_optimality:false`, because default-calibration screening can discard the best calibrated build.
- [`tools/scip_linear_model.mjs`](../../tools/scip_linear_model.mjs) emits linear CIP constraints and continuous/integer/binary variables. [`tools/archive/scip_objective_model.mjs`](../../tools/archive/scip_objective_model.mjs) represents norms with supporting cuts, rounded recoil-chart coordinates with integers, and speed tiers with binaries. [`tools/archive/scip_optimizer.mjs`](../../tools/archive/scip_optimizer.mjs) replays incumbents through the source evaluator and adds norm/rounding cuts.
- [`tools/archive/scip_runtime.mjs`](../../tools/archive/scip_runtime.mjs) creates a fresh runtime, writes CIP/start files to its virtual filesystem, invokes SCIP's command interface and parses solution/statistics output. It requests zero relative/absolute MIP gap and feasibility tolerance `1e-9`; source replay has separate tolerances. A HiGHS adapter would replace this boundary plus CIP serialization, while retaining the formulation and replay checks.
- [`vendor/scip-7e68f9ca/VERSION.txt`](../../vendor/scip-7e68f9ca/VERSION.txt) identifies SCIP 10.0.2, Emscripten 6.0.2, pthreads OFF, oneTBB OFF and PaPILO OFF. Native SCIP benchmarks or features enabled in other builds do not characterize this artifact.

The original ordinary grouped domain is 12,885,654 layouts, with exact `ceil(N/200)` = 64,429 top-0.5% survivors for the documented M4A1 fixture. See [`TODO.md`](../../TODO.md) and [exact DAG ranking contract](exact_dag_screening.md). Those are existing results, not rerun here.

### Engine comparison

| Engine/build | Relevant mathematical class | Browser integration | Fit and limits |
|---|---|---|---|
| Existing SCIP 10.0.2 WASM | Current project emits MILP only | Already vendored JS/WASM; synchronous CLI execution can live inside a Worker; virtual filesystem, no server solver | Existing source replay/cut loop; known adapter. Native SCIP's broader capabilities do not establish nonlinear reliability in this build. |
| HiGHS via current `highs-js` | LP, MILP, continuous convex QP; no general nonlinear model or MIQP | JS loader + WASM; synchronous model operations inside a Web Worker; single-threaded solve | Best alternative for the current linearized calibration model; persistent sparse model API could avoid repeated parse/setup. Actual gain unmeasured. |
| GLPK.js | LP/MILP, including named binary/general integer columns | Browser API uses a Web Worker and returns promises | Suitable basic MILP interface; documented callback is LP-only and ignored for MIP. Repeated refinement requires more adapter care. |

HiGHS's own site identifies LP/MIP/QP and the base solver's MIT licensing. This does not mean its native parallel algorithms are available in the browser build. [HiGHS official site](https://highs.dev/).

The wrapper's current overview explicitly limits its supported scope to LP/MILP/continuous convex QP, with single-threaded browser execution; it describes MIP starts, SOS1/SOS2, callbacks and incremental model mutation. Those are wrapper-maintainer claims, not an official HiGHS-maintained JavaScript distribution. [highs-js overview](https://lovasoa.github.io/highs-js/).

Its API reference documents asynchronous WASM initialization followed by synchronous operations, recommends Workers, and provides `locateFile` for a self-hosted `highs.wasm`. It offers both one-shot `solve(lpText)` and persistent model access. [highs-js API](https://lovasoa.github.io/highs-js/docs/). The package identifies itself as MIT and currently declares version 1.15.4; package version and underlying solver version must be recorded separately. [package manifest](https://github.com/lovasoa/highs-js/blob/main/package.json).

GLPK.js describes itself as a partial browser/Node WASM port exposing JSON LP/MILP models, with `binaries` and `generals` arrays. [Maintainer README](https://raw.githubusercontent.com/jvail/glpk.js/master/README.md). Its browser interface is asynchronous and has worker termination; its shared types expose time limit/MIP gap and an LP-only iteration callback, rather than a documented general MIP callback or MIP-start argument. [Browser interface](https://github.com/jvail/glpk.js/blob/master/src/index.d.ts), [shared types](https://raw.githubusercontent.com/jvail/glpk.js/master/src/types.d.ts).

### Static hosting and threading

The current highs-js build sets `HIGHS_NO_DEFAULT_THREADS=ON`, links a single-threaded WASM binary, supports `web,worker,node`, and enables memory growth. Thus it can be deployed as static JS/WASM assets and instantiated independently in ordinary Workers without solver pthreads. This conclusion follows from the build configuration; a deployment smoke test is still required. [Build source](https://raw.githubusercontent.com/lovasoa/highs-js/main/build.sh).

Its demo mentions `SharedArrayBuffer` for an optional interrupt flag read inside synchronous callbacks. That is distinct from solver threading or normal solving: do not infer a shared-memory requirement for the basic single-threaded solve from the cancellation example. Without shared-memory cancellation, terminate/recreate the Worker or use solver time limits. [Demo and callback explanation](https://lovasoa.github.io/highs-js/).

GLPK.js's build targets Node/Worker and contains no pthread option; the maintained browser API manages the worker. This supports static hosting of this single-threaded implementation, rather than promising a multithreaded solver. [Build source](https://raw.githubusercontent.com/jvail/glpk.js/master/Makefile). The existing SCIP artifact explicitly disables pthreads, as its local version file records.

Independent Worker instances can process independent calibration survivors or partitions. They do not share a branch-and-bound tree automatically. Sixteen Workers also imply up to sixteen solver heaps and model copies, so worker count and batch sizing need memory measurements. This is architectural inference, not a benchmark. Any future validation or benchmark in this project must use **16 actual participating workers** under the user's requirement.

### Exact screening, ranking and numerical guarantees

An MILP optimizer normally proves an optimum without visiting every feasible assignment. That is useful for calibration; it does not meet a requirement to score every grouped layout through the native JavaScript evaluator and preserve each incoming identity/rank position. A solution pool or repeated no-good constraints is not automatically the existing complete population or canonical top-K order.

To enumerate binary decisions, a no-good cut can exclude one exact assignment after each solve. Doing this millions of times adds solve/cut overhead, and it still requires correct treatment of equivalent numeric states, incoming multiplicities, calibration decisions and source-specific scoring. No claim that it is faster is justified. Exhaustive native scoring plus shared-state computation and exact global-K ranking remains the direct fit for the screening contract. This is reasoning from the task requirements and local implementation.

The current calibration representation is linear, so HiGHS's lack of MIQP/general nonlinear support does not by itself disqualify it. Conversely, changing a Euclidean norm into a squared norm or substituting a convenient quadratic model can change a weighted multi-component or lexicographic objective; do not do so without an equivalence proof. Retain the existing norm-cut refinement and fresh source replay when evaluating alternate MILP engines.

Zero requested MIP gap is a solver stopping configuration, not exact agreement with JavaScript floating-point ranking. Preserve the strict ranking contract, source order, rounding behavior, feasibility replay and status/bound reporting independently of engine. A time-limited feasible incumbent remains best found. Any proof concerns the modeled, screened calibration domain only.

### Licensing and support boundaries

SCIP has used Apache-2.0 since 8.0.3; its official license table warns that optional linked dependencies add licenses. [SCIP official license information](https://www.scipopt.org/). The existing artifact's full component notices and source details live beside its WASM; keep them when deploying. HiGHS core and highs-js state MIT, but audit the exact compiled dependency set rather than transferring the core label to arbitrary optional builds. GLPK.js is GPL-3.0. [GLPK.js license](https://github.com/jvail/glpk.js/blob/master/LICENSE). This is a dependency inventory, not legal advice.

No official SCIP-maintained browser JavaScript package was established by this review. The actual local artifact is concrete evidence of browser compilation; its provenance, enabled features and numerical limitations are the relevant support boundary. Do not describe a community/custom WASM distribution as official browser support.

### Next decision gate

First finish the exact-screening improvements independently of solver choice. Then, if calibration is material in measured end-to-end time, implement a small HiGHS adapter for the *same linear model*, same survivors, same objectives/cut loop and source replay. Compare pinned SCIP versus pinned HiGHS with 16 actual participating workers on identical cohorts, recording startup/model-transfer/solve/cut/replay time, solved status, primal/dual bounds, final source ranks, memory, cancellation and total wall time. Include bounded/time-limited cases and difficult numerical/rounding fixtures. Choose only after that evidence; this report cannot establish a performance winner.

## CP, SMT and GitHub Pages hosting audit (2026-11-18)

Research date: 2026-11-18. Scope: completely browser-executed grouped attachment screening, followed by calibration; preserve every legal layout directly or through proven lossless equivalence, exact source binary64 scores, and the original top-0.5% population. No implementation, tests or benchmarks were run. Performance remains unknown for this workload. Repository policy and ranking context: [TODO](../../TODO.md), [ranking contract](exact_dag_screening.md), [partial-state contract](exact_dag_research_notes.md).

### Finding

A browser CP engine can enumerate legal attachment decisions, then hand each complete layout to the existing JavaScript scoring and ranking pipeline. That is a plausible alternative **enumerator**, with no established speed advantage. No researched engine is a demonstrated replacement for the entire exact source objective and calibration pipeline. For ordinary GitHub Pages, independent single-thread worker instances are the clearest hosting fit; solver-internal pthread parallelism adds a separate deployment requirement.

### OR-Tools CP-SAT: official support and community ports

Google documents C++, Python, Java and C# distributions. Its official installation page does not advertise a supported JavaScript/WASM browser distribution. Colab examples are not evidence of client-side execution. [Google installation](https://developers.google.com/optimization/install), [official source README](https://github.com/google/or-tools/blob/stable/README.md).

CP-SAT handles finite integer constraints and provides all-solutions callbacks. For exhaustive identity enumeration, build a satisfaction model without an objective, enumerate to completion, and emit the decision variables defining the layout. Auxiliary variables must be functionally determined or deduplicated by a proved projection, or they can multiply the apparent layout count. Its all-solutions parameter affects presolve: official parameter comments discuss preserving feasible solutions and warn that completion/order must not be inferred from callback order. Ordinary optimization callbacks report improving incumbents, not every layout. [CP-SAT guide](https://developers.google.com/optimization/cp/cp_solver/), [parameter source](https://github.com/google/or-tools/blob/stable/ortools/sat/sat_parameters.proto).

Two independently maintained public source projects provide concrete browser port evidence, rather than an assumption that C++ portability implies an available package:

| Project | First-party project evidence | Implication |
|---|---|---|
| [owen-lacey/cpsat-js](https://github.com/owen-lacey/cpsat-js) | README, TypeScript API, tests and build sources; separate portable and threaded variants; portable defaults in browsers | Candidate for ordinary Pages workers without shared memory |
| [Axelwickm/or-tools-wasm](https://github.com/Axelwickm/or-tools-wasm) | Fork of Google repository; JavaScript bridge, standalone CP-SAT package, documented browser WASM and browser CI workflows | Another community distribution to audit; not an official Google browser API |

The first project's README documents `enumerateAllSolutions` with `onSolution`, no objective, one solver worker, and a synchronous solve. Its portable build clamps internal workers to one. Running the call in an ordinary browser Worker keeps the UI responsive. These are upstream interface claims, not locally verified package behavior. Neither project's unrelated timing claims establish this optimizer's speed. Current source/build infrastructure is evidence of an available maintained port, not a maintenance guarantee. Pin a release/commit and inspect packaged assets before integration. [cpsat-js API/build documentation](https://raw.githubusercontent.com/owen-lacey/cpsat-js/main/README.md), [or-tools-wasm distribution documentation](https://raw.githubusercontent.com/Axelwickm/or-tools-wasm/stable/README.md).

Integer modeling fits socket existence, parent-child legality, locks, one-of choices and exact integer budgets where those match source semantics. Scaling decimal coefficients does not automatically preserve source binary64 addition order, nonlinear recoil transformations, floors or strict ranking boundaries. Even a proven optimum of a surrogate model certifies only that surrogate. Full bit-level circuit encoding is theoretically another direction, but no such source-equivalent CP-SAT encoding exists in this research.

### Z3: actual browser binding, different deployment burden

Z3 has official JavaScript/TypeScript bindings published as `z3-solver`. Its documentation explicitly requires threads and SharedArrayBuffer, plus suitable browser response headers. Long-running calls execute on background workers, and certain calls cannot overlap within a context. Setting search threads to one does not remove this package-level runtime requirement. Generated worker/loading assets also need correct bundler paths. [Official JS API](https://z3prover.github.io/api/html/js/index.html), [official binding source](https://github.com/Z3Prover/z3/blob/master/src/api/js/README.md).

Z3's IEEE floating-point theory is relevant: it models rounding modes and nonassociative FP operations. A faithful encoding would need the actual source operation order, binary64 constants, branches, conversions and all used mathematical functions. Real arithmetic or rearranged algebra is insufficient. Availability of FP theory does not prove that this full JavaScript pipeline, its library operations or its lexicographic top-percentile selection are encoded. [Microsoft Z3 IEEE Floats guide](https://microsoft.github.io/z3guide/docs/theories/IEEE%20Floats/).

Inference: Z3 is a stronger candidate for targeted equivalence counterexample/proof work than for replacing an already structured exhaustive screening loop. No project measurement supports either a speedup or a slowdown. An all-model legality enumerator would need layout-projected blocking clauses and complete exhaustion; it still requires native scoring unless objective equivalence is established.

### Workers, shared memory and Pages

GitHub Pages publishes static HTML/CSS/JavaScript and supports repository project paths. Static hosting does not prevent browser computation; ship worker scripts, model/data assets and WASM at correct relative paths. [GitHub Pages definition](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages).

There are two distinct architectures:

1. **Sixteen independent ordinary Workers:** each owns a single-thread JS or nonshared WASM instance and a disjoint enumeration shard; communicate by messages, copied payloads or transferred ArrayBuffers. Ordinary Workers do not inherently require SharedArrayBuffer or cross-origin isolation. Per-instance solver memory remains a potential cost. [MDN Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers).
2. **One solver using pthreads/shared WASM memory:** Emscripten uses SharedArrayBuffer, gated by secure context and cross-origin isolation. Standard deployment uses COOP `same-origin` and COEP `require-corp` (or suitable supported alternatives); cross-origin resource policy becomes relevant. Sixteen solver pthreads is not the same topology as sixteen independently partitioned exhaustive workers. [Emscripten pthreads](https://emscripten.org/docs/porting/pthreads), [MDN SharedArrayBuffer security](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer).

Do not confuse Emscripten's specifically named **Wasm Workers API**, which shares module memory and needs isolation, with ordinary browser Workers hosting isolated WASM instances. Emscripten explicitly recommends its message-oriented Worker API when shared memory/isolation is undesirable. [Emscripten comparison](https://emscripten.org/docs/api_reference/wasm_workers.html).

The inspected GitHub documentation provides no supported per-site custom-header configuration; GitHub's public COOP/COEP feature request includes a staff response describing custom headers as a future scenario without an ETA. A later custom-header request remains public. This supports treating direct Pages isolation as unavailable in the current plan, without pretending an old discussion proves an immutable hosting limitation. An `_headers` file is not a documented GitHub Pages feature, and HTML meta tags cannot substitute for all required response policies. [GitHub COOP/COEP request](https://github.com/orgs/community/discussions/13309), [custom-header request](https://github.com/orgs/community/discussions/199121).

The official Z3 JS documentation links a service-worker isolation workaround for Pages and cautions against using it in more complex applications. That remains entirely client-side hosting in one sense, but adds registration/control/reload and resource-policy complexity; it is not native Pages header support. A proxy/other host that adds headers changes the hosting arrangement. No deployment workaround was tested here.

### Exactness and adoption boundary

For this requirement, accept only direct complete enumeration or a proof that merged state preserves all continuations, native event order, cost, calibration correspondence and identity multiplicity. Disable symmetry breaking or solution-removing presolve unless proven harmless for the required identity population. Never use dominance, top-choice shortlists, approximate objectives or incomplete optimization incumbents to stand in for exhaustive coverage.

Keep scoring/ranking outside a legality solver: replay exact JavaScript evaluation, count original identities with BigInt, retain `ceil(N/200)`, and merge shard results under the existing total order including canonical identity. For N=12,885,654, K=64,429; weighted equivalent states must reconstruct identities crossing the boundary. Later calibration must use the original legal control positions and source evaluator; a CP/SMT optimum is not a calibrated guarantee without matching that domain and evaluation.

Conclusion: **portable community CP-SAT is a technically credible browser enumeration experiment, not a demonstrated upgrade; official Z3 JS is browser-capable but adds an isolation obstacle on direct Pages and has no established throughput advantage.** Retaining the current exhaustive JavaScript worker architecture while improving proved state reuse is presently the least disruptive exact path. SAT/Kissat was not promoted: encoding legality alone would retain the native-scoring workload, while exact binary64 objective circuits would add a substantial unproved translation. No claim is made that a production-quality official Kissat browser package is available.

Any future validation must use the user's required 16 participating workers and separately establish coverage, identity multiplicities, every exact score/rank boundary, calibration-domain correspondence, browser lifecycle, cancellation and memory. This report performs none of those tests and makes no performance claim.
