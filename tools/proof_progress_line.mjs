// Compact Exact ordinary progress records for progress files and sweep case logs (about 200 bytes each).
// The pool's progress event (UI fields, per-partition counters) is unchanged; only these file lines are short.
// Detailed counters stay in the final result (prove_weapon --out, the oracle report).
//
// Keys, in this order:
//   t    seconds since the run (or case) started        ph   phase: max | min | bal
//   cl   closed partitions                              P    partitions
//   gap  Max absolute gap (null while root bounds pending; from partition root floors, not the live frontier)
//   inc  Max incumbent loss                             lb   Max lower bound
//   best best loss so far (Min and Balanced phases)     n    tree nodes in this phase
//   nps  tree nodes per second since the previous record of the same phase
//   ev   full evaluations                               act  active worker jobs
//   run  ids of running partitions (at most 8, then "+k")
//   done 1 when the phase is complete                   cpu  process CPU ms, all threads (prove_weapon only)
// tools/proof_digest.mjs reads these and the older verbose lines.

const PHASES = {maximum: 'max', minimum: 'min', balanced: 'bal'};
const round = value => Number.isFinite(value) ? Number(value.toPrecision(7)) : null;

export function createProgressCompactor() {
  let previous;
  return (event, elapsedMs, extra = {}) => {
    const ph = PHASES[event.category] ?? event.category ?? 'search';
    const n = event.tree_nodes ?? 0;
    const record = {t: Math.round(elapsedMs / 1000), ph, cl: event.closed_partitions, P: event.partitions};
    if (ph === 'max') {
      record.gap = round(event.proof?.absolute_gap);
      record.inc = round(event.proof?.incumbent_loss ?? event.best_loss);
      record.lb = round(event.proof?.lower_loss);
    } else record.best = round(event.best_loss);
    record.n = n;
    if (previous?.ph === ph && elapsedMs > previous.ms && n >= previous.n)
      record.nps = Math.round((n - previous.n) * 1000 / (elapsedMs - previous.ms));
    record.ev = event.evaluated ?? 0;
    if (event.active_jobs !== undefined) record.act = event.active_jobs;
    const running = (event.partition_progress ?? []).filter(row => row.state === 'running').map(row => row.id);
    record.run = running.length > 8 ? [...running.slice(0, 8), `+${running.length - 8}`] : running;
    if (event.phase_complete) record.done = 1;
    previous = {ph, n, ms: elapsedMs};
    return {...record, ...extra};
  };
}
