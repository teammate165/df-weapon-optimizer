//! Recoil chart simulation: the calculator's trajectory `f`, the 200 ms horizontal speed tiers and the
//! pattern losses (`tools/timed_recoil.mjs`, `tools/horizontal_speed.mjs`, `tools/optimizer_presets.mjs`).
use crate::jsmath;
use crate::model::{Phase, RecoilProfile};

#[derive(Clone, Copy, Debug)]
pub struct Point {
    pub time_ms: f64,
    pub x: f64,
    pub y: f64,
}

struct View<'a> {
    horizontal: &'a [Option<f64>],
    vertical: &'a [Option<f64>],
    horizontal_scale: Option<f64>,
    vertical_scale: Option<f64>,
}

const EMPTY: &[Option<f64>] = &[];

fn view(phase: Option<&Phase>) -> View<'_> {
    View {
        horizontal: phase.and_then(|p| p.horizontal.as_deref()).unwrap_or(EMPTY),
        vertical: phase.and_then(|p| p.vertical.as_deref()).unwrap_or(EMPTY),
        horizontal_scale: phase.and_then(|p| p.horizontal_scale),
        vertical_scale: phase.and_then(|p| p.vertical_scale),
    }
}

fn scale_or_one(x: Option<f64>) -> f64 {
    match x {
        Some(v) if jsmath::truthy(v) => v,
        _ => 1.0,
    }
}

/// `values[r] ?? values.at(-1) ?? 0`.
fn at_or_last(values: &[Option<f64>], index: usize) -> f64 {
    values.get(index).copied().flatten().or_else(|| values.last().copied().flatten()).unwrap_or(0.0)
}

/// Calculator `d`: one axis coefficient and its scale for shot `index`.
fn coefficient(opening: &View, repeat: &View, horizontal: bool, index: usize, opening_count: usize, loop_count: usize) -> (f64, f64) {
    let (o, os) = if horizontal { (opening.horizontal, opening.horizontal_scale) } else { (opening.vertical, opening.vertical_scale) };
    if index < opening_count {
        return (at_or_last(o, index), scale_or_one(os));
    }
    let (c, cs) = if horizontal { (repeat.horizontal, repeat.horizontal_scale) } else { (repeat.vertical, repeat.vertical_scale) };
    if c.is_empty() {
        // `values.at(-1) || 0`
        let last = o.last().copied().flatten().unwrap_or(0.0);
        return (jsmath::or_zero(last), scale_or_one(os));
    }
    (at_or_last(c, (index - opening_count) % loop_count), scale_or_one(cs))
}

/// Per-shot axis coefficients `(hv·hs, vv·vs)` of the calculator's trajectory `f` for a profile.
pub fn shot_coefficients(profile: &RecoilProfile, single: bool, count: usize) -> Vec<(f64, f64)> {
    coefficients(profile, single, profile.r#loop.as_ref(), count)
}

/// The same for a single or burst trigger pull: the single/burst section alone, its last value repeated, no loop.
pub fn trigger_coefficients(profile: &RecoilProfile, count: usize) -> Vec<(f64, f64)> {
    coefficients(profile, true, None, count)
}

fn coefficients(profile: &RecoilProfile, single: bool, repeat: Option<&Phase>, count: usize) -> Vec<(f64, f64)> {
    let continuous = view(profile.continuous.as_ref());
    let active = !continuous.horizontal.is_empty() || !continuous.vertical.is_empty();
    let single_view = view(profile.single.as_ref());
    let opening = if single && profile.single.is_some() {
        single_view
    } else if active {
        continuous
    } else {
        View {
            horizontal: &single_view.horizontal[..single_view.horizontal.len().min(1)],
            vertical: &single_view.vertical[..single_view.vertical.len().min(1)],
            horizontal_scale: single_view.horizontal_scale,
            vertical_scale: single_view.vertical_scale,
        }
    };
    let repeat = view(repeat);
    let opening_count = opening.horizontal.len().max(opening.vertical.len());
    let loop_count = if !repeat.vertical.is_empty() {
        repeat.vertical.len()
    } else if !repeat.horizontal.is_empty() {
        repeat.horizontal.len()
    } else {
        1
    };
    (0..count)
        .map(|index| {
            let (hv, hs) = coefficient(&opening, &repeat, true, index, opening_count, loop_count);
            let (vv, vs) = coefficient(&opening, &repeat, false, index, opening_count, loop_count);
            (hv * hs, vv * vs)
        })
        .collect()
}

/// Calculator `f(profile, H, V, single, count)`: cumulative post-shot chart points, rounded to 5 decimals.
pub fn trajectory(profile: &RecoilProfile, h: f64, v: f64, single: bool, count: usize) -> Vec<(f64, f64)> {
    accumulate(shot_coefficients(profile, single, count), h, v)
}

/// `tools/timed_recoil.mjs` `recoveryFactor`: the share of the aim offset left when the next shot fires, in [0, 1].
pub fn recovery_factor(gap_ms: f64, ease_ms: f64, delay_ms: f64, [frequency, damping]: [f64; 2]) -> f64 {
    let rest = gap_ms - ease_ms - delay_ms;
    if !(rest > 0.0) {
        return 1.0;
    }
    let h = 2.0 * std::f64::consts::PI * frequency * rest / 1000.0 / 16384.0;
    let mut a = 1.0 - h * h / 2.0 + damping * h * h * h / 3.0;
    let mut b = h - damping * h * h + (4.0 * damping * damping - 1.0) * h * h * h / 6.0;
    for _ in 0..14 {
        (a, b) = (a * a - b * b, 2.0 * a * b - 2.0 * damping * b * b);
    }
    jsmath::max(0.0, jsmath::min(1.0, a))
}

/// Per shot, the recovery factors [H, V] applied before it (1 for the first). `gaps`: the time before each shot.
pub fn recovery(profile: &RecoilProfile, model: &crate::model::Model, gaps: &[f64]) -> Vec<[f64; 2]> {
    let Some(ease) = profile.ease_ms else { return vec![[1.0; 2]; gaps.len()] };
    let mut out: Vec<[f64; 2]> = Vec::with_capacity(gaps.len());
    for (i, &gap) in gaps.iter().enumerate() {
        out.push(match i {
            0 => [1.0; 2],
            _ if i > 1 && gap == gaps[i - 1] => out[i - 1],
            _ => model.recovery.map(|spring| recovery_factor(gap, ease, model.recovery_delay_ms, spring)),
        });
    }
    out
}

/// `trajectory` with recovery between shots (`recoveredPoints`); the same bits where every factor is 1.
pub fn recovered_trajectory(profile: &RecoilProfile, h: f64, v: f64, single: bool, factors: &[[f64; 2]]) -> Vec<(f64, f64)> {
    let (mut p, mut m) = (0.0, 0.0);
    shot_coefficients(profile, single, factors.len())
        .into_iter()
        .zip(factors)
        .map(|((ch, cv), [rh, rv])| {
            p = p * rh + ch * h / 10.0;
            m = m * rv - cv * v / 10.0;
            (jsmath::round_to(p, 1e5), jsmath::round_to(m, 1e5))
        })
        .collect()
}

/// The trace of one single or burst trigger pull (`createTriggerPattern`), rounded the same way.
pub fn trigger_trajectory(profile: &RecoilProfile, h: f64, v: f64, count: usize) -> Vec<(f64, f64)> {
    accumulate(trigger_coefficients(profile, count), h, v)
}

fn accumulate(coefficients: Vec<(f64, f64)>, h: f64, v: f64) -> Vec<(f64, f64)> {
    let mut p = 0.0;
    let mut m = 0.0;
    coefficients
        .into_iter()
        .map(|(ch, cv)| {
            p += ch * h / 10.0;
            m -= cv * v / 10.0;
            (jsmath::round_to(p, 1e5), jsmath::round_to(m, 1e5))
        })
        .collect()
}

/// `fastestHorizontalSpeed(points, 200)`: the largest net horizontal speed over any 200 ms window.
pub fn fastest_horizontal_speed(points: &[Point]) -> Result<f64, String> {
    let window = 200.0;
    if points.len() < 2 {
        return Err("Invalid horizontal speed window".into());
    }
    for (i, p) in points.iter().enumerate() {
        if !p.x.is_finite() || !p.time_ms.is_finite() || (i > 0 && p.time_ms <= points[i - 1].time_ms) {
            return Err("Invalid horizontal speed trajectory".into());
        }
    }
    let count = points.len();
    let first = points[0].time_ms;
    let last = points[count - 1].time_ms - window;
    if last < first {
        return Err("Trajectory shorter than horizontal speed window".into());
    }
    let position = |time: f64, index: usize| {
        let a = &points[index];
        let b = &points[index + 1];
        a.x + (b.x - a.x) * (time - a.time_ms) / (b.time_ms - a.time_ms)
    };
    let (mut unshifted, mut shifted, mut left, mut right) = (0usize, 0usize, 0usize, 0usize);
    let mut speed = -1.0;
    while unshifted < count || shifted < count {
        let a = if unshifted < count { points[unshifted].time_ms } else { f64::INFINITY };
        let b = if shifted < count { points[shifted].time_ms - window } else { f64::INFINITY };
        let start = jsmath::or_zero(jsmath::min(a, b));
        if start > last {
            break;
        }
        if a == start {
            unshifted += 1;
        }
        if b == start {
            shifted += 1;
        }
        if start < first {
            continue;
        }
        let end = start + window;
        while left < count - 2 && points[left + 1].time_ms <= start {
            left += 1;
        }
        while right < count - 2 && points[right + 1].time_ms <= end {
            right += 1;
        }
        let value = (position(end, right) - position(start, left)).abs() / (window / 1000.0);
        if value > speed {
            speed = value;
        }
    }
    Ok(speed)
}

/// `horizontalSpeedMultiplier`.
pub fn speed_multiplier(speed: f64) -> Result<f64, String> {
    if !speed.is_finite() || speed < 0.0 {
        return Err("Invalid horizontal speed".into());
    }
    Ok(if speed > 5.0 { 10.0 } else if speed > 4.0 { 6.0 } else if speed > 3.0 { 4.0 } else { 1.0 })
}
