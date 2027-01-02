// A simulated player who controls recoil as the user does, as a second opinion on the felt recoil score: which pairs of builds
// still need a play test, and which don't (docs/research/2027-01-02-simulated-test-player.md#tool).
//
//   node tools/archive/simulated_player.mjs <pairs.json> [--data <export>/data]    # pairs of tools/find_test_pair.mjs --out
//   node tools/archive/simulated_player.mjs <builds.json>                          # tools/solve_at.mjs --out: every two builds of a weapon and mode
//   node tools/archive/simulated_player.mjs --played                               # the rule against every pair the user has played
//   [--seeds 300] [--out <json>]
//
// Each build fires 20 shots, --seeds times with the same random draws for both builds of a pair. `miss` is the mean distance
// of the shots from the point aimed at, in degrees. Rule: skip the play test when the score has the builds under 2% apart
// (a tie) or over 10%, or when the simulated player agrees with the score. Alone it judges worse than the score.
// Not simulated: muzzle flash, the gun model, breathing and movement sway, and camera shake (recordings show a tilt that is
// the same whatever the build's shake).
import {readFileSync, writeFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {defaultRecoilWeights as weights} from '../../builder/optimizer_weights.mjs';
import {presets} from '../optimizer_presets.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from '../proof_cli.mjs';
import {recoveryFactor, sourceChartCoefficients, timedRecoil} from '../timed_recoil.mjs';

const SHOTS = 20;
// The user's control, from their M7 recordings of 2027-01-02: share of the average recoil cancelled, how late and over how
// long (ms), and how far off their own hand is (degrees): a steady offset per spray, and a wander within it.
export const USER = {vertical: {share: 1, late: 80, smooth: 150, offset: 0.17}, horizontal: {share: 0.7, late: 120, smooth: 200, offset: 0.18}, wander: 0.12};
// In sprays the aim sits above what the client's kick curves give. The M7 recordings show 0.57, both builds alike; 0.3 is what
// is left after the hand, set so that the M7's misses are the user's own (0.47 and 0.62 degrees).
// shortcut: one value from one gun, measure it on more guns when new spray recordings exist.
export const LIFT = 0.3;
const TIE = 0.02, CLEAR = 0.1;

/** mulberry32: the same draws on every machine. */
function generator(seed) {
  const uniform = () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  return {uniform, normal: () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform())};
}

/** A cubic client curve at `time` (share of its length); 0 outside its keys. */
export function evaluateCurve(keys, time) {
  for (let i = 1; i < keys.length; i++) {
    const [t0, v0, , leave] = keys[i - 1], [t1, v1, arrive] = keys[i];
    if (time < t0 || time > t1) continue;
    const h = t1 - t0, u = (time - t0) / h;
    return (2 * u ** 3 - 3 * u ** 2 + 1) * v0 + (u ** 3 - 2 * u ** 2 + u) * h * leave + (3 * u ** 2 - 2 * u ** 3) * v1 + (u ** 3 - u ** 2) * h * arrive;
  }
  return 0;
}

const kickCurves = JSON.parse(readFileSync(new URL('./client_kick_curves.json', import.meta.url), 'utf8'));

/** What a build does to the aim: shot times, recoil per shot with its random range, kick ranges with their curves, and its
 * felt recoil score. `skip`: why it can't be simulated. */
export function describe(pack, mode, {config, tunes = {}}, modules) {
  const resolve = parts => modules.curves.o(pack, parts, mode), build = resolve(config);
  if (build.config.length !== config.length) return {skip: 'a part does not mount'};
  const state = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes}), {value, references} = state;
  const scorer = presets.recoil.create({pack, ...modules, mode, request: {mode, weights}, resolve});
  const felt = 10 * Math.sqrt(scorer.score(scorer.raw(build, tunes, state)) * scorer.solverPlan.normalizer);
  const path = timedRecoil(pack, build, tunes, {mode, shot_count: SHOTS}, modules, {abstractProfile: true, state, pointsOnly: true});
  if (path.status !== 'modeled') return {felt, skip: path.reason};
  const profile = pack.handling.recoilProfiles[references.adsRecoilProfileId], easeMs = profile.easeSeconds * 1000, recovery = pack.weapon.recoilRecovery;
  const axis = (name, multiplier) => {
    const steps = random => sourceChartCoefficients(profile, SHOTS, name, path.single, random).map(step => step * multiplier / 10);
    return {mean: steps(false), width: steps(true), keep: path.gaps.map(gap => recovery && easeMs > 0 ? recoveryFactor(gap, easeMs, recovery[name]) : 1)};
  };
  const own = pack.firingKickProfile?.randomKick ? pack.firingKickProfile : null, row = value('WeaponAppearanceTable.FiringAnimId', own?.firingAnimId ?? 0);
  const isOwn = row === (own?.firingAnimId ?? 0), profileOfKick = isOwn ? own : pack.firingKickRows?.[String(row)];
  const names = isOwn ? kickCurves.weapons[pack.weapon.weaponId] : kickCurves.rows[row];
  if (profileOfKick && !names) return {felt, skip: `no kick curves for firing row ${row}`};
  const kicks = [];
  if (profileOfKick) {
    const scales = pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId]?.kickScales, reference = scales?.gunKickScale || 1;
    const gun = name => value(`GGunKick${name}`, reference) * value(`GGunkick${name}`, 1) / reference, {randomKick, springKicks, axisScales = {}} = profileOfKick;
    const random = value('GGunkickRandom', scales?.randomKickScale ?? 1), spring = value('GGunkickSpring', scales?.springKickScale ?? 1);
    const add = (part, axis, range, size, {eased = false, flips = false} = {}) => range && names[part]
      && kicks.push({axis, min: range.min * size, max: range.max * size, eased, flips, milliseconds: names[part].seconds * 1000, keys: kickCurves.curves[names[part].curve]});
    const scale = name => axisScales[name] ?? 1, side = springKicks?.leftRight, up = springKicks?.up;
    add('yaw', 'horizontal', randomKick.yaw, scale('randomYaw') * random * gun('H'), {eased: true});
    add('pitch', 'vertical', randomKick.pitch, -scale('randomPitch') * random * gun('V'), {eased: true});
    add('up', 'vertical', up?.absRange, -scale('springUp') * scale('springVertical') * spring * gun('V')); // recordings: the curve points down
    add('side', 'horizontal', side?.absRange, scale('springLeftRight') * scale('springHorizontal') * spring * gun('H') * (side?.kicksPerFire ?? 1), {flips: true});
  }
  return {felt, gaps: path.gaps, easeMs, horizontal: axis('horizontal', value('GRecoil_H', 1)), vertical: axis('vertical', value('GRecoil_V', 1)), kicks};
}

/** The average recoil at every millisecond, as a hand that has learned the gun knows it. */
function averagePath({mean, keep}, fire, easeMs) {
  const path = new Float64Array(fire.at(-1) + 1), ease = Math.max(1, easeMs);
  let at = 0;
  for (let shot = 0; shot < SHOTS - 1; shot++) {
    const gap = fire[shot + 1] - fire[shot];
    for (let ms = 0; ms < gap; ms++) {
      const back = Math.min(1, Math.max(0, (ms - ease - 2) / Math.max(1, gap - ease - 2)));
      path[fire[shot] + ms] = (at + mean[shot] * Math.min(1, ms / ease)) * (1 - back * (1 - keep[shot + 1]));
    }
    at = (at + mean[shot]) * keep[shot + 1];
  }
  path[fire.at(-1)] = at;
  return path;
}

/** Mean miss of a described build in degrees over `seeds` bursts. */
export function simulate(build, {seeds = 300, user = USER, lift = LIFT} = {}) {
  let clock = 0;
  const fire = build.gaps.map(gap => Math.floor(clock += gap)), total = fire.at(-1), axes = ['horizontal', 'vertical'];
  const hand = Object.fromEntries(axes.map(axis => {
    const {share, late, smooth} = user[axis], path = averagePath(build[axis], fire, build.easeMs), from = Math.max(0, late - Math.floor(smooth / 2)) + smooth;
    return [axis, fire.map(time => {
      let sum = 0;
      for (let ms = Math.max(0, time - from); ms < time - from + smooth; ms++) sum += path[ms];
      return -share * sum / smooth;
    })];
  }));
  // Every kick still playing at each shot, by shot and by the shot that caused it.
  const replay = build.kicks.map(kick => fire.map((time, shot) => fire.slice(0, shot).map(cause => {
    const age = time - cause;
    return evaluateCurve(kick.keys, age / kick.milliseconds) * (kick.eased && age < 30 ? 1 - (1 - age / 30) ** 2 : 1); // ease-in assumed
  })));
  let missed = 0;
  for (let seed = 0; seed < seeds; seed++) {
    const {uniform, normal} = generator(seed), off = {horizontal: new Float64Array(SHOTS), vertical: new Float64Array(SHOTS)};
    for (const axis of axes) {
      const {mean, width, keep} = build[axis], offset = user[axis].offset * normal(), knots = Array.from({length: 7}, () => user.wander * normal());
      let at = 0;
      for (let shot = 0; shot < SHOTS; shot++) {
        const place = 6 * fire[shot] / total, knot = Math.min(5, Math.floor(place)), ramp = Math.min(1, fire[shot] / 250);
        off[axis][shot] = at + hand[axis][shot] + ramp * (offset + knots[knot] + (knots[knot + 1] - knots[knot]) * (place - knot));
        at = (at + mean[shot] + width[shot] * (uniform() - 0.5)) * (keep[shot + 1] ?? 1);
      }
    }
    for (let shot = 1; shot < SHOTS; shot++) off.vertical[shot] += lift * Math.min(1, fire[shot] / 50);
    for (const axis of axes) for (const [i, kick] of build.kicks.entries()) {
      // Both builds of a pair use the same draws even when one has fewer kick parts.
      const draw = generator(seed * 16 + 1000003 * (i + 1)).uniform, sizes = kick.axis === axis ? fire.map(() => (kick.min + (kick.max - kick.min) * draw()) * (kick.flips && draw() < 0.5 ? -1 : 1)) : null;
      if (sizes) for (let shot = 1; shot < SHOTS; shot++) for (let cause = 0; cause < shot; cause++) off[axis][shot] += sizes[cause] * replay[i][shot][cause];
    }
    for (let shot = 0; shot < SHOTS; shot++) missed += Math.hypot(off.horizontal[shot], off.vertical[shot]);
  }
  return missed / (seeds * SHOTS);
}

/** Whether two builds need a play test. `score` and `player`: how much worse B is than A, as a share. */
export function secondOpinion(a, b) {
  const score = b.felt / a.felt - 1, player = b.miss / a.miss - 1, size = Math.abs(score);
  const reason = a.skip || b.skip ? 'not simulated' : size < TIE ? 'a tie by score' : size >= CLEAR ? 'score sure' : Math.sign(score) === Math.sign(player) ? 'both agree' : 'they disagree';
  return {score, player, reason, test: reason === 'they disagree' || reason === 'not simulated' && size >= TIE && size < CLEAR};
}

async function work({jobs, data, seeds}) {
  const {modules} = await loadRuntime();
  return jobs.map(({weapon, mode, ...build}) => {
    const described = describe(loadWeapon(data, weapon).pack, mode, build, modules);
    return {felt: described.felt, skip: described.skip, miss: described.skip ? NaN : simulate(described, {seeds})};
  });
}

/** Each job's felt score and miss, split over threads. */
export async function judge(jobs, {data = DEFAULT_DATA, seeds = 300, threads = Math.min(8, availableParallelism() - 1, jobs.length)} = {}) {
  const parts = await Promise.all(Array.from({length: threads}, (_, k) => new Promise((done, failed) => {
    const worker = new Worker(fileURLToPath(import.meta.url), {workerData: {simulatedPlayer: true, jobs: jobs.filter((_, i) => i % threads === k), data, seeds}});
    worker.once('message', done).once('error', failed);
  })));
  return jobs.map((_, i) => parts[i % threads][Math.floor(i / threads)]);
}

if (!isMainThread && workerData?.simulatedPlayer) parentPort.postMessage(await work(workerData));
else if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const usage = 'node tools/archive/simulated_player.mjs <find_test_pair or solve_at --out json> | --played  [--data <export>/data] [--seeds 300] [--out <json>]';
  const {flags, positional} = parseFlags(process.argv.slice(2), {usage, booleans: ['played'], defaults: {data: DEFAULT_DATA, seeds: '300', out: undefined}});
  if (Boolean(flags.played) === (positional.length > 0) || positional.length > 1 || !(Number(flags.seeds) >= 1)) fail('Name one result file, or --played', usage);
  let pairs = flags.played ? readJson(join(REPO, 'data/play_tests.json')).pairs : readJson(positional[0]);
  if (!Array.isArray(pairs)) fail('Not a list of pairs or builds', usage);
  const names = Object.fromEntries(readJson(join(flags.data, 'catalog.json')).weapons.map(({id, name}) => [id, name]));
  if (pairs.length && !pairs[0].a) { // solve_at builds
    const builds = pairs.filter(row => row.config).map((row, i) => ({...row, title: `build ${i + 1}`}));
    pairs = builds.flatMap((a, i) => builds.slice(i + 1).filter(b => b.weapon === a.weapon && b.mode === a.mode).map(b => ({name: `${a.title} against ${b.title}`, weapon: a.id, mode: a.mode, a, b})));
  }
  if (!pairs.length) fail('No two builds of one weapon and mode in that file', usage);
  const results = await judge(pairs.flatMap(({weapon, mode, a, b}) => [a, b].map(({config, tunes}) => ({weapon, mode, config, tunes}))), {data: flags.data, seeds: Number(flags.seeds)});
  const rows = pairs.map((pair, i) => ({name: pair.name ?? `${pair.changed.length} part${pair.changed.length > 1 ? 's' : ''} changed`, weapon: pair.weapon, better: pair.better, a: results[2 * i], b: results[2 * i + 1], ...secondOpinion(results[2 * i], results[2 * i + 1])}));
  const side = value => Number.isFinite(value) ? `${value > 0 ? 'A' : 'B'} by ${(100 * Math.abs(value)).toFixed(0)}%` : '-', miss = ({miss}) => Number.isFinite(miss) ? miss.toFixed(2) : '-';
  console.log(`| Gun | Pair | Score prefers | Simulated player prefers | Miss A / B, degrees | ${flags.played ? 'User | ' : ''}Play test |\n|---|---|---|---|---|${flags.played ? '---|' : ''}---|`);
  for (const row of rows) console.log(`| ${names[row.weapon]} | ${row.name} | ${side(row.score)} | ${side(row.player)} | ${miss(row.a)} / ${miss(row.b)} | ${flags.played ? `${row.better} | ` : ''}${row.test ? 'PLAY' : 'skip'}: ${row.reason} |`);
  if (flags.played) {
    const firm = rows.filter(row => row.better !== 'tie' && !row.a.skip && !row.b.skip), wrong = key => row => (row[key] > 0) !== (row.better === 'a');
    const count = (reason, text) => { const some = firm.filter(row => row.reason === reason); console.log(`${text}: ${some.length} pairs, score wrong in ${some.filter(wrong('score')).length}`); };
    console.log(`\n${firm.length} pairs with a winner (${rows.length - firm.length} ties or not simulated). Wrong: score ${firm.filter(wrong('score')).length}, simulated player ${firm.filter(wrong('player')).length}.`);
    count('score sure', 'Skipped, over 10% apart'); count('a tie by score', 'Skipped, under 2% apart'); count('both agree', 'Skipped, both agree'); count('they disagree', 'To play');
  }
  if (flags.out) writeFileSync(flags.out, JSON.stringify(rows, null, 1));
}
