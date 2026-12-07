# GitHub Pages deployment

Dated releases and pending-release notes are in the [Pages release log](../archive/pages_release_log.md).

Live: https://teammate165.github.io/df-weapon-optimizer/
Repository: https://github.com/teammate165/df-weapon-optimizer
Initial deployment: https://github.com/teammate165/df-weapon-optimizer/actions/runs/43408180059

The project root uses this same `origin` on branch `source`, tracking
`origin/source`. The generated export in `.scratch/github-pages-site/` uses
`main`, tracking `origin/main`. Project source pushes do not trigger the Pages
workflow; only pushes to the generated site's `main` branch deploy. Both
checkouts use repository-local personal commit identity and GitHub CLI
authentication; global work-account configuration is preserved.

The static export runs the same builder model and the Workshop search methods in
module Web Workers: Coordinate passes (default) and staged Exact ordinary (see
[catalog exact ordinary search](#catalog-exact-ordinary-preview)). The
Anytime search was retired on 2026-12-06 ([archived guide](../archive/anytime_optimizer.md)); Coordinate passes runs in one Worker.
Since 2026-12-08, **Lowest Recoil** with **Exact ordinary** runs the Accelerated (Rust) solver compiled to WebAssembly on one
thread, with every returned build re-checked by the JavaScript calculator; **Stop search** keeps the best builds found as
Best found. If `accelerated.wasm` fails to load or the request is one it does not model, the search runs on the Node solver
below, and the result names the engine (`solver.engine`, `engine_reason`). `?engine=node` forces the Node solver.
The build compiles the module with Cargo: install Rust and run `rustup target add wasm32-wasip1` once
([design](../superpowers/specs/2026-12-07-live-wasm-solver-design.md)).
Python/Node.js and SQLite are needed only to regenerate the export,
not by visitors. Data is loaded per weapon; all 69 weapons and three modes remain
available. Repository-relative paths support project Pages URLs.

Generate from the project root:

```powershell
python tools/build_github_pages.py
python tools/serve_github_pages_preview.py --directory .scratch --bind 127.0.0.1 --port 8770
```

Preview at `http://127.0.0.1:8770/github-pages-site/`. The preview server serves `.mjs` files as JavaScript; Windows' default Python MIME map may return `text/plain`, which browsers reject for ES modules.
Output: `.scratch/github-pages-site/`. Only HTML/CSS/JavaScript, model modules,
JSON data, README, and the Pages workflow are exported. No SQLite database,
translation editor, image files, credentials, or research scratch files are copied.
Weapon JSON is approximately 62 MB in total, loaded one weapon at a time.

<a id="webgpu-testing"></a>

## Hardware acceleration testing

Select **Exact ordinary** directly in the Workshop search-method menu while using **Lowest Recoil**. **Hardware acceleration** sits beside **Total search budget** and is off by default (2026-12-07): it only ranks starting builds by recoil pattern, and the default Lowest Recoil weights are kick only. Check it, or open the page with `webgpu=1`, to test it. Both Workshop search methods accept detailed-stat limits. **Highest Agility** uses Coordinate passes. Anytime remains available to research scripts through the programmatic solver.

The browser requests a hardware adapter through WebGPU in a dedicated worker. The shader uses standard compute features and accepts any compatible adapter the browser exposes, including AMD, Intel, NVIDIA and Apple hardware where supported. Browser, driver and OS support determine availability. CPU workers re-score the shortlist and produce the proof, and take over if hardware acceleration is unavailable. The search note reports the outcome. HTTPS Pages and localhost previews qualify as secure contexts.

Run `node tests/exact_ordinary_webgpu_browser.cjs` with `STATIC_SITE_URL` pointing to an export served with JavaScript MIME types for `.mjs`. The check compares CPU, hardware acceleration, and a forced GPU worker failure on a reduced staged search. Chrome on NVIDIA hardware passed locally. Other vendor hardware remains to be tested.

The external image URLs are preserved from dfttk's display data, including its
Tencent playerhub URLs; the socket atlas loads from its original dfttk.com URL.
External images and Google fonts require network access. Image loading can fail
if the source removes files or restricts embedding. Existing portrait fallbacks
remain available. Browser cookies store saved builds per origin and browser;
local-host saves do not automatically migrate to the deployed origin. Export JSON
provides a manual backup.

The exported `.github/workflows/pages.yml` publishes on pushes to `main` using
GitHub Actions. Create a public repository under `teammate165` for free Pages,
set its Pages build type to `workflow`, and push the export. The local export is
an isolated Git repository after initial publication. Regeneration preserves its
`.git` directory; inspect the diff, commit and push to publish an update.

Validation:

- `python -m unittest discover -s tests -p test_builder_server.py`
- `python -m unittest discover -s tests -p test_recoil_generator.py`
- `node .scratch/browser-qa/static-check.cjs` against the preview above.

The browser check compares outputs exactly with local-backend fixtures for M4A1
and AN94 in all modes, plus equipment/curves/comparisons and non-default tuning. It checks real worker
optimization, result application, saved builds across reload, external portraits,
and desktop/tablet/mobile overflow at the repository subpath. Evidence is written
to `.scratch/browser-qa/static-report.json`. The export retains existing model
assumptions and provisional data status; hosting does not establish game accuracy.


For future pushes, this export repository has a local personal Git credential
username and GitHub CLI credential helper. Global work-account Git settings were
preserved. If CLI accounts change, first run
`gh auth switch --hostname github.com --user teammate165`.

## Historical releases (2026-11-13 to 2026-11-19)

| Date | Release / Commit | Summary | Evidence |
| --- | --- | --- | --- |
| 2026-11-13 | `ac3f874` / `b1c56fe` | Initial static builder, presets, and workshop deployment | [Run 43461287120](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43461287120) |
| 2026-11-13 | `60d5cd3` / `f169e85` | Content-addressed dependency versioning and one-row major stat grid | [Run 43463327228](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43463327228) |
| 2026-11-15 | `72386b22693a6087` (`4eb0f76`) | Translation & calibration display (0.4 mm Eye Relief, slot-relative discrete stops) | [Run 43625335906](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43625335906) |
| 2026-11-15 | `00c8bd79fc0611e4` (`22e06d0`) | Historical horizontal-span penalty (subsequently superseded by speed tiers) | [Run 43630286922](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43630286922) |
| 2026-11-16 | `5893bf04f4180971` (`d55e427`) | 200 ms speed tiers, laser non-stacking, required optics, composed weapon art | [Run 43742053455](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43742053455) |
| 2026-11-16 | `e6e3c470b921ffef` (`e84a28b`) | Weighted 50/30/20 Highest Agility preset | [Run 43747655986](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43747655986) |
| 2026-11-16 | `4ff8cb158b5ce7d6` (`38b7f21`) | Shared top-5% attachment gate (superseded; see [archive](../archive/top5_attachment_search.md)) | [Run 43749585072](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43749585072) |
| 2026-11-16 | `6be8e9ba4f046b71` (`e81d22f`) | Multi-start attachment refinement (superseded; see [archive](../archive/multistart_optimizer.md)) | [Run 43824320832](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43824320832) |
| 2026-11-16 | `c6355afe3934f145` (`47fb9df`) | Full-weapon linear SCIP WASM optimizer (now [reference](../archive/scip_reference.md)) | [Run 43848538456](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43848538456) |
| 2026-11-17 | `cb0a6cf829d3634f` (`abaeee6`) | Anytime bounded top-K optimizer & 1/4/6/10 speed tiers ([Anytime guide](../archive/anytime_optimizer.md)) | [Run 43928951241](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43928951241) |
| 2026-11-17 | `0a828ed25f230959` (`8ea7734`) | Equivalent sights, lasers, magwells & patch counts ([grouping](../optimization/equivalent_attachment_groups.md)) | [Run 43940285040](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43940285040) |
| 2026-11-19 | `fee7ceeff9061201` (`8c97e17`) | Scoped `?exact-beta=1` M4A1 Detonation beta (proven Min 160 / Balanced 440 / Max 760 in 84.47 s) | [Run 44467568097](https://github.com/teammate165/df-weapon-optimizer/actions/runs/44467568097) |

<a id="catalog-exact-ordinary-preview"></a>

## Catalog exact ordinary search

Build an isolated local export with
`python tools/build_github_pages.py --public --output .scratch/pages-catalog-exact`.
Open the export, select **Lowest Recoil**, then select **Exact ordinary** in
the search-method menu. The browser and local Workshop use the staged solver.
The earlier price-archive traversal and programmatic pattern-cap requests
remain available for solver tests.

The preview assigns disjoint explicit socket choices to up to four Workers
under one deadline. The staged solver first proves Max, then proves Min using
Max's exact score, and finally proves Balanced inside the certified price
window. Warfare has one unpriced Max. A failed or incomplete partition leaves
its phase open. Any completed earlier phase retains its certificate. Every
returned build replays through the native builder before Apply Build becomes
available. Run `node tests/exact_ordinary_browser.cjs --staged` using
`STATIC_SITE_URL` to check proof, replay, failure, timeout and cancellation.

The Node validation sweep runs one four-Worker search per weapon and mode,
replays each witness with the native evaluator, and records phase and
partition results. Use the release gate for a certification run.

```powershell
node tests/exact_ordinary_native_oracle.mjs .scratch/pages-catalog-exact/data --full-budget-catalog --staged --require-certificates > .scratch/catalog-certificates.json
```

Detonation uses each weapon's full cap, Operations uses the builder's default
300,000 budget, and Warfare is unpriced. Each search gets five minutes by
default. The gate exits with an error if any case fails replay or leaves a
proof open. A complete sweep can take up to 17 hours if every case reaches
its deadline. Filter with `--weapon=<id>` and `--mode=bd|sol|mp` for a
targeted run. Set `--pattern-cap=5` for a stock-reference cap, or pass
`--request-overrides=<json>` with both filters to supply an equipped
configuration, tunes, locks, stat floors, or a cap for one case.
