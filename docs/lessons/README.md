# Mission — Diagnose slow exhaustive searches

Hands-on lessons for reading solver evidence. The worked example is a log from the Node solver, Exact ordinary, retired on 2026-12-21; for the Rust solver use the `diagnose-rust-stall` skill. Start with [lesson 1: diagnose an exhaustive search](0001-diagnose-an-exhaustive-search.html) and keep the [solver-log checklist](solver-log-checklist.html) open as a reference.

## Why

Use the Delta Force optimizer's evidence to tell whether an exhaustive search is working, where time goes, and which experiment could reduce proof time. Read enough of each log to make a defensible decision while keeping the tool output small.

## Success looks like

- Identify a run's phase, work rate, and certificate status from a few records.
- Distinguish mount traversal from complete candidate scoring.
- Design a matched experiment that measures work or time to close.

## Constraints

Use the repository's own run reports and source. Keep lessons short and hands-on.

## Out of scope

Changing the optimizer or restarting a sweep during the lesson.

## Resources

### Knowledge

- [M250 completed report](../../.scratch/detonation-arsenal-webgpu-20261130-021217/18040000003-bd-2.json) provides phase totals, partitions, and replayed witnesses.
- [M250 progress log](../../.scratch/detonation-arsenal-webgpu-20261130-021217/18040000003-bd-2.log) gives timestamped counters for diagnosing progress inside a phase.
- Worker aggregation (`tools/exact_ordinary_node_pool.mjs`, retired; in git history) defined how unknown partition bounds, scored candidates, and completed shards contribute to progress.

### Gaps

The aggregate log does not identify which shards were active in a particular sample. The completed report provides partition totals.
