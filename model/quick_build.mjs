// The quick build of a Lowest Recoil search (user, 2026-12-26; docs/optimization/category_rules.md#quick-build-2026-12-26):
// the fastest aiming build (`aimPace`: ADS time and ADS movement speed) whose recoil feels about the same as Max's,
// within the sway the user accepts. The solver bisects the pace (solver/lean/src/quick.rs).
// Host-neutral: no Node APIs.
import {detailedStatValues} from './detailed_stat_values.mjs?v=78cfe0d13647c58b';

// Felt recoil goes with the square root of the loss, so a share of it means the same on every weapon and at every score.
export const QUICK_FELT_RECOIL = 1.02;
export const QUICK_SWAY = Object.freeze({breath: 0.36, movementSway: 0.8});
// A certified quick build is at most this much slower than the quickest one that fits: 2% of a 400 ms ADS time is 8 ms.
// Finer proofs cost far more: M4A1 took 8 s for 2% and did not finish 1.5% in 25 s (8 threads, 2026-12-26).
export const QUICK_PRECISION = 1.02;

/** QUICK_SWAY for a search around a build with the values `own`: a weapon that sways more keeps its own sway, so that build fits. */
export const swayLimits = own => Object.fromEntries(Object.entries(QUICK_SWAY).filter(([id]) => Number.isFinite(own[id])).map(([id, limit]) => [id, Math.max(limit, own[id])]));

/** The first solve of a quick search: Operations' alternates are found by the quick solve instead. */
export const firstRequest = request => request.alternates ? {...request, alternates: false, max_only: true} : request;

/** Solve for the quick build, and in Operations its alternates. `max`: the finished search's Max row; `solve(request)`: one solve on the same model.
 * Returns {row, limits, recoilMax, certified, versus} or {note, certified}; `row` is the solver's, not yet replayed. `alternates`:
 * [{row, limits, recoilMax, certified, versus}], `complete`: a missing one is proven not to exist. */
export async function solveQuick({solve, pack, mode, modules, solverRequest, limits = {}, max}) {
  const values = row => detailedStatValues(pack, mode, modules.curves.o(pack, row.config.map(({slotPath, itemId}) => ({slotPath, itemId})), mode),
    row.tunes ?? {}, modules, undefined, ['aimPace', 'adsTime', 'adsSpeed', ...Object.keys(QUICK_SWAY)]);
  const own = values(max), recoilMax = max.loss * QUICK_FELT_RECOIL ** 2;
  if (!(own.aimPace > 0)) return {note: 'Max is the lowest-recoil build: this weapon has no ADS time or movement speed data.'};
  const sway = swayLimits(own); // a limit the user set wins
  const quickLimits = {...sway, ...limits, aimPace: own.aimPace};
  const {alternates, ...request} = solverRequest;
  const raised = Object.entries(sway).filter(([id]) => limits[id] === undefined).map(([id]) => [id, QUICK_SWAY[id]]);
  const out = await solve({...request, stat_limits: quickLimits, recoil_max: recoilMax, max_only: true,
    quick: {stat: 'aimPace', precision: QUICK_PRECISION,
      ...(alternates ? {alternates: {loss_ratio: QUICK_FELT_RECOIL ** 2, limits: raised}} : {})}});
  const [row, ...others] = out.results, got = row && values(row), certified = row?.status === 'certified' && !out.stopped;
  const versus = (row, got) => ({felt_recoil: Math.sqrt(row.loss / max.loss), ads_time: [own.adsTime, got.adsTime], ads_speed: [own.adsSpeed, got.adsSpeed]});
  const rest = alternates ? {complete: out.quick?.alternates_complete === true, alternates: others.map(({held, ...row}) =>
    ({row, limits: held.limits, recoilMax: held.recoil_max, certified: row.status === 'certified' && !out.stopped, versus: versus(row, values(row))}))} : {};
  if (!row || got.aimPace >= own.aimPace) {
    return {...rest, certified, note: certified ? 'Max is the lowest-recoil build: nothing aims faster while its recoil feels as low.'
      : 'Max is the lowest-recoil build: no faster one was found before the search ended.'};
  }
  return {...rest, row, limits: {...quickLimits, aimPace: got.aimPace}, recoilMax, certified, versus: versus(row, got)};
}
