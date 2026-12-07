// Collect minor-stat values for one weapon, for the stat-relationship study (tools/stat_relationships.py).
// Records the stock build, every single change (one part option or one slider end, measured against the
// build it was applied to) and random legal builds with random calibration.
//   node tools/stat_relationships_collect.mjs <payload.json> <runtime dir> <mode> <random count> <out.json>
// <payload.json> is {pack, shop, prices, provenance} as tools/builder_server.py sends to builder_bridge.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {executeModel} from './builder_model.mjs';
import {statDefinitions, valueAt} from '../builder/stat-definitions.js';

const [payloadFile, runtime, mode, randomCountArg, outFile] = process.argv.slice(2);
if (!outFile) throw Error('usage: node tools/stat_relationships_collect.mjs <payload.json> <runtime dir> <mode> <random count> <out.json>');
const curves = await import(pathToFileURL(path.join(runtime, 'curves.mjs')));
const kernel = await import(pathToFileURL(path.join(runtime, 'kernel.mjs')));
const {t: calculate} = await import(pathToFileURL(path.join(runtime, 'attributes.mjs')));
const modules = {curves, kernel, calculate};
const input = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
const {pack} = input;
const weaponId = pack.weaponId;

// Displayed stats plus the two raw kick intensities (random and spring are separate source targets).
const paths = [...statDefinitions.map(d => d.path), 'raw.randomKickIntensity', 'raw.springKickIntensity'];
// Seeded per weapon so a rerun reproduces the same random builds.
let seed = [...weaponId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = list => list[Math.floor(rng() * list.length)];

const evaluate = (config, tunes) =>
  executeModel({...input, action: 'evaluate', request: {weapon_id: weaponId, mode, config, tunes, shot_count: 20}}, modules);
const vector = current => Object.fromEntries(paths.map(p => [p, valueAt(current, p)]).filter(([, v]) => Number.isFinite(v)));
const diff = (a, b) => Object.fromEntries(Object.keys(a).filter(k => Number.isFinite(b[k])).map(k => [k, a[k] - b[k]]));

function controlsOf(build) {
  const out = [];
  for (const mounted of build.mounted) for (const id of pack.parts[mounted.itemId]?.tuneIds ?? []) {
    const control = curves.c(pack, mounted, id);
    if (!control || control.enabled === false) continue;
    out.push({slotPath: mounted.slotPath, id, values: curves.n(control), dflt: control.range.defaultValue});
  }
  return out;
}

const started = Date.now();
const stockResult = await evaluate([], {});
const stock = vector(stockResult.stats.current);
const interventions = [];
let failures = 0;

// Every option of every slot reachable from stock, recursing one level into the slots a new part opens.
async function explore(baseConfig, baseVec, depth) {
  const build = curves.o(pack, baseConfig, mode);
  for (const slot of build.slots.filter(s => !baseConfig.some(c => c.slotPath === s.slotPath))) {
    if (depth > 0 && !slot.slotPath.includes('/')) continue;
    for (const itemId of slot.options) {
      const config = [...baseConfig, {slotPath: slot.slotPath, itemId}];
      const resolved = curves.o(pack, config, mode);
      if (!resolved.mounted.some(m => m.slotPath === slot.slotPath && m.itemId === itemId)) continue;
      let vec;
      try { vec = vector((await evaluate(config, {})).stats.current); } catch { failures++; continue; }
      interventions.push({kind: 'part', slotPath: slot.slotPath, itemId, depth, delta: diff(vec, baseVec)});
      for (const ctl of controlsOf(resolved).filter(c => c.slotPath === slot.slotPath)) {
        for (const value of [ctl.values[0], ctl.values.at(-1)]) {
          if (value === ctl.dflt) continue;
          try {
            const v2 = vector((await evaluate(config, {[ctl.slotPath]: {[ctl.id]: value}})).stats.current);
            interventions.push({kind: 'tune', slotPath: slot.slotPath, itemId, tune: ctl.id, value, delta: diff(v2, vec)});
          } catch { failures++; }
        }
      }
      if (depth === 0 && resolved.slots.some(s => s.slotPath.startsWith(slot.slotPath + '/'))) await explore(config, vec, 1);
    }
  }
}
await explore([], stock, 0);

// Random legal builds: each open slot gets a random option 75% of the time, each slider a random
// position 80% of the time. These describe the catalog, not good builds.
const randoms = [];
for (let i = 0; i < Number(randomCountArg); i++) {
  let config = [];
  const decided = new Set();
  for (let guard = 0; guard < 40; guard++) {
    const open = curves.o(pack, config, mode).slots.filter(s => !decided.has(s.slotPath));
    if (!open.length) break;
    for (const slot of open) {
      decided.add(slot.slotPath);
      if (rng() < 0.25 || !slot.options.length) continue;
      const trial = [...config, {slotPath: slot.slotPath, itemId: pick(slot.options)}];
      if (curves.o(pack, trial, mode).mounted.some(m => m.slotPath === slot.slotPath && m.itemId === trial.at(-1).itemId)) config = trial;
    }
  }
  const build = curves.o(pack, config, mode);
  const tunes = {};
  for (const ctl of controlsOf(build)) if (rng() < 0.8) (tunes[ctl.slotPath] ??= {})[ctl.id] = pick(ctl.values);
  try {
    const res = await evaluate(build.config, tunes);
    randoms.push({stats: vector(res.stats.current), panel: res.stats.current.panel});
  } catch { failures++; }
}

fs.writeFileSync(outFile, JSON.stringify({weaponId, mode, stock, interventions, randoms, failures}));
console.log(weaponId, 'changes', interventions.length, 'randoms', randoms.length, 'failures', failures, 'ms', Date.now() - started);
