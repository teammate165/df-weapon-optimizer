// All-Round (user, 2026-12-27; docs/research/2026-12-27-one-search.md): the best trade of felt recoil for speed, percent for
// percent, so the least felt recoil times pace, under a recoil limit that still lets the eyes stay on the enemy. Speed (user,
// 2026-12-28): `snapPace`, ADS time and movement alike and sprint to fire a little; moving at MOVE_GOAL while aiming if any
// such build fits. Of the builds that trade nearly as well it takes the steadiest (`steadiest`). Proof of concept, not deployed.
// Host-neutral: no Node APIs.
import {QUICK_SWAY} from './quick_build.mjs';

// Felt recoil limits, tried in order. Full auto: shares of a stock AKM's; burst and single fire, whose patterns only
// compare with the weapon's own: a share of its stock recoil.
export const ALL_ROUND_LEVELS = Object.freeze({AKM: [0.35], own: [0.55]});
// Certified: no build that fits trades over 3% better. The best trade is proven to TRADE_PRECISION; the steadier build may
// give up the rest.
export const ALL_ROUND_PRECISION = 1.03;
const TRADE_PRECISION = 1.01;
// Felt recoil below which speed is not given up for steadiness (user, 2026-12-28: 28% of a stock AKM). `own` is the same
// share of its limit, not played.
export const STEADY_LEVELS = Object.freeze({AKM: 0.28, own: 0.44});
// ADS movement speed, m/s, that gives the third-person strafe with the head bob: no bob at 2.00, full bob at 2.15 (13 recordings,
// M4A1, 2026-12-28; docs/research/2026-12-27-one-search.md).
export const MOVE_GOAL = 2.15;
// A pace every build beats (100 is stock).
const ANY_PACE = 1000;

/** The tries of an All-Round search: [{base, level, moveGoal, recoilMax, limits, request}]. `scorer`: the recoil preset's scorer
 * of this weapon with the default weights. Throws for bolt actions and the bow, which All-Round leaves out. */
export function allRoundTries({pack, scorer, solverRequest, limits = {}}) {
  const {pattern_model: model} = scorer.baseline;
  const bolt = pack.display.objects[pack.weaponId].categoryId === 'sniperRifle' && pack.weapon.fireControl.sdkTiming.chamberTime > 0;
  if (bolt || model === 'single-trigger-multiplier-v2') throw Error('All-Round leaves out bolt actions and the bow. Use Low Recoil.');
  const base = model === 'ads-chart-sideways-v3' ? 'AKM' : 'own';
  const {alternates, ...request} = solverRequest;
  return ALL_ROUND_LEVELS[base].flatMap(level => [MOVE_GOAL, null].map(moveGoal => {
    const own = {...QUICK_SWAY, ...limits, ...(moveGoal && {adsSpeed: Math.max(moveGoal, limits.adsSpeed ?? 0)}), snapPace: ANY_PACE};
    const recoilMax = 100 * level ** 2 / (base === 'AKM' ? scorer.solverPlan.normalizer : 1);
    return {base, level, moveGoal, recoilMax, limits: own, request: {...request, stat_limits: own, recoil_max: recoilMax, max_only: true,
      quick: {stat: 'snapPace', precision: TRADE_PRECISION, pairs: true, trade: true}}};
  }));
}

/** Did this solve prove that no build fits, rather than run out of time? */
export const provenEmpty = out => !out.results.length && out.quick?.none_below * ALL_ROUND_PRECISION >= ANY_PACE * (1 - 1e-9);

/** The steadiest build whose trade is within ALL_ROUND_PRECISION of the best, or the best trade at or under the steady level
 * if one is that good. `row`: the certified best trade. `solve(change)`: the same request with `change`. Returns {row, proven};
 * `proven`: no build steadier by over 1% trades that well (or it is under the steady level). */
export async function steadiest({row, base, level, recoilMax, solve}) {
  const goal = r => Math.sqrt(r.loss) * r.detailedValues.snapPace, felt = r => level * Math.sqrt(r.loss / recoilMax);
  const most = goal(row) * ALL_ROUND_PRECISION / TRADE_PRECISION, floor = STEADY_LEVELS[base];
  const under = (cap, precision) => solve({recoil_max: recoilMax * (cap / level) ** 2, quick: {stat: 'snapPace', precision, pairs: true, trade: true}});
  let none = 0; // no build at or under this felt recoil trades that well
  while (felt(row) > floor && none < felt(row) * 0.99) {
    const cap = none ? Math.max((none + felt(row)) / 2, none * 1.005) : floor;
    let decided = false;
    for (const precision of [TRADE_PRECISION, 1.001]) {
      const out = await under(cap, precision), [found] = out.results;
      if (found && goal(found) <= most) [row, decided] = [found, true];
      else if (provenEmpty(out) || found?.status === 'certified' && !out.stopped && goal(found) / precision > most) [none, decided] = [cap, true];
      if (out.stopped) return {row, proven: felt(row) <= floor};
      if (decided) break;
    }
    if (!decided) return {row, proven: false};
  }
  return {row, proven: true};
}
