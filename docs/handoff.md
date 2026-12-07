# Handoff (2026-12-08)

## State

- **Live site:** unchanged this session (still the 2026-12-04 build). Nothing is pushed. Release only on "push to live", push only on "push".
- **Branches (all local, stacked):**
  - `source` (`87e3440`, 11 commits ahead of `origin/source`): the Lowest Recoil kick score (kick = (H/0.2)² + (V/0.2)², Gun Stability hidden), merged; the Highest Agility kick move is shelved (proposal in `docs/optimization/recoil_generator.md`).
  - `live-solver-cleanup` (`d42187d`, on `source`): stored solver starts removed, hardware acceleration opt-in (`webgpu=1`), WebAssembly spike doc.
  - `live-wasm-solver` (`68dd934`, on `live-solver-cleanup`, **checked out**): phase 1 of [the live WebAssembly solver design](superpowers/specs/2026-12-07-live-wasm-solver-design.md), finished and reviewed. Lowest Recoil Exact on the site runs the Rust solver compiled to `wasm32-wasip1` in a nested worker, with JS replay of every row; Node Exact ordinary is the fallback (`solver.engine`, `engine_reason`, `?engine=node`). Stop keeps Best found rows. `run_tests.py --data` OK, 6 browser suites pass, `verify_accelerated` 13/13. Timings: [spike doc, "Shipped"](optimization/accelerated_wasm_spike.md#shipped-phase-1-2026-12-08).
  - `exp-joint-kick` (`04f1f18`, on `source`, Orca worktree `C:/Users/son70/orca/workspaces/df-weapon-optimizer/joint-kick-bound`): joint kick bound, verdict win (QJB 201 kick-only 83.5 → 57.8 s at 1 thread; certificates identical). **Not merged.**
- **Uncommitted:** `docs/superpowers/plans/2026-12-07-lowest-recoil-kick.md` (old plan, untracked; keep or delete). This handoff and the archive move.
- **The user has not answered** the finishing menu for `live-wasm-solver`: 1 merge into `live-solver-cleanup`, 2 push and PR, 3 keep.

## Next action

Ask the user which finishing option they want for `live-wasm-solver` (and whether `live-solver-cleanup` → `source` should be merged first), plus whether to merge `exp-joint-kick`. Do not push or deploy without "push" / "push to live". Stop when the branches are where the user says.

If they say to go on with solver work instead: run the decision-order experiment below with the `solver-experiment` skill.

## Evidence

- Joint kick bound note and evidence (local only): `.scratch/solver-rebuild/research/15-joint-kick-bound.md`, `15-evidence/`.
- WebAssembly spike and shipped timings: [accelerated_wasm_spike.md](optimization/accelerated_wasm_spike.md); scripts in `docs/optimization/wasm-spike/`.
- Exports used (local only): `.scratch/pages-wasm` (fresh build of `live-wasm-solver`), `.scratch/cleanup-export` (older, built at `87e3440`).
- Build note: never hand-copy `builder/*.js` into an export. The copies lose the build's `?v=` import strings, modules load twice, and Node's mount bounds silently stop running. Rebuild with `python tools/build_github_pages.py --public --output <dir>`.

## Open questions / hypotheses (unverified)

- **Decision order (QJB 201).** `main.rs` orders slots by `slot_influence` (each slot's own kick-input effect) and path parents only. Slot 5 (magazine) is 9th although it switches slot 72's default barrel on and off (and slot 2's barrels off). The bound then counts both hosts' muzzle and grip. Forcing slot 5 first took Max from 6.57M nodes / 49.6 s to 76k / 0.9 s on one thread. Hypothesis: rank slots also by the activation and schedule changes their choices cause (or a one-step look-ahead bound). Must be checked on QJB 201, M4A1, AKM, CI-19 and MP5; a joint-aware order already hurt QJB 201 at 50/50.
- **Port the joint kick bound to Node:** expected about ×0.7 on kick-weighted requests; unmeasured. Lower priority once Node is retired (phase 2).
- **Live WebAssembly, review items left open:**
  - Important 3: after a Stop, an already-proven earlier phase shows Best found. The fix is per-phase proven flags in hook lines.
  - Minor: the Stop button shows on exact searches that cannot stop gracefully; the build assumes `solver/target` and doesn't check the module's imports; the nested worker leaks if `postMessage` throws; early stops can return no rows; there is no browser test for a WebAssembly time limit expiring mid-search; the browser stamp uses the data version.
- **Phase 2:** retire Node Exact ordinary after phase 1 runs live and is compared on the targeted weapons (TODO.md item).
