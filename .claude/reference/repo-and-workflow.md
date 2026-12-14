# Repository layout and agent workflow

## Layout

- `builder/` static Workshop UI (shipped); `tools/` solver, local server and maintenance scripts; `tests/` (run with `python tools/run_tests.py`, map in [tests/README.md](../../tests/README.md)).
- `docs/README.md` is the documentation index. `GLOSSARY.md` defines solver and game-mode terms.
- `*/archive/` folders hold retired research code, tests and docs. They are not shipped or maintained. Leave them alone unless the task names them.
- `.scratch/` (gitignored) holds sweeps, exports, traces and runtimes. It is local evidence, not source.
- Branches: `source` = project; `main` = generated live site. Only pushes to `main` deploy.

## Project skills

`.claude/skills/` holds the recurring workflows: `deploy-live`, `push-source`, `local-preview`, `arsenal-sweep` (`tools/run_sweep.py`), `diagnose-slow-solve` (Node), `diagnose-accelerated-stall` (Rust: `ACCEL_WHY`, `cdb` stack samples, verify and diff gates), `solver-experiment` (measure a solver idea on the Accelerated testbed, optionally in an Orca worker), `port-to-node` (carry an Accelerated win to the live solver), `generate-test-build`, `add-attachment-overlay`, `update-game-data` (game patch or dfttk release → database, `tools/compare_dfttk_release.py`), `handoff` (writes `docs/handoff.md`), `read-logs-efficiently` (sample long solver logs), `deltaforce-api` (api.deltaforceapi.com calls, key from `DF_API_KEY`).

## Subagent worktrees

- A subagent works in its own git worktree and commits on that worktree's branch. It never pushes and never writes into another checkout. The coordinator merges the branch with `git merge` or `git cherry-pick`.
- Setup: `python tools/worker_workspace.py setup <worktree> [--gpu] [--snapshot]`. It copies the gitignored inputs (never link them), and optionally links the WebGPU module and freezes the starting code in `.scratch/old`.
- Before reporting, the subagent runs `python tools/worker_workspace.py teardown <worktree> --keep-worktree`. This stops the node and python processes and servers running in the worktree.
- After merging, the coordinator runs `teardown <worktree>` from outside it. Teardown calls `tools/remove_worktree.py`, which unlinks every junction and symlink before it removes the worktree. Never use `git worktree remove --force` or `rm -rf` on a worktree: both follow junctions.
- Line endings are LF in every checkout (`.gitattributes`), so there are no CRLF rules.

## Issues, triage and domain docs

- Issue tracker: local Markdown issues under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.
- Triage: the five default labels. See `docs/agents/triage-labels.md`.
- Domain docs: single-context layout, root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
