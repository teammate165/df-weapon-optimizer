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
module Web Workers: Exact ordinary (shown as WASM, the default) and Coordinate passes (see
[catalog exact search](#catalog-exact-ordinary-preview)). The
Anytime search was retired on 2026-12-06 ([archived guide](../archive/anytime_optimizer.md)); Coordinate passes runs in one Worker.
**Lowest Recoil** (since 2026-12-08) and **Custom** (since 2026-12-22) with **Exact ordinary** run the Rust solver compiled to WebAssembly on one
thread, with every returned build re-checked by the JavaScript calculator; **Stop search** keeps the best builds found as
Best found. If `solver.wasm` fails to load or the request is one it does not model, the search reports that error:
the Node Exact ordinary solver it used to fall back to was retired on 2026-12-21.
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

## Catalog exact search

Build an isolated local export with
`python tools/build_github_pages.py --output .scratch/pages-catalog-exact`.
Open the export, select **Lowest Recoil**, then select **Exact ordinary** in
the search-method menu: the Rust solver runs as WebAssembly, proving
Max, then Min using Max's exact score, then Balanced inside the certified price
window. Warfare has one unpriced Max. Every returned build replays through the
native builder before Apply Build becomes available. Run
`node tests/wasm_solver_browser.cjs` with `STATIC_SITE_URL` and
`RUST_DATA` to check certificates, stop, time limit and load failure.

For a certification run over the catalog use an arsenal sweep
(`python tools/run_sweep.py new <name> --mode bd,sol,mp --data .scratch/pages-catalog-exact/data`, the
`arsenal-sweep` skill): each case runs the native Rust solver and replays every witness. Detonation uses each
weapon's full cap, Operations the builder's default 300,000 budget, and Warfare is unpriced.
