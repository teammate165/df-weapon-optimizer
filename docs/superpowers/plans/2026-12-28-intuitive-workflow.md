# "Find a build" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Workshop opens on one panel that leads to a good build, with clearer controls and three languages.

**Architecture:** `index.html` keeps the page's static structure and `app.js` its state and rendering. The must-haves and the sight window move into a new `builder/find-build.js`; text lookup into `builder/ui/i18n.js`. Picks are ordinary equipped, kept slots; only the magazine size, the suppressor and the laser are search rules.

**Tech Stack:** Plain ES modules, no bundler; Playwright (`tests/*.cjs`) and Node tests.

**Spec:** `docs/superpowers/specs/2026-12-28-intuitive-workflow-design.md`

**Execution:** inline in this session (the user said "lets go"); the tasks share `app.js`, so they do not split across workers.

## Global Constraints

- Results keep their *certified* or *Best found* label. No per-weapon special cases.
- Do not edit `solver/`, packs, `TODO.md` or `builder/detailed-stats.mjs`. Never push, merge or deploy.
- Logic never reads a translated name; a missing text shows in English.
- Tests: at most 4 low-priority threads, not while `DeltaForceClient` runs.
- Breakpoints stay 760, 1100, 1300 px and height 820 px; colours only as `:root` tokens.

## Review Focus

- Changing the gun or mode while a sight, size or fire part is picked: the picks clear, no stale rule reaches the search (Task 4).
- A magazine size that another pick rules out: the search says no build fits, and the size stays visible to change (Task 4).
- Cancelling the sight window: the build is unchanged (Task 4).
- A blocked or empty browser store, or a language file that fails to load: the page still opens, in English (Task 6).
- An imported or saved build: the panel shows its fire parts and sight as they are, and the kept ones as picks (Task 4).

---

### Task 1: Lost clicks

**Files:** Modify `builder/style.css` (Parts browser), Test `tests/find_build_browser.cjs` (new; add to `BROWSER` in `tools/run_tests.py`).

- [ ] Test: press the mouse on the first `.part-changes span` of an unfocused card, wait 150 ms, release; the card gets `aria-pressed="true"`. Expect FAIL.
- [ ] `.part-card>* {pointer-events: none}`. Expect PASS. Commit.

### Task 2: Text lookup

**Files:** Create `builder/ui/i18n.js`, `builder/languages/vi.js`, `builder/languages/zh-Hans.js`; Test `tests/languages.mjs` (new, in `tools/run_tests.py`).

**Produces:**
- `t(text, gaps = {}) -> string`: the chosen language's text, else English; `{name}` gaps filled.
- `language() -> 'en'|'vi'|'zh-Hans'`, `languages: {code: label}`, `setLanguage(code) -> Promise` (loads `languages/<code>.js` and `data/client_names_<code>.json`; keeps English on failure), `firstLanguage(stored, preferred: string[]) -> code`.
- `gameName(id, english) -> string`, `translatePage(root)` (text nodes, `title`, `placeholder`, `aria-label`), `matches(query, ...names) -> boolean` (accents and case optional).

- [ ] Test: `firstLanguage('', ['zh-CN']) === 'zh-Hans'`, `(['zh-TW']) === 'en'`, `(['vi-VN']) === 'vi'`, `('vi', ['en']) === 'vi'`; `matches('bang dan', 'Băng Đạn')`; gaps fill in any order; a missing text returns English.
- [ ] Test: every string literal passed to `t(` in `builder/**/*.js`, every text and translated attribute in `index.html`, and every stat label, unit word and socket name has an entry in both files, with the same gaps.
- [ ] Implement; commit with the texts that exist so far.

### Task 3: Page structure and bars

**Files:** Modify `builder/index.html`, `builder/style.css`, `builder/app.js`; Test `tests/find_build_browser.cjs`.

- [ ] Test: Find a build is open first; a gun change keeps each tab; every gun name fits one line at 1920, 1024 and 390 px; the gun bar has the same height with and without a preview and on both tabs; no sideways scroll at the five widths.
- [ ] Site bar, gun bar (five columns, `#budget`, view strip, `#reset`), mat, `--good`, strips, picture grid in `#weapon-dialog`, `.gun-button` in both panels, message under the gun, phone pane "Build", last gun and mode in `localStorage`.
- [ ] Commit.

### Task 4: The Find a build panel

**Files:** Create `builder/find-build.js`; Modify `builder/app.js`, `builder/generate-run.mjs`, `builder/part-labels.js`, `builder/index.html`, `builder/style.css`; Test `tests/find_build_browser.cjs`, `tests/fire_rate_selection.mjs` if it covers the old switch.

**Produces:** `createFindBuild({api, getState, equip, name, onChange}) -> {render(), clear(), request(), summary()}`; `equip(rows: [{slotPath, itemId}], keep: boolean) -> Promise` in `app.js`; `riserIds` in `part-labels.js`; `prepareRequest` passes `one_of`.

- [ ] Test: fire picks combine, swap and bring a parent (CI-19, QCQ171, M700, SVCH); the Compound Bow hides the rows it lacks; a size sends every magazine of that size as `one_of`; a sight with a riser, and a stacked riser, mount, keep and clear together; the dialog keeps its box while the list changes; the five Review Focus lines.
- [ ] Test: `riserIds` equals the catalog's scope parts whose English name has "Riser".
- [ ] Implement; the "Keep the fire rate" switch goes, and unpicked fire parts are always switched off. Commit.

### Task 5: Results, cards, tiles, Performance

**Files:** Modify `builder/app.js`, `builder/part-comparisons.js`, `builder/style.css`; Test `tests/find_build_browser.cjs`, `tests/builder_ui_browser.cjs`.

- [ ] Test: cards show the five weapon changes above the main stats; the checklist lists every equipped part of the result in slot order with its tuning; proof label and price present; settings fold behind "Change"; "Show all stats" is remembered; one primary button at a time; empty tiles say "+ Add".
- [ ] Implement; commit.

### Task 6: Languages on the page

**Files:** Modify every `builder/*.js` that shows text, both language files; Test `tests/find_build_browser.cjs`, `tests/languages.mjs`.

- [ ] Test: switching keeps gun, build and tab, and sets `lang`; no English text without an entry is left on either tab, in results or in dialogs; search finds a part by either name; the layout checks of Task 3 pass in all three languages; a failed language file leaves the page in English.
- [ ] Implement; commit.

### Task 7: Standards, suites, preview

- [ ] Update `docs/builder/ui_standards.md` and the existing browser tests to the new structure.
- [ ] `python tools/run_tests.py --changed` and `--browser` pass; screenshots read at five widths.
- [ ] Preview on port 8770 for the user; then the report with the `TODO.md` lines.
