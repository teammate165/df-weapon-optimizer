# Auto budget for Operations: Implementation Plan

**Done and live 2027-01-02** (source `3a64109`); the boxes below were not ticked one by one.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Operations, a checkbox that is on by default searches without a price cap and returns Min, Balanced and Max.

**Architecture:** The solver gets two request fields: `quick.cheapest` (All-Round) and `nearly` (Low Recoil, Custom). `solveAndCheck` turns the page's `auto_budget` into them. The page sends `auto_budget` with the existing `NO_CAP` as the budget, and the results panel shows the three rows cheapest first.

**Tech Stack:** Rust (`solver/lean`), plain ES modules, Node and Playwright tests.

**Spec:** `docs/superpowers/specs/2027-01-02-auto-budget-and-minimums-design.md`, Layout and Part 2. Gate: passed 2027-01-02, 124 of 125 All-Round cases and 483 of 483 others in 30 s on one WebAssembly thread; the prototype is commit `af2269f`.

## Global Constraints

- No per-weapon special cases. Each row is *certified* or *Best found*.
- Searches without `auto_budget` keep their builds, certificates and speed.
- Max is within 3%: `1.03` on All-Round's trade (proven to 1.01, so `cheapest` is 1.03 / 1.01), `1.03²` on Low Recoil's loss, 3% of the first priority's value in Custom (`ratio` 1.03 when lower is better; `ratio` 0.97, `plus` 6 when higher is).
- Min and Balanced: All-Round uses `tiers: STOCK_PACE`; the others 60% of Max's improvement and the straight line, as in Detonation.
- A Custom goal that cannot be scaled against stock returns Max only.
- Every text goes through `t()` with an entry in `vi.js` and `zh-Hans.js`. Logic reads ids.
- No push or deploy before the user has seen the local preview. The Get code fix in the main checkout is released with this.

## Review Focus

- A gun without an Operations price: the search runs and shows attachment prices only (Task 3).
- The budget field is empty or invalid while Auto budget is checked: the search still runs (Task 3).
- The search is stopped halfway: the builds found are shown as *Best found*, and a missing one says why (Task 2).
- Nothing fits the player's limits: the clash finder never names the budget (Task 3).
- All three are the same build: one row, with a note (Task 4).

---

### Task 1: The solver

**Files:** Modify `solver/lean/src/{find,nodes,priced,request,search,solve,trade}.rs`, `tests/native_oracle.mjs`, `docs/optimization/pruning_proofs.md`.

**Interfaces, produces:**
- `quick: {trade: true, tiers, cheapest: number}`: rows Max, Min, Balanced; `proven: {maximum, minimum, balanced}`.
- `nearly: {ratio: number, plus?: number, best?: number}` beside a plain or Custom request: the same rows.

- [ ] **Step 1: Write the brute-force checks.** In `verifyCustomObjectives`:
  - `--trade`, every priced mode: `tiers` also runs with `cheapest: 1.02`. Max is the best trade at its price, within 1.02 of the best, and no cheaper build is within 1.02 / 1.002 (the search's own precision); Min is the best trade at the least price with `pace <= most`; no build between has more merit than Balanced even with a goal 3% worse. The plain `tiers` check runs for `sol` too.
  - Otherwise, every priced mode and valid objective: `nearly` with 1.03, or 0.97 and 6. Max is the cheapest row with `loss <= limit`, ties by `lex`; Min and Balanced follow from that Max by the rules already in `expected`. The same for the weight sets in `verifyRust`, with ratio `1.03 ** 2`.
- [ ] **Step 2:** run `node tests/native_oracle.mjs --trade --binary=<rel-6.exe>` and without `--trade`. Expected: FAIL, unknown field.
- [ ] **Step 3: Make the prototype permanent:** remove every `eprintln!` and the unused `mut`; drop the `nodes` argument of `any_min`. When a search runs out of time, keep the best build found as its row.
- [ ] **Step 4:** run both again on the new build. Expected: PASS. Then on a copy whose `spend_below` subtracts 1,000 instead of 1. Expected: FAIL.
- [ ] **Step 5: Write the argument** in `pruning_proofs.md`: a price limit that only falls keeps closed branches closed; rounded tables never price a build above its true price, and whole builds are held to the true one; prices are whole numbers, so "below p" is "at most p − 1"; each claim of Max, Min and Balanced.
- [ ] **Step 6: Commit:** "Solve Auto budget: the cheapest build near the best, then Min and Balanced".

### Task 2: The search the page calls

**Files:** Modify `tools/rust_core.mjs`, `tools/all_round.mjs`, `tools/quick_build.mjs`, `tools/rust_workshop.mjs`, `builder/static-worker.js`. Create `tests/auto_budget.mjs` and register it.

**Interfaces:**
- Consumes: Task 1's request fields.
- Produces: `solveAndCheck({..., auto: boolean})`; the request key `auto_budget: true`; `out.auto_budget = {limits?}`; rows labelled Max, Balanced, Min.

- [ ] **Step 1: Write the failing test** `tests/auto_budget.mjs` on the M250 and MP5 for All-Round, Low Recoil and Custom (ADS time; velocity): three certified rows that replay; `Min.cost < Balanced.cost < Max.cost`; the same search with Max's price less one as its budget finds no build within 3%; a Custom goal with stock value 0 returns Max only; a search stopped at once returns no certified row.
- [ ] **Step 2:** run `node tests/auto_budget.mjs`. Expected: FAIL, no Min row.
- [ ] **Step 3: Implement.** Low Recoil: solve for the lowest recoil, take `QUICK_SWAY` raised to that build's own sway (share the code in `quick_build.mjs`), then `nearly` with `best`. All-Round falling back uses the same. `auto_budget` joins `SEARCH_KEYS`.
- [ ] **Step 4:** run it again, with `tests/all_round.mjs` and `tests/rust_workshop.mjs`. Expected: PASS.
- [ ] **Step 5: Commit:** "Return Min, Balanced and Max without a budget".

### Task 3: The checkbox

**Files:** Modify `builder/index.html`, `builder/app.js`, `builder/reach.js`, `builder/style.css`, both language files, `docs/builder/ui_standards.md`. Test `tests/find_build_browser.cjs`, `tests/reach.mjs`.

**Interfaces:** consumes `auto_budget`. Produces `autoBudget(): boolean`, true only in Operations with the box checked.

- [ ] **Step 1: Write the failing checks:** the box is checked at start and only shown in Operations; the field is disabled and keeps 500,000; clearing the box enables it and the request carries the typed budget; checked, the request has `auto_budget: true` and `budget: 10000000`, also with an empty field and on a gun without a price; `settingsInUse` leaves `budget` out; the summary says "Auto budget"; Coordinate passes cannot be chosen while it is checked; `probe` drops `auto_budget`.
- [ ] **Step 2:** run `python tools/run_tests.py --browser find_build` and `node tests/reach.mjs`. Expected: the new checks fail.
- [ ] **Step 3: Implement.** Info text: "No price cap. Min is the cheapest build that is good enough, Max the cheapest that is nearly the best, and Balanced the best value between them. Clear the box to set a budget yourself."
- [ ] **Step 4:** run both again, and `python tools/run_tests.py languages`. Expected: PASS.
- [ ] **Step 5: Commit:** "Add the Auto budget checkbox, on by default".

### Task 4: The results

**Files:** Modify `builder/results.js`, both language files. Test `tests/find_build_browser.cjs`.

- [ ] **Step 1: Write the failing checks:** the picker reads Min, Balanced, Max and opens on Balanced, or Max without one; Balanced and Max say the added price and felt recoil (Custom: first stat) against the cheaper one; the price has no "/ limit" and no bar; one build for all three shows one row and "The cheapest good build is also nearly the best."; a row missing after a timeout says the search ended before it was found.
- [ ] **Step 2:** run `python tools/run_tests.py --browser find_build`. Expected: the new checks fail.
- [ ] **Step 3: Implement,** with All-Round's claim for Max: "Trades within 3% of the best. No cheaper build comes within 1.7%." (best proven to 1%, goals compared to 0.2%: 1.03 / 1.01 / 1.002 = 1.0177)
- [ ] **Step 4:** run it again, and the languages test. Expected: PASS.
- [ ] **Step 5: Commit:** "Show Auto budget's three builds, cheapest first".

### Task 5: Check the whole, and show it

- [ ] **Step 1: Existing searches are unchanged**, against rel-6: `node tools/verify_rust.mjs`, the `diff_rust` grids of the solver-experiment skill, `node tests/random_trades.mjs` with three seeds. Expected: nothing `different`, `lost` or `WRONG`.
- [ ] **Step 2: Speed,** game closed: `tools/solver_cycles.py` on trades, tiers and plain questions, then `tools/bench_wasm.mjs`, with `--all-round`, and with `--all-round --mode bd`. Expected: no lost certificate.
- [ ] **Step 3:** write the rules into `category_rules.md`; tick TODO.md; `python tools/run_tests.py --all`. Expected: pass, apart from `--known`.
- [ ] **Step 4:** one review of the whole branch, then fixes.
- [ ] **Step 5:** build a local preview that also holds the Get code fix, check it at 1920×1080 and 390 px in three languages, and give the user the link. Releasing waits for their word on it.
