// Rust solver interface (spec §8, milestone 4): the stdin protocol, compact progress lines, interruption,
// pause/resume and the --out schema. Needs `cargo build --release` in solver/ and a Pages export.
//
//   node tests/rust_interface.mjs [--data <export>/data] [--runtime <dir>] [--weapons <id,id>]
//
// For each weapon (default MP5 and CI-19, Detonation, 50/50):
// 1. protocol: `solve --stdin` takes the model and request lines; stdout holds compact progress lines (fixed keys,
//    at most 300 bytes) and the result last; exit 0 with every phase certified;
// 2. stop command: {"cmd":"stop"} on stdin ends the search early: exit 2, interrupted, every row Best found;
// 3. pause/resume: stopped inside Max, Min and Balanced (--stop-after at 5%, 50% and 95% of the phase's nodes, at 1 and
//    at all threads), saved with --checkpoint and resumed to completion, the certificates equal the uninterrupted
//    ones (the 5% stops come before the phase's rows are found, so a node lost on the way changes a certificate);
// 4. refusals: a checkpoint resumed with other weights, another decision order flag or an edited stamp is refused;
// 5. front door: solveRust with a stop point gives Best found rows with gaps; exactOrdinaryResult keeps
//    today's schema (proof labels, solver.exhausted, phases) and every witness replays identically;
// 6. M4A1 Detonation at pattern weight 0 (kick only) certifies within 30 s.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {exportModel} from '../tools/export_rust_model.mjs';
import {DEFAULT_BINARY, exactOrdinaryResult, solveRust} from '../tools/rust_solve.mjs';
import {rustScratch, parseFlags} from '../tools/proof_cli.mjs';

const usage = 'node tests/rust_interface.mjs [--data <dir>] [--runtime <dir>] [--weapons <id,id>] [--binary <exe>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {data: undefined, runtime: undefined,
  weapons: '18020000001,18010000038', binary: undefined}});
// --binary: another build (mutation checks).
const binary = flags.binary ? resolve(flags.binary)
  : DEFAULT_BINARY;
if (!existsSync(binary)) {
  console.log('skipped: build the solver with cargo build --release --manifest-path solver/Cargo.toml');
  process.exit(0);
}
const weights = {pattern: 0.5, camera: 0, kick: 0.5};
const request = JSON.stringify({weights, stat_limits: {}, minimum_stats: []});
const directory = rustScratch('interface-test');
mkdirSync(directory, {recursive: true});

/** Run `solver solve`; stdin gets `input` lines and stays open for `commands`. */
function solve(args, {model, req = request, commands = []} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['solve', ...args], {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', status => {
      const lines = stdout.split('\n').filter(Boolean);
      const result = lines.length ? JSON.parse(lines.at(-1)) : undefined;
      resolve({status, lines, result: result?.solver === 'rust' ? result : undefined,
        progress: lines.slice(0, -1).map(line => JSON.parse(line)), stderr});
    });
    if (model !== undefined) child.stdin.write(model + '\n' + req + '\n');
    for (const command of commands) child.stdin.write(command + '\n');
    child.stdin.end();
  });
}

const certificate = result => JSON.stringify(result.results.map(row => [row.label, row.status, row.cost, row.loss, row.handling,
  row.config.map(mount => mount.slotPath + '=' + mount.itemId).sort(), Object.entries(row.tunes).sort()]));

let checks = 0;
const skipped = [];
const later = [];  // stops that threads carried past the requested phase into a later one (still resumed and checked)
for (const weapon of flags.weapons.split(',')) {
  const {model} = await exportModel({weapon, mode: 'bd', data: flags.data, runtime: flags.runtime, request: {}});
  const text = JSON.stringify(model);
  const file = join(directory, `${weapon}-bd.json`);
  writeFileSync(file, text);

  // 1. Protocol.
  const full = await solve(['--stdin', '--progress', '--progress-seconds', '0.05'], {model: text});
  assert.equal(full.status, 0, full.stderr.slice(-2000));
  assert(full.result && full.result.search_complete && !full.result.interrupted, 'complete result last on stdout');
  assert(full.progress.length >= 3, 'a progress line per finished phase at least');
  for (const row of full.progress) {
    assert(JSON.stringify(row).length <= 300, `progress line too long: ${JSON.stringify(row)}`);
    assert.deepEqual(Object.keys(row).slice(0, 2), ['t', 'ph']);
    for (const key of ['inc', 'gap', 'n', 'nps', 'fr', 'pk', 'act']) assert(key in row, `progress key ${key}`);
    assert(('lb' in row) !== ('ub' in row), 'one bound key');
  }
  assert.deepEqual(full.progress.filter(row => row.done).map(row => row.ph), ['max', 'min', 'bal']);
  assert(full.progress.filter(row => row.done).every(row => row.gap === 0 && row.fr === 0));
  assert(full.result.results.every(row => row.status === 'certified'));
  const reference = certificate(full.result);
  checks++;

  // 2. Stop command before the search starts.
  const stopped = await solve(['--stdin'], {model: text, commands: ['{"cmd":"stop"}']});
  assert.equal(stopped.status, 2, stopped.stderr.slice(-2000));
  assert(stopped.result.interrupted && !stopped.result.search_complete);
  assert(stopped.result.results.every(row => row.status === 'best_found'));
  assert(!stopped.result.phases[0].proven && stopped.result.phases[0].bound !== null, 'Max bound reported');
  checks++;

  // 3. Pause in each phase, resume to the same certificates.
  // Stop points are fractions of each phase's nodes in a full run at the same thread count (node counts depend on
  // it: the frontier is best-first only approximately with several workers).
  const phaseNodes = result => Object.fromEntries(result.phases.map((phase, index) => [['max', 'min', 'bal'][index], phase.nodes]));
  // A request key the solver does not read is refused: bans are compiled into the model (2026-12-25).
  const unknown = await solve(['--model', file, '--request', JSON.stringify({weights, forbidden_item_ids: []})]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown field `forbidden_item_ids`.*rust_solve\.mjs/);
  const single = await solve(['--model', file, '--request', request, '--threads', '1']);
  assert.equal(single.status, 0, single.stderr.slice(-2000));
  assert.equal(certificate(single.result), reference, `${weapon}: 1 thread vs all threads`);
  const nodesAt = {'1': phaseNodes(single.result), '0': phaseNodes(full.result)};
  // Stops early in a phase (before its rows are found, so a lost node would change a certificate) and midway.
  // The lean solver keeps no checkpoints and says so (user, 2026-12-29): 3, 3b and 4 do not apply to it.
  const refusal = await solve(['--model', file, '--request', request, '--checkpoint', join(directory, `${weapon}-none.json`), '--stop-after', 'max:1']);
  const keeps = !/keeps no checkpoints/.test(refusal.stderr);
  if (!keeps) skipped.push(`${weapon} pause/resume (no checkpoints)`);
  for (const [threads, fraction] of !keeps ? [] : [['1', 0.05], ['1', 0.5], ['1', 0.95], ['0', 0.05], ['0', 0.5], ['0', 0.95]]) {
    for (const phase of ['max', 'min', 'bal']) {
      const nodes = nodesAt[threads];
      if (nodes[phase] * fraction < 2) continue;
      const checkpoint = join(directory, `${weapon}-${phase}-${threads}.ckpt.json`);
      const threadArgs = threads === '0' ? [] : ['--threads', threads];
      const first = await solve(['--model', file, '--request', request, '--stop-after',
        `${phase}:${Math.floor(nodes[phase] * fraction)}`, '--checkpoint', checkpoint, ...threadArgs]);
      if (first.status === 0) {  // finished before the stop point (threads race past it): nothing to resume
        skipped.push(`${weapon} ${phase} ${fraction} threads ${threads}`);
        continue;
      }
      assert.equal(first.status, 2, first.stderr.slice(-2000));
      assert(first.result.interrupted && first.result.checkpoint === checkpoint);
      const saved = JSON.parse(readFileSync(checkpoint, 'utf8'));
      assert.equal(saved.kind, 'rust-checkpoint');
      // With several threads the phase can end before its stop point; the stop then lands in a later phase. That
      // checkpoint is still resumed and must reach the same certificates.
      const stages = ['max', 'min', 'bal'];
      assert(stages.indexOf(saved.state.stage) >= stages.indexOf(phase), `stopped in ${saved.state.stage}, asked ${phase}`);
      if (saved.state.stage !== phase) later.push(`${weapon} ${phase}->${saved.state.stage} ${fraction} threads ${threads}`);
      const second = await solve(['--model', file, '--request', request, '--resume', checkpoint, ...threadArgs]);
      assert.equal(second.status, 0, second.stderr.slice(-2000));
      assert(second.result.resumed);
      assert.equal(certificate(second.result), reference, `${weapon}: resumed from ${phase} at ${fraction} (${threads} threads)`);
      checks++;

      if (phase === 'min' && threads === '1' && fraction === 0.5) {
        // 4. Refusals: other weights, another decision order flag, an edited stamp.
        const other = JSON.stringify({weights: {pattern: 0.4, camera: 0.2, kick: 0.4}, stat_limits: {}, minimum_stats: []});
        const refusedWeights = await solve(['--model', file, '--request', other, '--resume', checkpoint]);
        assert.equal(refusedWeights.status, 1);
        assert.match(refusedWeights.stderr, /refused, the checkpoint's request differs/);
        const refusedFlags = await solve(['--model', file, '--request', request, '--resume', checkpoint, '--no-symmetry']);
        assert.equal(refusedFlags.status, 1);
        assert.match(refusedFlags.stderr, /refused, the checkpoint's flags differs/);
        const edited = join(directory, `${weapon}-edited.ckpt.json`);
        writeFileSync(edited, JSON.stringify({...saved, stamp: {...saved.stamp, data_hash: '0000000000000000'}}));
        const refusedStamp = await solve(['--model', file, '--request', request, '--resume', edited]);
        assert.equal(refusedStamp.status, 1);
        assert.match(refusedStamp.stderr, /refused, the checkpoint's stamp differs/);
        checks += 3;
      }
    }
  }

  // 3b. Stops inside a tuning (one thread, reproducible): a leaf tuning cut short is pushed back whole and a pinned
  // tuning cut short is neither cached nor used, so the resumed search still reaches the same certificates.
  const tuneBounds = single.result.stats.tune_bounds;
  for (const fraction of keeps ? [0.1, 0.3, 0.5, 0.7, 0.9] : []) {
    const at = Math.floor(tuneBounds * fraction);
    if (at < 1) continue;
    const checkpoint = join(directory, `${weapon}-tune-${fraction}.ckpt.json`);
    const first = await solve(['--model', file, '--request', request, '--threads', '1', '--stop-after', `tune:${at}`,
      '--checkpoint', checkpoint]);
    if (first.status === 0) {
      skipped.push(`${weapon} tune ${fraction}`);
      continue;
    }
    assert.equal(first.status, 2, first.stderr.slice(-2000));
    const second = await solve(['--model', file, '--request', request, '--threads', '1', '--resume', checkpoint]);
    assert.equal(second.status, 0, second.stderr.slice(-2000));
    assert.equal(certificate(second.result), reference, `${weapon}: resumed from a stop inside a tuning at ${fraction}`);
    checks++;
  }

  // 5. Front door: an interrupted solve keeps Best found labels, gaps and today's schema.
  const out = await solveRust({weapon, mode: 'bd', weights, data: flags.data, runtime: flags.runtime,
    extraArgs: ['--stop-after', `max:${Math.floor(nodesAt['1'].max / 2)}`], threads: 1, binary});
  if (out.interrupted) {
    assert.equal(out.exit, 2);
    const result = exactOrdinaryResult(out, {weights});
    assert.equal(result.solver.exhausted, false);
    assert(result.results.every(row => row.proof === 'Best found' && row.certified === false && row.replay === 'identical'));
    assert(result.solver.phases[0].gap === null || result.solver.phases[0].gap >= 0);
    checks++;
  }
  const done = exactOrdinaryResult(await solveRust({weapon, mode: 'bd', weights, data: flags.data,
    runtime: flags.runtime, binary}), {weights});
  assert(done.solver.exhausted && done.solver.name === 'rust');
  assert.deepEqual(done.results.map(row => row.label), ['Max', 'Balanced', 'Min']);
  assert(done.results.every(row => row.proof === 'Proven optimal' && row.status === 'best_found' && row.replay === 'identical'));
  assert.deepEqual(done.solver.phases.map(phase => phase.phase), ['maximum', 'minimum', 'balanced']);
  checks++;
  console.log(`${weapon}: protocol, stop, ${keeps ? 'pause/resume ' : ''}and front door ok`);
}
{
  // 6. Known failure (2026-12-07): with a pattern weight of exactly 0 the pinned tunings of M4A1 Detonation tied in every
  //    bound and were retried without end (no nodes, no incumbent). Kick only must certify within 30 s (~0.2 s).
  const {model} = await exportModel({weapon: '18010000001', mode: 'bd', data: flags.data, runtime: flags.runtime, request: {}});
  const kickOnly = JSON.stringify({weights: {pattern: 0, camera: 0, kick: 1}, stat_limits: {}, minimum_stats: []});
  const run = await solve(['--stdin', '--seconds', '30'], {model: JSON.stringify(model), req: kickOnly});
  assert.equal(run.status, 0, 'pattern weight 0 must certify: ' + run.stderr.slice(-500));
  assert(run.result?.search_complete && run.result.results.every(row => row.status === 'certified'),
    'pattern weight 0: every phase certified');
  checks++;
  console.log('18010000001: pattern weight 0 certified');
}
const versionCheck = spawnSync(binary, ['solve'], {encoding: 'utf8'});
assert.equal(versionCheck.status, 1, 'solve without a model is an error (exit 1)');
console.log(`rust interface: ${checks} checks passed${skipped.length ? `; ${skipped.length} skipped (stop points reached after the phase finished, or no checkpoints): ${skipped.join(", ")}` : ""}` +
  (later.length ? `; ${later.length} stops landed in a later phase: ${later.join(", ")}` : ""));
