---
name: handoff
description: Write a handoff so another session can continue, and bring TODO.md up to date. Use when the user says "write a handoff", "handoff notes", "add to the todo list", or "clean up the todo list".
---

# Handoff and backlog

## Handoff

Write to `docs/handoff.md`, replacing its previous content: a handoff is current state, not history. Move a still-useful older handoff to `docs/archive/` first. Sections:

1. **State:** what works, what is live vs local only, and the uncommitted files that belong to this work.
2. **Next action:** the single next command or step, with its stop condition.
3. **Evidence:** links to sweep dirs, reports and traces (`.scratch/...` links are local-only; say so).
4. **Open questions / hypotheses:** each one marked as unverified.

The reader is another agent that has never seen this session. They should be able to act from steps 1–2 alone.

## TODO.md

TODO.md is a backlog, not a changelog. Keep its structure, one `##` header per category (user, 2027-01-02): rules → Now (known gaps) → UI and workflow → API and data → Solver and optimization → Client validation → Done. Put a new item under its category; there is no "Next" section.

- An open item holds its goal, acceptance test and a link to its doc. Measurements and run logs go in the linked doc, never in TODO.md.
- Mark an item done only when its acceptance test passed. Move it to Done as one line with an evidence link.
- Move history to `docs/archive/project_todo_history.md` under a dated heading.
- Done when TODO.md stays under ~15 KB and every local link resolves.
