export function exactOrdinaryShardProgress({solver, price_archive}) {
  const mount = solver.mount_pruning ?? {};
  const bound = mount.price_bound ?? {};
  const stat = mount.stat_feasibility ?? {};
  return {
    evaluated: solver.evaluated,
    calibration_evaluations: solver.evaluated,
    tree_nodes: solver.nodes,
    layouts: solver.layouts,
    candidates: price_archive.length,
    mount_bound_cuts: solver.mount_pruning?.cuts ?? 0,
    mount_bound_evaluations: bound.evaluations ?? 0,
    mount_bound_cache_hits: bound.cache_hits ?? 0,
    mount_bound_activation_hits: bound.activation_hits ?? 0,
    mount_bound_declined: bound.declined ?? 0,
    mount_stat_bound_status: stat.status,
    mount_stat_bound_cuts: stat.cuts ?? 0,
    price_ceiling_cuts: solver.pruning?.price_ceiling_cuts ?? 0,
    best_loss: solver.best_loss,
    root_lower_loss: solver.root_lower_loss,
    exhausted: solver.exhausted,
  };
}

export function exactOrdinaryProgress(partitions, snapshots, phase, elapsedMs) {
  const rows = [...snapshots.values()];
  const sum = key => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  const remaining = partitions.filter(part => !snapshots.get(part.id)?.exhausted);
  const best = Math.min(phase?.kind === 'maximum' ? phase.incumbent?.loss ?? Infinity : Infinity,
    ...rows.map(row => row.best_loss ?? Infinity));
  const bestLoss = Number.isFinite(best) ? best : null;
  const counts = {closed_partitions: partitions.length - remaining.length, partitions: partitions.length};
  let proof;
  if (phase?.kind === 'maximum') {
    const bounds = remaining.map(part => snapshots.get(part.id)?.root_lower_loss);
    const pending = bounds.filter(value => !Number.isFinite(value)).length;
    const lower = pending ? null : Math.min(best, ...bounds);
    proof = {...counts, pending_bounds: pending, incumbent_loss: bestLoss,
      lower_loss: Number.isFinite(lower) ? lower : null,
      absolute_gap: bestLoss === null || lower === null ? null : bestLoss - lower};
  }
  return {
    phase: 'exact_ordinary', category: phase?.kind,
    ...counts, proof, phase_complete: remaining.length === 0,
    ...Object.fromEntries(['evaluated', 'calibration_evaluations', 'tree_nodes', 'layouts', 'candidates',
      'mount_bound_cuts', 'price_ceiling_cuts', 'mount_bound_evaluations', 'mount_bound_cache_hits',
      'mount_bound_activation_hits', 'mount_bound_declined', 'mount_stat_bound_cuts'].map(key => [key, sum(key)])),
    best_loss: bestLoss,
    scored_per_second: sum('evaluated') * 1000 / Math.max(1, elapsedMs),
  };
}
