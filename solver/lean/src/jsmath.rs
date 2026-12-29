//! JavaScript (V8) number semantics needed for bit-exact scoring (spec §4).
//! Only IEEE basic operations and `sqrt` are used; Rust never contracts `a*b+c` into FMA.

/// `Math.round`: ties toward +∞, computed as V8 does (`c = ceil(x); if c - 0.5 > x { c - 1 }`).
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let c = x.ceil();
    if c - 0.5 > x { c - 1.0 } else { c }
}

/// `Math.max(a, b)`: NaN propagates, and +0 is larger than -0.
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_positive() { a } else { b };
    }
    if a > b { a } else { b }
}

/// `Math.min(a, b)`: NaN propagates, and -0 is smaller than +0.
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() { a } else { b };
    }
    if a < b { a } else { b }
}

/// `Math.max(...values)` (an empty list gives -∞).
pub fn max_of(values: impl IntoIterator<Item = f64>) -> f64 {
    values.into_iter().fold(f64::NEG_INFINITY, max)
}

/// `Math.min(...values)` (an empty list gives +∞).
pub fn min_of(values: impl IntoIterator<Item = f64>) -> f64 {
    values.into_iter().fold(f64::INFINITY, min)
}

/// `Math.fround`.
pub fn fround(x: f64) -> f64 {
    (x as f32) as f64
}

/// `Number(x) || 0`: NaN and both zeros become +0.
pub fn or_zero(x: f64) -> f64 {
    if x.is_nan() || x == 0.0 { 0.0 } else { x }
}

/// Truthiness of a number.
pub fn truthy(x: f64) -> bool {
    !(x.is_nan() || x == 0.0)
}

/// V8's two-argument `Math.hypot`: `sqrt(1 + r*r) * max` (identical to `deterministicHypot`).
pub fn hypot(x: f64, y: f64) -> f64 {
    let a = x.abs();
    let b = y.abs();
    if a == f64::INFINITY || b == f64::INFINITY {
        return f64::INFINITY;
    }
    let m = max(a, b);
    if m == 0.0 || m.is_nan() {
        return m;
    }
    let r = min(a, b) / m;
    (1.0 + r * r).sqrt() * m
}

/// The calculator's display rounding `b(e, t)`: `Math.round((e + 2**-52) * 10**t) / 10**t`, 0 when nonfinite.
pub fn round_to(x: f64, scale: f64) -> f64 {
    if !x.is_finite() {
        return 0.0;
    }
    round((x + f64::EPSILON) * scale) / scale
}


/// JavaScript `String(number)` for the finite values a key can hold.
pub fn js_number(x: f64) -> String {
    if x == 0.0 {
        return "0".into();
    }
    if !x.is_finite() {
        return if x.is_nan() { "NaN".into() } else if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let a = x.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{x}");
    }
    // Exponent form: shortest round-trip digits, `d.ddde±n`.
    let s = format!("{x:e}");
    let (mantissa, exponent) = s.split_once('e').unwrap();
    let e: i32 = exponent.parse().unwrap();
    format!("{mantissa}e{}{}", if e >= 0 { "+" } else { "-" }, e.abs())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_matches_js() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-2.7), -3.0);
        assert_eq!(round(0.49999999999999994), 0.0);
        assert!(round(-0.3).is_sign_negative());
        assert!(round(0.3).is_sign_positive());
    }

    #[test]
    fn zero_ordering_matches_js() {
        assert!(max(-0.0, 0.0).is_sign_positive());
        assert!(min(0.0, -0.0).is_sign_negative());
        assert!(max(f64::NAN, 1.0).is_nan());
    }
}
