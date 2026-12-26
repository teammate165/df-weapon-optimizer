# Workshop UI standards

Rules for adding to or changing the live Workshop (`builder/`, shipped to GitHub Pages by `tools/build_github_pages.py`). They come from the 2026-12-02 live-site audit, which found the same widget written up to four times, and bugs caused by styling patches overriding each other.

## Modules: use these instead of writing your own

| Need | Use | Notes |
|---|---|---|
| Element by id, HTML escaping | `$`, `esc` from [`builder/ui/dom.js`](../../builder/ui/dom.js) | Escape every value interpolated into an HTML template. |
| Toggle buttons, segmented controls, single-choice button groups | `bindToggleGroup(buttons, dataKey, onSelect)`, `setPressed` from `ui/dom.js` | State lives in `aria-pressed`; CSS styles `button[aria-pressed=true]`. Used for the mobile Parts/Weapon/Stats nav and the Core / Rails & optics switch. |
| Numbers, signed deltas, counts | `fmt`, `signed`, `plural` from [`ui/format.js`](../../builder/ui/format.js) | `fmt` renders missing values as `—`. Write `plural(n, 'slot')`, never `` `${n} slots` ``. |
| Modal dialogs | `openDialog`, `createDialog`, `dialogHeading` from [`ui/dialog.js`](../../builder/ui/dialog.js); `initDialogs()` runs once in `app.js` | Every dialog closes with Escape, a backdrop click, or a `[data-dialog-close]` button labelled **Close**. Do not add `onclick=…close()` handlers. |
| Hover/focus tooltips and info cards | `createPopover({id, className, width, placement})` from [`ui/popover.js`](../../builder/ui/popover.js) | `placement: 'side'` (part comparisons) or `'above'` (info buttons). The popover manages `aria-describedby`, and with `expands: true` also `aria-expanded`. It clamps to the viewport. |
| SVG charts | `svgEl`, `niceStep` from [`ui/svg.js`](../../builder/ui/svg.js), plus the `.chart-*` classes | Colours come from CSS classes and tokens. Never pass `fill`/`stroke` hex values from JS. See [Charts](#charts). |
| Stat names, units, better direction | [`builder/stat-definitions.js`](../../builder/stat-definitions.js) | The only place a stat label is written. `statLabel(path)` gives `Label (unit)`. `cardSections` (stats pane: cards of named rows with captioned values in fixed columns, one layout table) and `statChanges` (tooltips) share `statRowPlan`, so a merged or replaced row behaves the same in both. A stat the card layout does not place shows under Other. |
| Response charts (main stat, calibration slider, damage over distance) | `createStatResponseView` in [`builder/stat-response-view.js`](../../builder/stat-response-view.js); curves from `tools/builder_stat_response.mjs` | One dialog and one curve shape for every kind. Add a curve kind there, not a new chart dialog. |
| Recoil path chart | `createRecoilChart` in [`builder/recoil-chart.js`](../../builder/recoil-chart.js) | Owns the mannequin, its stored position and distance. |

A new stat appears everywhere once it has a `statDefinitions` entry. A stat with no entry is not shown. This is what removed the raw `randomKick` / `springKick` labels.

## Markup

- **Dialogs** are `<dialog id="…-dialog">` with a `.pane-heading` first child holding an `h2` and `<button type="button" data-dialog-close>Close</button>`. Keep the existing close button ids, which the browser tests use.
- **Static structure goes in `index.html`**, not in JS `innerHTML` on first render. The slot-group switch moved there in this audit.
- **Buttons** get `type="button"` unless they submit a form. The next action is `button.primary`, and at most one is visible at a time (dialogs aside): Equip while a part is previewed, Generate, then Apply build once results exist (Generate becomes "Search again").
- **State attributes:** `aria-pressed` for toggles, `aria-selected` for the Builder/Optimizer tabs, `hidden` for visibility, `aria-busy` on `<body>` while a request runs (`setBusy`).
- **Keyboard first:** an action that leads straight to typing moves focus to the input. Picking a slot focuses the part search, where Enter previews the top match and ↓ enters the list. Skip this on coarse pointers (`matchMedia('(pointer:fine)')`) so the on-screen keyboard does not cover the list.
- Status text goes through `status(message, isError)` (`#status`, `role="status"`). Optimizer feedback goes in `#results`.

## Display or control

A user must be able to tell from the look alone whether something can be clicked.

| | Control (button, select, input, slot tile) | Readout (`.readout`: counts, badges, state) |
|---|---|---|
| Shape | A raised box: full `1px` border in `--control-line`, `4px` radius, `--raised` shadow | Never a box: a `3px` colour bar at the left edge, no other border, no radius |
| Fill | `--control`, lighter than any panel; tinted when pressed or selected. Typing fields are inset: `--field` | None |
| Hover | Border and fill change, pointer cursor | Nothing, default cursor |
| Colour | Neutral text unless pressed; `--accent` marks the pressed or main action | The meaning's colour: `--keep` kept, `--red` excluded, `--accent` preview |

- A readout and the control beside it never share a style, even about the same thing: `2 slots kept` is a readout, **Keep all equipped** is a button.
- Plain information (stat cards, option groups, result figures) has no box, only spacing and `--line` dividers, so a full border always means a control.
- `tests/builder_ui_browser.cjs` checks the readouts and the Keep button against this table.

## CSS

- **Show looks side by side.** For a new palette or layout, show the user two or three variants of the same screen in one message and build the one they pick (the 2026-12-22 palette took five rounds, one guess at a time).
- **Tokens** in `:root` (`--bg`, `--panel`, `--field`, `--line`, `--muted`, `--ink`, `--accent`, `--good`, `--red`, `--keep`, `--chart-*`). The palette is blue-black with a lime accent (user, 2026-12-22). `--accent` marks only the selected or next thing, `--good` and `--red` only better and worse, and rarity is a border, a stripe and a light tint on mounted slots. Optimizer constraints have fixed colours: `--keep` (blue) means a slot is kept as-is, and `--red` means a part is excluded. New rules use `var(--token)`; a new colour is a new token (`tools/check_syntax.py` fails a hex literal outside `:root`).
- **One section per component.** `style.css` was rewritten on 2026-12-22: sections follow page order, and each ends with its own media queries. Change a component in its section; do not append overrides at the end of the file.
- **Slot icons:** keep the `mask-*` longhands on `.default-slot-icon`. The Pages export turns each into its `background-*` twin, because the hosted atlas cannot be loaded as a mask.
- **Avoid ID selectors for layout.** An ID rule (`#slots-top {display:flex}`) silently beat the mobile hide rule. If you must override one, match its specificity on purpose and say so in a comment.
- **Workbench grid rows are `max-content`** (`.gun-canvas`), so socket rows never shrink below their tiles on short viewports. The short-viewport block (`max-height: 820px`) compacts tiles to keep 1366×768 laptops scroll-free.
- **Breakpoints** are the `CSS_WIDTHS` and `CSS_HEIGHTS` in `tools/check_syntax.py`, which fails any other: `760px` (mobile single pane), `1100px` (narrow desktop), `1300px` (compact header and weapon stats), and a height query at `820px`.

## Optimizer panel

- **Three groups, in decision order:** `#goal-group` (objective, weights), `#requirements-group` (budget, minimum stats, sub stat limits, fire-rate exclusion, kept slots and excluded parts) and `#search-group` (method, time or pass budget). Each is a `<details class="opt-group">`. Its `<summary>` holds a number, a title, an optional `.opt-hint` of two or three words shown while open (longer help goes in the group's **i** card), and an `.opt-summary` shown while folded. `updateOptimizerSummaries()` keeps the summaries current. A new setting goes into the group it belongs to and should appear in that group's summary.
- **Folding:** `foldSettings(false)` runs when results arrive, so the builds sit right under three one-line summaries. `clearResults()` reopens the groups, which covers a new run and a change of objective, weapon or mode; loading a saved build also reopens them.
- **Generate and Cancel** live in `.opt-footer`, which is fixed to the bottom of the panel. `#keep-reminder` sits right above them: it says the search will choose the sight and the magazine, each with a button to the slot (or to keep the equipped part), until that slot is kept.
- **Progress** renders as `.search-progress`: a headline, a `<progress>` bar and the detailed counters. An exact search fills the bar against its time budget. Coordinate passes can stop early, so their bar is indeterminate.
- **Solution preview:** on the Optimizer tab, the selected result's attachments fill the workbench tiles (`solutionModel()`), changed tiles are outlined, `#solution-badge` says the build is not equipped, and `#cap` shows the previewed cost prefixed with `PREVIEW ·`. The Builder tab always shows the equipped build.
- **Wording:** the optimizer *keeps* slots (blue, `--keep`) and *excludes* parts (red). Do not use "lock" in UI text.

## Calibration

- The equipped part of the selected slot is tuned in `#calibration`, under the parts list; there is no dialog. The optimizer tunes its own builds, so the Optimizer tab shows tuning on the slot tiles, read-only.
- `#tuning-effects` lists what the part's tuning changes against the same build with that part at default tuning. The reference build does not depend on the part's own sliders, so a drag reuses it.
- Attachment rows grow with their effects. Never clamp `.part-name` or `.part-changes`.
- Both stat menus are grouped by `statFamilies` (`builder/detailed-stats.mjs`), which also drives the Custom conflict rule and the direction a new Custom stat starts with.

## Charts

Use the `.chart-grid`, `.chart-reference` (dashed default path), `.chart-series`, `.chart-point`, `.chart-band`, `.chart-marker`, `.chart-marker-label`, `.chart-caption`, `.chart-axis-label`, `.chart-cursor`, `.chart-cursor-point` and `.chart-readout` classes. The current build is always `--accent`. The default/reference build is always dashed `--chart-reference`.

## Labels and copy

- Stat labels are sentence case, with a unit suffix in parentheses (`ADS time (ms)`, `Breath sway (°)`). `pts` and model `units` take no suffix. Named metrics keep capitals: Gun Stability, Camera Stability, Control, Handling, Stability, Accuracy.
- Ellipses are `…`. Results are labelled **certified** or **Best found** (see `AGENTS.md`).

## Testing a UI change

1. `python tools/build_github_pages.py --output .scratch/<dir>`, then serve it with `tools/serve_github_pages_preview.py` (see the `local-preview` skill).
2. `node tests/builder_ui_browser.cjs` (socket layout at 1920/1440/1366/1024/390, mobile slot groups, registry labels, dialog closing, saving an exact result) and `node tests/github_pages.cjs`, both with `STATIC_SITE_URL` set.
3. `node tools/ui_shots.cjs [name filter]`, also with `STATIC_SITE_URL`: screenshots each main state at six widths into `.scratch/ui-shots/` and fails on clipped text, sideways scroll, two primary buttons or console errors. Then look at the images.
