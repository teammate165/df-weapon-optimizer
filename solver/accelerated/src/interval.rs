//! Interval arithmetic for sound bounds (spec §4: round-to-nearest results widened outward; the rounding mode
//! never changes).
//!
//! Two kinds of enclosure are used:
//! - `Iv` ops on the native float operations themselves. Every IEEE basic operation rounds monotonically, so
//!   applying the same operation to interval endpoints encloses the float result for any operands inside the
//!   intervals. These need no widening.
//! - `Sum` / `Prod` accumulators for order-free folds (a bucket's running sum or product over items whose
//!   order is unknown). They hold the real-arithmetic range, rounded outward, plus the magnitude sum and the
//!   operation count, and widen once by the classic bound |fl(Σ) − Σ| ≤ n·u·Σ|x| (here 2u per operation).

pub const EPS: f64 = f64::EPSILON; // 2^-52 = 2u

#[inline]
pub fn down(x: f64) -> f64 {
    if x.is_nan() { f64::NEG_INFINITY } else { x.next_down() }
}

#[inline]
pub fn up(x: f64) -> f64 {
    if x.is_nan() { f64::INFINITY } else { x.next_up() }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Iv {
    pub lo: f64,
    pub hi: f64,
}

impl Iv {
    pub const fn point(x: f64) -> Iv {
        Iv { lo: x, hi: x }
    }
    pub fn new(lo: f64, hi: f64) -> Iv {
        Iv { lo, hi }
    }
    pub fn hull(self, o: Iv) -> Iv {
        Iv { lo: self.lo.min(o.lo), hi: self.hi.max(o.hi) }
    }
    /// fl(a + b) for a in self, b in o.
    pub fn add(self, o: Iv) -> Iv {
        Iv { lo: self.lo + o.lo, hi: self.hi + o.hi }
    }
    /// fl(a - b).
    pub fn sub(self, o: Iv) -> Iv {
        Iv { lo: self.lo - o.hi, hi: self.hi - o.lo }
    }
    /// fl(a * b): extremes of the endpoint products (rounding is monotone in each operand for a fixed sign).
    pub fn mul(self, o: Iv) -> Iv {
        let p = [self.lo * o.lo, self.lo * o.hi, self.hi * o.lo, self.hi * o.hi];
        if p.iter().any(|x| x.is_nan()) {
            return Iv { lo: f64::NEG_INFINITY, hi: f64::INFINITY };
        }
        Iv { lo: p.iter().copied().fold(f64::INFINITY, f64::min), hi: p.iter().copied().fold(f64::NEG_INFINITY, f64::max) }
    }
    /// fl(a / d) for a fixed positive divisor.
    pub fn div_pos(self, d: f64) -> Iv {
        Iv { lo: self.lo / d, hi: self.hi / d }
    }
    /// The smallest |x| over the interval.
    pub fn min_abs(self) -> f64 {
        if self.lo <= 0.0 && self.hi >= 0.0 { 0.0 } else { self.lo.abs().min(self.hi.abs()) }
    }
    pub fn contains(self, x: f64) -> bool {
        self.lo <= x && x <= self.hi
    }
}

/// `a + b` rounded down. A zero addend makes the float sum exact, so no rounding is needed; rounding it anyway
/// turns 0 + 0 into the subnormal -5e-324, and arithmetic on subnormals is very slow on some cores (about 30x on
/// this machine's E-cores; `docs/optimization/accelerated_cpu_speed.md`, "Gap B").
#[inline]
fn add_down(a: f64, b: f64) -> f64 {
    if b == 0.0 { a } else if a == 0.0 { b } else { down(a + b) }
}

/// `a + b` rounded up; exact (unrounded) when an addend is zero, as in `add_down`.
#[inline]
fn add_up(a: f64, b: f64) -> f64 {
    if b == 0.0 { a } else if a == 0.0 { b } else { up(a + b) }
}

/// Order-free sum of terms: real range [lo, hi] rounded outward, Σ|term| bound and term count.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sum {
    pub lo: f64,
    pub hi: f64,
    pub mag: f64,
    pub n: u32,
}

impl Default for Sum {
    fn default() -> Self {
        Sum { lo: 0.0, hi: 0.0, mag: 0.0, n: 0 }
    }
}

impl Sum {
    /// One term whose value lies in [lo, hi].
    pub fn term(lo: f64, hi: f64) -> Sum {
        Sum { lo, hi, mag: lo.abs().max(hi.abs()), n: 1 }
    }
    pub fn add(&self, o: &Sum) -> Sum {
        Sum { lo: add_down(self.lo, o.lo), hi: add_up(self.hi, o.hi), mag: add_up(self.mag, o.mag), n: self.n + o.n }
    }
    /// A term range that may or may not be present (the hull with "absent", contributing 0 and no operation).
    pub fn hull(&self, o: &Sum) -> Sum {
        Sum { lo: self.lo.min(o.lo), hi: self.hi.max(o.hi), mag: self.mag.max(o.mag), n: self.n.max(o.n) }
    }
    pub fn is_zero(&self) -> bool {
        self.n == 0
    }
    /// The range of the float running sum (starting at +0) of the terms in any order.
    pub fn widen(&self) -> Iv {
        if self.n == 0 {
            return Iv::point(0.0);
        }
        let w = up(up(self.n as f64 * EPS) * self.mag);
        Iv { lo: down(self.lo - w), hi: up(self.hi + w) }
    }
}

/// Order-free product of positive factors starting at 1: real range rounded outward and factor count.
/// A nonpositive or nonfinite factor makes the product unbounded (sound, never tight).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Prod {
    pub lo: f64,
    pub hi: f64,
    pub n: u32,
}

impl Default for Prod {
    fn default() -> Self {
        Prod { lo: 1.0, hi: 1.0, n: 0 }
    }
}

impl Prod {
    pub fn factor(lo: f64, hi: f64) -> Prod {
        if !(lo > 0.0 && hi.is_finite()) {
            return Prod { lo: f64::NEG_INFINITY, hi: f64::INFINITY, n: 1 };
        }
        Prod { lo, hi, n: 1 }
    }
    pub fn mul(&self, o: &Prod) -> Prod {
        if !(self.lo > 0.0 && o.lo > 0.0) {
            return Prod { lo: f64::NEG_INFINITY, hi: f64::INFINITY, n: self.n + o.n };
        }
        Prod { lo: down(self.lo * o.lo), hi: up(self.hi * o.hi), n: self.n + o.n }
    }
    pub fn hull(&self, o: &Prod) -> Prod {
        Prod { lo: self.lo.min(o.lo), hi: self.hi.max(o.hi), n: self.n.max(o.n) }
    }
    /// Range of the float running product in any order: relative error at most (1 + u)^n − 1 ≤ 2nu here.
    pub fn widen(&self) -> Iv {
        if self.n == 0 {
            return Iv::point(1.0);
        }
        if !(self.lo > 0.0) {
            return Iv { lo: f64::NEG_INFINITY, hi: f64::INFINITY };
        }
        let r = up(self.n as f64 * EPS);
        Iv { lo: down(self.lo * down(1.0 - r)), hi: up(self.hi * up(1.0 + r)) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sum_widening_covers_every_order() {
        let terms = [0.1, -0.32, 0.16, 1e-3, 0.0700000001, -0.05, 0.3];
        let mut acc = Sum::default();
        for &t in &terms {
            acc = acc.add(&Sum::term(t, t));
        }
        let range = acc.widen();
        // All rotations and the reverse order.
        for k in 0..terms.len() {
            let mut s = 0.0;
            for i in 0..terms.len() {
                s += terms[(i + k) % terms.len()];
            }
            assert!(range.contains(s));
            let mut r = 0.0;
            for i in (0..terms.len()).rev() {
                r += terms[(i + k) % terms.len()];
            }
            assert!(range.contains(r));
        }
    }

    #[test]
    fn empty_and_zero_sums_stay_exact() {
        // Empty sums and zero terms add exactly: no subnormal drift (slow on E-cores) and no loosening.
        let mut acc = Sum::default();
        for _ in 0..10 {
            acc = acc.add(&Sum::default());
        }
        assert_eq!(acc, Sum::default());
        let zero = Sum::term(0.0, 0.0);
        let x = Sum::term(0.25, 0.75);
        let s = x.add(&zero).add(&Sum::default());
        assert_eq!((s.lo, s.hi, s.mag, s.n), (0.25, 0.75, 0.75, 2));
        for v in [s.lo, s.hi, s.mag, acc.lo, acc.hi, acc.mag] {
            assert!(v == 0.0 || v.is_normal());
        }
        // Nonzero addends still round outward.
        let t = Sum::term(0.1, 0.1).add(&Sum::term(0.2, 0.2));
        assert!(t.lo < 0.1 + 0.2 && t.hi > 0.1 + 0.2);
    }

    #[test]
    fn product_widening_covers_float_product() {
        let f = [0.68, 0.76, 1.04, 0.92, 0.84];
        let mut p = Prod::default();
        let mut x = 1.0;
        for &v in &f {
            p = p.mul(&Prod::factor(v, v));
            x *= v;
        }
        assert!(p.widen().contains(x));
    }
}
