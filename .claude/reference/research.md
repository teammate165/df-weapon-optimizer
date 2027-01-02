# Research and data

## Source order (2026-12-20, dfttk limited 2026-12-22)

1. **Game client** export: every value it holds wins ([client-data skill](../skills/client-data/SKILL.md), `tools/client_table.py`).
2. **dfttk, then AVA delta-gun-tierlist**: consulted for game mechanics only (how native code stacks, evaluates and times things). Never pull game data from them (user decision 2026-12-22): `data/dfttk/` is a frozen snapshot. Name the source of each mechanic.
3. **DeltaForceAPI**: live server only (market prices, build-code decode and import).

Rules only native code decides are inferred: mark them and list them in TODO.md's in-game checks item.

## Upstream and datasets

- Upstream reference: [AVA-2568/delta-gun-tierlist](https://github.com/AVA-2568/delta-gun-tierlist).
- Before investigating the upstream repository, consult the [repository map](https://chatgpt.com/library?file_id=libfile_dd227bbd7bd0819181a2e1f5322ac78b&account_id=personal). The local copy is `docs/delta_gun_tierlist_repo_map.md`. Verify the specific paths needed against the checked-out revision.
- Existing [SQLite dataset](https://chatgpt.com/library?file_id=libfile_7d6782785f20819195d5ca52207099ea&account_id=personal), with separate source exports for [weapons](https://chatgpt.com/library?file_id=libfile_8a94fbbcf19c8191bad3bc126b46629e&account_id=personal), [parts](https://chatgpt.com/library?file_id=libfile_f55330409df481919b2e4000d945ffb0&account_id=personal), and [mechanisms](https://chatgpt.com/library?file_id=libfile_478aab13fa1c81919219b607bbe90bac&account_id=personal). Download the files needed for a task into the local project if the agent cannot access those links.

## Evidence

Facts and build verdicts rest on our own solves, the game client and the user's in-game checks. Community and guide sites (loadout sites, wikis, videos) are not evidence (user, 2026-12-27): leave them out of findings and pages. Patch notes only say what to look up in the client.

**Fetch everything first** (user, 2026-12-29). Before sampling or simulating, measure what the complete real data costs: 12 days of hourly trades for all 642 items took 49 seconds, and replaced a simulation of 10 items.

**Before building a model to match a judge, measure how well the judge agrees with themself**: a blind repeat is its ceiling. (2027-01-02: a simulated player was tuned for two sessions against verdicts that did not repeat.)

Use repository paths, data identifiers, game versions, and reproducible in-game tests to support findings. Mark unverified interpretations as hypotheses.

## Backlog

[TODO.md](../../TODO.md) is the persistent backlog. Preserve requirements and link evidence or output files when recording progress. Mark items complete only when their validation requirements are met. Local issue files may break down this backlog; keep their status consistent with TODO.md.
