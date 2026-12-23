# Workshop UI Overhaul Implementation Plan

> Executed natively in one session (user: "go", 2026-12-22). No commits until the user asks; the tree also holds unrelated solver changes.

**Goal:** calibration beside the selected part, one obvious next action, controls that look like controls, family-grouped stat menus, no clipped effects.

**Architecture:** the static page and its modules stay; `index.html` structure and `app.js` renderers change, and `style.css` is rewritten by component. Stat families become one table in `detailed-stats.mjs`.

**Spec:** [design](../../superpowers/specs/2026-12-22-workshop-ui-overhaul-design.md)

## Global Constraints

- No change to solver, scoring, request, export-data or saved-build formats.
- Follow `docs/builder/ui_standards.md`; keep existing element ids unless the spec removes them.
- Do not touch the uncommitted solver files.

## Review Focus

- Fast slider drags: a stale answer must not replace newer stats or the slider position.
- Changing slot, weapon or preview while the default-tuning comparison is loading: no stats from the old part.
- A part with many effects at 390 px: the row grows and nothing is cut.
- A saved Custom list with a conflict still loads and shows the existing message.
- `setBusy` re-enabling controls must not leave a second primary button or a dead slider.

## Tasks

### 1. Families and menus
Files: `builder/detailed-stats.mjs`, `custom-objective.js`, `detailed-limits.js`; test `tests/stat_families.mjs`.
- [x] Test: `statFamilies` covers every `customChoiceIds()` id once; `familyDirection(objective, stat)` returns the agreeing direction (`[{adsTime, higher}]`, `adsSpeed` → `lower`), and the registry default with no family entry or for `hitGunSway`; `familyConflict` results unchanged.
- [x] Implement `statFamilies`, `familyDirection(objective, stat) -> 'lower'|'higher'`; both menus render `<optgroup>`.

### 2. Calibration section
Files: `builder/index.html`, `app.js`; test `tests/builder_ui_browser.cjs`.
- [x] Test: selecting a tuned slot shows its sliders without a dialog; moving one changes `#stats` and lists only changed stats with `benefit`/`loss`; Reset restores default; previewing shows "Equip to calibrate"; tiles show tuning; `#calibration-dialog` is gone.
- [x] Implement in `renderTuning`, with the default-tuning comparison from `api('evaluate')` and `statChanges`; weapon facts move beside the weapon name.

### 3. Workflow and effects
Files: `builder/index.html`, `app.js`; same test.
- [x] Test: tab text without numbers; exactly one visible `button.primary` before a search, after it, and in the Builder during a preview (none without one); "Search details" collapsed with proof status outside it; no part row with `scrollHeight > clientHeight`.

### 4. Stylesheet
Files: `builder/style.css`, `docs/builder/ui_standards.md`, `builder/README.md`.
- [x] Rewrite by component; screenshots at 1920, 1440, 1366, 1024 and 390 px; existing layout tests pass.

### 5. Verification
- [x] Portable, data and browser suites; fresh export previewed in Chrome; `TODO.md` entry.
