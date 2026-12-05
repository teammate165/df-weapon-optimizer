//! Lower bounds of the loss and the handling tiebreak over a box of bucket values (spec §5.1: compose, then
//! evaluate curves, clamps, the chart, speed tiers and the loss once).
//!
//! The box holds, for every scored target, enclosures of the float values of its four fold fields, and for
//! every curve-mapped main attribute an integer range of its value. The evaluation follows the native
//! formula operation by operation with `Iv` (monotone-rounding enclosures), so it encloses every float result
//! the native scorer can produce from values inside the box.
use crate::chart;
use crate::interval::{down, up, Iv, EPS};
use crate::jsmath;
use crate::model::MappingType;
use crate::scorer::{objectives, ChartTiming, Components, Prepared};
use std::sync::Arc;

/// Scored targets, in this fixed order.
pub const H: usize = 0;
pub const V: usize = 1;
pub const KICK_RANDOM: usize = 2;
pub const KICK_SPRING: usize = 3;
pub const H_SHAKE: usize = 4;
pub const V_SHAKE: usize = 5;
pub const ADS: usize = 6;
pub const SPRINT: usize = 7;
/// Gun Stability scale targets (read only under RMS limits): `GGunKickH`, `GGunkickH`, `GGunKickV`, `GGunkickV`.
pub const GK_H: usize = 8;
pub const GKK_H: usize = 9;
pub const GK_V: usize = 10;
pub const GKK_V: usize = 11;
pub const SCORED: usize = 12;

/// Enclosures of one target's fold fields: the possible `initial` writes (and whether one always happens),
/// the addend sum, the Mult_A sum and the Mult_C product.
#[derive(Clone, Copy, Debug)]
pub struct TargetBox {
    pub initial: Option<Iv>,
    pub forced: bool,
    pub addend: Iv,
    pub mult_a: Iv,
    pub mult_c: Iv,
}

impl Default for TargetBox {
    fn default() -> Self {
        TargetBox { initial: None, forced: false, addend: Iv::point(0.0), mult_a: Iv::point(0.0), mult_c: Iv::point(1.0) }
    }
}

/// The firing schedule a box's builds share, when it is known.
#[derive(Clone, Debug)]
pub enum Timing {
    /// Every completion has this schedule.
    Known(Arc<ChartTiming>),
    /// Every completion fails to score (unmodeled or non-automatic schedule).
    Infeasible,
    /// Not determined: no speed tier is assumed and both opening kinds are considered.
    Unknown,
}

/// The Gun Stability schedule a box's builds share (`rms::intervals`), when it is known.
#[derive(Clone, Debug)]
pub enum RmsBox {
    /// Every completion has this schedule; its per-shot linear coefficients.
    Known(Arc<crate::rms::Unit>),
    /// No completion has a Gun Stability value (the calculator leaves it unset): an RMS limit fails.
    Invalid,
    Unknown,
}

/// Both schedules of a box.
#[derive(Clone, Debug)]
pub struct Sched {
    pub chart: Timing,
    pub rms: RmsBox,
}

impl Sched {
    pub fn unknown() -> Sched {
        Sched { chart: Timing::Unknown, rms: RmsBox::Unknown }
    }
}

/// Detailed-stat limits (`stat_limits`) the Accelerated solver applies: a build qualifies only when each value is
/// finite and at most its limit (all are lower-is-better stats).
#[derive(Clone, Copy, Debug, Default)]
pub struct Limits {
    pub ads_ms: Option<f64>,
    pub kick_random: Option<f64>,
    pub kick_spring: Option<f64>,
    pub rms_h: Option<f64>,
    pub rms_v: Option<f64>,
}

impl Limits {
    pub fn any(&self) -> bool {
        self.ads_ms.is_some() || self.kick_random.is_some() || self.kick_spring.is_some() || self.rms()
    }
    pub fn rms(&self) -> bool {
        self.rms_h.is_some() || self.rms_v.is_some()
    }
    /// Does this build's value set meet every limit? (`detailedViolation === 0`.)
    pub fn met(&self, v: &crate::scorer::LimitValues) -> bool {
        let ok = |value: f64, limit: Option<f64>| limit.is_none_or(|l| value.is_finite() && value - l <= 0.0);
        ok(v.ads_ms, self.ads_ms)
            && ok(v.kick_random, self.kick_random)
            && ok(v.kick_spring, self.kick_spring)
            && (!self.rms()
                || v.rms.is_some_and(|(h, vv)| ok(h, self.rms_h) && ok(vv, self.rms_v)))
    }
}

#[derive(Clone, Debug)]
pub struct BoxIn {
    pub targets: [TargetBox; SCORED],
    /// Integer value range of each relevant main attribute (`Evaluator::mains` order).
    pub mains: Vec<(i64, i64)>,
    pub timing: Timing,
    pub rms: RmsBox,
}

struct Mapping {
    main: usize,
    target: usize,
    kind: MappingType,
    /// Curve value per integer main value, from `lo`.
    table: Vec<f64>,
    lo: i64,
}

/// Per-request bound evaluator: scored target ids, relevant mappings and their curve tables.
pub struct Evaluator {
    pub target_ids: [u32; SCORED],
    /// Bucket ids of the main attributes that feed a scored target, and their bases.
    pub mains: Vec<u32>,
    pub main_bases: Vec<f64>,
    mappings: Vec<Mapping>,
    fallbacks: [Iv; SCORED],
    profiles: Vec<String>,
    pub weights: Vec<(String, f64)>,
    pattern_kind: String,
    /// Reachable main-attribute range the curve tables cover.
    pub main_range: (i64, i64),
    pub limits: Limits,
    /// Gun Stability scale fallbacks (`|| 1`), as `addGunStability` and `kickDetails` read them.
    rms_fallbacks: crate::model::RmsFallbacks,
}

/// Lower bounds from a box: `None` when no build in the box can score.
#[derive(Clone, Copy, Debug)]
pub struct Bound {
    pub loss: f64,
    pub handling: f64,
}

impl Evaluator {
    /// `main_range`: the integer offsets (added to each main's base) the box may reach; `profiles`: every
    /// recoil profile a build may use; `aiming`: every aiming profile id a build may use.
    pub fn new(p: &Prepared, weights: &[(String, f64)], main_range: (i64, i64), profiles: Vec<String>, aiming: &[String], limits: Limits) -> Result<Evaluator, String> {
        let t = &p.t;
        let target_ids = [t.recoil_h, t.recoil_v, t.kick_random, t.kick_spring, t.h_shake, t.v_shake, t.ads_time, t.sprint_to_fire,
            t.gun_kick_h, t.gunkick_h, t.gun_kick_v, t.gunkick_v];
        let m = &p.model;
        let mut mains: Vec<u32> = Vec::new();
        let mut main_bases = Vec::new();
        let mut mappings = Vec::new();
        for map in &m.mappings {
            let Some(target) = target_ids.iter().position(|&id| id == map.target) else { continue };
            if map.r#type == MappingType::AbsoluteThenScale {
                return Err("unsupported: AbsoluteThenScale mapping onto a scored target".into());
            }
            let main = match mains.iter().position(|&id| id == map.main) {
                Some(i) => i,
                None => {
                    mains.push(map.main);
                    main_bases.push(map.main_base);
                    mains.len() - 1
                }
            };
            let points = m.curves.get(&map.curve).ok_or("mapping curve missing")?;
            let base = map.main_base;
            if base.fract() != 0.0 {
                return Err("unsupported: fractional main attribute base".into());
            }
            let lo = base as i64 + main_range.0;
            let table = (main_range.0..=main_range.1)
                .map(|k| {
                    let c = base + k as f64;
                    let l = map.main_base;
                    let input = match map.r#type {
                        MappingType::Absolute => c,
                        _ => (c - l) + map.anchor,
                    };
                    crate::curves::as_number(crate::curves::evaluate(points, input))
                })
                .collect();
            mappings.push(Mapping { main, target, kind: map.r#type, table, lo });
        }
        let ads = aiming
            .iter()
            .filter_map(|id| m.aiming_ads_seconds.get(id))
            .map(|v| jsmath::or_zero(v.unwrap_or(f64::NAN)))
            .fold(None::<Iv>, |acc, v| Some(acc.map_or(Iv::point(v), |a| a.hull(Iv::point(v)))))
            .ok_or("no aiming profile")?;
        let f = &m.fallbacks;
        let fallbacks = [
            Iv::point(1.0),
            Iv::point(1.0),
            Iv::point(jsmath::or_zero(f.kick_random)),
            Iv::point(jsmath::or_zero(f.kick_spring)),
            Iv::point(1.0),
            Iv::point(1.0),
            ads,
            Iv::point(jsmath::or_zero(f.sprint_to_fire)),
            Iv::point(m.rms_fallbacks.reference),
            Iv::point(1.0),
            Iv::point(m.rms_fallbacks.reference),
            Iv::point(1.0),
        ];
        Ok(Evaluator {
            target_ids,
            mains,
            main_bases,
            mappings,
            fallbacks,
            profiles,
            weights: weights.to_vec(),
            pattern_kind: m.pattern.kind.clone(),
            main_range,
            limits,
            rms_fallbacks: m.rms_fallbacks,
        })
    }

    fn weight(&self, key: &str) -> f64 {
        self.weights.iter().find(|(k, _)| k == key).map_or(0.0, |(_, w)| *w)
    }

    /// Scored targets the loss reads at these weights (stat limits excluded).
    pub fn core_loss_targets(&self) -> Vec<usize> {
        let mut v = vec![H, V, KICK_RANDOM, KICK_SPRING];
        if self.camera() {
            v.extend([H_SHAKE, V_SHAKE]);
        }
        v
    }

    /// Scored targets the loss or a stat limit reads at these weights (handling targets excluded unless limited).
    /// Under limits these count as loss inputs for pinning: a pinned core's limit values are then fixed.
    pub fn loss_targets(&self) -> Vec<usize> {
        let mut v = self.core_loss_targets();
        if self.limits.ads_ms.is_some() {
            v.push(ADS);
        }
        if self.limits.rms() {
            v.extend([GK_H, GKK_H, GK_V, GKK_V]);
        }
        v
    }

    /// Which relevant mains feed a loss target through a curve mapping.
    pub fn loss_mains(&self) -> Vec<bool> {
        let targets = self.loss_targets();
        (0..self.mains.len()).map(|k| self.mappings.iter().any(|m| m.main == k && targets.contains(&m.target))).collect()
    }

    /// Does the pattern read the firing schedule (the chart kind)?
    pub fn uses_timing(&self) -> bool {
        self.pattern_kind == "chart"
    }

    /// Are the camera terms scored? (Zero-weight terms are dropped from bounds.)
    pub fn camera(&self) -> bool {
        self.weight("camera") > 0.0
    }

    pub fn bound(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_with(p, b, true)
    }

    /// The bound without the stat-limit test (static measures such as slot influence).
    pub fn bound_unlimited(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_with(p, b, false)
    }

    fn bound_with(&self, p: &Prepared, b: &BoxIn, check_limits: bool) -> Option<Bound> {
        if let Timing::Infeasible = b.timing {
            return None;
        }
        if check_limits && self.limits.rms() && matches!(b.rms, RmsBox::Invalid) {
            return None;
        }
        let mut tb = b.targets;
        // Main-attribute curve mappings, applied after the fold in model order.
        for map in &self.mappings {
            let (lo, hi) = b.mains[map.main];
            let base = self.main_bases[map.main] as i64;
            let (a, z) = (base + lo - map.lo, base + hi - map.lo);
            if a < 0 || z as usize >= map.table.len() {
                return Some(Bound { loss: f64::NEG_INFINITY, handling: f64::NEG_INFINITY });
            }
            let mut r = Iv::point(map.table[a as usize]);
            for k in a..=z {
                r = r.hull(Iv::point(map.table[k as usize]));
            }
            let t = &mut tb[map.target];
            match map.kind {
                MappingType::Absolute => {
                    t.initial = Some(r);
                    t.forced = true;
                }
                MappingType::Delta => t.addend = t.addend.add(r),
                MappingType::DeltaThenScale => t.mult_c = t.mult_c.mul(r),
                MappingType::AbsoluteThenScale => unreachable!(),
            }
        }
        let value = |i: usize| -> Iv {
            let t = &tb[i];
            let start = match (t.initial, t.forced) {
                (Some(v), true) => v,
                (Some(v), false) => v.hull(self.fallbacks[i]),
                (None, _) => self.fallbacks[i],
            };
            start.add(t.addend).mul(Iv::point(1.0).add(t.mult_a)).mul(t.mult_c)
        };
        if check_limits && self.limits.any() && !self.limits_possible(&tb, &value, &b.rms) {
            return None;
        }
        let h = value(H);
        let v = value(V);
        let pattern = match self.pattern_kind.as_str() {
            "chart" => self.chart_lower(p, h, v, &b.timing),
            "legacy" => hypot_lower(h.min_abs(), v.min_abs()),
            _ => f64::NEG_INFINITY,
        };
        let kick = hypot_lower(value(KICK_RANDOM).min_abs(), value(KICK_SPRING).min_abs());
        let camera = if self.camera() { hypot_lower(value(H_SHAKE).min_abs(), value(V_SHAKE).min_abs()) } else { 0.0 };
        let lower = Components {
            pattern,
            camera,
            kick,
            ads_seconds: value(ADS).lo,
            sprint_to_fire_seconds: value(SPRINT).lo,
            horizontal_speed: None,
        };
        let (loss, handling) = objectives(&lower, &p.baseline, &self.weights).ok()?;
        Some(Bound { loss: if loss.is_nan() { f64::NEG_INFINITY } else { loss }, handling: if handling.is_nan() { f64::NEG_INFINITY } else { handling } })
    }

    /// Can any build in the box meet every limit? Each limited value's lower bound is compared with its limit
    /// (all limited stats are lower-is-better; the floor, `fround` and the RMS are monotone in the bounds used).
    fn limits_possible(&self, tb: &[TargetBox; SCORED], value: &dyn Fn(usize) -> Iv, rms: &RmsBox) -> bool {
        let l = &self.limits;
        let with = |i: usize, fallback: f64| -> Iv {
            let t = &tb[i];
            let start = match (t.initial, t.forced) {
                (Some(v), true) => v,
                (Some(v), false) => v.hull(Iv::point(fallback)),
                (None, _) => Iv::point(fallback),
            };
            start.add(t.addend).mul(Iv::point(1.0).add(t.mult_a)).mul(t.mult_c)
        };
        let above = |lower: f64, limit: Option<f64>| limit.is_some_and(|lim| lower > lim);
        if let Some(lim) = l.ads_ms {
            let a = value(ADS).lo;
            if !a.is_nan() && (jsmath::fround(a) * 1000.0).floor() > lim {
                return false;
            }
        }
        let f = &self.rms_fallbacks;
        let random = with(KICK_RANDOM, f.random);
        let spring = with(KICK_SPRING, f.spring);
        if above(random.lo, l.kick_random) || above(spring.lo, l.kick_spring) {
            return false;
        }
        if l.rms() {
            if let RmsBox::Known(unit) = rms {
                if f.reference > 0.0 {
                    let horizontal = with(GK_H, f.reference).mul(with(GKK_H, 1.0)).div_pos(f.reference);
                    let vertical = with(GK_V, f.reference).mul(with(GKK_V, 1.0)).div_pos(f.reference);
                    let (h, v) = unit.lower(random, spring, horizontal, vertical);
                    if above(h, l.rms_h) || above(v, l.rms_v) {
                        return false;
                    }
                }
            }
        }
        true
    }

    fn chart_lower(&self, p: &Prepared, h: Iv, v: Iv, timing: &Timing) -> f64 {
        let singles: &[bool] = match timing {
            Timing::Known(t) => {
                if t.single {
                    &[true]
                } else {
                    &[false]
                }
            }
            _ => &[false, true],
        };
        let times = match timing {
            Timing::Known(t) => Some(&t.times),
            _ => None,
        };
        let mut best = f64::INFINITY;
        for id in &self.profiles {
            let Some(profile) = p.model.recoil_profiles.get(id) else { continue };
            for &single in singles {
                let pointwise = pattern_lower(profile, h, v, single, times);
                let affine = pattern_lower_affine(profile, h, v, single, times);
                best = best.min(pointwise.max(affine));
            }
        }
        if best == f64::INFINITY { f64::NEG_INFINITY } else { best }
    }
}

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

/// Lower bound of the chart pattern loss `vertical + tier(speed) · horizontal` for H in `h`, V in `v`.
fn pattern_lower(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, times: Option<&Vec<f64>>) -> f64 {
    let coefficients = chart::shot_coefficients(profile, single, 20);
    let (mut p_lo, mut p_hi, mut m_lo, mut m_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut xs = Vec::with_capacity(20);
    let (mut y_max_lo, mut y_min_hi) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut horizontal = 0.0f64;
    for &(ch, cv) in &coefficients {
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
        xs.push(x);
    }
    let vertical = (y_max_lo - y_min_hi).max(0.0);
    let tier = match times {
        Some(times) => speed_lower(times, &xs).map_or(1.0, |s| chart::speed_multiplier(s).unwrap_or(1.0)),
        None => 1.0,
    };
    vertical + tier * horizontal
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
/// running sum plus the 5-decimal rounding). Tight when H and V are intervals (the per-shot enclosures of
/// `pattern_lower` lose the correlation between shots).
fn pattern_lower_affine(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, times: Option<&Vec<f64>>) -> f64 {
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
        s = add_out(s, tenth(ch));
        t = add_out(t, tenth(cv));
        sa = up(sa + up(ch.abs() / 10.0));
        ta = up(ta + up(cv.abs() / 10.0));
        // Float error of i+1 terms (two roundings each) and i+1 additions, then round5.
        let k = (2 * i + 6) as f64 * EPS;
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
    let tier = match times {
        Some(times) => speed_lower_affine(times, h, &ss, &mx).map_or(1.0, |sp| chart::speed_multiplier(sp).unwrap_or(1.0)),
        None => 1.0,
    };
    down(vertical + down(tier * horizontal))
}

/// `fastestHorizontalSpeed` lower bound with x_i = H·S_i + e_i, |e_i| ≤ m_i.
fn speed_lower_affine(times: &[f64], h: Iv, ss: &[Iv], ms: &[f64]) -> Option<f64> {
    let window = 200.0;
    let count = times.len();
    if count < 2 || ss.len() != count {
        return None;
    }
    let first = times[0];
    let last = times[count - 1] - window;
    if last < first {
        return None;
    }
    let scale = (h.lo.abs().max(h.hi.abs())) * ss.iter().fold(1.0f64, |m, x| m.max(x.lo.abs()).max(x.hi.abs()));
    let margin = 1e-9 * (scale + 1.0);
    // Position as a linear form in H plus an error bound.
    let position = |time: f64, index: usize| -> Option<(Iv, f64)> {
        let (ta, tb) = (times[index], times[index + 1]);
        let w = (time - ta) / (tb - ta);
        if !(0.0..=1.0).contains(&w) {
            return None;
        }
        let w = Iv::new(down(w), up(w)).hull(Iv::point(w));
        let k = add_out(ss[index], mul_out(Iv::new(down(ss[index + 1].lo - ss[index].hi), up(ss[index + 1].hi - ss[index].lo)), w));
        Some((k, ms[index].max(ms[index + 1])))
    };
    let (mut unshifted, mut shifted, mut left, mut right) = (0usize, 0usize, 0usize, 0usize);
    let mut speed = -1.0f64;
    while unshifted < count || shifted < count {
        let a = if unshifted < count { times[unshifted] } else { f64::INFINITY };
        let b = if shifted < count { times[shifted] - window } else { f64::INFINITY };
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
        while left < count - 2 && times[left + 1] <= start {
            left += 1;
        }
        while right < count - 2 && times[right + 1] <= end {
            right += 1;
        }
        let ((ke, ee), (ks, es)) = (position(end, right)?, position(start, left)?);
        let k = Iv::new(down(ke.lo - ks.hi), up(ke.hi - ks.lo));
        let value = (down(down(mul_out(h, k).min_abs() - ee - es) - margin)).max(0.0) / (window / 1000.0);
        speed = speed.max(value);
    }
    Some(down(speed.max(0.0)))
}

/// Lower bound of `fastestHorizontalSpeed(points, 200)` for exact shot times and x in the given ranges.
/// The window walk depends on the times only, so it is replayed exactly; each window's net movement is
/// bounded in real interval arithmetic and then shrunk by a margin far above the float formula's error.
fn speed_lower(times: &[f64], xs: &[Iv]) -> Option<f64> {
    let window = 200.0;
    let count = times.len();
    if count < 2 || xs.len() != count {
        return None;
    }
    let first = times[0];
    let last = times[count - 1] - window;
    if last < first {
        return None;
    }
    let scale = xs.iter().fold(1.0f64, |m, x| m.max(x.lo.abs()).max(x.hi.abs()));
    let margin = 1e-9 * scale;
    let position = |time: f64, index: usize| -> Iv {
        let (ta, tb) = (times[index], times[index + 1]);
        let w = (time - ta) / (tb - ta);
        let (a, b) = (xs[index], xs[index + 1]);
        let dx = Iv::new(b.lo - a.hi, b.hi - a.lo);
        let t = dx.mul(Iv::new(w, w));
        Iv::new(a.lo + t.lo - margin, a.hi + t.hi + margin)
    };
    let (mut unshifted, mut shifted, mut left, mut right) = (0usize, 0usize, 0usize, 0usize);
    let mut speed = -1.0f64;
    while unshifted < count || shifted < count {
        let a = if unshifted < count { times[unshifted] } else { f64::INFINITY };
        let b = if shifted < count { times[shifted] - window } else { f64::INFINITY };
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
        while left < count - 2 && times[left + 1] <= start {
            left += 1;
        }
        while right < count - 2 && times[right + 1] <= end {
            right += 1;
        }
        let d = Iv::new(position(end, right).lo - position(start, left).hi, position(end, right).hi - position(start, left).lo);
        let value = (d.min_abs() - margin).max(0.0) / (window / 1000.0);
        speed = speed.max(value);
    }
    Some(down(speed.max(0.0)))
}
