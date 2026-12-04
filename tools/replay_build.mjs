// Native replay: re-evaluate one build from a tools/prove_weapon.mjs output through builder_model's 'evaluate' action
// (the calibration calculator), and check that loss and cost match what the solver reported.
//
//   node tools/replay_build.mjs --result <proof json> --weapon <id> [--label Max] [--mode <from result>]
//        [--code <root>] [--data <dir>] [--runtime <dir>]
//
// --code picks the code tree whose evaluate action replays the build (e.g. an older snapshot from
// tools/snapshot_code.mjs), so a build found by one tree can be replayed by another. Exit 1 on a mismatch.
import {baseRequest, codeImport, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = 'node tools/replay_build.mjs --result <proof json> --weapon <id> [--label Max] [--mode bd] [--code <root>] [--data <dir>] [--runtime <dir>]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {result: undefined, weapon: undefined, label: 'Max',
  mode: undefined, code: REPO, data: undefined, runtime: undefined}});
if (!flags.result) fail('Missing --result <proof json>', usage);
const proof = readJson(flags.result);
const weaponId = flags.weapon ?? proof.weaponId;
if (proof.weaponId && proof.weaponId !== weaponId) fail(`--weapon ${weaponId} does not match the result's weapon ${proof.weaponId}`);
const mode = flags.mode ?? proof.mode ?? 'bd';
const {name, pack, shop, prices} = loadWeapon(flags.data, weaponId);
const row = proof.result.results.find(result => (result.label ?? result.category) === flags.label);
if (!row) fail(`No result labelled ${flags.label}; have ${proof.result.results.map(result => result.label ?? result.category).join(', ')}`);
const {modules} = await loadRuntime(flags.runtime);
const {executeModel} = await codeImport(flags.code, 'tools/builder_model.mjs');
const out = await executeModel({action: 'evaluate', pack, shop, prices,
  request: {...baseRequest(mode, weaponId, shop), config: row.config, tunes: row.tunes}}, modules);

const replayLoss = out.optimization?.loss;
const lossMatch = Number.isFinite(replayLoss) && Math.abs(replayLoss - row.loss) <= 1e-9 * Math.max(1, Math.abs(row.loss));
const costMatch = out.cost === row.cost;
const missing = out.missing ?? [];
console.log(`${name} (${weaponId}) ${mode} ${flags.label} [${row.proof}] replayed with ${flags.code}`);
console.log(`  loss   solver ${row.loss}  replay ${replayLoss}  ${lossMatch ? 'match' : 'MISMATCH'}`);
console.log(`  cost   solver ${row.cost}  replay ${out.cost}  ${costMatch ? 'match' : 'MISMATCH'}`);
console.log(`  mounts ${out.build?.mounted?.map(mount => mount.slotPath).join(' ')}${missing.length ? '  missing ' + JSON.stringify(missing) : ''}`);
process.exitCode = lossMatch && costMatch && !missing.length ? 0 : 1;
