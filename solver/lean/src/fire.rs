//! Fire control and shot timing: the calculator's `n` (fire-control resolution), `t` (SDK timing),
//! `r` (fire rate) and the curves module's shot-interval function `u`.
use crate::fold::State;
use crate::jsmath;
use crate::model::{Model, Override, RawRule};
use crate::scorer::Prepared;

#[derive(Clone, Debug, PartialEq)]
pub enum Rule {
    FirstShots { shots: f64, rpm: f64, sustained: Option<f64> },
    Repeated { shots: f64, rpm: f64, inter_ms: f64, scale_with_rate: bool },
    IntervalScale { scales: Vec<f64>, sustained: f64 },
}

fn positive(x: Option<f64>) -> Option<f64> {
    x.filter(|v| v.is_finite() && *v > 0.0)
}

/// Calculator rule normalization (`curves.d`) applied to an already-normalized rule.
pub fn normalize(rule: &Rule) -> Option<Rule> {
    match rule {
        Rule::IntervalScale { scales, sustained } => {
            let mut out = Vec::with_capacity(scales.len());
            for s in scales {
                out.push(positive(Some(*s))?);
            }
            if out.is_empty() {
                return None;
            }
            Some(Rule::IntervalScale { scales: out, sustained: positive(Some(*sustained))? })
        }
        Rule::FirstShots { shots, rpm, sustained } => {
            if !shots.is_finite() || *shots <= 1.0 || !rpm.is_finite() || *rpm <= 0.0 {
                return None;
            }
            Some(Rule::FirstShots { shots: shots.floor(), rpm: *rpm, sustained: positive(*sustained) })
        }
        Rule::Repeated { shots, rpm, inter_ms, scale_with_rate } => {
            if !shots.is_finite() || *shots <= 1.0 || !rpm.is_finite() || *rpm <= 0.0 {
                return None;
            }
            if !inter_ms.is_finite() || *inter_ms <= 0.0 {
                return None;
            }
            Some(Rule::Repeated { shots: shots.floor(), rpm: *rpm, inter_ms: *inter_ms, scale_with_rate: *scale_with_rate })
        }
    }
}

/// The exporter's normalized form of a raw rule.
fn exported(raw: &RawRule) -> Result<Option<Rule>, String> {
    let Some(r) = &raw.rule else { return Ok(None) };
    let rule = match r.mode.as_str() {
        "firstShotsRpm" => Rule::FirstShots {
            shots: r.shots.ok_or("rule without shots")?,
            rpm: r.rpm.ok_or("rule without rpm")?,
            sustained: r.sustained_rpm,
        },
        "repeatedBurst" => Rule::Repeated {
            shots: r.shots.ok_or("rule without shots")?,
            rpm: r.rpm.ok_or("rule without rpm")?,
            inter_ms: r.inter_burst_ms.ok_or("rule without inter-burst interval")?,
            scale_with_rate: r.scale_with_rate,
        },
        "intervalScaleSequence" => Rule::IntervalScale {
            scales: r
                .interval_scales
                .as_ref()
                .ok_or("rule without scales")?
                .iter()
                .map(|s| s.ok_or("null interval scale"))
                .collect::<Result<_, _>>()?,
            sustained: r.sustained_scale.ok_or("rule without sustained scale")?,
        },
        other => return Err(format!("unknown schedule rule {other}")),
    };
    Ok(Some(rule))
}

/// Calculator `m`: normalize raw rules and scale them by the fire-rate multiplier.
fn scaled(rules: &[RawRule], rate: f64) -> Result<Vec<Rule>, String> {
    if !rate.is_finite() || rate <= 0.0 {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for raw in rules {
        let Some(rule) = exported(raw)? else { continue };
        out.push(match rule {
            Rule::IntervalScale { .. } => rule,
            Rule::Repeated { scale_with_rate: false, .. } => rule,
            Rule::Repeated { shots, rpm, inter_ms, scale_with_rate } => {
                Rule::Repeated { shots, rpm: rpm * rate, inter_ms: inter_ms / rate, scale_with_rate }
            }
            Rule::FirstShots { shots, rpm, sustained } => Rule::FirstShots {
                shots,
                rpm: rpm * rate,
                sustained: match sustained {
                    Some(s) if jsmath::truthy(s) => Some(s * rate),
                    _ => None,
                },
            },
        });
    }
    Ok(out)
}

fn mode_of(rule: &Rule) -> &'static str {
    match rule {
        Rule::FirstShots { .. } => "firstShotsRpm",
        Rule::Repeated { .. } => "repeatedBurst",
        Rule::IntervalScale { .. } => "intervalScaleSequence",
    }
}

/// Calculator `W`: does a rule apply to the selected fire mode?
fn applies(rule: &Rule, selected: Option<&str>) -> bool {
    match rule {
        Rule::Repeated { .. } => selected == Some("Burst"),
        Rule::FirstShots { .. } | Rule::IntervalScale { .. } => selected == Some("Auto"),
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Status {
    Ordinary,
    Modeled,
    ModeOnly,
    Unmodeled,
    Other,
}

fn status_of(text: &str) -> Status {
    match text {
        "ordinary" => Status::Ordinary,
        "modeled" => Status::Modeled,
        "modeOnly" => Status::ModeOnly,
        "unmodeled" => Status::Unmodeled,
        _ => Status::Other,
    }
}

pub struct Sdk {
    pub burst: bool,
    pub fire_interval: f64,
    pub rate_scale: f64,
    pub burst_count: f64,
    pub burst_fire_interval: f64,
    pub burst_fire_cd: f64,
    pub auto_fire_single_interval: f64,
}

/// Calculator `t`: SDK timing read through the build's stats.
pub fn sdk_timing(p: &Prepared, state: &State) -> Option<Sdk> {
    let sdk = p.model.fire_control.sdk.as_ref()?;
    let raw = |v: Option<f64>| v.unwrap_or(f64::NAN);
    let mode = state.value(p.t.fire_rate_mode, Some(if sdk.fire_rate_mode.as_deref() == Some("Burst") { 1.0 } else { 0.0 }));
    Some(Sdk {
        burst: mode == 1.0,
        fire_interval: state.value(p.t.fire_interval, Some(raw(sdk.fire_interval))),
        rate_scale: state.value(p.t.rate_of_fire, Some(1.0)),
        burst_count: raw(sdk.burst_count),
        burst_fire_interval: raw(sdk.burst_fire_interval),
        burst_fire_cd: raw(sdk.burst_fire_cd),
        auto_fire_single_interval: raw(sdk.auto_fire_single_interval),
    })
}

pub struct FireControl {
    pub supported_modes: Vec<String>,
    pub selected: Option<String>,
    pub rules: Vec<Rule>,
    pub status: Status,
}

/// Calculator `s`: overrides of the applied parts whose required items are all applied, fewest requirements first.
pub fn overrides<'a>(model: &'a Model, applied: &[String]) -> Vec<&'a Override> {
    let mut out: Vec<&Override> = applied
        .iter()
        .filter_map(|id| model.items.get(id).and_then(|item| item.r#override.as_ref()))
        .filter(|o| o.requires.iter().all(|r| applied.contains(r)))
        .collect();
    out.sort_by_key(|o| o.requires.len());
    out
}

/// Does a build with these fire modes shoot only single shots or bursts?
pub fn trigger_only(modes: &[String]) -> bool {
    !modes.is_empty() && modes.iter().all(|mode| mode != "Auto")
}

/// Every supported-mode set a build with ADS recoil profile `profile` may have: `fire_control` starts from the stock set and each applied override
/// with modes replaces it, so the result is one of these (a superset: overrides that cannot apply are included).
/// A part that writes the profile reference itself leaves no build on a profile no part writes (the weapon's own), so
/// its modes do not count there (93R: its Weasel kit brings full auto and a profile).
pub fn reachable_mode_sets(model: &Model, profile: &str) -> Vec<Vec<String>> {
    let writes = |item: &crate::model::Item| item.ops.iter().any(|op| {
        op.laser.is_none() && op.reference.as_ref().is_some_and(|r| r.key == "adsRecoilProfileId")
    });
    let own = !model.items.values().any(|item| item.ops.iter().any(|op| op.reference.as_ref().is_some_and(|r| r.value == profile)));
    let fc = &model.fire_control;
    let stock = fc.profile.as_ref().and_then(|p| p.supported_modes.clone()).unwrap_or_else(|| fc.supported_modes.clone());
    let mut sets = vec![stock];
    for o in model.items.values().filter(|item| !(own && writes(item))).filter_map(|item| item.r#override.as_ref()) {
        if let Some(m) = &o.supported_modes {
            if !sets.contains(m) {
                sets.push(m.clone());
            }
        }
    }
    sets
}

/// Calculator `n(pack, appliedParts, rateMultiplier, null, sdk)`.
pub fn fire_control(model: &Model, applied: &[String], rate: f64, sdk: Option<&Sdk>) -> Result<FireControl, String> {
    let fc = &model.fire_control;
    let profile = fc.profile.as_ref();
    let mut modes: Vec<String> = match profile.and_then(|p| p.supported_modes.as_ref()) {
        Some(m) => m.clone(),
        None => fc.supported_modes.clone(),
    };
    let empty: Vec<RawRule> = Vec::new();
    let mut rules: &Vec<RawRule> = profile.map(|p| &p.rules).unwrap_or(&empty);
    let mut status = match profile.and_then(|p| p.schedule_status.as_deref()) {
        Some(s) if !s.is_empty() => status_of(s),
        _ if fc.unmodeled_weapon => Status::Unmodeled,
        _ => Status::Ordinary,
    };
    let active = overrides(model, applied);
    for o in &active {
        if let Some(m) = &o.supported_modes {
            modes = m.clone();
        }
        match o.schedule_policy.as_deref() {
            Some("clear") => rules = &empty,
            Some("replace") => rules = o.rules.as_ref().unwrap_or(&empty),
            _ => {}
        }
        if o.schedule_policy.as_deref() == Some("clear") {
            status = Status::Ordinary;
        } else if !rules.is_empty() {
            status = Status::Modeled;
        }
    }
    if applied.iter().any(|id| model.items.get(id).is_some_and(|item| item.unmodeled)) {
        status = Status::Unmodeled;
    }
    let f = scaled(rules, rate)?;
    let hint = if sdk.is_some_and(|s| s.burst) && status != Status::Unmodeled { Status::Modeled } else { status };
    // Calculator `U`: the default fire mode.
    let selected: Option<String> = if modes.iter().any(|m| m == "Auto") {
        Some("Auto".into())
    } else if modes.iter().any(|m| m == "Burst")
        && (hint == Status::Modeled || f.iter().any(|r| matches!(r, Rule::Repeated { .. })))
    {
        Some("Burst".into())
    } else {
        modes.first().cloned()
    };
    let sel = selected.as_deref();
    let filtered: Vec<Rule> = f.into_iter().filter(|r| applies(r, sel)).collect();
    let special = active.iter().any(|o| o.has_rules)
        || rules.iter().any(|r| matches!(r.raw_mode.as_deref(), Some("firstShotsRpm") | Some("intervalScaleSequence")))
        || status == Status::Unmodeled;
    if let (Some(sdk), false) = (sdk, special) {
        let burst = sel == Some("Burst") && sdk.burst;
        let modeled = burst && sdk.burst_count > 1.0 && sdk.burst_fire_interval > 0.0 && sdk.burst_fire_cd > 0.0;
        let rules = if modeled {
            vec![Rule::Repeated {
                shots: sdk.burst_count,
                rpm: 60.0 / (sdk.burst_fire_interval * sdk.rate_scale),
                inter_ms: sdk.burst_fire_cd * sdk.rate_scale * 1e3,
                scale_with_rate: false,
            }]
        } else {
            Vec::new()
        };
        let status = if sel == Some("Burst") {
            if modeled { Status::Modeled } else { Status::ModeOnly }
        } else {
            Status::Ordinary
        };
        let _ = sdk.auto_fire_single_interval;
        let _ = sdk.fire_interval;
        return Ok(FireControl { supported_modes: modes, selected, rules, status });
    }
    let status = if sel == Some("Burst") && !filtered.iter().any(|r| matches!(r, Rule::Repeated { .. })) {
        Status::ModeOnly
    } else {
        status
    };
    Ok(FireControl { supported_modes: modes, selected, rules: filtered, status })
}

/// Calculator `r`: fire rate in rounds per minute.
pub fn fire_rate(p: &Prepared, state: &State, legacy: f64) -> f64 {
    let interval = p.model.fire_control.fire_interval_seconds;
    let r = state.value(p.t.fire_interval, Some(interval)) * state.value(p.t.rate_of_fire, Some(1.0));
    if !r.is_finite() || r <= 0.0 { 0.0 } else { 60.0 / r * legacy }
}

/// Curves `u(timeline, shot)`: the interval in milliseconds before `shot` (2-based).
pub fn shot_interval(fc: &FireControl, fire_rate: f64, shot: f64) -> f64 {
    let r = if fire_rate.is_finite() && fire_rate > 0.0 { fire_rate } else { 0.0 };
    let selected = fc.selected.as_deref();
    let rules: Vec<Rule> = fc
        .rules
        .iter()
        .filter_map(normalize)
        .filter(|rule| selected.is_none() || applies(rule, selected))
        .collect();
    let repeated = rules.iter().find(|r| mode_of(r) == "repeatedBurst");
    let first = rules.iter().find(|r| mode_of(r) == "firstShotsRpm");
    let interval = rules.iter().find(|r| mode_of(r) == "intervalScaleSequence");
    let n = jsmath::or_zero(shot);
    let u = jsmath::max(2.0, (if n == 0.0 { 2.0 } else { n }).floor());
    if let Some(Rule::Repeated { shots, rpm, inter_ms, .. }) = repeated {
        return if (u - 1.0) % shots == 0.0 { *inter_ms } else { 6e4 / rpm };
    }
    if let Some(Rule::FirstShots { shots, rpm, .. }) = first {
        if u <= *shots {
            return 6e4 / rpm;
        }
    }
    if let Some(Rule::IntervalScale { scales, sustained }) = interval {
        let index = (u - 2.0) as usize;
        let e = scales.get(index).copied().unwrap_or(*sustained);
        return if r > 0.0 { 6e4 / r * e } else { 0.0 };
    }
    let d = match first {
        Some(Rule::FirstShots { sustained: Some(s), .. }) if jsmath::truthy(*s) => *s,
        _ => r,
    };
    if d > 0.0 { 6e4 / d } else { 0.0 }
}
