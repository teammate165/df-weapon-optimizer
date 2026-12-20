//! Lowest Recoil scoring of one build: components (pattern, camera, kick, ADS, sprint to fire),
//! the weighted loss and the handling tiebreak, as `presets.recoil` computes them.
use crate::chart::{self, Point};
use crate::fire;
use crate::fold::{self, State, Tunes};
use crate::jsmath;
use crate::model::{Model, ProfileTargets};
pub use crate::mounts::MountedNode;
use crate::mounts::MountGraph;
use std::collections::HashMap;

/// Target ids the scoring path reads by name.
pub struct Targets {
    pub recoil_h: u32,
    pub recoil_v: u32,
    pub h_shake: u32,
    pub v_shake: u32,
    pub kick_random: u32,
    pub kick_spring: u32,
    pub ads_time: u32,
    pub sprint_to_fire: u32,
    pub fire_interval: u32,
    pub rate_of_fire: u32,
    pub fire_rate_mode: u32,
    /// Gun Stability scale targets (`GGunKickH`, `GGunkickH`, `GGunKickV`, `GGunkickV`).
    pub gun_kick_h: u32,
    pub gunkick_h: u32,
    pub gun_kick_v: u32,
    pub gunkick_v: u32,
    /// The firing-animation row that picks the kick score's coefficients.
    pub firing_anim: u32,
}

pub struct ConvertedProfileTargets {
    pub missing: HashMap<u32, f64>,
    pub profiles: HashMap<String, HashMap<u32, f64>>,
}

pub struct Prepared {
    pub model: Model,
    pub target_count: usize,
    pub t: Targets,
    pub fixed_targets: HashMap<u32, f64>,
    pub profile_targets: Vec<(String, ConvertedProfileTargets)>,
    pub graph: MountGraph,
    pub baseline: Components,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Components {
    pub pattern: f64,
    pub camera: f64,
    pub kick: f64,
    pub ads_seconds: f64,
    pub sprint_to_fire_seconds: f64,
    pub horizontal_speed: Option<f64>,
}

impl Components {
    fn get(&self, key: &str) -> Result<f64, String> {
        match key {
            "pattern" => Ok(self.pattern),
            "camera" => Ok(self.camera),
            "kick" => Ok(self.kick),
            other => Err(format!("unknown weight {other}")),
        }
    }
}

pub struct Scored {
    pub components: Components,
    pub loss: f64,
    pub handling: f64,
    pub cost: f64,
    pub mounted: Vec<MountedNode>,
}

fn convert(map: &HashMap<String, f64>) -> Result<HashMap<u32, f64>, String> {
    map.iter()
        .map(|(k, v)| k.parse::<u32>().map(|k| (k, *v)).map_err(|_| format!("bad target id {k}")))
        .collect()
}

impl Prepared {
    pub fn new(model: Model) -> Result<Prepared, String> {
        let id = |name: &str| -> Result<u32, String> {
            model.targets.iter().position(|t| t == name).map(|i| i as u32).ok_or_else(|| format!("model lacks target {name}"))
        };
        let t = Targets {
            recoil_h: id("GRecoil_H")?,
            recoil_v: id("GRecoil_V")?,
            h_shake: id("GRecoil_HShake")?,
            v_shake: id("GRecoil_VShake")?,
            kick_random: id("GGunkickRandom")?,
            kick_spring: id("GGunkickSpring")?,
            ads_time: id("GAiming_ADSTime")?,
            sprint_to_fire: id("GSprintToFireTime")?,
            fire_interval: id("FireInterval")?,
            rate_of_fire: id("GRateOfFire")?,
            fire_rate_mode: id("FireRateMode")?,
            gun_kick_h: id("GGunKickH")?,
            gunkick_h: id("GGunkickH")?,
            gun_kick_v: id("GGunKickV")?,
            gunkick_v: id("GGunkickV")?,
            firing_anim: id("WeaponAppearanceTable.FiringAnimId")?,
        };
        let fixed_targets = convert(&model.base_targets.fixed)?;
        let mut profile_targets = Vec::new();
        let mut keys: Vec<&String> = model.base_targets.by_reference.keys().collect();
        keys.sort();
        for key in keys {
            let ProfileTargets { missing, profiles } = &model.base_targets.by_reference[key];
            let profiles = profiles
                .iter()
                .map(|(id, values)| convert(values).map(|v| (id.clone(), v)))
                .collect::<Result<_, _>>()?;
            profile_targets.push((key.clone(), ConvertedProfileTargets { missing: convert(missing)?, profiles }));
        }
        let graph = MountGraph::new(&model.mounts, &model.weapon_id)?;
        let target_count = model.targets.len();
        let mut prepared = Prepared {
            model,
            target_count,
            t,
            fixed_targets,
            profile_targets,
            graph,
            baseline: Components::default(),
        };
        // The stock baseline: computed here and checked against the exporter's JS baseline.
        let (mounted, _) = prepared.graph.mount(&prepared.model.mounts, &[])?;
        let state = fold::evaluate(&prepared, &mounted, &Tunes::new())?;
        let baseline = components(&prepared, &state)?;
        for (key, value) in [
            ("pattern", baseline.pattern),
            ("camera", baseline.camera),
            ("kick", baseline.kick),
            ("ads_seconds", baseline.ads_seconds),
            ("sprint_to_fire_seconds", baseline.sprint_to_fire_seconds),
        ] {
            let expected = prepared.model.baseline.get(key).and_then(|v| v.as_f64());
            if expected.map(f64::to_bits) != Some(value.to_bits()) {
                return Err(format!("stock baseline {key} {value:?} differs from the exporter's {expected:?}"));
            }
        }
        prepared.baseline = baseline;
        Ok(prepared)
    }

    /// Score one configuration (purchased slot items) with tuning, under the given weights (ordered pairs).
    pub fn score(&self, config: &[(String, String)], tunes: &Tunes, weights: &[(String, f64)]) -> Result<Scored, String> {
        let (mounted, cost) = self.graph.mount(&self.model.mounts, config)?;
        let state = fold::evaluate(self, &mounted, tunes)?;
        let components = components(self, &state)?;
        let (loss, handling) = objectives(&components, &self.baseline, weights)?;
        Ok(Scored { components, loss, handling, cost, mounted })
    }
}

fn require_profile(p: &Prepared, table: &str, id: Option<&String>) -> Result<(), String> {
    let id = id.ok_or_else(|| format!("no {table} profile reference"))?;
    if p.model.profile_ids.get(table).is_some_and(|ids| ids.contains(id)) {
        Ok(())
    } else {
        Err(format!("missing {table} profile {id}"))
    }
}

/// Shot timing of a chart pattern: the single-shot opening flag and each shot's time in ms (first shot at 0).
#[derive(Clone, Debug)]
pub struct ChartTiming {
    pub single: bool,
    pub times: Vec<f64>,
}

/// The chart pattern's firing schedule for a build state (the timing half of `raw`'s chart branch).
/// It reads only the timing targets and the applied items' special-fire overrides.
pub fn chart_timing(p: &Prepared, state: &State, count: usize) -> Result<ChartTiming, String> {
    let m = &p.model;
    let legacy = fire::overrides(m, &state.applied).iter().fold(1.0, |rate, o| rate * (1.0 + o.fire_rate));
    let rpm = fire::fire_rate(p, state, legacy);
    let interval = m.fire_control.fire_interval_seconds;
    let base_rpm_guarded = if interval > 0.0 { 60.0 / interval } else { 0.0 };
    let modes = fire::fire_control(m, &state.applied, if base_rpm_guarded > 0.0 { rpm / base_rpm_guarded } else { 1.0 }, None)?
        .supported_modes;
    let single = modes.len() == 1 && modes[0] == "Single";
    let base_rpm = 60.0 / interval;
    let sdk = fire::sdk_timing(p, state);
    let fc = fire::fire_control(m, &state.applied, rpm / base_rpm, sdk.as_ref())?;
    match fc.status {
        fire::Status::Unmodeled | fire::Status::ModeOnly => {
            return Err("Candidate scoring protocol unavailable: Source firing schedule is not modeled".into());
        }
        _ => {}
    }
    if fc.selected.as_deref() != Some("Auto") {
        return Err("Candidate scoring protocol unavailable: Weapon requires a prescribed single/burst trigger cadence".into());
    }
    let mut elapsed = 0.0;
    let mut times = Vec::with_capacity(count);
    for index in 0..count {
        if index > 0 {
            let gap = fire::shot_interval(&fc, rpm, (index + 1) as f64);
            if !(gap.is_finite() && gap > 0.0) {
                return Err("Invalid source firing interval".into());
            }
            elapsed += gap;
        }
        times.push(elapsed);
    }
    Ok(ChartTiming { single, times })
}

/// `presets.recoil` `raw`: the score components of a build state.
pub fn components(p: &Prepared, state: &State) -> Result<Components, String> {
    let m = &p.model;
    let h = state.value(p.t.recoil_h, Some(1.0));
    let v = state.value(p.t.recoil_v, Some(1.0));
    let mut horizontal_speed = None;
    let pattern = match m.pattern.kind.as_str() {
        "chart" => {
            let refs = &state.references;
            for (table, key) in [
                ("bullet", "bulletProfileId"),
                ("movement", "movementProfileId"),
                ("aiming", "aimingProfileId"),
                ("spread", "waistSpreadProfileId"),
                ("recoil", "waistRecoilProfileId"),
                ("spread", "adsSpreadProfileId"),
                ("recoil", "adsRecoilProfileId"),
            ] {
                require_profile(p, table, refs.get(key))?;
            }
            let profile = &m.recoil_profiles[&refs["adsRecoilProfileId"]];
            let timing = chart_timing(p, state, 20)?;
            let trace = chart::trajectory(profile, h, v, timing.single, 20);
            let points: Vec<Point> =
                trace.iter().zip(&timing.times).map(|(&(x, y), &time_ms)| Point { time_ms, x, y }).collect();
            let horizontal = jsmath::max_of(points.iter().map(|q| q.x.abs()));
            let vertical = jsmath::max_of(points.iter().map(|q| q.y)) - jsmath::min_of(points.iter().map(|q| q.y));
            if !horizontal.is_finite() || !vertical.is_finite() {
                return Err("Invalid recoil scoring trajectory".into());
            }
            let speed = chart::fastest_horizontal_speed(&points)?;
            horizontal_speed = Some(speed);
            let [mh, mv] = profile.random;
            vertical * mv + chart::speed_multiplier(speed)? * (horizontal * mh)
        }
        "trigger" => {
            if m.pattern.chart == Some(true) {
                let id = state.references.get("adsRecoilProfileId").ok_or("no recoil profile reference")?;
                let profile = m.recoil_profiles.get(id).ok_or("Missing trigger recoil profile")?;
                let shots = m.pattern.shots.ok_or("trigger pattern without shots")? as usize;
                let trace = chart::trajectory(profile, h, v, m.pattern.single == Some(true), shots);
                let mx = jsmath::max(0.0, jsmath::max_of(trace.iter().map(|q| q.0.abs())));
                let my = jsmath::max(0.0, jsmath::max_of(trace.iter().map(|q| q.1)));
                let ny = jsmath::min(0.0, jsmath::min_of(trace.iter().map(|q| q.1)));
                let [mh, mv] = profile.random;
                mx * mh + my * mv - ny * mv
            } else {
                jsmath::hypot(h, v)
            }
        }
        "legacy" => jsmath::hypot(h, v),
        other => return Err(format!("unknown pattern model {other}")),
    };
    let aiming = state.references.get("aimingProfileId").ok_or("no aiming profile reference")?;
    let ads_fallback = m.aiming_ads_seconds.get(aiming).ok_or("missing aiming profile")?.unwrap_or(f64::NAN);
    Ok(Components {
        pattern,
        camera: jsmath::hypot(state.value(p.t.h_shake, Some(1.0)), state.value(p.t.v_shake, Some(1.0))),
        kick: kick_score(p, &|id, fallback| state.value(id, Some(fallback)))?,
        ads_seconds: state.value(p.t.ads_time, Some(ads_fallback)),
        sprint_to_fire_seconds: state.value(p.t.sprint_to_fire, Some(m.fallbacks.sprint_to_fire)),
        horizontal_speed,
    })
}

/// `tools/kick_score.mjs` `kickScore`, in its operation order (bit for bit with V8; no FMA).
pub fn kick_score(p: &Prepared, value: &dyn Fn(u32, f64) -> f64) -> Result<f64, String> {
    let k = &p.model.kick_score;
    let a = k.axes_at(value(p.t.firing_anim, k.row.as_ref().map_or(0.0, |r| r.own)))?;
    let random = value(p.t.kick_random, k.fallbacks.random);
    let spring = value(p.t.kick_spring, k.fallbacks.spring);
    let gh = (value(p.t.gun_kick_h, k.reference) * value(p.t.gunkick_h, 1.0)) / k.reference;
    let gv = (value(p.t.gun_kick_v, k.reference) * value(p.t.gunkick_v, 1.0)) / k.reference;
    let h = gh * ((a.h.random * random + a.h.spring * spring) + a.h.constant);
    let v = gv * ((a.v.random * random + a.v.spring * spring) + a.v.constant);
    Ok(h * h + v * v)
}

/// `score` and `handlingLoss`: the weighted loss (lower is better) and the handling tiebreak. Kick enters the sum
/// absolute; when it is weighted the sum is divided by its stock value (stock scores 100), otherwise by the weight
/// total (`tools/optimizer_presets.mjs` `score`).
pub fn objectives(c: &Components, baseline: &Components, weights: &[(String, f64)]) -> Result<(f64, f64), String> {
    let mut keys: Vec<&str> = weights.iter().map(|(k, _)| k.as_str()).collect();
    keys.sort();
    if keys != ["camera", "kick", "pattern"] || weights.iter().any(|(_, w)| !w.is_finite() || *w < 0.0) {
        return Err("Invalid weights".into());
    }
    let total = weights.iter().fold(0.0, |sum, (_, w)| sum + w);
    if !total.is_finite() || total <= 0.0 {
        return Err("Weights must have a finite, positive total".into());
    }
    let weighted_sum = |comp: &Components| -> Result<f64, String> {
        let mut sum = 0.0;
        for (key, weight) in weights {
            if *weight == 0.0 {
                continue;
            }
            let base = if key == "kick" { 1.0 } else { baseline.get(key)? };
            if base == 0.0 {
                return Err("Cannot normalize zero baseline".into());
            }
            sum += weight * comp.get(key)? / base;
        }
        Ok(sum)
    };
    let sum = weighted_sum(c)?;
    let kick_weighted = weights.iter().any(|(k, w)| k == "kick" && *w != 0.0);
    let normalizer = if kick_weighted { weighted_sum(baseline)? } else { total };
    if !(normalizer > 0.0) || !normalizer.is_finite() {
        return Err("Cannot normalize zero baseline".into());
    }
    let loss = 100.0 * sum / normalizer;
    let ratio = |value: f64, base: f64| if base > 0.0 { value / base } else { value };
    let handling = 50.0 * (ratio(c.ads_seconds, baseline.ads_seconds) + ratio(c.sprint_to_fire_seconds, baseline.sprint_to_fire_seconds));
    Ok((loss, handling))
}
