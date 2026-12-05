# CLAUDE.md

@AGENTS.md

Use plain Python 3.11 and Node 24 from the repo root (PowerShell on Windows); there is no package manager or bundler. Exception: Cargo and crates.io are allowed only in `solver/` (the Accelerated solver's Rust workspace), with a committed `Cargo.lock`. Enable the syntax pre-commit hook once per clone: `git config core.hooksPath .githooks`.

Read before acting:
- `.claude/reference/commands.md`: running the Workshop, exports, previews, tests or sweeps.
- `.claude/reference/architecture.md`: changing solver modules (`tools/*.mjs`), request flow, weapon data or overlays, Exact ordinary bounds, or builder UI.
