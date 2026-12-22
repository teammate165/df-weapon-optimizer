// One Rust Custom-objective solve per weapon and mode, for an all-weapons table such as the lowest maximum hip
// spread (docs/research/2026-12-12-lowest-max-hip-spread.md). Each solve writes one JSONL line to <out>/results.jsonl;
// a rerun skips the weapon/mode pairs already there, so an interrupted sweep resumes.
//
//   node tools/custom_objective_sweep.mjs --objective '[{"stat":"hipMaxSpread","direction":"lower"}]' [--modes bd,sol]
//     [--weapons all|<id,id>] [--seconds 600] [--categories] [--data <export>/data] --out .scratch/<dir>
// Max only by default (the table's answer); --categories also searches Min and Balanced (Operations: the alternates), which can take far longer.
import {appendFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {solveRust} from './rust_solve.mjs';
import {DEFAULT_DATA, fail, parseFlags} from './proof_cli.mjs';

const usage = "node tools/custom_objective_sweep.mjs --objective '<json list>' --out <dir> [--modes bd,sol] [--weapons all|<ids>] [--seconds 600] [--categories] [--data <dir>]";
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {objective: undefined, out: undefined, modes: 'bd,sol',
  weapons: 'all', seconds: '600', data: undefined}, booleans: ['categories']});
if (!flags.objective || !flags.out) fail('Missing --objective or --out', usage);
const objective = JSON.parse(flags.objective);
const data = resolve(flags.data ?? DEFAULT_DATA);
const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
const weapons = flags.weapons === 'all' ? catalog.weapons : flags.weapons.split(',').map(id => catalog.weapons.find(w => w.id === id)
  ?? fail(`Unknown weapon ${id}`));
const modes = flags.modes.split(',');
mkdirSync(flags.out, {recursive: true});
const file = join(flags.out, 'results.jsonl');
const done = new Set(existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)
  .map(line => JSON.parse(line)).map(row => row.weapon_id + ':' + row.mode) : []);
const nameOf = id => catalog.names?.[id] ?? id;

for (const weapon of weapons) {
  for (const mode of modes) {
    if (done.has(weapon.id + ':' + mode)) continue;
    const started = Date.now();
    let line;
    try {
      const out = await solveRust({weapon: weapon.id, mode, data, request: {preset: 'custom', objective, ...(flags.categories ? {} : {max_only: true})},
        seconds: Number(flags.seconds)});
      const gaps = Object.fromEntries(out.phases.map(phase => [phase.phase, phase.gap]));
      line = {weapon_id: weapon.id, name: weapon.name, category: weapon.category, mode, objective,
        stock: out.objective_stock, note: out.objective_note ?? null, exit: out.exit, ms: Date.now() - started,
        rows: out.results.map(row => ({label: row.label, status: row.status, cost: row.cost, values: row.objective_values,
          score: row.score, gap: gaps[{Max: 'maximum', Min: 'minimum', Balanced: 'balanced', 'Alternate 1': 'alternate1', 'Alternate 2': 'alternate2'}[row.label]] ?? null,
          replay: row.replay, config: row.config.map(({slotPath, itemId}) => ({slotPath, itemId, name: nameOf(itemId)})),
          tunes: row.tunes ?? {}}))};
    } catch (error) {
      line = {weapon_id: weapon.id, name: weapon.name, category: weapon.category, mode, objective,
        error: String(error.message ?? error).slice(0, 400), ms: Date.now() - started};
    }
    appendFileSync(file, JSON.stringify(line) + '\n');
    const max = line.rows?.find(row => row.label === 'Max');
    console.log(`${weapon.name} ${mode}: ${line.error ? 'ERROR ' + line.error
      : `${max ? `${max.status} ${max.values?.[0]}` : 'no build'} (stock ${line.stock}) in ${Math.round(line.ms / 1000)} s`}`);
  }
}
