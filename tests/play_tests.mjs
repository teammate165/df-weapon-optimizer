// Every build the user played (data/play_tests.json) against the felt recoil score: of two builds it must prefer the one the
// user did, and All-Round's felt recoil limit must allow the builds called fine and refuse those called bad.
//
//   node tests/play_tests.mjs <export>/data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {ALL_ROUND_LEVELS} from '../tools/all_round.mjs';
import {detailedStatValues} from '../tools/detailed_stat_values.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {loadRuntime, loadWeapon} from '../tools/proof_cli.mjs';

// Misses accepted when they were recorded. A new one means a change went against a play test.
// Since the return to the scoring of 2026-12-29 (user, 2027-01-02): 19, against 12 for the newer one (branch score-v9-climb). No climb limit refuses
// the bouncy K437, SCAR-H, AN-94, K416 and AK-12 builds, and the 35% limit refuses two fine ones (M14, QBZ95-1).
// K416 C/D, MDR limit, K437 Cardinal stock and M7 less sideways are pairs within 1% of each other.
// AK-12 blind climb/sideways and M7 climb/kick: the user chose less climb, the score less sideways recoil or kick.
const KNOWN = new Set(['AK-12 Daybreak(A)/SecretOrder', 'K416 C/D', 'MDR limit', 'AR-57 old/new score', 'M7 less sideways, close win', 'K437 38% Min/Balanced', 'K437 Cardinal stock/Balanced', 'K437 less wobble more shake/Balanced, much better', 'AK-12 blind climb/sideways', 'M7 climb/kick, mostly the less climb', 'K437 Balanced', 'SCAR-H 33.6', 'AN-94 33.9', 'K437 k20 B', 'K437 new Balanced 640p', 'K416 Min 440p', 'AK-12 sideways 8 kick 10 Max 800p', 'M14 total limit 38% Max 980p', 'QBZ95-1 total limit 38% Max 600p']);
const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
const {pairs, rated} = JSON.parse(readFileSync(new URL('../data/play_tests.json', import.meta.url), 'utf8'));
const {modules} = await loadRuntime(), limit = 100 * ALL_ROUND_LEVELS.AKM[0], missed = [];
function measure(weapon, mode, {config, tunes}) {
  const {pack} = loadWeapon(data, weapon), resolve = parts => modules.curves.o(pack, parts, mode), build = resolve(config);
  assert.equal(build.config.length, config.length, `${weapon}: a played part no longer mounts`);
  const scorer = presets.recoil.create({pack, ...modules, mode, request: {mode, weights}, resolve});
  const stats = modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  return {jump: detailedStatValues(pack, mode, build, tunes, modules, stats, ['upwardJump']).upwardJump, felt: 10 * Math.sqrt(scorer.score(scorer.raw(build, tunes, stats)) * scorer.solverPlan.normalizer)};
}
const allowed = ({felt}) => felt < limit + 0.1, show = ({felt, jump}) => `${felt.toFixed(1)}% jump ${jump.toFixed(2)}`;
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
