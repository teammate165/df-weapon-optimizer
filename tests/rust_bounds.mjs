// Bound soundness by sampling: `solver solve --check-bound N` draws random legal builds and fails when a bound (node,
// pin, tie set or tuning) exceeds a build's exact score, or a slider's stored hull misses one of its positions. Run with and without a stat limit, which switches on its own
// bounds. Operations (--mode bd: Detonation, whose few price levels switch on `Priced::whole`) at the default weights, or, with --band, Custom <stat> lower while <other> stays within ± the
// tolerance of stock (0.2 = 20%): two targets that one curve scales, which switches on `couple_scales` and `curve_values`.
//
// --weapon all samples every weapon but the bow, eight at a time (~1 min), and lists each one without a pass. A limit
// such as adsTime=110% is that share of the weapon's stock value, so one limit suits them all.
//
// --raise joint:1.1 makes the joint kick bound 10% too high and passes only if the sampling finds that. A new rule gets
// its own name in `--raise` (main.rs).
//
//   node tests/rust_bounds.mjs --weapon <id>|all [--limit <stat>=<value> | --band <stat>:<other>=<tolerance>] [--raise <rule>:<factor>] [--samples 400] [--seconds 170] [--mode sol|bd|mp] [--data <export>/data] [--binary <exe>]
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {exportModel} from '../tools/export_rust_model.mjs';
import {objectiveValues} from '../tools/custom_objective.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, rustScratch} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY} from '../tools/rust_solve.mjs';

const usage = 'node tests/rust_bounds.mjs --weapon <id>|all [--limit <stat>=<value> | --band <stat>:<other>=<tolerance>] [--raise <rule>:<factor>] [--samples 400] [--seconds 170] [--mode sol|bd|mp] [--data <dir>] [--binary <exe>]';
const {flags} = parseFlags(process.argv.slice(2), {usage,
  defaults: {weapon: undefined, limit: undefined, band: undefined, raise: undefined, samples: '400', seconds: '170', mode: 'sol', data: undefined, binary: DEFAULT_BINARY}});
if (!flags.weapon) fail('Missing --weapon <id>', usage);
if (flags.weapon === 'all') {
  if (flags.raise) fail('--raise takes one weapon', usage);
  await everyWeapon();
  process.exit();
}
const [stat, value] = flags.limit?.split('=') ?? [];
const [goal, other, tolerance] = flags.band?.split(/[:=]/) ?? [];
const stockValue = async id => {
  const {modules} = await loadRuntime(), {pack} = loadWeapon(flags.data, flags.weapon);
  return objectiveValues([{stat: id, direction: 'lower'}], pack, flags.mode, modules.curves.o(pack, [], flags.mode), {}, modules)[0];
};
const limits = stat ? {stat_limits: {[stat]: value.endsWith('%') ? await stockValue(stat) * parseFloat(value) / 100 : Number(value)}} : {};
// A budget most random builds meet; without one Detonation has no price levels.
const request = goal ? {preset: 'custom', objective: [{stat: goal, direction: 'lower'}], max_only: true} : {...limits, ...(flags.mode === 'bd' && {budget: 1600})};
const {model} = await exportModel({weapon: flags.weapon, mode: flags.mode, data: flags.data, request});
let solve = {weights: defaultRecoilWeights, ...limits};
if (goal) {
  // Requests cannot ask for a floor on a recoil stat, so the model gets a twin of the stat that reads as one.
  const stock = await stockValue(other);
  model.detailed_stats.push({...model.detailed_stats.find(s => s.id === other), id: 'floor', direction: 'min'});
  solve = {weights: defaultRecoilWeights, minimum_stats: [], objective: request.objective, max_only: true,
    stat_limits: {[other]: stock * (1 + Number(tolerance)), floor: stock * (1 - Number(tolerance))}};
}
const directory = rustScratch('bounds-test');
mkdirSync(directory, {recursive: true});
const file = join(directory, `${flags.weapon}-${(flags.limit ?? flags.band)?.replace(/[:=%]/g, '-') ?? 'free'}.json`);
writeFileSync(file, JSON.stringify(model));
const run = spawnSync(flags.binary, ['solve', '--model', file, '--request', JSON.stringify(solve),
  '--check-bound', flags.samples, ...(flags.raise ? ['--raise', flags.raise] : [])], {encoding: 'utf8', maxBuffer: 1 << 28, timeout: Number(flags.seconds) * 1e3});
const found = run.stderr?.split('\n').filter(line => line.includes('VIOLATION')) ?? [];
if (flags.raise) {
  assert(run.status === 1 && found.length > 0, `--raise ${flags.raise} went unnoticed: status ${run.status ?? run.error?.code}\n${run.stderr?.slice(-600)}`);
  console.log(`--raise ${flags.raise}: found, ${found.length} violations`);
  process.exit();
}
assert.equal(run.status, 0, `--check-bound: status ${run.status ?? run.error?.code}, ${found.length} violations: ` +  // the reason on this line: --weapon all prints only it
  (found.length ? found.slice(0, 3).map(line => line.slice(0, 600)).join('\n') : run.error?.message ?? run.stderr?.trim().slice(-600)));
const report = JSON.parse(run.stdout.trim().split('\n').at(-1));
// The sampler stops after 50 tries per sample, so a limit few builds meet would pass on no samples.
assert.equal(report.samples, Number(flags.samples), 'too few builds meet the limit');
assert(report.pinned_checks > 0, 'no pinned prefix sampled');
// It opted out of the AS Val's pattern without a word, and no trade there could be proven (2026-12-28).
if (flags.limit) assert.equal(report.priced_na, 0, 'the priced bound does not apply to this weapon');
console.log(JSON.stringify(report));

/** This script once per weapon, eight at a time; exit 1 unless every weapon passes. */
async function everyWeapon() {
  const queue = readJson(join(resolve(flags.data ?? DEFAULT_DATA), 'catalog.json')).weapons.filter(w => !/\bbow\b/i.test(w.name));
  const total = queue.length, failed = [];
  const sample = id => new Promise(done => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--weapon', id,
      ...(flags.limit ? ['--limit', flags.limit] : []), ...(flags.band ? ['--band', flags.band] : []), '--samples', flags.samples, '--mode', flags.mode, '--seconds', flags.seconds, '--binary', flags.binary, ...(flags.data ? ['--data', flags.data] : [])]);
    let text = '';
    child.stdout.resume();
    child.stderr.on('data', chunk => text += chunk);
    child.on('close', code => done(code === 0 ? null : text.match(/^.*Error.*$/m)?.[0] ?? `exit ${code}`));
  });
  await Promise.all(Array.from({length: 8}, async () => {
    while (queue.length) {
      const {id, name} = queue.shift();
      const error = await sample(id);
      if (error) {
        failed.push(id);
        console.log(`FAIL ${id} ${name}: ${error.slice(0, 200)}`);
      }
    }
  }));
  console.log(`${total - failed.length} of ${total} weapons pass`);
  process.exitCode = failed.length ? 1 : 0;
}
