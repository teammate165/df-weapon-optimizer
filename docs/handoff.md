# Handoff (2026-12-12)

## State

- **Live site:** unchanged (still the 2026-12-04 build). Nothing is pushed. Release only on "push to live", push only on "push".
- **`source`** (local, fast-forwarded 2026-12-12) now holds everything: the Lowest Recoil kick score, `live-solver-cleanup`, `live-wasm-solver` (phase 1 of [the live WebAssembly solver](superpowers/specs/2026-12-07-live-wasm-solver-design.md)), the dfttk 12/10 mid-season sync, the audit fixes, the merged joint kick bound (`exp-joint-kick`), and the closed phase-1 review items. The branches `live-solver-cleanup`, `live-wasm-solver` and `exp-joint-kick` are merged; they can be deleted, along with the `joint-kick-bound` Orca worktree.
- **Verified on the merged tree (post-sync data):** `verify_accelerated` 13/13, `run_tests.py --data` OK, every `--browser` test passes (`accelerated_wasm_browser` adds a stop that keeps proven phases, and a time limit that expires mid-search).
- **Review items closed:** hook lines carry `proven` per phase, so a stop keeps proven phases certified; the first hook goes out when a Max build exists; Stop shows only where WebAssembly runs, and turns back into Cancel on a Node fallback; the Pages build sets the cargo target dir and checks the module's imports; `postMessage` failures terminate the worker; the browser stamp uses the release version. See [spike doc](optimization/accelerated_wasm_spike.md).
- **Leftovers:** `docs/superpowers/plans/2026-12-07-lowest-recoil-kick.md` (untracked, old plan); `.claude/worktrees/agent-af560b24ba4847084` (Dec 4, staged uncommitted changes, branch has nothing new; check the diff before removing).

## Next action

Wait for "push" / "push to live". Otherwise solver work: the decision-order experiment below (`solver-experiment` skill).

## Evidence

- Joint kick bound (merged) note and evidence (local only): `.scratch/solver-rebuild/research/15-joint-kick-bound.md`, `15-evidence/`.
- WebAssembly spike and shipped timings: [accelerated_wasm_spike.md](optimization/accelerated_wasm_spike.md); scripts in `docs/optimization/wasm-spike/`.
- Exports used (local only): `.scratch/pages-wasm` (fresh build of `live-wasm-solver`), `.scratch/cleanup-export` (older, built at `87e3440`).
- Build note: never hand-copy `builder/*.js` into an export. The copies lose the build's `?v=` import strings, modules load twice, and Node's mount bounds silently stop running. Rebuild with `python tools/build_github_pages.py --output <dir>`.

## Open questions / hypotheses (unverified)

- **Decision order (QJB 201).** `main.rs` orders slots by `slot_influence` (each slot's own kick-input effect) and path parents only. Slot 5 (magazine) is 9th although it switches slot 72's default barrel on and off (and slot 2's barrels off). The bound then counts both hosts' muzzle and grip. Forcing slot 5 first took Max from 6.57M nodes / 49.6 s to 76k / 0.9 s on one thread. Hypothesis: rank slots also by the activation and schedule changes their choices cause (or a one-step look-ahead bound). Must be checked on QJB 201, M4A1, AKM, CI-19 and MP5; a joint-aware order already hurt QJB 201 at 50/50.
- **Port the joint kick bound to Node:** expected about ×0.7 on kick-weighted requests; unmeasured. Lower priority once Node is retired (phase 2).
- **Live WebAssembly, review items left open:**
  - Important 3: after a Stop, an already-proven earlier phase shows Best found. The fix is per-phase proven flags in hook lines.
  - Minor: the Stop button shows on exact searches that cannot stop gracefully; the build assumes `solver/target` and doesn't check the module's imports; the nested worker leaks if `postMessage` throws; early stops can return no rows; there is no browser test for a WebAssembly time limit expiring mid-search; the browser stamp uses the data version.
- **Phase 2:** retire Node Exact ordinary after phase 1 runs live and is compared on the targeted weapons (TODO.md item).
