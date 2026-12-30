//! Request constraints Exact ordinary accepts (`tools/optimizer_policy.mjs`): detailed-stat limits (`stat_limits`,
//! every stat of the registry `builder/detailed-stats.mjs`, computed from the model's `detailed_stats`), main-stat
//! floors (`minimum_stats`) and the pattern cap (`pattern_reduction_percent`).
//!
//! `value` interprets a stat's expression exactly as the registry's JavaScript interpreter does (the differential
//! test compares every stat bit for bit); `Limits::meets` is Exact ordinary's eligibility test.
use crate::fold::State;
use crate::jsmath;
use crate::model::StatExpr;
use crate::scorer::{Components, Prepared};

/// A JavaScript value an expression can produce: a number or `undefined`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Js {
    Num(f64),
    Undef,
}

impl Js {
    /// `Number(x)` semantics in arithmetic: undefined is NaN.
    pub fn num(self) -> f64 {
        match self {
            Js::Num(x) => x,
            Js::Undef => f64::NAN,
        }
    }
    fn truthy(self) -> bool {
        matches!(self, Js::Num(x) if jsmath::truthy(x))
    }
    /// The value as JSON output: undefined is null.
    pub fn json(self) -> Option<f64> {
        match self {
            Js::Num(x) => Some(x),
            Js::Undef => None,
        }
    }
}

/// The value of a stat expression on a build state (`evaluateDetailedStat`).
pub fn value(p: &Prepared, state: &State, e: &StatExpr) -> Result<Js, String> {
    let arg = |i: usize| -> Result<Js, String> {
        match e {
            StatExpr::Or { args }
            | StatExpr::Add { args }
            | StatExpr::Mul { args }
            | StatExpr::Div { args }
            | StatExpr::Fround { args }
            | StatExpr::Floor { args }
            | StatExpr::Abs { args }
            | StatExpr::RatioToBase { args, .. }
            | StatExpr::RecoilSpan { args, .. } => value(p, state, args.get(i).ok_or("stat expression lacks an argument")?),
            _ => unreachable!(),
        }
    };
    Ok(match e {
        StatExpr::Const { value } => value.map_or(Js::Undef, Js::Num),
        StatExpr::Value { target, fallback } => {
            // An undefined fallback takes the kernel's default (`baseTargets[target] || 0`).
            let fallback = match self::value(p, state, fallback)? {
                Js::Num(x) => Some(x),
                Js::Undef => None,
            };
            Js::Num(state.value(*target, fallback))
        }
        StatExpr::Read { reference, values } => {
            match state.references.get(reference).and_then(|id| values.get(id)) {
                Some(Some(x)) => Js::Num(*x),
                _ => Js::Undef,
            }
        }
        StatExpr::RowRead { target, own, own_value, values } => {
            let id = state.value(*target, Some(*own));
            // A row the pack does not carry reads the own row (`detailedStatSourceObject`).
            let row = if id == *own { None } else { values.iter().find(|(k, _)| k.parse::<f64>().ok() == Some(id)) };
            row.map_or(*own_value, |(_, v)| *v).map_or(Js::Undef, Js::Num)
        }
        StatExpr::Or { .. } => {
            let a = arg(0)?;
            if a.truthy() { a } else { arg(1)? }
        }
        StatExpr::Add { .. } => Js::Num(arg(0)?.num() + arg(1)?.num()),
        StatExpr::Mul { .. } => Js::Num(arg(0)?.num() * arg(1)?.num()),
        StatExpr::Div { .. } => Js::Num(arg(0)?.num() / arg(1)?.num()),
        StatExpr::Fround { .. } => Js::Num(jsmath::fround(arg(0)?.num())),
        StatExpr::Floor { .. } => Js::Num(arg(0)?.num().floor()),
        StatExpr::Abs { .. } => Js::Num(arg(0)?.num().abs()),
        StatExpr::RatioToBase { base, .. } => match base {
            Some(b) if jsmath::truthy(*b) => Js::Num(arg(0)?.num() / b),
            _ => Js::Num(1.0),
        },
        StatExpr::OverrideProduct { field } => Js::Num(
            crate::fire::overrides(&p.model, &state.applied)
                .iter()
                .fold(1.0, |product, o| product * (1.0 + o.base_stat_modifiers.get(field).copied().unwrap_or(0.0))),
        ),
        StatExpr::RecoilSpan { axis, shots, stock_single_only, .. } => recoil_span(p, state, axis == "x", *shots, *stock_single_only, [arg(0)?.num(), arg(1)?.num()])?,
    })
}

/// `tools/recoil_span.mjs` `recoilSpan`: the span on one axis of the build's ADS chart over `shots`; `scales` are that
/// axis' recoil values for full auto and for single shots or bursts. A stock Single-only weapon made automatic is replotted (`convertedRecoilPlan`).
fn recoil_span(p: &Prepared, state: &State, horizontal: bool, shots: usize, stock_single_only: bool, scales: [f64; 2]) -> Result<Js, String> {
    let m = &p.model;
    let Some(profile) = state.references.get("adsRecoilProfileId").and_then(|id| m.recoil_profiles.get(id)) else {
        return Ok(Js::Undef);
    };
    let modes = crate::fire::fire_control(m, &state.applied, 1.0, None)?.supported_modes;
    let trigger = crate::fire::trigger_only(&modes);
    let scale = scales[usize::from(trigger)];
    let (use_single_opening, split_loop) = converted_plan(profile);
    let converted = stock_single_only && modes.iter().any(|mode| mode == "Auto") && (use_single_opening || split_loop);
    let (h, v) = if horizontal { (scale, 1.0) } else { (1.0, scale) };
    let mut points = if trigger {
        crate::chart::trigger_trajectory(profile, h, v, shots)
    } else {
        crate::chart::trajectory(profile, h, v, converted && use_single_opening, shots)
    };
    if converted && split_loop {
        let xs = crate::chart::trajectory(&split_horizontal_profile(profile), h, v, use_single_opening, shots);
        for (point, x) in points.iter_mut().zip(xs) {
            point.0 = x.0;
        }
    }
    if points.len() != shots || points.iter().any(|q| !q.0.is_finite() || !q.1.is_finite()) {
        return Ok(Js::Undef);
    }
    let (mut hi, mut lo) = (0.0, 0.0);
    for q in &points {
        let x = if horizontal { q.0 } else { q.1 };
        hi = jsmath::max(hi, x);
        lo = jsmath::min(lo, x);
    }
    Ok(Js::Num(hi - lo))
}

/// `convertedRecoilPlan`'s `(useSingleOpening, splitLoop)` for a profile; a stock Single-only weapon made automatic
/// is replotted when either holds.
pub fn converted_plan(profile: &crate::model::RecoilProfile) -> (bool, bool) {
    let len = |phase: &Option<crate::model::Phase>, h: bool| {
        phase.as_ref().and_then(|q| if h { q.horizontal.as_ref() } else { q.vertical.as_ref() }).map_or(0, Vec::len)
    };
    let has_opening = len(&profile.continuous, true) > 0 || len(&profile.continuous, false) > 0;
    let use_single_opening = !has_opening && len(&profile.single, true).max(len(&profile.single, false)) > 1;
    let (h_loop, v_loop) = (len(&profile.r#loop, true), len(&profile.r#loop, false));
    (use_single_opening, h_loop > 0 && v_loop > 0 && h_loop != v_loop)
}

/// The native chart uses the vertical loop length for both axes: a split-loop replot takes x from a profile without it.
pub fn split_horizontal_profile(profile: &crate::model::RecoilProfile) -> crate::model::RecoilProfile {
    let mut horizontal_profile = profile.clone();
    if let Some(repeat) = horizontal_profile.r#loop.as_mut() {
        repeat.vertical = Some(Vec::new());
    }
    horizontal_profile
}

/// Every target an expression reads with `value`.
pub fn value_targets(e: &StatExpr, out: &mut Vec<u32>) {
    match e {
        StatExpr::Value { target, fallback } => {
            if !out.contains(target) {
                out.push(*target);
            }
            value_targets(fallback, out);
        }
        StatExpr::RowRead { target, .. } => {
            if !out.contains(target) {
                out.push(*target);
            }
        }
        StatExpr::Or { args }
        | StatExpr::Add { args }
        | StatExpr::Mul { args }
        | StatExpr::Div { args }
        | StatExpr::Fround { args }
        | StatExpr::Floor { args }
        | StatExpr::Abs { args }
        | StatExpr::RatioToBase { args, .. }
        | StatExpr::RecoilSpan { args, .. } => args.iter().for_each(|a| value_targets(a, out)),
        _ => {}
    }
}

/// One detailed-stat limit.
#[derive(Clone, Debug)]
pub struct StatLimit {
    pub id: String,
    /// Index into `model.detailed_stats`.
    pub stat: usize,
    pub limit: f64,
    /// Direction "min": the value must be at least the limit.
    pub minimum: bool,
}

/// The `detailedViolation` term of one limit is zero.
pub fn limit_met(value: Js, limit: f64, minimum: bool) -> bool {
    let v = value.num();
    if !v.is_finite() {
        return false;
    }
    let gap = if minimum { limit - v } else { v - limit };
    jsmath::max(0.0, gap) / jsmath::max(1.0, limit) == 0.0
}

/// Main-stat floors (`minimum_stats`): ids of `optimizer_policy.mjs` `statIds`.
pub const FLOOR_STATS: [(&str, &str); 4] = [("control", "3"), ("handling", "5"), ("stability", "6"), ("accuracy", "4")];

/// One floor: the main attribute's bucket, its raw base and the minimum.
#[derive(Clone, Debug)]
pub struct Floor {
    pub key: String,
    pub main: u32,
    pub base: f64,
    pub minimum: f64,
}

/// Every request constraint. Exact ordinary keeps a build only when all hold.
#[derive(Clone, Debug, Default)]
pub struct Limits {
    pub stats: Vec<StatLimit>,
    /// In request order (`shortfall` sums them in this order).
    pub floors: Vec<Floor>,
    /// `pattern_constraint.maximum`: the pattern component must be at most this.
    pub pattern_max: Option<f64>,
    /// Lowest Recoil's loss at the request's weights must be at most this (the quick build). Lowest Recoil only;
    /// checked where the loss is computed (`Bounder::exact`), not in `meets`.
    pub recoil_max: Option<f64>,
}

impl Limits {
    pub fn any(&self) -> bool {
        !self.stats.is_empty() || !self.floors.is_empty() || self.pattern_max.is_some() || self.recoil_max.is_some()
    }
    /// The main stats a floor reads: `mainAttr[k]`, the bucket over the raw base.
    pub fn floor_value(state: &State, f: &Floor) -> f64 {
        state.numeric.value(f.main, f.base)
    }

    /// `shortfall(stats, minimums)` (`optimizer_policy.mjs`), summed in request order.
    pub fn shortfall(&self, stats: impl Fn(&Floor) -> f64) -> f64 {
        self.floors.iter().fold(0.0, |sum, f| sum + jsmath::max(0.0, f.minimum - stats(f)))
    }

    /// How far a build is past the stat limit it misses most, as a log ratio; None when it meets them all. Speed only (`tune::polish`).
    pub fn past(&self, p: &Prepared, state: &State) -> Result<Option<f64>, String> {
        let mut worst = None;
        for s in &self.stats {
            let v = value(p, state, &p.model.detailed_stats[s.stat].value)?;
            if !limit_met(v, s.limit, s.minimum) {
                worst = Some((v.num() / s.limit).ln().abs().max(worst.unwrap_or(1e-12)));
            }
        }
        Ok(worst)
    }

    /// Exact ordinary's eligibility (`candidateConstraints.eligible`): no detailed violation, shortfall at most 1e-8,
    /// pattern at most the cap.
    pub fn meets(&self, p: &Prepared, state: &State, c: &Components) -> Result<bool, String> {
        if let Some(cap) = self.pattern_max {
            if !(c.pattern <= cap) {
                return Ok(false);
            }
        }
        if !self.floors.is_empty() && !(self.shortfall(|f| Self::floor_value(state, f)) <= 1e-8) {
            return Ok(false);
        }
        for s in &self.stats {
            let v = value(p, state, &p.model.detailed_stats[s.stat].value)?;
            if !limit_met(v, s.limit, s.minimum) {
                return Ok(false);
            }
        }
        Ok(true)
    }
}
