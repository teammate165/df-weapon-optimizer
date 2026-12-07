# Handoff (2026-12-04)

## State

- **Live:** https://teammate165.github.io/df-weapon-optimizer/ runs source `6370dcc` (Pages commit `e835a3d`), verified with `tests/github_pages.cjs` and the RMS picker check on live.
- **Source:** `source` is at `d96f8ab`, pushed, working tree clean. After the live build it adds:
  - `0eb3410`: the pre-commit hook skips trees without `tools/` (the Pages checkout shares `core.hooksPath`);
  - `d96f8ab`: Exact ordinary proofs default to above-normal process priority (`DF_PROOF_PRIORITY=normal` opts out). This is Node-only, so the site needs no redeploy.
- **This session's solver work, all certified with identical certificates:**
  - patch packages;
  - runtime splitting of open partitions (Node pool only);
  - the fixed-factor product-set mount bound for riser layouts;
  - audit items #1–#9 and #11, plus the Coordinate passes eviction fix.

  CI-19 Detonation now certifies in 57 s alone, against about 1,530 s on 2026-12-02. Details: [solver_performance.md](optimization/solver_performance.md).
- **In progress, not merged: browser runtime splitting ("option 2", user-approved).** The browser cannot use SharedArrayBuffer: GitHub Pages is not cross-origin isolated, and the user rejected header or service-worker changes. Design:
  - Busy browser workers hand back untried branches on a timer, through the existing `split` hook in `tools/mount_search.mjs` (`requested()`/`give()`): first after 1 s, then at most every 2 s.
  - The client queues the pieces for idle workers. A partition closes only when all its pieces finish, and the merge is validated by `combineExactOrdinarySplit` and `validateExactPartitionSplits`.

  A subagent was stopped partway because of the usage limit. Its partial, **untested** diff is saved at `.scratch/parallel-work4/browser-split-partial/change.patch` (local only). It touches:
  - `builder/static-client.js`
  - `builder/static-worker.js`
  - `tools/exact_ordinary.mjs`
  - `tools/mount_search.mjs`
  - `tests/exact_ordinary_browser.cjs`
  - `docs/optimization/problem_definition.md`

  Its worktree `.claude/worktrees/agent-af560b24ba4847084` still exists; its junctions have been removed.

## Next action

Finish browser runtime splitting. The retro is done: its fixes are the "Worktree and subagent workflow" item in [TODO.md](../TODO.md) ([details](workflow_retro_2026-12-04.md)). Doing items 1–3 first makes step 1 below safer.

1. Review the partial patch, then finish or redo it on a branch or worktree from `d96f8ab`. Spec and rules: `.scratch/parallel-base4/common.md` (local), plus the design above.
2. Acceptance:
   - A browser test that forces splits gives certificates equal to an unsplit run.
   - `tests/github_pages.cjs`, `exact_ordinary_browser.cjs --staged`, `exact_ordinary_webgpu_browser.cjs` and `anytime_browser.cjs` (archived 2026-12-06) pass on a fresh `--public` export.
   - Browser proofs on CI-19 `18010000038`, QJB 201 `18040000004`, MP5 `18020000001` and M4A1 `18010000001` (old `d96f8ab` export vs new, run one after another) match the Node reference certificates.
3. Stop condition: if the timer hand-off makes any browser proof slower beyond noise, report the numbers and do not merge.
4. Do not deploy without the user's "push to live".

**Warning:** `git worktree remove --force` and `rm -rf` follow Windows junctions. This once emptied `.scratch/calibration-check`. Before removing any worktree, `cmd /c rmdir` every junction inside it. If the runtime goes missing again, restore it from any sweep's `source/.scratch/calibration-check`.

## Evidence (`.scratch` paths are local only)

- Regression recheck sweep: `.scratch/regression-20261204-063422` ([sweep log](sweeps/README.md)).
- Subagent deliverables and evidence:
  - `.scratch/parallel-work2/runtime-split/` (Node reference proofs `evidence/new-<id>.json`);
  - `.scratch/parallel-work3/core-use/`;
  - `.scratch/parallel-work3/riser-cut/`.
- Stock/grip/foregrip dominance measurement: `.scratch/stock-dominance/` (verdict: not worth a proof).
- Browser RMS picker check: `.scratch/browser-qa/rms-limits-preview.cjs <site url>`.

## Open questions (unverified)

- **MP5 p18 riser layouts:** 2,396 nodes still remain with slot `11` undecided. The guess is that the bound combines an optic at `11` with items under a riser's sub-sockets path by path (riser item in [TODO.md](../TODO.md)).
- **Browser gain:** about 10–25% on long-tail weapons is an estimate from the Node results; the browser's per-piece setup cost has not been measured.
- **Operations mode:** checked only on MP5 and CI-19, where it is tiny (one Max row, under 1 s). There has been no Operations sweep since these changes.
- **TODO.md** is about 22 KB, over its 15 KB budget. Its solver items carry measurements that belong in the linked docs; trim it next session.
