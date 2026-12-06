// Write one Accelerated solver model (tools/accelerated_model.mjs) for a weapon and mode. Node only; not shipped.
//
//   node tools/export_accelerated_model.mjs --weapon <id> [--mode bd] [--data <dir>] [--runtime <dir>] [--out <json>]
//
// Without --out the model goes to .scratch/accelerated/models/<weapon>-<mode>-<data hash>.json, and the path is printed.
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {buildAcceleratedModel} from './accelerated_model.mjs';
import {fail, loadRuntime, loadWeapon, parseFlags, REPO} from './proof_cli.mjs';

const usage = 'node tools/export_accelerated_model.mjs --weapon <id> [--mode bd] [--data <dir>] [--runtime <dir>] [--out <json>]';

// Hash of the pinned calculator sources: the model stamp's runtime part.
export function runtimeHash(directory = join(REPO, '.scratch/calibration-check')) {
  const hash = createHash('sha256');
  for (const name of ['kernel.mjs', 'curves.mjs', 'attributes.mjs', 'laser_effects.mjs']) {
    hash.update(name + '\0').update(readFileSync(join(directory, name)));
  }
  return hash.digest('hex').slice(0, 16);
}

// `inline` ({pack, shop, prices, dataVersion}, plus optional `modules`) exports a weapon the caller already holds,
// such as the local Workshop's pack; otherwise the pack and catalog come from the export in `data`.
export async function exportModel({weapon, mode = 'bd', data, runtime, request = {}, inline}) {
  const modules = inline?.modules ?? (await loadRuntime(runtime)).modules;
  let pack, shop, prices, dataVersion;
  if (inline) {
    ({pack, shop, prices, dataVersion = null} = inline);
  } else {
    let dataDir;
    ({pack, shop, prices, data: dataDir} = loadWeapon(data, weapon));
    dataVersion = JSON.parse(readFileSync(join(dataDir, 'catalog.json'), 'utf8')).provenance?.data_version ?? null;
  }
  const model = buildAcceleratedModel({pack, shop, prices, mode, modules, request,
    stamp: {runtimeHash: runtimeHash(runtime), dataVersion}});
  return {model, pack, shop, prices, modules};
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/export_accelerated_model.mjs')) {
  const {flags} = parseFlags(process.argv.slice(2), {usage,
    defaults: {weapon: undefined, mode: 'bd', data: undefined, runtime: undefined, out: undefined}});
  if (!flags.weapon) fail('Missing --weapon <id>', usage);
  const started = performance.now();
  const {model} = await exportModel(flags);
  const out = resolve(flags.out ?? join(REPO, '.scratch/accelerated/models',
    `${flags.weapon}-${flags.mode}-${model.stamp.data_hash}.json`));
  mkdirSync(dirname(out), {recursive: true});
  const text = JSON.stringify(model);
  writeFileSync(out, text);
  console.log(`${out}  ${(text.length / 1e6).toFixed(2)} MB  ${(performance.now() - started).toFixed(0)} ms`);
}
