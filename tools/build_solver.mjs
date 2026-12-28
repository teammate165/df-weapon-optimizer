// Builds the Rust solver and keeps a named copy, so a comparison never times the wrong binary: a failed build exits 1 and
// leaves no copy, and a name is never reused.
//   node tools/build_solver.mjs <name> [--wasm]     # .scratch/rust/<name>.exe, and with --wasm also .scratch/rust/<name>.wasm
// Chain what uses the copy with &&, and pass its path to --binary, --control or --wasm.
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter, extname, join} from 'node:path';
import {fail, parseFlags, REPO, rustScratch} from './proof_cli.mjs';
import {DEFAULT_BINARY} from './rust_solve.mjs';

const usage = 'node tools/build_solver.mjs <name> [--wasm]', [name, ...rest] = process.argv.slice(2);
if (!/^\w[\w.-]*$/.test(name ?? '')) fail('Missing or unusable <name>', usage);
const {flags} = parseFlags(rest, {usage, booleans: ['wasm'], defaults: {}});
const targets = [{built: DEFAULT_BINARY, args: []}];
if (flags.wasm) targets.push({built: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm'), args: ['--target', 'wasm32-wasip1', '--bin', 'solver']});
for (const target of targets) {
  target.copy = rustScratch(name + extname(target.built));
  if (existsSync(target.copy)) fail(`${target.copy} exists: pick a new name`);
}
const env = {...process.env, PATH: join(homedir(), '.cargo', 'bin') + delimiter + process.env.PATH};
for (const {args} of targets) {
  const {status} = spawnSync('cargo', ['build', '--release', '--quiet', '--locked', ...args], {cwd: join(REPO, 'solver'), env, stdio: 'inherit'});
  if (status !== 0) fail('BUILD FAILED: no copy made');
}
mkdirSync(rustScratch(), {recursive: true});
for (const {built, copy} of targets) {
  copyFileSync(built, copy);
  console.log(copy);
}
