// Compares two calculator runtimes on the same builds (tools/check_calculator.py): node check_calculator.mjs <work dir>
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const work = process.argv[2], BUILDS = 6;
const load = (side, name) => import(pathToFileURL(join(work, side, `${name}.mjs`)));
const curves = await load('saved', 'curves');
// Export letters change with every dfttk build, so find the entry point by its content.
const entry = async side => Object.values(await load(side, 'attributes')).find(f => String(f).includes('weaponAttributeResult'));
const [saved, current] = [await entry('saved'), await entry('current')];
let seed = 1;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
const pick = list => list[Math.floor(random() * list.length)];

const differences = new Map();
function compare(a, b, path, label) {
  if (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b) return;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) compare(a[key], b[key], `${path}.${Array.isArray(a) ? '*' : key}`, label);
    return;
  }
  const entry = differences.get(path) ?? {builds: new Set(), weapons: new Set(), example: `${label}: ${JSON.stringify(a)?.slice(0, 80)} -> ${JSON.stringify(b)?.slice(0, 80)}`};
  entry.builds.add(builds);
  entry.weapons.add(label.split(' ')[0]);
  differences.set(path, entry);
}

let builds = 0;
for (const pack of JSON.parse(readFileSync(join(work, 'packs.json'), 'utf8'))) for (const mode of ['sol', 'mp', 'bd']) for (let n = 0; n < BUILDS; n++) {
  const config = !n ? [] : pack.assembly.socketProviders[pack.weaponId].sockets
    .filter(s => (!s.modes || s.modes.includes(mode)) && random() < 0.6)
    .map(s => ({slotPath: String(s.socketId), itemId: pick(s.optionItemIds)}));
  let resolvedLoadout;
  try { resolvedLoadout = curves.o(pack, config, mode); } catch { continue; } // parts that exclude each other
  const tunes = {};
  for (const mounted of resolvedLoadout.mounted) for (const id of pack.parts[mounted.itemId]?.tuneIds ?? []) {
    const control = n && curves.c(pack, mounted, id);
    if (control && control.enabled !== false) (tunes[mounted.slotPath] ??= {})[id] = pick(curves.n(control));
  }
  const run = calculate => {
    try { return calculate(pack, {mode, tacticalEffective: true, resolvedLoadout, tunes, preservePrecision: true, trajectoryShotCount: 20}).current; }
    catch (error) { return {error: error.message.replace(/\d{5,}/g, '#')}; }
  };
  compare(run(saved), run(current), '', `${pack.weaponId} ${mode} ${n ? JSON.stringify(config.map(c => c.itemId)) : 'stock'}`);
  builds++;
}
console.log(`${builds} builds compared, ${differences.size} fields differ`);
for (const [path, {builds: changed, weapons, example}] of differences) console.log(`${path}  ${changed.size} builds; weapons ${weapons.size > 8 ? weapons.size : [...weapons].join(' ')}; ${example}`);
process.exitCode = differences.size ? 1 : 0;
