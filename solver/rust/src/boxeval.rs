//! Lower bounds of the loss and the handling tiebreak over a box of bucket values (spec §5.1: compose, then
//! evaluate curves, clamps, the chart and the loss once).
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
/// The kick score's six inputs, in `JointKick::alpha` order.
pub const KICK6: [usize; 6] = [KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V];
/// Most parameter sets of the joint kick bound (`JointKick`).
pub const NJ: usize = 8;
/// Most coupled target pairs (`Links::pairs`), plus one entry for the `Split` sum.
pub const NPAIRS: usize = 8;
/// Most pairs of targets scaled by the same curves (`Links::scales`).
pub const NSCALES: usize = 3;
/// Most targets of one main's curves that `Evaluator::curve_values` tests together.
const CURVED: usize = 4;

/// Linear relations between Mult_A sums that a box carries (`bound.rs` `alike_pairs`).
#[derive(Clone, Debug, Default)]
pub struct Links {
    /// Coupled targets (`Evaluator::couple`): (x, y, k), carrying y − k·x.
    pub pairs: Vec<(usize, usize, f64)>,
    pub split: Option<Split>,
    /// Targets (x, y) that the same main-attribute curves scale (`Evaluator::couple_scales`), carrying the ratio of
    /// their other Mult_C factors, y over x.
    pub scales: Vec<(usize, usize)>,
}

/// Two loss inputs y1 and y2 that different controls trade against the same limited x: the box carries
/// c1·y1 + c2·y2 + sign·x, which such a control does not change. The pairs alone let y1's controls and y2's
/// controls each assume the others meet the limit (`Evaluator::split_loss`).
#[derive(Clone, Debug)]
pub struct Split {
    pub x: usize,
    pub y1: usize,
    pub y2: usize,
    pub c1: f64,
    pub c2: f64,
    pub sign: f64,
}

/// Sets of mains whose sums a box carries: a rail panel gives a point of one main, never of each.
pub const MAIN_SETS: [&[usize]; 4] = [&[0, 1], &[0, 2], &[1, 2], &[0, 1, 2]];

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

/// `m` rounded inward to the whole multiples of `step`, `LATTICE_TOL` kept each way (`Evaluator::snap`). None: none left.
fn on_lattice(m: Iv, step: f64) -> Option<Iv> {
    let lo = m.lo.max(down(step * ((m.lo - LATTICE_TOL) / step).ceil() - LATTICE_TOL));
    let hi = m.hi.min(up(step * ((m.hi + LATTICE_TOL) / step).floor() + LATTICE_TOL));
    (lo <= hi).then(|| Iv::new(lo, hi))
}

/// An enclosure of (1 + Mult_A)·Mult_C, widened by 4 ulp of relative error for the scorer's two roundings
/// (`Evaluator::shave_products`).
fn product(t: &TargetBox) -> Iv {
    let p = Iv::point(1.0).add(t.mult_a).mul(t.mult_c);
    let w = 4.0 * EPS;
    Iv::new(down(p.lo - w * p.lo.abs()), up(p.hi + w * p.hi.abs()))
}

/// Halvings of y1's range per `split_loss` call (two bounds each).
const SPLITS: usize = 6;
/// Halvings for a box about to be searched (`Evaluator::loss_deep`).
const DEEP_SPLITS: usize = 64;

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
    /// Not determined: both opening kinds are considered.
    Unknown,
}

/// A box's schedule.
#[derive(Clone, Debug)]
pub struct Sched {
    pub chart: Timing,
    /// The ADS recoil profile every build in the box uses (index into `Evaluator::profiles`), when every writer
    /// of `adsRecoilProfileId` is decided; None: any reachable profile.
    pub profile: Option<usize>,
    /// Every profile reference (`adsSpreadProfileId`, …) the box's builds share, when every reference writer is
    /// decided; None: any reachable one. Read by `read(...)` stat expressions (`BExpr::Read`).
    pub refs: Option<Refs>,
}

/// A decided build's profile references (`State::references`).
pub type Refs = Arc<HashMap<String, String>>;

impl Sched {
    pub fn unknown() -> Sched {
        Sched { chart: Timing::Unknown, profile: None, refs: None }
    }
}

pub use crate::stats::Limits;
use crate::model::StatExpr;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct BoxIn {
    /// Per `MAIN_SETS` entry: the range of the sum of those mains.
    pub main_sums: [(i64, i64); MAIN_SETS.len()],
    pub targets: [TargetBox; SCORED],
    /// Integer value range of each relevant main attribute (`Evaluator::mains` order).
    pub mains: Vec<(i64, i64)>,
    pub timing: Timing,
    /// See `Sched::profile`.
    pub profile: Option<usize>,
    /// See `Sched::refs`.
    pub refs: Option<Refs>,
    /// Joint kick sums (`JointKick`): per parameter set, a lower bound of the build's log-linear kick term.
    pub joint: [f64; NJ],
    /// Per coupled pair (x, y, k) of `Links::pairs`: an enclosure of every build's float Mult_A of y minus k times
    /// that of x; the last entry encloses the `Split` sum.
    pub diffs: [Iv; NPAIRS],
    /// Per `Links::scales` pair (x, y): an enclosure of Mult_C of y over that of x, curve mappings left out.
    pub ratios: [Iv; NSCALES],
}

pub(crate) struct Mapping {
    pub(crate) main: usize,
    pub(crate) target: usize,
    pub(crate) kind: MappingType,
    /// Curve value per integer main value, from `lo`.
    pub(crate) table: Vec<f64>,
    pub(crate) lo: i64,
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
    pub joint: Option<JointKick>,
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
    fn point(x: Option<f64>) -> JIv {
        match x {
            None => JIv { iv: None, nan: false, undef: true },
            Some(x) if x.is_nan() => JIv { iv: None, nan: true, undef: false },
            Some(x) => JIv { iv: Some(Iv::point(x)), nan: false, undef: false },
        }
    }
    fn full() -> JIv {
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
    /// The 20-shot span on one axis (`StatExpr::RecoilSpan`): its scale, and per reachable ADS profile
    /// (`Evaluator::profiles` order) the axis coefficients of each chart variant a build may plot (None: missing).
    Span { scales: [Box<BExpr>; 2], horizontal: bool, variants: Vec<Option<Vec<(bool, Vec<f64>)>>> },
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
    fn reads_refs(&self) -> bool {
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
            BExpr::Span { scales, horizontal, variants } => {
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
                        let Some(r) = span_range(coefficients, *horizontal, if *single_or_burst { trigger } else { auto }) else { return JIv::full() };
                        iv = Some(iv.map_or(r, |a| a.hull(r)));
                    }
                }
                JIv { iv, nan: false, undef }
            }
        }
    }
}

/// Each shaved end lies within the interval's width / 2^SHAVE_STEPS of the true edge (`Evaluator::shave`).
const SHAVE_STEPS: u32 = 12;
/// Distance from its lattice a build's float Mult_A sum can have (`Evaluator::snap`): at most 1,000 terms, each within
/// 1e-13 of a lattice multiple (checked in `Bounder::new`) and at most 10 in size, so term error plus the float running
/// sum's rounding stay under 1e-10 + 1000 · 2.3e-16 · 1e4 < 3e-9.
pub const LATTICE_TOL: f64 = 1e-7;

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
        for s in &limits.stats {
            let mut read = Vec::new();
            crate::stats::value_targets(&m.detailed_stats[s.stat].value, &mut read);
            stat_reads.push(read.clone());
            for target in read {
                if !limit_reads.contains(&target) {
                    limit_reads.push(target);
                }
                if !target_ids.contains(&target) {
                    if next == SCORED {
                        return Err("unsupported: limited stats read more targets than the box holds".into());
                    }
                    target_ids[next] = target;
                    next += 1;
                }
                if velocity_written.contains(&target) && !velocity_layers.iter().any(|(t, _)| *t == target) {
                    if next == SCORED {
                        return Err("unsupported: limited stats read more targets than the box holds".into());
                    }
                    velocity_layers.push((target, next));
                    next += 1;
                }
            }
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
            let crate::objective::Term::Detailed { stat, .. } = term else { continue };
            let e = &m.detailed_stats[*stat].value;
            obj_recoil |= crate::objective::reads_recoil(e);
            if i == 0 {
                obj_span = crate::objective::reads_recoil(e);
            } else {
                tail_span |= crate::objective::reads_recoil(e);
            }
            let mut read = Vec::new();
            crate::stats::value_targets(e, &mut read);
            for target in read {
                let list = if i == 0 { &mut obj_reads } else { &mut tail_reads };
                if !list.contains(&target) {
                    list.push(target);
                }
                if !target_ids.contains(&target) {
                    if next == SCORED {
                        return Err("unsupported: objective stats read more targets than the box holds".into());
                    }
                    target_ids[next] = target;
                    next += 1;
                }
                if velocity_written.contains(&target) && !velocity_layers.iter().any(|(t, _)| *t == target) {
                    if next == SCORED {
                        return Err("unsupported: objective stats read more targets than the box holds".into());
                    }
                    velocity_layers.push((target, next));
                    next += 1;
                }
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
        fn compile(e: &StatExpr, p: &Prepared, reachable: &HashMap<String, Vec<String>>, slot_of: &dyn Fn(u32) -> Option<usize>,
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
                StatExpr::RecoilSpan { axis, stock_single_only, args } => {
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
                            charts.push((true, pick(chart::trigger_coefficients(profile, SPAN_SHOTS))));
                        }
                        if sets.iter().any(|m| !trigger(m) && !converts(m)) {
                            charts.push((false, pick(chart::shot_coefficients(profile, false, SPAN_SHOTS))));
                        }
                        if sets.iter().any(converts) {
                            let source = if horizontal && split_loop { crate::stats::split_horizontal_profile(profile) } else { profile.clone() };
                            charts.push((false, pick(chart::shot_coefficients(&source, use_single_opening, SPAN_SHOTS))));
                        }
                        charts
                    })).collect();
                    BExpr::Span { scales: [c(&args[0]), c(&args[1])], horizontal, variants }
                }
            }
        }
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
                || obj_terms.iter().any(|(t, _)| matches!(t, ObjBound::Expr(e) if e.reads_refs())),
            stat_bounds,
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
        self.weights.iter().find(|(k, _)| k == key).map_or(0.0, |(_, w)| *w)
    }

    /// Scored targets the loss reads at these weights (stat limits excluded). A zero-weight term reads nothing (its
    /// targets cannot change the loss), except that a pattern cap still reads the pattern's H and V. Keeping an
    /// unread term's targets made its tunings tie in every bound, so pinned tunings enumerated them without end
    /// (pattern weight exactly 0, 2026-12-07).
    pub fn core_loss_targets(&self) -> Vec<usize> {
        let mut v = Vec::new();
        // Custom: perceived recoil below the first entry is a tiebreak (`tail_targets`). As loss inputs, every recoil
        // slider of M4A1 [ADS time, perceived recoil] became a loss control: no certificate in 150 s (2026-12-21).
        if !self.objective.custom || matches!(self.objective.primary, crate::objective::Term::RecoilLoss) {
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

    /// Move one stat limit (index into `limits.stats`): only the bounds and the exact check read its value.
    pub fn set_limit(&mut self, i: usize, limit: f64) {
        self.limits.stats[i].limit = limit;
        self.stat_bounds[i].1 = limit;
    }

    /// Do the loss mappings on main `k` map its offsets `a` and `b` (as `BoxIn::mains`) to the same values? False
    /// when either leaves a table.
    pub fn loss_mappings_equal(&self, k: usize, a: i64, b: i64) -> bool {
        let targets = self.loss_targets();
        self.mappings.iter().filter(|m| m.main == k && targets.contains(&m.target)).all(|map| {
            let base = self.main_bases[map.main] as i64;
            let (x, y) = (base + a - map.lo, base + b - map.lo);
            x >= 0 && y >= 0 && (x as usize) < map.table.len() && (y as usize) < map.table.len()
                && map.table[x as usize].to_bits() == map.table[y as usize].to_bits()
        })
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

    pub fn bound(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_until(p, b, f64::INFINITY)
    }

    /// `bound`, not refined further once its loss exceeds `target`.
    pub fn bound_until(&self, p: &Prepared, b: &BoxIn, target: f64) -> Option<Bound> {
        let whole = self.bound_with(p, b, true, (target, SPLITS))?;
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
                if let Some(x) = self.bound_with(p, &half, true, (target, SPLITS)) {
                    parts.push((Bound { loss: x.loss.max(parent.loss), tail: x.tail }, half));
                }
            }
        }
        parts.into_iter().map(|x| x.0).reduce(|a, c| Bound { loss: a.loss.min(c.loss), tail: a.tail.min_lex(c.tail) })
    }

    /// Does `loss_deep` have a split trade to refine?
    pub fn splits(&self) -> bool {
        self.links.split.is_some() && self.limits.any()
    }

    /// `bound`'s loss with finer split trades, refined until it exceeds `target`, for a box about to be searched
    /// (infinity: no build in it). None when there is no split to refine. With several sliders trading recoil against a tight limit, `SPLITS` slices left each tuning thousands
    /// of positions to try (M4A1 at 300 ms ADS time, 2026-12-23).
    pub fn loss_deep(&self, p: &Prepared, b: &BoxIn, target: f64) -> Option<f64> {
        self.splits()
            .then(|| self.bound_with(p, b, true, (target, DEEP_SPLITS)).map_or(f64::INFINITY, |x| x.loss))
    }

    /// The bound without the stat-limit test (static measures such as slot influence).
    pub fn bound_unlimited(&self, p: &Prepared, b: &BoxIn) -> Option<Bound> {
        self.bound_with(p, b, false, (f64::INFINITY, SPLITS))
    }

    /// Can some build in the box meet the stat limits? `bound(..).is_some()` without the loss, which costs most of it.
    pub fn possible(&self, p: &Prepared, b: &BoxIn) -> bool {
        if self.limits.pattern_max.is_some() {
            return self.bound(p, b).is_some();
        }
        !matches!(b.timing, Timing::Infeasible) && self.mapped(b).is_none_or(|mut tb| self.narrow(&mut tb, b) && self.shave_products(&mut tb, b))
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
                && (self.links.pairs.is_empty() || (self.couple(tb, b) && self.limits_possible(tb, b))))
    }

    /// Raise the loss bound of a box whose cheapest y1 and y2 cannot be had together under the limit on x (proof in
    /// `docs/optimization/pruning_proofs.md`, "Split trades"): cut y1's range into slices, give each slice the least y2
    /// the carried sum allows, and return the least loss bound over the slices, halving the least one each time.
    /// None: no slice holds a limit-meeting build.
    /// `(target, halvings)`: stop at the first least bound above `target`, or after `halvings`.
    fn split_loss(&self, p: &Prepared, tb: &[TargetBox; SCORED], b: &BoxIn, whole: f64, (target, halvings): (f64, usize)) -> Option<f64> {
        let Some(s) = &self.links.split else { return Some(whole) };
        let d = b.diffs[NPAIRS - 1].lo;
        // Least c1·y1 + c2·y2 of a build whose x lies in `tb`.
        let need = |tb: &[TargetBox; SCORED]| {
            let x = tb[s.x].mult_a;
            down(d - if s.sign > 0.0 { x.hi } else { -x.lo })
        };
        let (y1, y2) = (tb[s.y1].mult_a, tb[s.y2].mult_a);
        // Active only when the box's low corner breaks the relation by more than rounding.
        if !(y1.lo.is_finite() && y1.hi.is_finite() && y2.lo.is_finite() && s.c1 * y1.lo + s.c2 * y2.lo + 1e-9 < need(tb)) {
            return Some(whole);
        }
        let slice = |lo: f64, hi: f64| -> f64 {
            let mut t = *tb;
            t[s.y1].mult_a = Iv::new(lo, hi);
            if !self.couple(&mut t, b) {
                return f64::INFINITY;
            }
            let least = down(down(need(&t) - up(s.c1 * t[s.y1].mult_a.hi)) / s.c2);
            let m = t[s.y2].mult_a;
            if least > m.hi {
                return f64::INFINITY;
            }
            t[s.y2].mult_a = Iv::new(m.lo.max(least), m.hi);
            if !self.couple(&mut t, b) {
                return f64::INFINITY;
            }
            self.box_bound(p, &t, b, true).map_or(f64::INFINITY, |r| r.loss)
        };
        let mut parts = [(f64::INFINITY, 0.0, 0.0); DEEP_SPLITS + 1];
        parts[0] = (whole, y1.lo, y1.hi);
        for n in 1..=halvings {
            let i = (0..n).min_by(|&i, &j| parts[i].0.total_cmp(&parts[j].0)).unwrap();
            let (loss, lo, hi) = parts[i];
            let mid = 0.5 * (lo + hi);
            if loss > target || loss == f64::INFINITY || !(lo < mid && mid < hi) {
                break;
            }
            // Some slice always holds `mid`, and its bound is at most the bound there: within the target, no slicing
            // gets above it.
            if target < f64::INFINITY && slice(mid, mid) <= target {
                break;
            }
            // A slice's bound may round below its parent's; the parent's still holds.
            parts[i] = (slice(lo, mid).max(loss), lo, mid);
            parts[n] = (slice(mid, hi).max(loss), mid, hi);
        }
        let least = parts.iter().map(|x| x.0).fold(f64::INFINITY, f64::min);
        (least < f64::INFINITY).then_some(least)
    }

    fn bound_with(&self, p: &Prepared, b: &BoxIn, check_limits: bool, split_to: (f64, usize)) -> Option<Bound> {
        if let Timing::Infeasible = b.timing {
            return None;
        }
        let Some(mut tb) = self.mapped(b) else {
            return Some(Bound { loss: f64::NEG_INFINITY, tail: crate::objective::Tail::neg_infinite(crate::objective::MAX_TERMS as u8) });
        };
        if !check_limits || !self.limits.any() {
            return self.box_bound(p, &tb, b, check_limits);
        }
        if !self.narrow(&mut tb, b) {
            return None;
        }
        let split = tb;
        let ratios = self.scale_ratios(&tb, b);
        if !self.shave_products(&mut tb, b) || !self.couple_scales(&mut tb, &ratios) || !self.curve_values(&mut tb, &split, b) {
            return None;
        }
        let mut bound = self.box_bound(p, &tb, b, true)?;
        bound.loss = self.split_loss(p, &split, b, bound.loss, split_to)?;
        Some(bound)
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
            return self.custom_bound(p, tb, b, &value);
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
        let kick = if self.weight("kick") > 0.0 {
            let plain = kick_lower(&p.model.kick_score, value(FIRE_ANIM), value(KICK_RANDOM), value(KICK_SPRING), [value(GK_H), value(GKK_H), value(GK_V), value(GKK_V)]);
            match &self.joint {
                Some(j) => plain.max(j.lower(b)),
                None => plain,
            }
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
    fn custom_bound(&self, p: &Prepared, tb: &[TargetBox; SCORED], b: &BoxIn, value: &dyn Fn(usize) -> Iv) -> Option<Bound> {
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
                // Perceived recoil (lower only): the Lowest Recoil loss bound at the default weights.
                ObjBound::Recoil => {
                    let (lower, _) = self.recoil_lower(p, value, b);
                    let loss = objectives(&lower, &p.baseline, &self.weights, &p.model.perceived).map_or(f64::NEG_INFINITY, |r| r.0);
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
        self.shave_slots.iter().all(|&t| self.shave_field(tb, b, t, |x| &mut x.mult_a) && self.snap(tb, t))
    }

    /// Round target `t`'s Mult_A range inward to its lattice (`lattice`; proof in `docs/optimization/pruning_proofs.md`,
    /// "Mult_A lattices"): every build's float sum lies within `LATTICE_TOL` of a multiple of the step. A band edge
    /// cuts between lattice points, and without this every box across the edge kept the edge as its bound: M4A1 kick
    /// band, 458 k open nodes at 95.000 under a 95.04 build (2026-12-22). False: no lattice point is left.
    fn snap(&self, tb: &mut [TargetBox; SCORED], t: usize) -> bool {
        let step = self.lattice[t];
        let m = tb[t].mult_a;
        if step == 0.0 || !(m.lo.is_finite() && m.hi.is_finite()) {
            return true;
        }
        on_lattice(m, step).map(|m| tb[t].mult_a = m).is_some()
    }

    /// Shave each shaved target's Mult_A·Mult_C product (proof in `docs/optimization/pruning_proofs.md`, "Limit
    /// shaving"). A curve-mapped main scales Mult_C, so with it open a floor on the product cut neither factor alone
    /// (M4A1 spring kick under the horizontal kick floor: leaf bound 95.0, node bound 82.7, 2026-12-22). The target
    /// is rewritten as Mult_A 0 and Mult_C the product's enclosure, widened by 4 ulp of relative error for the
    /// scorer's two roundings (`x·(1+a)` then `·c`), so the box still encloses every build's float value. Run after
    /// `couple`, which reads Mult_A.
    fn shave_products(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn) -> bool {
        for &t in &self.shave_slots {
            let c = tb[t].mult_c;
            if !(c.hi > c.lo) {
                continue;
            }
            let p = product(&tb[t]);
            if !(p.lo.is_finite() && p.hi.is_finite()) {
                continue;
            }
            tb[t].mult_a = Iv::point(0.0);
            tb[t].mult_c = p;
            if !self.shave_field(tb, b, t, |x| &mut x.mult_c) {
                return false;
            }
        }
        true
    }

    /// Cut one field of target `t` to the part where the limits that read `t` can hold. False: none can.
    fn shave_field(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn, t: usize, field: fn(&mut TargetBox) -> &mut Iv) -> bool {
        // Only the limits that read t can change verdict when t narrows. Above 0: refuted (NaN refutes nothing).
        let violated = |tb: &[TargetBox; SCORED]| {
            self.stat_bounds.iter().zip(&self.stat_slots).filter(|(_, slots)| slots.contains(&t))
                .map(|((e, limit, minimum), _)| violation(e.eval(tb, b.profile, b.refs.as_ref()), *limit, *minimum))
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

    /// Keep only the main-attribute values at which every target the curve scales can lie in its narrowed
    /// (1 + Mult_A)·Mult_C range, and cut those ranges to what the kept values reach (proof in
    /// `docs/optimization/pruning_proofs.md`, "Curve values"). A main is an integer, so its curve takes few values,
    /// and with one value fixed the Mult_A lattice applies again; as one interval every box across a band edge kept
    /// the edge as its bound. `whole` is the box before `shave_products` rewrote its Mult_A. False: no value is left.
    fn curve_values(&self, tb: &mut [TargetBox; SCORED], whole: &[TargetBox; SCORED], b: &BoxIn) -> bool {
        for (main, maps) in &self.curve_groups {
            let (lo, hi) = b.mains[*main];
            if lo == hi {
                continue;
            }
            let base = self.main_bases[*main] as i64;
            let ranges: [Iv; CURVED] = std::array::from_fn(|i| maps.get(i).map_or(Iv::point(0.0), |&m| product(&tb[self.mappings[m].target])));
            let mut kept: [Option<Iv>; CURVED] = [None; CURVED];
            for v in lo..=hi {
                let mut reach = [Iv::point(0.0); CURVED];
                let possible = maps.iter().enumerate().all(|(i, &m)| {
                    let map = &self.mappings[m];
                    let t = map.target;
                    let c = b.targets[t].mult_c.mul(Iv::point(map.table[(base + v - map.lo) as usize]));
                    match self.product_at(whole[t].mult_a, c, self.lattice[t], ranges[i]) {
                        Some(r) => {
                            reach[i] = r;
                            true
                        }
                        None => false,
                    }
                });
                if possible {
                    for i in 0..maps.len() {
                        kept[i] = Some(kept[i].map_or(reach[i], |k| k.hull(reach[i])));
                    }
                }
            }
            for (i, &m) in maps.iter().enumerate() {
                let Some(r) = kept[i] else { return false };
                if r.lo > ranges[i].lo || r.hi < ranges[i].hi {
                    let t = &mut tb[self.mappings[m].target];
                    t.mult_a = Iv::point(0.0);
                    t.mult_c = r;
                }
            }
        }
        true
    }

    /// The part of `range` that (1 + a)·c can reach for a in `a` on the lattice `step` (0: none). None: nothing.
    fn product_at(&self, a: Iv, c: Iv, step: f64, range: Iv) -> Option<Iv> {
        // The curve factor's and the scorer's roundings.
        let w = 32.0 * EPS;
        let c = Iv::new(down(c.lo * (1.0 - w)), up(c.hi * (1.0 + w)));
        if !(c.lo > 0.0 && c.hi.is_finite() && a.lo > -1.0 && a.hi.is_finite() && range.lo > 0.0) {
            return Some(range);
        }
        let mut a = a;
        if step > 0.0 {
            let lo = down(down(range.lo / c.hi) - 1.0);
            let hi = up(up(range.hi / c.lo) - 1.0);
            a = on_lattice(Iv::new(a.lo.max(lo), a.hi.min(hi)), step)?;
        }
        let r = Iv::new(range.lo.max(down(down(1.0 + a.lo) * c.lo)), range.hi.min(up(up(1.0 + a.hi) * c.hi)));
        (r.lo <= r.hi).then_some(r)
    }

    /// Per `Links::scales` pair (x, y), an enclosure of (1 + Mult_A)·Mult_C of y over that of x (proof in
    /// `docs/optimization/pruning_proofs.md`, "Shared curves"); None when it is not narrower than the whole line.
    /// Run before `shave_products`, which rewrites the Mult_A it reads.
    fn scale_ratios(&self, tb: &[TargetBox; SCORED], b: &BoxIn) -> [Option<Iv>; NSCALES] {
        std::array::from_fn(|j| {
            let &(x, y) = self.links.scales.get(j)?;
            // With both Mult_C products known to rounding, no open curve is left to cancel (speed only).
            let known = |t: usize| tb[t].mult_c.hi - tb[t].mult_c.lo <= 1e-9 * tb[t].mult_c.hi;
            if known(x) && known(y) {
                return None;
            }
            let c = b.ratios[j];
            let one = |t: usize| Iv::new(down(1.0 + tb[t].mult_a.lo), up(1.0 + tb[t].mult_a.hi));
            let (ax, ay) = (one(x), one(y));
            if !(c.lo > 0.0 && ax.lo > 0.0 && ay.lo > 0.0 && c.hi.is_finite() && ax.hi.is_finite() && ay.hi.is_finite()) {
                return None;
            }
            let mut a = Iv::new(down(ay.lo / ax.hi), up(ay.hi / ax.lo));
            // A coupled pair: (1 + a_y) / (1 + a_x) = 1 + d / (1 + a_x).
            if let Some(i) = self.links.pairs.iter().position(|&p| p == (x, y, 1.0)) {
                let d = b.diffs[i];
                let lo = down(1.0 + down((d.lo / ax.lo).min(d.lo / ax.hi)));
                let hi = up(1.0 + up((d.hi / ax.lo).max(d.hi / ax.hi)));
                a = Iv::new(a.lo.max(lo), a.hi.min(hi));
            }
            if !(a.lo > 0.0 && a.hi >= a.lo) {
                return None;
            }
            // The curve factors' and the scorer's roundings on both sides.
            let w = 32.0 * EPS;
            Some(Iv::new(down(down(c.lo * a.lo) * (1.0 - w)), up(up(c.hi * a.hi) * (1.0 + w))))
        })
    }

    /// Intersect each scaled pair's (1 + Mult_A)·Mult_C ranges through their ratio (`scale_ratios`): the shared curve
    /// cancels, so a limit on one bounds the other. Without it a limit on horizontal shake never reached vertical
    /// shake (M4A1, node bound 30 under a true floor near 95: 2026-12-26). False: no build meets the limits.
    fn couple_scales(&self, tb: &mut [TargetBox; SCORED], ratios: &[Option<Iv>; NSCALES]) -> bool {
        for (&(x, y), r) in self.links.scales.iter().zip(ratios) {
            let Some(r) = r else { continue };
            let (px, py) = (product(&tb[x]), product(&tb[y]));
            if !(px.lo > 0.0 && py.lo > 0.0 && px.hi.is_finite() && py.hi.is_finite()) {
                continue;
            }
            let nx = Iv::new(px.lo.max(down(py.lo / r.hi)), px.hi.min(up(py.hi / r.lo)));
            let ny = Iv::new(py.lo.max(down(px.lo * r.lo)), py.hi.min(up(px.hi * r.hi)));
            if nx.lo > nx.hi || ny.lo > ny.hi {
                return false;
            }
            for (t, old, new) in [(x, px, nx), (y, py, ny)] {
                if new != old {
                    tb[t].mult_a = Iv::point(0.0);
                    tb[t].mult_c = new;
                }
            }
        }
        true
    }

    /// Intersect each coupled pair's Mult_A ranges through their difference (proof in
    /// `docs/optimization/pruning_proofs.md`, "Coupled targets"): y = k·x + d with d in `b.diffs`, so x lies in
    /// x ∩ (y − d)/k and y in y ∩ (k·x + d). False when one becomes empty: no build in the box meets the limits.
    fn couple(&self, tb: &mut [TargetBox; SCORED], b: &BoxIn) -> bool {
        for (j, &(x, y, k)) in self.links.pairs.iter().enumerate() {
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
        for (e, limit, minimum) in &self.stat_bounds {
            if limit_impossible(e.eval(tb, b.profile, b.refs.as_ref()), *limit, *minimum) {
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

    /// How many ADS recoil profiles the chart bound encloses.
    pub fn profile_count(&self) -> usize {
        self.profiles.len()
    }

    /// The index of an ADS recoil profile id in the reachable set the chart bound encloses.
    pub fn profile_index(&self, id: &str) -> Option<usize> {
        self.profiles.iter().position(|x| x == id)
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

    /// A lower bound of `scorer::components`' shake2 over the box: each operation (product, square, sum) is monotone
    /// in the absolute multipliers, so the formula at their least absolute values is exact-or-lower; least over the
    /// ADS recoil rows the box can select (a decided row bounds that row only).
    fn shake_lower(&self, p: &Prepared, v: Iv, h: Iv, profile: Option<usize>) -> f64 {
        let (mv, mh) = (v.min_abs(), h.min_abs());
        if !(mv >= 0.0 && mh >= 0.0) {
            return 0.0;
        }
        if p.model.perceived.shake_form == "multiplier" {
            return mv * mv + mh * mh;
        }
        let ids = match profile {
            Some(i) => &self.profiles[i..=i],
            None => &self.profiles[..],
        };
        let mut best = f64::INFINITY;
        for id in ids {
            let [pitch, yaw] = p.model.recoil_profiles.get(id).map_or([0.0, 0.0], |r| r.shake);
            let (sv, sh) = (pitch.abs() * mv, yaw.abs() * mh);
            best = best.min(sv * sv + sh * sh);
        }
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
}

/// Lower bound of `scorer::kick_score` over target boxes (`pruning_proofs.md#rust-squared-felt-level-kick`).
/// `Iv` operations enclose the float result of each operation (rounding is monotone), so evaluating the scorer's
/// operations in its order over the boxes encloses the float kick; kick = h·h + v·v is at least 0.
/// `row`: the box's firing-animation row ids; the bound is the least over the rows in it (`tools/kick_score.mjs`
/// `kickScoreLower`).
pub fn kick_lower(k: &crate::model::KickScore, row: Iv, random: Iv, spring: Iv, [gk_h, gkk_h, gk_v, gkk_v]: [Iv; 4]) -> f64 {
    if !(k.reference > 0.0) || !k.reference.is_finite() {
        return 0.0;
    }
    let axis = |gk: Iv, gkk: Iv, c: &crate::model::KickPair| {
        let g = gk.mul(gkk).div_pos(k.reference);
        g.mul(Iv::point(c.random).mul(random).add(Iv::point(c.spring).mul(spring)).add(Iv::point(c.constant)))
    };
    let sets = k.axes_in(row.lo, row.hi);
    if sets.is_empty() {
        return 0.0;
    }
    sets.iter().map(|a| {
        let h = axis(gk_h, gkk_h, &a.h);
        let v = axis(gk_v, gkk_v, &a.v);
        let lo = h.mul(h).add(v.mul(v)).lo;
        if lo.is_nan() { 0.0 } else { lo.max(0.0) }
    }).fold(f64::INFINITY, f64::min)
}

/// The joint kick bound (`pruning_proofs.md#rust-joint-kick-bound-2026-12-07`). It applies when no mount writes the six
/// kick inputs by Set or Add and every main-attribute mapping onto them is DeltaThenScale, so each input is the
/// weapon's start times (1 + a Mult_A sum) times a product of positive factors: per item, and one curve value per
/// mapped main total. Weighted AM-GM turns ln(kick) into a lower bound linear in the logs of those factors (weights
/// `alpha`); ln(1 + s) is concave, so its chord over the reachable sums (slope `kappa`) is linear below it; and a
/// Lagrange multiplier `lambda` per mapped main splits the curve term over the items that move the main. Every item then adds
/// one number per parameter set (`Contrib::joint`, hull = min, plus = sum, so slots, tables and budgets compose as
/// for the other fields) instead of a per-input best, which couples each option's effects on all inputs.
#[derive(Clone, Debug)]
pub struct JointKick {
    /// Parameter sets in use (at most `NJ`).
    pub n: usize,
    /// Per parameter set: the weight of ln(input) per `KICK6` input (all at least 0).
    pub alpha: [[f64; 6]; NJ],
    /// Per parameter set, per entry of `mains`: the multiplier of that main's integer total.
    pub lambda: [[f64; 6]; NJ],
    /// Per kick input: the chord slope of ln(1 + s) over its reachable Mult_A sums (0 when the range is a point).
    pub kappa: [f64; 6],
    /// Per parameter set: the AM-GM constants, the weighted logs of the base values and the chords' intercepts.
    constant: [f64; NJ],
    /// The relevant mains (`Evaluator::mains` index) mapped onto a kick input.
    pub mains: Vec<usize>,
    /// `psi[j * mains.len() + m][T - off]`: the weighted log curve term of main `m` at offset T, minus lambda·T.
    psi: Vec<Vec<f64>>,
    off: i64,
}

/// −x ln x − (1−x) ln(1−x), 0 at the ends.
fn entropy(x: f64) -> f64 {
    if x <= 0.0 || x >= 1.0 {
        0.0
    } else {
        -x * x.ln() - (1.0 - x) * (1.0 - x).ln()
    }
}

/// w·ln c, 0 when w is 0 (the term is absent).
fn wlog(w: f64, c: f64) -> f64 {
    if w == 0.0 {
        0.0
    } else {
        w * c.ln()
    }
}

impl JointKick {
    /// Lower bound of the kick over a box: per parameter set, the constant, the box's joint sum and each mapped
    /// main's least curve term over the box's main range; the best set, exponentiated and shrunk for rounding.
    pub fn lower(&self, b: &BoxIn) -> f64 {
        let nm = self.mains.len();
        let mut idx = [(0usize, 0usize); 6];
        for (m, &k) in self.mains.iter().enumerate() {
            let (lo, hi) = b.mains[k];
            let (a, z) = (lo - self.off, hi - self.off);
            if a < 0 || z < a || z as usize >= self.psi[m].len() {
                return 0.0;
            }
            idx[m] = (a as usize, z as usize);
        }
        let mut best = f64::NEG_INFINITY;
        for j in 0..self.n {
            let mut l = self.constant[j] + b.joint[j];
            for (m, &(a, z)) in idx[..nm].iter().enumerate() {
                l += self.psi[j * nm + m][a..=z].iter().fold(f64::INFINITY, |x, &y| x.min(y));
            }
            if l > best {
                best = l;
            }
        }
        if !best.is_finite() {
            return 0.0;
        }
        let r = (best - 1e-9).exp() * (1.0 - 1e-9);
        if r.is_finite() && r >= 0.0 { r } else { 0.0 }
    }
}

impl Evaluator {
    /// Sets the joint kick bound's parameters (`JointKick`), or none when it does not apply. `weapon`: the weapon's own
    /// box (its mains are its offsets); `ranges`: per relevant main, the offsets a build may reach (to pick the
    /// multipliers). The caller has checked that no mount writes a kick input other than by Mult_C.
    /// `sums`: per `KICK6` input, the Mult_A sums a build may reach (the weapon's own included).
    pub fn setup_joint(&mut self, k: &crate::model::KickScore, weapon: &BoxIn, ranges: &[(i64, i64)], sums: &[(f64, f64); 6]) {
        self.joint = self.make_joint(k, weapon, ranges, sums);
    }

    fn make_joint(&self, k: &crate::model::KickScore, weapon: &BoxIn, ranges: &[(i64, i64)], sums: &[(f64, f64); 6]) -> Option<JointKick> {
        if !(self.weight("kick") > 0.0) {
            return None;
        }
        let r = k.reference;
        // Over every row a build may select: the least coefficients, and the constant dropped (both lower the kick).
        let least = k.least_axes()?;
        let (a, bb, c, d) = (least.h.random, least.h.spring, least.v.random, least.v.spring);
        if !(r > 0.0 && r.is_finite()) || [a, bb, c, d].iter().any(|x| !(x.is_finite() && *x >= 0.0)) {
            return None;
        }
        let maps: Vec<&Mapping> = self.mappings.iter().filter(|m| KICK6.contains(&m.target)).collect();
        if maps.iter().any(|m| m.kind != MappingType::DeltaThenScale) {
            return None;
        }
        let mut mains: Vec<usize> = Vec::new();
        for m in &maps {
            if !mains.contains(&m.main) {
                mains.push(m.main);
            }
        }
        if mains.len() > 6 {
            return None;
        }
        let off = self.main_range.0;
        let len = (self.main_range.1 - self.main_range.0 + 1) as usize;
        // Base values (the weapon's start and addend: no mount writes them), the Mult_A chords and a stock point to
        // pick weights.
        let mut base = [0.0; 6];
        let mut stock = [0.0; 6];
        let mut kappa = [0.0; 6];
        let mut intercept = [0.0; 6];
        for (i, &t) in KICK6.iter().enumerate() {
            let tb = &weapon.targets[t];
            let start = match (tb.initial, tb.forced) {
                (Some(v), true) => v,
                (Some(v), false) => v.hull(self.fallbacks[t]),
                (None, _) => self.fallbacks[t],
            };
            let v = start.add(tb.addend);
            let (s0, s1) = sums[i];
            if !(v.lo > 0.0 && v.hi.is_finite() && 1.0 + s0 > 0.0 && s1.is_finite() && s0 <= s1) {
                return None;
            }
            base[i] = v.lo;
            // ln(1 + s) ≥ ln(1 + s0) + kappa·(s − s0) on [s0, s1] (concave: above its chord).
            if s1 - s0 > 1e-12 {
                kappa[i] = ((1.0 + s1).ln() - (1.0 + s0).ln()) / (s1 - s0);
            }
            intercept[i] = (1.0 + s0).ln() - kappa[i] * s0;
            stock[i] = v.lo * (1.0 + tb.mult_a.lo).max(1e-300) * tb.mult_c.lo;
        }
        for m in &maps {
            let i = KICK6.iter().position(|&t| t == m.target).unwrap();
            let at = weapon.mains[m.main].0 - off;
            if at < 0 || at as usize >= len {
                return None;
            }
            stock[i] *= m.table[at as usize];
        }
        if stock.iter().any(|x| !(*x > 0.0 && x.is_finite())) {
            return None;
        }
        let split = |p: f64, q: f64| if p + q > 0.0 { p / (p + q) } else { 0.0 };
        let (ph, qh, pv, qv) = (a * stock[0], bb * stock[1], c * stock[0], d * stock[1]);
        let (uh, uv) = (split(ph, qh), split(pv, qv));
        let h0 = stock[2] * stock[3] / r * (ph + qh);
        let v0 = stock[4] * stock[5] / r * (pv + qv);
        if !(h0 + v0 > 0.0) {
            return None;
        }
        let w0 = if v0 == 0.0 { 1.0 } else if h0 == 0.0 { 0.0 } else { split(h0 * h0, v0 * v0) };
        // One axis weight, at the stock point: w0 ± 0.15 changed no node count on QJB 201, M4A1 or AKM and cost a
        // larger `Contrib` (note 15).
        let ws = [w0];
        let axis = |u: f64, p: f64, q: f64| -r.ln() + wlog(u, p) + wlog(1.0 - u, q) + entropy(u);
        let (ch, cv) = (axis(uh, a, bb), axis(uv, c, d));
        // ln of each map's curve value per offset (−∞ where it is not positive: no bound there).
        let ln_tables: Vec<Vec<f64>> = maps.iter().map(|m| m.table.iter().map(|&x| if x > 0.0 && x.is_finite() { x.ln() } else { f64::NEG_INFINITY }).collect()).collect();
        let nm = mains.len();
        let mut jk = JointKick { n: 0, alpha: [[0.0; 6]; NJ], lambda: [[0.0; 6]; NJ], kappa, constant: [0.0; NJ], mains: mains.clone(), psi: Vec::new(), off };
        for &w in &ws {
            let alpha = [
                2.0 * (w * uh + (1.0 - w) * uv),
                2.0 * (w * (1.0 - uh) + (1.0 - w) * (1.0 - uv)),
                2.0 * w,
                2.0 * w,
                2.0 * (1.0 - w),
                2.0 * (1.0 - w),
            ];
            let mut constant = entropy(w);
            if w > 0.0 {
                constant += 2.0 * w * ch;
            }
            if w < 1.0 {
                constant += 2.0 * (1.0 - w) * cv;
            }
            for i in 0..6 {
                if alpha[i] != 0.0 {
                    constant += alpha[i] * (base[i].ln() + intercept[i]);
                }
            }
            // φ_m(T): the weighted log curve term of each mapped main.
            let phi: Vec<Vec<f64>> = mains
                .iter()
                .map(|&k| {
                    (0..len)
                        .map(|i| {
                            maps.iter().zip(&ln_tables).filter(|(m, _)| m.main == k).fold(0.0, |s, (m, lt)| {
                                let al = alpha[KICK6.iter().position(|&t| t == m.target).unwrap()];
                                if al == 0.0 { s } else { s + al * lt[i] }
                            })
                        })
                        .collect()
                })
                .collect();
            // Multipliers: 0, and the secant slopes of φ over four quarters of each main's reachable range.
            for q in 0..5 {
                if jk.n == NJ {
                    break;
                }
                let mut lambda = [0.0; 6];
                for (m, &k) in mains.iter().enumerate() {
                    if q == 0 {
                        continue;
                    }
                    let (lo, hi) = ((ranges[k].0 - off).max(0), (ranges[k].1 - off).min(len as i64 - 1));
                    if hi <= lo {
                        continue;
                    }
                    let x0 = lo + (hi - lo) * (q - 1) / 4;
                    let x1 = lo + (hi - lo) * q / 4;
                    if x1 > x0 {
                        let s = (phi[m][x1 as usize] - phi[m][x0 as usize]) / (x1 - x0) as f64;
                        if s.is_finite() {
                            lambda[m] = s;
                        }
                    }
                }
                if q > 0 && (0..nm).all(|m| lambda[m] == 0.0) {
                    continue;
                }
                let j = jk.n;
                jk.alpha[j] = alpha;
                jk.lambda[j] = lambda;
                jk.constant[j] = constant;
                for m in 0..nm {
                    jk.psi.push(phi[m].iter().enumerate().map(|(i, &f)| f - lambda[m] * (off + i as i64) as f64).collect());
                }
                jk.n += 1;
            }
        }
        if !jk.constant[..jk.n].iter().all(|x| x.is_finite()) {
            return None;
        }
        Some(jk)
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

const SPAN_SHOTS: usize = 20;

/// Enclosure of the 20-shot span (`stats::recoil_span`) of one chart for an axis scale in `s`: point k is the running
/// float sum of terms fl(fl(c·s)/10) (negated on y), each monotone in s, so sums of each term's smaller (larger)
/// end-value enclose every point; the 5-decimal rounding and `max(0, ·) - min(0, ·)` are monotone. None when not finite.
fn span_range(coefficients: &[f64], horizontal: bool, s: Iv) -> Option<Iv> {
    if !(s.lo.is_finite() && s.hi.is_finite()) || coefficients.len() != SPAN_SHOTS {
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

/// Lower bound of the trigger pattern `TRIGGER_SIDEWAYS_WEIGHT · mx + my - ny` (`scorer::components`) for H in `h`, V in `v`: mx = max(0, max|x_i|),
/// my = max(0, max y_i), ny = min(0, min y_i) over the first `shots` chart points. Each point is a running float sum of
/// terms fl(fl(c·H)/10) (resp. -fl(fl(c·V)/10)) rounded to 5 decimals: monotone in H (resp. V) term by term, so the sums
/// at the interval ends, in the trajectory's own order, enclose every point. Float `+`/`-` are monotone, so the
/// formula on the enclosures' near ends, in the scorer's order, is at most the exact value.
fn trigger_pattern_lower(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, shots: usize) -> f64 {
    if !(h.lo.is_finite() && h.hi.is_finite() && v.lo.is_finite() && v.hi.is_finite()) {
        return f64::NEG_INFINITY;
    }
    let (mut p_lo, mut p_hi, mut m_lo, mut m_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut mx, mut my, mut ny) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY);
    for (ch, cv) in chart::trigger_coefficients(profile, shots) {
        let (a, b) = (ch * h.lo / 10.0, ch * h.hi / 10.0);
        p_lo += a.min(b);
        p_hi += a.max(b);
        let (c, d) = (cv * v.lo / 10.0, cv * v.hi / 10.0);
        m_lo -= c.max(d);
        m_hi -= c.min(d);
        let x = Iv::new(jsmath::round_to(p_lo, 1e5), jsmath::round_to(p_hi, 1e5));
        mx = mx.max(x.min_abs());
        my = my.max(jsmath::round_to(m_lo, 1e5));
        ny = ny.min(jsmath::round_to(m_hi, 1e5));
    }
    if mx == f64::NEG_INFINITY {
        return f64::NEG_INFINITY;
    }
    // The scorer: jsmath::max(0, max) and jsmath::min(0, min), then W·(mx·m_h) + my·m_v − ny·m_v in its order. Each
    // product of a non-negative lower value with m ≥ 0 is monotone (pruning_proofs.md, random recoil).
    let [mh, mv] = profile.random;
    chart::TRIGGER_SIDEWAYS_WEIGHT * (jsmath::max(0.0, mx) * mh) + jsmath::max(0.0, my) * mv - jsmath::min(0.0, ny) * mv
}

/// Smallest and largest x·r for x in [lo, hi], r in `r` (0 ≤ r ≤ 1): float products are monotone, so the ends enclose them.
fn recovered(lo: f64, hi: f64, r: Iv) -> (f64, f64) {
    ((lo * r.lo).min(lo * r.hi), (hi * r.lo).max(hi * r.hi))
}

/// Lower bound of the chart pattern loss `vertical + SIDEWAYS_WEIGHT · horizontal` for H in `h`, V in `v`, with each shot's
/// recovery factors [H, V] in `factors`.
fn pattern_lower(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, factors: &[[Iv; 2]]) -> f64 {
    let coefficients = chart::shot_coefficients(profile, single, 20);
    let (mut p_lo, mut p_hi, mut m_lo, mut m_hi) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut y_max_lo, mut y_min_hi) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut horizontal = 0.0f64;
    for (&(ch, cv), &[rh, rv]) in coefficients.iter().zip(factors) {
        (p_lo, p_hi) = recovered(p_lo, p_hi, rh);
        (m_lo, m_hi) = recovered(m_lo, m_hi, rv);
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
    }
    let vertical = (y_max_lo - y_min_hi).max(0.0);
    // The scorer's `vertical·m_v + SIDEWAYS_WEIGHT·(horizontal·m_h)`, on non-negative lower values: monotone.
    let [mh, mv] = profile.random;
    vertical * mv + chart::SIDEWAYS_WEIGHT * (horizontal * mh)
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
/// running sum plus the 5-decimal rounding). With recovery S_i = r_i·S_{i−1} + c_i/10; each r_i ≤ 1 only shrinks the
/// earlier terms' errors and adds one rounding per shot. Tight when H and V are intervals (the per-shot enclosures of
/// `pattern_lower` lose the correlation between shots).
fn pattern_lower_affine(profile: &crate::model::RecoilProfile, h: Iv, v: Iv, single: bool, factors: &[[Iv; 2]]) -> f64 {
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
        let [rh, rv] = factors[i];
        let shrink = |x: Iv, r: Iv| if r.lo == 1.0 { x } else { mul_out(x, r) };
        s = add_out(shrink(s, rh), tenth(ch));
        t = add_out(shrink(t, rv), tenth(cv));
        sa = up(sa + up(ch.abs() / 10.0));
        ta = up(ta + up(cv.abs() / 10.0));
        // Float error of i+1 terms (two roundings each), i+1 additions and i recovery products, then round5.
        let k = (4 * i + 8) as f64 * EPS;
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
    let [mh, mv] = profile.random;
    down(down(vertical * mv) + down(chart::SIDEWAYS_WEIGHT * down(horizontal * mh)))
}

#[cfg(test)]
mod kick_tests {
    use super::*;
    use crate::model::{KickPair, KickScore};

    fn exact(k: &KickScore, x: [f64; 6]) -> f64 {
        // `scorer::kick_score`'s operations, in its order.
        let gh = (x[2] * x[3]) / k.reference;
        let gv = (x[4] * x[5]) / k.reference;
        let h = gh * ((k.h.random * x[0] + k.h.spring * x[1]) + k.h.constant);
        let v = gv * ((k.v.random * x[0] + k.v.spring * x[1]) + k.v.constant);
        h * h + v * v
    }

    fn lower(k: &KickScore, b: [Iv; 6]) -> f64 {
        kick_lower(k, Iv::point(0.0), b[0], b[1], [b[2], b[3], b[4], b[5]])
    }

    #[test]
    fn kick_lower_is_exact_on_points_and_sound_on_boxes() {
        let mut seed = 12345u64;
        let mut rnd = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 11) as f64 / (1u64 << 53) as f64
        };
        for trial in 0..20000 {
            let sign = if trial % 7 == 0 { -1.0 } else { 1.0 };
            let k = KickScore {
                form: "felt".into(),
                reference: 0.5 + rnd(),
                fallbacks: KickPair { random: 1.0, spring: 1.0, constant: 0.0 },
                h: KickPair { random: 4.0 * rnd(), spring: sign * rnd(), constant: if trial % 3 == 0 { rnd() } else { 0.0 } },
                v: KickPair { random: 2.0 * rnd(), spring: 3.0 * rnd(), constant: if trial % 3 == 0 { rnd() } else { 0.0 } },
                row: None,
            };
            let mut b = [Iv::point(0.0); 6];
            for slot in b.iter_mut() {
                let (x, y) = (2.0 * rnd() - 0.2, 2.0 * rnd() - 0.2);
                *slot = Iv::new(x.min(y), x.max(y));
            }
            let point: [f64; 6] = std::array::from_fn(|i| b[i].lo + (b[i].hi - b[i].lo) * rnd());
            let value = exact(&k, point);
            assert_eq!(lower(&k, point.map(Iv::point)).to_bits(), value.max(0.0).to_bits(), "point bound is exact");
            assert!(lower(&k, b) <= value, "box bound {} above a member's kick {value}", lower(&k, b));
        }
    }
}
