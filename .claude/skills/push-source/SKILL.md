---
name: push-source
description: Commit and push project work to the `source` branch. Use when the user says "commit", "push", "push to source", or "resolve the block", and as step 1 of deploy-live.
---

# Push to source

`source` holds code, docs, tests and data exports. `main` is the generated site (see [deploy-live](../deploy-live/SKILL.md)).

**Shared checkout.** Several sessions often work in this checkout at once. Stage only your own hunks, and test the commit in a clean worktree before pushing.

## Steps

1. **Sync.** `git fetch origin`, then `git rev-list --left-right --count source...origin/source`. If behind, run `git cherry source origin/source` first: a `-` commit is already here under another hash (another checkout pushed it). When every commit you are behind is a `-`, `git merge origin/source`, keep ours on conflicts, and check `git diff --cached source` is empty before committing the merge. Otherwise run `git pull --rebase origin source` before committing. On conflicts, keep both sides' intent (e.g. merge capability objects field by field), then rerun the tests for the conflicted files. To bring a branch into a `source` checkout that holds uncommitted edits, run `python tools/merge_to_source.py` from the branch's worktree: it keeps the edits uncommitted and changes nothing when one clashes.
2. **Pick the scope.** `git status --short`. Stage the files belonging to the requested work by path. When a file also holds someone else's change (often `TODO.md`), use `python tools/stage_lines.py <file> '<text in your change>' ...` and read what it prints. A tree full of other finished work (another agent's handoff, a reorganization) is the user's work too: when the user says "push everything" or the handoff says it is ready, include it. Keep out local-only material: `.scratch/`, `*.sqlite`, images, `data/backups/`, credentials (all covered by `.gitignore`).
3. **Test what you are committing.** In a check worktree of the commit, `python tools/worker_workspace.py setup <worktree>` copies the gitignored inputs (never link them) and builds the solver. Remove it with `python tools/remove_worktree.py <worktree>`, never `git worktree remove --force` or `rm -rf`: those follow junctions and delete the real folder behind them (they emptied `.scratch/calibration-check` on 2026-12-04; sweep dirs keep copies under `source/.scratch/calibration-check`). Run `python tools/run_tests.py --changed origin/source` there: it picks the tests that reach the commits' files. Done when its last line has no `NOT RUN`, and every gate it lists under `STILL TO RUN` has passed on the same code. Tests run in parallel (about 3 min for the whole data suite); a check over 10 min means something is wrong. At minimum, `python -m unittest discover -s tests -p test_builder_server.py` for builder/tool changes. `python tools/run_tests.py --known` lists known pre-existing failures. Report any new failures before pushing.
4. **Commit** with an imperative summary line ("Extend early stat feasibility pruning"), body only when the why is non-obvious.
5. **Push** `git push origin source`. A 403 means the wrong account: `gh auth switch --hostname github.com --user teammate165`, then retry.

Done when `git rev-list --count origin/source..source` is 0. Report the commit SHA(s), what was left uncommitted and why.
