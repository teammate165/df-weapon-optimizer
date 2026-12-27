// The fastest build at each absolute recoil level (docs/superpowers/specs/2026-12-27-acceptable-recoil-design.md, step 1).
//   node docs/research/acceptable_recoil_tables.mjs <weapon name> <out.json> [threads] [levels, e.g. 0.30,0.366]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {detailedStats} from '../../builder/detailed-stats.mjs';
import {defaultRecoilWeights as weights} from '../../builder/optimizer_weights.mjs';
import {detailedStatValues} from '../../tools/detailed_stat_values.mjs';
import {exportModel} from '../../tools/export_rust_model.mjs';
import {presets} from '../../tools/optimizer_presets.mjs';
import {PERCEIVED_REFERENCE} from '../../tools/perceived_recoil.mjs';
import {DEFAULT_DATA, loadWeapon, readJson} from '../../tools/proof_cli.mjs';
import {QUICK_PRECISION, QUICK_SWAY} from '../../tools/quick_build.mjs';
import {prepareSolve, replayRow} from '../../tools/rust_core.mjs';
import {DEFAULT_BINARY} from '../../tools/rust_solve.mjs';

const [name, outFile, threads = '4', levels] = process.argv.slice(2), mode = 'sol', sight = {slotPath: '11', itemId: '13110000040'};
const catalog = readJson(DEFAULT_DATA + '/catalog.json'), weapon = catalog.weapons.find(w => w.name.startsWith(name + ' ')).id;
const cases = JSON.parse(spawnSync(process.execPath, ['tools/sweep_cases.mjs', '--data', DEFAULT_DATA, '--modes', mode],
  {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
const base = cases.find(c => c.case === weapon).request;
const request = {...base, budget: 1e9, max_only: true, fixed: [...(base.fixed ?? []), sight]};
const stf0 = loadWeapon(DEFAULT_DATA, weapon).pack.weapon.timings.sprintToFireSeconds;
// Half ADS time plus sprint-to-fire, half ADS movement speed. In memory only: the site's measure has no sprint-to-fire.
const pace = detailedStats.aimPace.value, ads = pace[2][1][1], move = pace[2][2];
detailedStats.aimPace.value = ['mul', ['num', 50], ['add', ['ratioToBase', ['add', ads, ['value', 'GSprintToFireTime', ['num', stf0]]]], move]];
// After the change above: the export writes the measure into the solver's model.
const ex = await exportModel({weapon, mode, data: DEFAULT_DATA, request});
assert.equal(ex.model.detailed_stats.find(s => s.id === 'aimPace').value.args[1].args[0].args[0].op, 'add', 'the solver must minimize the measure with sprint-to-fire');
const {pack, modules} = ex, {curves, kernel, calculate} = modules;

const resolve = config => curves.o(pack, config, mode);
const preset = presets.recoil.create({pack, kernel, curves, calculate, mode, request: {}, resolve});
const stock = resolve([]), raw = preset.raw(stock, {}, kernel.u(pack, stock, {mode, tacticalEffective: true, tunes: {}}));
const R = PERCEIVED_REFERENCE;
// Stock score, stock AKM = 100. Holds for full-auto guns at their stock fire rate, which is all this study uses.
const stockScore = 100 * (weights.pattern * (raw.pattern / R.pattern) ** 2 + weights.camera * raw.shake2 / R.shake2 + weights.kick * raw.kick * 0.04 / R.kick2);

function stats(config, tunes) {
  const b = resolve(config), st = kernel.u(pack, b, {mode, tacticalEffective: true, tunes});
  const d = detailedStatValues(pack, mode, b, tunes, modules);
  return {ads: d.adsTime, stf: Math.floor(Math.fround(st.value('GSprintToFireTime', stf0)) * 1000), move: d.adsSpeed, breath: d.breath,
    sway: d.movementSway, pace: d.aimPace};
}
function solve(limits, extra) {
  const own = {...request, ...(limits ? {stat_limits: limits} : {})};
  const {solverRequest} = prepareSolve({pack, mode, weights, request: own, modules});
  const run = spawnSync(DEFAULT_BINARY, ['solve', '--stdin', '--seconds', '60', '--threads', threads],
    {input: JSON.stringify(ex.model) + '\n' + JSON.stringify({...solverRequest, ...extra}) + '\n', encoding: 'utf8', maxBuffer: 1 << 29});
  assert.ok(run.stdout, run.stderr.slice(-500));
  const out = JSON.parse(run.stdout.trim().split('\n').at(-1)), row = out.results[0];
  if (!row) return null;
  const replay = replayRow({row, pack, mode, weights, modules, shop: ex.shop, prices: ex.prices, limits: {}, nativeValues: false});
  assert.ok(replay.identical, replay.problems.join('; '));
  assert.ok(row.config.some(x => x.itemId === sight.itemId), 'sight missing');
  return {status: row.status === 'certified' && !out.stopped ? 'certified' : 'Best found', score: row.loss * stockScore / 100, loss: row.loss,
    ...stats(row.config, row.tunes ?? {}), parts: row.config.map(x => `${x.slotPath}: ${catalog.names[x.itemId]}`), config: row.config, tunes: row.tunes};
}

const steadiest = solve(null, {});
const swayLimits = {breath: Math.max(QUICK_SWAY.breath, steadiest.breath), movementSway: Math.max(QUICK_SWAY.movementSway, steadiest.sway)};
const rows = [];
for (const level of levels?.split(',').map(Number) ?? Array.from({length: 18}, (_, i) => (i + 3) / 20)) {
  const cap = 100 * level ** 2;
  if (cap < steadiest.score || cap > stockScore) continue;
  const row = solve({...swayLimits, aimPace: steadiest.pace}, {recoil_max: 100 * cap / stockScore, quick: {stat: 'aimPace', precision: QUICK_PRECISION}});
  assert.ok(row, `no build at ${cap}`);
  assert.ok(row.score <= cap * (1 + 1e-9), 'score above its level');
  assert.ok(row.breath <= swayLimits.breath + 1e-6 && row.sway <= swayLimits.movementSway + 1e-6, 'sway limit broken');
  if (row.status === 'certified') for (const r of rows) assert.ok(row.pace <= r.pace * QUICK_PRECISION + 1e-6, `level ${level} slower than ${r.level}`);
  rows.push({level, cap, ...row});
}
const report = {name, weapon, stockScore, stock: stats([], {}), swayLimits, steadiest, rows};
writeFileSync(outFile, JSON.stringify(report, null, 1));
const line = r => `${(r.level ?? Math.sqrt(r.score) / 10).toFixed(2)} | ${r.score.toFixed(1)} | ${r.ads} | ${r.stf} | ${r.move.toFixed(2)} | ${r.breath.toFixed(2)} / ${r.sway.toFixed(2)} | ${r.pace.toFixed(1)} | ${r.status}`;
console.log(`${name}: stock score ${stockScore.toFixed(1)}, stock ${JSON.stringify(report.stock)}\nsteadiest ${line(steadiest)}\n${rows.map(line).join('\n')}`);
