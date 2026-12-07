// Differential scoring test for the Accelerated solver (spec §9 check 5): N random legal builds per weapon,
// scored by the pinned JavaScript calculator (presets.recoil raw + objectives, as native replay does) and by the
// Rust scoring core (solver/), must agree bit for bit: loss, handling tiebreak, every component, price and the
// mounted items in order, every registered detailed stat (builder/detailed-stats.mjs, read from the registry, so a new
// stat is covered automatically) and the four main stats floors read. Until this passes, Accelerated results are
// Best found only.
//
//   node tests/accelerated_scoring.mjs [--weapons 18020000001,18010000038] [--count 3000] [--seed 1]
//        [--mode bd] [--data <export>/data] [--runtime <dir>] [--binary solver/target/release/accelerated(.exe)]
//
// Build the solver first: cargo build --release --manifest-path solver/Cargo.toml
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {exportModel} from '../tools/export_accelerated_model.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {createDetailedStatEvaluator, ignoredStatIds} from '../tools/detailed_stat_values.mjs';
import {detailedStats} from '../builder/detailed-stats.mjs';
import {statIds} from '../tools/optimizer_policy.mjs';
import {acceleratedScratch, parseFlags, REPO} from '../tools/proof_cli.mjs';

const usage = 'node tests/accelerated_scoring.mjs [--weapons <id,id>] [--count 3000] [--seed 1] [--mode bd] [--data <dir>] [--runtime <dir>] [--binary <exe>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {weapons: '18020000001,18010000038', count: '3000',
  seed: '1', mode: 'bd', data: undefined, runtime: undefined,
  binary: join(REPO, 'solver/target/release', process.platform === 'win32' ? 'accelerated.exe' : 'accelerated')}});
if (!existsSync(flags.binary)) {
  console.error(`No solver binary at ${flags.binary}; run: cargo build --release --manifest-path solver/Cargo.toml`);
  process.exit(2);
}
const count = Number(flags.count), mode = flags.mode;
const WEIGHTS = [{pattern: 0.4, camera: 0.2, kick: 0.4}, {pattern: 0.5, camera: 0, kick: 0.5}, {pattern: 0.2, camera: 0.5, kick: 0.3},
  {pattern: 1, camera: 0, kick: 0}, {pattern: 0, camera: 0, kick: 1}];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const outDir = acceleratedScratch('models');
mkdirSync(outDir, {recursive: true});
let failed = false;

// Rust must refuse an unknown schema.
{
  const refused = spawnSync(flags.binary, ['score'], {input: JSON.stringify({schema: 999}) + '\n', encoding: 'utf8'});
  const ok = refused.status === 1 && /unknown model schema/.test(refused.stderr);
  console.log(`unknown schema refused: ${ok ? 'yes' : 'NO'}`);
  if (!ok) failed = true;
}

for (const weapon of flags.weapons.split(',')) {
  const started = performance.now();
  const {model, pack, shop, prices, modules} = await exportModel({weapon, mode, data: flags.data, runtime: flags.runtime});
  const exportMs = performance.now() - started;
  const {kernel, curves, calculate} = modules;
  const modelFile = join(outDir, `${weapon}-${mode}-${model.stamp.data_hash}.json`);
  writeFileSync(modelFile, JSON.stringify(model));
  const resolve = config => curves.o(pack, config, mode);
  const scorers = WEIGHTS.map(weights => presets.recoil.create({pack, request: {mode, weights}, kernel, curves, calculate, mode, resolve}));
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const allowed = new Set(model.mounts.players.filter(p => p.var !== 0).map(p => p.path + '|' + p.item));
  const random = mulberry32(Number(flags.seed) * 7919 + Number(weapon.slice(-4)));
  const pick = list => list[Math.floor(random() * list.length)];
  // Huge limits: every value is computed and none stops the evaluation.
  const LIMITS = Object.fromEntries(Object.entries(detailedStats).map(([id, stat]) => [id, stat.direction === 'min' ? 0 : 1e300]));
  const detailed = createDetailedStatEvaluator(pack, mode, LIMITS, {calculate, kernel, curves});
  const rmsIgnored = ignoredStatIds(pack).length > 0;

  const cases = [];
  for (let n = 0; n < count; n++) {
    let build = resolve([]);
    const steps = n === 0 ? 0 : 1 + Math.floor(random() * 14);
    for (let step = 0; step < steps; step++) {
      const slots = build.slots.filter(slot => slot.options.some(item => allowed.has(slot.slotPath + '|' + item)));
      if (!slots.length) break;
      const slot = pick(slots);
      const keep = build.config.filter(row => row.slotPath !== slot.slotPath && !row.slotPath.startsWith(slot.slotPath + '/'));
      const options = slot.options.filter(item => allowed.has(slot.slotPath + '|' + item));
      build = resolve(random() < 0.12 ? keep : [...keep, {slotPath: slot.slotPath, itemId: pick(options)}]);
    }
    build = resolve(build.config);
    const tunes = {};
    for (const row of build.mounted) {
      for (const id of pack.parts[row.itemId]?.tuneIds ?? []) {
        const control = curves.c(pack, row, id);
        if (!control) continue;
        const roll = random();
        let value;
        if (roll < 0.55 && control.enabled !== false) value = pick(curves.n(control));
        else if (roll < 0.62) value = (random() - 0.5) * 2 * (Math.abs(Number(control.range?.maxValue)) || 10) * 1.3;
        else if (roll < 0.66) value = Number(control.range?.defaultValue) || 0;
        if (value !== undefined) (tunes[row.slotPath] ??= {})[id] = value;
      }
    }
    const w = n % WEIGHTS.length;
    let expected;
    try {
      const scorer = scorers[w];
      const components = scorer.raw(build, tunes);
      const [loss, handling] = scorer.objectives(components);
      const cost = build.mounted.filter(row => row.source === 'equipped').reduce((total, row) => total + costs[row.itemId], 0);
      // Detailed-stat values a request can limit (milestone 3), through the replay path Exact ordinary uses.
      const limits = detailed(build, tunes).detailedValues;
      const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
      const stats = Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
      expected = {ok: true, loss, handling, cost, components, limits, stats, mounted: build.mounted.map(row => [row.slotPath, row.itemId])};
    } catch (error) {
      expected = {ok: false, error: String(error.message ?? error)};
    }
    cases.push({request: {id: n, config: build.config.map(({slotPath, itemId}) => ({slotPath, itemId})), tunes,
      weights: Object.entries(WEIGHTS[w])}, expected});
  }
  const jsMs = performance.now() - started - exportMs;

  const rustStarted = performance.now();
  const run = spawnSync(flags.binary, ['score', '--model', modelFile],
    {input: cases.map(c => JSON.stringify(c.request)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 30});
  const rustMs = performance.now() - rustStarted;
  if (run.status !== 0) {
    console.error(`${weapon}: solver exited ${run.status}\n${run.stderr}`);
    failed = true;
    continue;
  }
  const replies = run.stdout.trim().split('\n').map(line => JSON.parse(line));
  const mismatches = [];
  let scored = 0, errors = 0, tuned = 0, rmsValues = 0;
  const statValues = {};
  const same = (a, b) => Object.is(a, b);
  for (const [index, {request, expected}] of cases.entries()) {
    const got = replies[index];
    if (Object.keys(request.tunes).length) tuned++;
    const problems = [];
    if (!got || got.id !== request.id) problems.push('missing reply');
    else if (expected.ok !== got.ok) problems.push(`ok js=${expected.ok} rust=${got.ok} (${expected.error ?? got.error})`);
    else if (!expected.ok) errors++;
    else {
      scored++;
      for (const key of ['loss', 'handling', 'cost']) if (!same(expected[key], got[key])) problems.push(`${key} js=${expected[key]} rust=${got[key]}`);
      for (const key of ['pattern', 'camera', 'kick', 'ads_seconds', 'sprint_to_fire_seconds']) {
        if (!same(expected.components[key], got.components[key])) problems.push(`${key} js=${expected.components[key]} rust=${got.components[key]}`);
      }
      if ('horizontal_speed' in expected.components && !same(expected.components.horizontal_speed, got.components.horizontal_speed)) {
        problems.push(`horizontal_speed js=${expected.components.horizontal_speed} rust=${got.components.horizontal_speed}`);
      }
      for (const [key, value] of Object.entries(expected.limits)) {
        const rust = got.limits?.[key] ?? undefined;
        if (!same(value, rust)) problems.push(`${key} js=${value} rust=${rust}`);
        else if (key.startsWith('gunStability') && value !== undefined) rmsValues++;
      }
      for (const id of Object.keys(detailedStats)) {
        if (!(id in expected.limits) && got.limits?.[id] != null) problems.push(`Rust has ${id} for a pack without its data`);
        else if (id in expected.limits) statValues[id] = (statValues[id] ?? 0) + 1;
      }
      for (const [key, value] of Object.entries(expected.stats)) {
        if (!same(value, got.stats?.[key])) problems.push(`stat ${key} js=${value} rust=${got.stats?.[key]}`);
      }
      if (JSON.stringify(expected.mounted) !== JSON.stringify(got.mounted)) problems.push(`mounted js=${JSON.stringify(expected.mounted)} rust=${JSON.stringify(got.mounted)}`);
    }
    if (problems.length) mismatches.push({id: request.id, problems, request});
  }
  const distinct = new Set(cases.filter(c => c.expected.ok).map(c => c.expected.loss)).size;
  console.log(`${weapon} ${mode} model ${model.stamp.data_hash}: ${cases.length} builds (${tuned} tuned, ${distinct} distinct losses), ` +
    `${scored} scored + ${errors} rejected by both, ${rmsValues / 2} with Gun Stability, ` +
    `${Object.keys(statValues).length}/${Object.keys(detailedStats).length} stats compared, ${mismatches.length} mismatches | export ${exportMs.toFixed(0)} ms, ` +
    `JS ${jsMs.toFixed(0)} ms, Rust ${rustMs.toFixed(0)} ms`);
  for (const m of mismatches.slice(0, 5)) console.log(`  case ${m.id}: ${m.problems.join('; ')}\n    ${JSON.stringify(m.request).slice(0, 600)}`);
  if (mismatches.length || scored === 0) failed = true;
}
console.log(failed ? 'FAIL' : 'PASS: JavaScript and Rust scores are bit-identical');
process.exitCode = failed ? 1 : 0;
