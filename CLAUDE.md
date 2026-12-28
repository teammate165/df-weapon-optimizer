# CLAUDE.md

@AGENTS.md

Use plain Python 3.11 and Node 24 from the repo root (PowerShell on Windows); there is no package manager or bundler. Exception: Cargo and crates.io are allowed only in `solver/` (the Rust solver's Rust workspace), with a committed `Cargo.lock`. Enable the syntax pre-commit hook once per clone: `git config core.hooksPath .githooks`.

Read before acting:
- `.claude/reference/commands.md`: running the Workshop, exports, previews, tests or sweeps, or scripting an edit.
- `.claude/reference/architecture.md`: changing request flow, shared `tools/*.mjs`, stats or builder UI.
- `.claude/reference/weapon-data.md`: changing packs, importers or overlays.
- `.claude/reference/rust-solver.md`: changing the solver, bounds, model export or objectives.
