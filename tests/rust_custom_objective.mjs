// Custom priority-list objectives through the Rust front door (docs/superpowers/specs/
// 2026-12-12-priority-objective-design.md): refusals, the M4A1 lowest max hip spread (certified, bisection-checked
// 1.881° Detonation and 1.866° Operations), Warfare Max only, an Operations budget and an unscalable priority 1.
// Brute-force optimality is checked by the native oracle's custom cases
// (tests/native_oracle.mjs). Needs `cargo build --release` in solver/ and a Pages export.
//
//   node tests/rust_custom_objective.mjs [--data <export>/data]
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {solveRust} from '../tools/rust_solve.mjs';
import {DEFAULT_DATA, parseFlags, loadRuntime} from '../tools/proof_cli.mjs';
import {objectiveValues} from '../tools/custom_objective.mjs';
import {familyConflict, unavailableDetailedStats} from '../builder/detailed-stats.mjs';
import {SHARED_SUPPRESSORS} from '../tools/timed_recoil.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/rust_custom_objective.mjs [--data <dir>]',
  defaults: {data: undefined}});
const data = flags.data ?? DEFAULT_DATA;
const M4A1 = '18010000001';
const custom = objective => ({preset: 'custom', objective});
const hip = [{stat: 'hipMaxSpread', direction: 'lower'}];
// Every solve is time-limited: a stall then fails its `exit`/`certified` assertion with the labels, instead of hanging.
const solve = (weapon, mode, request, extra = {}) => solveRust({weapon, mode, data, request, seconds: 120, ...extra});

// 1. Refusals, each naming the problem.
const refusals = [
  [[], /1 to 8 entries/],
  [Array.from({length: 9}, (_, i) => ({stat: ['control', 'handling', 'stability', 'accuracy'][i % 4], direction: 'higher'})), /1 to 8 entries/],
  [[{stat: 'accuracy', direction: 'higher'}, {stat: 'accuracy', direction: 'lower'}], /accuracy twice/],
  [[{stat: 'nope', direction: 'lower'}], /nope/],
  [[{stat: 'accuracy', direction: 'up'}], /lower or higher/],
  // Opposite ways inside one substat family (builder/detailed-stats.mjs familyConflict).
  [[{stat: 'control', direction: 'higher'}, {stat: 'vertical', direction: 'higher'}], /both are Control stats/],
  [[{stat: 'adsTime', direction: 'lower'}, {stat: 'adsSpeed', direction: 'lower'}], /both are Handling stats/],
];
// Same way inside a family, or opposite ways across families, is not a conflict.
assert.equal(familyConflict([{stat: 'stability', direction: 'lower'}, {stat: 'breath', direction: 'higher'}]), null);
assert.equal(familyConflict([{stat: 'control', direction: 'lower'}, {stat: 'adsTime', direction: 'lower'}]), null);
for (const [objective, message] of refusals) {
  await assert.rejects(solve(M4A1, 'bd', custom(objective)), message, JSON.stringify(objective));
}
const kickless = readdirSync(join(data, 'weapons')).map(f => f.replace('.json', ''))
  .find(id => unavailableDetailedStats(JSON.parse(readFileSync(join(data, 'weapons', id + '.json'), 'utf8'))).includes('randomKickHorizontal'));
if (kickless) {
  await assert.rejects(solve(kickless, 'bd', custom([{stat: 'randomKickHorizontal', direction: 'lower'}])),
    /randomKickHorizontal/);
} else console.log('note: every weapon has firing-kick data; the unmeasurable-stat refusal is not exercised');
console.log('refusals ok');

// 2. M4A1 lowest max hip spread, certified, values replayed natively.
for (const [mode, expected] of [['bd', '1.881'], ['sol', '1.866']]) {
  const out = await solve(M4A1, mode, custom(hip));
  assert.equal(out.exit, 0, `M4A1 ${mode} not certified: ${JSON.stringify(out.results.map(r => [r.label, r.status, r.replay]))}`);
  const max = out.results.find(r => r.label === 'Max');
  assert.equal(max.objective_values[0].toFixed(3), expected, `M4A1 ${mode} lowest max hip spread`);
  for (const row of out.results) assert.equal(row.replay, 'identical');
  console.log(`M4A1 ${mode} ${max.objective_values[0]} (${out.results.map(r => r.label).join(', ')}) ok`);
}

// 2b. max_only: Max alone (what an all-weapons "lowest X" table needs), certified at the same value.
const maxOnly = await solve(M4A1, 'bd', {...custom(hip), max_only: true});
assert.deepEqual(maxOnly.results.map(r => r.label), ['Max']);
assert.equal(maxOnly.exit, 0);
assert.equal(maxOnly.results[0].objective_values[0].toFixed(3), '1.881');
console.log('max_only ok');

// 3. Warfare: Max only.
const mp = await solve(M4A1, 'mp', custom(hip));
assert.deepEqual(mp.results.map(r => r.label), ['Max']);
assert.equal(mp.exit, 0);
console.log('mp Max only ok');

// 4. Operations budget caps every row.
const budgeted = await solve(M4A1, 'sol', {...custom([{stat: 'accuracy', direction: 'higher'}]), budget: 100000});
assert.equal(budgeted.exit, 0, 'sol budget solve not certified');
assert(budgeted.results.length > 0 && budgeted.results.every(r => r.cost <= 100000), JSON.stringify(budgeted.results.map(r => r.cost)));
console.log('sol budget ok');

// 5. An unscalable priority 1 (stock value 0): Max certified, no Min or Balanced, the reason reported. 725 Double Barrel
// Shotgun has no horizontal spring kick; scan the registry there for a stat that is 0 on its stock build.
const {modules} = await loadRuntime();
const zeroWeapon = '18030000005';
const pack = JSON.parse(readFileSync(join(data, 'weapons', zeroWeapon + '.json'), 'utf8'));
const stockBuild = modules.curves.o(pack, [], 'bd');
// Spring kick, not horizontal recoil: the generic interval bound on a recoil-derived stat is loose around 0 (a
// horizontal-recoil list on a gun with none ends Best found), see the research note.
const zero = objectiveValues([{stat: 'springKickHorizontal', direction: 'lower'}], pack, 'bd', stockBuild, {}, modules)[0] === 0
  ? 'springKickHorizontal' : null;
if (zero) {
  const out = await solve(zeroWeapon, 'bd', custom([{stat: zero, direction: 'lower'}]));
  assert.deepEqual(out.results.map(r => r.label), ['Max']);
  assert.equal(out.exit, 0);
  assert.equal(out.results[0].score, null);
  assert.equal(out.objective_note, 'stock value is 0');
  console.log(`unscalable ${zero} ok`);
} else console.log(`note: no stat is 0 on the stock ${zeroWeapon}; the unscalable case is not exercised`);

// 7. Perceived recoil as a Custom entry (2026-12-21): lower only; alone it reaches Lowest Recoil's loss at the default
// weights (the builds may differ on exact ties: Custom breaks them by cost, not Handling); with an ADS-time entry and
// an ADS-time limit it certifies and replays.
{
  const AKM = '18010000006', perceived = {stat: 'perceivedRecoil', direction: 'lower'};
  await assert.rejects(solve(AKM, 'sol', custom([{stat: 'perceivedRecoil', direction: 'higher'}])), /perceivedRecoil can only be lowered/);
  const recoil = await solve(AKM, 'sol', {}, {weights: {pattern: 60, camera: 25, kick: 15}});
  assert.equal(recoil.exit, 0, 'AKM Lowest Recoil not certified');
  const alone = await solve(AKM, 'sol', custom([perceived]));
  assert.equal(alone.exit, 0, 'AKM perceived recoil entry not certified');
  const maxOf = out => out.results.find(r => r.label === 'Max');
  assert(Math.abs(maxOf(alone).objective_values[0] - maxOf(recoil).loss) < 1e-9,
    `perceived entry ${maxOf(alone).objective_values[0]} vs Lowest Recoil ${maxOf(recoil).loss}`);
  for (const row of alone.results) assert.equal(row.replay, 'identical');
  const question = {...custom([perceived, {stat: 'adsTime', direction: 'lower'}]), stat_limits: {adsTime: 300}, forbidden_item_ids: SHARED_SUPPRESSORS};
  const limited = await solve(AKM, 'sol', {...question, max_only: true});
  assert.equal(limited.exit, 0, 'AKM perceived + ADS time not certified');
  // The alternates stayed open after 100 s until the bound charged recoil for meeting the ADS limit (2026-12-22).
  const together = await solve(AKM, 'sol', question, {seconds: 45});
  assert.equal(together.exit, 0, 'AKM perceived + ADS time alternates not certified');
  assert.equal(together.results[0].loss, limited.results[0].loss);
  for (const row of together.results) assert.equal(row.replay, 'identical');
  for (const row of limited.results) {
    assert.equal(row.replay, 'identical');
    assert(row.objective_values[1] <= 300, `ADS time ${row.objective_values[1]}`);
  }
  console.log(`perceived recoil entry ${maxOf(alone).objective_values[0]} ok`);
}

