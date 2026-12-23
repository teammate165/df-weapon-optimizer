// A recoil limit no build can meet must be proved impossible at once, not searched build by build. Every weapon, Max only.
// (2026-12-22: the 93R's bound paired its own recoil profile with a full auto no such build has, and never finished.)
//
//   node tests/rust_impossible_limits.mjs [--data <export>/data] [--weapons <id,id>] [--seconds 10]
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {DEFAULT_DATA, parseFlags} from '../tools/proof_cli.mjs';
import {solveRust} from '../tools/rust_solve.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/rust_impossible_limits.mjs [--data <dir>] [--weapons <id,id>] [--seconds 10]',
  defaults: {data: DEFAULT_DATA, weapons: undefined, seconds: '10'}});
const weapons = flags.weapons?.split(',') ?? readdirSync(join(flags.data, 'weapons')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
const stalled = [], queue = [...weapons];
let impossible = 0;
await Promise.all(Array.from({length: 4}, async () => {
  for (let weapon; (weapon = queue.shift());) {
    const out = await solveRust({weapon, mode: 'sol', data: flags.data, weights: defaultRecoilWeights, threads: 4, seconds: Number(flags.seconds),
      request: {stat_limits: {vertical: 0.01}, max_only: true}}).catch(error => ({error: error.message}));
    if (out.search_complete) impossible += out.results.length === 0;
    else stalled.push(`${weapon}: ${out.error ?? `${out.stats.nodes} nodes in ${out.stats.elapsed_ms} ms`}`);
  }
}));
assert.deepEqual(stalled, []);
assert(impossible > weapons.length / 2, `only ${impossible} of ${weapons.length} weapons had an impossible limit`);
console.log(`${impossible} of ${weapons.length} weapons proved the limit impossible; the rest certified a build`);
