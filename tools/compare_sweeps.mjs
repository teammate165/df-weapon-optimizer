// Compare certified witnesses per weapon between two tools/run_sweep.py sweep directories.
//
//   node tools/compare_sweeps.mjs <new sweep dir> <old sweep dir>
//
// For every <id>-<mode>-<attempt>.json report in the new sweep (latest attempt per id and mode) prints old -> new
// loss@cost per witness label, wall time, and whether the certificates (proof, cost, loss, handling, sorted
// slotPath=itemId config, tunes) are identical. Exit 1 when any case present in both differs.
import {existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {readJson} from './proof_cli.mjs';

const dirs = process.argv.slice(2);
if (dirs.length !== 2 || dirs.some(dir => !existsSync(dir))) {
  console.error('Usage: node tools/compare_sweeps.mjs <new sweep dir> <old sweep dir>');
  process.exit(2);
}

function latestReports(dir) {
  const latest = new Map();
  for (const file of readdirSync(dir)) {
    const match = /^(\d+(?:\+\d+)*)-(bd|sol|mp)-(\d+)\.json$/.exec(file);
    if (!match) continue;
    const key = `${match[1]}-${match[2]}`;
    if (!latest.has(key) || Number(match[3]) > latest.get(key).attempt) latest.set(key, {attempt: Number(match[3]), file: join(dir, file)});
  }
  return latest;
}

function readCase(file) {
  try {
    const row = readJson(file).at(-1).full_budget_catalog.cases[0];
    return {certified: row.solver?.exhausted === true, wall_s: row.wall_ms / 1000,
      witnesses: Object.fromEntries((row.witnesses ?? []).map(witness => [witness.label, witness]))};
  } catch {
    return null;  // still running or failed: no report yet
  }
}

const certificate = witnesses => JSON.stringify(Object.entries(witnesses).map(([label, row]) => [label, row.proof, row.cost,
  row.loss, row.handling, (row.config ?? []).map(mount => mount.slotPath + '=' + mount.itemId).sort(), row.tunes]));
const format = row => row ? `${row.loss?.toFixed(4)}@${row.cost}` : '-';
const time = row => row ? `${row.wall_s.toFixed(0)} s${row.certified ? '' : ' open'}` : '-';

const [fresh, old] = dirs.map(latestReports);
let same = 0, differ = 0, unmatched = 0;
for (const [key, {file}] of [...fresh].sort()) {
  const a = readCase(file), b = old.has(key) ? readCase(old.get(key).file) : null;
  if (!a || !Object.keys(a.witnesses).length) continue;
  const comparable = b && a.certified && b.certified;
  const identical = comparable && certificate(a.witnesses) === certificate(b.witnesses);
  if (!comparable) unmatched++; else if (identical) same++; else differ++;
  const verdict = !comparable ? 'n/a' : identical ? 'same' : 'DIFFERENT';
  console.log(`${key.padEnd(15)} ${verdict.padEnd(9)} ${time(b)} -> ${time(a)} | ` +
    Object.keys(a.witnesses).map(label => `${label} ${format(b?.witnesses[label])} -> ${format(a.witnesses[label])}`).join(' | '));
}
console.log(`certificates: ${same} identical, ${differ} different, ${unmatched} not comparable (missing or open on one side)`);
process.exitCode = differ ? 1 : 0;
