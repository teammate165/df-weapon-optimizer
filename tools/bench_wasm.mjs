// What the site's search returns within its time limit: Low Recoil in Operations (--mode for the others) on solver.wasm, one thread, per weapon.
//   node tools/bench_wasm.mjs [--weapons all|<id,...>] [--seconds 30] [--jobs 4] [--data <export>/data] [--wasm <solver.wasm>] [--accept]
//        [--out <summary.json>] [--baseline <summary.json>] [--all-round [--auto]] [--mode sol|bd|mp]
// Runs the page's own steps (`solveAndCheck`, tools/rust_core.mjs), --jobs weapons at once.
// Gate: a weapon that certified its lowest recoil, Quick or alternates in the standing baseline
// (.scratch/rust/site-baseline.json, this machine only) must still do so; a lost one is run again alone before it counts.
// --all-round runs that preset instead, conversion kits included, against its own standing baseline (all-round-baseline.json):
// a proven trade, tie-break or (Operations) set of alternates must stay proven. Guns the preset leaves out count as Low Recoil.
// --auto: with Auto budget, the page's default in Operations (Min, Balanced and Max, all-round-auto-baseline.json).
// --out saves each weapon's time and builds; --baseline compares with such a file (time, builds that changed). Take both
// with the same --jobs on a quiet machine: control first, then treatment.
// With the game running, times and certificates lost to the clock mean nothing: it warns, marks --out and refuses --accept.
// --accept makes these results the baseline for the weapons run. Exit codes: 0 = nothing lost, 1 = lost or a failed replay.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {constants, setPriority} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isMainThread, parentPort, Worker, workerData} from 'node:worker_threads';
import {runWasm} from '../builder/wasm-solver.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {gameRunning, holdChecks} from './checks_lock.mjs';
import {exportModel} from './export_rust_model.mjs';
import {DEFAULT_DATA, fail, parseFlags, readJson, REPO, rustScratch} from './proof_cli.mjs';
import {prepareSolve, solveAndCheck} from './rust_core.mjs';

// More than any build costs, as the page sends it with Auto budget.
const NO_CAP = 1e7;

async function runCase(entry, {module, data, limit, allRound, auto, mode}) {
  const {config: _, ...request} = {...entry.request, ...(auto && {budget: NO_CAP})};
  const {model: exported, pack, shop, prices, modules} = await exportModel({weapon: entry.id, mode, data, request});
  const model = JSON.stringify(exported), prepared = prepareSolve({pack, mode, weights, request, modules});
  const started = performance.now();
  const search = () => solveAndCheck({pack, mode, weights, modules, shop, prices, ...prepared, quick: true, allRound, auto, seconds: limit,
    solve: async (solverRequest, seconds) => runWasm(module, {model, solverRequest, seconds})});
  if (allRound) return allRoundRow({...entry, mode, auto}, search, started);
  const out = await search();
  const seconds = (performance.now() - started) / 1e3, max = out.results.find(row => row.label === 'Max')?.status;
  const rows = out.results.filter(row => row.versus_max).map(row => `${row.label} ${row.status} ${row.versus_max.ads_time[1]} ms ` +
    `+${(100 * (row.versus_max.felt_recoil - 1)).toFixed(1)}%${row.replay === 'identical' ? '' : ' REPLAY FAILED'}`);
  const builds = out.results.map(({label, status, loss, cost, config, tunes}) => ({label, status, loss, cost, config, tunes}));
  return {id: entry.id, weapon: entry.weapon, builds, seconds, replay_ok: out.replay_ok !== false,
    certified: {max: max === 'certified', quick: out.quick_proven?.quick === true, alternates: out.quick_proven?.alternates === true},
    text: `${entry.weapon}: lowest recoil ${max} | ` +
      `${[...rows, out.quick_note, out.alternates_note].filter(Boolean).join(' | ')} | ${seconds.toFixed(1)} s`};
}

async function allRoundRow(entry, search, started) {
  const out = await search();
  const seconds = (performance.now() - started) / 1e3, [row] = out.results, round = out.all_round;
  const trade = row?.status === 'certified', low = round?.level === null;
  const claim = !row ? 'no build found' : low ? `Low Recoil ${row.status}` : `${(100 * round.felt).toFixed(1)}% of ${round.base}, trade ${row.status}, tie-break ${round.steadiest ? 'proven' : 'open'}` +
    out.results.slice(1).map(row => ` | ${row.label} ${row.cost}: ${(100 * row.felt).toFixed(1)}% ${row.status}`).join('') + (out.alternates_note ?? out.auto_note ? ` | ${out.alternates_note ?? out.auto_note}` : '');
  // Detonation's Min and Balanced, Operations' alternates; one that is proven not to exist counts.
  const tiers = low ? {} : entry.auto ? {min: out.proven.minimum && trade, balanced: out.proven.balanced && trade} : entry.mode === 'sol' ? {alternates: round?.alternates === true} : entry.mode !== 'bd' ? {} : {min: out.proven.minimum && trade, balanced: out.proven.balanced && trade};
  return {id: entry.case, weapon: entry.weapon, seconds, replay_ok: out.replay_ok !== false,
    builds: out.results.map(({label, status, loss, cost, config, tunes}) => ({label, status, loss, cost, config, tunes})),
    // The Low Recoil fallback has no tie-break to prove.
    certified: {trade, steadiest: trade && (low || round.steadiest), ...tiers}, text: `${entry.weapon}: ${claim} | ${seconds.toFixed(1)} s`};
}

if (!isMainThread) {
  parentPort.on('message', async entry => parentPort.postMessage(await runCase(entry, workerData)));
} else {
  const usage = 'node tools/bench_wasm.mjs [--weapons all|<id,...>] [--seconds 30] [--jobs 4] [--data <export>/data] [--wasm <solver.wasm>] [--accept] [--out <summary.json>] [--baseline <summary.json>] [--all-round [--auto]] [--mode sol|bd|mp]';
  const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['accept', 'all-round', 'auto'], defaults: {mode: 'sol', weapons: 'all', seconds: '30', jobs: '4', out: undefined, baseline: undefined,
    data: DEFAULT_DATA, wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm')}});
  const {mode} = flags;
  const control = flags.baseline ? readJson(flags.baseline) : null, allRound = Boolean(flags['all-round']), auto = Boolean(flags.auto);
  if (auto && !(allRound && mode === 'sol')) fail('--auto goes with --all-round in Operations', usage);
  if (control && (Boolean(control.all_round) !== allRound || Boolean(control.auto) !== auto)) fail('--baseline was taken with the other preset');
  for (const key of ['seconds', 'jobs']) if (control && control[key] !== Number(flags[key])) fail(`--baseline was taken with --${key} ${control[key]}`);
  // Windows moves a windowless process of normal priority to the efficiency cores after about 3 s (half speed); a page
  // in front runs on the performance cores.
  setPriority(constants.priority.PRIORITY_ABOVE_NORMAL);
  const all = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.data, '--modes', mode],
    {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
  // The Compound Bow has no recoil to optimize; tools/diff_rust.mjs excludes it the same way.
  const cases = flags.weapons === 'all' ? all.filter(x => (allRound || x.case === x.id) && !/\bbow\b/i.test(x.weapon))
    : flags.weapons.split(',').map(id => all.find(x => x.case === id) ?? fail(`No sweep case ${id}`, usage));
  if (flags.weapons === 'all') await holdChecks('bench_wasm');
  const busy = 'Delta Force is running: these times are not comparable. Close it and run again.';
  let game = gameRunning();
  if (game && flags.accept) fail(`${busy} No baseline is taken.`);
  if (game) console.log(busy);
  const context = {module: await WebAssembly.compile(readFileSync(flags.wasm)), data: flags.data, limit: Number(flags.seconds), allRound, auto, mode};
  const run = (entries, jobs) => Promise.all(Array.from({length: Math.min(jobs, entries.length)}, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), {workerData: context}), done = [];
    const next = () => entries.length ? worker.postMessage(entries.shift()) : worker.terminate().then(() => resolve(done));
    worker.on('error', reject).on('message', row => { console.log(row.text); done.push(row); next(); });
    next();
  }))).then(parts => parts.flat());

  const file = rustScratch(`${allRound ? 'all-round' : 'site'}${auto ? '-auto' : ''}-baseline${mode === 'sol' ? '' : `-${mode}`}.json`), saved = existsSync(file) ? readJson(file) : null;
  if (!saved && !flags.accept && !flags.out) fail(`No certificate baseline at ${file}: run python tools/local_inputs.py in a worktree, or --accept to make one`);
  if (saved && saved.seconds !== context.limit) console.log(`Not compared: the baseline was taken at ${saved.seconds} s`);
  const before = saved?.seconds === context.limit ? saved.weapons : {};
  const lost = row => Object.keys(row.certified).filter(key => before[row.id]?.[key] && !row.certified[key]);
  let rows = await run([...cases], Number(flags.jobs));
  const again = new Set(rows.filter(row => lost(row).length).map(row => row.id));
  if (again.size) {
    console.log('Lost against the baseline; again, one at a time:');
    rows = [...rows.filter(row => !again.has(row.id)), ...await run(cases.filter(x => again.has(allRound ? x.case : x.id)), 1)];
  }
  const count = key => rows.filter(row => row.certified[key]).length, times = rows.map(row => row.seconds).sort((a, b) => a - b);
  console.log(`${rows.length} weapons, certified: ${allRound ? `trade ${count('trade')}, tie-break ${count('steadiest')}${mode === 'bd' || auto ? `, Min ${rows.filter(row => row.certified.min !== false).length}, Balanced ${rows.filter(row => row.certified.balanced !== false).length}` : ''}` : `lowest recoil ${count('max')}, Quick ${count('quick')}`}, ` +
    `everything ${rows.filter(row => Object.values(row.certified).every(Boolean)).length}; median ${times[times.length >> 1].toFixed(1)} s`);
  // It may have started meanwhile.
  if (!game && (game = gameRunning())) console.log(busy);
  if (control?.game_running) console.log('The --baseline run was taken with Delta Force running: its times are not comparable.');
  if (flags.out) writeFileSync(flags.out, JSON.stringify({...(game && {game_running: true}), ...(allRound && {all_round: true}), ...(auto && {auto: true}), seconds: context.limit, jobs: Number(flags.jobs), weapons: rows}, null, 1));
  if (control) compare(control.weapons, rows);
  const missing = rows.filter(row => !before[row.id]).length;
  if (missing) console.log(`${missing} not in the baseline (--accept adds them)`);
  const bad = rows.filter(row => !row.replay_ok || lost(row).length);
  for (const row of bad) console.log(`${row.replay_ok ? `LOST ${lost(row).join(', ')}` : 'REPLAY FAILED'}: ${row.text}`);
  if (flags.accept && !game && rows.every(row => row.replay_ok)) {
    writeFileSync(file, JSON.stringify({seconds: context.limit, weapons: {...before, ...Object.fromEntries(rows.map(row => [row.id, row.certified]))}}, null, 1));
    console.log(`baseline ${file}`);
  } else if (bad.length) process.exitCode = 1;
}

/** Prints how `rows` differ from an earlier run: total and worst time, weapons over 0.2 s apart, and changed builds. */
function compare(control, rows) {
  const old = new Map(control.map(row => [row.id, row]));
  const pairs = rows.filter(row => old.has(row.id)).map(row => [old.get(row.id), row]);
  if (pairs.length < Math.max(control.length, rows.length)) console.log(`Compared: only the ${pairs.length} weapons in both runs`);
  if (!pairs.length) return;
  const show = f => [0, 1].map(i => f(pairs.map(pair => pair[i].seconds)).toFixed(1)).join(' -> ') + ' s';
  console.log(`against the --baseline run: total ${show(t => t.reduce((a, b) => a + b, 0))}, worst ${show(t => Math.max(...t))}`);
  const list = (name, found) => console.log(`  ${name}: ${found.length}${found.length ? ` (${found.join(', ')})` : ''}`);
  const apart = sign => pairs.filter(([a, b]) => sign * (b.seconds - a.seconds) > 0.2).sort(([a, b], [c, d]) => sign * (d.seconds - c.seconds - b.seconds + a.seconds))
    .map(([a, b]) => `${b.weapon} ${a.seconds.toFixed(1)} -> ${b.seconds.toFixed(1)}`);
  list('over 0.2 s slower', apart(1));
  list('over 0.2 s faster', apart(-1));
  list('builds changed', pairs.filter(([a, b]) => JSON.stringify(a.builds) !== JSON.stringify(b.builds)).map(([, b]) => b.weapon));
}
