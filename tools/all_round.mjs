// All-Round (user, 2026-12-27; docs/research/2026-12-27-one-search.md): the best trade of felt recoil for speed (`snapPace`:
// ADS time, sprint to fire and ADS movement speed), percent for percent, so the least felt recoil times pace, under a recoil
// limit that still lets the eyes stay on the enemy. Proof of concept, not deployed.
// Host-neutral: no Node APIs.
import {QUICK_SWAY} from './quick_build.mjs';

// Felt recoil limits, tried in order. Full auto: shares of a stock AKM's; burst and single fire, whose patterns only
// compare with the weapon's own: a share of its stock recoil.
export const ALL_ROUND_LEVELS = Object.freeze({AKM: [0.35], own: [0.55]});
// Certified: no build that fits trades over 3% better.
export const ALL_ROUND_PRECISION = 1.03;
// A pace every build beats (100 is stock).
const ANY_PACE = 1000;

/** The tries of an All-Round search: [{base, level, recoilMax, limits, request}]. `scorer`: the recoil preset's scorer
 * of this weapon with the default weights. Throws for bolt actions and the bow, which All-Round leaves out. */
export function allRoundTries({pack, scorer, solverRequest, limits = {}}) {
  const {pattern_model: model} = scorer.baseline;
  const bolt = pack.display.objects[pack.weaponId].categoryId === 'sniperRifle' && pack.weapon.fireControl.sdkTiming.chamberTime > 0;
  if (bolt || model === 'single-trigger-multiplier-v2') throw Error('All-Round leaves out bolt actions and the bow. Use Low Recoil.');
  const base = model === 'ads-chart-sideways-v3' ? 'AKM' : 'own';
  const {alternates, ...request} = solverRequest;
  const own = {...QUICK_SWAY, ...limits, snapPace: ANY_PACE};
  return ALL_ROUND_LEVELS[base].map(level => {
    const recoilMax = 100 * level ** 2 / (base === 'AKM' ? scorer.solverPlan.normalizer : 1);
    return {base, level, recoilMax, limits: own, request: {...request, stat_limits: own, recoil_max: recoilMax, max_only: true,
      quick: {stat: 'snapPace', precision: ALL_ROUND_PRECISION, pairs: true, trade: true}}};
  });
}

/** Did this solve prove that no build fits, rather than run out of time? */
export const provenEmpty = out => !out.results.length && out.quick?.none_below * ALL_ROUND_PRECISION >= ANY_PACE * (1 - 1e-9);
