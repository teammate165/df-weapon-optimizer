// What the site's search returns within its time limit: Low Recoil in Operations on solver.wasm, one thread, per weapon.
//   node tools/bench_wasm.mjs [--weapons all|<id,...>] [--seconds 30] [--jobs 4] [--data <export>/data] [--wasm <solver.wasm>] [--accept]
// Runs the page's own steps (`solveAndCheck`, tools/rust_core.mjs), --jobs weapons at once.
// Gate: a weapon that certified its lowest recoil, Quick or alternates in the standing baseline
// (.scratch/rust/site-baseline.json, this machine only) must still do so; a lost one is run again alone before it counts.
// --accept makes these results the baseline for the weapons run. Exit codes: 0 = nothing lost, 1 = lost or a failed replay.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {constants, setPriority} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isMainThread, parentPort, Worker, workerData} from 'node:worker_threads';
import {runWasm} from '../builder/wasm-solver.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {holdChecks} from './checks_lock.mjs';
import {exportModel} from './export_rust_model.mjs';
import {DEFAULT_DATA, fail, parseFlags, readJson, REPO, rustScratch} from './proof_cli.mjs';
import {prepareSolve, solveAndCheck} from './rust_core.mjs';

const mode = 'sol';

async function runCase(entry, {module, data, limit}) {
  const {config: _, ...request} = entry.request;
  const {model: exported, pack, shop, prices, modules} = await exportModel({weapon: entry.id, mode, data, request});
  const model = JSON.stringify(exported), prepared = prepareSolve({pack, mode, weights, request, modules});
  const started = performance.now();
  const out = await solveAndCheck({pack, mode, weights, modules, shop, prices, ...prepared, quick: true, seconds: limit,
    solve: async (solverRequest, seconds) => runWasm(module, {model, solverRequest, seconds})});
  const seconds = (performance.now() - started) / 1e3, max = out.results.find(row => row.label === 'Max')?.status;
  const rows = out.results.filter(row => row.versus_max).map(row => `${row.label} ${row.status} ${row.versus_max.ads_time[1]} ms ` +
    `+${(100 * (row.versus_max.felt_recoil - 1)).toFixed(1)}%${row.replay === 'identical' ? '' : ' REPLAY FAILED'}`);
  return {id: entry.id, seconds, replay_ok: out.replay_ok !== false,
    certified: {max: max === 'certified', quick: out.quick_proven?.quick === true, alternates: out.quick_proven?.alternates === true},
    text: `${entry.weapon}: lowest recoil ${max} | ` +
      `${[...rows, out.quick_note, out.alternates_note].filter(Boolean).join(' | ')} | ${seconds.toFixed(1)} s`};
}

if (!isMainThread) {
  parentPort.on('message', async entry => parentPort.postMessage(await runCase(entry, workerData)));
} else {
  const usage = 'node tools/bench_wasm.mjs [--weapons all|<id,...>] [--seconds 30] [--jobs 4] [--data <export>/data] [--wasm <solver.wasm>] [--accept]';
  const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['accept'], defaults: {weapons: 'all', seconds: '30', jobs: '4',
    data: DEFAULT_DATA, wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm')}});
  // Windows moves a windowless process of normal priority to the efficiency cores after about 3 s (half speed); a page
  // in front runs on the performance cores.
  setPriority(constants.priority.PRIORITY_ABOVE_NORMAL);
  const all = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.data, '--modes', mode],
    {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
  // The Compound Bow has no recoil to optimize; tools/diff_rust.mjs excludes it the same way.
  const cases = flags.weapons === 'all' ? all.filter(x => x.case === x.id && !/\bbow\b/i.test(x.weapon))
    : flags.weapons.split(',').map(id => all.find(x => x.case === id) ?? fail(`No sweep case ${id}`, usage));
  if (flags.weapons === 'all') await holdChecks('bench_wasm');
  const context = {module: await WebAssembly.compile(readFileSync(flags.wasm)), data: flags.data, limit: Number(flags.seconds)};
  const run = (entries, jobs) => Promise.all(Array.from({length: Math.min(jobs, entries.length)}, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), {workerData: context}), done = [];
    const next = () => entries.length ? worker.postMessage(entries.shift()) : worker.terminate().then(() => resolve(done));
    worker.on('error', reject).on('message', row => { console.log(row.text); done.push(row); next(); });
    next();
  }))).then(parts => parts.flat());

  const file = rustScratch('site-baseline.json'), saved = existsSync(file) ? readJson(file) : null;
  if (!saved && !flags.accept) fail(`No certificate baseline at ${file}: run python tools/local_inputs.py in a worktree, or --accept to make one`);
  if (saved && saved.seconds !== context.limit) console.log(`Not compared: the baseline was taken at ${saved.seconds} s`);
  const before = saved?.seconds === context.limit ? saved.weapons : {};
  const lost = row => Object.keys(row.certified).filter(key => before[row.id]?.[key] && !row.certified[key]);
  let rows = await run([...cases], Number(flags.jobs));
  const again = new Set(rows.filter(row => lost(row).length).map(row => row.id));
  if (again.size) {
    console.log('Lost against the baseline; again, one at a time:');
    rows = [...rows.filter(row => !again.has(row.id)), ...await run(cases.filter(x => again.has(x.id)), 1)];
  }
  const count = key => rows.filter(row => row.certified[key]).length, times = rows.map(row => row.seconds).sort((a, b) => a - b);
  console.log(`${rows.length} weapons, certified: lowest recoil ${count('max')}, Quick ${count('quick')}, ` +
    `everything ${rows.filter(row => Object.values(row.certified).every(Boolean)).length}; median ${times[times.length >> 1].toFixed(1)} s`);
  const missing = rows.filter(row => !before[row.id]).length;
  if (missing) console.log(`${missing} not in the baseline (--accept adds them)`);
  const bad = rows.filter(row => !row.replay_ok || lost(row).length);
  for (const row of bad) console.log(`${row.replay_ok ? `LOST ${lost(row).join(', ')}` : 'REPLAY FAILED'}: ${row.text}`);
  if (flags.accept && rows.every(row => row.replay_ok)) {
    writeFileSync(file, JSON.stringify({seconds: context.limit, weapons: {...before, ...Object.fromEntries(rows.map(row => [row.id, row.certified]))}}, null, 1));
    console.log(`baseline ${file}`);
  } else if (bad.length) process.exitCode = 1;
}
