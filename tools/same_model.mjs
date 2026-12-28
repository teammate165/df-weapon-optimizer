// Does this working tree give the Rust solver exactly what an older commit gave it? Builds every weapon's model and
// solver request in the three modes with both versions and compares them as text. For a new request option or a
// JavaScript refactor that must leave existing searches alone.
//
//   node tools/same_model.mjs [--ref HEAD] [--data <export>/data]
//
// Exits 1 on any difference. It runs no search, so it says nothing about solver/ or about the steps that call the
// solver (rust_core.mjs solveAndCheck, quick_build.mjs, all_round.mjs). A request may be refused: both
// versions must then refuse alike.
import {execFileSync, spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {codeImport, DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = 'node tools/same_model.mjs [--ref <commit>] [--data <export>/data]';
const {flags: {ref, data, part, old}} = parseFlags(process.argv.slice(2), {usage,
  defaults: {ref: 'HEAD', data: DEFAULT_DATA, part: undefined, old: undefined}});

async function compare() {
  const load = async root => {
    const [{buildRustModel}, {prepareSolve}, {defaultRecoilWeights: weights}] = await Promise.all(
      ['tools/rust_model.mjs', 'tools/rust_core.mjs', 'builder/optimizer_weights.mjs'].map(file => codeImport(root, file)));
    return input => {
      const attempt = run => { try { return run(); } catch (error) { return `refused: ${error.message}`; } };
      return JSON.stringify([attempt(() => buildRustModel(input)), attempt(() => prepareSolve({...input, weights}).solverRequest)]);
    };
  };
  const now = await load(REPO), before = await load(old), {modules} = await loadRuntime();
  const [k, n] = part.split('/').map(Number);
  let same = 0, different = 0, refused = 0;
  for (const {id, name} of readJson(join(data, 'catalog.json')).weapons.filter((_, i) => i % n === k)) {
    const {pack, shop, prices} = loadWeapon(data, id);
    const banned = Object.keys(pack.parts).slice(0, 3);
    for (const mode of ['bd', 'sol', 'mp']) {
      for (const request of [{}, {...(mode === 'mp' ? {} : {budget: 150000}), forbidden_item_ids: banned, stat_limits: {adsTime: 400}}]) {
        const input = {pack, shop, prices, mode, modules, request};
        const mine = now(input);
        if (mine.includes('"refused: ')) { refused++; console.log(`refused: ${name} ${mode}: ${mine.match(/"refused: [^"]*/)[0]}`); }
        if (mine === before(input)) same++;
        else { different++; console.log(`different: ${name} ${mode} ${JSON.stringify(request)}`); }
      }
    }
  }
  console.log(`part ${part}: ${same} same, ${different} different, ${refused} refused`);
  if (different || !same) process.exitCode = 1;
}

if (part) await compare();
else {
  if (!existsSync(join(data, 'catalog.json'))) fail(`No catalog.json in ${data}`, usage);
  const dest = join(REPO, `.scratch/same-model-${process.pid}`), snapshot = (...args) =>
    execFileSync(process.execPath, [join(REPO, 'tools/snapshot_code.mjs'), dest, ...args], {stdio: 'pipe'});
  snapshot('--ref', ref);
  try {
    const parts = Math.min(6, Math.ceil(availableParallelism() / 2));
    const codes = await Promise.all(Array.from({length: parts}, (_, k) => new Promise(done => spawn(process.execPath,
      [fileURLToPath(import.meta.url), '--part', `${k}/${parts}`, '--old', dest, '--data', data], {stdio: 'inherit'}).on('exit', done))));
    const ok = codes.every(code => code === 0);
    console.log(ok ? `PASS: every model and solver request is the same as at ${ref}` : `FAIL: something differs from ${ref}`);
    if (!ok) process.exitCode = 1;
  } finally { snapshot('--clean'); }
}
