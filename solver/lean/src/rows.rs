//! What each part and slider position adds to the numbers a request reads (`Contrib`): one row per mountable part, and one
//! per position of each of its sliders. Sums of rows, and hulls of rows for choices still open, are what every bound reads.
use crate::bounds::Evaluator;
use crate::expr::{Refs, TargetBox, SCORED};
use crate::fold::{self, Tunes};
use crate::interval::{down, up, Iv, Prod, Sum};
use crate::jsmath::js_number;
use crate::kick::{self, NJ};
use crate::legal::{Atom, Legality};
use crate::model::Modifier;
use crate::scorer::{chart_timing, ChartTiming, MountedNode, Prepared};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

/// Most coupled target pairs (`Links::pairs`), plus one entry for the `Split` sum.
pub const NPAIRS: usize = 8;

/// Most pairs of targets scaled by the same curves (`Links::scales`).
pub const NSCALES: usize = 3;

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

impl Sched {
    pub fn unknown() -> Sched {
        Sched { chart: Timing::Unknown, profile: None, refs: None }
    }
}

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
    /// Joint kick numbers (`kick::JointKick`).
    pub joint: [f64; crate::kick::NJ],
    /// Per coupled pair (x, y, k) of `Links::pairs`: an enclosure of every build's float Mult_A of y minus k times
    /// that of x; the last entry encloses the `Split` sum.
    pub diffs: [Iv; NPAIRS],
    /// Per `Links::scales` pair (x, y): an enclosure of Mult_C of y over that of x, curve mappings left out.
    pub ratios: [Iv; NSCALES],
}

pub const MAX_MAINS: usize = 6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Contrib {
    pub add: [Sum; SCORED],
    pub mult_a: [Sum; SCORED],
    pub mult_c: [Prod; SCORED],
    pub initial: [Option<Iv>; SCORED],
    pub forced: [bool; SCORED],
    /// Every laser may count or not here; read `Contrib::main`, which also knows that only the strongest does.
    pub mains: [(i64, i64); MAX_MAINS],
    /// The mains without laser bonuses.
    pub plain: [(i64, i64); MAX_MAINS],
    /// Per `boxeval::MAIN_SETS` entry: the sum of those mains without laser bonuses (`fill_diffs`).
    pub main_sums: [(i64, i64); MAIN_SETS.len()],
    /// The laser bonus to each main. Only the strongest laser counts (`fold.rs`), so two parts give the larger, not the
    /// sum: M4A1's four open rail slots promised +64 handling where +16 is the most (ADS limits, 2026-12-26).
    pub lasers: [(i64, i64); MAX_MAINS],
    /// Joint kick numbers (`kick::JointKick`), one per multiplier (plus: sum, hull: min; 0 for nothing mounted).
    pub joint: [f64; NJ],
    /// Per coupled pair (x, y, k) (`Evaluator::pairs`): Mult_A of y minus k times Mult_A of x, as its own sum (`fill_diffs`);
    /// the last entry is the `Split` sum.
    pub diff: [Sum; NPAIRS],
    /// Per `Links::scales` pair (x, y): Mult_C of y over Mult_C of x, as its own product (`fill_diffs`).
    pub ratio: [Prod; NSCALES],
}

impl Contrib {
    pub fn zero() -> Contrib {
        Contrib {
            add: [Sum::default(); SCORED],
            mult_a: [Sum::default(); SCORED],
            mult_c: [Prod::default(); SCORED],
            initial: [None; SCORED],
            forced: [false; SCORED],
            mains: [(0, 0); MAX_MAINS],
            plain: [(0, 0); MAX_MAINS],
            main_sums: [(0, 0); MAIN_SETS.len()],
            lasers: [(0, 0); MAX_MAINS],
            joint: [0.0; NJ],
            diff: [Sum::default(); NPAIRS],
            ratio: [Prod::default(); NSCALES],
        }
    }

    /// Every field's exact bits: equal only for identical contributions (`tune::distinct_positions`).
    pub fn bits(&self) -> Vec<u64> {
        let Contrib { add, mult_a, mult_c, initial, forced, mains, plain, main_sums, lasers, joint, diff, ratio } = self;
        let mut out = Vec::with_capacity(512);
        for s in add.iter().chain(mult_a).chain(diff) {
            out.extend([s.lo.to_bits(), s.hi.to_bits(), s.mag.to_bits(), s.n as u64]);
        }
        for p in mult_c.iter().chain(ratio) {
            out.extend([p.lo.to_bits(), p.hi.to_bits(), p.n as u64]);
        }
        for i in initial {
            out.extend(i.map_or([0; 3], |v| [1, v.lo.to_bits(), v.hi.to_bits()]));
        }
        out.extend(forced.iter().map(|&f| f as u64));
        out.extend(mains.iter().chain(plain).chain(main_sums).chain(lasers).flat_map(|m| [m.0 as u64, m.1 as u64]));
        out.extend(joint.iter().map(|x| x.to_bits()));
        out
    }

    /// Both parts present.
    pub fn plus(&self, o: &Contrib) -> Contrib {
        let mut r = *self;
        // A field `o` never writes (no terms: exactly 0 or 1) stays as it is; most are, and this runs for every bound.
        for i in 0..SCORED {
            if o.add[i].n != 0 {
                r.add[i] = self.add[i].add(&o.add[i]);
            }
            if o.mult_a[i].n != 0 {
                r.mult_a[i] = self.mult_a[i].add(&o.mult_a[i]);
            }
            if o.mult_c[i].n != 0 {
                r.mult_c[i] = self.mult_c[i].mul(&o.mult_c[i]);
            }
            if o.initial[i].is_some() {
                r.initial[i] = hull_opt(self.initial[i], o.initial[i]);
            }
            r.forced[i] |= o.forced[i];
        }
        for k in 0..MAX_MAINS {
            r.mains[k] = (self.mains[k].0 + o.mains[k].0, self.mains[k].1 + o.mains[k].1);
            r.plain[k] = (self.plain[k].0 + o.plain[k].0, self.plain[k].1 + o.plain[k].1);
            r.lasers[k] = (self.lasers[k].0.max(o.lasers[k].0), self.lasers[k].1.max(o.lasers[k].1));
        }
        for j in 0..MAIN_SETS.len() {
            r.main_sums[j] = (self.main_sums[j].0 + o.main_sums[j].0, self.main_sums[j].1 + o.main_sums[j].1);
        }
        for j in 0..NJ {
            r.joint[j] = self.joint[j] + o.joint[j];
        }
        for j in 0..NPAIRS {
            if o.diff[j].n != 0 {
                r.diff[j] = self.diff[j].add(&o.diff[j]);
            }
        }
        for j in 0..NSCALES {
            if o.ratio[j].n != 0 {
                r.ratio[j] = self.ratio[j].mul(&o.ratio[j]);
            }
        }
        r
    }

    /// Either part.
    pub fn hull(&self, o: &Contrib) -> Contrib {
        let mut r = *self;
        for i in 0..SCORED {
            if (self.add[i].n | o.add[i].n) != 0 {
                r.add[i] = self.add[i].hull(&o.add[i]);
            }
            if (self.mult_a[i].n | o.mult_a[i].n) != 0 {
                r.mult_a[i] = self.mult_a[i].hull(&o.mult_a[i]);
            }
            if (self.mult_c[i].n | o.mult_c[i].n) != 0 {
                r.mult_c[i] = self.mult_c[i].hull(&o.mult_c[i]);
            }
            r.initial[i] = hull_opt(self.initial[i], o.initial[i]);
            r.forced[i] = self.forced[i] && o.forced[i];
        }
        for k in 0..MAX_MAINS {
            r.mains[k] = (self.mains[k].0.min(o.mains[k].0), self.mains[k].1.max(o.mains[k].1));
            r.plain[k] = (self.plain[k].0.min(o.plain[k].0), self.plain[k].1.max(o.plain[k].1));
            r.lasers[k] = (self.lasers[k].0.min(o.lasers[k].0), self.lasers[k].1.max(o.lasers[k].1));
        }
        for j in 0..MAIN_SETS.len() {
            r.main_sums[j] = (self.main_sums[j].0.min(o.main_sums[j].0), self.main_sums[j].1.max(o.main_sums[j].1));
        }
        for j in 0..NJ {
            r.joint[j] = self.joint[j].min(o.joint[j]);
        }
        for j in 0..NPAIRS {
            r.diff[j] = self.diff[j].hull(&o.diff[j]);
        }
        for j in 0..NSCALES {
            r.ratio[j] = self.ratio[j].hull(&o.ratio[j]);
        }
        r
    }

    /// The range of main `k`, its laser bonus included. The plain sum keeps each laser with its own penalty (one open
    /// slot), the other form counts one laser (several slots): both hold, so the tighter end of each does.
    pub fn main(&self, k: usize) -> (i64, i64) {
        (self.mains[k].0.max(self.plain[k].0 + self.lasers[k].0), self.mains[k].1.min(self.plain[k].1 + self.lasers[k].1))
    }

    /// Does this part leave every loss input unchanged (no write at all to a loss target or a main feeding one)?
    pub fn loss_free(&self, targets: &[usize], mains: &[bool]) -> bool {
        targets.iter().all(|&t| self.add[t].n == 0 && self.mult_a[t].n == 0 && self.mult_c[t].n == 0 && self.initial[t].is_none())
            && mains.iter().enumerate().all(|(k, &f)| !f || self.mains[k] == (0, 0))
    }

    /// The box of a part of a build: `weapon` is the weapon's own operations (`Bounder::weapon`), which every build
    /// folds first, so they join the order-free sums and products before widening.
    pub fn to_box(&self, weapon: &Contrib, sched: Sched, mains: usize) -> BoxIn {
        let whole = weapon.plus(self);
        whole.to_box_alone(sched, mains)
    }

    fn to_box_alone(&self, sched: Sched, mains: usize) -> BoxIn {
        let mut targets = [TargetBox::default(); SCORED];
        for i in 0..SCORED {
            targets[i] = TargetBox {
                initial: self.initial[i],
                forced: self.forced[i],
                addend: self.add[i].widen(),
                mult_a: self.mult_a[i].widen(),
                mult_c: self.mult_c[i].widen(),
            };
        }
        BoxIn { targets, mains: (0..mains).map(|k| self.main(k)).collect(), timing: sched.chart, profile: sched.profile, refs: sched.refs, joint: self.joint,
            diffs: std::array::from_fn(|j| self.diff[j].widen()), ratios: std::array::from_fn(|j| self.ratio[j].widen()),
            main_sums: std::array::from_fn(|j| MAIN_SETS[j].iter().fold(self.main_sums[j], |s, &k| (s.0 + self.lasers[k].0, s.1 + self.lasers[k].1))) }
    }
}

/// `TuneControl::blocks`. Rebuild after any change to `points` (the joint kick sums are set last).
fn block_hulls(points: &[Contrib], distinct: &[usize]) -> Vec<Contrib> {
    distinct.chunks(BLOCK).map(|run| run[1..].iter().fold(points[run[0]], |a, &k| a.hull(&points[k]))).collect()
}

/// Set an item's or a tuning position's pair differences from its own Mult_A sums (each encloses its real sum), and its
/// Mult_C ratios from its own products (likewise; the term counts add, so `widen` covers both float products). The
/// difference's magnitude and term count add both sides', so its `widen` also covers both float running sums.
fn fill_diffs(c: &mut Contrib, links: &Links) {
    for j in 0..MAIN_SETS.len() {
        c.main_sums[j] = MAIN_SETS[j].iter().fold((0, 0), |s, &k| (s.0 + c.plain[k].0, s.1 + c.plain[k].1));
    }
    for (j, &(x, y, k)) in links.pairs.iter().enumerate() {
        let (a, b) = (c.mult_a[x], c.mult_a[y]);
        c.diff[j] = if a.n == 0 && b.n == 0 {
            Sum::default()
        } else {
            let (p, q) = (k * a.lo, k * a.hi);
            let (lo, hi) = (down(p.min(q)), up(p.max(q)));
            Sum { lo: down(b.lo - hi), hi: up(b.hi - lo), mag: up(up(k.abs() * a.mag) + b.mag), n: a.n + b.n }
        };
    }
    if let Some(s) = &links.split {
        let scaled = |t: usize, k: f64| {
            let a = c.mult_a[t];
            if a.n == 0 {
                return Sum::default();
            }
            let (p, q) = (k * a.lo, k * a.hi);
            Sum { lo: down(p.min(q)), hi: up(p.max(q)), mag: up(k.abs() * a.mag), n: a.n }
        };
        c.diff[NPAIRS - 1] = scaled(s.y1, s.c1).add(&scaled(s.y2, s.c2)).add(&scaled(s.x, s.sign));
    }
    for (j, &(x, y)) in links.scales.iter().enumerate() {
        let (a, b) = (c.mult_c[x], c.mult_c[y]);
        c.ratio[j] = if a.n == 0 && b.n == 0 {
            Prod::default()
        } else if a.lo > 0.0 && b.lo > 0.0 {
            Prod { lo: down(b.lo / a.hi), hi: up(b.hi / a.lo), n: a.n + b.n }
        } else {
            Prod { lo: f64::NEG_INFINITY, hi: f64::INFINITY, n: a.n + b.n }
        };
    }
}

/// Coupled pairs (`Evaluator::pairs`): two read targets, at least one limited, that every present tuning control
/// writes with the same Mult_A values at every position (or not at all), and at least one control writes (k = 1).
/// Then trades: a limited x and a loss or tail input y that some control moves along the line y = k·x + c, most
/// controls first. Without them the bound let each such control take its best y and its best x at once.
/// Last, two trades of the same x that no control makes together form the `Split`, and the targets written like its
/// y1 or y2 are paired with them, so a slice of y1 or y2 narrows those too.
/// `scales`: read targets, at least one limited, that the same main-attribute curves scale.
fn alike_pairs(p: &Prepared, eval: &Evaluator, router: &Router) -> Links {
    let m = &p.model;
    let mut read: Vec<usize> = eval.loss_targets();
    read.extend(eval.tail_targets());
    read.retain(|&t| t < SCORED && eval.target_ids[t] != u32::MAX && !eval.velocity_layers.iter().any(|&(_, s)| s == t));
    read.sort();
    read.dedup();
    let limited = eval.limit_slots();
    // Per control: each read slot's Mult_A value lists (bit patterns), sorted.
    let mut per_control: Vec<HashMap<usize, Vec<Vec<u64>>>> = Vec::new();
    for n in &m.mounts.nodes {
        let Some(controls) = m.controls.get(&n.controls) else { continue };
        for control in controls.iter().filter(|c| c.present && c.enabled) {
            let mut w: HashMap<usize, Vec<Vec<u64>>> = HashMap::new();
            for (writes, modifier, values, velocity) in control_functions_layered(p, control) {
                if velocity || modifier != Modifier::MultA {
                    continue;
                }
                for id in writes {
                    if let Some(&s) = router.scored.get(&id).filter(|s| read.contains(s)) {
                        w.entry(s).or_default().push(values.iter().map(|v| v.to_bits()).collect());
                    }
                }
            }
            for v in w.values_mut() {
                v.sort();
            }
            per_control.push(w);
        }
    }
    let mut pairs = Vec::new();
    for (i, &x) in read.iter().enumerate() {
        for &y in &read[i + 1..] {
            if !(limited.contains(&x) || limited.contains(&y)) {
                continue;
            }
            let alike = per_control.iter().all(|w| w.get(&x) == w.get(&y));
            let written = per_control.iter().any(|w| w.contains_key(&x));
            if alike && written && pairs.len() < NPAIRS - 1 {
                pairs.push((x, y, 1.0));
            }
        }
    }
    let mut trades: Vec<(usize, usize, f64, usize)> = Vec::new();
    for w in &per_control {
        for &x in limited.iter().filter(|x| read.contains(x)) {
            for &y in read.iter().filter(|&&y| y != x && !pairs.iter().any(|&(a, b, _)| (a, b) == (x, y) || (a, b) == (y, x))) {
                let (Some([vx]), Some([vy])) = (w.get(&x).map(|v| &v[..]), w.get(&y).map(|v| &v[..])) else { continue };
                let span = |v: &Vec<u64>| f64::from_bits(v[v.len() - 1]) - f64::from_bits(v[0]);
                // Any finite nonzero k is sound; rounding only merges equal slopes that differ in the last bits.
                let k = (span(vy) / span(vx) * 1e6).round() / 1e6;
                if !(k.is_finite() && k != 0.0) {
                    continue;
                }
                match trades.iter_mut().find(|t| (t.0, t.1, t.2) == (x, y, k)) {
                    Some(t) => t.3 += 1,
                    None => trades.push((x, y, k, 1)),
                }
            }
        }
    }
    trades.sort_by(|a, b| b.3.cmp(&a.3).then((a.0, a.1).cmp(&(b.0, b.1))).then(a.2.total_cmp(&b.2)));
    pairs.extend(trades.iter().take(NPAIRS - 1 - pairs.len()).map(|&(x, y, k, _)| (x, y, k)));
    let split = trades.first().and_then(|&(x, y1, k1, _)| {
        let apart = |y: usize| !per_control.iter().any(|w| w.contains_key(&y1) && w.contains_key(&y));
        let &(_, y2, k2, _) = trades.iter().find(|t| t.0 == x && (t.2 < 0.0) == (k1 < 0.0) && apart(t.1))?;
        Some(Split { x, y1, y2, c1: 1.0 / k1.abs(), c2: 1.0 / k2.abs(), sign: -k1.signum() })
    });
    if let Some(s) = &split {
        for y in [s.y1, s.y2] {
            for &z in read.iter().filter(|&&z| z != y && !limited.contains(&z)) {
                if pairs.len() < NPAIRS - 1 && per_control.iter().all(|w| w.get(&y) == w.get(&z)) {
                    pairs.push((y, z, 1.0));
                }
            }
        }
    }
    let mut scales = Vec::new();
    for (i, &x) in read.iter().enumerate() {
        for &y in &read[i + 1..] {
            if scales.len() < NSCALES && (limited.contains(&x) || limited.contains(&y)) && eval.same_scale(x, y) {
                scales.push((x, y));
            }
        }
    }
    Links { pairs, split, scales }
}

/// Per slot, the largest step (at least 1e-5) that every Mult_A term the model can write there is a whole multiple of,
/// each within 1e-13 and at most 10 in size (`Evaluator::snap`); 0 when there is none.
fn lattice_steps(p: &Prepared, eval: &Evaluator, router: &Router) -> [f64; SCORED] {
    let m = &p.model;
    let mut values: Vec<Vec<f64>> = vec![Vec::new(); SCORED];
    let mut push = |writes: &[u32], v: f64| {
        for w in writes {
            if let Some(&s) = router.scored.get(w) {
                values[s].push(v);
            }
        }
    };
    for op in m.weapon_ops.iter().chain(m.items.values().flat_map(|item| &item.ops)) {
        if op.modifier == Modifier::MultA {
            push(&op.writes, op.value);
        }
    }
    for control in m.controls.values().flatten() {
        for (writes, modifier, vs, velocity) in control_functions_layered(p, control) {
            if modifier == Modifier::MultA && !velocity {
                for v in vs {
                    push(&writes, v);
                }
            }
        }
    }
    const SCALE: f64 = 1e5;
    let step_of = |vs: &[f64]| -> f64 {
        let mut g: u64 = 0;
        for &v in vs.iter().filter(|v| v.is_finite()) {
            let n = (v * SCALE).round();
            if v.abs() > 10.0 || (v - n / SCALE).abs() > 1e-13 {
                return 0.0;
            }
            let (mut a, mut b) = (g, n.abs() as u64);
            while b != 0 {
                (a, b) = (b, a % b);
            }
            g = a;
        }
        let step = g as f64 / SCALE;
        let on = |v: &f64| !v.is_finite() || (v - step * (v / step).round()).abs() <= 1e-13;
        if g == 0 || !vs.iter().all(on) { 0.0 } else { step }
    };
    let mut out = [0.0; SCORED];
    for (s, vs) in values.iter().enumerate() {
        if !eval.velocity_layers.iter().any(|&(_, l)| l == s) {
            out[s] = step_of(vs);
        }
    }
    out
}

fn hull_opt(a: Option<Iv>, b: Option<Iv>) -> Option<Iv> {
    match (a, b) {
        (Some(x), Some(y)) => Some(x.hull(y)),
        (x, None) => x,
        (None, y) => y,
    }
}

/// A scored tuning control of a mounted item: its grid, each position's exact contribution, their hull, and
/// which objectives it can change.
#[derive(Clone, Debug)]
pub struct TuneControl {
    pub tune_id: String,
    pub grid: Vec<f64>,
    pub points: Vec<Contrib>,
    pub hull: Contrib,
    pub loss: bool,
    /// Writes a stat-limit input that is not a loss input (tuned after the loss controls, before handling-only).
    pub limit: bool,
    /// Writes a stat-limit input, loss input or not (`tune.rs` `restrict` tests only these).
    pub limited: bool,
    /// Grid indices kept: one per distinct contribution, the one whose key text sorts first (computed once here;
    /// comparing contributions is expensive).
    pub distinct: Vec<usize>,
    /// The hull of each run of `BLOCK` entries of `distinct`: a tuning bounds a whole run before its positions.
    pub blocks: Vec<Contrib>,
    pub handling: bool,
}

pub struct NodeInfo {
    pub contrib: Contrib,
    pub fixed: Contrib,
    pub controls: Vec<TuneControl>,
    pub child: Option<usize>,
    pub active: Atom,
    pub timing_writer: bool,
    /// Tuning that writes a timing target makes the schedule depend on positions (no fixed schedule).
    pub timing_tuned: bool,
    /// Writes a reference (a recoil or aiming profile, say): never loss-free.
    writes_reference: bool,
}

impl NodeInfo {
    /// Its effect is `fixed`, whatever else is mounted and in whatever order, but for float rounding.
    fn plain(&self) -> bool {
        self.controls.is_empty() && !self.timing_writer && !self.writes_reference && !self.fixed.forced.contains(&true) && self.fixed.initial.iter().all(|x| x.is_none())
    }
}

/// The fold fields a model operation writes, mapped to scored targets and relevant mains.
struct Router {
    scored: HashMap<u32, usize>,
    mains: HashMap<u32, usize>,
    timing: Vec<u32>,
    /// Velocity-tuning layer slot per target (`Evaluator::velocity_layers`).
    velocity: HashMap<u32, usize>,
}

impl Router {
    /// A velocity tuning function's writes fold into the velocity layer (`fold.rs`), not the numeric bucket.
    fn apply_velocity(&self, c: &mut Contrib, writes: &[u32], modifier: Modifier, lo: f64, hi: f64) -> Result<(), String> {
        if !(lo.is_finite() && hi.is_finite()) {
            return Ok(());
        }
        for &w in writes {
            if let Some(&t) = self.velocity.get(&w) {
                Self::slot(c, t, modifier, lo, hi, false)?;
            }
        }
        Ok(())
    }

    fn slot(c: &mut Contrib, t: usize, modifier: Modifier, a: f64, b: f64, laser: bool) -> Result<(), String> {
        match modifier {
            Modifier::Add => c.add[t] = c.add[t].add(&Sum::term(a, b)),
            Modifier::MultA => c.mult_a[t] = c.mult_a[t].add(&Sum::term(a, b)),
            Modifier::MultC => {
                if laser {
                    return Err("unsupported: laser Mult_C".into());
                }
                c.mult_c[t] = c.mult_c[t].mul(&Prod::factor(a, b))
            }
            Modifier::Set => {
                c.initial[t] = hull_opt(c.initial[t], Some(Iv::new(a, b)));
                if a == b && !laser {
                    c.forced[t] = true;
                }
            }
            Modifier::None => {}
        }
        Ok(())
    }

    /// A laser's non-negative bonus to the main it is keyed by (`Contrib::lasers`). False: `op` is not one.
    fn apply_laser(&self, c: &mut Contrib, op: &crate::model::Op) -> bool {
        let Some(&k) = op.laser.and_then(|key| self.mains.get(&key)) else { return false };
        // Any other target it writes keeps the plain rule: each laser may count or not.
        if op.modifier != Modifier::Add || !(op.value >= 0.0) || op.value.fract() != 0.0 || op.value > 1e6
            || op.writes.iter().any(|w| Some(*w) != op.laser && (self.mains.contains_key(w) || self.scored.contains_key(w)))
            || self.scored.contains_key(&op.laser.unwrap()) || op.writes.iter().filter(|w| Some(**w) == op.laser).count() != 1 {
            return false;
        }
        let v = op.value as i64;
        c.lasers[k] = (c.lasers[k].0.max(v), c.lasers[k].1.max(v));
        c.mains[k].1 += v;
        true
    }

    fn apply(&self, c: &mut Contrib, writes: &[u32], modifier: Modifier, lo: f64, hi: f64, laser: bool) -> Result<(), String> {
        if !(lo.is_finite() && hi.is_finite()) {
            return Ok(()); // nonfinite writes are ignored by the calculator
        }
        for &w in writes {
            if let Some(&k) = self.mains.get(&w) {
                if modifier != Modifier::Add || lo.fract() != 0.0 || hi.fract() != 0.0 {
                    return Err("unsupported: a non-integer or non-additive write to a curve-mapped main attribute".into());
                }
                let (a, b) = if laser { (lo.min(0.0), hi.max(0.0)) } else { (lo, hi) };
                for m in [&mut c.mains[k], &mut c.plain[k]] {
                    *m = (m.0 + a as i64, m.1 + b as i64);
                }
            }
            if let Some(&t) = self.scored.get(&w) {
                let (a, b) = if laser { (lo.min(0.0), hi.max(0.0)) } else { (lo, hi) };
                Self::slot(c, t, modifier, a, b, laser)?;
            }
        }
        Ok(())
    }

    fn writes_timing(&self, writes: &[u32]) -> bool {
        writes.iter().any(|w| self.timing.contains(w))
    }
}

/// Every grid position's value of each scored function of a control: (writes, modifier, values per position).
pub fn control_functions(p: &Prepared, control: &crate::model::Control) -> Vec<(Vec<u32>, Modifier, Vec<f64>)> {
    control_functions_layered(p, control).into_iter().map(|(w, m, v, _)| (w, m, v)).collect()
}

/// `control_functions` with each function's velocity-layer flag.
pub fn control_functions_layered(p: &Prepared, control: &crate::model::Control) -> Vec<(Vec<u32>, Modifier, Vec<f64>, bool)> {
    let m = &p.model;
    let mut out = Vec::new();
    for function in &control.functions {
        let points = function.curve.as_ref().and_then(|id| m.curves.get(id));
        let values = control
            .grid
            .iter()
            .map(|&position| {
                let applied = crate::curves::tune_value(control, position);
                match points.and_then(|pts| crate::curves::evaluate(pts, applied)) {
                    Some(v) if v.is_finite() => {
                        if function.velocity {
                            crate::jsmath::fround(v)
                        } else {
                            v
                        }
                    }
                    _ => f64::NAN, // skipped by the calculator: no write
                }
            })
            .collect();
        out.push((function.writes.clone(), function.modifier, values, function.velocity));
    }
    out
}

/// Positions per block (`TuneControl::blocks`): about the square root of the usual 101-position grid.
pub const BLOCK: usize = 10;

/// Text that decides key order between two positions of one control (the value is followed by `]`).
fn key_text(v: f64) -> String {
    js_number(v) + "]"
}

/// Grid indices with distinct contributions: of each set of identical contributions, the index whose key text
/// sorts first, in grid order of first occurrence.
pub fn distinct_positions(grid: &[f64], points: &[Contrib]) -> Vec<usize> {
    // Ordered, not hashed: most positions differ in the first few numbers of hundreds.
    let mut seen: std::collections::BTreeMap<Vec<u64>, usize> = Default::default();
    let mut groups: Vec<usize> = Vec::new();
    for k in 0..grid.len() {
        let bits = points[k].bits();
        match seen.get(&bits) {
            Some(&g) => {
                if key_text(grid[k]) < key_text(grid[groups[g]]) {
                    groups[g] = k;
                }
            }
            None => {
                seen.insert(bits, groups.len());
                groups.push(k);
            }
        }
    }
    groups
}

/// Every part's row, the gun's own, and what is needed to find a build's firing schedule and profiles.
pub struct Rows {
    pub nodes: Vec<NodeInfo>,
    /// The weapon's own operations (fold order: before every item), enclosed like an item's.
    pub weapon: Contrib,
    /// The root group.
    pub root: usize,
    /// Per group: per slot, (decision group or None, node indices).
    pub slots: Vec<Vec<(Option<usize>, Vec<usize>)>>,
    /// Native mount order rank of each node.
    pub rank: Vec<usize>,
    /// Per node: the first one that adds exactly the same to every fold and has no slider, else itself.
    pub twin: Vec<usize>,
    /// How many mains the request reads.
    pub mains: usize,
    timing_nodes: Vec<usize>,
    /// Nodes whose operations write the ADS recoil profile reference; None when a laser operation writes it (its
    /// kept-or-dropped rule depends on other nodes, so the profile is left open).
    profile_nodes: Option<Vec<usize>>,
    /// The same for any profile reference, when a limit or entry reads one (`Sched::refs`).
    ref_nodes: Option<Vec<usize>>,
    charts: RefCell<HashMap<Vec<usize>, Timing>>,
    refs: RefCell<HashMap<Vec<usize>, Option<Refs>>>,
}

impl Rows {
    /// Also gives `eval` what it reads off the parts: coupled targets, lattices, the joint kick bound, the slowest string.
    pub fn new(p: &Prepared, legality: &Legality, eval: &mut Evaluator) -> Result<Rows, String> {
        let m = &p.model;
        let mounts = &m.mounts;
        let router = Router {
            scored: eval.target_ids.iter().enumerate().filter(|(_, id)| **id != u32::MAX).map(|(i, &id)| (id, i)).collect(),
            velocity: eval.velocity_layers.iter().copied().collect(),
            mains: eval.mains.iter().enumerate().map(|(i, &id)| (id, i)).collect(),
            timing: [p.t.fire_interval, p.t.rate_of_fire, p.t.fire_rate_mode].into_iter()
                .chain(["FireCD", "FireDelayTime", "ChamberTime"].iter().filter_map(|name| m.targets.iter().position(|x| x == name).map(|i| i as u32))).collect(),
        };
        let links = alike_pairs(p, eval, &router);
        eval.set_links(links.clone());
        eval.lattice = lattice_steps(p, eval, &router);
        if eval.mains.len() > MAX_MAINS {
            return Err("too many curve-mapped main attributes".into());
        }
        let weapon = weapon_row(p, eval, &router, &links)?;

        // Loss inputs (and, under stat limits, limit inputs): a control writing one is tuned before the layout's loss is fixed.
        let ids = |slots: Vec<usize>| -> Vec<u32> { slots.iter().map(|&k| eval.target_ids[k]).chain(router.timing.iter().copied()).collect() };
        let (loss_targets, core_targets) = (ids(eval.loss_targets()), ids(eval.core_loss_targets()));
        // Custom lists break ties by their later entries: those inputs play Handling's part (tuned after the loss
        // is fixed). As loss inputs, an ADS-time tiebreak made every ADS slider a loss control: 101^k tied tunings.
        let handling_targets: Vec<u32> = if eval.objective.custom {
            eval.tail_targets().iter().map(|&k| eval.target_ids[k]).collect()
        } else {
            vec![p.t.ads_time, p.t.sprint_to_fire]
        };
        let mut nodes = Vec::with_capacity(mounts.nodes.len());
        let mut timing_nodes = Vec::new();
        let (mut profile_nodes, mut ref_nodes) = (Some(Vec::new()), Some(Vec::new()));
        for (i, n) in mounts.nodes.iter().enumerate() {
            let item = m.items.get(&n.item).ok_or_else(|| format!("model has no item {}", n.item))?;
            let by_laser = item.ops.iter().any(|op| op.laser.is_some() && op.reference.is_some());
            for (list, own) in [(&mut ref_nodes, None), (&mut profile_nodes, Some("adsRecoilProfileId"))] {
                if item.ops.iter().filter_map(|op| op.reference.as_ref()).any(|r| own.is_none_or(|key| r.key == key)) {
                    if by_laser { *list = None } else if let Some(list) = list { list.push(i) }
                }
            }
            let mut fixed = Contrib::zero();
            let mut timing_writer = item.r#override.is_some() || item.unmodeled;
            for op in &item.ops {
                // +0 and ×1 leave every sum and product bit-identical. Nearly every part writes velocity +0%, so each one
                // counted as an input of the goal: 160,000 goal floors in 5 s (M4A1 muzzle velocity, ADS limit: 2026-12-26).
                let identity = matches!((op.modifier, op.value), (Modifier::Add | Modifier::MultA, 0.0) | (Modifier::MultC, 1.0));
                if !identity && !router.apply_laser(&mut fixed, op) {
                    router.apply(&mut fixed, &op.writes, op.modifier, op.value, op.value, op.laser.is_some())?;
                }
                timing_writer |= router.writes_timing(&op.writes);
            }
            fill_diffs(&mut fixed, &links);
            let mut contrib = fixed;
            let mut timing_tuned = false;
            let mut controls = Vec::new();
            for control in m.controls.get(&n.controls).ok_or("missing controls")?.iter().filter(|c| c.present && c.enabled) {
                let hits = |writes: &[u32], list: &[u32]| writes.iter().any(|w| list.contains(w));
                let mains = |writes: &[u32]| writes.iter().any(|w| router.mains.contains_key(w));
                let functions: Vec<_> = control_functions_layered(p, control).into_iter()
                    .filter(|(writes, ..)| hits(writes, &loss_targets) || hits(writes, &handling_targets) || mains(writes)).collect();
                if functions.is_empty() {
                    continue; // writes nothing scored at these weights: left untuned
                }
                let mut points = vec![Contrib::zero(); control.grid.len()];
                for (writes, modifier, values, velocity) in &functions {
                    timing_tuned |= router.writes_timing(writes);
                    if mains(writes) {
                        return Err("unsupported: tuning that writes a curve-mapped main attribute".into());
                    }
                    for (point, &v) in points.iter_mut().zip(values) {
                        if *velocity {
                            router.apply_velocity(point, writes, *modifier, v, v)?;
                        } else {
                            router.apply(point, writes, *modifier, v, v, false)?;
                        }
                    }
                }
                points.iter_mut().for_each(|point| fill_diffs(point, &links));
                let any = |list: &[u32]| functions.iter().any(|(writes, ..)| hits(writes, list));
                let hull = points[1..].iter().fold(points[0], |a, b| a.hull(b));
                contrib = contrib.plus(&hull);
                let distinct = distinct_positions(&control.grid, &points);
                let loss = any(&core_targets);
                controls.push(TuneControl { blocks: block_hulls(&points, &distinct), tune_id: control.tune_id.clone(), grid: control.grid.clone(), points, hull,
                    loss, limit: any(&loss_targets) && !loss, limited: any(&eval.limit_reads), handling: any(&handling_targets), distinct });
            }
            if timing_writer || timing_tuned {
                timing_nodes.push(i);
            }
            nodes.push(NodeInfo { contrib, fixed, controls, child: None, active: Atom::Const(false), timing_writer, timing_tuned,
                writes_reference: item.ops.iter().any(|op| op.reference.is_some()) });
        }
        let group_index: HashMap<&str, usize> = mounts.groups.iter().enumerate().map(|(i, g)| (g.key.as_str(), i)).collect();
        for (node, n) in nodes.iter_mut().zip(&mounts.nodes) {
            node.child = group_index.get(format!("{}|{}", n.path, n.item).as_str()).copied();
        }
        let root = *group_index.get(format!("|{}", m.weapon_id).as_str()).ok_or("no root group")?;
        let mut seen: HashMap<Vec<u64>, usize> = HashMap::new();
        let twin = nodes.iter().enumerate().map(|(n, x)| if x.plain() { *seen.entry(x.fixed.bits()).or_insert(n) } else { n }).collect();
        let mut rows = Rows {
            weapon, root, twin, timing_nodes,
            slots: mounts.groups.iter().map(|g| g.slots.iter().map(|s| (None, s.nodes.clone())).collect()).collect(),
            rank: vec![usize::MAX; nodes.len()],
            nodes,
            mains: eval.mains.len(),
            // With one reachable profile every box already uses it: no tracking (it costs a lookup per node).
            profile_nodes: profile_nodes.filter(|_| eval.profile_count() > 1),
            ref_nodes: ref_nodes.filter(|_| eval.reads_refs),
            charts: Default::default(),
            refs: Default::default(),
        };
        let (mut next, mut visited) = (0, vec![false; mounts.groups.len()]);
        rows.walk(root, &mut next, &mut visited);
        rows.bind(p, legality);
        rows.setup_joint(p, eval);
        (eval.slowest_ms, eval.recovery) = rows.slowest_string(p, eval);
        Ok(rows)
    }

    /// Native mount order: pre-order over the group tree.
    fn walk(&mut self, g: usize, next: &mut usize, visited: &mut [bool]) {
        if std::mem::replace(&mut visited[g], true) {
            return;
        }
        for k in 0..self.slots[g].len() {
            for i in 0..self.slots[g][k].1.len() {
                let n = self.slots[g][k].1[i];
                if self.rank[n] == usize::MAX {
                    self.rank[n] = *next;
                    *next += 1;
                }
                if let Some(c) = self.nodes[n].child {
                    self.walk(c, next, visited);
                }
            }
        }
    }

    /// Follow `legality` after its choices or their order changed: only decision indices and activation variables name them.
    pub fn bind(&mut self, p: &Prepared, legality: &Legality) {
        let mounts = &p.model.mounts;
        for (node, n) in self.nodes.iter_mut().zip(&mounts.nodes) {
            node.active = legality.atom(&n.active);
        }
        let decision: HashMap<&str, usize> = legality.groups.iter().enumerate().map(|(i, g)| (g.path.as_str(), i)).collect();
        for (row, g) in self.slots.iter_mut().zip(&mounts.groups) {
            for (slot, s) in row.iter_mut().zip(&g.slots) {
                slot.0 = decision.get(s.path.as_str()).copied();
            }
        }
    }

    /// The hull of every build below group `g`, whatever its price.
    fn whole(&self, g: usize, depth: usize) -> Contrib {
        let mut acc = Contrib::zero();
        if depth <= 16 {
            for (_, list) in &self.slots[g] {
                acc = acc.plus(&list.iter().fold(Contrib::zero(), |hull, &n| {
                    let node = &self.nodes[n];
                    hull.hull(&node.child.map_or(node.contrib, |c| node.contrib.plus(&self.whole(c, depth + 1))))
                }));
            }
        }
        acc
    }

    /// Set the joint kick bound (`kick::JointKick`), where it applies, and every part's numbers.
    fn setup_joint(&mut self, p: &Prepared, eval: &mut Evaluator) {
        let all = self.weapon.plus(&self.whole(self.root, 0));
        let Some(j) = kick::JointKick::new(eval, p, &self.weapon, &all) else { return };
        self.weapon.joint = j.of(&self.weapon);
        for n in &mut self.nodes {
            n.fixed.joint = j.of(&n.fixed);
            let mut total = n.fixed.joint;
            for control in &mut n.controls {
                control.points.iter_mut().for_each(|point| point.joint = j.of(point));
                control.hull.joint = std::array::from_fn(|q| control.points.iter().fold(f64::INFINITY, |x, c| x.min(c.joint[q])));
                control.blocks = block_hulls(&control.points, &control.distinct);
                (0..NJ).for_each(|q| total[q] += control.hull.joint[q]);
            }
            n.contrib.joint = total;
        }
        eval.joint = Some(j);
    }

    /// The longest `Components::string_ms`, and the evaluator's `recovery`, over every choice of at most one timing writer
    /// per slot path, a superset of the layouts' (a schedule depends on its active timing writers only, `chart_of`).
    /// Infinite, a valid but weak bound (and no recovery ranges), when tuning moves the schedule or there are too many choices.
    fn slowest_string(&self, p: &Prepared, eval: &Evaluator) -> (f64, Vec<Vec<[Iv; 2]>>) {
        const MAX_CHOICES: usize = 4096;
        let unknown = (f64::INFINITY, Vec::new());
        if !eval.uses_timing() {
            return unknown;
        }
        let mut paths: std::collections::BTreeMap<&str, Vec<usize>> = Default::default();
        for &n in &self.timing_nodes {
            paths.entry(p.model.mounts.nodes[n].path.as_str()).or_default().push(n);
        }
        let mut choices: Vec<Vec<usize>> = vec![Vec::new()];
        for nodes in paths.values() {
            if choices.len() * (nodes.len() + 1) > MAX_CHOICES {
                return unknown;
            }
            for i in 0..choices.len() {
                choices.extend(nodes.iter().map(|&n| [&choices[i][..], &[n]].concat()).collect::<Vec<_>>());
            }
        }
        let mut slowest = 0.0f64;
        let mut ranges: Vec<Vec<[Iv; 2]>> = vec![Vec::new(); eval.profiles.len()];
        for active in choices {
            match self.chart_of(p, eval, active) {
                Timing::Known(t) => {
                    slowest = slowest.max(t.string_ms());
                    for (range, id) in ranges.iter_mut().zip(&eval.profiles) {
                        let Some(profile) = p.model.recoil_profiles.get(id) else { continue };
                        let factors: Vec<[Iv; 2]> = crate::chart::recovery(profile, &p.model, &t.gaps).iter().map(|r| r.map(Iv::point)).collect();
                        if range.is_empty() {
                            *range = factors;
                        } else {
                            range.iter_mut().zip(factors).for_each(|(a, b)| *a = [a[0].hull(b[0]), a[1].hull(b[1])]);
                        }
                    }
                }
                Timing::Infeasible => {}
                Timing::Unknown => return unknown,
            }
        }
        // A profile the model lacks has no chart; no known schedule leaves the ranges open.
        for range in ranges.iter_mut().filter(|r| r.is_empty()) {
            *range = vec![[Iv::new(0.0, 1.0); 2]; 20];
        }
        (slowest, ranges)
    }

    /// The schedule and profiles every completion shares. `active`: a node's least and greatest activation; what depends on
    /// one still open is left open.
    pub fn sched(&self, p: &Prepared, eval: &Evaluator, active: &mut dyn FnMut(usize) -> (u8, u8)) -> Sched {
        let mut mounted = |list: &[usize]| -> Option<Vec<usize>> {
            let mut out = Vec::new();
            for &n in list {
                match active(n) {
                    (1, _) => out.push(n),
                    (0, 1) => return None,
                    _ => {}
                }
            }
            Some(out)
        };
        let mut refs = |list: &Option<Vec<usize>>| self.refs_of(p, mounted(list.as_ref()?)?);
        let profile = refs(&self.profile_nodes).and_then(|r| r.get("adsRecoilProfileId").and_then(|id| eval.profile_index(id)));
        let refs = refs(&self.ref_nodes);
        Sched { profile, refs, chart: mounted(&self.timing_nodes).map_or(Timing::Unknown, |a| self.chart_of(p, eval, a)) }
    }

    /// `sched` of a layout.
    pub fn layout_sched(&self, p: &Prepared, eval: &Evaluator, mounted: &[MountedNode]) -> Sched {
        self.sched(p, eval, &mut |n| { let on = mounted.iter().any(|x| x.node == n) as u8; (on, on) })
    }

    fn state_of(&self, p: &Prepared, active: &[usize]) -> Result<fold::State, String> {
        let mounted: Vec<MountedNode> = active.iter().map(|&n| MountedNode { node: n, equipped: true }).collect();
        fold::evaluate(p, &mounted, &Tunes::new())
    }

    /// The profile references when exactly the reference writers `active` are mounted: references fold in native order from
    /// the weapon's own, and no other node writes one.
    fn refs_of(&self, p: &Prepared, mut active: Vec<usize>) -> Option<Refs> {
        active.sort_by_key(|&n| self.rank[n]);
        self.refs.borrow_mut().entry(active).or_insert_with_key(|a| self.state_of(p, a).ok().map(|state| Arc::new(state.references))).clone()
    }

    /// The firing schedule when exactly the timing writers `active` are mounted.
    fn chart_of(&self, p: &Prepared, eval: &Evaluator, mut active: Vec<usize>) -> Timing {
        if !eval.uses_timing() || active.iter().any(|&n| self.nodes[n].timing_tuned) {
            return Timing::Unknown; // Not read (never a reason to prune), or tuning moves it.
        }
        active.sort_by_key(|&n| self.rank[n]);
        self.charts.borrow_mut().entry(active).or_insert_with_key(|a| match self.state_of(p, a).and_then(|state| chart_timing(p, &state, 20)) {
            Ok(t) => Timing::Known(Arc::new(t)),
            Err(e) if e.starts_with("Candidate scoring protocol unavailable") || e.starts_with("Invalid source firing") => Timing::Infeasible,
            Err(_) => Timing::Unknown,
        }).clone()
    }

    /// Can deciding this group change a firing schedule the score reads?
    pub fn decision_times(&self, eval: &Evaluator, decision: usize) -> bool {
        eval.uses_timing() && self.slots.iter().flatten().any(|(d, list)| *d == Some(decision) && list.iter().any(|n| self.timing_nodes.contains(n)))
    }
}

/// The weapon's own operations, which fold first. A whole-number Set on a curve-mapped main replaces its start value (the
/// bucket's `initial`; Add writes accumulate apart), so when no item sets that main again it is the base shifted by an
/// integer: a constant offset of the main's box. Other writes route as usual.
fn weapon_row(p: &Prepared, eval: &Evaluator, router: &Router, links: &Links) -> Result<Contrib, String> {
    let m = &p.model;
    let mut weapon = Contrib::zero();
    let mut main_sets: HashMap<usize, f64> = HashMap::new();
    for op in &m.weapon_ops {
        let set_main = |w: &u32| op.modifier == Modifier::Set && op.laser.is_none() && router.mains.contains_key(w);
        let (sets, rest): (Vec<u32>, Vec<u32>) = op.writes.iter().copied().partition(set_main);
        router.apply(&mut weapon, &rest, op.modifier, op.value, op.value, op.laser.is_some())?;
        for w in &sets {
            if op.value.is_finite() {
                main_sets.insert(router.mains[w], op.value);
            }
            if let Some(&t) = router.scored.get(w) {
                Router::slot(&mut weapon, t, op.modifier, op.value, op.value, false)?;
            }
        }
    }
    for (&k, &value) in &main_sets {
        let (target, base) = (eval.mains[k], eval.main_bases[k]);
        // Items that can mount (the weapon's own catalog entry is not a mount node).
        let item_sets = m.mounts.nodes.iter().filter_map(|n| m.items.get(&n.item)).flat_map(|item| &item.ops)
            .any(|op| op.modifier == Modifier::Set && op.writes.contains(&target));
        if item_sets || value.fract() != 0.0 || base.fract() != 0.0 {
            return Err("unsupported: a non-integer or non-additive write to a curve-mapped main attribute".into());
        }
        let shift = (value - base) as i64;
        for m in [&mut weapon.mains[k], &mut weapon.plain[k]] {
            *m = (m.0 + shift, m.1 + shift);
        }
    }
    fill_diffs(&mut weapon, links);
    Ok(weapon)
}
