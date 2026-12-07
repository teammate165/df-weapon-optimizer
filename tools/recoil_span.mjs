// The 20-shot ADS recoil span the builder shows ("20-shot horizontal/vertical recoil", model units) and the
// Horizontal/Vertical recoil detailed stats limit (registry op `recoilSpan`). One implementation, so the
// displayed value and the limited value are the same number. Browser-safe: the static site ships it in model/.
//
// The chart is the calculator's own trajectory `f` (`calculate.screeningChartContract.trajectory`): cumulative
// post-shot points rounded to 5 decimals, x from GRecoil_H and y from GRecoil_V. A weapon that fires Single only
// opens with its single-shot values. A stock Single-only weapon that a part makes automatic is replotted from its
// ADS profile (`convertedRecoilPoints`), as the builder's chart does.
// The Rust port is `solver/accelerated/src/stats.rs` `recoil_span`.

export const recoilSpanShots = 20;

const singleOnly = modes => modes?.length === 1 && modes[0] === 'Single';

/**
 * How a stock Single-only weapon made automatic is replotted, or null when the calculator's own chart stands.
 * `splitLoop`: the native chart uses the vertical loop length for both axes, so x comes from a profile without
 * the vertical loop.
 */
export function convertedRecoilPlan(profile, stockModes, modes) {
  if (!profile || !singleOnly(stockModes) || !modes?.includes('Auto')) return null;
  const {continuousFire, singleShot, loop} = profile;
  const hasOpening = continuousFire?.horizontalValues?.length || continuousFire?.verticalValues?.length;
  const useSingleOpening = !hasOpening &&
    Math.max(singleShot?.horizontalValues?.length ?? 0, singleShot?.verticalValues?.length ?? 0) > 1;
  const horizontalLoop = loop?.horizontalValues?.length ?? 0;
  const verticalLoop = loop?.verticalValues?.length ?? 0;
  const splitLoop = Boolean(horizontalLoop && verticalLoop && horizontalLoop !== verticalLoop);
  return useSingleOpening || splitLoop ? {useSingleOpening, splitLoop} : null;
}

// `raw`: the calculator's unrounded points (its trajectory's sixth argument), for bounds.
export function convertedRecoilPoints(trajectory, profile, plan, horizontal, vertical, count, raw = false) {
  const points = trajectory(profile, horizontal, vertical, plan.useSingleOpening, count, raw);
  if (plan.splitLoop) {
    const horizontalProfile = {...profile, loop: {...profile.loop, verticalValues: []}};
    const horizontalPoints = trajectory(horizontalProfile, horizontal, vertical, plan.useSingleOpening, count, raw);
    for (const [index, point] of points.entries()) point.x = horizontalPoints[index].x;
  }
  return points;
}

/** Span of the first 20 chart points on one axis ('x' or 'y'), or undefined without 20 finite points. */
export function pointSpan(points, axis) {
  const first = points?.slice(0, recoilSpanShots);
  if (first?.length !== recoilSpanShots || first.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return undefined;
  const values = first.map(point => point[axis]);
  return Math.max(0, ...values) - Math.min(0, ...values);
}

/**
 * The span on one axis of a build state's ADS chart, `scale` being that axis' recoil value (GRecoil_H for 'x',
 * GRecoil_V for 'y'). `stockModes`: the stock build's supported fire modes.
 */
export function recoilSpan(pack, state, axis, scale, stockModes, {kernel, trajectory}) {
  const profile = pack.handling?.recoilProfiles?.[state.references?.adsRecoilProfileId];
  if (!profile) return undefined;
  const modes = kernel.n(pack, state.appliedParts, 1).supportedModes;
  const plan = convertedRecoilPlan(profile, stockModes, modes);
  const [horizontal, vertical] = axis === 'x' ? [scale, 1] : [1, scale];
  const points = plan ? convertedRecoilPoints(trajectory, profile, plan, horizontal, vertical, recoilSpanShots)
    : trajectory(profile, horizontal, vertical, singleOnly(modes), recoilSpanShots);
  return pointSpan(points, axis);
}

// Bounds (Exact ordinary's preflight and mount bounds; proof in docs/optimization/pruning_proofs.md#20-shot-recoil-span).
// Each chart point is a running float sum of per-shot terms linear in the scale, so for a scale in [lo, hi] with
// lo >= 0 the exact sum lies between its values at lo and hi, and the computed sum within `slack` of the exact one
// (slack bounds the accumulated rounding: 20 additions of terms no larger than the sum of their magnitudes).
// The calculator then rounds to 5 decimals with a monotone rounding, which moves a point by at most 0.5e-5; 1e-5
// covers it. The span of the enclosed points encloses the span.

/** [low, high] enclosing the span of one chart variant for every scale in [lo, hi], or null if unsupported. */
export function recoilSpanVariantRange(trajectory, profile, axis, [lo, hi], single, plan) {
  if (!profile || !(lo >= 0) || !(hi >= lo) || !Number.isFinite(hi)) return null;
  const raw = scale => {
    const [horizontal, vertical] = axis === 'x' ? [scale, 1] : [1, scale];
    const points = plan ? convertedRecoilPoints(trajectory, profile, plan, horizontal, vertical, recoilSpanShots, true)
      : trajectory(profile, horizontal, vertical, single, recoilSpanShots, true);
    return points?.length === recoilSpanShots ? points.map(point => point[axis]) : null;
  };
  const low = raw(lo), high = raw(hi);
  if (!low || !high || ![...low, ...high].every(Number.isFinite)) return null;
  let magnitude = 0;
  for (let k = 0; k < recoilSpanShots; k++) magnitude += Math.abs(high[k] - (k ? high[k - 1] : 0)) + Math.abs(low[k] - (k ? low[k - 1] : 0));
  const slack = 2 * (1e-12 * (magnitude + 1)) + 1e-5;
  let maxLow = 0, maxHigh = 0, minLow = 0, minHigh = 0;
  for (let k = 0; k < recoilSpanShots; k++) {
    const a = Math.min(low[k], high[k]) - slack, b = Math.max(low[k], high[k]) + slack;
    maxLow = Math.max(maxLow, a); maxHigh = Math.max(maxHigh, b);
    minLow = Math.min(minLow, a); minHigh = Math.min(minHigh, b);
  }
  return [Math.max(0, maxLow - minHigh), maxHigh - minLow];
}

/**
 * [low, high] enclosing the span over candidate ADS profiles, for a scale in `range`. `modes`: the build's supported
 * fire modes when known; otherwise every variant (Single-only opening, automatic, converted replot) is enclosed.
 */
export function recoilSpanRange(pack, profileIds, axis, range, stockModes, modes, trajectory) {
  let low = Infinity, high = -Infinity;
  for (const id of new Set(profileIds)) {
    const profile = pack.handling?.recoilProfiles?.[id];
    if (!profile) return null;
    const variants = modes ? [[singleOnly(modes), convertedRecoilPlan(profile, stockModes, modes)]]
      : [[false, null], [true, null], [false, convertedRecoilPlan(profile, stockModes, ['Auto'])]];
    for (const [single, plan] of variants) {
      const r = recoilSpanVariantRange(trajectory, profile, axis, range, single, plan);
      if (!r) return null;
      low = Math.min(low, r[0]);
      high = Math.max(high, r[1]);
    }
  }
  return low <= high ? [low, high] : null;
}
