---
name: push-source
description: Commit and push project work to the `source` branch. Use when the user says "commit", "push", "push to source", or "resolve the block", and as step 1 of deploy-live.
---

# Push to source

`source` holds code, docs, tests and data exports. `main` is the generated site (see [deploy-live](../deploy-live/SKILL.md)).

**One worktree per agent session.** Several sessions often work on this repo at once. Do your work in your own worktree on its own branch (`orca-cli` makes one; then run `python tools/local_inputs.py` there), and leave the primary checkout to the human. To publish, rebase onto `origin/source` and push `HEAD:source`. Then every file in your diff is yours, and step 2 is a plain `git add`. If you are in the primary checkout alongside another session's uncommitted work, stage only your own hunks and test the commit in a clean worktree before pushing.

## Steps

1. **Sync.** `git fetch origin`, then `git rev-list --left-right --count source...origin/source`. If behind, run `git pull --rebase origin source` before committing. On conflicts, keep both sides' intent (e.g. merge capability objects field by field), then rerun the tests for the conflicted files.
2. **Pick the scope.** `git status --short`. Stage the files belonging to the requested work by path. A tree full of other finished work (another agent's handoff, a reorganization) is the user's work too: when the user says "push everything" or the handoff says it is ready, include it. Keep out local-only material: `.scratch/`, `*.sqlite`, images, `data/backups/`, credentials (all covered by `.gitignore`).
3. **Test what you are committing.** Run the tests that cover the touched files (map in [tests/README.md](../../../tests/README.md)). At minimum, `python -m unittest discover -s tests -p test_builder_server.py` for builder/tool changes. `python tools/run_tests.py --known` lists known pre-existing failures. Report any new failures before pushing.
4. **Commit** with an imperative summary line ("Extend early stat feasibility pruning"), body only when the why is non-obvious.
5. **Push** `git push origin source`. A 403 means the wrong account: `gh auth switch --hostname github.com --user teammate165`, then retry.

Done when `git rev-list --count origin/source..source` is 0. Report the commit SHA(s), what was left uncommitted and why.
