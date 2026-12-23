// Shared plumbing for the Node proof dev tools (prove_weapon, show_partition_plan, replay_build): flag parsing,
// the calibration runtime, data packs and code-root imports. Node only; not shipped to the Pages export.
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {cpus} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The export every tool reads without --data: `python tools/build_github_pages.py` writes it, and
// `tools/worker_workspace.py setup` builds it in each worktree.
export const DEFAULT_DATA = join(REPO, '.scratch/github-pages-site/data');

/** What got much slower than bench row `before`, judged on the fastest of `runs`: preparation over twice or search over
 * three times as long, and over a second more. Identical searches race: AKM gun kick took 2.2-8.2 s (2026-12-23). */
export const slowdowns = (before, runs) => Object.entries({prepare_ms: 2, search_ms: 3})
  .map(([key, factor]) => ({key, factor, was: before[key], now: Math.min(...runs.map(run => run[key]))}))
  .filter(({factor, was, now}) => now > factor * was && now - was > 1000)
  .map(({key, was, now}) => `${key.replace('_ms', '')} ${was} -> ${now} ms`);

// Timed runs warn when other work holds the CPU: unrelated load (a training job, a build) skews wall times.
// Sampled from os.cpus() over 1 s, since os.loadavg() is always 0 on Windows.
export async function warnIfCpuBusy(label, threshold = 0.25) {
  const sample = () => cpus().reduce((sum, cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return {idle: sum.idle + cpu.times.idle, total: sum.total + total};
  }, {idle: 0, total: 0});
  const before = sample();
  await new Promise(done => setTimeout(done, 1000));
  const after = sample();
  const busy = 1 - (after.idle - before.idle) / Math.max(1, after.total - before.total);
  if (busy > threshold) {
    console.error(`warning: CPU ${Math.round(busy * 100)}% busy before ${label}; wall times are not comparable`);
  }
  return busy;
}
/** Scratch directory of the Rust tests and tools: $ACCEL_SCRATCH when set (tools/verify_rust.mjs gives
 *  each parallel process its own, so none reads another's half-written model), else .scratch/rust. */
export const rustScratch = (...parts) => join(process.env.ACCEL_SCRATCH ?? join(REPO, '.scratch/rust'), ...parts);

// --name value / --flag (boolean when listed in `booleans`); everything else is positional. Unknown flags fail.
export function parseFlags(argv, {defaults = {}, booleans = [], usage = ''} = {}) {
  const flags = {...defaults}, positional = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') { console.log(usage.trim()); process.exit(0); }
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const name = arg.slice(2);
    if (!(name in defaults) && !booleans.includes(name)) fail(`Unknown flag ${arg}`, usage);
    if (booleans.includes(name)) flags[name] = true;
    else if (index + 1 >= argv.length) fail(`Flag ${arg} needs a value`, usage);
    else flags[name] = argv[++index];
  }
  return {flags, positional};
}

export function fail(message, usage = '') {
  console.error(message + (usage ? '\n\n' + usage.trim() : ''));
  process.exit(2);
}

export async function loadRuntime(directory = join(REPO, '.scratch/calibration-check')) {
  const runtime = resolve(directory);
  if (!existsSync(join(runtime, 'kernel.mjs'))) fail(`No calibration runtime in ${runtime} (python tools/verify_calibration_reference.py)`);
  const url = name => pathToFileURL(join(runtime, name)).href;
  const [curves, kernel, {t: calculate}] = await Promise.all(['curves.mjs', 'kernel.mjs', 'attributes.mjs'].map(name => import(url(name))));
  return {modules: {curves, kernel, calculate}, runtimeUrl: pathToFileURL(runtime + '/')};
}

// Catalog + one weapon pack. A wrong weapon id fails loudly with the closest-looking ids.
export function loadWeapon(dataDir, weaponId) {
  const data = resolve(dataDir ?? DEFAULT_DATA);
  if (!existsSync(join(data, 'catalog.json'))) fail(`No catalog.json in ${data} (build one: python tools/build_github_pages.py --output .scratch/<dir>)`);
  if (!weaponId) fail('Missing --weapon <id>');
  const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
  const entry = catalog.weapons.find(row => row.id === weaponId);
  if (!entry || !existsSync(join(data, 'weapons', weaponId + '.json'))) {
    const near = catalog.weapons.filter(row => row.id.slice(0, 6) === String(weaponId).slice(0, 6)).slice(0, 8)
      .map(row => `${row.id} ${row.name}`);
    fail(`Unknown weapon id ${weaponId} in ${data}${near.length ? '\nSame family:\n  ' + near.join('\n  ') : ''}`);
  }
  const pack = JSON.parse(readFileSync(join(data, 'weapons', weaponId + '.json'), 'utf8'));
  return {data, name: entry.name, pack, shop: catalog.shop, prices: catalog.prices};
}

export function codeImport(codeRoot, rel) {
  const file = join(resolve(codeRoot ?? REPO), rel);
  if (!existsSync(file)) fail(`No ${rel} under code root ${resolve(codeRoot ?? REPO)}`);
  return import(pathToFileURL(file).href);
}

export function baseRequest(mode, weaponId, shop) {
  if (!['bd', 'sol', 'mp'].includes(mode)) fail(`Unknown mode ${mode} (bd, sol, mp)`);
  return {weapon_id: weaponId, mode, preset: 'recoil',
    ...(mode === 'bd' ? {budget: shop.weapons[weaponId]?.gunsmithLimit} : {})};
}

export const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
