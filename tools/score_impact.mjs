// What a change to the recoil score or the All-Round limits does to every gun: solves All-Round and Low Recoil Max on every
// stock weapon (Detonation, Operations) with the working tree and with each variant of it, then compares.
//   node tools/score_impact.mjs '<name>=<file>::<old text>::<new text>[&&<file>::<old>::<new>...]' [more variants]
//        [--weapon all|<id,...>] [--modes bd,sol] [--jobs 5] [--threads 4] [--binary <solver.exe>] [--out .scratch/score-impact]
// Example: node tools/score_impact.mjs '39=tools/all_round.mjs::AKM: [0.38]::AKM: [0.39]'
// Each variant is a full copy in <out>/<name>, uncommitted work included, so its own tools (solve_at, show_build) run there with
// --data and --binary. A variant that edits solver/ builds its own solver. Rows: <out>/<name>.json. About a minute per tree.
import {spawn, spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {holdChecks} from './checks_lock.mjs';
import {detailedStatValues} from './detailed_stat_values.mjs';
import {exportModel} from './export_rust_model.mjs';
import {presets} from './optimizer_presets.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';
import {prepareSolve, solveAndCheck} from './rust_core.mjs';
import {runSolver} from './rust_solve.mjs';

const usage = "node tools/score_impact.mjs '<name>=<file>::<old>::<new>[&&...]' ... [--weapon all|<id,...>] [--modes bd,sol] [--jobs 5] [--threads 4] [--data <export>/data] [--binary <solver>] [--out <dir>]";
const SECONDS = 20;

export function parseVariant(text) {
  const at = text.indexOf('='), name = text.slice(0, at);
  const edits = text.slice(at + 1).split('&&').map(edit => edit.split('::'));
  if (!/^[\w.-]+$/.test(name) || ['.', '..', 'now'].includes(name) || edits.some(edit => edit.length !== 3 || !edit[1])) throw Error(`Not a variant: ${text}`);
  return {name, edits};
}
export function applyEdit(text, [file, before, after]) {
  const found = text.split(before).length - 1;
  if (found !== 1) throw Error(`${file}: "${before}" occurs ${found} times, not once`);
  return text.replace(before, () => after);
}

const key = row => `${row.mode} ${row.label} ${row.weapon}`;
const median = list => list.length ? list.toSorted((a, b) => a - b)[list.length >> 1] : 0;
const parts = row => row.config.map(part => `${part.slotPath}:${part.itemId}`).sort().join();
/** All-Round rows of two trees: what is gained and lost, and per mode and tier how the builds with other parts moved. */
export function compareRows(before, after) {
  const real = rows => new Map(rows.filter(row => row.config && row.preset === 'All-Round' && !row.fallback).map(row => [key(row), row]));
  const a = real(before), b = real(after), shared = [...a.keys()].filter(id => b.has(id));
  const changed = shared.filter(id => parts(a.get(id)) !== parts(b.get(id)));
  const groups = Object.entries(Object.groupBy(shared, id => id.split(' ', 2).join(' '))).map(([group, ids]) => {
    const moved = ids.filter(id => changed.includes(id));
    const percent = stat => 100 * (median(moved.map(id => b.get(id).stats[stat] / a.get(id).stats[stat]).filter(Number.isFinite)) - 1);
    return {group, builds: ids.length, changed: moved.length, felt: median(moved.map(id => b.get(id).felt - a.get(id).felt)),
      ...(moved.length && Object.fromEntries(['adsTime', 'horizontal', 'vertical', 'springKickVertical'].map(stat => [stat, percent(stat)])))};
  });
  return {gained: [...b.keys()].filter(id => !a.has(id)), lost: [...a.keys()].filter(id => !b.has(id)), groups,
    moved: changed.map(id => ({id, before: a.get(id), after: b.get(id)}))};
}

async function shard({data, binary, modes, weapon, index, count, threads, out}) {
  const {modules} = await loadRuntime(), rows = [];
  const listed = modes.split(',').flatMap(mode => JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', data, '--modes', mode],
    {encoding: 'utf8', maxBuffer: 1 << 28}).stdout));
  const cases = listed.filter(entry => entry.case === entry.id && (weapon === 'all' || weapon.split(',').includes(entry.id)));
  if (!cases.length) throw Error(`No weapon matches ${weapon}`);
  for (const {id, weapon: name, mode, request: {config: _, ...base}} of cases.filter((_, i) => i % count === index)) {
    const {pack} = loadWeapon(data, id), request = {...base, max_only: true};
    const {model: exported, shop, prices} = await exportModel({weapon: id, mode, data, request}), model = JSON.stringify(exported);
    const resolvePart = config => modules.curves.o(pack, config, mode);
    const scorer = presets.recoil.create({pack, ...modules, mode, request: {mode, weights}, resolve: resolvePart});
    // Guns All-Round measures against their own stock recoil have no limit in common with the rest.
    if (scorer.baseline.pattern_model !== 'ads-chart-sideways-v3') continue;
    for (const allRound of [true, false]) {
      const out = await solveAndCheck({allRound, seconds: SECONDS, pack, mode, weights, modules, shop, prices, ...prepareSolve({pack, mode, weights, request, modules}),
        solve: (ask, left) => runSolver(binary, ['solve', '--stdin', '--seconds', String(left), '--threads', threads], {model, request: JSON.stringify(ask)})});
      const row = {weapon: name, id, mode, preset: allRound ? 'All-Round' : 'Low Recoil', fallback: allRound && out.all_round?.level == null};
      if (!out.results.length) rows.push({...row, status: 'no build'});
      for (const {label, status, cost, config, tunes = {}} of out.results) {
        const build = resolvePart(config);
        rows.push({...row, label, status, replay: out.replay_ok, cost, felt: 10 * Math.sqrt(scorer.score(scorer.raw(build, tunes)) * scorer.solverPlan.normalizer),
          stats: detailedStatValues(pack, mode, build, tunes, modules), config, tunes});
      }
    }
  }
  writeFileSync(out, JSON.stringify(rows));
}

function copyTree(target, {edits}) {
  rmSync(target, {recursive: true, force: true});
  const files = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28}).stdout.split('\0');
  for (const file of files) if (file && !/\.(webp|png|jpg|svg)$/.test(file) && existsSync(join(REPO, file))) cpSync(join(REPO, file), join(target, file));
  cpSync(join(REPO, '.scratch/calibration-check'), join(target, '.scratch/calibration-check'), {recursive: true, dereference: true});
  for (const edit of edits) {
    const file = join(target, edit[0]);
    writeFileSync(file, applyEdit(readFileSync(file, 'utf8'), edit));
  }
}

const run = (root, args) => new Promise((done, failed) => {
  const child = spawn(process.execPath, args, {cwd: root, env: {...process.env, DF_CHECKS_HELD: '1'}});
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { text += part; });
  child.on('error', failed).on('close', code => done({code, text}));
});

async function main() {
  const {flags, positional} = parseFlags(process.argv.slice(2), {usage, defaults: {weapon: 'all', modes: 'bd,sol', jobs: '5', threads: '4', data: DEFAULT_DATA,
    binary: join(REPO, 'solver/target/release/solver.exe'), out: join(REPO, '.scratch/score-impact'), shard: ''}});
  if (flags.shard) return shard({...flags, ...JSON.parse(flags.shard)});
  if (!positional.length) fail('Name at least one variant', usage);
  const data = resolve(flags.data), out = resolve(flags.out), count = Number(flags.jobs);
  const variants = positional.map(parseVariant);
  mkdirSync(out, {recursive: true});
  await holdChecks('score_impact');
  const trees = [{name: 'now', root: REPO, binary: resolve(flags.binary)}, ...variants.map(variant => {
    const root = join(out, variant.name);
    copyTree(root, variant);
    if (!variant.edits.some(([file]) => file.startsWith('solver/'))) return {name: variant.name, root, binary: resolve(flags.binary)};
    const built = spawnSync('cargo', ['build', '--release', '--manifest-path', join(root, 'solver/Cargo.toml')], {encoding: 'utf8'});
    if (built.status) fail(`${variant.name}: ${built.stderr}`);
    return {name: variant.name, root, binary: join(root, 'solver/target/release/solver.exe')};
  })];
  // One tree at a time: every shard already uses several threads.
  for (const tree of trees) {
    const files = Array.from({length: count}, (_, index) => join(out, `${tree.name}-${index}.json`));
    const [played, ...shards] = await Promise.all([run(tree.root, ['tests/play_tests.mjs', data]), ...files.map((file, index) =>
      run(tree.root, ['tools/score_impact.mjs', '--data', data, '--binary', tree.binary, '--weapon', flags.weapon, '--modes', flags.modes, '--threads', flags.threads,
        '--shard', JSON.stringify({index, count, out: file})]))]);
    const broken = shards.find(({code}) => code);
    if (broken) fail(`${tree.name}: ${broken.text.slice(-1500)}`);
    tree.rows = files.flatMap(readJson);
    files.forEach(file => rmSync(file));
    writeFileSync(join(out, `${tree.name}.json`), JSON.stringify(tree.rows));
    const open = tree.rows.filter(row => row.status !== 'certified' || row.replay === false);
    console.log(`\n== ${tree.name}: ${tree.rows.length} results, ${open.length} not certified or not replayed${open.length ? `: ${open.slice(0, 5).map(row => `${row.preset} ${key(row)} ${row.status}`).join('; ')}` : ''}`);
    console.log(played.text.split('\n').filter(line => /^MISS|^PASS|No longer/.test(line)).join('\n') + (played.code ? '\nPLAY TESTS FAIL: a miss outside KNOWN, or the test broke' : ''));
    if (tree.name === 'now') continue;
    const {gained, lost, groups, moved} = compareRows(trees[0].rows, tree.rows), signed = value => (value >= 0 ? '+' : '') + value.toFixed(1);
    console.log(`All-Round gained: ${gained.join(', ') || 'none'}\nAll-Round lost: ${lost.join(', ') || 'none'}`);
    for (const group of groups) console.log(`${group.group}: ${group.changed} of ${group.builds} change parts` + (group.changed ? `; their medians: felt ${signed(group.felt)} points, ADS time ` +
      `${signed(group.adsTime)}%, sideways ${signed(group.horizontal)}%, climb ${signed(group.vertical)}%, spring kick ${signed(group.springKickVertical)}%` : ''));
    const line = ({felt, cost, stats}) => `felt ${felt.toFixed(1)}% ADS ${stats.adsTime} side ${stats.horizontal.toFixed(2)} push ${stats.upwardJump.toFixed(2)} cost ${cost}`;
    const speed = ({before, after}) => after.stats.adsTime / before.stats.adsTime, rougher = ({before, after}) => before.felt - after.felt;
    for (const [title, order] of [['fastest gains', speed], ['most rougher', rougher]]) {
      console.log(title);
      for (const row of moved.toSorted((a, b) => order(a) - order(b)).slice(0, 5)) console.log(`  ${row.id}: ${line(row.before)} -> ${line(row.after)}`);
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
