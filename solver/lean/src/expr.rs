//! The numbers a request reads: a fixed list of scored targets, and every limited or ranked stat as an interval
//! expression over their ranges.
use crate::chart;
use crate::interval::Iv;
use crate::jsmath;
use crate::model::StatExpr;
use crate::scorer::Prepared;
use std::collections::HashMap;
use std::sync::Arc;

/// Scored targets, in this fixed order.
/// Scored targets, in this fixed order.
pub const H: usize = 0;
pub const V: usize = 1;
pub const KICK_RANDOM: usize = 2;
pub const KICK_SPRING: usize = 3;
pub const H_SHAKE: usize = 4;
pub const V_SHAKE: usize = 5;
pub const ADS: usize = 6;
pub const SPRINT: usize = 7;
/// Gun-kick axis scale targets (`GGunKickH`, `GGunkickH`, `GGunKickV`, `GGunkickV`): read by the kick score and by
/// Gun Stability RMS limits.
pub const GK_H: usize = 8;
pub const GKK_H: usize = 9;
pub const GK_V: usize = 10;
pub const GKK_V: usize = 11;
/// The firing-animation row that picks the kick score's coefficients (parts write it; tunings never do).
pub const FIRE_ANIM: usize = 12;
/// The fixed slots above; `Evaluator::new` assigns the extra slots to the other targets limited stats read, and to
/// the velocity-tuning layer of a target (`fold.rs` `State::value`).
pub const CORE: usize = 13;
pub const SCORED: usize = CORE + 8;

/// A decided build's profile references (`State::references`).
pub type Refs = Arc<HashMap<String, String>>;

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

/// A value set of a JavaScript expression over a box: finite or infinite numbers inside `iv` (None: no number),
/// and whether NaN or undefined is possible.
#[derive(Clone, Copy, Debug)]
pub(crate) struct JIv {
    pub(crate) iv: Option<Iv>,
    pub(crate) nan: bool,
    pub(crate) undef: bool,
}

impl JIv {
    pub(crate) fn point(x: Option<f64>) -> JIv {
        match x {
            None => JIv { iv: None, nan: false, undef: true },
            Some(x) if x.is_nan() => JIv { iv: None, nan: true, undef: false },
            Some(x) => JIv { iv: Some(Iv::point(x)), nan: false, undef: false },
        }
    }
    pub(crate) fn full() -> JIv {
        JIv { iv: Some(Iv::new(f64::NEG_INFINITY, f64::INFINITY)), nan: true, undef: false }
    }
    fn hull(self, o: JIv) -> JIv {
        let iv = match (self.iv, o.iv) {
            (Some(a), Some(b)) => Some(a.hull(b)),
            (a, b) => a.or(b),
        };
        JIv { iv, nan: self.nan || o.nan, undef: self.undef || o.undef }
    }
    /// The result of a numeric operation: undefined and NaN operands give NaN.
    fn arith(a: JIv, b: JIv, op: impl Fn(Iv, Iv) -> Option<Iv>) -> JIv {
        let nan = a.nan || a.undef || b.nan || b.undef;
        match (a.iv, b.iv) {
            (Some(x), Some(y)) => match op(x, y) {
                Some(r) if !r.lo.is_nan() && !r.hi.is_nan() => JIv { iv: Some(r), nan, undef: false },
                _ => JIv::full(),
            },
            _ => JIv { iv: None, nan: true, undef: false },
        }
    }
    fn map(a: JIv, f: impl Fn(f64) -> f64) -> JIv {
        JIv { iv: a.iv.map(|x| Iv::new(f(x.lo), f(x.hi))), nan: a.nan || a.undef, undef: false }
    }
}

/// A stat expression compiled against a box layout (`StatExpr` with slots and reachable profile data resolved).
#[derive(Clone, Debug)]
pub(crate) enum BExpr {
    Const(JIv),
    /// read(reference, values) with more than one reachable profile: each profile's value, and their hull.
    Read { reference: String, values: Vec<(String, JIv)>, hull: JIv },
    /// row_read: the slot of the row id, the own row's id and value, and each part row's.
    Row { slot: usize, own: f64, own_value: JIv, values: Vec<(f64, JIv)> },
    /// value(target, fallback): numeric slot, optional velocity-layer slot, the kernel default's range.
    Value { slot: usize, layer: Option<usize>, fallback: Box<BExpr>, default: Iv },
    Or(Box<BExpr>, Box<BExpr>),
    Add(Box<BExpr>, Box<BExpr>),
    Mul(Box<BExpr>, Box<BExpr>),
    Div(Box<BExpr>, Box<BExpr>),
    Fround(Box<BExpr>),
    Floor(Box<BExpr>),
    Abs(Box<BExpr>),
    Ratio(Box<BExpr>, Option<f64>),
    /// The span of the first `shots` on one axis (`StatExpr::RecoilSpan`): its scale, and per reachable ADS profile
    /// (`Evaluator::profiles` order) the axis coefficients of each chart variant a build may plot (None: missing).
    Span { scales: [Box<BExpr>; 2], horizontal: bool, shots: usize, variants: Vec<Option<Vec<(bool, Vec<f64>)>>> },
}

/// Interval division: corners when the divisor excludes zero.
fn div_iv(a: Iv, d: Iv) -> Option<Iv> {
    if d.lo <= 0.0 && d.hi >= 0.0 {
        return None;
    }
    let q = [a.lo / d.lo, a.lo / d.hi, a.hi / d.lo, a.hi / d.hi];
    if q.iter().any(|x| x.is_nan()) {
        return None;
    }
    Some(Iv::new(q.iter().copied().fold(f64::INFINITY, f64::min), q.iter().copied().fold(f64::NEG_INFINITY, f64::max)))
}

/// The fold of one bucket over a start range (`Buckets::value`): initial (or the start), then the fold fields.
pub(crate) fn fold_box(t: &TargetBox, start: Iv) -> Iv {
    let s = match (t.initial, t.forced) {
        (Some(v), true) => v,
        (Some(v), false) => v.hull(start),
        (None, _) => start,
    };
    s.add(t.addend).mul(Iv::point(1.0).add(t.mult_a)).mul(t.mult_c)
}

impl BExpr {
    /// Does the expression read a profile reference with more than one reachable value?
    pub(crate) fn reads_refs(&self) -> bool {
        match self {
            BExpr::Read { .. } => true,
            BExpr::Const(_) | BExpr::Row { .. } => false,
            BExpr::Value { fallback, .. } => fallback.reads_refs(),
            BExpr::Or(a, b) | BExpr::Add(a, b) | BExpr::Mul(a, b) | BExpr::Div(a, b) => a.reads_refs() || b.reads_refs(),
            BExpr::Fround(a) | BExpr::Floor(a) | BExpr::Abs(a) | BExpr::Ratio(a, _) => a.reads_refs(),
            BExpr::Span { scales, .. } => scales.iter().any(|scale| scale.reads_refs()),
        }
    }

    pub(crate) fn eval(&self, tb: &[TargetBox; SCORED], profile: Option<usize>, refs: Option<&Refs>) -> JIv {
        match self {
            BExpr::Const(v) => *v,
            // A decided reference reads its own profile's value; otherwise the hull over every reachable profile.
            BExpr::Read { reference, values, hull } => refs
                .and_then(|r| r.get(reference))
                .and_then(|id| values.iter().find(|(k, _)| k == id))
                .map_or(*hull, |(_, v)| *v),
            // The rows the box can select; any other id reads the own row (`StatExpr::RowRead`).
            BExpr::Row { slot, own, own_value, values } => {
                let id = fold_box(&tb[*slot], Iv::point(*own));
                if id.lo == id.hi && id.lo != *own {
                    if let Some((_, v)) = values.iter().find(|(row, _)| *row == id.lo) {
                        return *v;
                    }
                }
                // A NaN end excludes nothing.
                values.iter().filter(|(row, _)| !(*row < id.lo || *row > id.hi)).fold(*own_value, |a, (_, v)| a.hull(*v))
            }
            BExpr::Value { slot, layer, fallback, default } => {
                // `A(bucket, target, Number(fallback) || 0)`, an undefined fallback being the kernel default.
                let f = fallback.eval(tb, profile, refs);
                let mut start: Option<Iv> = f.iv.map(|x| if x.lo <= 0.0 && x.hi >= 0.0 { x.hull(Iv::point(0.0)) } else { x });
                if f.nan {
                    start = Some(start.map_or(Iv::point(0.0), |x| x.hull(Iv::point(0.0))));
                }
                if f.undef {
                    start = Some(start.map_or(*default, |x| x.hull(*default)));
                }
                let Some(start) = start else { return JIv::full() };
                let mut v = fold_box(&tb[*slot], start);
                if let Some(l) = layer {
                    v = fold_box(&tb[*l], v);
                }
                if v.lo.is_nan() || v.hi.is_nan() {
                    return JIv::full();
                }
                JIv { iv: Some(v), nan: false, undef: false }
            }
            BExpr::Or(a, b) => {
                let a = a.eval(tb, profile, refs);
                let falsy = a.nan || a.undef || a.iv.is_some_and(|x| x.contains(0.0));
                let truthy = JIv { iv: a.iv.filter(|x| !(x.lo == 0.0 && x.hi == 0.0)), nan: false, undef: false };
                if falsy { truthy.hull(b.eval(tb, profile, refs)) } else { truthy }
            }
            BExpr::Add(a, b) => JIv::arith(a.eval(tb, profile, refs), b.eval(tb, profile, refs), |x, y| Some(x.add(y))),
            BExpr::Mul(a, b) => JIv::arith(a.eval(tb, profile, refs), b.eval(tb, profile, refs), |x, y| Some(x.mul(y))),
            BExpr::Div(a, b) => JIv::arith(a.eval(tb, profile, refs), b.eval(tb, profile, refs), div_iv),
            BExpr::Fround(a) => JIv::map(a.eval(tb, profile, refs), jsmath::fround),
            BExpr::Floor(a) => JIv::map(a.eval(tb, profile, refs), f64::floor),
            // |x| is not monotone: an interval straddling 0 encloses to [0, max(-lo, hi)].
            BExpr::Abs(a) => {
                let a = a.eval(tb, profile, refs);
                JIv { iv: a.iv.map(|x| if x.lo >= 0.0 { x } else if x.hi <= 0.0 { Iv::new(-x.hi, -x.lo) } else { Iv::new(0.0, (-x.lo).max(x.hi)) }), nan: a.nan || a.undef, undef: false }
            }
            BExpr::Ratio(a, base) => match base {
                Some(d) if jsmath::truthy(*d) => JIv::arith(a.eval(tb, profile, refs), JIv::point(Some(*d)), div_iv),
                _ => JIv::point(Some(1.0)),
            },
            BExpr::Span { scales, horizontal, shots, variants } => {
                let s = [scales[0].eval(tb, profile, refs), scales[1].eval(tb, profile, refs)];
                let [Some(auto), Some(trigger)] = [s[0].iv, s[1].iv] else { return JIv::full() };
                let candidates = match profile {
                    Some(i) => &variants[i..=i],
                    None => &variants[..],
                };
                let mut iv: Option<Iv> = None;
                // A build whose scale is NaN or undefined, or whose profile is missing, has an undefined span.
                let mut undef = s.iter().any(|s| s.nan || s.undef);
                for candidate in candidates {
                    let Some(charts) = candidate else {
                        undef = true;
                        continue;
                    };
                    for (single_or_burst, coefficients) in charts {
                        let Some(r) = span_range(coefficients, *shots, *horizontal, if *single_or_burst { trigger } else { auto }) else { return JIv::full() };
                        iv = Some(iv.map_or(r, |a| a.hull(r)));
                    }
                }
                JIv { iv, nan: false, undef }
            }
        }
    }
}

/// `e` with its slots (`slot_of`, `layers`) and reachable profile data resolved.
pub(crate) fn compile(e: &StatExpr, p: &Prepared, reachable: &HashMap<String, Vec<String>>, slot_of: &dyn Fn(u32) -> Option<usize>,
    layers: &[(u32, usize)], default_of: &dyn Fn(u32) -> Iv, profiles: &[String]) -> BExpr {
    let c = |a: &StatExpr| Box::new(compile(a, p, reachable, slot_of, layers, default_of, profiles));
    match e {
        StatExpr::Const { value } => BExpr::Const(JIv::point(*value)),
        StatExpr::Value { target, fallback } => match slot_of(*target) {
            Some(slot) => BExpr::Value { slot, layer: layers.iter().find(|(t, _)| t == target).map(|&(_, s)| s),
                fallback: c(fallback), default: default_of(*target) },
            None => BExpr::Const(JIv::full()),
        },
        StatExpr::Read { reference, values } => {
            let ids = reachable.get(reference).cloned().unwrap_or_default();
            if ids.is_empty() {
                return BExpr::Const(JIv::full());
            }
            let values: Vec<(String, JIv)> = ids.iter().map(|id| (id.clone(), JIv::point(values.get(id).copied().flatten()))).collect();
            let hull = values.iter().map(|(_, v)| *v).reduce(JIv::hull).unwrap_or_else(JIv::full);
            if values.len() == 1 {
                return BExpr::Const(hull);
            }
            BExpr::Read { reference: reference.clone(), values, hull }
        }
        StatExpr::Or { args } => BExpr::Or(c(&args[0]), c(&args[1])),
        StatExpr::Add { args } => BExpr::Add(c(&args[0]), c(&args[1])),
        StatExpr::Mul { args } => BExpr::Mul(c(&args[0]), c(&args[1])),
        StatExpr::Div { args } => BExpr::Div(c(&args[0]), c(&args[1])),
        StatExpr::Fround { args } => BExpr::Fround(c(&args[0])),
        StatExpr::Floor { args } => BExpr::Floor(c(&args[0])),
        StatExpr::Abs { args } => BExpr::Abs(c(&args[0])),
        StatExpr::RatioToBase { args, base } => BExpr::Ratio(c(&args[0]), *base),
        StatExpr::OverrideProduct { field } => {
            // Neutral when no override has the modifier; otherwise not bounded (no pruning on it).
            let neutral = p.model.items.values().filter_map(|i| i.r#override.as_ref())
                .all(|o| o.base_stat_modifiers.get(field).copied().unwrap_or(0.0) == 0.0);
            BExpr::Const(if neutral { JIv::point(Some(1.0)) } else { JIv::full() })
        }
        StatExpr::RowRead { target, own, own_value, values } => {
            let own_value = JIv::point(*own_value);
            // A row id that is not a number, or no slot for the target: every row (none should happen).
            let rows: Option<Vec<(f64, JIv)>> = values.iter().map(|(k, v)| Some((k.parse().ok()?, JIv::point(*v)))).collect();
            match (slot_of(*target), rows) {
                (Some(slot), Some(values)) => BExpr::Row { slot, own: *own, own_value, values },
                _ => BExpr::Const(values.values().map(|v| JIv::point(*v)).fold(own_value, JIv::hull)),
            }
        }
        StatExpr::RecoilSpan { axis, shots, stock_single_only, args } => {
            let horizontal = axis == "x";
            let pick = |points: Vec<(f64, f64)>| points.into_iter().map(|(ch, cv)| if horizontal { ch } else { cv }).collect();
            // Every chart `stats::recoil_span` may plot for a reachable mode set: the single/burst one, the
            // automatic one, and the replot of a stock Single-only weapon made automatic.
            let trigger = |m: &Vec<String>| crate::fire::trigger_only(m);
            let auto = |m: &Vec<String>| m.iter().any(|x| x == "Auto");
            let variants = profiles.iter().map(|id| p.model.recoil_profiles.get(id).map(|profile| {
                let sets = crate::fire::reachable_mode_sets(&p.model, id);
                let (use_single_opening, split_loop) = crate::stats::converted_plan(profile);
                let converts = |m: &Vec<String>| *stock_single_only && auto(m) && (use_single_opening || split_loop);
                let mut charts: Vec<(bool, Vec<f64>)> = Vec::new();
                if sets.iter().any(trigger) {
                    charts.push((true, pick(chart::trigger_coefficients(profile, *shots))));
                }
                if sets.iter().any(|m| !trigger(m) && !converts(m)) {
                    charts.push((false, pick(chart::shot_coefficients(profile, false, *shots))));
                }
                if sets.iter().any(converts) {
                    let source = if horizontal && split_loop { crate::stats::split_horizontal_profile(profile) } else { profile.clone() };
                    charts.push((false, pick(chart::shot_coefficients(&source, use_single_opening, *shots))));
                }
                charts
            })).collect();
            BExpr::Span { scales: [c(&args[0]), c(&args[1])], horizontal, shots: *shots, variants }
        }
    }
}

/// Enclosure of the span (`stats::recoil_span`) of one chart for an axis scale in `s`: point k is the running
/// float sum of terms fl(fl(c·s)/10) (negated on y), each monotone in s, so sums of each term's smaller (larger)
/// end-value enclose every point; the 5-decimal rounding and `max(0, ·) - min(0, ·)` are monotone. None when not finite.
fn span_range(coefficients: &[f64], shots: usize, horizontal: bool, s: Iv) -> Option<Iv> {
    if !(s.lo.is_finite() && s.hi.is_finite()) || coefficients.len() != shots {
        return None;
    }
    let (mut lo, mut hi) = (0.0f64, 0.0f64);
    let (mut max_lo, mut max_hi, mut min_lo, mut min_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for &c in coefficients {
        let (a, b) = (c * s.lo / 10.0, c * s.hi / 10.0);
        if horizontal {
            lo += a.min(b);
            hi += a.max(b);
        } else {
            lo -= a.max(b);
            hi -= a.min(b);
        }
        let (l, h) = (jsmath::round_to(lo, 1e5), jsmath::round_to(hi, 1e5));
        if !(l.is_finite() && h.is_finite()) {
            return None;
        }
        max_lo = jsmath::max(max_lo, l);
        max_hi = jsmath::max(max_hi, h);
        min_lo = jsmath::min(min_lo, l);
        min_hi = jsmath::min(min_hi, h);
    }
    Some(Iv::new(max_lo - min_hi, max_hi - min_lo))
}
