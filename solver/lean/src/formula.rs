//! The felt-recoil formula, written once. The scorer runs it on floats, in the JavaScript calculator's operation order (bit for
//! bit; no FMA); the bounds run it on ranges and on sums of products (`Num`).
use crate::interval::Iv;
use crate::jsmath;
use crate::model::{KickAxes, KickPair, Perceived};

pub trait Num: Clone {
    fn plus(&self, o: &Self) -> Self;
    fn times(&self, o: &Self) -> Self;
    fn shift(&self, c: f64) -> Self;
    fn scale(&self, c: f64) -> Self;
    fn over(&self, c: f64) -> Self;
    fn square(&self) -> Self { self.times(self) }
}

impl Num for f64 {
    fn plus(&self, o: &f64) -> f64 { self + o }
    fn times(&self, o: &f64) -> f64 { self * o }
    fn shift(&self, c: f64) -> f64 { self + c }
    fn scale(&self, c: f64) -> f64 { c * self }
    fn over(&self, c: f64) -> f64 { self / c }
}

/// Each step encloses the scorer's float result: rounding is monotone.
impl Num for Iv {
    fn plus(&self, o: &Iv) -> Iv { self.add(*o) }
    fn times(&self, o: &Iv) -> Iv { self.mul(*o) }
    fn shift(&self, c: f64) -> Iv { self.add(Iv::point(c)) }
    fn scale(&self, c: f64) -> Iv { Iv::point(c).mul(*self) }
    fn over(&self, c: f64) -> Iv { self.div_pos(c) }
    fn square(&self) -> Iv {
        let (a, z) = (self.min_abs(), self.lo.abs().max(self.hi.abs()));
        Iv::new(a * a, z * z)
    }
}

/// `tools/kick_score.mjs` `kickScore`. `gains`: `GGunKickH`, `GGunkickH`, `GGunKickV`, `GGunkickV`.
pub fn kick<N: Num>(a: &KickAxes, reference: f64, random: &N, spring: &N, gains: [&N; 4]) -> N {
    let axis = |x: &N, y: &N, c: &KickPair| x.times(y).over(reference).times(&random.scale(c.random).plus(&spring.scale(c.spring)).shift(c.constant));
    axis(gains[0], gains[1], &a.h).square().plus(&axis(gains[2], gains[3], &a.v).square())
}

/// `steadyClimb`: what the steady upward kick adds to a chart pattern. `gains`: `GGunKickV`, `GGunkickV`.
pub fn steady_climb<N: Num>(a: &KickAxes, reference: f64, spring: &N, gains: [&N; 2]) -> N {
    gains[0].times(gains[1]).over(reference).times(&spring.scale(a.v.climb))
}

/// Camera shake squared (`tools/perceived_recoil.mjs` `shakeSquared`). `amp`: the profile's pitch and yaw; None: the multipliers alone.
pub fn shake2<N: Num>(amp: Option<[f64; 2]>, v: &N, h: &N) -> N {
    match amp {
        None => v.square().plus(&h.square()),
        Some([pitch, yaw]) => v.scale(pitch).square().plus(&h.scale(yaw).square()),
    }
}

/// `kickFade`: the kick's scale at this 20-shot time, 1 at stock.
fn kick_fade(string_ms: f64, s: &Perceived) -> f64 {
    if !(string_ms > 0.0) || !(s.fade_ms > 0.0) {
        return 1.0;
    }
    let mut left = jsmath::max(0.0, 1.0 - s.fade_rate * (string_ms - s.stock_string_ms) / s.fade_ms / 1024.0);
    for _ in 0..10 {
        left *= left;
    }
    left
}

/// How much more a pattern counts when its 20 shots take less time than the reference's.
pub fn haste(string_ms: f64, s: &Perceived) -> f64 {
    if string_ms > 0.0 { jsmath::max(1.0, s.string_ms / string_ms) } else { 1.0 }
}

/// The weight of one term.
pub fn weight(weights: &[(String, f64)], key: &str) -> f64 {
    weights.iter().find(|(k, _)| k == key).map_or(0.0, |(_, w)| *w)
}

/// `perceivedSum`: the terms in the order pattern, camera, kick whatever the weights' order; a zero weight (or a zero scale) adds
/// nothing. Never falls as a term rises, and never rises with `string_ms`, so bounds of those bound it.
pub fn felt<N: Num>(zero: N, pattern: &N, shake2: &N, kick: &N, string_ms: f64, weights: &[(String, f64)], s: &Perceived) -> N {
    let mut sum = zero;
    let wp = weight(weights, "pattern");
    if wp != 0.0 && s.pattern_scale != 0.0 {
        sum = sum.plus(&pattern.over(s.pattern_scale).scale(haste(string_ms, s)).square().scale(wp));
    }
    let wc = weight(weights, "camera");
    if wc != 0.0 && s.shake_scale != 0.0 {
        sum = sum.plus(&shake2.over(s.shake_scale).scale(wc));
    }
    let wk = weight(weights, "kick");
    if wk != 0.0 {
        let fade = kick_fade(string_ms, s);
        sum = sum.plus(&kick.scale(fade * fade).scale(s.kick_to_units2).over(s.kick2_ref).scale(wk));
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The kick over ranges: exact on points, and it holds the kick of every point inside, also where a range crosses 0.
    #[test]
    fn kick_ranges_hold_their_points() {
        let mut seed = 12345u64;
        let mut rnd = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 11) as f64 / (1u64 << 53) as f64
        };
        for trial in 0..20000 {
            let constant = if trial % 3 == 0 { rnd() } else { 0.0 };
            let spring = if trial % 7 == 0 { -rnd() } else { rnd() };
            let axes = KickAxes { h: KickPair { random: 4.0 * rnd(), spring, constant, climb: 0.0 }, v: KickPair { random: 2.0 * rnd(), spring: 3.0 * rnd(), constant, climb: 0.0 } };
            let reference = 0.5 + rnd();
            let ranges: [Iv; 6] = std::array::from_fn(|_| { let (x, y) = (2.0 * rnd() - 0.2, 2.0 * rnd() - 0.2); Iv::new(x.min(y), x.max(y)) });
            let x = ranges.map(|r| r.lo + (r.hi - r.lo) * rnd());
            let exact = kick(&axes, reference, &x[0], &x[1], [&x[2], &x[3], &x[4], &x[5]]);
            let over = |r: [Iv; 6]| kick(&axes, reference, &r[0], &r[1], [&r[2], &r[3], &r[4], &r[5]]);
            let (point, range) = (over(x.map(Iv::point)), over(ranges));
            assert_eq!((point.lo.to_bits(), point.hi.to_bits()), (exact.to_bits(), exact.to_bits()));
            assert!(range.lo <= exact && exact <= range.hi, "{range:?} misses {exact}");
        }
    }
}
