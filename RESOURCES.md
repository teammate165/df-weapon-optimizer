# Exhaustive search resources

## Knowledge

- [M250 completed report](.scratch/detonation-arsenal-webgpu-20261130-021217/18040000003-bd-2.json) provides phase totals, partitions, and replayed witnesses.
- [M250 progress log](.scratch/detonation-arsenal-webgpu-20261130-021217/18040000003-bd-2.log) gives timestamped counters for diagnosing progress inside a phase.
- [Worker aggregation](tools/exact_ordinary_node_pool.mjs) defines how unknown partition bounds, scored candidates, and completed shards contribute to progress.

## Gaps

The aggregate log does not identify which shards were active in a particular sample. The completed report provides partition totals.
