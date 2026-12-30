// Lowest Recoil's perceived recoil score (docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md):
//
//   S = w_p·(P/P_n)² + w_s·(Sh²/Sh_n²) + w_k·(K²/K_ref²),   K = kick·F,   loss = 100·S(build)/S(stock)
//
// P is the pattern measure: in the chart pattern with recovery between shots and the steady upward kick (`steadyClimb`); Sh² the two ADS camera-shake amplitudes squared and summed, K² = kickScore·0.04 the kick in
// units squared, and F the kick fade: kick left over when the next shot
// fires, relative to the stock fire rate (`kickFade`; user, 2026-12-25). The reference scale is the stock AKM (Operations), frozen here. P_n is the reference pattern for the chart pattern model and the weapon's own stock pattern otherwise
// (trigger and legacy patterns are on other scales); Sh_n² is the reference shake, or the weapon's own stock shake in
// the multiplier form when it has no ADS shake amplitude.
// The operation order is part of the contract: the Rust solver (scorer.rs) repeats it bit for bit.
// Dual-host: no Node-only APIs.

// `kick2`: without the steady upward kick, which a chart pattern counts as climb; `kick2All`: with it, for every other pattern.
export const PERCEIVED_REFERENCE = Object.freeze({pattern: 56.150365961590566, shake2: 0.7274450000000001, kick2: 3.2576000000000005, kick2All: 4.0001});
// `kickScore` is (2·H/0.2)² + (V/0.2)²; times 0.2² it is (2·H)² + V² in units².
export const KICK_TO_UNITS2 = 0.04;

// How fast kick fades, in e-folds per fade time (`kickFadeSeconds`). Fitted to in-game comparisons at different fire rates
// (docs/optimization/recoil_generator.md#kick-fade-2026-12-25).
export const KICK_FADE_RATE = 5;

/** The kick's scale for a build whose 20 shots take `stringMs`: about exp(-KICK_FADE_RATE·Δt/fade), Δt the time per shot
 * over stock. 1 at the stock fire rate, without a firing schedule or without fade times. Nonincreasing in `stringMs`, which
 * the Rust bounds rely on. Basic operations only, so Rust repeats it bit for bit. `fadeMs`: 19 fade times. */
export function kickFade(stringMs, {stockStringMs, fadeMs}) {
  if (!(stringMs > 0) || !(fadeMs > 0)) return 1;
  let left = Math.max(0, 1 - KICK_FADE_RATE * (stringMs - stockStringMs) / fadeMs / 1024);
  for (let i = 0; i < 10; i++) left *= left;
  return left;
}

/** The kick term of S before its weight, from `kickScore` and the reference kick. Nondecreasing, which the Rust bounds rely on. */
export function kickTerm(kick, reference) {
  return kick * KICK_TO_UNITS2 / reference;
}

/** S of components `c = {pattern, shake2, kick}` (kick: `kickScore`; `string_ms`: first to 20th shot, 0 without a firing
 * schedule); `scale = {patternScale, shakeScale, kickReference}`, and `stockStringMs`, `fadeMs` for `kickFade`. */
export function perceivedSum(c, weights, scale) {
  let sum = 0;
  if (weights.pattern !== 0 && scale.patternScale !== 0) {
    const ratio = c.pattern / scale.patternScale;
    sum += weights.pattern * (ratio * ratio);
  }
  if (weights.camera !== 0 && scale.shakeScale !== 0) sum += weights.camera * (c.shake2 / scale.shakeScale);
  if (weights.kick !== 0) {
    const fade = kickFade(c.string_ms, scale);
    sum += weights.kick * kickTerm(c.kick * (fade * fade), scale.kickReference);
  }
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
