//! The request's reading of a build: which numbers count, and lower bounds of its goal over ranges of them.
use crate::expr::*;
use crate::interval::Iv;
use crate::jsmath;
use crate::model::MappingType;
use crate::rows::Links;
use crate::scorer::Prepared;
pub use crate::stats::Limits;
use std::collections::HashMap;

pub(crate) struct Mapping {
    pub(crate) main: usize,
    pub(crate) target: usize,
    pub(crate) kind: MappingType,
    /// Curve value per integer main value, from `lo`.
    pub(crate) table: Vec<f64>,
    pub(crate) lo: i64,
}

/// The best goal value found so far (f64 bits). It only falls, and every row it cuts ranks after a row already offered.
#[derive(Clone)]
pub struct BestSoFar {
    /// The upper stat limit the goal reads (index into `limits.stats`).
    pub stat: usize,
    pub goal: std::sync::Arc<std::sync::atomic::AtomicU64>,
    /// None: the goal is the stat. Some: it is felt recoil times the stat, and this search answers only for builds whose
    /// recoil loss is at least this (above 0).
    pub loss_floor: Option<f64>,
    /// Builds below the best goal by less than this factor may be cut; 1 is exact.
    pub precision: f64,
    /// (price, slope): past this price a build's goal must be lower by `slope` per point (All-Round's Balanced).
    pub line: Option<(f64, f64)>,
}

impl BestSoFar {
    /// The goal a build at this price has to reach.
    pub fn wanted(&self, price: f64) -> f64 {
        f64::from_bits(self.goal.load(std::sync::atomic::Ordering::Relaxed)) - self.line.map_or(0.0, |(from, slope)| slope * (price - from).max(0.0))
    }
    /// Nothing cut here is below this.
    pub fn goal(&self) -> f64 {
        f64::from_bits(self.goal.load(std::sync::atomic::Ordering::Relaxed)) / self.precision
    }
    /// The stat's greatest value in a build that ranks at or before the best one.
    fn stat_limit(&self) -> f64 {
        match self.loss_floor {
            None => self.goal(),
            Some(floor) => self.goal() / floor.sqrt() * (1.0 + 1e-12),
        }
    }
}

/// Per-request bound evaluator: scored target ids, relevant mappings and their curve tables.
pub struct Evaluator {
    pub target_ids: [u32; SCORED],
    /// Bucket ids of the main attributes that feed a scored target, and their bases.
    pub mains: Vec<u32>,
    pub main_bases: Vec<f64>,
    pub(crate) mappings: Vec<Mapping>,
    pub(crate) fallbacks: [Iv; SCORED],
    pub profiles: Vec<String>,
    pub weights: Vec<(String, f64)>,
    pub(crate) pattern_kind: String,
    /// Does the kick term read the firing schedule (`kickFade`)?
    kick_fades: bool,
    /// Reachable main-attribute range the curve tables cover.
    pub main_range: (i64, i64),
    pub limits: Limits,
    /// Velocity-tuning layer slot of each target that has one (bucket id, slot).
    pub velocity_layers: Vec<(u32, usize)>,
    /// Each limited detailed stat as an interval expression over a box, with its limit.
    pub(crate) stat_bounds: Vec<(BExpr, f64, bool)>,
    /// One search (`QuickSpec::single`, `trade`): what the best build found so far rules out.
    pub best_so_far: Option<BestSoFar>,
    /// Box slots each limited stat reads, in `stat_bounds` order.
    stat_slots: Vec<Vec<usize>>,
    /// Floors: (index into `mains`, base, minimum), in request order.
    floor_mains: Vec<(usize, f64, f64)>,
    /// Targets the limited stats read.
    pub limit_reads: Vec<u32>,
    /// Box slots a stat limit and the loss or a later entry read (`shave`).
    shave_slots: Vec<usize>,
    /// Coupled targets (`couple`): slot pairs (x, y) that every tuning control writes with the same Mult_A values, so
    /// within a layout their Mult_A sums differ by a constant (`Bounder::new` sets them).
    pub links: Links,
    /// Per main (index into `mains`), the mappings of its curves onto `scales` targets (`curve_values`).
    curve_groups: Vec<(usize, Vec<usize>)>,
    /// Per slot, a step every Mult_A term written to it is a whole multiple of (0: none; `Bounder::new` sets them).
    pub lattice: [f64; SCORED],
    /// The joint kick bound's parameters, when it applies (`Bounder::new` sets them).
    pub joint: Option<crate::kick::JointKick>,
    /// The priority list (Lowest Recoil or Custom).
    pub objective: crate::objective::Objective,
    /// Custom: each entry's enclosure over a box, priority 1 first, with its direction (higher: maximized).
    obj_terms: Vec<(ObjBound, bool)>,
    /// Does a limit or entry read a profile reference with more than one reachable value (`Sched::refs` worth computing)?
    pub reads_refs: bool,
    /// Custom: the targets the entries read (loss inputs for pinning and tuning).
    obj_reads: Vec<u32>,
    /// Custom: an entry reads the firing schedule or recoil (a 20-shot span), which are not
    /// enclosed: every recoil input then counts as a loss input.
    obj_recoil: bool,
    /// At least every reachable build's `Components::string_ms` (`Bounder::slowest_string`); infinite until known.
    pub slowest_ms: f64,
    /// Per entry of `profiles`, each shot's recovery factors [H, V] over every reachable schedule
    /// (`Bounder::slowest_string`); empty until known, then any factor in [0, 1] is possible.
    pub recovery: Vec<Vec<[Iv; 2]>>,
    /// The primary Custom entry reads a 20-shot span (its loss inputs include pattern H and V).
    obj_span: bool,
    /// Targets later Custom entries read, and whether one reads a span: tiebreak inputs.
    tail_reads: Vec<u32>,
    tail_span: bool,
}

/// One Custom entry's enclosure: a compiled detailed-stat expression, or a main attribute (index into `mains`, base).
#[derive(Clone, Debug)]
enum ObjBound {
    Expr(BExpr),
    Main(usize, f64),
    Recoil,
    Trade(BExpr),
}

/// Most targets of one main's curves that `Evaluator::curve_values` tests together.
const CURVED: usize = 4;

impl Evaluator {
    /// `main_range`: the integer offsets (added to each main's base) the box may reach; `profiles`: every
    /// recoil profile a build may use; `aiming`: every aiming profile id a build may use.
    /// `reachable`: every profile id a build may resolve each reference key to.
    pub fn new(p: &Prepared, weights: &[(String, f64)], main_range: (i64, i64), profiles: Vec<String>, aiming: &[String], limits: Limits,
        reachable: &HashMap<String, Vec<String>>, objective: crate::objective::Objective) -> Result<Evaluator, String> {
        let t = &p.t;
        let mut target_ids = [u32::MAX; SCORED];
        target_ids[..CORE].copy_from_slice(&[t.recoil_h, t.recoil_v, t.kick_random, t.kick_spring, t.h_shake, t.v_shake, t.ads_time,
            t.sprint_to_fire, t.gun_kick_h, t.gunkick_h, t.gun_kick_v, t.gunkick_v, t.firing_anim]);
        let m = &p.model;
        // Extra slots: the targets limited stats read, and the velocity-tuning layer of those that velocity tunes write.
        let velocity_written: Vec<u32> = m.controls.values().flatten().flat_map(|c| c.functions.iter())
            .filter(|f| f.velocity).flat_map(|f| f.writes.iter().copied()).collect();
        let mut next = CORE;
        let mut velocity_layers: Vec<(u32, usize)> = Vec::new();
        let mut limit_reads = Vec::new();
        let mut stat_reads: Vec<Vec<u32>> = Vec::new();
        let mut take = |target: u32| -> Result<(), String> {
            for (written, layer) in [(!target_ids.contains(&target), false), (velocity_written.contains(&target) && !velocity_layers.iter().any(|(t, _)| *t == target), true)] {
                if !written {
                    continue;
                }
                if next == SCORED {
                    return Err("unsupported: limited stats and objectives read more targets than the box holds".into());
                }
                if layer { velocity_layers.push((target, next)) } else { target_ids[next] = target }
                next += 1;
            }
            Ok(())
        };
        for s in &limits.stats {
            let mut read = Vec::new();
            crate::stats::value_targets(&m.detailed_stats[s.stat].value, &mut read);
            for &target in &read {
                if !limit_reads.contains(&target) {
                    limit_reads.push(target);
                }
                take(target)?;
            }
            stat_reads.push(read);
        }
        // Custom entries' reads take extra slots the same way.
        let mut obj_reads = Vec::new();
        let mut obj_recoil = false;
        let mut obj_span = false;
        let obj_list: Vec<&crate::objective::Term> = if objective.custom {
            std::iter::once(&objective.primary).chain(&objective.tail).collect()
        } else {
            Vec::new()
        };
        // The primary entry's reads are loss inputs; later entries' are tiebreak inputs (`tail_targets`), tuned after
        // the loss is fixed like Lowest Recoil's Handling.
        let mut tail_reads = Vec::new();
        let mut tail_span = false;
        for (i, term) in obj_list.iter().enumerate() {
            let (crate::objective::Term::Detailed { stat, .. } | crate::objective::Term::Trade { stat }) = term else { continue };
            let e = &m.detailed_stats[*stat].value;
            let span = crate::objective::reads_recoil(e);
            obj_recoil |= span;
            *(if i == 0 { &mut obj_span } else { &mut tail_span }) |= span;
            let mut read = Vec::new();
            crate::stats::value_targets(e, &mut read);
            for target in read {
                let list = if i == 0 { &mut obj_reads } else { &mut tail_reads };
                if !list.contains(&target) {
                    list.push(target);
                }
                take(target)?;
            }
        }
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
        // Floors read main attributes: add them to the box's main list.
        let mut floor_mains = Vec::new();
        for f in &limits.floors {
            let k = match mains.iter().position(|&id| id == f.main) {
                Some(i) => i,
                None => {
                    mains.push(f.main);
                    main_bases.push(f.base);
                    mains.len() - 1
                }
            };
            floor_mains.push((k, f.base, f.minimum));
        }
        // Custom main-stat entries read main attributes too.
        let mut obj_main_index = Vec::new();
        for term in &obj_list {
            let crate::objective::Term::Main { target, base, .. } = term else { continue };
            let k = match mains.iter().position(|&id| id == *target) {
                Some(i) => i,
                None => {
                    mains.push(*target);
                    main_bases.push(*base);
                    mains.len() - 1
                }
            };
            obj_main_index.push(k);
        }
        // The kernel default of a target (`baseTargets[target] || 0`) over every reachable profile.
        let default_of = |target: u32| -> Iv {
            let mut v = Iv::point(jsmath::or_zero(p.fixed_targets.get(&target).copied().unwrap_or(0.0)));
            for (key, table) in &p.profile_targets {
                let ids: Vec<String> = reachable.get(key).cloned().unwrap_or_default();
                let mut options: Vec<f64> = ids.iter().map(|id| table.profiles.get(id).unwrap_or(&table.missing))
                    .filter_map(|values| values.get(&target).copied()).collect();
                if options.is_empty() {
                    continue;
                }
                if ids.iter().any(|id| !table.profiles.get(id).unwrap_or(&table.missing).contains_key(&target)) {
                    options.push(p.fixed_targets.get(&target).copied().unwrap_or(0.0));
                }
                let h = options.iter().map(|&x| jsmath::or_zero(x)).fold(None::<Iv>, |acc, x| Some(acc.map_or(Iv::point(x), |a| a.hull(Iv::point(x)))));
                v = h.unwrap_or(v);
            }
            v
        };
        let slot_of = |target: u32| target_ids.iter().position(|&id| id == target);
        let stat_slots: Vec<Vec<usize>> = stat_reads.iter().map(|read| {
            let mut slots: Vec<usize> = read.iter().filter_map(|&id| target_ids.iter().position(|&t| t == id)).collect();
            slots.extend(velocity_layers.iter().filter(|(t, _)| read.contains(t)).map(|&(_, s)| s));
            slots
        }).collect();
        let stat_bounds: Vec<(BExpr, f64, bool)> = limits.stats.iter()
            .map(|s| (compile(&m.detailed_stats[s.stat].value, p, reachable, &slot_of, &velocity_layers, &default_of, &profiles), s.limit, s.minimum))
            .collect();
        let mut mains_left = obj_main_index.into_iter();
        let obj_terms: Vec<(ObjBound, bool)> = obj_list.iter().map(|term| match term {
            crate::objective::Term::Detailed { stat, higher, .. } =>
                (ObjBound::Expr(compile(&m.detailed_stats[*stat].value, p, reachable, &slot_of, &velocity_layers, &default_of, &profiles)), *higher),
            crate::objective::Term::Main { base, higher, .. } => (ObjBound::Main(mains_left.next().unwrap(), *base), *higher),
            crate::objective::Term::RecoilLoss => (ObjBound::Recoil, false),
            crate::objective::Term::Trade { stat } =>
                (ObjBound::Trade(compile(&m.detailed_stats[*stat].value, p, reachable, &slot_of, &velocity_layers, &default_of, &profiles)), false),
            _ => unreachable!("Custom lists hold main and detailed stats and perceived recoil only"),
        }).collect();
        let ads = aiming
            .iter()
            .filter_map(|id| m.aiming_ads_seconds.get(id))
            .map(|v| jsmath::or_zero(v.unwrap_or(f64::NAN)))
            .fold(None::<Iv>, |acc, v| Some(acc.map_or(Iv::point(v), |a| a.hull(Iv::point(v)))))
            .ok_or("no aiming profile")?;
        let f = &m.fallbacks;
        let core_fallbacks = [
            Iv::point(1.0),
            Iv::point(1.0),
            Iv::point(jsmath::or_zero(f.kick_random)),
            Iv::point(jsmath::or_zero(f.kick_spring)),
            Iv::point(1.0),
            Iv::point(1.0),
            ads,
            Iv::point(jsmath::or_zero(f.sprint_to_fire)),
            Iv::point(m.kick_score.reference),
            Iv::point(1.0),
            Iv::point(m.kick_score.reference),
            Iv::point(1.0),
            Iv::point(m.kick_score.row.as_ref().map_or(0.0, |r| r.own)),
        ];
        let mut fallbacks = [Iv::point(0.0); SCORED];
        fallbacks[..CORE].copy_from_slice(&core_fallbacks);
        let mut e = Evaluator {
            target_ids,
            mains,
            main_bases,
            mappings,
            fallbacks,
            profiles,
            weights: weights.to_vec(),
            pattern_kind: m.pattern.kind.clone(),
            kick_fades: m.perceived.fade_ms > 0.0,
            main_range,
            limits,
            velocity_layers,
            reads_refs: stat_bounds.iter().any(|(e, _, _)| e.reads_refs())
                || obj_terms.iter().any(|(t, _)| matches!(t, ObjBound::Expr(e) | ObjBound::Trade(e) if e.reads_refs())),
            stat_bounds,
            best_so_far: None,
            stat_slots,
            floor_mains,
            limit_reads,
            joint: None,
            objective,
            obj_terms,
            obj_reads,
            obj_recoil,
            slowest_ms: f64::INFINITY,
            recovery: Vec::new(),
            obj_span,
            tail_reads,
            tail_span,
            shave_slots: Vec::new(),
            links: Links::default(),
            curve_groups: Vec::new(),
            lattice: [0.0; SCORED],
        };
        let (loss, tail) = (e.core_loss_targets(), e.tail_targets());
        e.shave_slots = e.loss_targets().into_iter().filter(|t| loss.contains(t) || tail.contains(t)).collect();
        Ok(e)
    }

    pub(crate) fn weight(&self, key: &str) -> f64 {
        // Custom objectives score no recoil term unless they list perceived recoil (the request's weights are then
        // the default ones, set by the caller).
        if self.objective.custom && !self.objective.has_recoil() {
            return 0.0;
        }
        crate::formula::weight(&self.weights, key)
    }

    /// Scored targets the loss reads at these weights (stat limits excluded). A zero-weight term reads nothing (its
    /// targets cannot change the loss), except that a pattern cap still reads the pattern's H and V. Keeping an
    /// unread term's targets made its tunings tie in every bound, so pinned tunings enumerated them without end
    /// (pattern weight exactly 0, 2026-12-07).
    pub fn core_loss_targets(&self) -> Vec<usize> {
        let mut v = Vec::new();
        // Custom: perceived recoil below the first entry is a tiebreak (`tail_targets`). As loss inputs, every recoil
        // slider of M4A1 [ADS time, perceived recoil] became a loss control: no certificate in 150 s (2026-12-21).
        if !self.objective.custom || matches!(self.objective.primary, crate::objective::Term::RecoilLoss | crate::objective::Term::Trade { .. }) {
            self.recoil_targets(&mut v);
        }
        if self.limits.pattern_max.is_some() && !v.contains(&H) {
            v.extend([H, V]);
        }
        if self.objective.custom {
            // A span reads its own scale (in `obj_reads`), the schedule (`uses_timing`) and the profile (references);
            // H and V stay as before. Gun Stability reads the kick inputs; nothing an entry reads is camera shake.
            // Counting every recoil input made kick-only tunings loss controls of a vertical-span entry, so its
            // tunings tied 101^k ways (M4A1 Operations lowest vertical: no row in 120 s).
            if self.obj_span {
                v.extend([H, V]);
            }
            for &target in &self.obj_reads {
                if let Some(slot) = self.target_ids.iter().position(|&id| id == target) {
                    if !v.contains(&slot) {
                        v.push(slot);
                    }
                }
                if let Some(&(_, slot)) = self.velocity_layers.iter().find(|(t, _)| *t == target) {
                    if !v.contains(&slot) {
                        v.push(slot);
                    }
                }
            }
        }
        v
    }

    /// Targets the first Custom entry reads (empty for Lowest Recoil).
    pub fn primary_reads(&self) -> &[u32] {
        &self.obj_reads
    }

    /// The perceived recoil score's inputs at these weights (a zero-weight term reads nothing).
    fn recoil_targets(&self, v: &mut Vec<usize>) {
        if self.weight("pattern") > 0.0 {
            v.extend([H, V]);
        }
        if self.weight("kick") > 0.0 {
            // The row picks the coefficients, so a pin with it open could keep the wrong row's best tuning.
            v.extend([KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V, FIRE_ANIM]);
        }
        if self.camera() {
            v.extend([H_SHAKE, V_SHAKE]);
        }
    }

    /// Custom: scored targets only later entries read (tiebreak inputs; the primary's are in `core_loss_targets`).
    pub fn tail_targets(&self) -> Vec<usize> {
        let mut v = Vec::new();
        if self.objective.tail.iter().any(|t| matches!(t, crate::objective::Term::RecoilLoss)) {
            self.recoil_targets(&mut v);
        }
        if self.tail_span {
            v.extend([H, V]);
        }
        for &target in &self.tail_reads {
            if let Some(slot) = self.target_ids.iter().position(|&id| id == target) {
                v.push(slot);
            }
            if let Some(&(_, slot)) = self.velocity_layers.iter().find(|(t, _)| *t == target) {
                v.push(slot);
            }
        }
        v
    }

    /// Scored targets the loss or a stat limit reads at these weights (handling targets excluded unless limited).
    /// Under limits these count as loss inputs for pinning: a pinned core's limit values are then fixed.
    pub fn loss_targets(&self) -> Vec<usize> {
        let mut v = self.core_loss_targets();
        // A recoil cap beside a Custom goal is a limit like the others: a pinned core must fix the recoil too.
        if self.objective.custom && self.limits.recoil_max.is_some() {
            let mut recoil = Vec::new();
            self.recoil_targets(&mut recoil);
            recoil.retain(|t| !v.contains(t));
            v.extend(recoil);
        }
        for &target in &self.limit_reads {
            if let Some(slot) = self.target_ids.iter().position(|&id| id == target) {
                if !v.contains(&slot) {
                    v.push(slot);
                }
            }
            if let Some(&(_, slot)) = self.velocity_layers.iter().find(|(t, _)| *t == target) {
                v.push(slot);
            }
        }
        v
    }

    /// Which relevant mains feed a loss target through a curve mapping, or are floored.
    pub fn loss_mains(&self) -> Vec<bool> {
        self.mains_feeding(&self.loss_targets()).iter().enumerate().map(|(k, &m)| m || self.floor_mains.iter().any(|f| f.0 == k)).collect()
    }

    /// The mains that a curve maps onto one of `targets`, or that a Custom entry reads.
    pub fn mains_feeding(&self, targets: &[usize]) -> Vec<bool> {
        (0..self.mains.len())
            .map(|k| self.mappings.iter().any(|m| m.main == k && targets.contains(&m.target))
                || self.obj_terms.iter().any(|(t, _)| matches!(t, ObjBound::Main(i, _) if *i == k)))
            .collect()
    }

    /// Does the loss read the firing schedule: the chart pattern, weighted or capped, or the kick's fade? Otherwise
    /// nothing reads it, and requiring it before a node pins kept camera-only nodes unpinned (2026-12-07).
    pub fn uses_timing(&self) -> bool {
        self.pattern_kind == "chart" && (self.weight("pattern") > 0.0 || self.limits.pattern_max.is_some() || self.obj_recoil
            || (self.kick_fades && self.weight("kick") > 0.0))
    }

    /// Are the camera terms scored? (Zero-weight terms are dropped from bounds.)
    pub fn camera(&self) -> bool {
        self.weight("camera") > 0.0
    }

    /// Box slots of the targets the limited stats read (velocity layers excluded).
    pub fn limit_slots(&self) -> Vec<usize> {
        self.limit_reads.iter().filter_map(|&id| self.target_ids.iter().position(|&t| t == id)).collect()
    }

    /// Set the coupled pairs; their limited members are shaved too, so a limit on one reaches the other.
    pub fn set_links(&mut self, links: Links) {
        let limited = self.limit_slots();
        for &(x, y, _) in &links.pairs {
            for t in [x, y] {
                if limited.contains(&t) && !self.shave_slots.contains(&t) {
                    self.shave_slots.push(t);
                }
            }
        }
        for &(x, y) in &links.scales {
            for t in [x, y] {
                if limited.contains(&t) && !self.shave_slots.contains(&t) {
                    self.shave_slots.push(t);
                }
            }
        }
        // A target that two curves scale is left out: one curve's values alone do not fix its factor.
        let scaled = |t: usize| links.scales.iter().any(|&(x, y)| t == x || t == y)
            && self.mappings.iter().filter(|m| m.target == t && matches!(m.kind, MappingType::DeltaThenScale)).count() == 1;
        self.curve_groups = (0..self.mains.len())
            .map(|k| (k, (0..self.mappings.len())
                .filter(|&i| self.mappings[i].main == k && matches!(self.mappings[i].kind, MappingType::DeltaThenScale) && scaled(self.mappings[i].target))
                .take(CURVED)
                .collect::<Vec<_>>()))
            .filter(|(_, maps)| !maps.is_empty())
            .collect();
        self.links = links;
    }

    /// Do the same main-attribute curves (at least one) scale both targets? Targets with a velocity layer never pair.
    pub fn same_scale(&self, x: usize, y: usize) -> bool {
        let of = |t: usize| -> Vec<&Mapping> {
            self.mappings.iter().filter(|m| m.target == t && matches!(m.kind, MappingType::DeltaThenScale)).collect()
        };
        let (a, b) = (of(x), of(y));
        let layered = |t: usize| self.velocity_layers.iter().any(|&(id, s)| s == t || id == self.target_ids[t]);
        !a.is_empty() && a.len() == b.len() && !layered(x) && !layered(y)
            && a.iter().zip(&b).all(|(m, n)| m.main == n.main && m.lo == n.lo && m.table == n.table)
    }

    /// How many ADS recoil profiles the chart bound encloses.
    pub fn profile_count(&self) -> usize {
        self.profiles.len()
    }

    /// The index of an ADS recoil profile id in the reachable set the chart bound encloses.
    pub fn profile_index(&self, id: &str) -> Option<usize> {
        self.profiles.iter().position(|x| x == id)
    }
}
