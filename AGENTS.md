# df_weapon_optimizer

This project analyzes the Delta Force video game and aims to build an attachment optimizer. The initial generator objective is to minimize perceived in-game recoil.

## Repository and data

- Upstream reference: [AVA-2568/delta-gun-tierlist](https://github.com/AVA-2568/delta-gun-tierlist).
- Before investigating the upstream repository, consult the [repository map](https://chatgpt.com/library?file_id=libfile_dd227bbd7bd0819181a2e1f5322ac78b&account_id=personal). The local copy is `docs/delta_gun_tierlist_repo_map.md`. Verify the specific paths needed against the checked-out revision.
- Existing [SQLite dataset](https://chatgpt.com/library?file_id=libfile_7d6782785f20819195d5ca52207099ea&account_id=personal), with separate source exports for [weapons](https://chatgpt.com/library?file_id=libfile_8a94fbbcf19c8191bad3bc126b46629e&account_id=personal), [parts](https://chatgpt.com/library?file_id=libfile_f55330409df481919b2e4000d945ffb0&account_id=personal), and [mechanisms](https://chatgpt.com/library?file_id=libfile_478aab13fa1c81919219b607bbe90bac&account_id=personal). Download the files needed for a task into the local project if the agent cannot access those links.

## Research and implementation backlog

The persistent project todo list is [TODO.md](TODO.md). Read it at the start of project work and keep it updated as work progresses. Preserve requirements and link evidence or output files when recording progress. Mark items complete only when their validation requirements are met. Local issue files may break down this backlog; keep their status consistent with TODO.md.

Use repository paths, data identifiers, game versions, and reproducible in-game tests to support findings. Mark unverified interpretations as hypotheses.

## Layout

- `builder/` static Workshop UI (shipped); `tools/` solver, local server and maintenance scripts; `tests/` (run with `python tools/run_tests.py`, map in [tests/README.md](tests/README.md)).
- `docs/README.md` is the documentation index. `GLOSSARY.md` defines solver and game-mode terms.
- `*/archive/` folders hold retired research code, tests and docs. They are not shipped or maintained. Leave them alone unless the task names them.
- `.scratch/` (gitignored) holds sweeps, exports, traces and runtimes. It is local evidence, not source.
- Branches: `source` = project; `main` = generated live site. Only pushes to `main` deploy.

## Working agreements

- **Exactness first.** Solver speed work is judged by time to close a certified proof, with identical certificates, native replay and the oracle passing. Time to find a better build doesn't count. Label every result *certified* or *Best found*.
- **Fixes are global.** Cover both search methods (Coordinate passes, Exact ordinary) and preflight, for all major and detailed stat limits. Add no per-weapon special cases.
- **Defaults:** Detonation, Compound Bow excluded, 32 partitions, 6 workers per case, 4 cases at once, hardware acceleration (WebGPU) on, Coordinate passes as the Workshop default. Keep worker counts unchanged when diagnosing speed.
- **When something regresses, first ask what changed since the last fast run** (`git diff` the solver files). Check local fixtures before blaming missing data.
- **Parallel sessions:** each agent session works in its own worktree and branch. See the `push-source` skill.
- **Finish what was asked.** "Push to live" or "push" means complete the release (see skills). Dirty unrelated files are reported, not a reason to stop.
- **Previews must actually load** in a browser before you share the link.
- **Reports:** lead with the verdict, give measured numbers in a table, link evidence files, separate verified from hypothesis and live from local. No ETAs for open proofs. Check status when asked: no polling watchers or pop-ups.

## Project skills

`.claude/skills/` holds the recurring workflows: `deploy-live`, `push-source`, `local-preview`, `arsenal-sweep` (`tools/run_sweep.py`), `diagnose-slow-solve`, `generate-test-build`, `add-attachment-overlay`, `handoff` (writes `docs/handoff.md`), `read-logs-efficiently` (sample long solver logs).

## Agent skills

### Issue tracker

Local Markdown issues under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
