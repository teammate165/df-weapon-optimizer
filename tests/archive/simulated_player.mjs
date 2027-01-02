// tools/archive/simulated_player.mjs: the client curves, the burst, the skip rule, and the tool on find_test_pair's and solve_at's files.
//
//   node tests/archive/simulated_player.mjs <export>/data
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {loadRuntime, loadWeapon} from '../../tools/proof_cli.mjs';
import {describe, evaluateCurve, secondOpinion, simulate} from '../../tools/archive/simulated_player.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const curves = read('tools/archive/client_kick_curves.json'), kicks = read('data/client_firing_anim.json');
assert.deepEqual(Object.keys(curves.weapons).sort(), Object.keys(kicks.weapons).filter(id => kicks.weapons[id].profile).sort(), 'a weapon with a kick has its curves');
assert.deepEqual(Object.keys(curves.rows).sort(), Object.keys(kicks.rows).sort(), 'so has every row a part selects');
const ramp = [[0, 0, 1, 1], [1, 1, 1, 1]];
assert.equal(evaluateCurve(ramp, 0.25), 0.25);
assert.equal(evaluateCurve(ramp, 1.5), 0, 'over after its last key');

// A gun that does nothing is missed by the hand's own wobble only; steady climb is pulled down, sideways drift not all of it.
const still = Array(20).fill(0), axis = mean => ({mean: still.fill(mean).slice(), width: Array(20).fill(0), keep: Array(20).fill(1)});
const gun = (h, v, kicks = []) => ({gaps: [0, ...Array(19).fill(90)], easeMs: 60, horizontal: axis(h), vertical: axis(v), kicks}), miss = (...args) => simulate(gun(...args), {seeds: 60});
assert.equal(miss(0, 0), miss(0, 0), 'the same draws every time');
assert(miss(0, 0) > 0.1 && miss(0, 0) < miss(0, 0.5) && miss(0, 0.5) < miss(0, 1), 'more climb, more miss');
assert(miss(0.3, 0) > miss(0, 0.3), 'drift is left in, climb is not');
const kick = {axis: 'horizontal', min: -1, max: 1, eased: false, flips: false, milliseconds: 300, keys: [[0, 1, 0, 0], [1, 0, 0, 0]]};
assert(miss(0, 0, [kick]) > miss(0, 0) * 1.3, 'kick adds to the miss');

const opinion = (score, player) => secondOpinion({felt: 1, miss: 1}, {felt: 1 + score, miss: 1 + player});
for (const [score, player, test] of [[0.01, -0.3, false], [0.2, -0.3, false], [0.05, 0.1, false], [0.05, -0.1, true], [-0.05, 0.1, true]]) assert.equal(opinion(score, player).test, test, `${score} ${player}`);
assert.equal(secondOpinion({felt: 1, skip: 'x'}, {felt: 1.05, miss: 1}).test, true, 'not simulated: play it');

// The M7 pair the player's lift was set on: the user missed by 0.47 and 0.62 degrees.
const {modules} = await loadRuntime(), pair = read('data/play_tests.json').pairs.find(({name}) => name.startsWith('M7 climb/kick'));
const [x, y] = [pair.a, pair.b].map(build => simulate(describe(loadWeapon(data, pair.weapon).pack, pair.mode, build, modules)));
assert(Math.abs(x - 0.47) < 0.08 && Math.abs(y - 0.62) < 0.08, `M7 ${x.toFixed(2)} ${y.toFixed(2)}`);

mkdirSync('.scratch/test-logs', {recursive: true});
const file = '.scratch/test-logs/simulated_player.json', run = (...args) => spawnSync(process.execPath, ['tools/archive/simulated_player.mjs', '--data', data, '--seeds', '60', ...args], {encoding: 'utf8'});
const build = ({config, tunes}) => ({id: pair.weapon, weapon: 'M7', mode: pair.mode, config, tunes});
for (const [what, rows] of [['find_test_pair', [{weapon: pair.weapon, mode: pair.mode, changed: ['1'], a: pair.a, b: pair.b}]], ['solve_at', [build(pair.a), build(pair.b)]]]) {
  writeFileSync(file, JSON.stringify(rows));
  const {status, stdout, stderr} = run(file);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /\| M7 .*PLAY: they disagree/, what);
}
assert.equal(run().status, 2, 'nothing to judge');

// The rule on everything the user played. A new play test may move these: look at the new pair before raising them.
const played = run('--played'), [, pairs, wrong] = played.stdout.match(/Skipped, both agree: (\d+) pairs, score wrong in (\d+)/) ?? [];
assert.equal(played.status, 0, played.stderr);
assert(!/not simulated \|/.test(played.stdout), 'every played build can be simulated');
assert(Number(pairs) >= 10 && Number(wrong) <= 2, played.stdout.split('\n').slice(-6).join('\n'));
console.log(`PASS: M7 ${x.toFixed(2)} and ${y.toFixed(2)} degrees; both agree on ${pairs} played pairs, ${wrong} wrong`);
