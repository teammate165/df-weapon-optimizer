// All-Round on every gun with the solver's tree self-check on: a branch the tree calls empty is searched again, and must be empty.
//   node tests/trade_tree.mjs [--binary <solver>] [--weapons <id>[,...]] [--modes sol,bd] [--jobs 12] [--data <export>/data]
// Run after a change to `trade_search` or `Tree` (~1 min; one thread per job). Exit 1: a violation, a failed solve, or nothing checked.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {DEFAULT_DATA, parseFlags} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY, solveRust} from '../tools/rust_solve.mjs';

const usage = 'node tests/trade_tree.mjs [--binary <solver>] [--weapons <id>[,...]] [--modes sol,bd] [--jobs 12] [--data <export>/data]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {binary: DEFAULT_BINARY, weapons: undefined, modes: 'sol,bd', jobs: '12', data: DEFAULT_DATA}});
process.env.ACCEL_CHECK_TREE = '1';
const ids = flags.weapons?.split(',') ?? JSON.parse(readFileSync(join(flags.data, 'catalog.json'))).weapons
  .filter(weapon => !/\bbow\b/i.test(weapon.name)).map(weapon => weapon.id);  // The Compound Bow has no recoil.
const queue = ids.flatMap(weapon => flags.modes.split(',').map(mode => ({weapon, mode}))), total = queue.length;
let checks = 0, open = 0;
const bad = [];
await Promise.all(Array.from({length: Number(flags.jobs)}, async () => {
  for (let next; (next = queue.shift());) {
    const {weapon, mode} = next, lines = [];
    try {
      const out = await solveRust({weapon, mode, weights, data: flags.data, binary: flags.binary, request: mode === 'sol' ? {budget: 400000} : {},
        threads: 1, seconds: 40, allRound: true, log: text => lines.push(String(text))});
      if (out.exit === 1) bad.push(`${weapon} ${mode}: replay failed`);
      if (out.exit === 2) open++;
    } catch (error) { bad.push(`${weapon} ${mode}: ${error.message.slice(0, 200)}`); }
    const text = lines.join('');
    checks += text.match(/tree check: empty/g)?.length ?? 0;
    if (/TREE VIOLATION|panicked/.test(text)) bad.push(`${weapon} ${mode}: ${text.match(/.*(TREE VIOLATION|panicked).*/)[0]}`);
  }
}));
console.log(`${total} searches, ${open} open, ${checks} tree checks, ${bad.length} bad`);
for (const line of bad) console.log(`BAD ${line}`);
process.exitCode = bad.length || !checks ? 1 : 0;
