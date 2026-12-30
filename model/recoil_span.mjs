// The 20-shot ADS recoil span the builder shows ("20-shot horizontal/vertical recoil", model units) and the
// Horizontal/Vertical recoil detailed stats limit (registry op `recoilSpan`). One implementation, so the
// displayed value and the limited value are the same number. Browser-safe: the static site ships it in model/.
//
// The chart is the calculator's own trajectory `f` (`calculate.screeningChartContract.trajectory`): cumulative
// post-shot points rounded to 5 decimals, x from GRecoil_H and y from GRecoil_V. A build without full auto draws its
// single/burst section alone, the last value repeated, with the single/burst bonuses, as the score does
// (`createTriggerPattern`). A stock Single-only weapon that a part makes automatic is replotted from its ADS profile
// (`convertedRecoilPoints`).
// The Rust port is `solver/rust/src/stats.rs` `recoil_span`.

export const recoilSpanShots = 20;

const singleOnly = modes => modes?.length === 1 && modes[0] === 'Single';

/** Does a build with these fire modes shoot only single shots or bursts? */
export const triggerOnly = modes => Boolean(modes?.length) && !modes.includes('Auto');

/** A build state's recoil multiplier on one axis ('H' or 'V') under these fire modes. */
export const recoilMultiplier = (state, modes, axis, kernel) => triggerOnly(modes)
  ? kernel.j(state.numeric.buckets, `GRecoil_${axis}`, `GRecoil_${axis}_singleorburst`, 1) : state.value(`GRecoil_${axis}`, 1);

/**
 * How a stock Single-only weapon made automatic is replotted, or null when the calculator's own chart stands.
 * `splitLoop`: the native chart uses the vertical loop length for both axes, so x comes from a profile without
 * the vertical loop.
 */
function convertedRecoilPlan(profile, stockModes, modes) {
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

function convertedRecoilPoints(trajectory, profile, plan, horizontal, vertical, count) {
  const points = trajectory(profile, horizontal, vertical, plan.useSingleOpening, count);
  if (plan.splitLoop) {
    const horizontalProfile = {...profile, loop: {...profile.loop, verticalValues: []}};
    const horizontalPoints = trajectory(horizontalProfile, horizontal, vertical, plan.useSingleOpening, count);
    for (const [index, point] of points.entries()) point.x = horizontalPoints[index].x;
  }
  return points;
}

/** Chart points of one recoil profile for a build with fire modes `modes`; `stockModes` are the stock build's. */
export function recoilPoints(trajectory, profile, stockModes, modes, horizontal, vertical, count) {
  if (triggerOnly(modes)) return trajectory({...profile, loop: undefined}, horizontal, vertical, true, count);
  const plan = convertedRecoilPlan(profile, stockModes, modes);
  return plan ? convertedRecoilPoints(trajectory, profile, plan, horizontal, vertical, count)
    : trajectory(profile, horizontal, vertical, false, count);
}

/** Span of the first `shots` chart points on one axis ('x' or 'y'), or undefined without that many finite points. */
export function pointSpan(points, axis, shots = recoilSpanShots) {
  const first = points?.slice(0, shots);
  if (first?.length !== shots || first.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return undefined;
  const values = first.map(point => point[axis]);
  return Math.max(0, ...values) - Math.min(0, ...values);
}

/** The span on one axis of a build state's ADS chart. `stockModes`: the stock build's supported fire modes. */
export function recoilSpan(pack, state, axis, stockModes, {kernel, trajectory}, shots = recoilSpanShots) {
  const profile = pack.handling?.recoilProfiles?.[state.references?.adsRecoilProfileId];
  if (!profile) return undefined;
  const modes = kernel.n(pack, state.appliedParts, 1).supportedModes;
  const scale = recoilMultiplier(state, modes, axis === 'x' ? 'H' : 'V', kernel);
  const [horizontal, vertical] = axis === 'x' ? [scale, 1] : [1, scale];
  return pointSpan(recoilPoints(trajectory, profile, stockModes, modes, horizontal, vertical, shots), axis, shots);
}
