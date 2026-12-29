//! Lower bounds of the recoil pattern over ranges of the two axis scales H and V.
use crate::chart;
use crate::interval::{down, up, Iv, EPS};
use crate::jsmath;

/// A lower bound of V8's `hypot(x, y)` over |x| ≥ a ≥ 0, |y| ≥ b ≥ 0. The exact hypot is monotone; the float
/// formula `sqrt(1 + r*r) * max` is within 6 ulps of it, so the result is shrunk by 16 ulps.
pub fn hypot_lower(a: f64, b: f64) -> f64 {
    if !(a >= 0.0 && b >= 0.0) {
        return 0.0;
    }
    let h = jsmath::hypot(a, b);
    if !h.is_finite() {
        return h;
    }
    down(h * (1.0 - 16.0 * EPS))
}

/// Lower bound of the trigger pattern `TRIGGER_SIDEWAYS_WEIGHT · mx + my - ny` (`scorer::components`) for H in `h`, V in `v`: mx = max(0, max|x_i|),
/// my = max(0, max y_i), ny = min(0, min y_i) over the first `shots` chart points. Each point is a running float sum of
/// terms fl(fl(c·H)/10) (resp. -fl(fl(c·V)/10)) rounded to 5 decimals: monotone in H (resp. V) term by term, so the sums
/// at the interval ends, in the trajectory's own order, enclose every point. Float `+`/`-` are monotone, so the
/// formula on the enclosures' near ends, in the scorer's order, is at most the exact value.
pub fn trigger_pattern_lower(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, shots: usize) -> f64 {
    if !(h.lo.is_finite() && h.hi.is_finite() && v.lo.is_finite() && v.hi.is_finite()) {
        return f64::NEG_INFINITY;
    }
    let (mut p_lo, mut p_hi, mut m_lo, mut m_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut mx, mut my, mut ny) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY);
    for (ch, cv) in chart::trigger_coefficients(profile, shots) {
        let (a, b) = (ch * h.lo / 10.0, ch * h.hi / 10.0);
        p_lo += a.min(b);
        p_hi += a.max(b);
        let (c, d) = (cv * v.lo / 10.0, cv * v.hi / 10.0);
        m_lo -= c.max(d);
        m_hi -= c.min(d);
        let x = Iv::new(jsmath::round_to(p_lo, 1e5), jsmath::round_to(p_hi, 1e5));
        mx = mx.max(x.min_abs());
        my = my.max(jsmath::round_to(m_lo, 1e5));
        ny = ny.min(jsmath::round_to(m_hi, 1e5));
    }
    if mx == f64::NEG_INFINITY {
        return f64::NEG_INFINITY;
    }
    // The scorer: jsmath::max(0, max) and jsmath::min(0, min), then W·(mx·m_h) + my·m_v − ny·m_v in its order. Each
    // product of a non-negative lower value with m ≥ 0 is monotone (pruning_proofs.md, random recoil).
    let [mh, mv] = profile.random;
    chart::TRIGGER_SIDEWAYS_WEIGHT * (jsmath::max(0.0, mx) * mh) + jsmath::max(0.0, my) * mv - jsmath::min(0.0, ny) * mv
}

/// Smallest and largest x·r for x in [lo, hi], r in `r` (0 ≤ r ≤ 1): float products are monotone, so the ends enclose them.
fn recovered(lo: f64, hi: f64, r: Iv) -> (f64, f64) {
    ((lo * r.lo).min(lo * r.hi), (hi * r.lo).max(hi * r.hi))
}

/// Lower bound of the chart pattern loss `vertical + SIDEWAYS_WEIGHT · horizontal` for H in `h`, V in `v`, with each shot's
/// recovery factors [H, V] in `factors`.
pub fn pattern_lower(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, factors: &[[Iv; 2]]) -> f64 {
    let coefficients = chart::shot_coefficients(profile, single, 20);
    let (mut p_lo, mut p_hi, mut m_lo, mut m_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut y_max_lo, mut y_min_hi) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut horizontal = 0.0f64;
    for (&(ch, cv), &[rh, rv]) in coefficients.iter().zip(factors) {
        (p_lo, p_hi) = recovered(p_lo, p_hi, rh);
        (m_lo, m_hi) = recovered(m_lo, m_hi, rv);
        // t(h) = fl(fl(c·h) / 10) is monotone in h; the running sums are monotone in both operands.
        let (a, b) = (ch * h.lo / 10.0, ch * h.hi / 10.0);
        p_lo += a.min(b);
        p_hi += a.max(b);
        let (c, d) = (cv * v.lo / 10.0, cv * v.hi / 10.0);
        m_lo -= c.max(d);
        m_hi -= c.min(d);
        let x = Iv::new(jsmath::round_to(p_lo, 1e5), jsmath::round_to(p_hi, 1e5));
        let y = Iv::new(jsmath::round_to(m_lo, 1e5), jsmath::round_to(m_hi, 1e5));
        horizontal = horizontal.max(x.min_abs());
        y_max_lo = y_max_lo.max(y.lo);
        y_min_hi = y_min_hi.min(y.hi);
    }
    let vertical = (y_max_lo - y_min_hi).max(0.0);
    // The scorer's `vertical·m_v + SIDEWAYS_WEIGHT·(horizontal·m_h)`, on non-negative lower values: monotone.
    let [mh, mv] = profile.random;
    vertical * mv + chart::SIDEWAYS_WEIGHT * (horizontal * mh) + chart::SIDEWAYS_WEIGHT * (chart::sudden_drop(&coefficients) * jsmath::max(0.0, v.lo) * mv)
}

/// Real interval of x/10 for a float x (division is correctly rounded: within one ulp).
fn tenth(x: f64) -> Iv {
    let q = x / 10.0;
    Iv::new(down(q), up(q))
}

/// Outward real interval sum.
fn add_out(a: Iv, b: Iv) -> Iv {
    Iv::new(down(a.lo + b.lo), up(a.hi + b.hi))
}

/// Outward real interval product.
fn mul_out(a: Iv, b: Iv) -> Iv {
    let p = a.mul(b);
    Iv::new(down(p.lo), up(p.hi))
}

/// Lower bound of the chart pattern from the trajectory's linear structure: shot i's x is
/// round5(fl Σ_k fl(fl(c_k·H)/10)) = H·S_i + e_i with S_i = Σ c_k/10 and |e_i| ≤ m_i (float error of the
/// running sum plus the 5-decimal rounding). With recovery S_i = r_i·S_{i−1} + c_i/10; each r_i ≤ 1 only shrinks the
/// earlier terms' errors and adds one rounding per shot. Tight when H and V are intervals (the per-shot enclosures of
/// `pattern_lower` lose the correlation between shots).
pub fn pattern_lower_affine(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, factors: &[[Iv; 2]]) -> f64 {
    let coefficients = chart::shot_coefficients(profile, single, 20);
    let n = coefficients.len();
    let hmax = h.lo.abs().max(h.hi.abs());
    let vmax = v.lo.abs().max(v.hi.abs());
    if !(hmax.is_finite() && vmax.is_finite()) {
        return f64::NEG_INFINITY;
    }
    let (mut s, mut t) = (Iv::point(0.0), Iv::point(0.0));
    let (mut sa, mut ta) = (0.0f64, 0.0f64);
    let mut ss = Vec::with_capacity(n);
    let mut mx = Vec::with_capacity(n);
    let mut ts = Vec::with_capacity(n);
    let mut my = Vec::with_capacity(n);
    for (i, &(ch, cv)) in coefficients.iter().enumerate() {
        let [rh, rv] = factors[i];
        let shrink = |x: Iv, r: Iv| if r.lo == 1.0 { x } else { mul_out(x, r) };
        s = add_out(shrink(s, rh), tenth(ch));
        t = add_out(shrink(t, rv), tenth(cv));
        sa = up(sa + up(ch.abs() / 10.0));
        ta = up(ta + up(cv.abs() / 10.0));
        // Float error of i+1 terms (two roundings each), i+1 additions and i recovery products, then round5.
        let k = (4 * i + 8) as f64 * EPS;
        let ex = up(up(k * hmax) * sa);
        let ey = up(up(k * vmax) * ta);
        let r5 = |e: f64, mag: f64| up(up(e + 0.5e-5 + EPS) + up(4.0 * EPS * (mag + 1.0)));
        mx.push(r5(ex, up(hmax * sa)));
        my.push(r5(ey, up(vmax * ta)));
        ss.push(s);
        ts.push(t);
    }
    // Horizontal: max_i |x_i|.
    let mut horizontal = 0.0f64;
    for i in 0..n {
        horizontal = horizontal.max(down(mul_out(h, ss[i]).min_abs() - mx[i]));
    }
    // Vertical: y_i = -V·T_i + e_i; the pair (argmin T, argmax T) bounds max y - min y.
    let mid = |x: Iv| 0.5 * x.lo + 0.5 * x.hi;
    let a = (0..n).min_by(|&i, &j| mid(ts[i]).total_cmp(&mid(ts[j]))).unwrap_or(0);
    let b = (0..n).max_by(|&i, &j| mid(ts[i]).total_cmp(&mid(ts[j]))).unwrap_or(0);
    let d = Iv::new(down(ts[b].lo - ts[a].hi), up(ts[b].hi - ts[a].lo));
    let vertical = down(down(mul_out(v, d).lo - my[a]) - my[b]).max(0.0);
    let [mh, mv] = profile.random;
    // The sudden drop is the same product as in the scorer, monotone in V.
    let drop = chart::SIDEWAYS_WEIGHT * (chart::sudden_drop(&coefficients) * jsmath::max(0.0, v.lo) * mv);
    down(down(down(vertical * mv) + down(chart::SIDEWAYS_WEIGHT * down(horizontal * mh))) + drop)
}
