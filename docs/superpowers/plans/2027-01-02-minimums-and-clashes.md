# Minimum velocity and range, and clashing settings: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find a build has fields for the least velocity and range that show what the gun can reach, and a search that proves nothing fits marks the settings that clash.

**Architecture:** A new DOM-free `builder/reach.js` asks the exact solver small questions (Custom, one stat, `max_only`) through its own client, so it never blocks a search. `app.js` gets one function that builds the search request with any settings left out; the search, the grey tops and the clash finder all use it.

**Tech Stack:** Plain ES modules, no bundler; Node tests (`tests/*.mjs`) and Playwright (`tests/*.cjs`).

**Spec:** `docs/superpowers/specs/2027-01-02-auto-budget-and-minimums-design.md`, Layout and Part 1. Part 2 (Auto budget) gets its own plan: its solver prototype must pass the 30 s gate first, and can show the rule needs changing.

**Look:** `.scratch/auto-budget-proto/proto.js` and `make.py` are the throwaway prototype the user approved. Take wording and styles from them, not structure.

## Global Constraints

- No change to `solver/` or `tools/`. No per-weapon special cases.
- Empty field: no limit. A typed number is never changed by the page.
- Tops are shown rounded down to one decimal. A limit typed as the shown top asks for the true top at most.
- A clash is named only from proofs (`solver.infeasible`), never from a timeout.
- Every text goes through `t()` with an entry in `vi.js` and `zh-Hans.js`. Logic reads ids, never text.
- Colours are `:root` tokens; breakpoints stay 760, 1100, 1300 px and height 820 px.
- Commits stay local on `source`; never push or deploy. Leave the uncommitted `docs/handoff.md` and `docs/research/2027-01-02-simulated-test-player.md` out of them.

## Review Focus

- The shown top typed exactly (61.6 when the true top is 61.5999…): a build is found (Task 1).
- Picks changed while tops are being worked out: the old answer is dropped (Task 3).
- **Find best build** pressed before the tops are known: the search runs (Task 3).
- The probe worker fails to load: the boxes say "None" and searching still works (Task 3).
- The language changed while a red note or clash is shown: no text stays in the old language (Task 4).

---

### Task 1: The questions, without a page

**Files:** Create `builder/reach.js`, `tests/reach.mjs`.

**Interfaces, produces:**
- `shownTop(value: number): number`: rounded down to 0.1, forgiving 1e-7 of float noise.
- `asked(typed: number, top?: number): number`: the limit to send.
- `probe(request, stat, direction): object`: the request as a Custom `max_only` exact search of 10 s for `stat`, without `weights`, `objective_weights`, `all_round`, `quick_build` and `run_id`.
- `answer(result): {value?: number, impossible: boolean}`: `value` only from a certified row; `impossible` only from `solver.infeasible`.
- `async findClash(keys: string[], impossible: (without: Set<string>) => Promise<boolean>): Promise<string[]>`: a smallest clashing set, in the order of `keys`.

- [ ] **Step 1: Write the failing test** `tests/reach.mjs`

```js
import assert from 'node:assert/strict';
import {answer, asked, findClash, probe, shownTop} from '../builder/reach.js';

assert.deepEqual([965.25, 61.599999999, 60].map(shownTop), [965.2, 61.6, 60]);
assert.equal(asked(61.6, 61.599999999), 61.599999999);
assert.equal(asked(50, 61.6), 50);
assert.equal(asked(50, undefined), 50);

const base = {weapon_id: 'x', mode: 'sol', budget: 5, fixed: [], stat_limits: {adsTime: 250}, weights: {}, all_round: true, quick_build: true, run_id: 'r'};
assert.deepEqual(probe(base, 'velocity', 'higher'), {weapon_id: 'x', mode: 'sol', budget: 5, fixed: [], stat_limits: {adsTime: 250},
  preset: 'custom', objective: [{stat: 'velocity', direction: 'higher'}], max_only: true, search_method: 'exact_ordinary_staged', time_limit_seconds: 10});
assert(base.all_round, 'the request itself is not changed');

const row = {status: 'best_found', certified: true, objective_values: [900]};
assert.deepEqual(answer({results: [row], solver: {infeasible: false}}), {value: 900, impossible: false});
assert.equal(answer({results: [{...row, certified: false}], solver: {infeasible: false}}).value, undefined);
assert.deepEqual(answer({results: [{status: 'not_found'}], solver: {infeasible: true}}), {value: undefined, impossible: true});

// A clash of a, c and d; b and e have no part in it.
const clash = without => Promise.resolve(!['a', 'c', 'd'].some(key => without.has(key)));
assert.deepEqual(await findClash(['a', 'b', 'c', 'd', 'e'], clash), ['a', 'c', 'd']);
// Two separate clashes: one is named.
const two = without => Promise.resolve(!(without.has('a') || without.has('b')) || !(without.has('c') || without.has('d')));
assert.deepEqual(await findClash(['a', 'b', 'c', 'd'], two), ['c', 'd']);
// Nothing the player set is to blame.
assert.deepEqual(await findClash(['a', 'b'], async () => true), []);
console.log('PASS');
```

- [ ] **Step 2:** `node tests/reach.mjs`. Expected: fails, `builder/reach.js` not found.
- [ ] **Step 3: Implement the five functions.** `findClash` goes through `keys` once: try with this key also left out, and keep it out if that is still impossible.
- [ ] **Step 4:** `node tests/reach.mjs`. Expected: `PASS`.
- [ ] **Step 5: Commit** both files: "Ask the solver what a gun can reach and which settings clash".

### Task 2: One request builder

**Files:** Modify `builder/generate-run.mjs` (export `prepareRequest`), `builder/app.js` (`$('generate').onclick`), `builder/find-build.js` (`rules`). Test `tests/generate_run.mjs`, `tests/find_build_browser.cjs`.

**Interfaces, produces:**
- `prepareRequest(input, context)`: exported as it is.
- In `app.js`, `searchInput(without = new Set()): {input, context}`: what the page asks for, without goal, method or time, leaving out the named settings. `prepareRequest(input, context)` gives the request. Keys: `velocity`, `effectiveRange`, `limit:<stat id>`, `minimum:<control|handling|stability|accuracy>`, `budget`, `kept`, `excluded`, `fire`, `size`, `sight`, `suppressor`, `laser`.
- `settingsInUse(): string[]`: those keys that are set now, in that order.
- `findBuild.rules(without)`: honours `fire` (no picked part kept), `size` (no size rule) and `sight` (sights allowed again).
- `NO_CAP = 10_000_000`: the attachment budget when `budget` is left out.

Minimum stats and sub stat limits move from the click handler into `searchInput`. A chosen sight is a kept slot, so `kept` covers it; `sight` is **No sight** only.

- [ ] **Step 1: Pin today's request.** In `tests/find_build_browser.cjs`, add a check "the search asks for every pick" with the existing `nextSearch`: M4A1, Operations, a magazine size, No sight, suppressor required, no laser, minimum control 40, an ADS limit of 400. Assert `stat_limits`, `minimum_stats`, `suppressed`, `one_of`, `budget` and the sorted `forbidden_item_ids` against the values today's page gives. Run it before changing anything; expected: pass.
- [ ] **Step 2: Add to `tests/generate_run.mjs`** that the exported `prepareRequest(input, context)` deep-equals `result.request` for the unmutated input. Expected: fails, no such export.
- [ ] **Step 3: Implement,** with the click handler building its request from `searchInput()`.
- [ ] **Step 4:** run `python tools/run_tests.py generate_run` and `python tools/run_tests.py --browser find_build`. Expected: both pass.
- [ ] **Step 5: Commit:** "Build the search request in one place".

### Task 3: The two fields

**Files:** Modify `builder/index.html`, `builder/app.js`, `builder/style.css`, `builder/detailed-stats.mjs`, `builder/languages/vi.js`, `builder/languages/zh-Hans.js`, `docs/builder/ui_standards.md`. Test `tests/find_build_browser.cjs`, `tests/builder_ui_browser.cjs`.

**Interfaces:** consumes Tasks 1 and 2. Produces `askProbe(request, stat, direction): Promise<{value?, impossible}>` in `app.js`: questions run one after another on a second `createClient()`, made at the first question.

**Decisions:**
- Markup: a `.field-pair` first under **Your must-haves**, inputs `#min-velocity` and `#min-range`, notes `#min-velocity-note` and `#min-range-note` (`role="alert"`, in `aria-describedby`).
- Registry: `panel: true` on `velocity` and `effectiveRange`, and `limitChoiceIds` leaves those out. `customChoiceIds` does not change.
- Budget: the label becomes `Budget with gun`; `#budget-help` and its text go, in all three languages.
- Tops are asked again 300 ms after the last change of gun, mode, pick, budget or the other minimum, never during a search. The question leaves out the field's own minimum, all sub stat limits and all minimum stats; the other minimum is left out too while it is over its own top.
- Over the top: `aria-invalid`, the note, and **Find best build** focuses the field without searching.
- Changing the gun empties both fields, like the other must-haves; changing the mode keeps them.
- A stat in `ignored_stat_ids` disables its field, with `This gun has no {data}.` as the note.

**Texts:** `Min. velocity`, `Min. range`, `Budget with gun`, `up to {n}`, `This gun reaches {value} at most with your picks.`, `At least {value} bullet speed.`, `At least {value} range.`

- [ ] **Step 1: Write the failing checks** in `tests/find_build_browser.cjs`. First make `nextSearch` skip probes (`max_only` with `preset: 'custom'`), or it catches one as the search.
  - "minimums show the top": M4A1, Operations: both placeholders match `/^up to [\d.]+$/` within 10 s. ASh-12: after typing the shown velocity top, the range placeholder falls.
  - "a minimum over the top waits": type the top + 1: `aria-invalid="true"`, the note shows, and **Find best build** posts no search. Type the shown top: a build is found with at least that velocity.
  - "picks change the top": requiring a suppressor while a question runs ends with the same placeholder as requiring it first.
  - "no top, still a search": block `solver.wasm` for the second worker only: the placeholder is `None`, and the search posts its request.
  - "minimums reach the search": `stat_limits` holds both; changing the gun empties both.
  - At every width in `widths`: the panel does not scroll sideways, in all three languages.
- [ ] **Step 2: Update `tests/builder_ui_browser.cjs`:** the label is `Budget with gun`, `#budget-help` is gone, and `#stat-picker` offers neither stat while `#custom-objective-add` offers both.
- [ ] **Step 3:** run both files with `python tools/run_tests.py --browser <name>`. Expected: the new checks fail.
- [ ] **Step 4: Implement,** then add the fields and the `panel` flag to `ui_standards.md`, Find a build.
- [ ] **Step 5:** run `python tools/run_tests.py languages`, `python tools/run_tests.py detailed_stat` and both browser files. Expected: all pass.
- [ ] **Step 6: Commit:** "Show the least velocity and range on the panel, with what the gun can reach".

### Task 4: Name the clash

**Files:** Modify `builder/index.html`, `builder/app.js`, `builder/style.css`, `builder/languages/vi.js`, `builder/languages/zh-Hans.js`, `docs/builder/ui_standards.md`. Test `tests/find_build_browser.cjs`.

**Interfaces:** consumes `findClash`, `searchInput`, `settingsInUse`, `askProbe`. Produces `clearClash()`.

**Decisions:**
- After a search with `solver.infeasible`, the settings open again and `#clash` (`.conflict`, `role="alert"`, in `.opt-footer`) says what is going on. `impossible(without)` asks for the highest velocity of `prepareRequest(searchInput(without))`.
- Each clashing control gets `data-clash` (a red outline); **More options** opens if one is inside. For each clashing stat limit, ask its best value with that one left out, and show it rounded to 0.1 towards what is reachable.
- Texts: `No build meets all your picks. Finding which ones clash…`, `{list} clash.`, `With {others}, {stat} reaches {value} at most.`, `With {others}, {stat} gets down to {value} at best.`, `{setting}: no build of this gun does that.`, `The mod budget of {budget} counts too.` (Detonation). Lists are joined by `Intl.ListFormat(locale())`.
- A new search, a change to a marked control, or a change of gun, mode or language clears it. An answer that comes after that is dropped.

- [ ] **Step 1: Write the failing checks:**
  - "a clash is marked": M250, Operations, 500,000, ADS time 250, velocity 900: `[data-clash]` is exactly those three controls, and `#clash` names a best velocity below 900 and a best ADS time above 250. Typing the named velocity finds a build. Skip with a message if prices make the three fit.
  - "a mark goes when its setting changes": typing in a marked field clears every mark and the text.
  - "a timeout names nothing": with a result whose `solver.infeasible` is false, `#clash` stays hidden.
  - "language": switching to Vietnamese with a clash shown leaves no clash text.
- [ ] **Step 2:** run it. Expected: the new checks fail.
- [ ] **Step 3: Implement,** and describe `#clash` in `ui_standards.md`.
- [ ] **Step 4:** run `python tools/run_tests.py --browser find_build` and `python tools/run_tests.py languages`. Expected: pass.
- [ ] **Step 5: Commit:** "Mark the settings that clash when no build fits".

### Task 5: Say why All-Round became Low Recoil

**Files:** Modify `builder/app.js`, `builder/results.js`, both language files. Test `tests/find_build_browser.cjs`.

**Interfaces:** consumes `findClash`, `searchInput`, `settingsInUse`. Produces `state.results.fallback_cause?: string[]` (setting keys).

**Decisions:**
- Runs only when `all_round.level` is null, `all_round.tried` is set and the player set something. The result shows at once; the cause is added to `#all-round-result` when known: `Your picks rule it out: {list}.`
- `impossible(without)` runs the All-Round search itself on the probe client and stops it at the first sign: progress in the `quick` phase with a finite `incumbent` means a build fits; the `maximum` phase means All-Round gave up. Anything else counts as not proven.
- At most 15 s in all. Out of time, or nothing to blame: today's note stays.

- [ ] **Step 1: Check the signs.** Log progress of an All-Round search on the M4A1 (fits) and on the Desert Eagle at its top velocity (falls back). If `quick` never carries a finite `incumbent`, stop and ask the user whether to drop this task: the alternative needs a change in `tools/`.
- [ ] **Step 2: Write the failing check** "a setting that rules All-Round out is named": Desert Eagle, Operations, velocity at its shown top: `#all-round-result` names the velocity. A gun that falls back with nothing set keeps today's text.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run `python tools/run_tests.py --browser find_build` and `python tools/run_tests.py languages`. Expected: pass.
- [ ] **Step 5: Commit:** "Say which setting rules All-Round out".

### Task 6: Check the whole, and show it

- [ ] **Step 1:** side by side: `python tools/run_tests.py` and `python tools/check_syntax.py`; then `python tools/run_tests.py --all`, which uses the same lock. Expected: pass, apart from `--known` failures.
- [ ] **Step 2:** tops on ten guns in all three modes in the browser: every box filled within 2 s, no console errors.
- [ ] **Step 3:** build `.scratch/preview-minimums`, serve it on port 8770, check it at 1440 and 390 px in English and Vietnamese, and give the user the link.
- [ ] **Step 4:** tick the TODO item for the minimums, with what is verified and that it is not released, and commit. Releasing waits for the user.
