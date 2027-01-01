// Two builds of one weapon that differ in the measures you name and match in the rest, for an in-game feel comparison
// (.claude/skills/in-game-check). Random search over barrel, stock, grips, handguard, muzzle and foregrip at default sliders,
// from the weapon's own entry in tools/sweep_cases.mjs: its locks, budget and bans (every other fire-rate part, the Silent
// Suppressor included).
//
//   node tools/find_test_pair.mjs --weapon <name or id> [--case <sweep case>] [--mode sol] [--more shake] [--less climb,sideways]
//        [--ratio 1.3] [--hold <measures>] [--tolerance 5] [--sight "VMX Frameless Sight"] [--seconds 20] [--any-row] [--same-flash] [--data <dir>] [--out <json>]
//
// Build B has at least --ratio times the --more measures of build A, and A at least that of B's --less ones. The held measures
// (default: climb, sideways, kick, shake and breath, without the varied ones) agree within --tolerance %. Fire rate always
// matches, and the recoil row too without `--any-row` (then the pattern's size matches, not its shape). `--hold` adds to that default: `--more shake --less climb,sideways --hold score` finds a trade the
// score calls even. `--more kick-side --less kick-up` trades horizontal for vertical kick at the same total.
// `--same-flash`: both builds have the same barrel and the same suppressor, so muzzle flash, which is not in the model, cannot decide.
// Prints the pair with the largest difference, as a share of the stock gun's value, for each number of changed parts (at most 4), as Markdown to mount from. Exit 1: no pair.
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {detailedStats} from '../builder/detailed-stats.mjs';
import {detailedStatValues} from './detailed_stat_values.mjs';
import {presets} from './optimizer_presets.mjs';
import {KICK_TO_UNITS2} from './perceived_recoil.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = `node tools/find_test_pair.mjs --weapon <name or id> [--case <sweep case>] [--mode sol] [--more <measures>]
  [--less <measures>] [--ratio 1.3] [--hold <measures>] [--tolerance 5] [--sight <name>] [--seconds 20] [--any-row] [--same-flash] [--data <dir>] [--out <json>]
measures: climb, sideways, kick, shake, breath, score, kick-side, kick-up`;
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['any-row', 'same-flash'], defaults: {weapon: undefined, case: undefined, mode: 'sol', more: '', less: '',
  ratio: '1.3', hold: '', tolerance: '5', sight: 'VMX Frameless Sight', seconds: '20', data: DEFAULT_DATA, out: undefined}});
const MEASURES = ['climb', 'sideways', 'kick', 'shake', 'breath'], OPTIONAL = ['score', 'kick-side', 'kick-up'];
const list = text => text.split(',').map(name => name.trim()).filter(Boolean);
const more = list(flags.more), less = list(flags.less), varied = [...more, ...less];
const held = [...new Set([...MEASURES, ...list(flags.hold)])].filter(name => !varied.includes(name));
const ratio = Number(flags.ratio), tolerance = Number(flags.tolerance) / 100, {mode} = flags;
const unknown = [...varied, ...held].filter(name => ![...MEASURES, ...OPTIONAL].includes(name));
if (unknown.length) fail(`Unknown measure ${unknown.join(', ')}`, usage);
if (!varied.length) fail('Name at least one measure to vary (--more or --less)', usage);
if (!(ratio > 1) || !(tolerance > 0) || !(Number(flags.seconds) > 0)) fail('--ratio must be over 1; --tolerance and --seconds over 0', usage);

const {names, weapons, prices, shop} = readJson(join(flags.data, 'catalog.json'));
const weapon = weapons.find(row => row.id === flags.weapon) ?? weapons.find(row => row.name.toLowerCase().startsWith(String(flags.weapon).toLowerCase()));
if (!weapon) fail(`No weapon ${flags.weapon}`, usage);
const sweep = spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', flags.data, '--modes', mode], {encoding: 'utf8', maxBuffer: 1 << 28});
if (sweep.status !== 0) fail(sweep.stderr);
const entries = JSON.parse(sweep.stdout).filter(row => row.id === weapon.id), entry = entries.find(row => row.case === (flags.case ?? weapon.id));
if (!entry) fail(`No sweep case ${flags.case ?? weapon.id}; this weapon has ${entries.map(row => row.case).join(', ')}`);
const {fixed, budget = Infinity, forbidden_item_ids: banned} = entry.request;

const {modules} = await loadRuntime(), {curves, kernel, calculate} = modules, {pack} = loadWeapon(flags.data, weapon.id);
const costs = mode === 'bd' ? shop.partCosts : prices, resolve = config => curves.o(pack, config, mode);
// Warfare has no prices to check.
const buyable = id => !banned.includes(id) && (mode === 'mp' || Number.isFinite(costs[id]));
const cost = config => mode === 'mp' ? 0 : config.reduce((sum, row) => sum + (costs[row.itemId] ?? 0), 0);
const preset = presets.recoil.create({pack, kernel, curves, calculate, mode, request: {}, resolve});

// Their sum per axis is the kick score's H and V in units; NaN, so no pair, on a weapon without firing-kick data.
const KICK_STATS = ['randomKickHorizontal', 'springKickHorizontal', 'randomKickVertical', 'springKickVertical'];
function measure(config) {
  const build = resolve(config), state = kernel.u(pack, build, {tacticalEffective: true, mode, tunes: {}}), raw = preset.raw(build, {}, state);
  let climb, sideways;
  if (preset.triggerPattern) ({vertical: climb, horizontal: sideways} = preset.triggerPattern.axes(state));
  else if (raw.random_multiplier) {
    climb = raw.vertical_excursion * raw.random_multiplier[1];
    sideways = raw.horizontal_distance * raw.random_multiplier[0];
  } else [climb, sideways] = [state.value('GRecoil_V', 1), state.value('GRecoil_H', 1)];
  const kicks = detailedStatValues(pack, mode, build, {}, modules, state, KICK_STATS);
  return {config, build, row: state.references.adsRecoilProfileId, string_ms: raw.string_ms, climb, sideways,
    // Both axes equal, unlike the score; the score's own kick on a weapon without firing-kick data.
    kick: Math.hypot(kicks.randomKickHorizontal + kicks.springKickHorizontal, kicks.randomKickVertical + kicks.springKickVertical) || Math.sqrt(raw.kick * KICK_TO_UNITS2), shake: Math.sqrt(raw.shake2), score: preset.score(raw),
    'kick-side': kicks.randomKickHorizontal + kicks.springKickHorizontal, 'kick-up': kicks.randomKickVertical + kicks.springKickVertical,
    breath: detailedStatValues(pack, mode, build, {}, modules, state, ['breath']).breath ?? 0};
}

// Barrel, stock, rear grip, handguard and bases, then muzzle and foregrip slots on them.
const RECOIL_SLOT = /^(1|2|3|4|37)$|\/(6|8)$/;
let seed = 1;
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = options => options[Math.floor(random() * options.length)];
const start = [...fixed], sight = resolve(start).slots.find(slot => slot.slotPath === '11')?.options.find(id => names[id] === flags.sight);
if (sight) start.push({slotPath: '11', itemId: sight});
const found = new Map(), key = config => config.map(row => row.slotPath + ':' + row.itemId).sort().join();
for (const end = Date.now() + Number(flags.seconds) * 1000; Date.now() < end;) {
  let config = [...start];
  try {
    for (const tried = new Set(config.map(row => row.slotPath)); ;) {
      const open = resolve(config).slots.filter(slot => RECOIL_SLOT.test(slot.slotPath) && !tried.has(slot.slotPath));
      if (!open.length) break;
      const slot = pick(open), muzzle = flags['same-flash'] && slot.slotPath.endsWith('/6');
      const options = slot.options.filter(id => buyable(id) && (!muzzle || names[id]?.includes('Suppressor')));
      tried.add(slot.slotPath);
      if (options.length && (muzzle || random() > 0.15)) config.push({slotPath: slot.slotPath, itemId: pick(options)});
    }
    // Resolving can drop a part another one blocks: keep only builds that mount all of theirs.
    const mounted = new Map(resolve(config).config.map(row => [row.slotPath, row.itemId]));
    if (found.has(key(config)) || cost(config) > budget || config.some(row => mounted.get(row.slotPath) !== row.itemId)) continue;
    found.set(key(config), measure(config));
  } catch { /* an illegal combination */ }
}

const near = (a, b) => Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));
const item = (build, path) => build.config.find(row => row.slotPath === path)?.itemId;
const changes = (a, b) => [...new Set([...a.config, ...b.config].map(row => row.slotPath))].filter(path => item(a, path) !== item(b, path));
const flash = build => build.config.filter(row => row.slotPath === '2' || row.slotPath.endsWith('/6')).map(row => row.itemId).sort().join();
const sortBy = held[0], builds = [...found.values()].filter(build => !flags['same-flash'] || build.config.some(row => row.slotPath.endsWith('/6'))).sort((a, b) => a[sortBy] - b[sortBy]), best = new Map();
// Ranked by the difference as a share of the stock gun's value: a large ratio between two tiny values can't be felt.
const stock = measure([...fixed]);
const felt = (a, b) => Math.min(...varied.map(name => Math.abs(a[name] - b[name]) / (stock[name] || 1)));
/** The least ratio over the varied measures, B against A. */
const gap = (a, b) => Math.min(...more.map(name => b[name] / a[name]), ...less.map(name => a[name] / b[name]));
for (let i = 0; i < builds.length; i++) for (let j = i + 1; j < builds.length && near(builds[i][sortBy], builds[j][sortBy]); j++) {
  const p = builds[i], q = builds[j];
  if (!flags['any-row'] && p.row !== q.row || p.string_ms !== q.string_ms || !held.every(name => near(p[name], q[name]))) continue;
  if (flags['same-flash'] && flash(p) !== flash(q)) continue;
  const [a, b] = gap(p, q) >= gap(q, p) ? [p, q] : [q, p], size = gap(a, b);
  if (!(size >= ratio) || !Number.isFinite(size)) continue;
  const share = felt(a, b), changed = changes(a, b);
  if (changed.length <= 4 && share > (best.get(changed.length)?.share ?? 0)) best.set(changed.length, {a, b, size, share, changed});
}

const slotName = path => ({1: 'Rear grip', 2: 'Barrel', 3: 'Stock', 4: 'Handguard', 11: 'Sight', 37: 'Base'})[path] ?? (path.endsWith('/6') ? 'Muzzle' : path.endsWith('/8') ? 'Foregrip' : `Slot ${path}`);
const partName = id => id ? names[id] ?? id : 'stock or empty';
const values = build => detailedStatValues(pack, mode, build.build, {}, modules);
console.log(`${entry.weapon} | ${mode} | ${found.size} builds tried | varies ${varied.join(', ')}; held within ${flags.tolerance}%: ${held.join(', ')}, fire rate${flags['any-row'] ? '' : ', recoil row'}`);
const pairs = [...best].sort(([a], [b]) => a - b).map(([, pair]) => pair);
for (const {a, b, share, changed} of pairs) {
  const common = a.config.filter(row => !changed.includes(row.slotPath));
  console.log(`\n### ${changed.length} part${changed.length > 1 ? 's' : ''} changed; varied measures at least ${(100 * share).toFixed(0)}% of the stock gun's value apart\n\n| | A | B |\n|---|---|---|`);
  for (const path of changed) console.log(`| ${slotName(path)} | ${partName(item(a, path))} | ${partName(item(b, path))} |`);
  console.log(`\nBoth: ${common.map(row => partName(row.itemId)).join(', ') || 'nothing'}; every slider at default.\n\n| Measure | A | B | B against A |\n|---|---:|---:|---:|`);
  for (const name of [...MEASURES, ...OPTIONAL]) console.log(`| ${name} | ${a[name].toFixed(3)} | ${b[name].toFixed(3)} | ${a[name] ? `${(100 * (b[name] / a[name] - 1)).toFixed(0)}%` : '-'} |`);
  const va = values(a), vb = values(b);
  const other = Object.keys(detailedStats).filter(id => Number.isFinite(va[id]) && Number.isFinite(vb[id]) && !near(va[id], vb[id]));
  console.log(`\nOther stats over ${flags.tolerance}% apart: ${other.map(id => `${id} ${+va[id].toFixed(3)} / ${+vb[id].toFixed(3)}`).join(', ') || 'none'}. Muzzle flash is not in the model.`);
}
if (flags.out) writeFileSync(flags.out, JSON.stringify(pairs.map(({a, b, size, share, changed}) => ({weapon: weapon.id, case: entry.case, mode, size, share, changed,
  ...Object.fromEntries([['a', a], ['b', b]].map(([side, {build: _, ...rest}]) => [side, rest]))})), null, 1));
if (!pairs.length) {
  console.log('\nNo pair: raise --tolerance or --seconds, lower --ratio, or try another weapon.');
  process.exitCode = 1;
}
