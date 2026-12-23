// Kick stats of weapons whose own firing-kick row is absent but that can mount a part bringing one (found from the packs):
// a build without the part measures 0, limits and Custom work on both, and certified values replay in JavaScript.
//
//   node tests/part_kick_rows.mjs [--data <export>/data] [--binary <exe>]
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {detailedStatSources, detailedStats, statFamilies} from '../builder/detailed-stats.mjs';
import {DEFAULT_DATA, parseFlags} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY, solveRust} from '../tools/rust_solve.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/part_kick_rows.mjs [--data <dir>] [--binary <exe>]',
  defaults: {data: DEFAULT_DATA, binary: DEFAULT_BINARY}});
const here = dirname(fileURLToPath(import.meta.url)), {rows} = detailedStatSources.firingKick;
const packs = readdirSync(join(flags.data, 'weapons')).filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(readFileSync(join(flags.data, 'weapons', f), 'utf8')));
const weapons = packs.filter(pack => !pack.firingKickProfile && pack[rows.table[0]]).map(pack => pack.weaponId);
assert(weapons.length, 'no weapon gets its kick row from a part alone: this test checks nothing');
const kicks = statFamilies.control.filter(id => /^(random|spring)Kick/.test(id));
assert.equal(kicks.length, 4);

const solve = (weapon, mode, request) => solveRust({weapon, mode, weights, data: flags.data, binary: flags.binary, seconds: 10,
  request: {max_only: true, budget: 1_000_000, ...request}}); // a part's row can cost more than the default budget
await Promise.all(weapons.map(async weapon => {
  const highest = {};
  for (const stat of kicks) {
    const custom = async direction => {
      const out = await solve(weapon, 'sol', {preset: 'custom', objective: [{stat, direction}]});
      assert(out.search_complete, `${weapon} ${stat} ${direction} not certified`);
      assert.equal(out.results[0].replay, 'identical');
      return out.results[0].objective_values[0];
    };
    assert.equal(await custom('lower'), 0, `${weapon} lowest ${detailedStats[stat].label}`);
    highest[stat] = await custom('higher');
    assert(highest[stat] > 0, `${weapon} highest ${detailedStats[stat].label}: no build mounts the part's row`);
  }
  // A maximum limit of 0 leaves the builds without the row, and is applied, not ignored.
  const limited = await solve(weapon, 'sol', {stat_limits: Object.fromEntries(kicks.map(id => [id, 0]))});
  assert(limited.search_complete && limited.results.length, `${weapon}: a build without a kick row must meet a limit of 0`);
  assert.deepEqual(limited.ignored_stat_limits ?? [], []);
  // Scores and bounds; the limit is one that builds without the part meet and some with it do too.
  for (const args of [['rust_scoring.mjs', '--weapons', weapon, '--count', '400', '--mode', 'sol'],
    ['rust_bounds.mjs', '--weapon', weapon, '--limit', `randomKickVertical=${highest.randomKickVertical * 0.9}`, '--samples', '30']]) {
    await promisify(execFile)(process.execPath, [join(here, args[0]), ...args.slice(1), '--data', flags.data, '--binary', flags.binary]); // rejects on failure
  }
}));
console.log(`${weapons.length} weapons with a part-only kick row: ${kicks.length} stats, limits, Custom, scores and bounds ok`);
