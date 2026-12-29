//! The felt-recoil formula, written once. The scorer runs it on floats, in the JavaScript calculator's operation order (bit for
//! bit; no FMA); the bounds run it on ranges and on sums of products (`Num`).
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

/// `tools/kick_score.mjs` `kickScore`. `gains`: `GGunKickH`, `GGunkickH`, `GGunKickV`, `GGunkickV`.
pub fn kick<N: Num>(a: &KickAxes, reference: f64, random: &N, spring: &N, gains: [&N; 4]) -> N {
    let axis = |x: &N, y: &N, c: &KickPair| x.times(y).over(reference).times(&random.scale(c.random).plus(&spring.scale(c.spring)).shift(c.constant));
    axis(gains[0], gains[1], &a.h).square().plus(&axis(gains[2], gains[3], &a.v).square())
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
        let slow = if string_ms > 0.0 { jsmath::max(1.0, s.string_ms / string_ms) } else { 1.0 };
        sum = sum.plus(&pattern.over(s.pattern_scale).scale(slow).square().scale(wp));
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
