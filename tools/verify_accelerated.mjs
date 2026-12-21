// One command to verify an Accelerated solver change, as fast as the machine allows: build once, then run every
// correctness check in parallel, then (optionally) the benchmark's certificate gate alone.
//
//   node tools/verify_accelerated.mjs --data <export>/data [--baseline <bench summary.json>] [--accept] [--shards 6]
//        [--skip-build] [--out <dir>]
//
// Parallel group (each its own process, logs in --out, default .scratch/verify-accelerated/<stamp>/):
// - cargo test --release (solver/);
// - the native oracle's brute-force fixtures against the Accelerated solver (--accelerated --accelerated-only),
//   split into --shards processes (--shard=i/n); the camera check is summed over the shards here;
// - tests/accelerated_scoring.mjs (JavaScript and Rust scores bit-identical);
// - tests/accelerated_interface.mjs, one process per weapon.
// Then tools/bench_accelerated.mjs --runs 1 against the standing baseline (.scratch/accelerated/bench-baseline.json, or
// --baseline): every benchmark certificate must equal the baseline's; a case the baseline lacks is reported as missing.
// Timings from one run under no other load are indicative only; use --runs 3 alone for speed claims. --accept, after
// everything passes, makes this run's summary the standing baseline (when a change is meant to keep certificates, or
// after reviewing a deliberate certificate change, or when benchmark cases were added). Under --accept, certificates
// that differ from the old baseline are listed, not failed; every case must still certify with identical replays.
// Each process gets its own ACCEL_SCRATCH directory under the logs, so parallel runs never share model files.
// The Accelerated solver is the reference for certification: no Node (Exact ordinary) proofs run here.
import {spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, openSync, readFileSync, closeSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {DEFAULT_DATA, parseFlags, readJson, REPO, warnIfCpuBusy} from './proof_cli.mjs';

const usage = 'node tools/verify_accelerated.mjs [--data <export>/data] [--baseline <summary.json>] [--accept] [--shards 6] [--skip-build] [--out <dir>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['skip-build', 'accept'],
  defaults: {data: undefined, baseline: undefined, shards: '6', out: undefined}});
const data = resolve(flags.data ?? DEFAULT_DATA);
await warnIfCpuBusy('verify');
const shards = Number(flags.shards);
if (!Number.isInteger(shards) || shards < 1) throw Error('--shards must be a positive integer');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const out = resolve(flags.out ?? join(REPO, '.scratch/verify-accelerated', stamp));
mkdirSync(out, {recursive: true});
const env = {...process.env, PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(process.platform === 'win32' ? ';' : ':')};

/** Run one check; resolves to {name, code, seconds, log}. stdout goes to <name>.out, stderr to <name>.log. */
function run(name, command, args, cwd = REPO) {
  const started = performance.now();
  const stdout = openSync(join(out, name + '.out'), 'w');
  const stderr = openSync(join(out, name + '.log'), 'w');
  return new Promise(done => {
    const scratch = join(out, 'scratch', name);
    mkdirSync(scratch, {recursive: true});
    const child = spawn(command, args, {cwd, env: {...env, ACCEL_SCRATCH: scratch}, stdio: ['ignore', stdout, stderr], windowsHide: true});
    const finish = code => {
      closeSync(stdout);
      closeSync(stderr);
      done({name, code, seconds: (performance.now() - started) / 1000, log: join(out, name + '.log')});
    };
    child.on('error', () => finish(-1));
    child.on('close', code => finish(code));
  });
}

const node = process.execPath;
const results = [];
const started = performance.now();
if (!flags['skip-build']) {
  const build = await run('build', 'cargo', ['build', '--release', '--manifest-path', 'solver/Cargo.toml']);
  results.push(build);
  if (build.code !== 0) report();
}
// The interface test's weapons: the benchmark cases marked `interface`.
const weapons = readJson(join(REPO, 'data/accelerated_benchmarks.json')).cases.filter(c => c.interface).map(c => c.weapon);
const group = await Promise.all([
  run('cargo-test', 'cargo', ['test', '--release'], join(REPO, 'solver')),
  ...Array.from({length: shards}, (_, i) => run(`oracle-${i + 1}of${shards}`, node,
    ['tests/exact_ordinary_native_oracle.mjs', data, '--accelerated', '--accelerated-only', `--shard=${i}/${shards}`])),
  run('scoring', node, ['tests/accelerated_scoring.mjs', '--data', data]),
  ...weapons.map(weapon => run(`interface-${weapon}`, node, ['tests/accelerated_interface.mjs', '--data', data, '--weapons', weapon])),
]);
results.push(...group);
// The camera check needs one certificate change across all shards (each shard reports its count).
const cameraChanges = group.filter(r => r.name.startsWith('oracle-') && r.code === 0).reduce((sum, r) => {
  try {
    const rows = JSON.parse(readFileSync(join(out, r.name + '.out'), 'utf8'));
    return sum + (rows.find(row => row.accelerated_camera_changes !== undefined)?.accelerated_camera_changes ?? 0);
  } catch {
    return sum;
  }
}, 0);
const oracleOk = group.filter(r => r.name.startsWith('oracle-')).every(r => r.code === 0);
results.push({name: 'oracle camera check', code: oracleOk && cameraChanges > 0 ? 0 : 1, seconds: 0,
  log: `${cameraChanges} fixture(s) changed certificates when camera was weighted`});
const standing = join(REPO, '.scratch/accelerated/bench-baseline.json');
const baseline = flags.baseline ? resolve(flags.baseline) : existsSync(standing) ? standing : undefined;
if ((baseline || flags.accept) && results.every(r => r.code === 0)) {
  results.push(await run('bench-certificates', node, ['tools/bench_accelerated.mjs', '--runs', '1',
    '--data', data, ...(baseline ? ['--baseline', baseline] : []), '--out', join(out, 'bench.json'), '--no-wait']));
  // A failed benchmark may write no summary: its FAIL row and log say why.
  const summary = existsSync(join(out, 'bench.json')) ? JSON.parse(readFileSync(join(out, 'bench.json'), 'utf8')) : undefined;
  const missing = baseline && summary ? summary.cases.filter(c => c.baseline?.status === 'missing').map(c => c.name) : [];
  if (missing.length) console.log(`not in the baseline (rerun with --accept to add): ${missing.join(', ')}`);
  const bench = results.at(-1), changed = summary?.cases.filter(c => c.baseline?.status === 'different').map(c => c.name) ?? [];
  if (flags.accept && bench.code !== 0 && summary?.cases.every(c => c.exit === 0)) {
    // Every case certified and replayed; the only failure is a certificate change, which --accept is for.
    bench.code = 0;
    console.log(`certificates changed from the old baseline (accepting): ${changed.join(', ')}`);
  }
}
if (flags.accept && results.every(r => r.code === 0)) {
  mkdirSync(join(REPO, '.scratch/accelerated'), {recursive: true});
  copyFileSync(join(out, 'bench.json'), standing);
  console.log(`accepted: ${standing} is now the standing baseline`);
}
report();

function report() {
  const width = Math.max(...results.map(r => r.name.length));
  for (const r of results) {
    console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.name.padEnd(width)}  ${r.seconds.toFixed(1).padStart(6)} s  ${r.code === 0 ? '' : r.log}`);
  }
  const failed = results.filter(r => r.code !== 0).length;
  console.log(`${failed ? 'FAILED' : 'passed'}: ${results.length - failed}/${results.length} in ${((performance.now() - started) / 1000).toFixed(0)} s; logs in ${out}`);
  process.exit(failed ? 1 : 0);
}
