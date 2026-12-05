//! Gun Stability RMS (`tools/gun_stability.mjs`): the DFTTK impact-model-6 weapon-motion projection, ported for
//! bit-exact values (`kick_rms`, with V8's `exp` from `exp.rs`) and for sound lower bounds over a box of scales
//! (`Unit`).
//!
//! JavaScript semantics kept: `a ?? 1` defaults, `undefined` arithmetic as NaN, `null` as 0 in curve keys,
//! left-to-right evaluation, `x ** 2` as `x * x` (fdlibm `pow` returns `x*x` for y = 2), `Math.min/max` NaN rules,
//! and the seeded stream's 32-bit integer operations.
//!
//! The bound: with the firing schedule fixed, the trajectory is linear in three scale products (vertical:
//! spring·vertical, spring, random·vertical; horizontal: random·horizontal, spring·horizontal). `stepToward` and
//! `draw` are positively homogeneous in their scale, `decay` is linear and the random stream does not depend on the
//! scales, so each shot's value is Σ coefficient·product in real arithmetic. `Unit` holds those coefficients, and a
//! box of products gives each shot an interval whose smallest |value| bounds the RMS from below.
use crate::exp::exp;
use crate::fire;
use crate::fold::State;
use crate::interval::{down, up, Iv};
use crate::jsmath;
use crate::model::Model;
use crate::scorer::Prepared;
use serde_json::Value;
use std::collections::HashMap;

const SHOTS: usize = 20;
const SAMPLES: usize = 64;
const CURVE_STEP_MS: f64 = 2.0;

/// One curve key `[time, value, arrive, leave, interpolation]`.
#[derive(Clone, Debug)]
struct Key {
    time: f64,
    value: f64,
    arrive: f64,
    leave: f64,
    interpolation: String,
}

#[derive(Clone, Copy, Debug, Default)]
struct Range {
    min: Option<f64>,
    max: Option<f64>,
}

impl Range {
    fn lo(&self) -> f64 {
        self.min.unwrap_or(0.0)
    }
    fn hi(&self) -> f64 {
        self.max.unwrap_or(0.0)
    }
}

#[derive(Clone, Debug)]
struct Up {
    sign: f64,
    abs_min: f64,
    abs_max: f64,
    kicks_per_fire: f64,
    blend_out: Option<f64>,
}

#[derive(Clone, Debug)]
struct Side {
    abs_range: Option<Range>,
    kicks_per_fire: f64,
    blend_out: Option<f64>,
}

#[derive(Clone, Debug)]
struct FirstFire {
    curve: String,
    amplitude: f64,
    duration: f64,
    blend_in: Option<f64>,
}

#[derive(Clone, Debug)]
struct RandomKick {
    yaw: Option<Range>,
    pitch: Option<Range>,
    step_yaw: Option<Range>,
    step_pitch: Option<Range>,
    blend_yaw: Option<f64>,
    blend_pitch: Option<f64>,
}

#[derive(Clone, Debug)]
struct Axis {
    spring_up: f64,
    spring_vertical: f64,
    trans_vertical: f64,
    random_yaw: f64,
    random_pitch: f64,
    step_range_yaw: f64,
    step_range_pitch: f64,
    spring_left_right: f64,
    spring_horizontal: f64,
}

/// A parsed `firingKickProfile`.
#[derive(Clone, Debug)]
pub struct KickProfile {
    curves: HashMap<String, Vec<Key>>,
    axis: Axis,
    up: Option<Up>,
    side: Option<Side>,
    translations: Vec<(String, f64)>,
    vertical_scale: f64,
    first_fire: Vec<FirstFire>,
    random_kick: RandomKick,
    gun_kick: f64,
}

/// A JSON number, or None for a missing or null value (`??` treats both alike).
fn opt(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// A number read in arithmetic: missing (undefined) is NaN, null is 0.
fn arith(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(x) => x.as_f64().unwrap_or(f64::NAN),
    }
}

fn range(v: Option<&Value>) -> Option<Range> {
    let v = v.filter(|v| !v.is_null())?;
    Some(Range { min: opt(v.get("min")), max: opt(v.get("max")) })
}

impl KickProfile {
    pub fn parse(v: &Value) -> Result<KickProfile, String> {
        let get = |o: &Value, k: &str| o.get(k).filter(|x| !x.is_null()).cloned();
        let axis_v = get(v, "axisScales").unwrap_or(Value::Object(Default::default()));
        let a = |k: &str| opt(axis_v.get(k)).unwrap_or(1.0);
        let axis = Axis {
            spring_up: a("springUp"),
            spring_vertical: a("springVertical"),
            trans_vertical: a("transVertical"),
            random_yaw: a("randomYaw"),
            random_pitch: a("randomPitch"),
            step_range_yaw: a("stepRangeYaw"),
            step_range_pitch: a("stepRangePitch"),
            spring_left_right: a("springLeftRight"),
            spring_horizontal: a("springHorizontal"),
        };
        let mut curves = HashMap::new();
        if let Some(Value::Object(map)) = get(v, "motionCurves") {
            for (name, keys) in map {
                let Value::Array(keys) = keys else { return Err(format!("motion curve {name} is not a list")) };
                let mut out = Vec::with_capacity(keys.len());
                for k in keys {
                    let Value::Array(k) = k else { return Err(format!("motion curve {name} has a malformed key")) };
                    out.push(Key {
                        time: arith(k.first()),
                        value: arith(k.get(1)),
                        arrive: arith(k.get(2)),
                        leave: arith(k.get(3)),
                        interpolation: k.get(4).and_then(Value::as_str).unwrap_or("").to_string(),
                    });
                }
                curves.insert(name, out);
            }
        }
        let springs = get(v, "springKicks");
        let up = match springs.as_ref().and_then(|s| get(s, "up")) {
            None => None,
            Some(u) => {
                let rand = get(&u, "randValue").ok_or("firing kick spring up without randValue")?;
                let abs = get(&u, "absRange").ok_or("firing kick spring up without absRange")?;
                let m = arith(rand.get("min"));
                Some(Up {
                    sign: if m.is_nan() { f64::NAN } else if m > 0.0 { 1.0 } else if m < 0.0 { -1.0 } else { m },
                    abs_min: arith(abs.get("min")),
                    abs_max: arith(abs.get("max")),
                    kicks_per_fire: arith(u.get("kicksPerFire")),
                    blend_out: opt(u.get("blendOutSeconds")),
                })
            }
        };
        let side = springs.as_ref().and_then(|s| get(s, "leftRight")).map(|s| Side {
            abs_range: range(s.get("absRange")),
            kicks_per_fire: opt(s.get("kicksPerFire")).unwrap_or(1.0),
            blend_out: opt(s.get("blendOutSeconds")),
        });
        let trans = get(v, "gunKickTrans");
        let mut translations = Vec::new();
        if let Some(Value::Array(items)) = trans.as_ref().and_then(|t| get(t, "items")) {
            for item in items {
                let curve = item.get("curve").and_then(Value::as_str).unwrap_or("").to_string();
                translations.push((curve, arith(item.get("scale"))));
            }
        }
        let vertical_scale = trans.as_ref().and_then(|t| opt(t.get("verticalScale"))).unwrap_or(0.0);
        let mut first_fire = Vec::new();
        if let Some(Value::Array(rows)) = get(v, "firstFireKeep").as_ref().and_then(|f| get(f, "rows")) {
            for row in rows {
                first_fire.push(FirstFire {
                    curve: row.get("curve").and_then(Value::as_str).unwrap_or("").to_string(),
                    amplitude: arith(row.get("amplitude")),
                    duration: arith(row.get("duration")),
                    blend_in: opt(row.get("blendIn")),
                });
            }
        }
        // `kickRms` reads randomKick fields on every shot after the first: without it the calculator throws.
        let rk = get(v, "randomKick").ok_or("unsupported: a firing kick profile without randomKick")?;
        let random_kick = RandomKick {
            yaw: range(rk.get("yaw")),
            pitch: range(rk.get("pitch")),
            step_yaw: range(rk.get("stepYaw")),
            step_pitch: range(rk.get("stepPitch")),
            blend_yaw: opt(rk.get("blendOutYawSeconds")),
            blend_pitch: opt(rk.get("blendOutPitchSeconds")),
        };
        let gun_kick = get(v, "intensities").and_then(|i| opt(i.get("gunKick"))).unwrap_or(1.0);
        Ok(KickProfile { curves, axis, up, side, translations, vertical_scale, first_fire, random_kick, gun_kick })
    }

    /// `[...translations, ...firstFire].some(item => !curves[item.curve]?.length)`: such a profile has no value.
    fn missing_curves(&self) -> bool {
        let ok = |c: &str| self.curves.get(c).is_some_and(|k| !k.is_empty());
        !self.translations.iter().all(|(c, _)| ok(c)) || !self.first_fire.iter().all(|f| ok(&f.curve))
    }
}

/// `curveAt(keys, time)`.
fn curve_at(keys: &[Key], time: f64) -> Result<f64, String> {
    let last = keys.last().ok_or("empty motion curve")?;
    if time <= keys[0].time {
        return Ok(keys[0].value);
    }
    if time >= last.time {
        return Ok(last.value);
    }
    let next = keys.iter().position(|k| k.time > time).ok_or("motion curve lookup failed")?;
    if next == 0 {
        return Err("motion curve lookup failed".into());
    }
    let a = &keys[next - 1];
    let b = &keys[next];
    let (start, from, leave) = (a.time, a.value, a.leave);
    let (end, to, arrive) = (b.time, b.value, b.arrive);
    let width = end - start;
    let fraction = (time - start) / width;
    match a.interpolation.as_str() {
        "Constant" => return Ok(from),
        "Linear" => return Ok(from + (to - from) * fraction),
        _ => {}
    }
    let square = fraction * fraction;
    let cube = square * fraction;
    Ok((2.0 * cube - 3.0 * square + 1.0) * from + (cube - 2.0 * square + fraction) * width * leave
        + (-2.0 * cube + 3.0 * square) * to
        + (cube - square) * width * arrive)
}

/// `interpolateSteps(timeMs, sample)`.
fn interpolate_steps(time_ms: f64, sample: &mut dyn FnMut(i64) -> Result<f64, String>) -> Result<f64, String> {
    let index = time_ms / CURVE_STEP_MS;
    let step = index.floor();
    let from = sample(step as i64)?;
    Ok(from + (sample(step as i64 + 1)? - from) * (index - step))
}

/// Every `exp` argument a schedule's Gun Stability run can use: `decay`'s `-3·ms/1000/d` for each interval and
/// each positive blend-out duration of the profile (up, random yaw and pitch, side), and the translation smoothing
/// constant. The exp test checks them bit for bit against V8.
pub fn exp_arguments(p: &KickProfile, intervals: &[f64]) -> Vec<f64> {
    let durations = [p.up.as_ref().and_then(|u| u.blend_out), p.random_kick.blend_yaw, p.random_kick.blend_pitch, p.side.as_ref().and_then(|x| x.blend_out)];
    let mut out = vec![-CURVE_STEP_MS / 80.0];
    for d in durations.into_iter().flatten().filter(|d| *d > 0.0) {
        for &ms in intervals {
            out.push(-3.0 * ms / 1000.0 / d);
        }
    }
    out
}

/// `decay(value, ms, duration)`.
fn decay(value: f64, ms: f64, duration: Option<f64>) -> f64 {
    match duration {
        Some(d) if d > 0.0 => value * exp(-3.0 * ms / 1000.0 / d),
        _ => 0.0,
    }
}

/// The source's seeded stream (`seededRandom`).
struct Stream(u32);

impl Stream {
    fn new(seed: u32) -> Stream {
        Stream(seed)
    }
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B79F5);
        let seed = self.0;
        let mut value = (seed ^ (seed >> 15)).wrapping_mul(seed | 1);
        value ^= value.wrapping_add((value ^ (value >> 7)).wrapping_mul(value | 61));
        (value ^ (value >> 14)) as f64 / 4294967296.0
    }
}

/// `draw(range, scale, random)`.
fn draw(range: Option<Range>, scale: f64, random: &mut Stream) -> f64 {
    let r = range.unwrap_or_default();
    (r.lo() + (r.hi() - r.lo()) * random.next()) * scale
}

/// `stepToward(current, target, range, scale)`.
fn step_toward(current: f64, target: f64, range: Option<Range>, scale: f64) -> f64 {
    let r = range.unwrap_or_default();
    let low = r.lo() * scale;
    let high = r.hi() * scale;
    current + jsmath::min(jsmath::max(low, high), jsmath::max(jsmath::min(low, high), target - current))
}

/// The scales `addGunStability` reads from a build state.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scales {
    pub random: f64,
    pub spring: f64,
    pub horizontal: f64,
    pub vertical: f64,
}

/// `verticalMotion(profile, scales, intervals)`; None when a motion curve is missing.
fn vertical_motion(p: &KickProfile, s: &Scales, intervals: &[f64], first_fire: bool) -> Result<Option<Vec<f64>>, String> {
    if p.missing_curves() {
        return Ok(None);
    }
    let axis = &p.axis;
    let translation_decay = exp(-CURVE_STEP_MS / 80.0);
    let mut translation: Vec<f64> = Vec::new();
    let mut translation_at = |step: i64| -> Result<f64, String> {
        if step < 0 {
            return Err("negative motion step".into());
        }
        let step = step as usize;
        for index in translation.len()..=step {
            let time = index as f64 * CURVE_STEP_MS / 1000.0;
            let mut target = 0.0;
            for (curve, scale) in &p.translations {
                target += scale * curve_at(&p.curves[curve], time)?;
            }
            let last = translation.last().copied().unwrap_or(0.0);
            translation.push(translation_decay * last + (1.0 - translation_decay) * target);
        }
        Ok(translation[step])
    };
    let impulse = match &p.up {
        Some(u) => -0.7 * u.sign * s.spring * s.vertical * axis.spring_up * axis.spring_vertical * (u.abs_min + u.abs_max) / 2.0 * u.kicks_per_fire,
        None => 0.0,
    };
    let blend = p.up.as_ref().and_then(|u| u.blend_out);
    let rows: &[FirstFire] = if first_fire { &p.first_fire } else { &[] };
    let mut elapsed = 0.0;
    let mut residual = 0.0;
    let mut out = Vec::with_capacity(SHOTS);
    let base = translation_at(0)?;
    for index in 0..SHOTS {
        if index > 0 {
            let interval = intervals[index - 1];
            elapsed += interval;
            residual = decay(residual + 0.0909255225219 * impulse, interval, blend);
        }
        let shift = (interpolate_steps(elapsed, &mut translation_at)? - base) * -s.random * s.vertical * axis.trans_vertical * p.vertical_scale;
        let mut held = 0.0;
        for item in rows {
            let keys = &p.curves[&item.curve];
            let mut sample = |step: i64| -> Result<f64, String> {
                let time = step as f64 * CURVE_STEP_MS / 1000.0;
                let fade = match item.blend_in {
                    Some(b) if b > 0.0 => jsmath::min(time / b, 1.0),
                    _ => 1.0,
                };
                Ok(curve_at(keys, jsmath::min(time / item.duration, 1.0))? * fade)
            };
            let first = sample(0)?;
            held += (interpolate_steps(elapsed, &mut sample)? - first) * item.amplitude;
        }
        out.push(residual + 1.2258985188923 * shift + 0.5807720880616 * s.spring * p.gun_kick * held);
    }
    Ok(Some(out))
}

/// `kickRms(profile, scales, intervals)`: (horizontal RMS, vertical RMS), or None when the calculator has none.
pub fn kick_rms(p: &KickProfile, s: &Scales, intervals: &[f64]) -> Result<Option<(f64, f64)>, String> {
    let Some(vertical) = vertical_motion(p, s, intervals, true)? else { return Ok(None) };
    if !vertical.iter().all(|v| v.is_finite()) {
        return Ok(None);
    }
    let axis = &p.axis;
    let rk = &p.random_kick;
    let yaw_scale = s.random * s.horizontal;
    let pitch_scale = s.random * s.vertical;
    let side_scale = s.spring * s.horizontal * axis.spring_left_right * axis.spring_horizontal;
    let side_blend = p.side.as_ref().and_then(|x| x.blend_out);
    let (mut hs, mut vs) = (0.0f64, 0.0f64);
    for sample in 0..SAMPLES {
        let mut random = Stream::new(1 + sample as u32 * 7919);
        random.next();
        let (mut yaw, mut pitch, mut side) = (0.0f64, 0.0f64, 0.0f64);
        for shot in 0..SHOTS {
            if shot > 0 {
                let interval = intervals[shot - 1];
                yaw = decay(yaw, interval, rk.blend_yaw);
                pitch = decay(pitch, interval, rk.blend_pitch);
                side = decay(side, interval, side_blend);
            }
            let h = 1.8 * (yaw + side);
            hs += h * h;
            let v = vertical[shot] - 2.5 * pitch;
            vs += v * v;
            yaw = step_toward(yaw, draw(rk.yaw, yaw_scale * axis.random_yaw, &mut random), rk.step_yaw, yaw_scale * axis.step_range_yaw);
            pitch = step_toward(pitch, draw(rk.pitch, pitch_scale * axis.random_pitch, &mut random), rk.step_pitch, pitch_scale * axis.step_range_pitch);
            if p.up.is_some() {
                random.next();
            }
            let direction = if random.next() < 0.5 { -1.0 } else { 1.0 };
            if let Some(sd) = &p.side {
                side += direction * draw(sd.abs_range, side_scale, &mut random) * sd.kicks_per_fire;
            }
        }
    }
    let count = (SHOTS * SAMPLES) as f64;
    Ok(Some(((hs / count).sqrt(), (vs / count).sqrt())))
}

/// `gunStabilityTiming(...).intervals`: the 19 shot intervals, or None when the build has no Gun Stability value.
pub fn intervals(p: &Prepared, state: &State) -> Result<Option<Vec<f64>>, String> {
    let m: &Model = &p.model;
    let legacy = fire::overrides(m, &state.applied).iter().fold(1.0, |rate, o| rate * (1.0 + o.fire_rate));
    let rpm = fire::fire_rate(p, state, legacy);
    let base_rpm = 60.0 / m.fire_control.fire_interval_seconds;
    let sdk = fire::sdk_timing(p, state);
    let fc = fire::fire_control(m, &state.applied, rpm / base_rpm, sdk.as_ref())?;
    if !matches!(fc.selected.as_deref(), Some("Auto") | Some("Single") | Some("Burst"))
        || matches!(fc.status, fire::Status::Unmodeled | fire::Status::ModeOnly)
    {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(SHOTS - 1);
    for index in 0..SHOTS - 1 {
        let ms = fire::shot_interval(&fc, rpm, (index + 2) as f64);
        if !ms.is_finite() || ms <= 0.0 {
            return Ok(None);
        }
        out.push(ms);
    }
    Ok(Some(out))
}

/// The scale fold fields' targets (`addGunStability` scales).
pub fn scales(p: &Prepared, state: &State) -> Scales {
    let f = &p.model.rms_fallbacks;
    let t = &p.t;
    let reference = f.reference;
    Scales {
        random: state.value(t.kick_random, Some(f.random)),
        spring: state.value(t.kick_spring, Some(f.spring)),
        horizontal: state.value(t.gun_kick_h, Some(reference)) * state.value(t.gunkick_h, Some(1.0)) / reference,
        vertical: state.value(t.gun_kick_v, Some(reference)) * state.value(t.gunkick_v, Some(1.0)) / reference,
    }
}

/// Gun Stability of a build state: (horizontal, vertical), or None when the calculator leaves it unset
/// (no profile, unmodeled schedule, missing curve, nonfinite result).
pub fn gun_stability(p: &Prepared, profile: &KickProfile, state: &State) -> Result<Option<(f64, f64)>, String> {
    let Some(iv) = intervals(p, state)? else { return Ok(None) };
    let s = scales(p, state);
    Ok(kick_rms(profile, &s, &iv)?.filter(|(h, v)| h.is_finite() && v.is_finite()))
}

/// The Gun Stability quadratic forms of one firing schedule.
///
/// Each shot's value is linear in the scale products, so Σ value² = xᵀ M x over x = (spring·vertical, spring,
/// random·vertical) for vertical and x = (random·horizontal, spring·horizontal) for horizontal, with M the Gram
/// matrix of the per-(sample, shot) coefficients. `abs` is the Gram matrix of their absolute values (a magnitude
/// for error margins).
#[derive(Debug)]
pub struct Unit {
    vertical: [[f64; 3]; 3],
    vertical_abs: [[f64; 3]; 3],
    horizontal: [[f64; 3]; 3],
    horizontal_abs: [[f64; 3]; 3],
}

fn gram(rows: &[[f64; 3]], n: usize) -> ([[f64; 3]; 3], [[f64; 3]; 3]) {
    let (mut m, mut a) = ([[0.0; 3]; 3], [[0.0; 3]; 3]);
    for r in rows {
        for j in 0..n {
            for k in 0..n {
                m[j][k] += r[j] * r[k];
                a[j][k] += (r[j] * r[k]).abs();
            }
        }
    }
    (m, a)
}

fn quad(m: &[[f64; 3]; 3], x: &[f64], n: usize) -> f64 {
    let mut q = 0.0;
    for j in 0..n {
        for k in 0..n {
            q += x[j] * m[j][k] * x[k];
        }
    }
    q
}

/// A lower bound of min xᵀ M x over the box lo ≤ x ≤ hi (M positive semidefinite, n ≤ 3).
///
/// A candidate y is the best stationary point over the box's faces (each coordinate free, at lo or at hi). By
/// convexity xᵀMx ≥ Q(y) + ∇Q(y)·(x − y) for every x, and the linear part is minimized per coordinate. That holds
/// for any y in the box; the face search only makes it tight. The margins cover float error in M, Q and the
/// gradient (relative 1e-9 of the magnitudes, far above it).
pub fn quadratic_lower(m: &[[f64; 3]; 3], abs: &[[f64; 3]; 3], lo: &[f64], hi: &[f64], n: usize) -> f64 {
    if (0..n).any(|k| !(lo[k].is_finite() && hi[k].is_finite() && lo[k] <= hi[k])) {
        return 0.0;
    }
    let mut best: Option<([f64; 3], f64)> = None;
    let mut consider = |y: [f64; 3]| {
        let q = quad(m, &y, n);
        if q.is_finite() && best.is_none_or(|(_, b)| q < b) {
            best = Some((y, q));
        }
    };
    let states = 3usize.pow(n as u32);
    for code in 0..states {
        let mut y = [0.0; 3];
        let mut free = Vec::new();
        let mut c = code;
        for k in 0..n {
            match c % 3 {
                0 => free.push(k),
                1 => y[k] = lo[k],
                _ => y[k] = hi[k],
            }
            c /= 3;
        }
        if !free.is_empty() {
            // Solve M_FF y_F = -M_F,fixed y_fixed by Gaussian elimination with partial pivoting.
            let f = free.len();
            let mut a = [[0.0f64; 4]; 3];
            for (i, &r) in free.iter().enumerate() {
                for (j, &cc) in free.iter().enumerate() {
                    a[i][j] = m[r][cc];
                }
                let mut rhs = 0.0;
                for k in 0..n {
                    if !free.contains(&k) {
                        rhs -= m[r][k] * y[k];
                    }
                }
                a[i][f] = rhs;
            }
            let mut ok = true;
            for col in 0..f {
                let piv = (col..f).max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs())).unwrap();
                if a[piv][col].abs() < 1e-300 {
                    ok = false;
                    break;
                }
                a.swap(col, piv);
                for row in 0..f {
                    if row != col {
                        let factor = a[row][col] / a[col][col];
                        for k in col..=f {
                            a[row][k] -= factor * a[col][k];
                        }
                    }
                }
            }
            if !ok {
                continue;
            }
            for (i, &k) in free.iter().enumerate() {
                y[k] = (a[i][f] / a[i][i]).clamp(lo[k], hi[k]);
            }
        }
        consider(y);
    }
    let Some((y, q)) = best else { return 0.0 };
    let mut bound = q;
    let mut slack = 0.0;
    for j in 0..n {
        let g: f64 = (0..n).map(|k| 2.0 * m[j][k] * y[k]).sum();
        bound += (g * (lo[j] - y[j])).min(g * (hi[j] - y[j]));
        slack += g.abs() * (hi[j] - lo[j]);
    }
    let mut xmax = [0.0; 3];
    for k in 0..n {
        xmax[k] = lo[k].abs().max(hi[k].abs());
    }
    let magnitude = quad(abs, &xmax, n);
    let lower = bound - 1e-9 * (magnitude + slack) - 1e-300;
    if lower.is_finite() { lower.max(0.0) } else { 0.0 }
}

impl Unit {
    /// None when no build with this schedule has a value (a missing motion curve, or nonfinite coefficients).
    pub fn new(p: &KickProfile, intervals: &[f64]) -> Result<Option<Unit>, String> {
        let spring = Scales { random: 0.0, spring: 1.0, horizontal: 0.0, vertical: 1.0 };
        let random = Scales { random: 1.0, spring: 0.0, horizontal: 0.0, vertical: 1.0 };
        let (Some(both), Some(residual), Some(random_v)) =
            (vertical_motion(p, &spring, intervals, true)?, vertical_motion(p, &spring, intervals, false)?, vertical_motion(p, &random, intervals, true)?)
        else {
            return Ok(None);
        };
        let axis = &p.axis;
        let rk = &p.random_kick;
        let side_blend = p.side.as_ref().and_then(|x| x.blend_out);
        let side_unit = axis.spring_left_right * axis.spring_horizontal;
        let mut vertical = Vec::with_capacity(SHOTS * SAMPLES);
        let mut horizontal = Vec::with_capacity(SHOTS * SAMPLES);
        for sample in 0..SAMPLES {
            let mut stream = Stream::new(1 + sample as u32 * 7919);
            stream.next();
            let (mut yaw, mut pitch, mut side) = (0.0f64, 0.0f64, 0.0f64);
            for shot in 0..SHOTS {
                if shot > 0 {
                    let interval = intervals[shot - 1];
                    yaw = decay(yaw, interval, rk.blend_yaw);
                    pitch = decay(pitch, interval, rk.blend_pitch);
                    side = decay(side, interval, side_blend);
                }
                vertical.push([residual[shot], both[shot] - residual[shot], random_v[shot] - 2.5 * pitch]);
                horizontal.push([1.8 * yaw, 1.8 * side, 0.0]);
                yaw = step_toward(yaw, draw(rk.yaw, axis.random_yaw, &mut stream), rk.step_yaw, axis.step_range_yaw);
                pitch = step_toward(pitch, draw(rk.pitch, axis.random_pitch, &mut stream), rk.step_pitch, axis.step_range_pitch);
                if p.up.is_some() {
                    stream.next();
                }
                let direction = if stream.next() < 0.5 { -1.0 } else { 1.0 };
                if let Some(sd) = &p.side {
                    side += direction * draw(sd.abs_range, side_unit, &mut stream) * sd.kicks_per_fire;
                }
            }
        }
        if vertical.iter().flatten().chain(horizontal.iter().flatten()).any(|c| !c.is_finite()) {
            return Ok(None);
        }
        let (v, va) = gram(&vertical, 3);
        let (h, ha) = gram(&horizontal, 2);
        Ok(Some(Unit { vertical: v, vertical_abs: va, horizontal: h, horizontal_abs: ha }))
    }

    /// Lower bounds of (horizontal RMS, vertical RMS) for any scales inside the boxes: the minimum of each
    /// quadratic form over the box of scale products (taken independently, a relaxation), as an RMS, shrunk by
    /// 1e-9 relative.
    pub fn lower(&self, random: Iv, spring: Iv, horizontal: Iv, vertical: Iv) -> (f64, f64) {
        let prod = |a: Iv, b: Iv| -> Iv {
            let p = a.mul(b);
            Iv::new(down(p.lo), up(p.hi))
        };
        let sv = prod(spring, vertical);
        let rv = prod(random, vertical);
        let rh = prod(random, horizontal);
        let sh = prod(spring, horizontal);
        let rms = |sum: f64| -> f64 {
            let r = (sum / (SHOTS * SAMPLES) as f64).sqrt();
            if r.is_finite() { (r * (1.0 - 1e-9)).max(0.0) } else { 0.0 }
        };
        let v = quadratic_lower(&self.vertical, &self.vertical_abs, &[sv.lo, spring.lo, rv.lo], &[sv.hi, spring.hi, rv.hi], 3);
        let h = quadratic_lower(&self.horizontal, &self.horizontal_abs, &[rh.lo, sh.lo], &[rh.hi, sh.hi], 2);
        (rms(h), rms(v))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quadratic_lower_is_below_samples() {
        let rows: Vec<[f64; 3]> = (0..50).map(|i| { let t = i as f64 * 0.37; [t.sin(), (1.3 * t).cos() - 0.2, 0.5 - (0.7 * t).sin()] }).collect();
        let (m, a) = gram(&rows, 3);
        let (lo, hi) = ([0.2, -0.5, 0.1], [1.1, 0.4, 0.9]);
        let bound = quadratic_lower(&m, &a, &lo, &hi, 3);
        let mut least = f64::INFINITY;
        for i in 0..=20 { for j in 0..=20 { for k in 0..=20 {
            let x = [lo[0] + (hi[0] - lo[0]) * i as f64 / 20.0, lo[1] + (hi[1] - lo[1]) * j as f64 / 20.0, lo[2] + (hi[2] - lo[2]) * k as f64 / 20.0];
            least = least.min(quad(&m, &x, 3));
        }}}
        assert!(bound <= least, "{bound} > {least}");
        assert!(bound >= 0.95 * least - 1e-9, "bound {bound} far below sampled minimum {least}");
    }

    #[test]
    fn stream_matches_js() {
        // seededRandom(1) in Node: 0.6270739405881613, 0.002735721180215478, 0.5274470399599522
        let mut s = Stream::new(1);
        assert_eq!(s.next(), 0.6270739405881613);
        assert_eq!(s.next(), 0.002735721180215478);
        assert_eq!(s.next(), 0.5274470399599522);
    }
}
