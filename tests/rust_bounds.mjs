// Bound soundness by sampling: `solver solve --check-bound N` draws random legal builds and fails when a bound (node,
// pin, tie set or tuning) exceeds a build's exact score, or a slider's stored hull misses one of its positions. Run with and without a stat limit, which switches on its own
// bounds. Operations at the default weights, or, with --band, Custom <stat> lower while <other> stays within ± the
// tolerance of stock (0.2 = 20%): two targets that one curve scales, which switches on `couple_scales` and `curve_values`.
//
//   node tests/rust_bounds.mjs --weapon <id> [--limit <stat>=<value> | --band <stat>:<other>=<tolerance>] [--samples 400] [--data <export>/data] [--binary <exe>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {exportModel} from '../tools/export_rust_model.mjs';
import {objectiveValues} from '../tools/custom_objective.mjs';
import {fail, loadRuntime, loadWeapon, parseFlags, rustScratch} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY} from '../tools/rust_solve.mjs';

const usage = 'node tests/rust_bounds.mjs --weapon <id> [--limit <stat>=<value> | --band <stat>:<other>=<tolerance>] [--samples 400] [--data <dir>] [--binary <exe>]';
const {flags} = parseFlags(process.argv.slice(2), {usage,
  defaults: {weapon: undefined, limit: undefined, band: undefined, samples: '400', data: undefined, binary: DEFAULT_BINARY}});
if (!flags.weapon) fail('Missing --weapon <id>', usage);
const [stat, value] = flags.limit?.split('=') ?? [];
const [goal, other, tolerance] = flags.band?.split(/[:=]/) ?? [];
const limits = stat ? {stat_limits: {[stat]: Number(value)}} : {};
const request = goal ? {preset: 'custom', objective: [{stat: goal, direction: 'lower'}], max_only: true} : limits;
const {model} = await exportModel({weapon: flags.weapon, mode: 'sol', data: flags.data, request});
let solve = {weights: defaultRecoilWeights, ...limits};
if (goal) {
  // Requests cannot ask for a floor on a recoil stat, so the model gets a twin of the stat that reads as one.
  const {modules} = await loadRuntime();
  const {pack} = loadWeapon(flags.data, flags.weapon);
  const [stock] = objectiveValues([{stat: other, direction: 'lower'}], pack, 'sol', modules.curves.o(pack, [], 'sol'), {}, modules);
  model.detailed_stats.push({...model.detailed_stats.find(s => s.id === other), id: 'floor', direction: 'min'});
  solve = {weights: defaultRecoilWeights, minimum_stats: [], objective: request.objective, max_only: true,
    stat_limits: {[other]: stock * (1 + Number(tolerance)), floor: stock * (1 - Number(tolerance))}};
}
const directory = rustScratch('bounds-test');
mkdirSync(directory, {recursive: true});
const file = join(directory, `${flags.weapon}-${(flags.limit ?? flags.band)?.replace(/[:=]/g, '-') ?? 'free'}.json`);
writeFileSync(file, JSON.stringify(model));
const run = spawnSync(flags.binary, ['solve', '--model', file, '--request', JSON.stringify(solve),
  '--check-bound', flags.samples], {encoding: 'utf8', maxBuffer: 1 << 28, timeout: 170_000});
const found = run.stderr?.split('\n').filter(line => line.includes('VIOLATION')) ?? [];
assert.equal(run.status, 0, `--check-bound: status ${run.status ?? run.error?.code}, ${found.length} violations\n` +
  (found.length ? found.slice(0, 3).map(line => line.slice(0, 600)).join('\n') : run.error ?? run.stderr?.slice(-600)));
const report = JSON.parse(run.stdout.trim().split('\n').at(-1));
// The sampler stops after 50 tries per sample, so a limit few builds meet would pass on no samples.
assert.equal(report.samples, Number(flags.samples), 'too few builds meet the limit');
assert(report.pinned_checks > 0, 'no pinned prefix sampled');
console.log(JSON.stringify(report));
