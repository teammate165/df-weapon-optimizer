# Repository layout and agent workflow

## Layout

- `builder/` static Workshop UI (shipped); `tools/` solver, local server and maintenance scripts; `tests/` (run with `python tools/run_tests.py`, map in [tests/README.md](../../tests/README.md)).
- `docs/README.md` is the documentation index. `GLOSSARY.md` defines solver and game-mode terms.
- `*/archive/` folders hold retired research code, tests and docs. They are not shipped or maintained. Leave them alone unless the task names them.
- `.scratch/` (gitignored) holds sweeps, exports, traces and runtimes. It is local evidence, not source.
- Branches: `source` = project; `main` = generated live site. Only pushes to `main` deploy.

## Project skills

`.claude/skills/` holds the recurring workflows: `deploy-live`, `push-source`, `local-preview`, `arsenal-sweep` (`tools/run_sweep.py`), `diagnose-slow-solve`, `generate-test-build`, `add-attachment-overlay`, `handoff` (writes `docs/handoff.md`), `read-logs-efficiently` (sample long solver logs).

## Issues, triage and domain docs

- Issue tracker: local Markdown issues under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.
- Triage: the five default labels. See `docs/agents/triage-labels.md`.
- Domain docs: single-context layout, root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
