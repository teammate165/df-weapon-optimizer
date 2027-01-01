# Repository layout and agent workflow

## Layout

- `builder/` static Workshop UI (shipped); `tools/` solver, local server and maintenance scripts; `tests/` (run with `python tools/run_tests.py`, map in [tests/README.md](../../tests/README.md)).
- `docs/README.md` is the documentation index. `GLOSSARY.md` defines solver and game-mode terms.
- `*/archive/` folders hold retired research code, tests and docs. They are not shipped or maintained. Leave them alone unless the task names them.
- `.scratch/` (gitignored) holds sweeps, exports, traces and runtimes. It is local evidence, not source.
- Branches: `source` = project; `main` = generated live site. Only pushes to `main` deploy.

## Project skills

`.claude/skills/` holds the recurring workflows: `tune-score` (`tools/score_impact.mjs`), `deploy-live`, `push-source`, `local-preview`, `arsenal-sweep` (`tools/run_sweep.py`), `diagnose-rust-stall` (Rust: `ACCEL_PROFILE`, `cdb` stack samples, verify and diff gates), `solver-experiment` (measure a solver idea on the Rust testbed, optionally in an Orca worker), `generate-test-build`, `in-game-check` (model against the live game; `tools/shot_times.py` for recordings), `add-attachment-overlay`, `update-game-data` (game client patch → data files, `tools/compare_client_release.py`), `handoff` (writes `docs/handoff.md`), `read-logs-efficiently` (sample long solver logs), `deltaforce-api` (api.deltaforceapi.com calls, key from `DF_API_KEY`).

## Parallel workers (UI, solver, data)

One coordinator session directs workers through the `orchestration` skill:

- **Commit first.** A new worktree starts from a commit, so uncommitted work is missing from it.
- **One worktree per worker**, also for a second session you open by hand: `worker-start --worktree new-child --name <area> --keep-open --spec-file <ticket>`, the ticket under `.scratch/` with its deliverables and, as step 1, the setup below. Two sessions in one checkout break each other's builds, test logs and commits.
- **`--keep-open` keeps the worker's terminal.** Without it Orca closes the terminal about 2 minutes after the worker reports done; `orca orchestration send` to its `dispatch:<id>` reopens the conversation. `worker-release --dispatch <id>` closes a kept one.
- **Split by files:** UI `builder/`; solver `solver/`, `tools/rust_*.mjs`; data `data/`, `tools/import_client_*.py`, `tools/client_*.py`. Shared scoring and stat modules in `tools/*.mjs` belong to one worker at a time, named in its ticket. Only the coordinator edits `TODO.md`: workers report their lines. Asked to close an item, a worker sends the coordinator the finished line.
- **After `worker_done`**, work the user gives a worker directly is reported to the user; message the coordinator when the user says so.
- **Long checks queue by themselves** (`tools/checks_lock.py`), across worktrees too.
- **`source` checked out with uncommitted edits:** merge with `python tools/merge_to_source.py`, which keeps them; it stops when one clashes.
- **Merge one branch at a time**, and run the checks its files need after each merge.

## Subagent worktrees

- A subagent works in its own git worktree and commits on that worktree's branch. It never pushes and never writes into another checkout. The coordinator merges the branch with `git merge` or `git cherry-pick`.
- Setup: `python tools/worker_workspace.py setup <worktree> [--snapshot]`. It copies the gitignored inputs (never link them), and optionally freezes the starting code in `.scratch/old`.
- Before reporting, the subagent runs `python tools/worker_workspace.py teardown <worktree> --keep-worktree`. This stops the node and python processes and servers running in the worktree.
- After merging, the coordinator runs `teardown <worktree>` from outside it. Teardown calls `tools/remove_worktree.py`, which unlinks every junction and symlink before it removes the worktree. Never use `git worktree remove --force` or `rm -rf` on a worktree: both follow junctions.
- Line endings are LF in every checkout (`.gitattributes`), so there are no CRLF rules.

## Issues, triage and domain docs

- Issue tracker: local Markdown issues under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.
- Triage: the five default labels. See `docs/agents/triage-labels.md`.
- Domain docs: single-context layout, root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
