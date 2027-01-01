// One command to verify a Rust solver change, as fast as the machine allows: build once, then run every
// correctness check in parallel, then (optionally) the benchmark's certificate gate alone.
//
//   node tools/verify_rust.mjs --data <export>/data [--baseline <bench summary.json>] [--accept] [--shards 8] [--max-minutes 10]
//        [--skip-build] [--out <dir>]
//
// Parallel group (each its own process, logs in --out, default .scratch/verify-rust/<stamp>/):
// - cargo test --release (solver/);
// - the native oracle's brute-force fixtures against the Rust solver (--rust --rust-only),
//   taken from one queue by --shards processes (--claims); the camera check is summed over the shards here;
// - the same fixtures asked for All-Round's trade (--trade), by TRADE_SHARDS processes;
// - tests/rust_scoring.mjs (JavaScript and Rust scores bit-identical);
// - tests/rust_session.mjs (hook lines, the deadline, the early Balanced build);
// - tests/rust_interface.mjs, one process per weapon;
// - tests/rust_bounds.mjs (sampled bound soundness) on the `bounds` weapons of data/rust_benchmarks.json: full auto, and
//   single shots or bursts, with and without a stat limit, and under two-sided bands; and with a bound raised
//   (`raise`), which it must notice;
// - tests/rust_impossible_limits.mjs (every weapon proves an unreachable recoil limit quickly).
// Then tools/bench_rust.mjs --runs 1 against the standing baseline (.scratch/rust/bench-baseline.json, or
// --baseline): every benchmark certificate must equal the baseline's; a case the baseline lacks is reported as missing.
// Timings from one run under no other load are indicative only; use --runs 3 alone for speed claims. --accept, after
// everything passes, makes this run's summary the standing baseline (when a change is meant to keep certificates, or
// after reviewing a deliberate certificate change, or when benchmark cases were added); the old baseline is kept beside
// it as bench-baseline.<stamp>.json. Under --accept, certificates
// that differ from the old baseline are listed, not failed; every case must still certify with identical replays.
// If the last run already checked this exact code, solver binary and data, and only its benchmark certificates changed,
// --accept takes that run's summary at once instead of repeating everything.
// Only one long check runs on this machine at a time (tools/checks_lock.mjs).
// Speed is checked too, so a slowdown stops the run instead of creeping in (an oracle shard went from 3.5 to 10 min
// unnoticed, then to 5.5 min past a warning):
// - a check over BUDGET_SECONDS fails as TOO SLOW, an oracle process with its slowest fixtures;
// - a benchmark case much slower than the baseline fails (`slower` in tools/bench_rust.mjs);
// - at --max-minutes every check still running is killed with its children.
// --allow-slow reports these without failing: for a busy machine, or a slowdown the user accepted.
// Each check prints when it finishes.
// Each process gets its own ACCEL_SCRATCH directory under the logs, so parallel runs never share model files.
// The Rust solver is the reference for certification: no Node (Exact ordinary) proofs run here.
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, closeSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {gameRunning, holdChecks} from './checks_lock.mjs';
import {DEFAULT_BINARY} from './rust_solve.mjs';
import {DEFAULT_DATA, fail, parseFlags, readJson, REPO, warnIfCpuBusy} from './proof_cli.mjs';

const usage = 'node tools/verify_rust.mjs [--data <export>/data] [--baseline <summary.json>] [--accept] [--shards 8] [--max-minutes 10] [--allow-slow] [--skip-build] [--out <dir>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['skip-build', 'accept', 'allow-slow'],
  defaults: {data: undefined, baseline: undefined, shards: '8', 'max-minutes': '10', out: undefined}});
const data = resolve(flags.data ?? DEFAULT_DATA);
await holdChecks('verify_rust');
await warnIfCpuBusy('verify');
const shards = Number(flags.shards);
if (!Number.isInteger(shards) || shards < 1) throw Error('--shards must be a positive integer');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const out = resolve(flags.out ?? join(REPO, '.scratch/verify-rust', stamp));
mkdirSync(out, {recursive: true});
const env = {...process.env, PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(process.platform === 'win32' ? ';' : ':')};

// The slowest healthy check takes about 2 min with everything running side by side (2026-12-23).
const BUDGET_SECONDS = 180;
const TRADE_SHARDS = 4;
const maxSeconds = Number(flags['max-minutes']) * 60;
if (!(maxSeconds > 0)) throw Error('--max-minutes must be positive');

/** Everything a run's verdict depends on: tracked and untracked files except Markdown, the solver binary, the export. */
function inputsKey() {
  const git = (args, more = {}) => execFileSync('git', args, {cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'], ...more});
  const index = {env: {...process.env, GIT_INDEX_FILE: join(out, 'index')}};
  git(['read-tree', 'HEAD'], index);
  git(['add', '-A'], index);
  const hash = createHash('sha1').update(git(['ls-files', '-s'], index).split('\n').filter(line => !line.endsWith('.md')).join('\n'));
  hash.update(readFileSync(DEFAULT_BINARY));
  for (const file of readdirSync(data, {recursive: true}).filter(file => file.endsWith('.json')).sort()) hash.update(file).update(readFileSync(join(data, file)));
  return hash.digest('hex');
}

const standing = join(REPO, '.scratch/rust/bench-baseline.json');
const lastRun = join(REPO, '.scratch/verify-rust/last-run.json');

/** Makes a run's benchmark summary the standing baseline, keeping the old one beside it. */
function acceptBaseline(summary) {
  mkdirSync(join(REPO, '.scratch/rust'), {recursive: true});
  if (existsSync(standing)) renameSync(standing, join(REPO, `.scratch/rust/bench-baseline.${stamp}.json`));
  copyFileSync(summary, standing);
  console.log(`accepted: ${standing} is now the standing baseline`);
}

function printCheck(r) {
  const slow = r.seconds > BUDGET_SECONDS;
  if (slow && !flags['allow-slow'] && gameRunning()) console.log('Delta Force is running and takes about four cores: close it, or rerun with --allow-slow');
  if (slow && !flags['allow-slow']) r.code ||= 1;
  console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.name.padEnd(24)} ${r.seconds.toFixed(1).padStart(6)} s` +
    (r.killed ? `  KILLED at --max-minutes ${flags['max-minutes']}` : slow ? `  TOO SLOW (budget ${BUDGET_SECONDS} s)` : '') + (r.code === 0 ? '' : `  ${r.log}`));
  if (!slow || !r.name.startsWith('oracle-')) return;
  try {
    const rows = JSON.parse(readFileSync(join(out, r.name + '.out'), 'utf8')).filter(row => row.fixture_ms);
    for (const row of rows.sort((a, b) => b.fixture_ms - a.fixture_ms).slice(0, 3)) {
      console.log(`      ${(row.fixture_ms / 1000).toFixed(0)} s  weapon ${row.id} ${row.mode}, ` +
        `${row.evaluations} builds`);
    }
  } catch { /* a failed shard may have no report: its log has the error */ }
}

/** Run one check, killed with its children at --max-minutes; resolves to {name, code, seconds, log, killed}. stdout goes to <name>.out, stderr to <name>.log. */
function run(name, command, args, cwd = REPO) {
  const checkStarted = performance.now();
  const stdout = openSync(join(out, name + '.out'), 'w');
  const stderr = openSync(join(out, name + '.log'), 'w');
  return new Promise(done => {
    const scratch = join(out, 'scratch', name);
    mkdirSync(scratch, {recursive: true});
    const child = spawn(command, args, {cwd, env: {...env, ACCEL_SCRATCH: scratch}, stdio: ['ignore', stdout, stderr], windowsHide: true});
    let killed = false;
    const limit = setTimeout(() => {
      killed = true;
      if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], {stdio: 'ignore'});
      else child.kill('SIGKILL');
    }, Math.max(0, maxSeconds * 1000 - (checkStarted - started)));
    const finish = code => {
      clearTimeout(limit);
      closeSync(stdout);
      closeSync(stderr);
      const result = {name, code: killed ? code || 1 : code, killed, seconds: (performance.now() - checkStarted) / 1000, log: join(out, name + '.log')};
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
  if (build.code !== 0) {
    if (process.platform === 'win32' && readFileSync(build.log, 'utf8').includes('os error 32')) {
      const users = spawnSync('python', ['tools/file_users.py', DEFAULT_BINARY], {cwd: REPO, encoding: 'utf8'});
      console.log(`solver.exe is held open by: ${(users.stdout || users.stderr).trim()}`);
    }
    report();
  }
}
const baseline = flags.baseline ? resolve(flags.baseline) : existsSync(standing) ? standing : undefined;
// Without one the certificates would go uncompared in a run that still says "passed".
if (!baseline && !flags.accept) fail(`No certificate baseline at ${standing}: run python tools/local_inputs.py in a worktree, or --accept to make one`);
const key = inputsKey();
if (flags.accept && !flags.baseline && existsSync(lastRun)) {
  const last = readJson(lastRun);
  if (last.key === key && existsSync(last.summary) && (flags['allow-slow'] || !last.slower.length)) {
    console.log(`already checked (${last.summary}); certificates changed: ${last.changed.join(', ') || 'none'}`);
    acceptBaseline(last.summary);
    report();
  }
}
// The interface test's weapons: the benchmark cases marked `interface`.
const benchmarks = readJson(join(REPO, 'data/rust_benchmarks.json'));
const weapons = benchmarks.cases.filter(c => c.interface).map(c => c.weapon);
const claims = join(out, 'claims'), tradeClaims = join(out, 'trade-claims');
mkdirSync(claims);
mkdirSync(tradeClaims);
// For the solver's unit tests that need a real weapon.
env.MODEL = join(out, 'model.json');
execFileSync(node, ['tools/export_rust_model.mjs', '--weapon', weapons[0], '--mode', 'sol', '--data', data, '--out', env.MODEL], {cwd: REPO});
const group = await Promise.all([
  run('cargo-test', 'cargo', ['test', '--release', '--', '--include-ignored'], join(REPO, 'solver')),
  ...Array.from({length: shards}, (_, i) => run(`oracle-${i + 1}of${shards}`, node,
    ['tests/native_oracle.mjs', data, `--claims=${claims}`])),
  ...Array.from({length: TRADE_SHARDS}, (_, i) => run(`trade-${i + 1}of${TRADE_SHARDS}`, node,
    ['tests/native_oracle.mjs', data, '--trade', `--claims=${tradeClaims}`])),
  run('session', node, ['tests/rust_session.mjs', '--data', data, '--skip-overhead']),
  run('scoring', node, ['tests/rust_scoring.mjs', '--data', data]),
  ...weapons.map(weapon => run(`interface-${weapon}`, node, ['tests/rust_interface.mjs', '--data', data, '--weapons', weapon])),
  run('impossible-limits', node, ['tests/rust_impossible_limits.mjs', '--data', data]),
  ...benchmarks.bounds.map(({weapon, mode, limit, band, raise}) =>
    run(`bounds-${weapon}${mode ? '-' + mode : ''}${limit ? '-' + limit.replace('=', '') : ''}${band ? '-' + band.replace(/[:=]/g, '-') : ''}${raise ? '-raised-' + raise.replace(':', '-') : ''}`, node, ['tests/rust_bounds.mjs', '--data', data, '--weapon', weapon, ...(mode ? ['--mode', mode] : []), ...(limit ? ['--limit', limit] : []), ...(band ? ['--band', band, '--samples', '200'] : []), ...(raise ? ['--raise', raise] : [])])),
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
if (results.every(r => r.code === 0)) {
  results.push(await run('bench-certificates', node, ['tools/bench_rust.mjs', '--runs', '1',
    '--data', data, ...(baseline ? ['--baseline', baseline] : []), '--out', join(out, 'bench.json'), '--no-wait']));
  // A failed benchmark may write no summary: its FAIL row and log say why.
  const summary = existsSync(join(out, 'bench.json')) ? JSON.parse(readFileSync(join(out, 'bench.json'), 'utf8')) : undefined;
  const missing = baseline && summary ? summary.cases.filter(c => c.baseline?.status === 'missing').map(c => c.name) : [];
  if (missing.length) console.log(`not in the baseline (rerun with --accept to add): ${missing.join(', ')}`);
  for (const c of summary?.cases.filter(c => c.exit !== 0) ?? []) {
    console.log(`      ${c.error ? 'ERROR' : c.replay_ok === false ? 'REPLAY MISMATCH' : 'NOT CERTIFIED'}  ${c.name}${c.error ? ': ' + c.error.split('\n')[0].slice(0, 200) : ''}`);
  }
  const slower = summary?.cases.filter(c => c.baseline?.slower?.length).map(c => `${c.name}: ${c.baseline.slower.join(', ')}`) ?? [];
  for (const line of slower) console.log(`      TOO SLOW  ${line}`);
  const bench = results.at(-1), changed = summary?.cases.filter(c => c.baseline?.status === 'different').map(c => c.name) ?? [];
  if (changed.length) {
    const why = readFileSync(join(out, 'bench-certificates.out'), 'utf8').match(/^.*Lowest Recoil scoring.*$/m)?.[0];
    if (why) console.log(why);
    for (const c of summary.cases.filter(c => c.baseline?.differences)) console.log(`      ${c.name}: ${c.baseline.differences.slice(0, 2).join('; ')}`);
  }
  // What a later --accept may take: every other check passed, every case certified and replayed, nothing edited meanwhile.
  if (summary?.cases.every(c => c.exit === 0) && inputsKey() === key) {
    writeFileSync(lastRun, JSON.stringify({key, summary: join(out, 'bench.json'), changed, slower}));
  }
  // Every case certified and replayed: what is left is a certificate change (--accept is for that) or a slowdown.
  const overBudget = bench.seconds > BUDGET_SECONDS && !flags['allow-slow'];
  if (bench.code !== 0 && !bench.killed && !overBudget && summary?.cases.every(c => c.exit === 0)
    && (flags.accept || !changed.length) && (flags['allow-slow'] || !slower.length)) {
    bench.code = 0;
    if (changed.length) console.log(`certificates changed from the old baseline (accepting): ${changed.join(', ')}`);
  }
}
if (flags.accept && results.every(r => r.code === 0)) {
  acceptBaseline(join(out, 'bench.json'));
}
report();

function report() {
  const failed = results.filter(r => r.code !== 0).length;
  console.log(`${failed ? 'FAILED' : 'passed'}: ${results.length - failed}/${results.length} in ${((performance.now() - started) / 1000).toFixed(0)} s; logs in ${out}`);
  if (!failed) console.log('STILL TO RUN: python tools/run_tests.py --all (page, stop and preset tests; they start the solver too)');
  process.exit(failed ? 1 : 0);
}
