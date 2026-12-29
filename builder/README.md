# Weapon workshop

Before changing the UI, read the [Workshop UI standards](../docs/builder/ui_standards.md): shared modules in `ui/`, the stat registry `stat-definitions.js`, CSS tokens and layout rules.

Automatic attachment selection excludes dedicated bipods and Collapsible Bipod Grip `13140000038`. Explicit user locks and manual mounting remain supported. This eligibility policy is shared by the local exact study and automatic choice generation.

For server-free GitHub Pages hosting, run `python tools/build_github_pages.py`.
The export uses browser Web Workers and external images, with no hosted backend.
See [deployment and validation](../docs/builder/github_pages.md).

The separate no-deadline M4A1 exhaustive-screening experiment page now lives at `builder/archive/exact-dag-study.html` and is no longer exported to Pages (archived 2026-12-02). It uses **8 workers**, the optimized custom DAG, exact global top-0.5% selection, temporary IndexedDB provenance and uncached native replay. See the [implementation and validation report](../docs/archive/exact_dag_screening.md). Production Generate retains its own search contract below.

Generate defaults to **WASM**, the exact search in this browser, for Lowest Recoil and Custom. [Coordinate passes](../docs/optimization/recoil_generator.md#coordinate-passes) is the fast alternative for Lowest Recoil. By default each preset shares 100 points, and editing one weight redistributes the remaining points proportionally. Turn off **Limit total to 100 points** to edit each weight independently. The generator scores each entry as a share of the total.

In Operations, **Budget** is the total including the weapon (default 500,000), and the results are Max and up to two alternates that differ in at least 3 main parts.

Sub stat limits are optional and work with or without the four effective-stat minimums. Add one or more limits under **More options**, then search with either method. Results show the resolved value for each limit met. An exact search (WASM or Rust (local)) certifies whether a qualifying build exists when the traversal completes.

Run from the project root with Python 3 and Node.js:

```powershell
python tools/builder_server.py
```

Open http://127.0.0.1:8766. Stop with Ctrl+C.

The local Workshop also offers **Rust (local)**: the same Lowest Recoil question as WASM, solved by the Rust solver on this computer (build it once with `cargo build --release --manifest-path solver/Cargo.toml`). Each build is labelled *Proven optimal* (certified) or *Best found*. **Stop search** ends it early and keeps every phase's best build so far with its gap (Max and the Operations alternates in loss, Min in price, Balanced in merit); a second click cancels. `$env:DF_RUST_THREADS='8'` before starting the server caps its threads. It is not on the live site. No Python or frontend packages need installing. The model modules in `.scratch/calibration-check/` must exist; prepare them with `python tools/verify_calibration_reference.py` if missing.

For **Lowest Recoil**, select **WASM** to enumerate
concrete ordinary attachment configurations and their legal calibration tuples.
The optional 5% pattern reduction is measured against the equipped configuration
and tuning when Generate starts. Weapons that lack a supported continuous
20-shot chart use the existing recoil pattern proxy for the cap. The exact search
preserves explicit locks and searches eligible laser and patch attachments along
with ordinary mounts. It also permits an empty riser when the native resolver
accepts that mount. The solver uses shared mount constraints, guarded calibration
bounds, and direct native scoring for contexts outside the guard. A completed
traversal certifies results within the modeled search domain.
At the deadline, the builder labels qualifying results **Best found** or
reports that the search is incomplete. Full-budget completion can take much
longer than the default 60-second search.

The page opens on **Find a build**: gun, mode, what matters most, must-haves (fire rate, magazine size, sight, suppressor, laser), then **Find best build**. Fire-rate parts are the player's choice: the search leaves them out until one is picked. A result can be applied or saved; it opens in **Edit by hand** with its tuning. There, select a slot to compare, equip and tune its parts, and use **Keep this slot** to preserve its equipped part, bundled default or empty state in searches (a part being tried is equipped first). Required equipped parents are included automatically. Compatible child slots and calibration remain adjustable. Mode and weapon changes reset the build, the picks and the kept slots. The last search stays available through mode changes, build edits, calibration, and applying results for the same weapon. Changing weapons or starting a new search clears it. Applying a result restores its original weapon, mode and tuning. The page remembers the last gun and mode.

The page speaks English, Vietnamese and Simplified Chinese (`builder/languages/`, [rules](../docs/builder/ui_standards.md#languages)); gun and part names come from the game client.

The gunsmith supports attachment preview/equip/cancel, contextual sockets, calibration and live detailed stats. The workbench composes installed attachments from source layers; see [weapon composition, fallback behavior and provenance](../docs/builder/weapon_composition.md). [Image loading](../docs/builder/weapon_composition.md#portrait-loading-and-browser-caching) documents placeholders and caching, and the [portrait audit](../docs/builder/weapon_composition.md#builder-portrait-audit) covers catalog thumbnails.

The parts list, optimizer results and weapon gallery scroll. Narrow screens provide Build / Weapon / Stats navigation. For budgets, stat floors, category gates, calibration and search behavior, use the [recoil optimizer contract](../docs/optimization/recoil_generator.md). These are the maintained definitions for both the local server and static worker.

Part rows grow to fit (76px at least) and show a named stat-delta summary alongside the existing price. Hover or keyboard-focus a part to see equipped/current values, candidate values, signed changes and units in a separate tooltip, with the delta inline after the candidate value, e.g. `60 (+2)`. Matching single/auto vertical and horizontal recoil values share one row per axis; genuinely different values remain separate. No color legend is shown. Green means a modeled benefit and red a trade-off (for example, fewer ADS milliseconds is a green negative). Neutral fields such as fire rate/UI scaling are not assigned an assumed benefit. Hover details are grouped beneath their major stat total: Recoil, Handling, Stability and Accuracy, with Range/Weapon groups for remaining weapon properties. Major labels come from one shared definition. The local server sends `Cache-Control: no-store` for preview assets to avoid stale imported labels. The tooltip compares the actual equipped build with replacing that socket; replacement parts and dependent sockets use default calibration while other valid tuning remains. The current equipped option retains its tuning. Source socket resolution accounts for displaced/coupled parts. Hover does not equip or change the main overview. All changed supported panel, recoil, handling, stability, spread and weapon-stat fields are listed; row summaries show the changes to damage, fire rate, velocity, magazine and range, then the four major panel-stat changes (Control, Handling, Stability and Accuracy); other detailed effects remain in the 400px-wide hover card. Parts with only detailed effects are labeled accordingly. Comparisons are batched per socket and cached by weapon, mode, build, tuning and shot count.

The interaction references the [dfttk builder](https://dfttk.com/demolition/builder); this is an independent local interface, not a modification of the hosted dfttk page. Source: the pinned dfttk snapshot named in `data/dfttk/manifest.json` (`dataVersion`). Default/current paths use identical chart scales in model units. The 40/20/40 recoil pattern, camera stability, and gun stability proxy remains experimental and within-weapon only. Spam fire uses single/burst proxy modifiers, not measured cadence dynamics. Global/Garena equivalence, final perceived-recoil scoring and prices remain unverified.

The weapon picker and current build share a generated canonical portrait map, including source-hosted overrides. [Full portrait audit](../docs/builder/weapon_composition.md#builder-portrait-audit): 69 weapon portraits and 581 attachment portraits decode successfully; two special-ammo entries have no available image and intentionally use ammo socket icons. Regenerate the map with `python tools/prepare_portrait_audit.py`.

The interface is served locally because it uses this repository's SQLite catalog and Python/Node engine. It is not packaged for Sites hosting. Timed-climb UI and a shooting lab are not part of this increment. Native game-code lookup/publication is outside scope; builds are saved locally in cookies instead. JSON export preserves IDs, mode, configuration, tuning, model values and source version; it is not an in-game import code.

Validation: `python -m unittest discover -s tests -p test_builder_server.py` and `python -m unittest discover -s tests -p test_recoil_generator.py`. Chrome checks exercise slot selection, source portrait loading, preview/equip/cancel, stale-preview rejection, locks, calibration, part/weapon search, real optimization/application, and Operations/Warfare budgets. Viewports: 1440×900, 1366×768, 1280×720, 1024×768, 390×844 and 390×667; page overflow and clipped panels are checked. Reproduction: `node .scratch/browser-qa/compact-check.cjs` (requires the scratch Playwright install and a running builder). Report (no longer kept) and screenshots under `.scratch/browser-qa/`.

Default socket icons: local atlas `assets/dfttk-slot-icons.webp` (gitignored), [socket mapping and provenance](assets/slot-icons.js). Source: https://dfttk.com/data/weapon-slot-icons/d3cc0d06751f2096459fce0f79f732528a88db89be23aedc231383358384df49.webp, traced from the preserved builder asset. Downloaded bytes match SHA-256 `d3cc0d06751f2096459fce0f79f732528a88db89be23aedc231383358384df49`. The original 8-by-6 sprite sheet is consumed with CSS masks without image editing.

Calibration sits under the parts list for the selected slot and is checked by `tests/builder_ui_browser.cjs`. The original 2026-11 check exercised four sliders across two attachments, checks stats before pointer release, stable/enabled slider nodes, rapid-drag latest-value behavior, and exported model/tuning consistency against a source-model replay. Report (no longer kept); screenshots `calibration-all-live-desktop.png` and `calibration-all-live-mobile.png` in `.scratch/browser-qa/`.

Part comparisons: `node .scratch/browser-qa/part-comparison-check.cjs`; report (no longer kept), screenshot (no longer kept). The Python builder suite also checks batched comparisons against independent source-model evaluations, including unchanged tuned equipment and default/replacement configurations.

Stat response curves: the info button beside each main stat opens a curve for the displayed build, including attachment previews. See [response curves](../docs/mechanics/weapon_stat_response_curves.md#builder-integration) for probe semantics, effective/displayed points, interpretation and research exports.

Validation: `python -m unittest discover -s tests -p test_builder_server.py` now compares curve samples at 0/50/100/150 against the preserved M4A1 research exports for all three modes and all four stats, plus a tuned build and AN94 current point. `node tests/part_comparisons.mjs` checks safe recoil merging. `node .scratch/browser-qa/stat-response-check.cjs` verifies info buttons, current markers, +5 values, inspection, optimized-build plateaus and mobile layout; report (no longer kept).

Cost-target validation: `node .scratch/browser-qa/optimizer-targets.cjs`; report (no longer kept) covers automatic selection, the 50% gate, handling floor, real result application, desktop/tablet/mobile reachability, and Warfare/Operations inputs.

Solution overview and result lifecycle follow the [shared preview standard](../docs/builder/solution_preview.md), including score direction, synchronized performance cards and stale-response rejection. Changing weapons or starting a new Generate run clears previous results. Mode changes, edits, and tab switches retain them.

Saved builds: **Saved builds** in the toolbar opens the cookie library. Name and save the equipped weapon, or use **Save build** on a search result without equipping it. Each save includes weapon, mode, attachments, calibration, attachment locks and shot count. The library supports **Load**, **Replace** (using the build shown at the top of the dialog), and **Delete**. Loading restores the weapon/mode and validates the build against the current catalog before applying it; unsupported builds stay saved with an error. Saving retains the previous optimizer run; loading a different weapon/mode invalidates it.

Builds persist in this browser's first-party cookies for up to one year. Clearing cookies removes the library; it does not sync between browsers. The local app stores versioned compact data in chunks below individual cookie limits, with a 32,000-character / 40-cookie total application budget and up to four chunks per build. Replacement writes and checks the new copy before releasing old chunks, and blocked/failed writes show an error. The UI reports storage use and offers **Download current build & model JSON** as a separate backup. Names support Unicode. Cookie data is never treated as trusted catalog input.

The game-code lookup, published-code import and workshop-code features were removed at the user's request. Native code lookup/publication is outside project scope; the [research](../docs/archive/weapon_import_codes.md) is retained only as an archive. There are no gun-code API routes or game-code sync tools.

Validation: `node tests/saved_builds.mjs` covers reload, Unicode, multi-cookie saves, overwrite cleanup, blocked/partial writes, storage capacity, corrupted data and deletion. `node .scratch/browser-qa/saved-builds.cjs` uses actual source-model builds to check persistence across reloads, exact tuning/lock/mode/shot-count restoration, optimizer output saves, replacement/deletion, preserved results and desktop/mobile controls. Browser report (no longer kept).

Header controls: mode and weapon selection are centered in the top header. Tier/cost, Reset and Saved builds share the lower tab bar. Loadout status sits at the top center of the workbench without a separate layout row. Generate shows elapsed-time feedback in the result area while searching; API failures and empty responses appear there with retry available. Validation: `node .scratch/browser-qa/toolbar-generator-check.cjs`; report (no longer kept).

Preset objectives are defined in the [recoil contract](../docs/optimization/recoil_generator.md) (Highest Agility was [removed](../docs/archive/agility_optimizer.md) on 2026-12-21). All presets must follow the [shared solution presentation and context lifecycle](../docs/builder/solution_preview.md). The page is named **DF / Weapon Workshop**; main attribute 3 is labeled **Control** throughout the interface.

Historical (SCIP retired 2026-11-16; see the [SCIP reference](../docs/archive/scip_reference.md)): the reference exact solver used **exhaustive two-stage top-0.5% screening**: ordinary attachments first, then patch/laser completions per surviving base, all scored at default calibration. SCIP calibrates only the complete survivors. In this reference path, both exhaustive screens finish before the selected calibration budget starts; Cancel stops either stage. Static Worker progress and local streamed progress show counts and stage changes. The production Generate path uses bounded anytime shortlists and has no exact percentile gate. Screening can discard the best calibrated build, so results remain best found. See the [contract](../docs/archive/scip_reference.md).

UI controls (2026-11-15): equipped parts sort first, then ascending rarity and price. The optimizer's Lock selected attachments toggle captures all explicit equipped attachments, with tuning adjustable; clicking again unlocks them. The separate **Keep this slot as-is** action also covers default and empty slots. Quick/Standard/Thorough use 5/30/120 second calibration budgets after exhaustive screening. Detonation totals include shop weapon price; Operations totals use dated weapon quotes and report unavailable when absent. Preset display metadata lives in `presetTemplates`, and all presets share constraints and solution rendering. Source and model caveats are in the expandable footer. Response curves use rounded uniform ticks and pointer/keyboard inspection directly on axes.

The recoil chart overlays a draggable mannequin served from the [DFTTK CDN](https://dfttk.com/static/mannequin-C_1H_1qE.png). Its Distance slider follows DFTTK's `clamp(5 / distanceMetres, 0.05, 8)` target-size ratio, defaulting to 10 m (0.5 scale). Recoil paths fit the chart independently; the mannequin size follows the path's model-unit scale and may extend beyond the chart. See the [scale note](../docs/recoil/mannequin_scale.md) for derivation and limits.
