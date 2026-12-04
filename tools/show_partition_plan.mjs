// Print the staged Exact ordinary partition plan for one weapon: one line per partition with its fixed dimensions.
//
//   node tools/show_partition_plan.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]
//        [--jobs 32] [--workers 6]
//
// Dimensions with more than 4 choices print as a count; others print part names (none = empty slot).
// Partition order is described in docs/optimization/problem_definition.md#exact-search-partition-identity.
import {baseRequest, codeImport, loadRuntime, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';

const usage = 'node tools/show_partition_plan.mjs --weapon <id> [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>] [--jobs 32] [--workers 6]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: undefined, mode: 'bd', code: REPO,
  data: undefined, runtime: undefined, jobs: '32', workers: '6'}});
const {name, pack, shop, prices} = loadWeapon(flags.data, flags.weapon);
const {modules} = await loadRuntime(flags.runtime);
const {planExactOrdinaryPartitions} = await codeImport(flags.code, 'tools/exact_ordinary.mjs');
const request = {...baseRequest(flags.mode, flags.weapon, shop), time_limit_seconds: 0};
const partitions = planExactOrdinaryPartitions({pack, shop, prices, request}, modules,
  {workers: Number(flags.workers), jobs: Number(flags.jobs), staged: true});

console.log(`${name} (${flags.weapon}) ${flags.mode}: ${partitions.length} partitions`);
const label = id => id === null ? 'none' : (pack.parts?.[id]?.name ?? id);
for (const partition of partitions) {
  const dimensions = [[partition.path, partition.choices], [partition.secondary_path, partition.secondary_choices],
    [partition.tertiary_path, partition.tertiary_choices], ...(partition.extra_dimensions ?? [])]
    .filter(([path]) => path !== undefined && path !== null);
  console.log(partition.id, dimensions.map(([path, choices]) =>
    `${path}=[${choices.length > 4 ? choices.length + ' items' : choices.map(label).join('|')}]`).join(' ') || '(whole space)');
}
