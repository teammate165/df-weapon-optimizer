// What the site's search returns within its time limit: Low Recoil in Operations on solver.wasm, one thread, per weapon.
//   node tools/bench_wasm.mjs --weapons <id,...> [--seconds 30] [--data <export>/data] [--wasm <solver.wasm>]
// Runs the page's own steps (`solveAndCheck`, tools/rust_core.mjs). It reports and gates nothing (TODO.md, "judge WASM").
// Weapons run one after another; start up to four processes for more. Compare with a control --wasm of the older solver.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {constants, setPriority} from 'node:os';
import {join} from 'node:path';
import {runWasm} from '../builder/wasm-solver.mjs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {exportModel} from './export_rust_model.mjs';
import {DEFAULT_DATA, fail, parseFlags, REPO} from './proof_cli.mjs';
import {prepareSolve, solveAndCheck} from './rust_core.mjs';

const usage = 'node tools/bench_wasm.mjs --weapons <id,...> [--seconds 30] [--data <export>/data] [--wasm <solver.wasm>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapons: undefined, seconds: '30', data: DEFAULT_DATA,
  wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm')}});
if (!flags.weapons) fail('Missing --weapons', usage);
// Windows moves a windowless process of normal priority to the efficiency cores after about 3 s (half speed); a page
// in front runs on the performance cores.
setPriority(constants.priority.PRIORITY_ABOVE_NORMAL);
const mode = 'sol', limit = Number(flags.seconds), module = await WebAssembly.compile(readFileSync(flags.wasm));
const cases = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.data, '--modes', mode],
  {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
for (const id of flags.weapons.split(',')) {
  const entry = cases.find(x => x.case === id);
  if (!entry) fail(`No sweep case ${id}`, usage);
  const {config: _, ...request} = entry.request;
  const {model: exported, pack, shop, prices, modules} = await exportModel({weapon: id, mode, data: flags.data, request});
  const model = JSON.stringify(exported), prepared = prepareSolve({pack, mode, weights, request, modules});
  const started = performance.now(), elapsed = () => (performance.now() - started) / 1e3;
  const out = await solveAndCheck({pack, mode, weights, modules, shop, prices, ...prepared, quick: true, seconds: limit,
    solve: async (solverRequest, seconds) => runWasm(module, {model, solverRequest, seconds})});
  const rows = out.results.filter(row => row.versus_max).map(row => `${row.label} ${row.status} ${row.versus_max.ads_time[1]} ms ` +
    `+${(100 * (row.versus_max.felt_recoil - 1)).toFixed(1)}%${row.replay === 'identical' ? '' : ' REPLAY FAILED'}`);
  console.log(`${entry.weapon}: lowest recoil ${out.results.find(row => row.label === 'Max')?.status} | ` +
    `${[...rows, out.quick_note, out.alternates_note].filter(Boolean).join(' | ')} | ${elapsed().toFixed(1)} s`);
}
