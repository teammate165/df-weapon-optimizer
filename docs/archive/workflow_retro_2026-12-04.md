# Workflow retro (2026-12-03 to 04)

Environment fixes found in the solver-speed and release session, most severe first. Tracked in [TODO.md](../../TODO.md) ("Worktree and subagent workflow").

1. **Junctions make worktree removal destructive.** `git worktree remove --force` and `rm -rf` follow Windows junctions; this once emptied `.scratch/calibration-check`, which was restored from a sweep's `source/.scratch/calibration-check`. Junctions come from four places:
   - `tools/snapshot_code.mjs` (`node-gpu-benchmark`);
   - the subagent setup specs (`.scratch/parallel-base*/common.md`);
   - the push-source check worktree;
   - Orca and Agent worktrees.

   **Fix:** add `tools/remove_worktree.py`. It unlinks every reparse point (`cmd /c rmdir`), confirms none remain, then removes the worktree. Point push-source, deploy-live and the subagent specs at it, and make `snapshot_code.mjs` copy rather than link, or record its links for the remover.

   **Done 2026-12-05** (branch `teammate165/workflow-retro`). `tools/remove_worktree.py <worktree>` walks the worktree with `lstat`, never descending into a reparse point, and unlinks each junction or symlink itself (`cmd /c rmdir`, which does not recurse). It checks that none remain, then runs `git worktree remove` from the primary checkout, followed by `git worktree prune`. It refuses the primary checkout, any path that is not a `git worktree list` root, a path that is itself a link, a locked worktree, a worktree that contains another worktree, and uncommitted or untracked work unless `--force` is given. `--dry-run` lists the links. `tests/test_remove_worktree.py` builds a throwaway repository whose worktree holds junctions to a folder of files, then proves that every file survives removal. A plain `git worktree remove --force` on the same setup emptied the folder. `snapshot_code.mjs` keeps its WebGPU junction and records nothing: the remover finds every link itself. `--clean` still unlinks the junction and refuses other links before deleting a copy, and it hands `--ref` worktrees to the remover. push-source and deploy-live use the remover, and so does the subagent spec through `worker_workspace.py teardown`. Not covered: `run_sweep.py` sweep snapshots (copies, not worktrees), and Orca-created worktrees, which Orca removes itself.
2. **Subagent merges are manual.** "Never commit" forced a base.tar restore, `files/` copies and a hand-made three-way merge per subagent.

   **Fix:** let subagents commit on their own worktree branch, never pushing, and merge with `git merge`/`cherry-pick`. Replace the spec's setup block with one script for setup and teardown that copies inputs, takes the snapshot, stops leftover processes and removes links.

   **Done 2026-12-05.** `tools/worker_workspace.py setup <worktree> [--gpu] [--snapshot]` copies the gitignored inputs with `local_inputs.provide(root)` and builds the export. `--gpu` links the WebGPU module, and `--snapshot` freezes `.scratch/old`. `teardown <worktree>` stops processes it can attribute to the worktree, then calls the remover. Those are node and python processes whose working directory (read from the process PEB on Windows) or command line is inside the worktree, plus any process whose executable is inside it. It never stops itself or its ancestors, and agent CLIs (`claude.exe`) are not node or python. `--keep-worktree` only stops processes: a subagent runs it before reporting, and the coordinator runs the full teardown after merging. `tests/test_worker_workspace.py` covers copying, matching by working directory and by command line, a sibling path that must not match, and removal. The workflow is documented in `.claude/reference/repo-and-workflow.md` ("Subagent worktrees"). `.scratch/parallel-base4/common.md` now has subagents commit on their own branch; the older spec sets carry a "superseded" banner.
3. **Mixed line endings.** CRLF docs, `solver_performance.md` in particular, against LF subagent copies made merges conflict on every line, and every commit warns about CRLF.

   **Fix:** add `.gitattributes` (`* text=auto eol=lf` with binary exceptions) and one renormalize commit, then drop the "keep CRLF" rules from specs and skills.

   **Done 2026-12-05.** `.gitattributes` is now `* text=auto eol=lf`, with binary exceptions, `.bat`/`.cmd` kept as CRLF, and vendored SCIP files byte-identical. `git add --renormalize .` staged nothing: every text file in the index was already LF (the old file had per-extension `eol=lf` rules). The CRLF came from working copies only. Git for Windows' system `core.autocrlf=true` checked `text=auto` files (csv, ndjson, rs, toml) out as CRLF, and tools wrote `.md` files with CRLF (`solver_performance.md` is `i/lf w/crlf` in the primary checkout), which git converts on add. With `eol=lf`, checkouts write LF. Subagents now merge through git, which compares normalized content, so a CRLF working copy no longer causes conflicts. The only "keep CRLF" rule was in the `.scratch/parallel-base*` specs, and it has been removed.
4. **Old-code copies.** Extracting a past commit for old/new runs failed three times in a row: missing `builder/`, then `docs/optimization/`, then the runtime.

   **Done:** `snapshot_code.mjs --ref <commit>`. **Planned fix:** `--from <commit>`, which runs `git archive` over the module roots `tools/check_imports.mjs` knows and copies the runtime with no links.
5. **Timing from concurrent pairs misleads** (done 2026-12-23: rule in working-agreements.md). Concurrent old/new proofs share the 8 efficiency cores; Balanced looked slower twice, and sequential probes showed it faster both times.

   **Fix:** in `.claude/reference/working-agreements.md` and the [solver_performance.md](../optimization/solver_performance.md) workflow, take certificates from pairs, and timing from sequential runs or sequential single-partition probes.
6. **Wrong certificate file** (closed 2026-12-23: the GPU starts files and the Node partition solver are retired). A sweep's `<id>-bd-1.json` is a GPU starts file; passing it as `--certificate` crashes with `.map of undefined`.

   **Fix:** let `profile_exact_partition --certificate` and `compare_proofs` take a sweep dir plus weapon id, or fail with "this is a starts file".
7. **Stale background loops** (done: `worker_workspace.py teardown`, item 2). A subagent's `until … sleep 10` loop ran nine hours after its proof finished, and stopped subagents left preview servers and Edge behind.

   **Fix:** before reporting, a subagent stops every background command and server it started (covered by the teardown script in 2).
8. **TODO.md over budget** (about 22 KB against 15 KB).

   **Fix:** extend `tools/check_syntax.py`'s word-limit check to fail above 15 KB, then trim.

Already fixed in this session: the shared `core.hooksPath` ran the source syntax hook in the Pages checkout (`0eb3410`).
