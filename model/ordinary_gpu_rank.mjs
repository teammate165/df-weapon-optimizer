import {sampleOrdinaryGpuStarts} from './exact_ordinary.mjs?v=591546d318edf69f';

const batchLimit = 4096;
const shortlistSize = 4;
const dispatchReserveMs = 750;

export async function rankGpuStarts(input, modules, partitions, deadline, runPatterns) {
  const start = Date.now();
  const stop = Math.min(start + 2500, start + (deadline - start) / 4);
  const byPartition = new Map();
  const report = {status: 'skipped', candidates: 0, shortlisted: 0};
  try {
    // Keep a cold-start window and allow a little time to pack sampled points.
    const reserve = Math.min(dispatchReserveMs, (stop - start) / 2);
    if (reserve < 150) return {byPartition, report};
    const sampleDeadline = stop - reserve - 50;
    const {candidates, objectives} = sampleOrdinaryGpuStarts(input, modules, partitions,
      Math.min(128, Math.floor(batchLimit / partitions.length)),
      () => input.signal?.aborted || Date.now() >= sampleDeadline);
    report.candidates = candidates.length;
    report.sample_ms = Date.now() - start;
    if (!candidates.length || Date.now() >= stop) return {byPartition, report};
    const rows = new Float32Array(candidates.length * 60);
    let offset = 0;
    for (const {points} of candidates) for (const {x, y, time_ms} of points) {
      rows[offset++] = x;
      rows[offset++] = y;
      rows[offset++] = time_ms;
    }
    report.dispatch_allowance_ms = stop - Date.now();
    if (report.dispatch_allowance_ms <= 0) return {byPartition, report};
    const {scores, ...hardware} = await runPatterns(rows, report.dispatch_allowance_ms, input.signal);
    if (!(scores instanceof Float32Array) || scores.length !== candidates.length ||
        scores.some(score => !Number.isFinite(score))) throw Error('Invalid GPU pattern response');
    const ranked = candidates.map((candidate, index) => ({...candidate,
      objective: objectives({pattern: scores[index], ...candidate.components})}))
      .sort((a, b) => a.objective[0] - b.objective[0] || a.objective[1] - b.objective[1]);
    for (const {config, partitionId} of ranked) {
      const group = byPartition.get(partitionId) ?? [];
      if (group.length >= shortlistSize) continue;
      group.push(config);
      byPartition.set(partitionId, group);
      report.shortlisted++;
    }
    Object.assign(report, hardware, {status: 'ranked'});
  } catch (error) {
    input.signal?.throwIfAborted();
    Object.assign(report, {status: 'fallback', reason: error.message});
  } finally {
    report.elapsed_ms = Date.now() - start;
  }
  return {byPartition, report};
}
