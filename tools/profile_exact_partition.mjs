// Run one Exact ordinary Max-phase partition in-process for a fixed time and print its work counters.
// Use with --cpu-prof to see where proof time goes; Node only, not shipped.
//
//   node [--cpu-prof --cpu-prof-dir=.scratch/prof/<name>] tools/profile_exact_partition.mjs \
//     --data .scratch/<export>/data --weapon 18010000006 [--mode bd] [--seconds 25] [--partition 0] \
//     [--request '{"stat_limits":{"adsTime":300}}'] [--scan]
//     [--phase minimum|balanced --certificate <full staged result JSON>]
//
// --scan runs every partition (sequentially) and prints one line each, to find the slow ones.
// --options '<JSON>' passes extra solveExactOrdinary options, e.g. '{"patchForecast":false}' to measure one cut.
// --certificate alone (Max phase) starts Max from the certified Max row, the incumbent a proof ends with.
// --phase profiles Min or Balanced. The phase starts from the certified Max/Min/Balanced rows in
// --certificate (a staged result with `results`, or `{result: {results}}`), i.e. with the final incumbents,
// so it shows where that phase's proof work goes, not how long it took from weaker incumbents.
// Compare builds by throughput at a fixed time (nodes, layouts, evaluated) and by identical counts on
// partitions that close. See docs/optimization/solver_performance.md.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {solveExactOrdinary, planExactOrdinaryPartitions, createExactOrdinaryCoordinator} from './exact_ordinary.mjs';
import {compareOrdinaryRows, ordinaryConfigKey, ordinaryTunesKey} from './exact_ordinary_phase.mjs';

const {values: args} = parseArgs({options: {
  data: {type: 'string'}, weapon: {type: 'string'}, mode: {type: 'string', default: 'bd'},
  seconds: {type: 'string', default: '25'}, partition: {type: 'string', default: '0'},
  request: {type: 'string', default: '{}'}, scan: {type: 'boolean', default: false},
  runtime: {type: 'string'}, phase: {type: 'string', default: 'maximum'}, certificate: {type: 'string'},
  options: {type: 'string', default: '{}'},
}});
if (!args.data || !args.weapon) throw Error('Pass --data <export>/data and --weapon <id>');
const runtime = args.runtime ?? join(fileURLToPath(new URL('..', import.meta.url)), '.scratch/calibration-check');
const curves = await import(pathToFileURL(join(runtime, 'curves.mjs')));
const kernel = await import(pathToFileURL(join(runtime, 'kernel.mjs')));
const {t: calculate} = await import(pathToFileURL(join(runtime, 'attributes.mjs')));
const modules = {curves, kernel, calculate};
const {shop, prices} = JSON.parse(readFileSync(join(args.data, 'catalog.json'), 'utf8'));
const pack = JSON.parse(readFileSync(join(args.data, 'weapons', args.weapon + '.json'), 'utf8'));
const request = {mode: args.mode, preset: 'recoil', time_limit_seconds: 0,
  ...(args.mode === 'bd' ? {budget: shop.weapons[args.weapon].gunsmithLimit} : {}), ...JSON.parse(args.request)};
const input = {pack, shop, prices, request};
const partitions = planExactOrdinaryPartitions(input, modules, {workers: 6, jobs: 32, staged: true});
let {phase} = createExactOrdinaryCoordinator(partitions, input, modules).current();
if (args.phase === 'maximum' && args.certificate) {
  // Max with the certified Max row as incumbent: the work left once the optimum is known.
  const saved = JSON.parse(readFileSync(args.certificate, 'utf8'));
  const max = (saved.result ?? saved).results.find(row => row.label === 'Max');
  if (!max) throw Error('Certificate needs a certified Max row');
  phase = {kind: 'maximum', incumbent: max};
} else if (args.phase !== 'maximum') {
  if (!args.certificate) throw Error('--phase needs --certificate <full staged result JSON>');
  const saved = JSON.parse(readFileSync(args.certificate, 'utf8'));
  const rows = Object.fromEntries((saved.result ?? saved).results.map(row => [row.label, row]));
  if (!rows.Max || !rows.Min) throw Error('Certificate needs certified Max and Min rows');
  phase = args.phase === 'minimum' ? {kind: 'minimum', maximum: rows.Max, incumbent: rows.Min}
    : args.phase === 'balanced' ? {kind: 'balanced', maximum: rows.Max, minimum: rows.Min, incumbent: rows.Balanced}
    : (() => { throw Error('--phase must be maximum, minimum or balanced'); })();
}

function run(index) {
  const started = performance.now();
  const {solver, price_archive: archive} = solveExactOrdinary(input, modules, {...JSON.parse(args.options), partition: partitions[index], phase,
    collectArchive: true, deadlineEpochMs: Date.now() + Number(args.seconds) * 1000});
  // The partition's best row, to compare closing partitions across code versions.
  const best = archive.reduce((a, b) => !a || compareOrdinaryRows(b, a) < 0 ? b : a, null);
  const bound = solver.mount_pruning?.price_bound ?? {};
  return {weapon: args.weapon, mode: args.mode, phase: phase.kind, partition: index, of: partitions.length,
    wall_ms: Math.round(performance.now() - started), exhausted: solver.exhausted, nodes: solver.nodes,
    layouts: solver.layouts, evaluated: solver.evaluated, calibration_ms: Math.round(solver.calibration_ms),
    mount_cuts: solver.mount_pruning?.cuts ?? 0, loss_cuts: solver.pruning.loss_cuts,
    bounded_layouts: solver.pruning.bounded_layouts, stat_limit_cuts: solver.pruning.stat_limit_cuts,
    mount_bound_evaluations: bound.evaluations ?? 0, mount_bound_cache_hits: bound.cache_hits ?? 0,
    mount_bound_declined: bound.declined ?? 0, archive_rows: archive.length,
    best: best && {cost: best.cost, loss: best.loss, handling: best.handling, config: ordinaryConfigKey(best.config),
      tunes: ordinaryTunesKey(best.tunes)},
    ...Object.fromEntries(['symmetric_patch_cuts', 'equal_patch_package_cuts', 'dominated_patch_package_cuts',
      'patch_forecast_cuts', 'patch_forecast_rests', 'patch_forecast_unsupported'].filter(key => solver.pruning[key] !== undefined)
      .map(key => [key, solver.pruning[key]]))};
}
if (args.scan) for (let index = 0; index < partitions.length; index++) console.log(JSON.stringify(run(index)));
else console.log(JSON.stringify(run(Number(args.partition))));
