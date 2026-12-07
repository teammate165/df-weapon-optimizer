// Shared plumbing for the Node proof dev tools (prove_weapon, show_partition_plan, replay_build): flag parsing,
// the calibration runtime, data packs and code-root imports. Node only; not shipped to the Pages export.
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Scratch directory of the Accelerated tests and tools: $ACCEL_SCRATCH when set (tools/verify_accelerated.mjs gives
 *  each parallel process its own, so none reads another's half-written model), else .scratch/accelerated. */
export const acceleratedScratch = (...parts) => join(process.env.ACCEL_SCRATCH ?? join(REPO, '.scratch/accelerated'), ...parts);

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
  const data = resolve(dataDir ?? join(REPO, '.scratch/score-speed-export/data'));
  if (!existsSync(join(data, 'catalog.json'))) fail(`No catalog.json in ${data} (build one: python tools/build_github_pages.py --public --output .scratch/<dir>)`);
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
