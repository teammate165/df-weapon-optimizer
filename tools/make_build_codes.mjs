// A Garena build code for every build to test in game, through the project's DeltaForceAPI script (builder/build-code.js checks
// that each code comes back as the same build).
//
//   node tools/make_build_codes.mjs <builds.json> [--data <dir>]
//
// Reads rows of {id, mode, config, tunes} (tools/solve_at.mjs --out) or pairs (tools/find_test_pair.mjs --out).
import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {createBuildCode} from '../builder/build-code.js';
import {executeModel} from './builder_model.mjs';
import {DEFAULT_DATA, fail, loadRuntime, loadWeapon, parseFlags, readJson, REPO} from './proof_cli.mjs';

const usage = 'node tools/make_build_codes.mjs <solve_at or find_test_pair --out json> [--data <dir>]';
const {flags: {data}, positional: [file]} = parseFlags(process.argv.slice(2), {usage, defaults: {data: DEFAULT_DATA}});
if (!file) fail('Missing a result file', usage);
const {modules} = await loadRuntime(), seen = new Map();
// The project's API script in place of the site's Worker, which answers only the site.
async function fetchImpl(url, init) {
  if (url === 'map') return new Response(readFileSync(join(REPO, 'data/deltaforceapi_map.json')));
  const body = JSON.stringify({region: 'REGION_GARENA', weaponBuildConfig: JSON.parse(init.body).config});
  const {stdout} = await promisify(execFile)('python', [join(REPO, '.claude/skills/deltaforce-api/scripts/dfapi.py'), 'GetWeaponBuild', body, '--full'], {maxBuffer: 1 << 26});
  return new Response(stdout);
}
const builds = readJson(file).flatMap((row, i) => row.a
  ? ['a', 'b'].map(side => ({...row[side], id: row.weapon, mode: row.mode, label: `pair ${i + 1}${side.toUpperCase()}`}))
  : row.config ? [{...row, label: `build ${i + 1}`}] : []);
for (const {id, mode, config, tunes = {}, label} of builds) { // one API call at a time
  const {pack, shop, prices} = loadWeapon(data, id);
  const model = await executeModel({action: 'evaluate', pack, shop, prices, request: {weapon_id: id, mode, config, tunes}}, modules);
  const code = await createBuildCode({weapon_id: id, mounted: model.build.mounted, tunes: model.tunes}, 'garena', {fetchImpl, mapUrl: 'map'});
  // The API sometimes answers an identical build with its stored code.
  console.log(`${label}: ${code}${seen.has(code) ? `  SAME CODE as ${seen.get(code)}: a blind tester sees the repeat; move one slider by a step` : ''}`);
  if (!seen.has(code)) seen.set(code, label);
}
