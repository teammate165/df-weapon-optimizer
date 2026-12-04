# Workflow retro (2026-12-03 to 04)

Environment fixes found in the solver-speed and release session, most severe first. Tracked in [TODO.md](../TODO.md) ("Worktree and subagent workflow").

1. **Junctions make worktree removal destructive.** `git worktree remove --force` and `rm -rf` follow Windows junctions; this once emptied `.scratch/calibration-check`, which was restored from a sweep's `source/.scratch/calibration-check`. Junctions come from four places:
   - `tools/snapshot_code.mjs` (`node-gpu-benchmark`);
   - the subagent setup specs (`.scratch/parallel-base*/common.md`);
   - the push-source check worktree;
   - Orca and Agent worktrees.

   **Fix:** add `tools/remove_worktree.py`. It unlinks every reparse point (`cmd /c rmdir`), confirms none remain, then removes the worktree. Point push-source, deploy-live and the subagent specs at it, and make `snapshot_code.mjs` copy rather than link, or record its links for the remover.
2. **Subagent merges are manual.** "Never commit" forced a base.tar restore, `files/` copies and a hand-made three-way merge per subagent.

   **Fix:** let subagents commit on their own worktree branch, never pushing, and merge with `git merge`/`cherry-pick`. Replace the spec's setup block with one script for setup and teardown that copies inputs, takes the snapshot, stops leftover processes and removes links.
3. **Mixed line endings.** CRLF docs, `solver_performance.md` in particular, against LF subagent copies made merges conflict on every line, and every commit warns about CRLF.

   **Fix:** add `.gitattributes` (`* text=auto eol=lf` with binary exceptions) and one renormalize commit, then drop the "keep CRLF" rules from specs and skills.
4. **Old-code copies.** Extracting a past commit for old/new runs failed three times in a row: missing `builder/`, then `docs/optimization/`, then the runtime.

   **Fix:** `snapshot_code.mjs --from <commit>`, which runs `git archive` over the module roots `tools/check_imports.mjs` knows and copies the runtime with no links.
5. **Timing from concurrent pairs misleads.** Concurrent old/new proofs share the 8 efficiency cores; Balanced looked slower twice, and sequential probes showed it faster both times.

   **Fix:** in `.claude/reference/working-agreements.md` and the [solver_performance.md](optimization/solver_performance.md) workflow, take certificates from pairs, and timing from sequential runs or sequential single-partition probes.
6. **Wrong certificate file.** A sweep's `<id>-bd-1.json` is a GPU starts file; passing it as `--certificate` crashes with `.map of undefined`.

   **Fix:** let `profile_exact_partition --certificate` and `compare_proofs` take a sweep dir plus weapon id, or fail with "this is a starts file".
7. **Stale background loops.** A subagent's `until … sleep 10` loop ran nine hours after its proof finished, and stopped subagents left preview servers and Edge behind.

   **Fix:** before reporting, a subagent stops every background command and server it started (covered by the teardown script in 2).
8. **TODO.md over budget** (about 22 KB against 15 KB).

   **Fix:** extend `tools/check_syntax.py`'s word-limit check to fail above 15 KB, then trim.

Already fixed in this session: the shared `core.hooksPath` ran the source syntax hook in the Pages checkout (`0eb3410`).
