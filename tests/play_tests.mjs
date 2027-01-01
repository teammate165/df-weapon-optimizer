// Every build the user played (data/play_tests.json) against the felt recoil score: of two builds it must prefer the one the
// user did, and All-Round's limits (felt recoil, upward jump per shot) must allow the builds called fine and refuse those called bad.
//
//   node tests/play_tests.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {ALL_ROUND_LEVELS, jumpLimit} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {loadRuntime, loadWeapon} from '../tools/proof_cli.mjs';

// Misses accepted when they were recorded. A new one means a change went against a play test.
// AK-12 Daybreak: a "close win", and the played build is partly a guess. M7: a close win. K416 6x/7x: 0.3% apart.
// AR-57 old/new score: 1% apart since its kick was corrected to the row the game uses (2027-01-02).
// AK-12 blind climb/sideways: the score prefers 40% less sideways recoil, the user 36% less climb; on the M4A1 the user chose as the score does.
// M7 climb/kick: a blind single pick for less kick, then mostly less climb over three rounds, builds known (2027-01-02); the score prefers less kick.
// The rest are fine builds just over a limit (total or push per shot), and the bad Bizon, whose near twin is acceptable: it fires slowly.
const KNOWN = new Set(['AK-12 Daybreak(A)/SecretOrder', 'K416 6x/7x', 'M7 less sideways, close win', 'CAR-15 400p', 'AR-57 old/new score', 'AK-12 blind climb/sideways', 'M7 climb/kick, mostly the less climb', 'K437 opening limit Min 440p', 'K437 38% Min/Balanced', 'K437 bevel foregrip', 'K437 less wobble more shake/Balanced, much better', 'Bizon Max 600p']);
const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const {pairs, rated} = JSON.parse(readFileSync(new URL('../data/play_tests.json', import.meta.url), 'utf8'));
const {modules} = await loadRuntime(), limit = 100 * ALL_ROUND_LEVELS.AKM[0], missed = [];
function measure(weapon, mode, {config, tunes}) {
  const {pack} = loadWeapon(data, weapon), resolve = parts => modules.curves.o(pack, parts, mode), build = resolve(config);
  assert.equal(build.config.length, config.length, `${weapon}: a played part no longer mounts`);
  const scorer = presets.recoil.create({pack, ...modules, mode, request: {mode, weights}, resolve});
  const stats = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  return {most: jumpLimit(scorer.baseline.string_ms), jump: detailedStatValues(pack, mode, build, tunes, modules, stats, ['upwardJump']).upwardJump, felt: 10 * Math.sqrt(scorer.score(scorer.raw(build, tunes, stats)) * scorer.solverPlan.normalizer)};
}
const allowed = ({felt, jump, most}) => felt < limit + 0.1 && jump <= most, show = ({felt, jump, most}) => `${felt.toFixed(1)}% jump ${jump.toFixed(2)}/${most.toFixed(2)}`;
const report = (name, ok, text) => { if (!ok) missed.push(name); console.log(`${ok ? 'ok  ' : 'MISS'} ${name}: ${text}`); };
for (const {name, weapon, mode, better, a, b} of pairs) {
  const [x, y] = [a, b].map(build => measure(weapon, mode, build)), text = `${show(x)} | ${show(y)} | user: ${better}`;
  if (better === 'tie') { console.log(`tie  ${name}: ${text}`); continue; }
  report(name, (x.felt < y.felt) === (better === 'a'), text);
}
for (const {name, weapon, mode, verdict, ...build} of rated) {
  const m = measure(weapon, mode, build);
  if (verdict === 'borderline') console.log(`edge ${name}: ${show(m)}`);
  else report(name, allowed(m) === (verdict === 'ok'), `${show(m)} | user: ${verdict}`);
}
const unexpected = missed.filter(name => !KNOWN.has(name)), fixed = [...KNOWN].filter(name => !missed.includes(name));
if (fixed.length) console.log(`No longer missed, take out of KNOWN: ${fixed.join(', ')}`);
assert.deepEqual(unexpected, [], 'the score or the limits now go against these play tests');
console.log(`PASS: ${pairs.filter(p => p.better !== 'tie').length + rated.filter(r => r.verdict !== 'borderline').length - missed.length} play tests agree, ${missed.length} known misses`);
