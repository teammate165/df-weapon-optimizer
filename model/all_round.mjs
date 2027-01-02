// All-Round (user, 2026-12-27; docs/research/2026-12-27-one-search.md): the best trade of felt recoil for speed, percent for
// percent, so the least felt recoil times pace, under a recoil limit that still lets the eyes stay on the enemy. Speed (user,
// 2026-12-28): `snapPace`, ADS time and movement alike and sprint to fire a little; moving at MOVE_GOAL while aiming if any
// such build fits. Of the builds that trade nearly as well it takes the steadiest (solver/lean/src/trade.rs).
// Host-neutral: no Node APIs.
import {QUICK_SWAY} from './quick_build.mjs?v=32e8e238dc086baa';

// Felt recoil limits, tried in order. Full auto: shares of a stock AKM's (0.38: played builds, tests/play_tests.mjs); burst and single fire, whose patterns only
// compare with the weapon's own: a share of its stock recoil.
export const ALL_ROUND_LEVELS = Object.freeze({AKM: [0.38], own: [0.55]});
// Certified: no build that fits trades over 3% better. The best trade is proven to TRADE_PRECISION; the steadier build may
// give up the rest.
export const ALL_ROUND_PRECISION = 1.03;
const TRADE_PRECISION = 1.01;
// Felt recoil below which speed is not given up for steadiness (user, 2026-12-28: 28% of a stock AKM, 30% since the score of 2026-12-30). `own` is the same
// share of its limit, not played.
export const STEADY_LEVELS = Object.freeze({AKM: 0.30, own: 0.44});
// ADS movement speed, m/s, that gives the third-person strafe with the head bob: no bob at 2.00, full bob at 2.15 (13 recordings,
// M4A1, 2026-12-28; docs/research/2026-12-27-one-search.md).
export const MOVE_GOAL = 2.15;
// Full auto: how far each of the first 20 shots may push the aim up (`upwardJump`) at 600 RPM, a little less on a faster gun: the climb must not outrun
// the player's reaction (user, 2026-12-30: K416, AK-12). A build over it feels bouncy even where little sideways
// recoil and shake keep its felt recoil low (user, 2026-12-30: K437; docs/optimization/recoil_generator.md#upward-limit-2026-12-30).
export const JUMP_LIMIT = 0.78;
// `stringMs`: how long 20 shots take with the locked parts on. The page never adds a fire-rate part that is not locked.
export const jumpLimit = stringMs => JUMP_LIMIT * ((stringMs || 1900) / 1900) ** 0.1;
// `snapPace` of the stock weapon; higher is slower.
export const STOCK_PACE = 100;
// A pace every build beats.
const ANY_PACE = 1000;

/** Operations adds two alternates in the same call (`quick.apart`: `alternates` in trade.rs), or with `auto` (Auto budget) the cheapest
 * build within ALL_ROUND_PRECISION as Max (`quick.cheapest`), then Min and Balanced.
 * Detonation (user, 2026-12-28): Min and Balanced too, by price (`tiers` in trade.rs). Min is
 * at least as fast as the stock weapon.
 * The tries of an All-Round search: [{base, level, moveGoal, recoilMax, limits, request}]. `scorer`: the recoil preset's scorer
 * of this weapon with the default weights; `fixed`: the locked parts. None for bolt actions and the bow, which All-Round leaves out. */
export function allRoundTries({pack, mode, scorer, solverRequest, limits = {}, fixed = [], modules, auto = false}) {
  const {pattern_model: model} = scorer.baseline;
  const bolt = pack.display.objects[pack.weaponId].categoryId === 'sniperRifle' && pack.weapon.fireControl.sdkTiming.chamberTime > 0;
  if (bolt || model === 'single-trigger-multiplier-v2') return [];
  const base = model === 'ads-chart-sideways-v3' ? 'AKM' : 'own';
  const locked = modules.curves.o(pack, fixed.filter(row => !row.keepDefault), mode);
  const jump = base === 'AKM' && {upwardJump: jumpLimit(scorer.raw(locked, {}).string_ms)};
  const {alternates, ...request} = solverRequest;
  return ALL_ROUND_LEVELS[base].flatMap(level => [MOVE_GOAL, null].map(moveGoal => {
    const own = {...QUICK_SWAY, ...jump, ...limits, ...(moveGoal && {adsSpeed: Math.max(moveGoal, limits.adsSpeed ?? 0)}), snapPace: ANY_PACE};
    const recoilMax = 100 * level ** 2 / (base === 'AKM' ? scorer.solverPlan.normalizer : 1);
    return {base, level, moveGoal, recoilMax, limits: own, request: {...request, stat_limits: own, recoil_max: recoilMax, max_only: true,
      quick: {stat: 'snapPace', precision: TRADE_PRECISION, trade: true, ...((mode === 'bd' || auto) && {tiers: STOCK_PACE}), ...(auto ? {cheapest: ALL_ROUND_PRECISION / TRADE_PRECISION} : alternates && {apart: true}),
        steady: {slack: ALL_ROUND_PRECISION / TRADE_PRECISION, floor: recoilMax * (STEADY_LEVELS[base] / level) ** 2}}}};
  }));
}

/** Did this solve prove that no build fits, rather than run out of time? */
export const provenEmpty = out => !out.results.length && out.quick?.none_below * ALL_ROUND_PRECISION >= ANY_PACE * (1 - 1e-9);
