//! One question: a model, and what to ask of it.
use std::sync::Arc;
use crate::bounds::{Evaluator, Limits};
use crate::legal::Legality;
use crate::model::{Model, Modifier};
use crate::nodes::Bounder;
use crate::objective::{Objective, TermSpec};
use crate::packages::request_directions;
use crate::reduce::Directions;
use crate::rows::Rows;
use crate::scorer::{default_weights, Prepared};
use crate::tune::Row;
use crate::stats::{Floor, StatLimit, FLOOR_STATS};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

/// `stat`: a stat limit of the request, lower is better, set to a value some build is known to reach. `precision`: the
/// result is certified when nothing below its value / precision fits.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickSpec {
    pub stat: String,
    pub precision: f64,
    /// Look for a slightly faster build before each proof, and try two swaps at once: pays off when the recoil cap leaves
    /// room (All-Round), costs Low Recoil time (2026-12-27).
    #[serde(default)]
    pub pairs: bool,
    /// Percent for percent: the least felt recoil times the stat, the recoil cap a ceiling (`trade_search`).
    #[serde(default)]
    pub trade: bool,
    /// With `trade`: then the steadiest build that trades nearly as well (`steadiest`).
    #[serde(default)]
    pub steady: Option<Steady>,
    /// With `trade`: then Min and Balanced, by price (`trade_tiers`). The highest value of `stat` a Min may have.
    #[serde(default)]
    pub tiers: Option<f64>,
    /// With `trade`: then up to two alternates in what is left of the time (`trade_alternates`).
    #[serde(default)]
    pub apart: bool,
    /// With `trade` and `tiers`: Max is the cheapest build whose trade is at most this times the best one found (Auto budget).
    #[serde(default)]
    pub cheapest: Option<f64>,
    /// Also find up to two alternates (`quick_alternates`).
    #[serde(default)]
    pub alternates: Option<QuickAlternates>,
}

/// `slack`: how much worse than the found trade the steadier build may trade. `floor`: the loss below which steadiness no
/// longer counts, only the trade.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Steady {
    pub slack: f64,
    pub floor: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickAlternates {
    /// An alternate's loss is at most this times the least loss of any build that differs enough.
    pub loss_ratio: f64,
    /// Stat limits that rise to that least-loss build's own value where it is higher.
    pub limits: Vec<(String, f64)>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SolveRequest {
    pub weights: HashMap<String, f64>,
    #[serde(default)]
    pub stat_limits: HashMap<String, f64>,
    /// `minimum_stats` as ordered pairs (`shortfall` sums in request order).
    #[serde(default)]
    pub minimum_stats: Vec<(String, f64)>,
    /// `pattern_constraint.maximum` (`createPatternConstraint`, computed by the front door).
    #[serde(default)]
    pub pattern_max: Option<f64>,
    /// Lowest Recoil only: the loss must be at most this (the quick build, `tools/quick_build.mjs`).
    #[serde(default)]
    pub recoil_max: Option<f64>,
    /// Tighten one stat limit as far as some build still meets every limit and `recoil_max`, then return the lowest recoil
    /// at that limit (the quick build).
    #[serde(default)]
    pub quick: Option<QuickSpec>,
    /// Custom priority list (`preset: 'custom'`); absent: Lowest Recoil.
    #[serde(default)]
    pub objective: Option<Vec<TermSpec>>,
    /// Search and report Max alone (an all-weapons "lowest X" table needs nothing else).
    #[serde(default)]
    pub max_only: bool,
    /// Auto budget: Max is the cheapest build that scores nearly as well as the best; then Min and Balanced.
    #[serde(default)]
    pub nearly: Option<Nearly>,
    /// Operations: Max and up to two alternates that differ in enough parts, instead of Min and Balanced.
    #[serde(default)]
    pub alternates: bool,
}

/// Max's loss may be `ratio` times the best loss, plus `plus`. `best`: the best loss where a search has shown it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Nearly {
    pub ratio: f64,
    #[serde(default)]
    pub plus: f64,
    #[serde(default)]
    pub best: Option<f64>,
}

/// The request's constraints (`tools/optimizer_policy.mjs` semantics), and the stat-limit ids ignored on this weapon
/// (the pack lacks data the stat requires, as `ignoredStatIds` reports).
fn parse_limits(p: &Prepared, request: &SolveRequest) -> Result<(Limits, Vec<String>), String> {
    let m = &p.model;
    let mut limits = Limits::default();
    let mut ignored = Vec::new();
    let mut ids: Vec<&String> = request.stat_limits.keys().collect();
    ids.sort();
    for id in ids {
        let value = request.stat_limits[id];
        let Some(stat) = m.detailed_stats.iter().position(|s| &s.id == id) else {
            return Err(format!("stat_limits requires known detailed stats: {id} is not in the model's registry"));
        };
        if !value.is_finite() || value < 0.0 {
            return Err("stat_limits requires known detailed stats and finite nonnegative values".into());
        }
        let s = &m.detailed_stats[stat];
        if !s.available {
            ignored.push(id.clone());
            continue;
        }
        limits.stats.push(StatLimit { id: id.clone(), stat, limit: value, minimum: s.direction == "min" });
    }
    for (key, minimum) in &request.minimum_stats {
        let Some(&(_, main)) = FLOOR_STATS.iter().find(|(k, _)| k == key) else {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        };
        if !minimum.is_finite() || *minimum < 0.0 {
            return Err("minimum_stats accepts nonnegative control, handling, stability and accuracy only".into());
        }
        let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
        let target = m.targets.iter().position(|t| *t == name).ok_or_else(|| format!("model lacks {name}"))? as u32;
        let base = m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
        limits.floors.push(Floor { key: key.clone(), main: target, base, minimum: *minimum });
    }
    if let Some(cap) = request.pattern_max {
        if !cap.is_finite() {
            return Err("pattern cap must be finite".into());
        }
        limits.pattern_max = Some(cap);
    }
    if let Some(cap) = request.recoil_max {
        if !cap.is_finite() || request.objective.is_some() {
            return Err("recoil cap must be finite and applies to Lowest Recoil only".into());
        }
        limits.recoil_max = Some(cap);
    }
    Ok((limits, ignored))
}

/// A model and a request, parsed and checked.
pub struct Question {
    pub p: Prepared,
    pub request: SolveRequest,
    pub limits: Limits,
    /// Stat limits this weapon has no data for.
    pub ignored: Vec<String>,
    pub objective: Objective,
    /// The recoil weights in the preset's key order.
    pub weights: Vec<(String, f64)>,
}

impl Question {
    pub fn new(model: &str, request: &str) -> Result<Question, String> {
        let request: SolveRequest = serde_json::from_str(request).map_err(|e| {
            format!("bad request: {e}. Bans, locks and the budget belong in the exported model: use tools/rust_solve.mjs, or exportModel's request")
        })?;
        let p = Prepared::new(Model::parse(model)?)?;
        let (limits, ignored) = parse_limits(&p, &request)?;
        let objective = match &request.objective {
            Some(specs) => Objective::parse(&p, specs)?,
            None => Objective::recoil(),
        };
        // A Custom perceived recoil entry scores Lowest Recoil at the default weights, whatever the request carries.
        let weights = if objective.has_recoil() {
            default_weights(&p.model.perceived)
        } else {
            ["pattern", "camera", "kick"].iter().map(|k| (k.to_string(), request.weights.get(*k).copied().unwrap_or(0.0))).collect()
        };
        Ok(Question { p, request, limits, ignored, objective, weights })
    }

    /// Warfare has no prices.
    pub fn budget(&self) -> Result<f64, String> {
        if self.p.model.mode == "mp" { Ok(0.0) } else { self.p.model.mounts.budget.ok_or("Detonation or Operations budget required".into()) }
    }

    /// Every id a build may resolve this profile reference to: the weapon's own first.
    fn reachable(&self, key: &str) -> Vec<String> {
        let m = &self.p.model;
        let mut v: Vec<String> = m.references.get(key).cloned().flatten().into_iter().collect();
        for r in m.items.values().flat_map(|item| &item.ops).filter_map(|op| op.reference.as_ref()) {
            if r.key == key && !v.contains(&r.value) {
                v.push(r.value.clone());
            }
        }
        v
    }

    /// The bounds of this question, or of one that differs in its limits or its goal.
    pub fn evaluator(&self, limits: Limits, objective: Objective) -> Result<Evaluator, String> {
        let reachable = self.p.model.references.keys().map(|k| (k.clone(), self.reachable(k))).collect();
        Evaluator::new(&self.p, &self.weights, (-400, 400), self.reachable("adsRecoilProfileId"), &self.reachable("aimingProfileId"), limits, &reachable, objective)
    }

    /// The bounds over these decisions.
    pub fn bounder(&self, legality: &Legality, limits: Limits, objective: Objective, budget: f64) -> Result<Bounder, String> {
        let mut eval = self.evaluator(limits, objective)?;
        let rows = Arc::new(Rows::new(&self.p, legality, &mut eval)?);
        Bounder::new(&self.p, legality, rows, eval, budget)
    }

    /// The stat limit that a quick build tightens or trades against.
    pub fn quick_stat(&self) -> Result<usize, String> {
        let stat = &self.request.quick.as_ref().ok_or("not a quick question")?.stat;
        self.limits.recoil_max.ok_or("a quick build needs a recoil cap")?;
        self.limits.stats.iter().position(|s| s.id == *stat && !s.minimum).ok_or("quick needs a stat limit on its stat, lower is better".into())
    }

    /// A build's value of the i-th limited stat.
    pub fn limited(&self, i: usize, r: &Row) -> Result<f64, String> {
        let p = &self.p;
        let (mounted, _) = p.graph.mount(&p.model.mounts, &r.config)?;
        let state = crate::fold::evaluate(p, &mounted, &r.tunes)?;
        Ok(crate::stats::value(p, &state, &p.model.detailed_stats[self.limits.stats[i].stat].value)?.num())
    }

    pub fn directions(&self, eval: &Evaluator) -> Directions {
        Directions::new(&self.p.model, eval, &request_directions(&self.p.model, &self.limits, &self.objective))
    }

    /// Does the answer hold builds told apart by their parts?
    pub fn told_apart(&self) -> bool {
        let r = &self.request;
        r.alternates && !r.max_only && self.p.model.mode != "mp" || r.quick.as_ref().is_some_and(|q| q.alternates.is_some())
    }

    /// Targets a slider adds something other than a small whole number to: sums there depend on their order.
    pub fn inexact(&self) -> HashSet<u32> {
        let whole = |v: &f64| !v.is_finite() || v.fract() == 0.0 && v.abs() <= (1u64 << 20) as f64;
        self.p.model.controls.values().flatten().filter(|c| c.present).flat_map(|c| crate::rows::control_functions(&self.p, c))
            .filter(|(_, modifier, values)| *modifier == Modifier::Add && !values.iter().all(whole)).flat_map(|(writes, ..)| writes).collect()
    }
}
