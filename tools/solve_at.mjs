// The fastest build at a felt-recoil level, for recoil and speed studies: one tool instead of a new script per question.
//
//   node tools/solve_at.mjs --weapon <name or id>[,...] [--recoil 25,30,35] [--of AKM|own] [--stat aimPace] [--precision 1.02]
//        [--all-round] [--mode sol] [--case <sweep case>] [--budget <attachments>] [--sight <part name>] [--limits '{"breath":0.36}']
//        [--engine native|wasm] [--seconds 30] [--threads 4] [--data <dir>] [--binary <exe>] [--wasm <solver.wasm>] [--out <json>]
//
// --recoil: percent of a stock AKM's felt recoil, or of the weapon's own stock recoil (--of; default AKM where the pattern can be
// compared with it, own for burst, single fire and the rest). Without it: the lowest recoil. --stat: a lower-is-better id
// of builder/detailed-stats.mjs; a new measure goes there first (`hidden: true`), since the registry is frozen.
// --all-round: the All-Round preset itself (tools/all_round.mjs) instead of --recoil/--stat, with its trade and tie-break proofs.
// --out holds the parts and sliders: `node tools/show_build.mjs <file>` prints them as the game shows them.
// Locks, bans and budget come from the weapon's entry in tools/sweep_cases.mjs (the site's defaults), sway limits from the
// quick build. *certified*: no fitting build has the stat more than --precision lower. Every build is replayed in JavaScript.
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {constants, setPriority} from 'node:os';
import {join} from 'node:path';
import {detailedStats} from '../builder/detailed-stats.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {compileWasm, runWasm} from '../builder/wasm-solver.mjs';
import {detailedStatValues} from './detailed_stat_values.mjs';
import {exportModel} from './export_rust_model.mjs';
import {presets} from './optimizer_presets.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';
import {QUICK_PRECISION, QUICK_SWAY} from './quick_build.mjs';
import {prepareSolve, replayRow, solveAndCheck} from './rust_core.mjs';
import {DEFAULT_BINARY, runSolver} from './rust_solve.mjs';

const usage = 'node tools/solve_at.mjs --weapon <name or id>[,...] [--recoil 25,30,35] [--of AKM|own] [--stat aimPace] [--precision 1.02] ' +
  '[--mode sol] [--case <sweep case>] [--budget <n>] [--sight <part name>] [--limits <json>] [--all-round] [--engine native|wasm] [--seconds 30] [--threads 4] [--out <json>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: undefined, recoil: undefined, of: undefined, stat: 'aimPace',
  precision: String(QUICK_PRECISION), mode: 'sol', case: undefined, budget: undefined, sight: undefined, limits: JSON.stringify(QUICK_SWAY), engine: 'native',
  seconds: '30', threads: '4', data: DEFAULT_DATA, binary: DEFAULT_BINARY, wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm'), out: undefined}, booleans: ['all-round']});
if (!flags.weapon) fail('Missing --weapon', usage);
if (detailedStats[flags.stat]?.direction !== 'max') fail(`--stat ${flags.stat} is not a lower-is-better detailed stat`, usage);
if (!['native', 'wasm'].includes(flags.engine) || ![undefined, 'AKM', 'own'].includes(flags.of)) fail('Unknown --engine or --of', usage);
const levels = flags.recoil === undefined ? [null] : flags.recoil.split(',').map(Number);
if (levels.some(level => level !== null && !(level > 0))) fail('--recoil takes percentages above 0', usage);
const {mode, data} = flags, catalog = readJson(join(data, 'catalog.json')), limits = JSON.parse(flags.limits), rows = [];
const {modules} = await loadRuntime();
const cases = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', data, '--modes', mode],
  {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
// WebAssembly runs in this process: without it Windows halves its speed (see bench_wasm.mjs).
if (flags.engine === 'wasm') setPriority(constants.priority.PRIORITY_ABOVE_NORMAL);
const module = flags.engine === 'wasm' ? await compileWasm(readFileSync(flags.wasm)) : null;
// A limit any build meets: the solver tightens it from there.
const ANY = 1e6;

for (const text of flags.weapon.split(',')) {
  const found = catalog.weapons.filter(w => w.id === text || w.name.toLowerCase().startsWith(text.toLowerCase()));
  const weapon = found.find(w => w.name.toLowerCase() === text.toLowerCase()) ?? found[0];
  if (!weapon || found.length > 1 && weapon.name.toLowerCase() !== text.toLowerCase()) fail(`${found.length} weapons match ${text}: ${found.map(w => w.name).join(', ')}`);
  const {config: _, ...base} = cases.find(c => c.case === (flags.case ?? weapon.id))?.request ?? fail(`No sweep case ${flags.case ?? weapon.id}`);
  const request = {...base, max_only: true, ...(flags.budget && {budget: Number(flags.budget)})};
  const {pack} = loadWeapon(data, weapon.id);
  if (flags.sight) {
    const slots = modules.curves.o(pack, [], mode).slots, ids = Object.keys(catalog.names).filter(id => catalog.names[id] === flags.sight);
    const spotIn = list => list.flatMap(slot => slot.options.filter(id => ids.includes(id)).map(itemId => ({slotPath: slot.slotPath, itemId})))[0];
    let spots = [spotIn(slots)];
    // Some guns take it only on a mount: lock the first mount that holds it too.
    if (!spots[0]) mounts: for (const {slotPath, options} of slots) for (const itemId of options) {
      const mount = {slotPath, itemId}, spot = spotIn(modules.curves.o(pack, [mount], mode).slots.filter(slot => slot.slotPath.startsWith(`${slotPath}/`)));
      if (spot) { spots = [mount, spot]; break mounts; }
    }
    if (!spots[0]) fail(`${weapon.name} takes no "${flags.sight}"`);
    request.fixed = [...request.fixed ?? [], ...spots];
  }
  // The model holds the locks, bans and budget: export it once the request is complete.
  const {model: exported, shop, prices} = await exportModel({weapon: weapon.id, mode, data, request}), model = JSON.stringify(exported);
  if (flags['all-round']) {
    const started = performance.now(), seconds = Number(flags.seconds);
    const out = await solveAndCheck({allRound: true, seconds, pack, mode, weights, modules, shop, prices, ...prepareSolve({pack, mode, weights, request, modules}),
      solve: (ask, left) => module ? runWasm(module, {model, solverRequest: ask, seconds: left})
        : runSolver(flags.binary, ['solve', '--stdin', '--seconds', String(left), '--threads', flags.threads], {model, request: JSON.stringify(ask)})});
    const took = (performance.now() - started) / 1e3, [row] = out.results, round = out.all_round, status = row?.status === 'certified' ? 'certified' : 'Best found';
    if (row && !out.replay_ok) fail(`${weapon.name}: replay failed`);
    const claim = !row ? 'no build found in time' : round.level === null ? `Low Recoil, ${status}`
      : `${(100 * round.felt).toFixed(1)}% of ${round.base} | trade ${status}, tie-break ${round.steadiest ? 'proven' : 'open'}`;
    console.log(`${weapon.name} | All-Round | ${claim} | ${took.toFixed(1)} s`);
    // Every tier the preset gives: Max first, then Balanced and Min (Detonation) or the alternates.
    for (const tier of row ? out.results : [{}]) rows.push({weapon: weapon.name, id: weapon.id, mode, label: tier.label, status: tier.status === 'certified' ? 'certified' : 'Best found', all_round: round,
      cost: tier.cost, seconds: took, config: tier.config, tunes: tier.tunes ?? {}});
    continue;
  }
  const scorer = presets.recoil.create({pack, request: {mode, weights}, ...modules, mode, resolve: config => modules.curves.o(pack, config, mode)});
  const chart = scorer.baseline.pattern_model === 'ads-chart-sideways-v3', of = flags.of ?? (chart ? 'AKM' : 'own');
  if (of === 'AKM' && !chart) fail(`${weapon.name}'s recoil pattern only compares with its own stock: use --of own`);
  // The loss is 100 on the weapon's own stock build; times the normalizer it is 100 on a stock AKM.
  const scale = of === 'AKM' ? scorer.solverPlan.normalizer : 1;
  for (const level of levels) {
    const own = level === null ? {} : {...limits, [flags.stat]: ANY}, recoilMax = level === null ? null : 100 * (level / 100) ** 2 / scale;
    const {solverRequest} = prepareSolve({pack, mode, weights, request: {...request, stat_limits: own}, modules});
    const ask = level === null ? solverRequest : {...solverRequest, recoil_max: recoilMax, quick: {stat: flags.stat, precision: Number(flags.precision)}};
    const started = performance.now(), seconds = Number(flags.seconds);
    const out = module ? runWasm(module, {model, solverRequest: ask, seconds})
      : await runSolver(flags.binary, ['solve', '--stdin', '--seconds', flags.seconds, '--threads', flags.threads], {model, request: JSON.stringify(ask)});
    const took = (performance.now() - started) / 1e3, [row] = out.results;
    const head = `${weapon.name} | ${level === null ? 'lowest recoil' : `at most ${level}% of ${of}`}`;
    if (!row) {
      const none = !out.stopped && (level === null || out.quick?.none_below * Number(flags.precision) >= ANY * (1 - 1e-9));
      console.log(`${head} | no build${none ? ' (proven)' : ' found in time'} | ${took.toFixed(1)} s`);
      rows.push({weapon: weapon.name, level, of, status: none ? 'none' : 'unresolved', seconds: took});
      continue;
    }
    const replay = replayRow({row, pack, mode, weights, modules, shop, prices, limits: own, nativeValues: false});
    if (recoilMax !== null && !(row.loss <= recoilMax)) replay.problems.push(`loss ${row.loss} over ${recoilMax}`);
    for (const lock of request.fixed ?? []) {
      if (!lock.keepDefault && !row.config.some(part => part.slotPath === lock.slotPath && part.itemId === lock.itemId)) replay.problems.push(`locked ${lock.itemId} missing`);
    }
    if (replay.problems.length) fail(`${head}: replay failed: ${replay.problems.join('; ')}`);
    const build = modules.curves.o(pack, row.config, mode), tunes = row.tunes ?? {}, stats = detailedStatValues(pack, mode, build, tunes, modules);
    const state = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
    const sprint = Math.floor(Math.fround(state.value('GSprintToFireTime', pack.weapon.timings.sprintToFireSeconds)) * 1000);
    const status = row.status === 'certified' && !out.stopped ? 'certified' : 'Best found', felt = 100 * Math.sqrt(row.loss * scale / 100);
    console.log(`${head} | ${status} | felt recoil ${felt.toFixed(1)}% | ${flags.stat} ${stats[flags.stat]?.toFixed(1)} | ADS ${stats.adsTime} ms, ` +
      `sprint to fire ${sprint} ms, ADS movement ${stats.adsSpeed.toFixed(2)} m/s | sway ${stats.breath?.toFixed(2)}, ${stats.movementSway?.toFixed(2)} | ${row.cost} | ${took.toFixed(1)} s`);
    rows.push({weapon: weapon.name, id: weapon.id, mode, level, of, status, felt, sprint, stats, cost: row.cost, seconds: took, config: row.config, tunes,
      parts: row.config.map(part => `${part.slotPath}: ${catalog.names[part.itemId]}`)});
  }
}
if (flags.out) writeFileSync(flags.out, JSON.stringify(rows, null, 1));
