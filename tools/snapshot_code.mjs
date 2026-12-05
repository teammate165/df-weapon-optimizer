// Freeze the code tree a proof needs, so tools/prove_weapon.mjs --code <dest> keeps measuring the same code
// while tools/ changes (or measures an older commit).
//
//   node tools/snapshot_code.mjs <dest>               # copy this working tree (uncommitted edits included)
//   node tools/snapshot_code.mjs <dest> --ref <ref>   # git worktree add --detach <dest> <ref>
//   node tools/snapshot_code.mjs <dest> --clean       # remove a snapshot made by this tool
//
// Copies the same folders as tools/run_sweep.py's sweep snapshot (SNAPSHOT_DIRS, read from that file so the two
// agree; archive/ and __pycache__ skipped) plus data/*.json and data/solver_starts/. The Node WebGPU module
// .scratch/node-gpu-benchmark is linked, not copied, as a Windows junction (a symlink elsewhere) at
// <dest>/.scratch/node-gpu-benchmark; without it --gpu start ranking falls back to CPU, so a warning is printed.
// The calibration runtime is not copied: prove_weapon.mjs reads it from this checkout (--runtime).
// --clean never deletes through the junction: it removes the link itself first (non-recursive, checked with
// lstat), refuses if any other link remains inside, then removes the copy, or hands a --ref worktree to
// tools/remove_worktree.py (which finds and unlinks every junction or symlink inside on its own, so links made
// here need no separate record).
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {fail, parseFlags, REPO} from './proof_cli.mjs';

const usage = `node tools/snapshot_code.mjs <dest> [--ref <git ref>]
node tools/snapshot_code.mjs <dest> --clean`;
const {flags, positional} = parseFlags(process.argv.slice(2), {usage, booleans: ['clean'], defaults: {ref: undefined}});
if (positional.length !== 1) fail('Give exactly one destination directory', usage);
const dest = resolve(positional[0]);
const GPU = '.scratch/node-gpu-benchmark';
const link = join(dest, GPU);
const git = (args, cwd = REPO) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
const lstatOrNull = path => { try { return lstatSync(path); } catch { return null; } };

function snapshotDirs() {
  const source = readFileSync(join(REPO, 'tools/run_sweep.py'), 'utf8');
  const match = /^SNAPSHOT_DIRS = \(([^)]*)\)/m.exec(source);
  if (!match) fail('tools/run_sweep.py: SNAPSHOT_DIRS not found; keep the snapshot lists in step');
  return [...match[1].matchAll(/'([^']+)'/g)].map(item => item[1]);
}

function linksInside(dir, found = []) {
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink() || lstatSync(path).isSymbolicLink()) found.push(path);
    else if (entry.isDirectory()) linksInside(path, found);
  }
  return found;
}

function isWorktree(dir) {
  const marker = lstatOrNull(join(dir, '.git'));
  if (!marker?.isFile()) return false;
  const listed = git(['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('worktree '))
    .map(line => resolve(line.slice(9)).toLowerCase());
  return listed.includes(dest.toLowerCase());
}

function clean() {
  if (!existsSync(dest) && !lstatOrNull(dest)) fail(`${dest} does not exist`);
  if (dest.toLowerCase() === REPO.toLowerCase() || REPO.toLowerCase().startsWith(dest.toLowerCase() + '\\'))
    fail(`Refusing to clean ${dest}: it is or contains this checkout`);
  const stat = lstatOrNull(link);
  if (stat) {
    if (!stat.isSymbolicLink()) fail(`${link} is a real directory, not a link; refusing to delete it`);
    rmSync(link);  // the link itself: no recursive flag, so the WebGPU module it points at is untouched
    if (lstatOrNull(link)) fail(`Could not remove the link ${link}; nothing else was deleted`);
    console.log(`Removed link ${link}`);
  }
  const leftovers = linksInside(dest);
  if (leftovers.length) fail(`Refusing to delete ${dest}: it still contains links:\n  ${leftovers.join('\n  ')}`);
  if (isWorktree(dest)) {
    // Discards nothing but this tool's own detached checkout; remove_worktree.py rechecks for links first.
    execFileSync(process.env.PYTHON || 'python', [join(REPO, 'tools/remove_worktree.py'), dest, '--force'],
      {cwd: REPO, stdio: 'inherit'});
  } else {
    if (!existsSync(join(dest, 'tools/exact_ordinary_node_pool.mjs'))) fail(`${dest} does not look like a code snapshot`);
    rmSync(dest, {recursive: true});
    console.log(`Removed ${dest}`);
  }
}

function create() {
  if (lstatOrNull(dest)) fail(`${dest} already exists; pick a new directory or --clean it first`);
  const dirs = snapshotDirs();
  let label;
  if (flags.ref) {
    git(['worktree', 'add', '--detach', dest, flags.ref]);
    label = `${flags.ref} (${git(['rev-parse', '--short', 'HEAD'], dest).trim()}) as a git worktree`;
  } else {
    const skip = new Set(['archive', '__pycache__']);
    for (const dir of dirs) cpSync(join(REPO, dir), join(dest, dir), {recursive: true, filter: path => !skip.has(basename(path))});
    mkdirSync(join(dest, 'data'), {recursive: true});
    for (const file of readdirSync(join(REPO, 'data')).filter(name => name.endsWith('.json')))
      cpSync(join(REPO, 'data', file), join(dest, 'data', file));
    if (existsSync(join(REPO, 'data/solver_starts'))) cpSync(join(REPO, 'data/solver_starts'), join(dest, 'data/solver_starts'), {recursive: true});
    const dirty = git(['status', '--porcelain', '--', ...dirs, 'data']).trim() ? ', with uncommitted edits' : '';
    label = `working tree of ${git(['rev-parse', '--short', 'HEAD']).trim()}${dirty} (${dirs.join(', ')}, data/*.json, data/solver_starts)`;
  }
  const module = join(REPO, GPU);
  if (existsSync(join(module, 'node_modules/webgpu'))) {
    mkdirSync(join(dest, '.scratch'), {recursive: true});
    symlinkSync(module, link, 'junction');
  }
  console.log(`Snapshot of ${label} in ${dest}`);
  if (!existsSync(join(link, 'node_modules/webgpu')))
    console.warn(`WARNING: no WebGPU module at ${link}; --gpu start ranking will fall back to CPU (set up ${GPU} in ${REPO})`);
  else console.log(`Linked ${GPU} -> ${module}`);
  console.log(`Prove with: node tools/prove_weapon.mjs --code ${dest} --weapon <id>\nRemove with: node tools/snapshot_code.mjs ${dest} --clean`);
}

if (flags.clean) clean(); else create();
