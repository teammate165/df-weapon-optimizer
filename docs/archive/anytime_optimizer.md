# Anytime top-K optimizer and parallel browser search

Retired 2026-12-06: the engine, its static-site parallel workers and its tests moved to `tools/archive/` and `tests/archive/`; requests without a search method now run Coordinate passes.

2026-11-16 (published 2026-11-17 as release `cb0a6cf829d3634f`, followed by parallel Web Workers release `e8255213a43243ff` and worker coordination release `7715870c62e6d4d6`). This is the bounded heuristic search implemented in [`tools/anytime_optimizer.mjs`](../../tools/archive/anytime_optimizer.mjs), replacing the historical exhaustive top-5% gate for interactive Anytime searches.

`tools/optimizer_engine.mjs` delegates to `anytime_optimizer.mjs` in both the local Node backend and the static module Worker. There is no whole-domain counting pass. The 5/30/120-second UI setting covers attachment search, patch/laser search and calibration together as a computational budget; initial loading and final response rendering add overhead.

Follow-up: [equivalent attachment groups](../optimization/equivalent_attachment_groups.md) collapse interchangeable sights, lasers, and magwells and search patch counts by effect type.

## Search and retention

Each requested budget uses bounded pools:

| Pool | Maximum retained | Policy |
| --- | ---: | --- |
| Ordinary builds | 256 | 192 score-ranked entries plus 64 structural/cost diversity slots |
| Tactical completions per ordinary base | 16 | Source-ranked patch/laser combinations |
| Complete builds | 512 | 384 score-ranked entries plus 128 structural/cost diversity slots |

Diversity slots use a fixed-size hash of structural choices and cost bands. Collisions affect search quality, never legality. These pools are heuristic shortlists; they are not certified global top-K sets. The source-result cache holds at most 2,048 entries.

Native-scored equipped/default and shipped starts supply initial candidates. Current-mode starts are tried first; every hint is replayed under the current weapon, mode, budget, locks, hidden-item policy, enabled-device limit, required optics and tuning domain. A valid tuned incumbent is retained independently of its default-calibration rank.

Ordinary search improves live-slot neighbors, then explores the symbolic mounting tree in a seed-informed order. All priced legal choices remain eligible. Incremental Boolean/constraint checks, shared stat calculation and conservative branch score bounds remain available; unsupported bounds use ordinary traversal. Locks, source dependencies, defaults, occupancy and budgets are never relaxed for publishing a build. Search can stop with branches unexplored.

Tactical search fixes each ordinary base and explores patches/lasers. A laser-first greedy completion reaches combined benefits promptly, followed by a time-sliced Cartesian walk. Minimum-stat shortfalls guide ordinary/tactical ranking; complete published candidates must meet every floor.

## Calibration and phase allocation

Source-calculator coordinate refinement evaluates legal tuning positions, including interior positions. Joint priority-based tuning values are proposals only; the preset's actual objective must improve before replacing an incumbent. Preset lexicographic recoil/Handling ordering and Agility weighting are unchanged. Calibration reuses the validated mounts and price of each start, caches legal tuning positions, and uses fixed-layout native state reuse ([worker efficiency](../archive/anytime_worker_efficiency.md)).

The initial time allocation is 35% ordinary search, 15% tactical search and 30% calibration, followed by 8% attachment feedback, 4% tactical feedback and 8% calibration. Calibrated incumbents guide the feedback round. Unused time can be consumed by later work; the percentages define deadlines, not mandatory delays. Explicit multiple budgets share the requested total allowance.

## Parallel browser Web Worker pool

The GitHub Pages client uses a pool of ordinary module Web Workers without requiring SharedArrayBuffer, cross-origin isolation, or custom response headers ([Web Workers API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API)).

- **Pool sizing:** Chooses between 1 and 8 search workers (leaving 1 reported CPU core for the UI), capped at 2 when `navigator.deviceMemory` <= 4 GB (default 1 when missing). Explicit diagnostic pool sizes clamp to 1..8. The local Python/CLI backend runs a single search using the same native engine.
- **Disjoint partitioning & calibration handoff:** For timed Anytime runs, each worker searches a different root-choice partition of the broad ordinary tree and resumes that tree in attachment feedback. At each calibration handoff, workers offer up to 16 starts to the coordinator (`builder/static-client.js`), which assigns each shared configuration and its distinct tuning starts to one participating worker (50 ms rendezvous timeout).
- **Merge:** Up to eight bounded complete pools are sent to a worker for merging. Duplicate attachment configurations retain their best calibrated row; a final 512-entry score/diversity pool feeds category selection (Max/Balanced/Min and custom targets). Companion startup failures fall back to healthy workers; Cancel terminates every worker and lazily recreates the calculator worker.

## Results, UI and local unlimited runs

- **UI reporting:** Reports `converged:false`, `global_optimality:false`, `attachment_gate.complete:false`, `fraction:null`, and `solver.time_limit_scope:'total_search'`. Failure to find a feasible build returns `not_found` without claiming infeasibility is proven.
- **Local unlimited runs (`time_limit_seconds:0`):** Removes phase deadlines; seed-neighbor exploration performs at most 256 expansions per ordinary phase before broad mounting-tree traversal. Live diagnostics stream over NDJSON and disconnect/cancel kills the Node subprocess. Unlimited traversal still retains bounded heuristic shortlists and coordinate calibration; it does not establish global optimality.
- **Diagnostic fixture (archived `builder/archive/solver-diagnostics.html`, no longer exported to Pages):** A fixed M4A1 Detonation Insight-3/7 fixture running repeated 30/60/120-second rounds in module Workers, retaining checkpoints on stop. Note that `evaluated` counts source-scored cache misses (possible cross-worker overlap), `evaluation_attempts` includes invalid/cache-hit proposals, and summed worker-phase wall time is not CPU time.

## Validation

- Node & Python suites: `node tests/anytime_optimizer.mjs`, `node tests/parallel_search.mjs`, `python -m unittest discover -s tests -p test_exhaustive_stream.py`, `python -m unittest discover -s tests -p test_builder_server.py`, `python -m unittest discover -s tests -p test_recoil_generator.py`.
- Browser checks (require static export and Playwright): `node tests/anytime_browser.cjs`, `node tests/parallel_search_browser.cjs`, `node tests/github_pages.cjs`, `node tests/archive/solver_diagnostics_browser.cjs`.
- Persistent validation: [`data/optimizer_validation/anytime_top_k_20261116.json`](../../data/optimizer_validation/anytime_top_k_20261116.json), [`parallel_search_20261117.json`](../../data/optimizer_validation/parallel_search_20261117.json), [`parallel_release_20261117.json`](../../data/optimizer_validation/parallel_release_20261117.json).
