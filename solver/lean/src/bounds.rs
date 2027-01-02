//! The request's reading of a build: which numbers count, and lower bounds of its goal over ranges of them.
use crate::expr::*;
use crate::formula;
use crate::chart;
use crate::chart_bound::*;
use crate::interval::{down, up, Iv};
use crate::jsmath;
use crate::model::MappingType;
use crate::rows::{BoxIn, Pairs, Timing, MAIN_SETS};
use crate::scorer::{objectives, Components, Prepared};
pub use crate::stats::Limits;
use std::collections::HashMap;

#[derive(Clone)]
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

/// Halvings in `Evaluator::split_mains`: 6, 12 and 32 took the same time (M4A1 and AKM ADS limits, 2026-12-26).
const MAIN_SPLITS: usize = 6;

/// Cut each main's range to what the carried sums leave. False: nothing is left.
fn clip_mains(b: &mut BoxIn) -> bool {
    for (set, &(lo, hi)) in MAIN_SETS.iter().zip(&b.main_sums) {
        for &k in *set {
            let others = set.iter().filter(|&&j| j != k).fold((0, 0), |s, &j| (s.0 + b.mains[j].0, s.1 + b.mains[j].1));
            let m = &mut b.mains[k];
            *m = (m.0.max(lo - others.1), m.1.min(hi - others.0));
            if m.0 > m.1 {
                return false;
            }
        }
    }
    true
}

/// Do the mains' best values add up to more than a carried sum allows? False with fewer than three mains.
fn mains_overlap(b: &BoxIn) -> bool {
    b.mains.len() >= 3 && MAIN_SETS.iter().zip(&b.main_sums).any(|(set, s)| set.iter().map(|&k| b.mains[k].1).sum::<i64>() > s.1)
}

/// Each shaved end lies within the interval's width / 2^SHAVE_STEPS of the true edge (`Evaluator::shave`).
const SHAVE_STEPS: u32 = 12;

/// Can no value in `v` meet the limit? (Every possible number fails `detailedViolation === 0`; NaN, undefined and
/// infinities always fail.) The violation term `max(0, gap) / max(1, limit)` is monotone in the value.
fn limit_impossible(v: JIv, limit: f64, minimum: bool) -> bool {
    violation(v, limit, minimum) > 0.0
}

/// The least violation term over `v`, above 0 when no value meets the limit and negative with room to spare.
fn violation(v: JIv, limit: f64, minimum: bool) -> f64 {
    let Some(iv) = v.iv else { return f64::INFINITY };
    let gap = if minimum { limit - iv.hi } else { iv.lo - limit };
    gap / jsmath::max(1.0, limit)
}

/// Lower bounds from a box: `None` when no build in the box can score.
#[derive(Clone, Copy, Debug)]
pub struct Bound {
    pub loss: f64,
    /// Lower bounds of priorities 2..N, entry by entry (a lexicographic lower bound).
    pub tail: crate::objective::Tail,
}

/// Per-request bound evaluator: scored target ids, relevant mappings and their curve tables.
#[derive(Clone)]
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
    /// Does a chart pattern count the steady upward kick (`KickPair::climb`)?
    steady_kick: bool,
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
    /// Coupled targets (`couple`): slot pairs (x, y) that every slider writes alike, or along one line, so within a layout their
    /// Mult_A sums keep a fixed distance (`Rows::new` sets them).
    pairs: Pairs,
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
            steady_kick: m.pattern.kind == "chart" && m.kick_score.axes_in(f64::NEG_INFINITY, f64::INFINITY).iter().any(|a| a.v.climb != 0.0),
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
            pairs: Vec::new(),
        };
        let (loss, tail) = (e.core_loss_targets(), e.tail_targets());
        e.shave_slots = e.loss_targets().into_iter().filter(|t| loss.contains(t) || tail.contains(t)).collect();
        Ok(e)
    }

    /// A Custom list's first entry when it is a stat, and whether higher is better.
    pub(crate) fn goal_expr(&self) -> Option<(&BExpr, bool)> {
        match self.obj_terms.first() {
            Some((ObjBound::Expr(e), higher)) => Some((e, *higher)),
            _ => None,
        }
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
    /// targets cannot change the loss), except that a pattern cap still reads the pattern's inputs. Keeping an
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
            v.extend(self.pattern_targets().iter().filter(|t| !v.contains(t)).copied().collect::<Vec<_>>());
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

    /// What the pattern reads: with `steady_kick` the kick's targets too, and the firing-animation row. Only then: unread, they tie in every
    /// bound (M4A1 pattern only: no end, 2027-01-02).
    fn pattern_targets(&self) -> &'static [usize] {
        if self.steady_kick { &[H, V, KICK_SPRING, GK_V, GKK_V, FIRE_ANIM] } else { &[H, V] }
    }

    /// The perceived recoil score's inputs at these weights (a zero-weight term reads nothing).
    fn recoil_targets(&self, v: &mut Vec<usize>) {
        if self.weight("pattern") > 0.0 {
            v.extend(self.pattern_targets());
        }
        // The row picks the coefficients, so a pin with it open could keep the wrong row's best tuning.
        if self.weight("kick") > 0.0 {
            v.extend([KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V, FIRE_ANIM].iter().filter(|t| !v.contains(t)).copied().collect::<Vec<_>>());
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
    pub fn couple_targets(&mut self, pairs: Pairs) {
        let limited = self.limit_slots();
        for &(x, y, _) in &pairs {
            for t in [x, y] {
                if limited.contains(&t) && !self.shave_slots.contains(&t) {
                    self.shave_slots.push(t);
                }
            }
        }
        self.pairs = pairs;
    }

    /// How many ADS recoil profiles the chart bound encloses.
    pub fn profile_count(&self) -> usize {
        self.profiles.len()
    }

    /// The index of an ADS recoil profile id in the reachable set the chart bound encloses.
    pub fn profile_index(&self, id: &str) -> Option<usize> {
        self.profiles.iter().position(|x| x == id)
    }

    /// The mapped values of every mapping onto a loss target when each is constant over its main's `range` (the
    /// box's main offsets, as `BoxIn::mains`), in mapping order; None when one varies or leaves its table.
    pub fn loss_mappings_flat(&self, range: &[(i64, i64)]) -> Option<Vec<f64>> {
        let targets = self.loss_targets();
        let mut values = Vec::new();
        for map in self.mappings.iter().filter(|m| targets.contains(&m.target)) {
            let (lo, hi) = range[map.main];
            let base = self.main_bases[map.main] as i64;
            let (a, z) = (base + lo - map.lo, base + hi - map.lo);
            if a < 0 || z as usize >= map.table.len() {
                return None;
            }
            let v = map.table[a as usize];
            if !(a..=z).all(|k| map.table[k as usize].to_bits() == v.to_bits()) {
                return None;
            }
            values.push(v);
        }
        Some(values)
    }

    /// Do the loss mappings on main `k` map its offsets `a` and `b` (as `BoxIn::mains`) to the same values? False when either
    /// leaves a table.
    pub fn loss_mappings_equal(&self, k: usize, a: i64, b: i64) -> bool {
        let targets = self.loss_targets();
        self.mappings.iter().filter(|m| m.main == k && targets.contains(&m.target)).all(|map| {
            let at = |x: i64| usize::try_from(self.main_bases[map.main] as i64 + x - map.lo).ok().and_then(|x| map.table.get(x)).map(|v| v.to_bits());
            at(a).is_some() && at(a) == at(b)
        })
    }

    /// The `i`th stat limit as the bounds test it: the request's, or the best value found so far.
    pub(crate) fn limit_at(&self, i: usize) -> f64 {
        let own = self.stat_bounds[i].1;
        match &self.best_so_far {
            Some(best) if best.stat == i => own.min(best.stat_limit()),
            _ => own,
        }
    }

    /// Move one stat limit (index into `limits.stats`): only the bounds and the exact check read its value.
    pub fn set_limit(&mut self, i: usize, limit: f64) {
        self.limits.stats[i].limit = limit;
        self.stat_bounds[i].1 = limit;
    }

    /// The values of the same limits.
    pub fn set_limits(&mut self, to: &Limits) {
        self.limits.recoil_max = to.recoil_max;
        to.stats.iter().enumerate().for_each(|(i, s)| self.set_limit(i, s.limit));
    }

    pub fn bound(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_until(p, b, f64::INFINITY)
    }

    /// `bound`, not refined further once its loss exceeds `target`.
    pub fn bound_until(&self, p: &Prepared, b: &BoxIn, target: f64) -> Option<Bound> {
        let whole = self.bound_with(p, b, true)?;
        if !self.limits.any() || whole.loss > target || !mains_overlap(b) {
            return Some(whole);
        }
        self.split_mains(p, b, whole, target)
    }

    /// Raise the bound of a box whose mains promise more together than their carried sums allow (proof in
    /// `docs/optimization/pruning_proofs.md`, "Shared rail points"): halve the widest main of the least part,
    /// `MAIN_SPLITS` times, and return the least bound over the parts. Only under limits: without one it changed no node
    /// count and cost up to twice the time. None: no part holds a limit-meeting build.
    fn split_mains(&self, p: &Prepared, b: &BoxIn, whole: Bound, target: f64) -> Option<Bound> {
        let mut first = b.clone();
        if !clip_mains(&mut first) {
            return None;
        }
        let mut parts = vec![(whole, first)];
        for _ in 0..MAIN_SPLITS {
            let Some(i) = (0..parts.len()).min_by(|&i, &j| parts[i].0.loss.total_cmp(&parts[j].0.loss)) else { break };
            if parts[i].0.loss > target || !mains_overlap(&parts[i].1) {
                break;
            }
            let (parent, part) = parts.swap_remove(i);
            let k = (0..3).max_by_key(|&k| part.mains[k].1 - part.mains[k].0).unwrap();
            let (lo, hi) = part.mains[k];
            let mid = lo + (hi - lo) / 2;
            for range in [(lo, mid), (mid + 1, hi)] {
                let mut half = part.clone();
                half.mains[k] = range;
                if !clip_mains(&mut half) {
                    continue;
                }
                if let Some(x) = self.bound_with(p, &half, true) {
                    parts.push((Bound { loss: x.loss.max(parent.loss), tail: x.tail }, half));
                }
            }
        }
        parts.into_iter().map(|x| x.0).reduce(|a, c| Bound { loss: a.loss.min(c.loss), tail: a.tail.min_lex(c.tail) })
    }

    /// The bound without the stat-limit test (static measures such as slot influence).
    pub fn bound_unlimited(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_with(p, b, false)
    }

    /// Can some build in the box meet the stat limits? `bound(..).is_some()` without the loss, which costs most of it.
    pub fn possible(&self, p: &Prepared, b: &BoxIn) -> bool {
        if self.limits.pattern_max.is_some() {
            return self.bound(p, b).is_some();
        }
        !matches!(b.timing, Timing::Infeasible) && self.mapped(b).is_none_or(|mut tb| self.narrow(&mut tb, b))
    }

    /// The box's targets with the main-attribute curve mappings applied, after the fold in model order. None when a
    /// main leaves its curve table.
    pub(crate) fn mapped(&self, b: &BoxIn) -> Option<[TargetBox; SCORED]> {
        let mut tb = b.targets;
        for map in &self.mappings {
            let (lo, hi) = b.mains[map.main];
            let base = self.main_bases[map.main] as i64;
            let (a, z) = (base + lo - map.lo, base + hi - map.lo);
            if a < 0 || z as usize >= map.table.len() {
                return None;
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
        Some(tb)
    }

    /// Narrow the box to what the stat limits allow. False: no build in it meets them.
    pub(crate) fn narrow(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn) -> bool {
        !self.limits.any()
            || (self.limits_possible(tb, b)
                && self.shave(tb, b)
                && (self.pairs.is_empty() || (self.couple(tb, b) && self.limits_possible(tb, b))))
    }

    fn bound_with(&self, p: &Prepared, b: &BoxIn, check_limits: bool) -> Option<Bound> {
        if let Timing::Infeasible = b.timing {
            return None;
        }
        let Some(mut tb) = self.mapped(b) else {
            return Some(Bound { loss: f64::NEG_INFINITY, tail: crate::objective::Tail::neg_infinite(crate::objective::MAX_TERMS as u8) });
        };
        if check_limits && !self.narrow(&mut tb, b) {
            return None;
        }
        self.box_bound(p, &tb, b, check_limits)
    }

    /// The bound of a box whose targets are already mapped and narrowed.
    fn box_bound(&self, p: &Prepared, tb: &[TargetBox; SCORED], b: &BoxIn, check_limits: bool) -> Option<Bound> {
        let value = |i: usize| -> Iv {
            let t = &tb[i];
            let start = match (t.initial, t.forced) {
                (Some(v), true) => v,
                (Some(v), false) => v.hull(self.fallbacks[i]),
                (None, _) => self.fallbacks[i],
            };
            start.add(t.addend).mul(Iv::point(1.0).add(t.mult_a)).mul(t.mult_c)
        };
        if self.objective.custom {
            return self.custom_bound(p, tb, b, &value, check_limits);
        }
        let (lower, pattern) = self.recoil_lower(p, &value, b);
        // The pattern cap: every build's pattern is at least the bound.
        if check_limits && self.limits.pattern_max.is_some_and(|cap| pattern > cap) {
            return None;
        }
        let (loss, handling) = objectives(&lower, &p.baseline, &self.weights, &p.model.perceived).ok()?;
        // The recoil cap: every build's loss is at least the bound.
        if check_limits && self.limits.recoil_max.is_some_and(|cap| loss > cap) {
            return None;
        }
        Some(Bound { loss: if loss.is_nan() { f64::NEG_INFINITY } else { loss }, tail: crate::objective::Tail::one(if handling.is_nan() { f64::NEG_INFINITY } else { handling }) })
    }

    /// Lowest Recoil's lower components over the box (`objectives` turns them into the loss bound) and the pattern's
    /// own lower bound (the pattern cap reads it).
    fn recoil_lower(&self, p: &Prepared, value: &dyn Fn(usize) -> Iv, b: &BoxIn) -> (Components, f64) {
        let h = value(H);
        let v = value(V);
        // A zero-weight pattern without a cap is skipped by `objectives`, so its bound (the chart's, the costliest
        // part of a node bound) is not computed.
        let read_pattern = self.weight("pattern") > 0.0 || self.limits.pattern_max.is_some();
        let pattern = match self.pattern_kind.as_str() {
            _ if !read_pattern => 0.0,
            "chart" => self.chart_lower(p, h, v, &b.timing, b.profile),
            "legacy" => hypot_lower(h.min_abs(), v.min_abs()),
            "trigger" if p.model.pattern.chart == Some(true) => self.trigger_lower(p, h, v, b.profile),
            "trigger" => hypot_lower(h.min_abs(), v.min_abs()),
            _ => f64::NEG_INFINITY,
        };
        let k = &p.model.kick_score;
        let row = value(FIRE_ANIM);
        // The steady upward kick a chart pattern counts: the least over the firing-animation rows in the box.
        let pattern = if read_pattern && self.steady_kick && k.reference > 0.0 {
            let least = k.axes_in(row.lo, row.hi).iter().map(|a| formula::steady_climb(a, k.reference, &value(KICK_SPRING), [&value(GK_V), &value(GKK_V)]).lo)
                .map(|x| if x > 0.0 { x } else { 0.0 }).fold(f64::INFINITY, f64::min);
            if least.is_finite() { pattern + least } else { pattern }
        } else {
            pattern
        };
        let kick = if self.weight("kick") > 0.0 {
            let gains = [GK_H, GKK_H, GK_V, GKK_V].map(value);
            // The least over the firing-animation rows in the box.
            let least = k.axes_in(row.lo, row.hi).iter()
                .map(|a| formula::kick(a, k.reference, &value(KICK_RANDOM), &value(KICK_SPRING), [&gains[0], &gains[1], &gains[2], &gains[3]]).lo)
                .map(|x| if x.is_nan() { 0.0 } else { x }).fold(f64::INFINITY, f64::min);
            let plain = if k.reference > 0.0 && k.reference.is_finite() && least.is_finite() { least } else { 0.0 };
            self.joint.as_ref().map_or(plain, |j| plain.max(j.lower(b)))
        } else {
            0.0
        };
        let shake2 = if self.camera() { self.shake_lower(p, value(V_SHAKE), value(H_SHAKE), b.profile) } else { 0.0 };
        let lower = Components {
            // Every build's pattern is non-negative, so a negative (or undefined) lower bound squares as 0.
            pattern: if pattern > 0.0 { pattern } else { 0.0 },
            camera: 0.0,
            shake2,
            kick,
            string_ms: match &b.timing {
                _ if self.pattern_kind != "chart" => 0.0,
                Timing::Known(t) => t.string_ms(),
                _ => self.slowest_ms,
            },
            ads_seconds: value(ADS).lo,
            sprint_to_fire_seconds: value(SPRINT).lo,
        };
        (lower, pattern)
    }

    /// Custom: each entry's lower bound in its minimized key (higher entries: minus the largest value), and priority
    /// 1's engine loss at its best value. None when an entry is undefined or NaN for every build in the box.
    fn custom_bound(&self, p: &Prepared, tb: &[TargetBox; SCORED], b: &BoxIn, value: &dyn Fn(usize) -> Iv, check_limits: bool) -> Option<Bound> {
        let mut keys = [0.0; crate::objective::MAX_TERMS];
        let mut loss = f64::NEG_INFINITY;
        for (i, (t, higher)) in self.obj_terms.iter().enumerate() {
            let (lo, hi) = match t {
                ObjBound::Expr(e) => {
                    let iv = e.eval(tb, b.profile, b.refs.as_ref()).iv?;
                    (iv.lo, iv.hi)
                }
                ObjBound::Main(k, base) => {
                    let start = jsmath::or_zero(*base);
                    (start + b.mains[*k].0 as f64, start + b.mains[*k].1 as f64)
                }
                // Each factor at its least; square root and product are monotone, rounding included.
                ObjBound::Trade(e) => {
                    let pace = e.eval(tb, b.profile, b.refs.as_ref()).iv?;
                    let (lower, _) = self.recoil_lower(p, value, b);
                    let loss = objectives(&lower, &p.baseline, &self.weights, &p.model.perceived).map_or(f64::NEG_INFINITY, |r| r.0);
                    if check_limits && self.limits.recoil_max.is_some_and(|cap| loss > cap) {
                        return None;
                    }
                    (if loss > 0.0 && pace.lo > 0.0 { loss.sqrt() * pace.lo } else { 0.0 }, f64::INFINITY)
                }
                // Perceived recoil (lower only): the Lowest Recoil loss bound at the default weights.
                ObjBound::Recoil => {
                    let (lower, _) = self.recoil_lower(p, value, b);
                    let loss = objectives(&lower, &p.baseline, &self.weights, &p.model.perceived).map_or(f64::NEG_INFINITY, |r| r.0);
                    if check_limits && self.limits.recoil_max.is_some_and(|cap| loss > cap) {
                        return None;
                    }
                    (loss, f64::INFINITY)
                }
            };
            let best = if *higher { hi } else { lo };
            let key = if *higher { -hi } else { lo };
            keys[i] = if key.is_nan() { f64::NEG_INFINITY } else { key };
            if i == 0 {
                let l = self.objective.primary_loss(best);
                loss = if l.is_nan() { f64::NEG_INFINITY } else { l };
            }
        }
        Some(Bound { loss, tail: crate::objective::Tail::from_slice(&keys[..self.obj_terms.len()]) })
    }

    /// Narrow each loss input's `mult_a` to the part where the limits can hold (proof in
    /// `docs/optimization/pruning_proofs.md`, "Limit shaving"): an end piece of the interval whose box fails a limit
    /// holds no limit-meeting build, so the loss bound need not cover it. One target can feed a limited stat and the
    /// loss on different axes (M4A1 horizontal kick floor, vertical kick lowered: 2026-12-22); the plain test checks
    /// each limit alone and the loss bound ignored the floor. The cut point is searched for, so it lands
    /// within width / 2^SHAVE_STEPS of the true edge; six dyadic halvings left M4A1's spring kick floor at
    /// Mult_A −0.06 instead of −0.043, a leaf bound of 93.3 under builds at 95.0. False: no build meets the limits.
    fn shave(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn) -> bool {
        self.shave_slots.iter().all(|&t| self.shave_field(tb, b, t, |x| &mut x.mult_a))
    }

    /// Cut one field of target `t` to the part where the limits that read `t` can hold. False: none can.
    fn shave_field(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn, t: usize, field: fn(&mut TargetBox) -> &mut Iv) -> bool {
        // Only the limits that read t can change verdict when t narrows. Above 0: refuted (NaN refutes nothing).
        let violated = |tb: &[TargetBox; SCORED]| {
            self.stat_bounds.iter().enumerate().zip(&self.stat_slots).filter(|(_, slots)| slots.contains(&t))
                .map(|((i, (e, _, minimum)), _)| violation(e.eval(tb, b.profile, b.refs.as_ref()), self.limit_at(i), *minimum))
                .fold(f64::NEG_INFINITY, f64::max)
        };
        for upper in [false, true] {
            let keep = *field(&mut tb[t]);
            if !(keep.hi > keep.lo && keep.lo.is_finite() && keep.hi.is_finite()) {
                continue;
            }
            // End piece from the near end to c.
            let piece = |c: f64| if upper { Iv::new(c, keep.hi) } else { Iv::new(keep.lo, c) };
            let (near, far) = if upper { (keep.hi, keep.lo) } else { (keep.lo, keep.hi) };
            // A piece inside a refuted one is refuted too, so when the thinnest piece searched meets the limits no
            // cut happens (one test).
            let thin = near + (far - near) / (1u64 << SHAVE_STEPS) as f64;
            *field(&mut tb[t]) = piece(thin);
            let mut at_cut = violated(tb);
            *field(&mut tb[t]) = keep;
            if !(at_cut > 0.0) {
                continue;
            }
            let mut at_open = violated(tb);
            if at_open > 0.0 {
                return false;
            }
            // Invariant: piece(cut) refuted, piece(open) not. The violation is close to linear in the end, so its zero
            // is interpolated and tested just before it, then just past it; halving steps in between cover the rest.
            let (mut cut, mut open) = (thin, far);
            let close = (thin - near).abs();
            for step in 0..2 * SHAVE_STEPS {
                if (open - cut).abs() <= close {
                    break;
                }
                let half = 0.5 * (cut + open);
                let aside = (open - cut).signum() * close / 8.0;
                let zero = cut + (open - cut) * (at_cut / (at_cut - at_open));
                let at = match step % 3 {
                    0 => zero - aside,
                    1 => zero + aside,
                    _ => half,
                };
                let inside = |c: f64| c > cut.min(open) && c < cut.max(open);
                let mid = if inside(at) { at } else { half };
                if !inside(mid) {
                    break;
                }
                *field(&mut tb[t]) = piece(mid);
                let v = violated(tb);
                if v > 0.0 {
                    (cut, at_cut) = (mid, v);
                } else {
                    (open, at_open) = (mid, v);
                }
            }
            *field(&mut tb[t]) = if upper { Iv::new(keep.lo, cut) } else { Iv::new(cut, keep.hi) };
        }
        true
    }

    /// Intersect each coupled pair's Mult_A ranges through their difference (proof in
    /// `docs/optimization/pruning_proofs.md`, "Coupled targets"): y = k·x + d with d in `b.diffs`, so x lies in
    /// x ∩ (y − d)/k and y in y ∩ (k·x + d). False when one becomes empty: no build in the box meets the limits.
    fn couple(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn) -> bool {
        for (j, &(x, y, k)) in self.pairs.iter().enumerate() {
            let d = b.diffs[j];
            let (mx, my) = (tb[x].mult_a, tb[y].mult_a);
            // Real enclosures, rounded outward (Iv::add/sub enclose float results, not real ones).
            let vx = Iv::new(down(my.lo - d.hi), up(my.hi - d.lo));
            let ends = |a: f64, b: f64| Iv::new(down(a.min(b)), up(a.max(b)));
            let vx = if k == 1.0 { vx } else { ends(vx.lo / k, vx.hi / k) };
            let kx = if k == 1.0 { mx } else { ends(k * mx.lo, k * mx.hi) };
            let vy = Iv::new(down(kx.lo + d.lo), up(kx.hi + d.hi));
            let nx = Iv::new(mx.lo.max(vx.lo), mx.hi.min(vx.hi));
            let ny = Iv::new(my.lo.max(vy.lo), my.hi.min(vy.hi));
            // An unbounded end gives NaN, which down/up turn into ±∞: no narrowing.
            if nx.lo > nx.hi || ny.lo > ny.hi {
                return false;
            }
            tb[x].mult_a = nx;
            tb[y].mult_a = ny;
        }
        true
    }

    /// Can any build in the box meet every limit? Each limited stat's expression is enclosed over the box (with the
    /// main-attribute curve mappings already applied to `tb`), and floors use each main's largest value.
    fn limits_possible(&self, tb: &[TargetBox; SCORED], b: &BoxIn) -> bool {
        for (i, (e, _, minimum)) in self.stat_bounds.iter().enumerate() {
            if limit_impossible(e.eval(tb, b.profile, b.refs.as_ref()), self.limit_at(i), *minimum) {
                return false;
            }
        }
        if !self.floor_mains.is_empty() {
            // `shortfall` at each main's largest value is its smallest (float subtraction and addition are monotone).
            let shortfall = self.floor_mains.iter().fold(0.0, |sum, &(k, base, minimum)| {
                let upper = jsmath::or_zero(base) + b.mains[k].1 as f64;
                sum + jsmath::max(0.0, minimum - upper)
            });
            if shortfall > 1e-8 {
                return false;
            }
        }
        true
    }

    /// Lower bound of the trigger pattern (`scorer::components`, "trigger" with a chart): the least over the box's
    /// possible ADS profiles of `trigger_pattern_lower`.
    pub(crate) fn trigger_lower(&self, p: &Prepared, h: Iv, v: Iv, profile: Option<usize>) -> f64 {
        let Some(shots) = p.model.pattern.shots else {
            return f64::NEG_INFINITY;
        };
        let ids = match profile {
            Some(i) => &self.profiles[i..=i],
            None => &self.profiles[..],
        };
        let mut best = f64::INFINITY;
        for id in ids {
            let Some(profile) = p.model.recoil_profiles.get(id) else { return f64::NEG_INFINITY };
            best = best.min(trigger_pattern_lower(profile, h, v, shots as usize));
        }
        if best == f64::INFINITY { f64::NEG_INFINITY } else { best }
    }

    /// A lower bound of `scorer::components`' shake2 over the box: the formula never falls as the absolute multipliers rise. The
    /// least over the ADS recoil rows the box can select.
    fn shake_lower(&self, p: &Prepared, v: Iv, h: Iv, profile: Option<usize>) -> f64 {
        let (mv, mh) = (v.min_abs(), h.min_abs());
        if !(mv >= 0.0 && mh >= 0.0) {
            return 0.0;
        }
        if p.model.perceived.shake_form == "multiplier" {
            return formula::shake2(None, &mv, &mh);
        }
        let ids = profile.map_or(0..self.profiles.len(), |i| i..i + 1);
        let best = self.profiles[ids].iter().map(|id| p.model.recoil_profiles.get(id).map_or([0.0; 2], |r| r.shake.map(f64::abs)))
            .map(|amp| formula::shake2(Some(amp), &mv, &mh)).fold(f64::INFINITY, f64::min);
        if best.is_finite() { best } else { 0.0 }
    }

    pub(crate) fn chart_lower(&self, p: &Prepared, h: Iv, v: Iv, timing: &Timing, profile: Option<usize>) -> f64 {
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
        let mut best = f64::INFINITY;
        // A box whose profile is decided bounds that profile's chart only; otherwise the least over every
        // reachable profile (a build's chart is one of them).
        let ids = match profile {
            Some(i) => i..i + 1,
            None => 0..self.profiles.len(),
        };
        for i in ids {
            let Some(profile) = p.model.recoil_profiles.get(&self.profiles[i]) else { continue };
            let factors: Vec<[Iv; 2]> = match timing {
                Timing::Known(t) => chart::recovery(profile, &p.model, &t.gaps).iter().map(|r| r.map(Iv::point)).collect(),
                _ => self.recovery.get(i).cloned().unwrap_or_else(|| vec![[Iv::new(0.0, 1.0); 2]; 20]),
            };
            for &single in singles {
                let pointwise = pattern_lower(profile, h, v, single, &factors);
                let affine = pattern_lower_affine(profile, h, v, single, &factors);
                best = best.min(pointwise.max(affine));
            }
        }
        if best == f64::INFINITY { f64::NEG_INFINITY } else { best }
    }

    /// The factors one main-attribute curve can put on `target` ([1.0] when none writes it); None when a mapping sets
    /// or adds to it, or two scale it, or the target has a velocity layer.
    pub fn goal_curve(&self, target: u32) -> Option<Vec<f64>> {
        let slot = self.target_ids.iter().position(|&t| t == target)?;
        if self.velocity_layers.iter().any(|&(t, _)| t == target) {
            return None;
        }
        let maps: Vec<&Mapping> = self.mappings.iter().filter(|m| m.target == slot).collect();
        match maps[..] {
            [] => Some(vec![1.0]),
            [m] if matches!(m.kind, MappingType::DeltaThenScale) && m.table.iter().all(|v| v.is_finite()) => Some(m.table.clone()),
            _ => None,
        }
    }

    /// The (loss, first key) of a build whose only write to `target`, the one target the first entry reads, is the
    /// Mult_C product `c`; None when that does not fix them.
    pub fn goal_at(&self, target: u32, c: f64) -> Option<(f64, f64)> {
        let Some((ObjBound::Expr(e), higher)) = self.obj_terms.first() else { return None };
        let mut tb = [TargetBox::default(); SCORED];
        tb[self.target_ids.iter().position(|&t| t == target)?].mult_c = Iv::point(c);
        let v = e.eval(&tb, None, None);
        let iv = v.iv.filter(|iv| iv.lo == iv.hi && !v.nan && !v.undef)?;
        Some((self.objective.primary_loss(iv.lo), if *higher { -iv.lo } else { iv.lo }))
    }
}
