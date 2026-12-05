// Compare two tools/prove_weapon.mjs outputs: identical certificates (yes/no) and a per-phase time and nodes table.
//
//   node tools/compare_proofs.mjs <a.json> <b.json>
//
// A certificate row is (label, proof, cost, loss, score, handling, config, tunes) per result; configs are compared
// as sorted slotPath=itemId so mount order does not matter. Exit 1 when the certificates differ.
// The two proofs must answer the same problem (weapon, mode, budget, weights, locks, limits): the recorded request,
// or result.weights for outputs written before prove_weapon recorded it. Otherwise it lists the differing fields
// and exits 3 without a certificate verdict.
// Results are matched by label. A Node proof against an Accelerated one (prove_weapon --solver accelerated)
// compares tunes on the Accelerated row's controls only: the Accelerated solver omits controls that write nothing
// scored (any scored difference shows in loss, handling or price).
import {readJson} from './proof_cli.mjs';

const files = process.argv.slice(2);
if (files.length !== 2 || files.some(file => file.startsWith('--'))) {
  console.error('Usage: node tools/compare_proofs.mjs <a.json> <b.json>');
  process.exit(2);
}
const [a, b] = files.map(readJson);
// Search knobs change how a proof runs, not which problem it answers.
const knobs = new Set(['search_method', 'time_limit_seconds', 'hardware_acceleration']);
const problem = proof => {
  const request = proof.request ?? {weapon_id: proof.weaponId, mode: proof.mode};
  const fields = Object.fromEntries(Object.entries(request).filter(([key]) => !knobs.has(key)));
  return {...fields, weights: proof.result?.weights ?? fields.weights};
};
const recorded = [a, b].every(proof => proof.request);
// An output without a recorded request can only be checked on weapon, mode and weights.
const comparable = q => recorded ? q : {weapon_id: q.weapon_id, mode: q.mode, weights: q.weights};
const qa = comparable(problem(a)), qb = comparable(problem(b));
const differing = [...new Set([...Object.keys(qa), ...Object.keys(qb)])]
  .filter(key => JSON.stringify(qa[key]) !== JSON.stringify(qb[key]));
if (differing.length) {
  console.log(`different problems, no certificate verdict: ${files[0]} vs ${files[1]}`);
  for (const key of differing) console.log(`  ${key}: A ${JSON.stringify(qa[key])}
  ${' '.repeat(key.length)}  B ${JSON.stringify(qb[key])}`);
  process.exit(3);
}
const solverOf = proof => proof.solver ?? proof.result?.solver?.name ?? 'node';
const mixed = solverOf(a) !== solverOf(b);
const order = ['Max', 'Balanced', 'Min'];
const labelOf = row => row.label ?? row.category ?? row.name;
const certificate = proof => proof.result.results.map(row => ({label: labelOf(row), proof: row.proof,
  cost: row.cost, loss: row.loss, score: row.score, handling: row.handling,
  config: (row.config ?? []).map(mount => mount.slotPath + '=' + mount.itemId).sort(), tunes: row.tunes}))
  .sort((x, y) => (order.indexOf(x.label) + 1 || 99) - (order.indexOf(y.label) + 1 || 99));
const sortedTunes = tunes => Object.fromEntries(Object.entries(tunes ?? {}).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)
  .map(([path, controls]) => [path, Object.fromEntries(Object.entries(controls).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0))]));
const ca = certificate(a), cb = certificate(b);
const accelerated = solverOf(a) === 'accelerated' ? ca : cb;
for (const rows of [ca, cb]) {
  for (const row of rows) {
    if (mixed) {
      // Restrict to the controls the Accelerated row lists for the same label.
      const keep = accelerated.find(other => other.label === row.label)?.tunes ?? {};
      row.tunes = Object.fromEntries(Object.entries(row.tunes ?? {}).map(([path, controls]) => [path,
        Object.fromEntries(Object.entries(controls).filter(([id]) => keep[path] && id in keep[path]))])
        .filter(([, controls]) => Object.keys(controls).length));
    }
    row.tunes = sortedTunes(row.tunes);
  }
}
const identical = JSON.stringify(ca) === JSON.stringify(cb);
const certified = proof => proof.certified ?? proof.result?.solver?.exhausted === true;

for (const [name, proof, file] of [['A', a, files[0]], ['B', b, files[1]]])
  console.log(`${name} ${file}: ${proof.weapon ?? proof.weaponId} ${proof.mode}, ${proof.wall_s} s, ` +
    `${certified(proof) ? 'certified' : 'NOT certified'}, proven ${JSON.stringify(proof.result.solver?.proven)}`);
console.log(`identical certificates: ${identical ? 'yes' : 'NO'} (${ca.length} results)` +
  (mixed ? `; ${solverOf(a)} vs ${solverOf(b)}: tunes compared on the Accelerated row's controls` : ''));

const phases = proof => new Map((proof.phases ?? proof.result.solver?.phases?.map(phase => ({phase: phase.phase,
  ms: Math.round(phase.elapsed_ms), nodes: phase.nodes})) ?? []).map(phase => [phase.phase, phase]));
const pa = phases(a), pb = phases(b);
const rows = [...new Set([...pa.keys(), ...pb.keys()])].map(phase => {
  const x = pa.get(phase), y = pb.get(phase);
  return [phase, x?.ms ?? '-', y?.ms ?? '-', x && y && x.ms ? (y.ms / x.ms).toFixed(2) : '-', x?.nodes ?? '-', y?.nodes ?? '-'];
});
rows.push(['wall s', a.wall_s, b.wall_s, a.wall_s ? (b.wall_s / a.wall_s).toFixed(2) : '-', '', '']);
const table = [['phase', 'A ms', 'B ms', 'B/A', 'A nodes', 'B nodes'], ...rows].map(row => row.map(String));
const widths = table[0].map((_, column) => Math.max(...table.map(row => row[column].length)));
for (const row of table) console.log(row.map((cell, column) => column ? cell.padStart(widths[column]) : cell.padEnd(widths[column])).join('  '));

for (let index = 0; index < Math.max(ca.length, cb.length); index++) {
  const x = ca[index], y = cb[index];
  if (JSON.stringify(x) === JSON.stringify(y)) {
    console.log(`  ${x.label}: ${x.proof}, loss ${x.loss}, cost ${x.cost}`);
    continue;
  }
  console.log(`  ${x?.label ?? y?.label} differs:`);
  for (const key of new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})]))
    if (JSON.stringify(x?.[key]) !== JSON.stringify(y?.[key]))
      console.log(`    ${key}: A ${JSON.stringify(x?.[key])}\n    ${' '.repeat(key.length)}  B ${JSON.stringify(y?.[key])}`);
}
process.exitCode = identical ? 0 : 1;
