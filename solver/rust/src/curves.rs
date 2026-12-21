//! The calculator's curve evaluator and tuning-slider snap (pinned `curves.mjs`).
use crate::jsmath;
use crate::model::{Control, CurvePoint};

/// Curve value at `t`, or None where the calculator returns null (nonfinite input or no points).
/// Points are pre-sorted by the exporter exactly as the calculator sorts them.
pub fn evaluate(points: &[CurvePoint], t: f64) -> Option<f64> {
    if !t.is_finite() || points.is_empty() {
        return None;
    }
    let first = &points[0];
    let last = &points[points.len() - 1];
    if t <= first.input {
        return Some(first.output);
    }
    if t >= last.input {
        return Some(last.output);
    }
    let n = points.len();
    let r = (0..n - 1).find(|&r| t <= points[r + 1].input)?;
    let i = &points[r];
    let a = &points[r + 1];
    let o = a.input - i.input;
    if o <= 0.0 {
        return Some(i.output);
    }
    let s = (t - i.input) / o;
    if !i.cubic {
        return Some(i.output + (a.output - i.output) * s);
    }
    let c = s * s;
    let l = c * s;
    let u = 2.0 * l - 3.0 * c + 1.0;
    let d = l - 2.0 * c + s;
    let f = -2.0 * l + 3.0 * c;
    let p = l - c;
    let leave = i.leave.unwrap_or(f64::NAN);
    let arrive = a.arrive.unwrap_or(f64::NAN);
    Some(u * i.output + d * o * leave + f * a.output + p * o * arrive)
}

/// `Number(x)` of a curve result: null is 0.
pub fn as_number(value: Option<f64>) -> f64 {
    value.unwrap_or(0.0)
}

/// Slider value actually applied for a requested position (calculator `t`): default when disabled,
/// notch snap for discrete sliders, then clamp to the range.
pub fn tune_value(control: &Control, requested: f64) -> f64 {
    let default = control.default_value;
    if !control.enabled {
        return default;
    }
    let mut a = if requested.is_finite() { requested } else { default };
    if let Some(notch) = control.notch {
        a = default + jsmath::round((a - default) / notch) * notch;
    }
    let lo = control.min.unwrap_or(a);
    let hi = control.max.unwrap_or(a);
    jsmath::min(hi, jsmath::max(lo, a))
}
