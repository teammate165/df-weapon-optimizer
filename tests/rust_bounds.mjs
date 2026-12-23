// Bound soundness by sampling: `solver solve --check-bound N` draws random legal builds and fails when a bound (node,
// pin, tie set or tuning) exceeds a build's exact score, or a slider's stored hull misses one of its positions. Run with and without a stat limit, which switches on its own
// bounds. Operations at the default weights.
//
//   node tests/rust_bounds.mjs --weapon <id> [--limit <stat>=<value>] [--samples 400] [--data <export>/data] [--binary <exe>]
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import {exportModel} from '../tools/export_rust_model.mjs';
import {fail, parseFlags, rustScratch} from '../tools/proof_cli.mjs';
import {DEFAULT_BINARY} from '../tools/rust_solve.mjs';

const usage = 'node tests/rust_bounds.mjs --weapon <id> [--limit <stat>=<value>] [--samples 400] [--data <dir>] [--binary <exe>]';
const {flags} = parseFlags(process.argv.slice(2), {usage,
  defaults: {weapon: undefined, limit: undefined, samples: '400', data: undefined, binary: DEFAULT_BINARY}});
if (!flags.weapon) fail('Missing --weapon <id>', usage);
const [stat, value] = flags.limit?.split('=') ?? [];
const limits = stat ? {stat_limits: {[stat]: Number(value)}} : {};
const {model} = await exportModel({weapon: flags.weapon, mode: 'sol', data: flags.data, request: limits});
const directory = rustScratch('bounds-test');
mkdirSync(directory, {recursive: true});
const file = join(directory, `${flags.weapon}-${flags.limit?.replace('=', '-') ?? 'free'}.json`);
writeFileSync(file, JSON.stringify(model));
const run = spawnSync(flags.binary, ['solve', '--model', file, '--request', JSON.stringify({weights: defaultRecoilWeights, ...limits}),
  '--check-bound', flags.samples], {encoding: 'utf8', maxBuffer: 1 << 28, timeout: 170_000});
const found = run.stderr?.split('\n').filter(line => line.includes('VIOLATION')) ?? [];
assert.equal(run.status, 0, `--check-bound: status ${run.status ?? run.error?.code}, ${found.length} violations\n` +
  (found.length ? found.slice(0, 3).map(line => line.slice(0, 600)).join('\n') : run.error ?? run.stderr?.slice(-600)));
const report = JSON.parse(run.stdout.trim().split('\n').at(-1));
// The sampler stops after 50 tries per sample, so a limit few builds meet would pass on no samples.
assert.equal(report.samples, Number(flags.samples), 'too few builds meet the limit');
assert(report.pinned_checks > 0, 'no pinned prefix sampled');
console.log(JSON.stringify(report));
