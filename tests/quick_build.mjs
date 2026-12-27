// The quick build of a Lowest Recoil search: inside its caps, proven by separate plain solves, and honest when cut short.
//   node tests/quick_build.mjs --data <export>/data
import assert from 'node:assert/strict';
import {QUICK_FELT_RECOIL, QUICK_PRECISION, QUICK_SWAY} from '../tools/quick_build.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {loadRuntime, loadWeapon, parseFlags} from '../tools/proof_cli.mjs';
import {createDifference, MIN_DIFFERENCE} from '../tools/build_difference.mjs';
import {solveRust} from '../tools/rust_solve.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {stoppedResult} from '../builder/wasm-solver.mjs';

const {flags} = parseFlags(process.argv.slice(2), {defaults: {data: undefined}});
const {modules} = await loadRuntime(), weights = {...defaultRecoilWeights};
const row = (out, label) => out.results.find(r => r.label === label);
const solve = (weapon, mode, request, options = {}) => solveRust({weapon, mode, weights, request, data: flags.data, ...options});

// AKM and MP5 in Operations, AKM in Detonation and Warfare.
for (const [weapon, mode] of [['18010000006', 'sol'], ['18020000001', 'sol'], ['18010000006', 'bd'], ['18010000006', 'mp']]) {
  const label = `${weapon} ${mode}`, request = mode === 'sol' ? {budget: 266456} : {};
  const out = await solve(weapon, mode, request, {quick: true}), plain = await solve(weapon, mode, request);
  assert.equal(out.exit, 0, label);
  const kept = o => o.results.filter(r => r.label !== 'Quick' && !r.label.startsWith('Alternate')).map(r => [r.label, r.loss]);
  assert.deepEqual(kept(out), kept(plain), `${label}: the other builds stay`);
  const max = row(out, 'Max'), quick = row(out, 'Quick'), cap = max.loss * QUICK_FELT_RECOIL ** 2;
  assert(quick, `${label}: ${out.quick_note}`);
  assert.deepEqual([quick.status, quick.replay], ['certified', 'identical'], label);
  const {pack, prices} = loadWeapon(flags.data, weapon);
  const stats = r => detailedStatValues(pack, mode, modules.curves.o(pack, r.config, mode), r.tunes, modules);
  const [own, got] = [stats(max), stats(quick)];
  assert(quick.loss <= cap && got.aimPace < own.aimPace, label);
  const sway = Object.fromEntries(Object.entries(QUICK_SWAY).map(([id, limit]) => [id, Math.max(limit, own[id])]));
  for (const id of Object.keys(sway)) assert(got[id] <= sway[id], `${label} ${id}`);
  // The claim, by plain solves without the cap or the bisection: at its pace nothing has less recoil, and just below
  // the precision the least recoil is over the cap (or nothing fits).
  const at = await solve(weapon, mode, {...request, max_only: true, stat_limits: {...sway, aimPace: got.aimPace}});
  assert.deepEqual([at.exit, at.results[0].loss], [0, quick.loss], label);
  const below = await solve(weapon, mode, {...request, max_only: true, stat_limits: {...sway, aimPace: got.aimPace / QUICK_PRECISION}});
  assert(below.search_complete && !(below.results[0]?.loss <= cap), `${label}: a quicker build fits`);
  if (mode === 'sol') {
    const count = createDifference({pack, mode, kernel: modules.kernel, costs: prices}).count, shown = [quick];
    for (const name of ['Alternate 1', 'Alternate 2']) {
      const alternate = row(out, name);
      assert.deepEqual([alternate?.status, alternate?.replay], ['certified', 'identical'], `${label} ${name}`);
      assert(shown.every(other => count(alternate.config, other.config) >= MIN_DIFFERENCE), `${label} ${name}`);
      shown.push(alternate);
    }
    // Against the plain search's alternates (another search phase): while the quick build counts as the same parts as Max,
    // its first alternate is the least recoil here, and nothing that search finds at a quicker pace may fit.
    const first = row(plain, 'Alternate 1'), mine = row(out, 'Alternate 1');
    if (weapon === '18010000006') assert.equal(count(max.config, quick.config), 0, `${label}: pick another weapon for this check`);
    if (count(max.config, quick.config) === 0) {
      const firstCap = first.loss * QUICK_FELT_RECOIL ** 2, base = stats(first), pace = stats(mine).aimPace;
      const held = Object.fromEntries(Object.entries(QUICK_SWAY).map(([id, limit]) => [id, Math.max(limit, base[id])]));
      assert(mine.loss <= firstCap && pace <= base.aimPace && Object.keys(held).every(id => stats(mine)[id] <= held[id]), label);
      const quicker = await solve(weapon, mode, {...request, stat_limits: {...held, aimPace: pace / QUICK_PRECISION}});
      assert(quicker.search_complete, label);
      for (const r of quicker.results) assert(r.loss > firstCap || count(r.config, quick.config) < MIN_DIFFERENCE, `${label}: a quicker alternate fits`);
    }
  }
  console.log(`${label}: ${max.loss.toFixed(2)} -> ${quick.loss.toFixed(2)}, pace ${own.aimPace.toFixed(1)} -> ${got.aimPace.toFixed(1)}`);
}

// A sway limit the user sets replaces the default one.
const tight = await solve('18010000006', 'sol', {budget: 266456, stat_limits: {breath: 0.2}}, {quick: true});
assert(row(tight, 'Quick').status === 'certified' && row(tight, 'Quick').replay === 'identical');
// The alternates' least recoil is searched on tables without the default limits; the user's own must stay.
const akm = loadWeapon(flags.data, '18010000006').pack, others = tight.results.filter(r => r.label.startsWith('Alternate'));
assert(others.length > 0);
for (const r of others) assert(detailedStatValues(akm, 'sol', modules.curves.o(akm, r.config, 'sol'), r.tunes, modules).breath <= 0.2, r.label);

// The site has one thread and 30 s. CI-19 takes about 11 s; it ended Best found until 2026-12-26 (`restrict`, tune.rs).
const site = await solve('18010000038', 'sol', {budget: 266456}, {quick: true, seconds: 30, threads: 1});
for (const name of ['Quick', 'Alternate 1', 'Alternate 2']) assert.equal(row(site, name)?.status, 'certified', `CI-19 on one thread: ${name}`);

// Stopped after the first quick step, however fast the solver is (a time limit here broke with each speed-up): never called certified, and Max keeps its certificate.
const short = await solve('18010000001', 'sol', {budget: 266456}, {quick: true, seconds: 60, threads: 1, extraArgs: ['--stop-after', 'quick:1']});
assert.equal(row(short, 'Max').status, 'certified');
assert(short.results.every(r => r.label === 'Max' || r.status === 'best_found'));
assert(row(short, 'Quick') ? row(short, 'Quick').status === 'best_found' : /before the search ended/.test(short.quick_note));

// A browser search stopped between steps keeps the build found so far, as Best found.
const kept = stoppedResult({}, {max_only: true}, {hook: undefined, results: [{loss: 1, label: 'Max', status: 'best_found'}]});
assert.deepEqual([kept.results.length, kept.stopped, kept.search_complete], [1, true, false]);
console.log('quick build ok');
