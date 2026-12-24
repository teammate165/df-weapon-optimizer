// Lowest Recoil's perceived recoil score (docs/superpowers/specs/2026-12-21-perceived-recoil-score-design.md):
//
//   S = w_p·(P/P_n·R)² + w_s·(Sh²/Sh_n²) + w_k·(K²/K_ref²)·max(1, K/K_knee),   K = kick·F,   loss = 100·S(build)/S(stock)
//
// P is the pattern measure, with recovery between shots in the chart pattern; R how much faster than the reference 20-shot
// time (`stringMs` below) the build fires, never below 1, and 1 without a firing schedule (user, 2026-12-24); Sh² the two ADS camera-shake amplitudes squared and summed, K² = kickScore·0.04 the kick in
// units squared, and F the kick fade: kick left over when the next shot
// fires, relative to the stock fire rate (`kickFade`; user, 2026-12-25). Above the knee (0.5 units) the kick term grows with the 3rd power, so high kick costs more (user,
// 2026-12-24). The reference scale is the stock AKM (Operations), frozen here. P_n is the reference pattern for the chart pattern model and the weapon's own stock pattern otherwise
// (trigger and legacy patterns are on other scales); Sh_n² is the reference shake, or the weapon's own stock shake in
// the multiplier form when it has no ADS shake amplitude.
// The operation order is part of the contract: the Rust solver (scorer.rs) repeats it bit for bit.
// Dual-host: no Node-only APIs.

export const PERCEIVED_REFERENCE = Object.freeze({pattern: 28.30644688687803, shake2: 0.7274450000000001, kick2: 1.6769});
// `kickScore` is (H/0.2)² + (V/0.2)²; times 0.2² it is H² + V² in units².
export const KICK_TO_UNITS2 = 0.04;
// The kick, squared, above which its term steepens: 0.5 units.
export const KICK2_KNEE = 0.25;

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

/** The kick term of S before its weight, from `kickScore`. Nondecreasing, which the Rust bounds rely on. */
export function kickTerm(kick) {
  const kick2 = kick * KICK_TO_UNITS2, term = kick2 / PERCEIVED_REFERENCE.kick2;
  return kick2 > KICK2_KNEE ? term * Math.sqrt(kick2 / KICK2_KNEE) : term;
}

/** S of components `c = {pattern, shake2, kick}` (kick: `kickScore`; `string_ms`: first to 20th shot, 0 without a firing
 * schedule); `scale = {patternScale, shakeScale, stringMs}` (`stringMs`: the stock weapon's `string_ms`,
 * or 19 push times if shorter; only a faster string raises the pattern term, slower fire recovers within `pattern`), and
 * `stockStringMs`, `fadeMs` for `kickFade`. */
export function perceivedSum(c, weights, scale) {
  let sum = 0;
  if (weights.pattern !== 0 && scale.patternScale !== 0) {
    const ratio = c.pattern / scale.patternScale * (c.string_ms > 0 ? Math.max(1, scale.stringMs / c.string_ms) : 1);
    sum += weights.pattern * (ratio * ratio);
  }
  if (weights.camera !== 0 && scale.shakeScale !== 0) sum += weights.camera * (c.shake2 / scale.shakeScale);
  if (weights.kick !== 0) {
    const fade = kickFade(c.string_ms, scale);
    sum += weights.kick * kickTerm(c.kick * (fade * fade));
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
