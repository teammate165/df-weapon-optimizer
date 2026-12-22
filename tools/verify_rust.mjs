// One command to verify a Rust solver change, as fast as the machine allows: build once, then run every
// correctness check in parallel, then (optionally) the benchmark's certificate gate alone.
//
//   node tools/verify_rust.mjs --data <export>/data [--baseline <bench summary.json>] [--accept] [--shards 8]
//        [--skip-build] [--out <dir>]
//
// Parallel group (each its own process, logs in --out, default .scratch/verify-rust/<stamp>/):
// - cargo test --release (solver/);
// - the native oracle's brute-force fixtures against the Rust solver (--rust --rust-only),
//   split into --shards processes (--shard=i/n); the camera check is summed over the shards here;
// - tests/rust_scoring.mjs (JavaScript and Rust scores bit-identical);
// - tests/rust_session.mjs (hook lines, the deadline, the early Balanced build);
// - tests/rust_interface.mjs, one process per weapon;
// - tests/rust_bounds.mjs (sampled bound soundness) on AKM and M4A1, without a limit and with an ADS time limit.
// Then tools/bench_rust.mjs --runs 1 against the standing baseline (.scratch/rust/bench-baseline.json, or
// --baseline): every benchmark certificate must equal the baseline's; a case the baseline lacks is reported as missing.
// Timings from one run under no other load are indicative only; use --runs 3 alone for speed claims. --accept, after
// everything passes, makes this run's summary the standing baseline (when a change is meant to keep certificates, or
// after reviewing a deliberate certificate change, or when benchmark cases were added); the old baseline is kept beside
// it as bench-baseline.<stamp>.json. Under --accept, certificates
// that differ from the old baseline are listed, not failed; every case must still certify with identical replays.
// Each check prints when it finishes; one over SLOW_SECONDS is flagged, an oracle shard with its slowest fixtures.
// Each process gets its own ACCEL_SCRATCH directory under the logs, so parallel runs never share model files.
// The Rust solver is the reference for certification: no Node (Exact ordinary) proofs run here.
import {spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, closeSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {DEFAULT_DATA, parseFlags, readJson, REPO, warnIfCpuBusy} from './proof_cli.mjs';

const usage = 'node tools/verify_rust.mjs [--data <export>/data] [--baseline <summary.json>] [--accept] [--shards 8] [--skip-build] [--out <dir>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['skip-build', 'accept'],
  defaults: {data: undefined, baseline: undefined, shards: '8', out: undefined}});
const data = resolve(flags.data ?? DEFAULT_DATA);
await warnIfCpuBusy('verify');
const shards = Number(flags.shards);
if (!Number.isInteger(shards) || shards < 1) throw Error('--shards must be a positive integer');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const out = resolve(flags.out ?? join(REPO, '.scratch/verify-rust', stamp));
mkdirSync(out, {recursive: true});
const env = {...process.env, PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(process.platform === 'win32' ? ';' : ':')};

// The slowest healthy check takes about 2 min (2026-12-22); one shard once crept from 3.5 to 10 min unnoticed.
const SLOW_SECONDS = 180;

function printCheck(r) {
  const slow = r.seconds > SLOW_SECONDS;
  console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.name.padEnd(24)} ${r.seconds.toFixed(1).padStart(6)} s` +
    (slow ? `  SLOW (over ${SLOW_SECONDS} s)` : '') + (r.code === 0 ? '' : `  ${r.log}`));
  if (!slow || !r.name.startsWith('oracle-')) return;
  try {
    const rows = JSON.parse(readFileSync(join(out, r.name + '.out'), 'utf8')).filter(row => row.fixture_ms);
    for (const row of rows.sort((a, b) => b.fixture_ms - a.fixture_ms).slice(0, 3)) {
      console.log(`      ${(row.fixture_ms / 1000).toFixed(0)} s  weapon ${row.id} ${row.mode}, ` +
        (row.customPart ? `Custom objectives ${row.customPart}` : `${row.evaluations} builds`));
    }
  } catch { /* a failed shard may have no report: its log has the error */ }
}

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
      const result = {name, code, seconds: (performance.now() - started) / 1000, log: join(out, name + '.log')};
      printCheck(result);
      done(result);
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
const benchmarks = readJson(join(REPO, 'data/rust_benchmarks.json'));
const weapons = benchmarks.cases.filter(c => c.interface).map(c => c.weapon);
const group = await Promise.all([
  run('cargo-test', 'cargo', ['test', '--release'], join(REPO, 'solver')),
  ...Array.from({length: shards}, (_, i) => run(`oracle-${i + 1}of${shards}`, node,
    ['tests/native_oracle.mjs', data, `--shard=${i}/${shards}`])),
  run('session', node, ['tests/rust_session.mjs', '--data', data, '--skip-overhead']),
  run('scoring', node, ['tests/rust_scoring.mjs', '--data', data]),
  ...weapons.map(weapon => run(`interface-${weapon}`, node, ['tests/rust_interface.mjs', '--data', data, '--weapons', weapon])),
  ...benchmarks.bounds.map(({weapon, ads}) =>
    run(`bounds-${weapon}${ads ? '-ads' + ads : ''}`, node, ['tests/rust_bounds.mjs', '--data', data, '--weapon', weapon, ...(ads ? ['--ads', String(ads)] : [])])),
]);
results.push(...group);
// The camera check needs one certificate change across all shards (each shard reports its count).
const cameraChanges = group.filter(r => r.name.startsWith('oracle-') && r.code === 0).reduce((sum, r) => {
  try {
    const rows = JSON.parse(readFileSync(join(out, r.name + '.out'), 'utf8'));
    return sum + (rows.find(row => row.rust_camera_changes !== undefined)?.rust_camera_changes ?? 0);
  } catch {
    return sum;
  }
}, 0);
const oracleOk = group.filter(r => r.name.startsWith('oracle-')).every(r => r.code === 0);
results.push({name: 'oracle camera check', code: oracleOk && cameraChanges > 0 ? 0 : 1, seconds: 0,
  log: `${cameraChanges} fixture(s) changed certificates when camera was weighted`});
printCheck(results.at(-1));
const standing = join(REPO, '.scratch/rust/bench-baseline.json');
const baseline = flags.baseline ? resolve(flags.baseline) : existsSync(standing) ? standing : undefined;
if ((baseline || flags.accept) && results.every(r => r.code === 0)) {
  results.push(await run('bench-certificates', node, ['tools/bench_rust.mjs', '--runs', '1',
    '--data', data, ...(baseline ? ['--baseline', baseline] : []), '--out', join(out, 'bench.json'), '--no-wait']));
  // A failed benchmark may write no summary: its FAIL row and log say why.
  const summary = existsSync(join(out, 'bench.json')) ? JSON.parse(readFileSync(join(out, 'bench.json'), 'utf8')) : undefined;
  const missing = baseline && summary ? summary.cases.filter(c => c.baseline?.status === 'missing').map(c => c.name) : [];
  if (missing.length) console.log(`not in the baseline (rerun with --accept to add): ${missing.join(', ')}`);
  const bench = results.at(-1), changed = summary?.cases.filter(c => c.baseline?.status === 'different').map(c => c.name) ?? [];
  if (changed.length) {
    const why = readFileSync(join(out, 'bench-certificates.out'), 'utf8').match(/^.*Lowest Recoil scoring.*$/m)?.[0];
    if (why) console.log(why);
    for (const c of summary.cases.filter(c => c.baseline?.differences)) console.log(`      ${c.name}: ${c.baseline.differences.slice(0, 2).join('; ')}`);
  }
  if (flags.accept && bench.code !== 0 && summary?.cases.every(c => c.exit === 0)) {
    // Every case certified and replayed; the only failure is a certificate change, which --accept is for.
    bench.code = 0;
    console.log(`certificates changed from the old baseline (accepting): ${changed.join(', ')}`);
  }
}
if (flags.accept && results.every(r => r.code === 0)) {
  mkdirSync(join(REPO, '.scratch/rust'), {recursive: true});
  if (existsSync(standing)) renameSync(standing, join(REPO, `.scratch/rust/bench-baseline.${stamp}.json`));
  copyFileSync(join(out, 'bench.json'), standing);
  console.log(`accepted: ${standing} is now the standing baseline`);
}
report();

function report() {
  const failed = results.filter(r => r.code !== 0).length;
  console.log(`${failed ? 'FAILED' : 'passed'}: ${results.length - failed}/${results.length} in ${((performance.now() - started) / 1000).toFixed(0)} s; logs in ${out}`);
  process.exit(failed ? 1 : 0);
}
