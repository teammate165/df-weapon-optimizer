// Differential test for the Accelerated solver's port of V8's `Math.exp` (solver/accelerated/src/exp.rs, spec §4):
// Node's `Math.exp` and the Rust port must agree bit for bit (any NaN matches any NaN) on
//   dense    uniform random doubles in [-3, 0] (the Gun Stability RMS range)
//   wide     uniform random doubles in [-745.2, 709.8]
//   bits     random bit patterns with |x| <= 745.2 (spreads over every exponent, so tiny |x| too)
//   rms      every `decay` argument `-3 * ms / 1000 / d` (tools/gun_stability.mjs) of the weapon packs: the
//            blend-out durations d of each firing-kick profile against the 19 shot intervals of the default
//            build and of --builds random legal builds per weapon and mode, plus a fire-rate grid (every
//            60000 / rpm for rpm in [--rpm-min, --rpm-max] by --rpm-step, and the packs' burst gaps)
//   specials ±0, ±inf, NaN, the overflow/underflow thresholds, the branch boundaries of the algorithm,
//            subnormal results, x = 1, and k*ln2 ± 64 ulps for every k from -1075 to 1024
//   enumerated  with --models: every exp argument the Gun Stability run can reach for those compiled models,
//            over every subset of their timing writers (`accelerated solve --exp-args`), checked against the
//            solver binary's own exp (milestone 3; the rms set above is sampled)
// A --jitless child repeats a small dense/wide/specials run, so interpreter and optimized code are both covered.
//
//   node tests/accelerated_exp.mjs [--dense 1000000] [--wide 500000] [--bits 500000] [--builds 20]
//        [--rpm-min 30] [--rpm-max 3000] [--rpm-step 0.5] [--seed 1] [--data <export>/data] [--no-rms]
//        [--binary solver/target/release/exp_check(.exe)] [--models <model.json,...>]
// Without --data the packs come from .scratch/score-speed-export/data, else .scratch/github-pages-site/data.
//
// Build the solver first: cargo build --release --manifest-path solver/Cargo.toml
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunStabilityTiming} from '../tools/gun_stability.mjs';
import {loadRuntime, parseFlags, REPO} from '../tools/proof_cli.mjs';

const usage = 'node tests/accelerated_exp.mjs [--dense N] [--wide N] [--bits N] [--builds N] [--rpm-min 30] [--rpm-max 3000] '
  + '[--rpm-step 0.5] [--seed 1] [--data <dir>] [--no-rms] [--binary <exe>] [--models <model.json,...>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, booleans: ['no-rms', 'child'], defaults: {
  dense: '1000000', wide: '500000', bits: '500000', builds: '20', 'rpm-min': '30', 'rpm-max': '3000', 'rpm-step': '0.5',
  seed: '1', data: undefined, models: undefined,
  binary: join(REPO, 'solver/target/release', process.platform === 'win32' ? 'exp_check.exe' : 'exp_check')}});
if (!existsSync(flags.binary)) {
  console.error(`No exp_check binary at ${flags.binary}; run: cargo build --release --manifest-path solver/Cargo.toml`);
  process.exit(2);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
const random = mulberry32(Number(flags.seed));
const unit = () => ((random() >>> 5) * 67108864 + (random() >>> 6)) / 9007199254740992; // 53 random bits in [0, 1)

const scratch = new DataView(new ArrayBuffer(8));
const toBits = x => {
  scratch.setFloat64(0, x);
  return scratch.getBigUint64(0);
};
const fromBits = bits => {
  scratch.setBigUint64(0, BigInt.asUintN(64, bits));
  return scratch.getFloat64(0);
};
const hex = x => {
  scratch.setFloat64(0, x);
  return scratch.getUint32(0).toString(16).toUpperCase().padStart(8, '0')
    + scratch.getUint32(4).toString(16).toUpperCase().padStart(8, '0');
};
const nextUp = (x, n) => fromBits(toBits(x) + BigInt(n)); // n ulps away from 0 for x != 0 (sign-magnitude)

// --- input classes ---------------------------------------------------------------------------------------
function dense(count) {
  return Float64Array.from({length: count}, () => -3 * unit());
}

function wide(count) {
  return Float64Array.from({length: count}, () => -745.2 + (709.8 + 745.2) * unit());
}

function bitPatterns(count) {
  const out = new Float64Array(count);
  for (let i = 0; i < count;) {
    scratch.setUint32(0, random());
    scratch.setUint32(4, random());
    const x = scratch.getFloat64(0);
    if (Math.abs(x) <= 745.2) out[i++] = x;
  }
  return out;
}

function specials() {
  const values = [0, -0, Infinity, -Infinity, NaN, fromBits(0x7FF0000000000001n), fromBits(0xFFF8000000000000n),
    fromBits(0x7FF4000000000000n), Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308, -2.2250738585072014e-308,
    Number.MAX_VALUE, -Number.MAX_VALUE, 1, -1, 1e300, -1e300];
  const around = (x, ulps) => {
    for (let n = -ulps; n <= ulps; n++) {
      if (x === 0) continue;
      const y = nextUp(x, n);
      if (Number.isFinite(y)) values.push(y);
    }
  };
  // Overflow and underflow thresholds, and exp(1).
  for (const x of [7.09782712893383973096e+02, -7.45133219101941108420e+02, 1]) around(x, 4096);
  // Branch boundaries on the high word of |x|: 0x40862E42 (|x| >= 709.78), 0x3FD62E42 (0.5 ln2),
  // 0x3FF0A2B2 (1.5 ln2), 0x3E300000 (2**-28).
  for (const high of [0x40862E42n, 0x3FD62E42n, 0x3FD62E43n, 0x3FF0A2B1n, 0x3FF0A2B2n, 0x3E300000n, 0x3E2FFFFFn]) {
    for (const sign of [0n, 1n << 63n]) {
      const base = sign | (high << 32n);
      for (let low = 0n; low < 4096n; low++) values.push(fromBits(base | low), fromBits(base | (0xFFFFFFFFn - low)));
    }
  }
  // Subnormal results (x in [-745.14, -708.39]) and the k <= -1021 scaling branch, densely.
  for (let i = 0; i < 200000; i++) values.push(-745.14 + (745.14 - 708.39) * unit());
  // Results near the overflow edge (k = 1024 branch).
  for (let i = 0; i < 50000; i++) values.push(709.0 + 0.79 * unit());
  // k*ln2 ± 64 ulps for every exponent k, and the half-way points (k + 0.5)*ln2 where the rounding of k flips.
  for (let k = -1075; k <= 1024; k++) {
    for (const x of [k * Math.LN2, (k + 0.5) * Math.LN2]) if (x !== 0 && Math.abs(x) < 746) around(x, 64);
  }
  return Float64Array.from(values);
}

// Every `decay` argument the RMS model produces: -3 * ms / 1000 / d, evaluated exactly as gun_stability.mjs does.
async function rmsArguments() {
  const data = resolve(flags.data ?? ['.scratch/score-speed-export/data', '.scratch/github-pages-site/data']
    .map(dir => join(REPO, dir)).find(dir => existsSync(join(dir, 'weapons'))) ?? join(REPO, '.scratch/score-speed-export/data'));
  const weaponsDir = join(data, 'weapons');
  if (!existsSync(weaponsDir)) return {skipped: `no weapon packs in ${weaponsDir} (pass --data <export>/data)`};
  const {modules: {curves, kernel}} = await loadRuntime();
  const files = readdirSync(weaponsDir).filter(name => name.endsWith('.json'));
  const durations = new Set(), intervals = new Set(), pairs = [];
  let weapons = 0, builds = 0, timelines = 0;
  for (const name of files) {
    const pack = JSON.parse(readFileSync(join(weaponsDir, name), 'utf8'));
    const profile = pack.firingKickProfile;
    if (!profile) continue;
    weapons++;
    const own = [profile.springKicks?.up?.blendOutSeconds, profile.randomKick?.blendOutPitchSeconds,
      profile.randomKick?.blendOutYawSeconds, profile.springKicks?.leftRight?.blendOutSeconds]
      .filter(d => d > 0);
    own.forEach(d => durations.add(d));
    const ownIntervals = new Set();
    for (const rule of pack.weapon.fireControl?.fireScheduleRules ?? []) {
      if (rule.interBurstIntervalMs > 0) intervals.add(rule.interBurstIntervalMs);
    }
    const record = state => {
      let timing = null;
      try {
        timing = gunStabilityTiming(pack, state, kernel, curves);
      } catch {
        return;
      }
      if (!timing) return;
      timelines++;
      for (const ms of timing.intervals) {
        ownIntervals.add(ms);
        intervals.add(ms);
      }
    };
    for (const mode of ['bd', 'sol']) {
      const options = {mode, tacticalEffective: false, tunes: {}};
      let config = [];
      const stateOf = () => kernel.u(pack, curves.o(pack, config, mode), options);
      try {
        record(stateOf());
      } catch {
        continue; // mode not offered for this weapon
      }
      // Random legal builds: a walk that mounts a random option in a random open slot (or clears one).
      for (let b = 0; b < Number(flags.builds); b++) {
        config = [];
        for (let step = 0; step < 12; step++) {
          const {slots} = curves.o(pack, config, mode);
          if (!slots.length) break;
          const slot = slots[random() % slots.length];
          config = random() % 6 === 0 || !slot.options.length ? curves.s(pack, config, slot.slotPath).config
            : curves.i(pack, config, slot.slotPath, slot.options[random() % slot.options.length]).config;
        }
        builds++;
        try {
          record(stateOf());
        } catch {
          // An illegal combination is not a build; skip it.
        }
      }
    }
    for (const d of own) for (const ms of ownIntervals) pairs.push(-3 * ms / 1000 / d);
  }
  // Fire-rate grid against every duration (a superset of the continuous fire-rate range).
  const grid = [];
  const min = Number(flags['rpm-min']), max = Number(flags['rpm-max']), step = Number(flags['rpm-step']);
  for (let i = 0; min + i * step <= max; i++) grid.push(60000 / (min + i * step));
  for (const d of durations) for (const ms of [...grid, ...intervals]) pairs.push(-3 * ms / 1000 / d);
  return {values: Float64Array.from(pairs), weapons, builds, timelines, durations: durations.size,
    intervals: intervals.size, grid: grid.length};
}

// --- comparison ------------------------------------------------------------------------------------------
const CHUNK = 500000;
function compare(label, inputs) {
  let mismatches = 0;
  const examples = [];
  for (let start = 0; start < inputs.length; start += CHUNK) {
    const slice = inputs.subarray(start, Math.min(inputs.length, start + CHUNK));
    const lines = new Array(slice.length);
    for (let i = 0; i < slice.length; i++) lines[i] = hex(slice[i]);
    const result = spawnSync(flags.binary, [], {input: lines.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 26});
    if (result.status !== 0) throw new Error(`exp_check failed (${result.status}): ${result.stderr}`);
    const rust = result.stdout.split('\n');
    for (let i = 0; i < slice.length; i++) {
      const js = Math.exp(slice[i]);
      const native = rust[i];
      if (native === hex(js)) continue;
      if (Number.isNaN(js) && Number.isNaN(fromBits(BigInt('0x' + native)))) continue;
      mismatches++;
      if (examples.length < 5) examples.push(`x=${lines[i]} (${slice[i]}) js=${hex(js)} rust=${native}`);
    }
  }
  console.log(`${label.padEnd(9)} ${String(inputs.length).padStart(10)} inputs  ${mismatches} mismatches`);
  for (const example of examples) console.log(`  ${example}`);
  return mismatches;
}

console.log(`node ${process.version}, V8 ${process.versions.v8}${process.execArgv.length ? ' ' + process.execArgv.join(' ') : ''}`);
let total = 0, mismatches = 0;
const run = (label, inputs) => {
  total += inputs.length;
  mismatches += compare(label, inputs);
};
run('specials', specials());
run('dense', dense(Number(flags.dense)));
run('wide', wide(Number(flags.wide)));
run('bits', bitPatterns(Number(flags.bits)));
if (!flags['no-rms']) {
  const rms = await rmsArguments();
  if (rms.skipped) console.log(`rms       skipped: ${rms.skipped}`);
  else {
    console.log(`rms       ${rms.weapons} weapons, ${rms.builds} random builds, ${rms.timelines} timelines, `
      + `${rms.intervals} distinct intervals, ${rms.durations} distinct blend-out durations, ${rms.grid} grid intervals`);
    run('rms', rms.values);
  }
}
if (flags.models) {
  const solver = join(REPO, 'solver/target/release', process.platform === 'win32' ? 'accelerated.exe' : 'accelerated');
  let count = 0, wrong = 0;
  for (const model of flags.models.split(',')) {
    const run = spawnSync(solver, ['solve', '--model', model, '--request', JSON.stringify({weights: {pattern: 0.5, camera: 0, kick: 0.5}}),
      '--exp-args'], {encoding: 'utf8', maxBuffer: 1 << 28});
    if (run.status !== 0) throw new Error(`exp-args failed for ${model}: ${run.stderr}`);
    const {weapon, arguments: rows} = JSON.parse(run.stdout);
    let bad = 0;
    for (const [x, bits] of rows) if (hex(Math.exp(x)) !== bits.toUpperCase()) bad++;
    const summary = run.stderr.trim().split(/\r?\n/).pop();
    console.log(`enumerated ${weapon}: ${rows.length} arguments, ${bad} mismatches (${summary})`);
    count += rows.length;
    wrong += bad;
  }
  total += count;
  mismatches += wrong;
}
if (!flags.child) {
  const child = spawnSync(process.execPath, ['--jitless', fileURLToPath(import.meta.url), '--child', '--no-rms',
    '--dense', '200000', '--wide', '100000', '--bits', '100000', '--seed', String(Number(flags.seed) + 1),
    '--binary', flags.binary], {encoding: 'utf8', maxBuffer: 1 << 24});
  process.stdout.write(child.stdout.trimEnd().replace(/^/gm, '[jitless] ') + '\n');
  if (child.status !== 0) {
    console.log(`[jitless] FAILED (${child.status}) ${child.stderr}`);
    mismatches++;
  }
}
console.log(`${mismatches ? 'FAIL' : 'ok'}: ${total} inputs, ${mismatches} mismatches`);
process.exit(mismatches ? 1 : 0);
