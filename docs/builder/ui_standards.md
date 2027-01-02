# Workshop UI standards

Rules for adding to or changing the live Workshop (`builder/`, shipped to GitHub Pages by `tools/build_github_pages.py`). They come from the 2026-12-02 live-site audit, which found the same widget written up to four times, and bugs caused by styling patches overriding each other.

## Modules: use these instead of writing your own

| Need | Use | Notes |
|---|---|---|
| Element by id, HTML escaping | `$`, `esc` from [`builder/ui/dom.js`](../../builder/ui/dom.js) | Escape every value interpolated into an HTML template. |
| Toggle buttons, segmented controls, single-choice button groups | `bindToggleGroup(buttons, dataKey, onSelect)`, `setPressed` from `ui/dom.js` | State lives in `aria-pressed`; CSS styles `button[aria-pressed=true]`. Used for the mobile Build/Weapon/Stats nav and the Core / Rails & optics switch. |
| Numbers, signed deltas, counts | `fmt`, `signed`, `plural` from [`ui/format.js`](../../builder/ui/format.js) | `fmt` renders missing values as `—`. Write `plural(n, '{n} slot kept', '{n} slots kept')`: both whole texts are translated. |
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
- **Buttons** get `type="button"` unless they submit a form. The next action is `button.primary`, and at most one is visible at a time (dialogs aside): Equip while a part is previewed, Find best build, then Apply build once results exist (the search button becomes **Change search**).
- **Numbers that arrive late go inside the button that is already there:** replace a card's children and keep its `<button>`, because a button redrawn while it is pressed loses the click. Test each such list with `replacedButtons` (`tests/site_check.cjs`).
- **State attributes:** `aria-pressed` for toggles, `aria-selected` for the Find a build/Edit by hand tabs, `hidden` for visibility, `aria-busy` on `<body>` while a request runs (`setBusy`).
- **Keyboard first:** an action that leads straight to typing moves focus to the input. Picking a slot focuses the part search, where Enter previews the top match and ↓ enters the list. Skip this on coarse pointers (`matchMedia('(pointer:fine)')`) so the on-screen keyboard does not cover the list.
- Status text goes through `status(message, isError)` (`#status`, `role="status"`). Optimizer feedback goes in `#results`.

## Display or control

A user must be able to tell from the look alone whether something can be clicked. Three looks for clickable things: **tabs** are text with a green underline, a **strip** (`.strip`) is one choice out of a few on a shared field, and everything else is a filled button.

| | Control (button, select, input, slot tile) | Readout (`.readout`: counts, badges, state) |
|---|---|---|
| Shape | A raised box: full `1px` border in `--control-line`, `4px` radius, `--raised` shadow | Never a box: a `3px` colour bar at the left edge, no other border, no radius |
| Fill | `--control`, lighter than any panel; tinted when pressed or selected. Typing fields are inset: `--field` | None |
| Hover | Border and fill change, pointer cursor | Nothing, default cursor |
| Colour | Neutral text unless pressed; `--accent` marks the pressed or main action | The meaning's colour: `--keep` kept, `--red` excluded, `--accent` preview |

- A readout and the control beside it never share a style, even about the same thing: `2 slots kept` is a readout, **Keep all equipped** is a button.
- A slot tile is a filled shape; an empty one invites with `+ Add` in `--accent`.
- Plain information (stat cards, option groups, result figures) has no box, only spacing and `--line` dividers, so a full border always means a control.
- `tests/builder_ui_browser.cjs` checks the readouts and the Keep button against this table.

## CSS

- **Show looks side by side.** For a new palette or layout, show the user two or three variants of the same screen in one message and build the one they pick (the 2026-12-22 palette took five rounds, one guess at a time).
- **Tokens** in `:root` (`--bg`, `--panel`, `--field`, `--line`, `--muted`, `--ink`, `--accent`, `--good`, `--red`, `--keep`, `--chart-*`). The palette is blue-black with a lime accent (user, 2026-12-22). `--accent` marks only the selected or next thing, `--good` (a blue-green, apart from the accent) and `--red` only better and worse, and rarity is a border, a stripe and a light tint on mounted slots. Optimizer constraints have fixed colours: `--keep` (blue) means a slot is kept as-is, and `--red` means a part is excluded. New rules use `var(--token)`; a new colour is a new token (`tools/check_syntax.py` fails a hex literal outside `:root`).
- **One section per component.** `style.css` was rewritten on 2026-12-22: sections follow page order, and each ends with its own media queries. Change a component in its section; do not append overrides at the end of the file.
- **Slot icons:** keep the `mask-*` longhands on `.default-slot-icon`. The Pages export turns each into its `background-*` twin, because the hosted atlas cannot be loaded as a mask.
- **Avoid ID selectors for layout.** An ID rule (`#slots-top {display:flex}`) silently beat the mobile hide rule. If you must override one, match its specificity on purpose and say so in a comment.
- **Workbench grid rows are `max-content`** (`.gun-canvas`), so socket rows never shrink below their tiles on short viewports. The short-viewport block (`max-height: 820px`) compacts tiles to keep 1366×768 laptops scroll-free.
- **Breakpoints** are the `CSS_WIDTHS` and `CSS_HEIGHTS` in `tools/check_syntax.py`, which fails any other: `760px` (mobile single pane), `1100px` (narrow desktop), `1300px` (compact header, gun bar on two rows), and a height query at `820px`.

## Find a build

The design and its reasons: [intuitive workflow](../superpowers/specs/2026-12-28-intuitive-workflow-design.md).

- **One column, in the order a player decides:** gun, mode, what matters most, budget (Operations), must-haves, then **More options** (closed). The panel shows no title or **Game mode** label, and the magazine size sits beside its label, to save height; closed, **More options** sticks above the search button, so a gun with many fields cannot hide it on a 1920×1080 screen. A setting most people never change goes under More options, and `updateOptimizerSummaries()` names it on the closed row once it is set.
- **Must-haves** come from the gun itself (`builder/find-build.js`): fire-rate parts, magazine sizes, sights with their risers, suppressor, laser. A field the gun has no use for is hidden. A part with a firing schedule shows its first and sustained rate ("450→626 rpm"), here and beside the gun's name; one that removes the delay before the first shot says "no firing delay". A part that moves the optic slot (the PKM's bullpup kit) has the sights measured again where it is. A fire-rate or sight pick equips and keeps the part; a magazine size is a rule for the search (`one_of`, `forbidden_item_ids`), so any magazine of that size may win.
- **Minimum velocity and range** are the first must-haves (`minimums` in `app.js`), so the registry keeps them off **+ Add limit** (`limit: false`). The grey text is the highest value a build with the other picks can have, proven by the solver on a worker of its own (`builder/reach.js`); `None` while it is unknown. A number over it turns the field red and the search waits; the page never changes the number.
- **`#clash`** appears in the footer when a search proves that no build fits: the settings reopen, a smallest set that cannot hold together is outlined (`[data-clash]`) and named, and each clashing stat gets the best value the other picks allow. Only proofs count: a search that ran out of time names nothing, and a question that did leaves just "No build meets all your limits." Changing a marked setting, the gun, the mode or the language clears it. A new must-have needs a key in `settingsInUse()`, `searchInput()` and `settingShown()`.
- **`#search-says`** states in one line what the next search will do. A new must-have adds its words there and to `#find-picks`.
- **Folding:** `foldSettings(false)` runs when results arrive: the settings become `#find-picks`, and **Change search** takes the search button's place, since the same search again finds the same build (`updateSearchButton()`). `clearResults()` reopens them.
- **Generate and Cancel** live in `.opt-footer`, fixed to the bottom of the panel.
- **Progress** renders as `.search-progress`: a headline, a `<progress>` bar and the detailed counters. An exact search fills the bar against its time budget. Coordinate passes can stop early, so their bar is indeterminate.
- **Results** say what the tiles do not: the proof, what the build gains and gives up against the stock gun (`#result-gains`, the points Performance displays), the price on a bar against the budget (`#result-price`; green, yellow above 80%, orange when over, `budgetBar()`; up to 5% over is allowed, so it is never shown as an error), then Apply. The part list to follow in the game is folded, open on phones; scores and solver facts go in **Search details**.
- **Solution preview:** on Find a build, the selected result fills the workbench tiles (`solutionModel()`), changed tiles are outlined, `#solution-badge` says the build is not equipped, and the budget in the gun bar is the previewed one. Edit by hand always shows the equipped build.
- **Wording:** the search *keeps* slots (blue, `--keep`) and *excludes* parts (red). Do not use "lock" in UI text.

## Gun bar and messages

- `.gun-bar` is the same on both tabs and never changes height: messages, prices and the preview badge go in `.workbench-note` under the gun.
- The gun's name is one line at every width (`.gun-button`, sized by its container).

## Languages

- Site text is written in English through `t('…')` (`builder/ui/i18n.js`), with `{name}` gaps instead of joined pieces. Markup in `index.html` is translated by `translatePage`. Every new text needs an entry in each `builder/languages/*.js`; `node tests/languages.mjs` lists what is missing or unused.
- Guns, parts and the game's own words come from the client (`gameName(id, english)`, `data/client_names_<code>.json`). A name the client lacks stays English; do not translate it.
- Rules test ids, never a shown text. Searches match both names (`matches`).
- Check a layout change in every language: Vietnamese labels are the longest.
- **To add a language:** `python tools/import_client_names.py --language <code>`, a `builder/languages/<code>.js`, and a line in `languages` in `i18n.js`.

## Calibration

- The equipped part of the selected slot is tuned in `#calibration`, under the parts list; there is no dialog. The optimizer tunes its own builds, so Find a build shows tuning on the slot tiles, read-only.
- `#tuning-effects` lists what the part's tuning changes against the same build with that part at default tuning. The reference build does not depend on the part's own sliders, so a drag reuses it. Every stat a slider can change is listed from the start (– while unchanged), so a drag never moves the sliders or the parts list.
- **Keep this slot** and **Exclude** sit right under the selected card. On a part being tried, **Keep this slot** equips it and keeps it.
- A part both kept and excluded shows a warning (`[data-conflict]`) under those buttons and above **Find best build**, with a button for each way out.
- A card's first line is what the part does to the gun's own numbers (damage, fire rate, velocity, magazine, range), then the four totals.
- Nothing inside `.part-card` takes the pointer. Pressing a card repaints its text, and a press on text that is replaced before release is never a click.
- Attachment rows grow with their effects. Never clamp `.part-name` or `.part-changes`.
- Both stat menus are grouped by `statFamilies` (`builder/detailed-stats.mjs`), which also drives the Custom conflict rule and the direction a new Custom stat starts with.

## Charts

Use the `.chart-grid`, `.chart-reference` (dashed default path), `.chart-series`, `.chart-point`, `.chart-band`, `.chart-marker`, `.chart-marker-label`, `.chart-caption`, `.chart-axis-label`, `.chart-cursor`, `.chart-cursor-point` and `.chart-readout` classes. The current build is always `--accent`. The default/reference build is always dashed `--chart-reference`.

## Labels and copy

- Stat labels are sentence case, with a unit suffix in parentheses (`ADS time (ms)`, `Breath sway (°)`). `pts` and model `units` take no suffix. Named metrics keep capitals: Gun Stability, Camera Stability, Control, Handling, Stability, Accuracy.
- Ellipses are `…`. Results are labelled **certified** or **Best found** (see `AGENTS.md`).

## Testing a UI change

1. `python tools/build_github_pages.py --output .scratch/<dir>`, then serve it with `tools/serve_github_pages_preview.py` (see the `local-preview` skill).
2. `node tests/find_build_browser.cjs` (the Find a build flow, and nothing cut at five sizes in every language), `node tests/builder_ui_browser.cjs` (socket layout at 1920/1440/1366/1024/390, mobile slot groups, registry labels, dialog closing, saving an exact result) and `node tests/github_pages.cjs`, both with `STATIC_SITE_URL` set.
3. `node tools/ui_shots.cjs [name filter]`, also with `STATIC_SITE_URL`: screenshots each main state at six widths into `.scratch/ui-shots/` and fails on clipped text, sideways scroll, two primary buttons or console errors. Then look at the images.
