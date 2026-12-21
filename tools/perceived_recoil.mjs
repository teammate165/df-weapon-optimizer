// Lowest Recoil's perceived recoil score (docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md):
//
//   S = w_p·(P/P_n)² + w_s·(Sh²/Sh_n²) + w_k·(K²/K_ref²),   loss = 100·S(build)/S(stock)
//
// P is the pattern measure, Sh² the two ADS camera-shake amplitudes squared and summed, K² = kickScore·0.04 the kick in
// units squared. The reference scale is the stock AKM (Operations), frozen here; the weights read as shares of the score
// on a stock AKM. P_n is the reference pattern for the chart pattern model and the weapon's own stock pattern otherwise
// (trigger and legacy patterns are on other scales); Sh_n² is the reference shake, or the weapon's own stock shake in
// the multiplier form when it has no ADS shake amplitude.
// The operation order is part of the contract: the Accelerated solver (scorer.rs) repeats it bit for bit.
// Dual-host: no Node-only APIs.

export const PERCEIVED_REFERENCE = Object.freeze({pattern: 28.30644688687803, shake2: 0.7274450000000001, kick2: 1.6769});
// `kickScore` is (H/0.2)² + (V/0.2)²; times 0.2² it is H² + V² in units².
export const KICK_TO_UNITS2 = 0.04;

/** S of components `c = {pattern, shake2, kick}` (kick: `kickScore`); `scale = {patternScale, shakeScale}`. */
export function perceivedSum(c, weights, scale) {
  let sum = 0;
  if (weights.pattern !== 0 && scale.patternScale !== 0) {
    const ratio = c.pattern / scale.patternScale;
    sum += weights.pattern * (ratio * ratio);
  }
  if (weights.camera !== 0 && scale.shakeScale !== 0) sum += weights.camera * (c.shake2 / scale.shakeScale);
  if (weights.kick !== 0) sum += weights.kick * ((c.kick * KICK_TO_UNITS2) / PERCEIVED_REFERENCE.kick2);
  return sum;
}

/** Camera shake squared of one state: the ADS recoil row's amplitudes times the shake multipliers (`amplitude`), or
 * the multipliers alone (`multiplier`). `value(target, fallback)` reads the resolved stat. */
export function shakeSquared(pack, references, value, form) {
  const mv = value('GRecoil_VShake', 1), mh = value('GRecoil_HShake', 1);
  if (form === 'multiplier') return mv * mv + mh * mh;
  const shake = pack.handling?.recoilProfiles?.[references.adsRecoilProfileId]?.cameraShake;
  const v = (shake?.pitch?.amplitude ?? 0) * mv, h = (shake?.yaw?.amplitude ?? 0) * mh;
  return v * v + h * h;
}
