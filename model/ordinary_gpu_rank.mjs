import {sampleOrdinaryGpuStarts} from './exact_ordinary.mjs?v=21eb9293a971b3f8';

const batchLimit = 4096;
const shortlistSize = 4;
// CPU sampling of mount layouts and charts runs while the GPU starts up.
const sampleLimitMs = 1700;
// Waiting for the GPU (adapter, device, shader compile, one dispatch) ends this long after the start.
// Dawn's cold start alone measured 0.3 s idle and over 0.8 s on a loaded machine (RTX 3070 Ti, d3d12),
// so a fixed ~0.75 s window after sampling made most sweep cases fall back.
const hardwareLimitMs = 5000;

// openScorer() is called before sampling and returns {score(rows, timeoutMs, signal), close()}.
// The GPU only ranks sampled layouts by an f32 pattern estimate. The shortlisted layouts are
// proposals: every one is scored natively by the CPU partition (rankedStarts) before it can count.
export async function rankGpuStarts(input, modules, partitions, deadline, openScorer) {
  const start = Date.now();
  const span = deadline - start;
  const byPartition = new Map();
  const report = {status: 'skipped', candidates: 0, shortlisted: 0};
  let scorer;
  try {
    if (span / 4 < 150) return {byPartition, report};
    const sampleDeadline = start + Math.min(sampleLimitMs, span / 8);
    const stop = start + Math.min(hardwareLimitMs, span / 4);
    scorer = openScorer();
    const {candidates, objectives} = sampleOrdinaryGpuStarts(input, modules, partitions,
      Math.min(128, Math.floor(batchLimit / partitions.length)),
      () => input.signal?.aborted || Date.now() >= sampleDeadline);
    report.candidates = candidates.length;
    report.sample_ms = Date.now() - start;
    if (!candidates.length) return {byPartition, report};
    const rows = new Float32Array(candidates.length * 60);
    let offset = 0;
    for (const {points} of candidates) for (const {x, y, time_ms} of points) {
      rows[offset++] = x;
      rows[offset++] = y;
      rows[offset++] = time_ms;
    }
    report.dispatch_allowance_ms = stop - Date.now();
    if (report.dispatch_allowance_ms <= 0) throw Error('No time left for hardware scoring');
    const waitStart = Date.now();
    const {scores, ...hardware} = await scorer.score(rows, report.dispatch_allowance_ms, input.signal);
    report.wait_ms = Date.now() - waitStart;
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
    for (const [key, value] of Object.entries(hardware)) {
      report[key] = typeof value === 'number' ? Math.round(value * 10) / 10 : value;
    }
    report.status = 'ranked';
  } catch (error) {
    input.signal?.throwIfAborted();
    Object.assign(report, {status: 'fallback', reason: error.message});
  } finally {
    scorer?.close();
    report.elapsed_ms = Date.now() - start;
  }
  return {byPartition, report};
}
