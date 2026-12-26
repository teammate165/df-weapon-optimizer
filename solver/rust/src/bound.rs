//! Node bounds from per-subtree summary tables (spec §5.1).
//!
//! - A `Contrib` encloses what a set of mounted items can add to every scored target's fold fields
//!   (addend and Mult_A sums, Mult_C product, `initial` writes) and to every curve-mapped main attribute.
//!   Each item's entry covers every grid position of every scored tuning control (never default tuning).
//! - A summary table holds, per (slot, host) and per budget level, the hull over every legal completion of the
//!   slot's subtree that costs at most that much, composed by min-plus over the budget within the subtree.
//!   Tables are built over a relaxation (every slot may stay empty, coupling and occupancy are ignored), so
//!   they enclose every legal completion.
//! - A search node's bound walks the mount tree under the current assignment: decided slots contribute their
//!   possible mounted items (a hull when activation is still open), undecided slots contribute their table at
//!   the remaining budget. The composed box is evaluated once (`boxeval`).
use crate::boxeval::{MAIN_SETS, BoxIn, Evaluator, JointKick, Links, Sched, Split, TargetBox, Timing, KICK6, NJ, NPAIRS, NSCALES, SCORED};
use crate::fold::{self, Tunes};
use crate::interval::{down, up, Iv, Prod, Sum};
use crate::legal::{Atom, Legality, Session, UNDECIDED};
use crate::model::{Modifier, Ref};
use crate::scorer::{chart_timing, MountedNode, Prepared};
use std::collections::HashMap;
use crate::shard::Sharded;
use std::sync::Arc;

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
    /// Joint kick sums (`boxeval::JointKick`): per parameter set, a lower bound of this part's term (plus: sum,
    /// hull: min; 0 for nothing mounted).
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

/// The joint kick sums of a part read from its fields: per parameter set, alpha · (ln(Mult_C product low end) +
/// kappa · Mult_A sum low end) over the kick inputs plus lambda times the main offset end that minimizes it. A lower bound for any part (hulls
/// included); exact up to rounding for one item's fixed operations or one tuning position.
fn joint_of(j: &JointKick, c: &Contrib) -> [f64; NJ] {
    let mut out = [0.0; NJ];
    for q in 0..j.n {
        let mut s = 0.0;
        for (i, &t) in KICK6.iter().enumerate() {
            let a = j.alpha[q][i];
            if a == 0.0 {
                continue;
            }
            let p = &c.mult_c[t];
            if p.n != 0 {
                s += if p.lo > 0.0 && p.lo.is_finite() { a * p.lo.ln() } else { f64::NEG_INFINITY };
            }
            // Mult_A: the chord slope (at least 0) times the sum's low end.
            let ma = &c.mult_a[t];
            if ma.n != 0 && j.kappa[i] != 0.0 {
                s += a * j.kappa[i] * ma.lo;
            }
        }
        for (m, &k) in j.mains.iter().enumerate() {
            let l = j.lambda[q][m];
            // `mains`, not `main`: these terms add up over the parts, so an outshone laser must be able to count as nothing.
            let (lo, hi) = c.mains[k];
            s += if l >= 0.0 { l * lo as f64 } else { l * hi as f64 };
        }
        out[q] = s;
    }
    out
}

/// `TuneControl::blocks`. Rebuild after any change to `points` (the joint kick sums are set last).
fn block_hulls(points: &[Contrib], distinct: &[usize]) -> Vec<Contrib> {
    distinct.chunks(crate::tune::BLOCK).map(|run| run[1..].iter().fold(points[run[0]], |a, &k| a.hull(&points[k]))).collect()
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

/// Integer cost levels. Exact: every price and the budget are multiples of `step`. Quantized (when exact levels
/// would exceed `MAX_LEVELS`, as Operations prices do): a price counts as `floor(price / step)` levels, which never
/// exceeds its true cost, so tables stay a relaxation and level sums stay lower bounds of true costs.
#[derive(Clone, Copy, Debug)]
pub struct Levels {
    pub step: f64,
    pub count: usize,
    pub exact: bool,
}

const MAX_LEVELS: u64 = 4096;
const QUANTIZED_LEVELS: u64 = 256;

impl Levels {
    /// The level of a price (exact, or rounded down).
    pub fn of(&self, cost: f64) -> usize {
        if self.exact { (cost / self.step).round() as usize } else { (cost as u64 / self.step as u64) as usize }
    }
}

/// Most goal values, and products on the way to them, that `Bounder::list_goal_values` lists.
const GOAL_VALUES: usize = 100_000;

/// Rounds of `dearest` per node bound (one loss bound each).
const DEAREST_STEPS: usize = 6;

/// A set of cost levels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bits(pub Vec<u64>);

impl Bits {
    fn clear_above(&mut self, top: usize) {
        for (w, word) in self.0.iter_mut().enumerate() {
            if w > top / 64 {
                *word = 0;
            } else if w == top / 64 {
                *word &= u64::MAX >> (63 - top % 64);
            }
        }
    }

    pub fn new(n: usize) -> Bits {
        Bits(vec![0; n.div_ceil(64)])
    }
    pub fn set(&mut self, i: usize) {
        self.0[i / 64] |= 1 << (i % 64);
    }
    pub fn get(&self, i: usize) -> bool {
        self.0[i / 64] >> (i % 64) & 1 == 1
    }
    pub fn or(&mut self, o: &Bits) {
        for (a, b) in self.0.iter_mut().zip(&o.0) {
            *a |= b;
        }
    }
    /// {a + b ≤ limit}, a word at a time: each element a of `self` ORs `o` shifted up by a, and bits past `limit`
    /// are cleared at the end (the same set as testing every pair).
    pub fn minkowski(&self, o: &Bits, limit: usize) -> Bits {
        let words = self.0.len();
        let mut r = Bits(vec![0; words]);
        let top = limit.min(words * 64 - 1);
        let last = top / 64;
        for (wa, &bits) in self.0.iter().enumerate().take(last + 1) {
            let mut w = bits;
            while w != 0 {
                let a = wa * 64 + w.trailing_zeros() as usize;
                w &= w - 1;
                if a > top {
                    break;
                }
                let (shift_words, shift_bits) = (a / 64, (a % 64) as u32);
                // r[i] |= o[i - shift_words] << shift_bits | o[i - shift_words - 1] >> (64 - shift_bits)
                for i in shift_words..=last {
                    let j = i - shift_words;
                    let mut v = o.0.get(j).copied().unwrap_or(0) << shift_bits;
                    if shift_bits != 0 && j > 0 {
                        v |= o.0.get(j - 1).copied().unwrap_or(0) >> (64 - shift_bits);
                    }
                    r.0[i] |= v;
                }
            }
        }
        // Clear every bit above `top`.
        let keep = top % 64;
        if keep < 63 {
            r.0[last] &= (1u64 << (keep + 1)) - 1;
        }
        for w in r.0.iter_mut().skip(last + 1) {
            *w = 0;
        }
        r
    }

    /// The set elements in increasing order.
    pub fn iter(&self) -> impl Iterator<Item = usize> + '_ {
        Bits::iter_words(&self.0)
    }

    /// The set elements of a word slice in increasing order.
    pub fn iter_words(words: &[u64]) -> impl Iterator<Item = usize> + '_ {
        words.iter().enumerate().flat_map(|(i, &w)| {
            let mut w = w;
            std::iter::from_fn(move || {
                (w != 0).then(|| {
                    let b = w.trailing_zeros() as usize;
                    w &= w - 1;
                    i * 64 + b
                })
            })
        })
    }
    pub fn first(&self) -> Option<usize> {
        self.0.iter().enumerate().find(|(_, w)| **w != 0).map(|(i, w)| i * 64 + w.trailing_zeros() as usize)
    }
}

/// A summary table: per budget level, the hull of every completion costing at most that level, and the
/// reachable cost levels.
#[derive(Clone, Debug)]
pub struct Table {
    pub cells: Vec<Contrib>,
    pub costs: Bits,
}

impl Table {
    fn zero(levels: usize) -> Table {
        let mut costs = Bits::new(levels);
        costs.set(0);
        Table { cells: vec![Contrib::zero(); levels], costs }
    }

    /// Allow an item at `cost` levels with its subtree table `child` (None: nothing below it). The cells below `cost`
    /// stay: they already hold the empty slot.
    fn allow(&mut self, item: &Contrib, child: Option<&Table>, cost: usize) {
        let n = self.cells.len();
        for b in cost..n {
            self.cells[b] = self.cells[b].hull(&child.map_or(*item, |t| item.plus(&t.cells[b - cost])));
            if child.map_or(b == cost, |t| t.costs.get(b - cost)) {
                self.costs.set(b);
            }
        }
    }

    /// Min-plus composition within one subtree: level b holds the hull over every split b1 + b2 ≤ b.
    /// Cells change only where a part becomes affordable, so a split whose two cells equal the previous split's is
    /// skipped: a hull is unchanged by repeating a member (2026-12-23: trying every pair took over 90% of an Operations preparation).
    fn compose(&self, o: &Table) -> Table {
        let n = self.cells.len();
        // First level after the run of equal cells holding b1; first level of the run holding b2.
        let mut end = vec![n; n];
        for b in (0..n - 1).rev() {
            end[b] = if self.cells[b] == self.cells[b + 1] { end[b + 1] } else { b + 1 };
        }
        let mut start = vec![0; n];
        for b in 1..n {
            start[b] = if o.cells[b] == o.cells[b - 1] { start[b - 1] } else { b };
        }
        let mut cells = Vec::with_capacity(n);
        for b in 0..n {
            let mut acc: Option<Contrib> = None;
            let mut b1 = 0;
            while b1 <= b {
                let c = self.cells[b1].plus(&o.cells[b - b1]);
                acc = Some(match acc {
                    None => c,
                    Some(a) => a.hull(&c),
                });
                b1 = end[b1].min(b - start[b - b1] + 1);
            }
            cells.push(acc.unwrap());
        }
        Table { cells, costs: self.costs.minkowski(&o.costs, n - 1) }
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
    pub(crate) child: Option<usize>,
    pub(crate) active: Atom,
    timing_writer: bool,
    /// Tuning that writes a timing target makes the schedule depend on positions (no fixed schedule).
    pub timing_tuned: bool,
    /// Writes a reference (a recoil or aiming profile, say): never loss-free.
    writes_reference: bool,
}

pub struct Bounder {
    pub eval: Evaluator,
    pub nodes: Vec<NodeInfo>,
    pub levels: Levels,
    pub budget: f64,
    /// Group index by key, root group.
    pub(crate) root: usize,
    /// Per group: per slot, (decision group or None, node indices).
    pub(crate) slots: Vec<Vec<(Option<usize>, Vec<usize>)>>,
    /// Summary table per (group, slot).
    tables: Vec<Vec<Table>>,
    /// Native mount order rank of each node.
    pub rank: Vec<usize>,
    timing_nodes: Vec<usize>,
    timing_cache: Sharded<Vec<usize>, Sched>,
    /// Nodes whose operations write the ADS recoil profile reference; None when a laser operation writes it (its
    /// kept-or-dropped rule depends on other nodes, so the profile is left open).
    profile_nodes: Option<Vec<usize>>,
    profile_cache: Sharded<Vec<usize>, Option<usize>>,
    /// Nodes whose operations write any profile reference, when a limit or entry reads one (`Sched::refs`); None
    /// otherwise or when a laser operation writes one (its kept-or-dropped rule depends on other nodes).
    ref_nodes: Option<Vec<usize>>,
    ref_cache: Sharded<Vec<usize>, Option<crate::boxeval::Refs>>,
    pub relevant_mains: usize,
    /// The weapon's own operations (fold order: before every item), enclosed like an item's.
    pub weapon: Contrib,
    pub root_table: Option<Table>,
    /// Every (loss, first key) a build can have, ascending, when few enough to list (`list_goal_values`).
    goal_values: Option<Vec<(f64, f64)>>,
    /// Diagnostics: treat this decision group's open slots as empty.
    pub skip: Option<usize>,
    /// Ablation (spec §5.1 measurement): read every open cell at the full budget, i.e. the per-slot hull bound
    /// without budget awareness.
    pub per_slot_only: bool,
    node_loss_free: Vec<bool>,
    table_loss_free: Vec<Vec<bool>>,
    /// As `node_loss_free` and `table_loss_free`, for the Custom goal alone, limit inputs left out (`goal_core`). Empty
    /// when no request needs them.
    node_goal_free: Vec<bool>,
    table_goal_free: Vec<Vec<bool>>,
    /// Not loss-free, but reaches loss inputs only through curve-mapped mains (integer adds): such a node leaves
    /// the loss unchanged wherever every loss mapping is constant over the main's range (`Bounder::node`).
    node_main_only: Vec<bool>,
    table_main_only: Vec<Vec<bool>>,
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

impl Bounder {
    pub fn new(p: &Prepared, legality: &Legality, mut eval: Evaluator, budget: f64) -> Result<Bounder, String> {
        let m = &p.model;
        let mounts = &m.mounts;
        let t = &p.t;
        let router = Router {
            scored: eval.target_ids.iter().enumerate().filter(|(_, id)| **id != u32::MAX).map(|(i, &id)| (id, i)).collect(),
            velocity: eval.velocity_layers.iter().copied().collect(),
            mains: eval.mains.iter().enumerate().map(|(i, &id)| (id, i)).collect(),
            timing: {
                let mut v = vec![t.fire_interval, t.rate_of_fire, t.fire_rate_mode];
                for name in ["FireCD", "FireDelayTime", "ChamberTime"] {
                    if let Some(i) = m.targets.iter().position(|x| x == name) {
                        v.push(i as u32);
                    }
                }
                v
            },
        };
        let links = alike_pairs(p, &eval, &router);
        eval.set_links(links.clone());
        eval.lattice = lattice_steps(p, &eval, &router);
        if eval.mains.len() > MAX_MAINS {
            return Err("too many curve-mapped main attributes".into());
        }
        let mut weapon = Contrib::zero();
        // The weapon's own operations fold first. A whole-number Set on a curve-mapped main replaces its start value
        // (the bucket's `initial`; Add writes accumulate apart), so when no item sets that main again it is the base
        // shifted by an integer: a constant offset of the main's box. Other writes route as usual.
        let mut main_sets: HashMap<usize, f64> = HashMap::new();
        for op in &m.weapon_ops {
            let set_main = |w: &u32| op.modifier == Modifier::Set && op.laser.is_none() && router.mains.contains_key(w);
            for w in op.writes.iter().filter(|w| set_main(w)) {
                if op.value.is_finite() {
                    main_sets.insert(router.mains[w], op.value);
                }
            }
            let rest: Vec<u32> = op.writes.iter().copied().filter(|w| !set_main(w)).collect();
            router.apply(&mut weapon, &rest, op.modifier, op.value, op.value, op.laser.is_some())?;
            let scored_sets: Vec<u32> = op.writes.iter().copied().filter(|w| set_main(w) && router.scored.contains_key(w)).collect();
            for &w in &scored_sets {
                Router::slot(&mut weapon, router.scored[&w], op.modifier, op.value, op.value, false)?;
            }
        }
        for (&k, &value) in &main_sets {
            let target = eval.mains[k];
            let base = eval.main_bases[k];
            // Items that can mount (the weapon's own catalog entry is not a mount node).
            let item_sets = mounts.nodes.iter().filter_map(|n| m.items.get(&n.item)).flat_map(|item| &item.ops)
                .any(|op| op.modifier == Modifier::Set && op.writes.contains(&target));
            if item_sets || value.fract() != 0.0 || base.fract() != 0.0 {
                return Err("unsupported: a non-integer or non-additive write to a curve-mapped main attribute".into());
            }
            let shift = (value - base) as i64;
            for m in [&mut weapon.mains[k], &mut weapon.plain[k]] {
                *m = (m.0 + shift, m.1 + shift);
            }
        }
        fill_diffs(&mut weapon, &links);
        // Cost levels.
        let mut step = 0u64;
        let gcd = |mut a: u64, mut b: u64| {
            while b != 0 {
                (a, b) = (b, a % b);
            }
            a
        };
        for c in mounts.players.iter().filter(|p| matches!(p.var, Ref::Var(_))).filter_map(|p| p.cost).chain([budget]) {
            if c.fract() != 0.0 || c < 0.0 || c > 1e15 {
                return Err("unsupported: fractional, negative or huge prices".into());
            }
            step = gcd(step, c as u64);
        }
        let step = step.max(1);
        let levels = if budget as u64 / step < MAX_LEVELS {
            Levels { step: step as f64, count: (budget as u64 / step) as usize + 1, exact: true }
        } else {
            let step = (budget as u64).div_ceil(QUANTIZED_LEVELS).max(1);
            Levels { step: step as f64, count: (budget as u64 / step) as usize + 1, exact: false }
        };

        // Per node contributions, including the full range of every scored tuning control.
        let mut nodes = Vec::with_capacity(mounts.nodes.len());
        let mut timing_nodes = Vec::new();
        let mut profile_nodes = Some(Vec::new());
        let mut ref_nodes = Some(Vec::new());
        for (i, n) in mounts.nodes.iter().enumerate() {
            let item = m.items.get(&n.item).ok_or_else(|| format!("model has no item {}", n.item))?;
            if item.ops.iter().any(|op| op.laser.is_some() && op.reference.is_some()) {
                ref_nodes = None;
            } else if let Some(list) = ref_nodes.as_mut().filter(|_| item.ops.iter().any(|op| op.reference.is_some())) {
                list.push(i);
            }
            let mut c = Contrib::zero();
            let mut timing_writer = item.r#override.is_some() || item.unmodeled;
            let mut writes_reference = false;
            if item.ops.iter().any(|op| op.reference.as_ref().is_some_and(|r| r.key == "adsRecoilProfileId")) {
                if item.ops.iter().any(|op| op.laser.is_some() && op.reference.is_some()) {
                    profile_nodes = None;
                } else if let Some(list) = profile_nodes.as_mut() {
                    list.push(i);
                }
            }
            for op in &item.ops {
                writes_reference |= op.reference.is_some();
                // +0 and ×1 leave every sum and product bit-identical. Nearly every part writes velocity +0%, so each one
                // counted as an input of the goal: 160,000 goal floors in 5 s (M4A1 muzzle velocity, ADS limit: 2026-12-26).
                let identity = matches!((op.modifier, op.value), (Modifier::Add | Modifier::MultA, 0.0) | (Modifier::MultC, 1.0));
                if !identity && !router.apply_laser(&mut c, op) {
                    router.apply(&mut c, &op.writes, op.modifier, op.value, op.value, op.laser.is_some())?;
                }
                timing_writer |= router.writes_timing(&op.writes);
            }
            fill_diffs(&mut c, &links);
            let fixed = c;
            let mut timing_tuned = false;
            let mut tune_controls = Vec::new();
            let controls = m.controls.get(&n.controls).ok_or("missing controls")?;
            // Loss inputs (and, under stat limits, limit inputs): a control writing one is tuned before the
            // layout's loss is fixed.
            let loss_targets: Vec<u32> = {
                let mut v: Vec<u32> = eval.loss_targets().iter().map(|&k| eval.target_ids[k]).collect();
                v.extend(router.timing.iter().copied());
                v
            };
            let core_targets: Vec<u32> = {
                let mut v: Vec<u32> = eval.core_loss_targets().iter().map(|&k| eval.target_ids[k]).collect();
                v.extend(router.timing.iter().copied());
                v
            };
            // Custom lists break ties by their later entries: those inputs play Handling's part (tuned after the loss
            // is fixed). As loss inputs, an ADS-time tiebreak made every ADS slider a loss control: 101^k tied tunings.
            let handling_targets: Vec<u32> = if eval.objective.custom {
                eval.tail_targets().iter().map(|&k| eval.target_ids[k]).collect()
            } else {
                vec![t.ads_time, t.sprint_to_fire]
            };
            for control in controls.iter().filter(|c| c.present && c.enabled) {
                let functions: Vec<_> = control_functions_layered(p, control)
                    .into_iter()
                    .filter(|(writes, _, _, _)| writes.iter().any(|w| loss_targets.contains(w) || handling_targets.contains(w) || router.mains.contains_key(w)))
                    .collect();
                if functions.is_empty() {
                    continue; // writes nothing scored at these weights: left untuned
                }
                let mut points = vec![Contrib::zero(); control.grid.len()];
                let (mut loss, mut limit, mut limited, mut handling) = (false, false, false, false);
                for (writes, modifier, values, velocity) in &functions {
                    if router.writes_timing(writes) {
                        timing_tuned = true;
                    }
                    if writes.iter().any(|w| router.mains.contains_key(w)) {
                        return Err("unsupported: tuning that writes a curve-mapped main attribute".into());
                    }
                    loss |= writes.iter().any(|w| core_targets.contains(w));
                    limit |= writes.iter().any(|w| loss_targets.contains(w));
                    limited |= writes.iter().any(|w| eval.limit_reads.contains(w));
                    handling |= writes.iter().any(|w| handling_targets.contains(w));
                    for (k, &v) in values.iter().enumerate() {
                        if *velocity {
                            router.apply_velocity(&mut points[k], writes, *modifier, v, v)?;
                        } else {
                            router.apply(&mut points[k], writes, *modifier, v, v, false)?;
                        }
                    }
                }
                for point in &mut points {
                    fill_diffs(point, &links);
                }
                let hull = points.iter().skip(1).fold(points[0], |a, b| a.hull(b));
                c = c.plus(&hull);
                let distinct = crate::tune::distinct_positions(&control.grid, &points);
                let blocks = block_hulls(&points, &distinct);
                tune_controls.push(TuneControl { blocks, tune_id: control.tune_id.clone(), grid: control.grid.clone(), points, hull, loss, limit: limit && !loss, limited, handling, distinct });
            }
            if timing_writer || timing_tuned {
                timing_nodes.push(i);
            }
            nodes.push(NodeInfo {
                contrib: c,
                fixed,
                controls: tune_controls,
                child: None,
                active: legality.atom(&n.active),
                timing_writer,
                timing_tuned,
                writes_reference,
            });
        }
        let group_index: HashMap<&str, usize> = mounts.groups.iter().enumerate().map(|(i, g)| (g.key.as_str(), i)).collect();
        for (i, n) in mounts.nodes.iter().enumerate() {
            nodes[i].child = group_index.get(format!("{}|{}", n.path, n.item).as_str()).copied();
        }
        let root = *group_index.get(format!("|{}", m.weapon_id).as_str()).ok_or("no root group")?;
        let decision: HashMap<&str, usize> = legality.groups.iter().enumerate().map(|(i, g)| (g.path.as_str(), i)).collect();
        let slots: Vec<Vec<(Option<usize>, Vec<usize>)>> = mounts
            .groups
            .iter()
            .map(|g| g.slots.iter().map(|s| (decision.get(s.path.as_str()).copied(), s.nodes.clone())).collect())
            .collect();

        // Native mount order rank (pre-order over the group tree).
        let mut rank = vec![usize::MAX; nodes.len()];
        let mut counter = 0;
        let mut stack = vec![(root, 0usize)];
        let mut visited = vec![false; mounts.groups.len()];
        fn walk(g: usize, slots: &[Vec<(Option<usize>, Vec<usize>)>], nodes: &[NodeInfo], rank: &mut [usize], counter: &mut usize, visited: &mut [bool]) {
            if visited[g] {
                return;
            }
            visited[g] = true;
            for (_, list) in &slots[g] {
                for &n in list {
                    if rank[n] == usize::MAX {
                        rank[n] = *counter;
                        *counter += 1;
                    }
                    if let Some(c) = nodes[n].child {
                        walk(c, slots, nodes, rank, counter, visited);
                    }
                }
            }
        }
        stack.clear();
        walk(root, &slots, &nodes, &mut rank, &mut counter, &mut visited);

        // Purchase costs and availability per node.
        let forced_zero = legality.forced_zero();
        let player_cost: HashMap<(&str, &str), Option<f64>> = mounts
            .players
            .iter()
            .map(|pl| {
                let available = match &pl.var {
                    Ref::Var(name) => !forced_zero.contains(name.as_str()),
                    Ref::Const(v) => *v != 0.0,
                };
                ((pl.path.as_str(), pl.item.as_str()), if available { pl.cost } else { None })
            })
            .collect();

        // With one reachable profile every box already uses it: no tracking (it costs a lookup per node).
        let profile_nodes = profile_nodes.filter(|_| eval.profile_count() > 1);
        let ref_nodes = ref_nodes.filter(|_| eval.reads_refs);
        let mut b = Bounder {
            eval,
            levels,
            budget,
            nodes,
            root,
            slots,
            tables: Vec::new(),
            rank,
            timing_nodes,
            timing_cache: Sharded::new(usize::MAX),
            profile_nodes,
            profile_cache: Sharded::new(usize::MAX),
            ref_nodes,
            ref_cache: Sharded::new(usize::MAX),
            relevant_mains: router.mains.len(),
            weapon,
            root_table: None,
            goal_values: None,
            skip: None,
            per_slot_only: false,
            node_loss_free: Vec::new(),
            table_loss_free: Vec::new(),
            node_goal_free: Vec::new(),
            table_goal_free: Vec::new(),
            node_main_only: Vec::new(),
            table_main_only: Vec::new(),
        };
        b.goal_values = b.list_goal_values(p);
        b.setup_joint(p);
        (b.eval.slowest_ms, b.eval.recovery) = b.slowest_string(p);
        // Summary tables, bottom-up with memoization over groups.
        let mut group_tables: Vec<Option<Table>> = vec![None; mounts.groups.len()];
        let mut slot_tables: Vec<Vec<Option<Table>>> = mounts.groups.iter().map(|g| vec![None; g.slots.len()]).collect();
        fn group_table(
            g: usize,
            b: &Bounder,
            mounts: &crate::model::Mounts,
            player_cost: &HashMap<(&str, &str), Option<f64>>,
            group_tables: &mut Vec<Option<Table>>,
            slot_tables: &mut Vec<Vec<Option<Table>>>,
            depth: usize,
        ) {
            if group_tables[g].is_some() || depth > 16 {
                return;
            }
            let levels = b.levels.count;
            let mut acc = Table::zero(levels);
            for s in 0..mounts.groups[g].slots.len() {
                let mut slot = Table::zero(levels);
                for &n in &mounts.groups[g].slots[s].nodes {
                    let node = &mounts.nodes[n];
                    let child = b.nodes[n].child;
                    if let Some(c) = child {
                        group_table(c, b, mounts, player_cost, group_tables, slot_tables, depth + 1);
                    }
                    let child = child.and_then(|c| group_tables[c].as_ref());
                    let mut costs = Vec::new();
                    if let Some(Some(c)) = player_cost.get(&(node.path.as_str(), node.item.as_str())) {
                        costs.push(b.levels.of(*c));
                    }
                    if !matches!(node.default_mounted, Ref::Const(v) if v == 0.0) {
                        costs.push(0);
                    }
                    for cost in costs {
                        slot.allow(&b.nodes[n].contrib, child, cost);
                    }
                }
                acc = acc.compose(&slot);
                slot_tables[g][s] = Some(slot);
            }
            group_tables[g] = Some(acc);
        }
        group_table(root, &b, mounts, &player_cost, &mut group_tables, &mut slot_tables, 0);
        for g in 0..mounts.groups.len() {
            if group_tables[g].is_none() {
                group_table(g, &b, mounts, &player_cost, &mut group_tables, &mut slot_tables, 0);
            }
        }
        b.root_table = group_tables[root].clone();
        let (lt, lm) = (b.eval.loss_targets(), b.eval.loss_mains());
        // Loss-free: the node can change no loss input at all: no loss target, no main feeding one, no firing
        // schedule the loss reads, no profile reference (so completions differing only in such nodes share one exact
        // loss when they score). The schedule is read by the chart pattern (weighted or capped) and the kick's fade;
        // otherwise it only decides whether a layout scores, which the leaves check (a pinned core's unscorable
        // representative keeps its plain bound, `search.rs`). Tuned schedules stay conservative.
        let schedule_read = b.eval.uses_timing();
        b.node_loss_free = b
            .nodes
            .iter()
            .map(|n| n.contrib.loss_free(&lt, &lm) && (!n.timing_writer || !schedule_read) && !n.timing_tuned && !n.writes_reference)
            .collect();
        // Main-only: loss-free apart from curve-mapped mains. Off under floors and stat limits, which read mains (or
        // more) for eligibility, so a flat mapping would not make completions interchangeable. Custom: only when the
        // first entry is a detailed stat that reads no main target, so it reads mains through the curve mappings
        // `loss_mappings_flat` checks (later entries play Handling's part, as for Lowest Recoil).
        let no_mains = vec![false; lm.len()];
        let custom_ok = !b.eval.objective.custom
            || (matches!(b.eval.objective.primary, crate::objective::Term::Detailed { .. })
                && b.eval.primary_reads().iter().all(|t| !router.mains.contains_key(t)));
        let main_only_allowed = !b.eval.limits.any() && custom_ok;
        b.node_main_only = b
            .nodes
            .iter()
            .zip(&b.node_loss_free)
            .map(|(n, &free)| {
                main_only_allowed && !free && n.contrib.loss_free(&lt, &no_mains)
                    && (!n.timing_writer || !schedule_read) && !n.timing_tuned && !n.writes_reference
                    && n.controls.iter().all(|c| !c.loss)
            })
            .collect();
        fn subtree_main(b: &Bounder, g: usize, depth: usize) -> bool {
            depth <= 16
                && b.slots[g].iter().all(|(_, list)| {
                    list.iter().all(|&n| (b.node_loss_free[n] || b.node_main_only[n]) && b.nodes[n].child.is_none_or(|c| subtree_main(b, c, depth + 1)))
                })
        }
        b.table_main_only = (0..b.slots.len())
            .map(|g| {
                (0..b.slots[g].len())
                    .map(|k| {
                        let (_, list) = &b.slots[g][k];
                        list.iter().all(|&n| (b.node_loss_free[n] || b.node_main_only[n]) && b.nodes[n].child.is_none_or(|c| subtree_main(&b, c, 1)))
                    })
                    .collect()
            })
            .collect();
        fn subtree_free(b: &Bounder, free: &[bool], g: usize, depth: usize) -> bool {
            depth <= 16
                && b.slots[g].iter().all(|(_, list)| {
                    list.iter().all(|&n| free[n] && b.nodes[n].child.is_none_or(|c| subtree_free(b, free, c, depth + 1)))
                })
        }
        let table_free = |b: &Bounder, free: &[bool]| -> Vec<Vec<bool>> {
            b.slots.iter()
                .map(|row| row.iter().map(|(_, list)| list.iter().all(|&n| free[n] && b.nodes[n].child.is_none_or(|c| subtree_free(b, free, c, 1)))).collect())
                .collect()
        };
        b.table_loss_free = table_free(&b, &b.node_loss_free);
        if b.eval.objective.custom && b.eval.limits.any() && !b.eval.objective.has_recoil() {
            let (gt, gm) = (b.eval.core_loss_targets(), b.eval.mains_feeding(&b.eval.core_loss_targets()));
            b.node_goal_free = b
                .nodes
                .iter()
                .map(|n| n.contrib.loss_free(&gt, &gm) && (!n.timing_writer || !schedule_read) && !n.timing_tuned && !n.writes_reference)
                .collect();
            b.table_goal_free = table_free(&b, &b.node_goal_free);
        }
        b.tables = slot_tables
            .into_iter()
            .map(|row| row.into_iter().map(|t| t.unwrap_or_else(|| Table::zero(levels.count))).collect())
            .collect();
        Ok(b)
    }

    /// Follow `Legality::reorder`: only the slots name decisions; contributions, prices, tables and activation
    /// variables do not depend on their order.
    pub fn reorder(&mut self, order: &[usize]) {
        for (decision, _) in self.slots.iter_mut().flatten() {
            if let Some(d) = decision {
                *d = order.iter().position(|&old| old == *d).expect("order lists every decision");
            }
        }
    }

    /// Joint kick bound (`boxeval::JointKick`): applies when no mount writes a kick input other than by Mult_C (no
    /// Set, Add, Mult_A or velocity-layer write, tuning included); sets every node's and the weapon's joint sums.
    fn setup_joint(&mut self, p: &Prepared) {
        if std::env::var_os("ACCEL_NO_JOINT").is_some() {
            return;
        }
        let ids: Vec<u32> = KICK6.iter().map(|&t| self.eval.target_ids[t]).collect();
        let velocity = p.model.controls.values().flatten().flat_map(|c| c.functions.iter())
            .any(|f| f.velocity && f.writes.iter().any(|w| ids.contains(w)));
        let multiplicative = self.nodes.iter().all(|n| {
            KICK6.iter().all(|&t| n.contrib.add[t].n == 0 && n.contrib.initial[t].is_none())
        });
        if velocity || !multiplicative {
            return;
        }
        // Reachable main offsets and Mult_A sums (budget and legality relaxed): per group, the sum over slots of
        // empty or any item with its subtree.
        let mains = self.relevant_mains;
        fn reach(b: &Bounder, g: usize, f: &dyn Fn(&Contrib) -> (f64, f64), depth: usize, memo: &mut HashMap<usize, (f64, f64)>) -> (f64, f64) {
            if let Some(&r) = memo.get(&g) {
                return r;
            }
            let mut acc = (0.0, 0.0);
            if depth <= 16 {
                for (_, list) in &b.slots[g] {
                    let (mut lo, mut hi) = (0.0f64, 0.0f64);
                    for &n in list {
                        let c = b.nodes[n].child.map_or((0.0, 0.0), |c| reach(b, c, f, depth + 1, memo));
                        let m = f(&b.nodes[n].contrib);
                        lo = lo.min(m.0 + c.0);
                        hi = hi.max(m.1 + c.1);
                    }
                    acc = (acc.0 + lo, acc.1 + hi);
                }
            }
            memo.insert(g, acc);
            acc
        }
        let whole = |f: &dyn Fn(&Contrib) -> (f64, f64)| {
            let r = reach(self, self.root, f, 0, &mut HashMap::new());
            let w = f(&self.weapon);
            (w.0 + r.0, w.1 + r.1)
        };
        let ranges: Vec<(i64, i64)> = (0..mains)
            .map(|k| {
                let r = whole(&|c: &Contrib| (c.mains[k].0 as f64, c.mains[k].1 as f64));
                (r.0 as i64, r.1 as i64)
            })
            .collect();
        // Mult_A sums, widened by a relative 1e-12 of their magnitude for the float sums (`pruning_proofs.md`).
        let mut sums = [(0.0, 0.0); 6];
        for (i, &t) in KICK6.iter().enumerate() {
            let r = whole(&|c: &Contrib| if c.mult_a[t].n == 0 { (0.0, 0.0) } else { (c.mult_a[t].lo, c.mult_a[t].hi) });
            let pad = 1e-12 * (1.0 + r.0.abs().max(r.1.abs()));
            sums[i] = (r.0 - pad, r.1 + pad);
        }
        let weapon_box = Contrib::zero().to_box(&self.weapon, Sched::unknown(), mains);
        self.eval.setup_joint(&p.model.kick_score, &weapon_box, &ranges, &sums);
        let Some(j) = self.eval.joint.clone() else { return };
        self.weapon.joint = joint_of(&j, &self.weapon);
        for n in &mut self.nodes {
            n.fixed.joint = joint_of(&j, &n.fixed);
            let mut total = n.fixed.joint;
            for control in &mut n.controls {
                for point in &mut control.points {
                    point.joint = joint_of(&j, point);
                }
                let mut h = [f64::INFINITY; NJ];
                for point in &control.points {
                    for q in 0..NJ {
                        h[q] = h[q].min(point.joint[q]);
                    }
                }
                control.hull.joint = h;
                control.blocks = block_hulls(&control.points, &control.distinct);
                for q in 0..NJ {
                    total[q] += h[q];
                }
            }
            n.contrib.joint = total;
        }
    }

    /// Diagnostics: the root bound with the whole root table (budget split within it) and as the sum of its
    /// slot tables at the full budget.
    pub fn root_diagnostics(&self, p: &Prepared) -> (f64, f64) {
        let r = self.levels.count - 1;
        let t = self.root_table.as_ref().unwrap();
        let a = self.eval.bound(p, &t.cells[r].to_box(&self.weapon, Sched::unknown(), self.relevant_mains)).map_or(f64::NAN, |b| b.loss);
        let mut acc = Contrib::zero();
        for slot in &self.tables[self.root] {
            acc = acc.plus(&slot.cells[r]);
        }
        let b = self.eval.bound(p, &acc.to_box(&self.weapon, Sched::unknown(), self.relevant_mains)).map_or(f64::NAN, |b| b.loss);
        (a, b)
    }

    pub fn debug_box(&self, p: &Prepared, s: &mut Session) {
        let mut open = Vec::new();
        let total = self.visit(s, self.root, &mut open, 0, &mut Vec::new(), &mut 0u8, &HashMap::new());
        let bx = total.to_box(&self.weapon, self.timing(p, s), self.relevant_mains);
        eprintln!("open {:?} timing {:?}", open, matches!(bx.timing, Timing::Known(_)));
        for (i, t) in bx.targets.iter().enumerate() {
            eprintln!("target {i}: {:?}", t);
        }
        eprintln!("mains {:?}", bx.mains);
    }

    /// Can deciding this group change a firing schedule the score reads?
    pub fn decision_times(&self, decision: usize) -> bool {
        self.eval.uses_timing()
            && self.slots.iter().flatten().any(|(d, list)| *d == Some(decision) && list.iter().any(|n| self.timing_nodes.contains(n)))
    }

    /// How far a decision group's slot table (at the full budget, under any host) can lower the stock loss
    /// bound on its own: a static measure of how much leaving the slot open loosens bounds.
    /// Can deciding this group change the loss? False when every slot it decides holds loss-free choices only.
    /// Influence counts improvements only, so a group that can only worsen the loss scores 0 like a loss-free one.
    pub fn decision_touches_loss(&self, decision: usize) -> bool {
        self.slots.iter().enumerate().any(|(g, row)| {
            row.iter().enumerate().any(|(k, (d, _))| *d == Some(decision) && !self.table_loss_free[g][k])
        })
    }

    /// Per slot node: the decision groups its activation reads, and the decision groups it carries (its own slot's
    /// group and every group in its subtree). A group read by an item's activation switches those groups' items on
    /// or off (decision order, research note 16).
    pub fn activation_links(&self, legality: &Legality) -> Vec<(Vec<usize>, Vec<usize>)> {
        fn under(b: &Bounder, n: usize, out: &mut Vec<usize>, depth: usize) {
            let Some(child) = b.nodes[n].child else { return };
            if depth > 16 {
                return;
            }
            for (d, list) in &b.slots[child] {
                out.extend(*d);
                for &m in list {
                    under(b, m, out, depth + 1);
                }
            }
        }
        let mut links = Vec::new();
        for row in &self.slots {
            for (d, list) in row {
                for &n in list {
                    let mut carried: Vec<usize> = d.iter().copied().collect();
                    under(self, n, &mut carried, 0);
                    links.push((legality.atom_groups(self.nodes[n].active), carried));
                }
            }
        }
        links
    }

    pub fn slot_influence(&self, p: &Prepared, decision: usize) -> f64 {
        let r = self.levels.count - 1;
        let unknown = Sched::unknown;
        let base = self.eval.bound_unlimited(p, &Contrib::zero().to_box(&self.weapon, unknown(), self.relevant_mains)).map_or(f64::NAN, |b| b.loss);
        let mut best: f64 = 0.0;
        for (g, row) in self.slots.iter().enumerate() {
            for (k, (d, _)) in row.iter().enumerate() {
                if *d == Some(decision) {
                    let c = &self.tables[g][k].cells[r];
                    let b = self.eval.bound_unlimited(p, &c.to_box(&self.weapon, unknown(), self.relevant_mains)).map_or(f64::NAN, |b| b.loss);
                    best = best.max(base - b);
                }
            }
        }
        best
    }

    /// As `slot_influence`, for the first tiebreak entry (the tail's second value; 0 when there is none). Orders
    /// slots of equal loss influence: a Custom list's tiebreak is then bounded tightly early.
    pub fn slot_tail_influence(&self, p: &Prepared, decision: usize) -> f64 {
        let r = self.levels.count - 1;
        let unknown = Sched::unknown;
        let second = |c: &Contrib| self.eval.bound_unlimited(p, &c.to_box(&self.weapon, unknown(), self.relevant_mains)).and_then(|b| b.tail.values().get(1).copied());
        let Some(base) = second(&Contrib::zero()) else { return 0.0 };
        let mut best: f64 = 0.0;
        for (g, row) in self.slots.iter().enumerate() {
            for (k, (d, _)) in row.iter().enumerate() {
                if *d == Some(decision) {
                    if let Some(b) = second(&self.tables[g][k].cells[r]) {
                        if (base - b).is_finite() {
                            best = best.max(base - b);
                        }
                    }
                }
            }
        }
        best
    }

    pub fn table_cells(&self) -> usize {
        self.tables.iter().map(|r| r.len()).sum::<usize>() * self.levels.count
    }

    /// The bound of a search node, plus its reachable cost levels (total, including the selected cost).
    pub fn node(&self, p: &Prepared, s: &mut Session, selected_cost: f64) -> NodeBound {
        self.node_with(p, s, selected_cost, &HashMap::new(), None, None)
    }

    /// The node bound with some nodes' contributions replaced (a pinned core's loss controls fixed at one of
    /// their loss-optimal positions, say). `target`: a loss bound above it needs no
    /// more refining (`Evaluator::bound_until`).
    ///
    /// `dearest(loss, open_costs)` ties price to score (Balanced): the highest open cost level at which a completion
    /// with that loss could still win, or None. Levels above it are dropped and the loss is bounded again at the
    /// lower spend, until neither moves. The result then covers only the completions that could still win.
    #[allow(clippy::type_complexity)]
    pub fn node_with(&self, p: &Prepared, s: &mut Session, selected_cost: f64, ov: &HashMap<usize, Contrib>, target: Option<f64>,
        dearest: Option<&dyn Fn(f64, &Bits) -> Option<usize>>) -> NodeBound {
        let remaining = ((self.budget - selected_cost) / self.levels.step).floor();
        if remaining < 0.0 {
            return NodeBound::infeasible();
        }
        let r = if self.per_slot_only { self.levels.count - 1 } else { (remaining as usize).min(self.levels.count - 1) };
        let mut open: Vec<(usize, usize)> = Vec::new();
        let mut core = Vec::new();
        let mut uncertain = 0u8;
        let total = self.visit(s, self.root, &mut open, 0, &mut core, &mut uncertain, ov);
        let mut acc = total;
        if let Some(skip) = self.skip {
            open.retain(|&(g, k)| self.slots[g][k].0 != Some(skip));
        }
        let selected = self.levels.of(selected_cost);
        let mut costs = Bits::new(self.levels.count);
        costs.set(0);
        for &(g, slot) in &open {
            let t = &self.tables[g][slot];
            acc = acc.plus(&t.cells[r]);
            costs = costs.minkowski(&t.costs, r);
        }
        let timing = self.timing(p, s);
        // Pinned: every completion shares one exact loss. Open (or uncertain) choices may still move curve-mapped
        // mains when every loss mapping is constant over the whole range those mains can take here, including the
        // decided part alone (the representative `pinned_loss` scores): main values are integer sums, so the mapped
        // inputs are the same constant, and these choices write no other loss input.
        let main_open = uncertain & 2 != 0 || open.iter().any(|&(g, k)| !self.table_loss_free[g][k]);
        let bx = acc.to_box(&self.weapon, timing.clone(), self.relevant_mains);
        let mut plateau = None;
        let pinned = uncertain & 1 == 0
            && (matches!(timing.chart, Timing::Known(_)) || !self.eval.uses_timing())
            && open.iter().all(|&(g, k)| self.table_loss_free[g][k] || self.table_main_only[g][k])
            && (!main_open || {
                let (with, alone) = (acc.plus(&self.weapon), total.plus(&self.weapon));
                let range: Vec<(i64, i64)> = (0..self.relevant_mains)
                    .map(|k| (with.main(k).0.min(alone.main(k).0), with.main(k).1.max(alone.main(k).1)))
                    .collect();
                // The constants join the pin cache key: a core shares its exact loss only with nodes whose mapped
                // loss inputs are the same constants (another flat stretch of a curve has another value).
                let flat = self.eval.loss_mappings_flat(&range).or_else(|| {
                    let (values, plat, off) = self.plateau(p, &bx, &range, &alone)?;
                    plateau = Some((plat, off));
                    Some(values)
                });
                match flat {
                    Some(values) => {
                        core.push(usize::MAX);
                        core.extend(values.iter().map(|v| v.to_bits() as usize));
                        true
                    }
                    None => false,
                }
            });
        if crate::why::on() {
            let hard = |&(g, k): &(usize, usize)| !self.table_loss_free[g][k] && !self.table_main_only[g][k];
            let reason = if pinned {
                if main_open { 1 } else { 0 }
            } else if uncertain & 1 != 0 {
                2
            } else if open.iter().any(hard) {
                3
            } else if main_open {
                4
            } else {
                5
            };
            crate::why::pin(reason, || {
                let slots: Vec<String> = open.iter().filter(|o| !self.table_loss_free[o.0][o.1])
                    .map(|&(g, k)| self.slots[g][k].0.map_or("root".into(), |d| format!("d{d}"))).collect();
                format!("open loss slots {}", slots.join(" "))
            });
        }
        let bound = self.eval.bound_until(p, &bx, target.unwrap_or(f64::INFINITY));
        let mut bound = bound;
        if let (Some(dearest), Some(b), false) = (dearest, bound.as_mut(), pinned) {
            let mut top = r;
            for _ in 0..DEAREST_STEPS {
                let Some(level) = dearest(b.loss, &costs) else { return NodeBound::infeasible() };
                if level >= top {
                    break;
                }
                top = level;
                costs.clear_above(top);
                let acc = open.iter().fold(total, |a, &(g, k)| a.plus(&self.tables[g][k].cells[top]));
                let Some(x) = self.eval.bound(p, &acc.to_box(&self.weapon, timing.clone(), self.relevant_mains)) else { return NodeBound::infeasible() };
                b.loss = b.loss.max(x.loss);
            }
        }
        // The bound sits just below an exact value, so builds that only tie the best row stayed alive (M4A1 lowest
        // shake under a band: 2.2M nodes, gap 1e-12): raise it to the least value a build can have.
        if let (Some(values), Some(b)) = (&self.goal_values, bound.as_mut()) {
            let key = b.tail.values()[0];
            let Some(&(loss, key)) = values.get(values.partition_point(|v| v.0 < b.loss || v.1 < key)) else { return NodeBound::infeasible() };
            b.loss = loss;
            b.tail = b.tail.lift_first(key);
        }
        match bound {
            None => NodeBound::infeasible(),
            Some(b) => NodeBound {
                loss: b.loss,
                tail: b.tail,
                selected,
                costs,
                feasible: true,
                plateau,
                core: pinned.then(|| {
                    // Sort the items only; a flat-mapping suffix (after `usize::MAX`) keeps its order.
                    let items = core.iter().position(|&x| x == usize::MAX).unwrap_or(core.len());
                    core[..items].sort_unstable();
                    core
                }),
            },
        }
    }

    /// Every (loss, first key) a build can have, ascending, when the first entry reads one target that only fixed Mult_C
    /// factors and at most one main-attribute curve write (camera shake): the factors' float products in mount order,
    /// at most one part per slot, times each curve value. None when anything else writes the target, or there are more
    /// than `GOAL_VALUES` (proof in `docs/optimization/pruning_proofs.md`, "Goal values").
    fn list_goal_values(&self, p: &Prepared) -> Option<Vec<(f64, f64)>> {
        let m = &p.model;
        let reads = self.eval.primary_reads();
        let [target] = reads[..] else { return None };
        let curve = self.eval.goal_curve(target)?;
        let factors = |ops: &[crate::model::Op]| -> Option<Vec<f64>> {
            ops.iter().filter(|op| op.writes.contains(&target))
                .map(|op| (op.modifier == Modifier::MultC && op.laser.is_none() && op.value.is_finite()).then_some(op.value))
                .collect()
        };
        let tuned = |control: &crate::model::Control| control.functions.iter().any(|f| f.writes.contains(&target));
        if m.controls.values().flatten().any(tuned) {
            return None;
        }
        let mut writers = Vec::new();
        for (i, n) in m.mounts.nodes.iter().enumerate() {
            let f = factors(&m.items.get(&n.item)?.ops)?;
            if !f.is_empty() {
                writers.push((self.rank[i], n.path.as_str(), f));
            }
        }
        writers.sort_by_key(|w| w.0);
        let mut paths: Vec<&str> = writers.iter().map(|w| w.1).collect();
        paths.sort();
        paths.dedup();
        if paths.len() > 64 || writers.iter().any(|w| w.0 == usize::MAX) {
            return None;
        }
        // (product's bits, slots used)
        let start = factors(&m.weapon_ops)?.iter().fold(1.0, |x, f| x * f);
        let mut products = std::collections::HashSet::from([(start.to_bits(), 0u64)]);
        for (_, path, f) in &writers {
            let bit = 1u64 << paths.binary_search(path).unwrap();
            let with: Vec<(u64, u64)> = products.iter().filter(|x| x.1 & bit == 0)
                .map(|x| (f.iter().fold(f64::from_bits(x.0), |x, f| x * f).to_bits(), x.1 | bit)).collect();
            products.extend(with);
            if products.len() > GOAL_VALUES {
                return None;
            }
        }
        let mut products: Vec<u64> = products.into_iter().map(|x| x.0).collect();
        products.sort_unstable();
        products.dedup();
        if products.len() * curve.len() > GOAL_VALUES {
            return None;
        }
        let mut out = Vec::with_capacity(products.len() * curve.len());
        for x in products {
            for c in &curve {
                out.push(self.eval.goal_at(target, f64::from_bits(x) * c)?);
            }
        }
        out.sort_by(|a, b| a.1.total_cmp(&b.1));
        out.dedup();
        Some(out)
    }

    /// The mounted items that decide the Custom goal's value, when nothing open can change it, stat limits aside: every
    /// completion then has the goal value of the decided part (at equal loss controls). None when something can, or
    /// when goal cores are off.
    pub fn goal_core(&self, s: &mut Session) -> Option<Vec<usize>> {
        fn walk(b: &Bounder, s: &mut Session, g: usize, depth: usize, core: &mut Vec<usize>) -> bool {
            if depth > 16 {
                return false;
            }
            for (k, (decision, list)) in b.slots[g].iter().enumerate() {
                if b.table_goal_free[g][k] {
                    continue;
                }
                if decision.is_some_and(|d| s.assignment[d] == UNDECIDED) {
                    return false;
                }
                let (mut possible, mut definite) = (Vec::new(), false);
                for &n in list {
                    let (lo, hi) = s.atom_bounds(b.nodes[n].active);
                    if hi == 1 {
                        possible.push(n);
                        definite |= lo == 1;
                    }
                }
                if possible.is_empty() {
                    continue;
                }
                if possible.len() > 1 || !definite {
                    return false;
                }
                if !b.node_goal_free[possible[0]] {
                    core.push(possible[0]);
                }
                if b.nodes[possible[0]].child.is_some_and(|c| !walk(b, s, c, depth + 1, core)) {
                    return false;
                }
            }
            true
        }
        let mut core = Vec::new();
        let decided = !self.node_goal_free.is_empty() && walk(self, s, self.root, 0, &mut core);
        core.sort_unstable();
        decided.then_some(core)
    }

    /// `core` collects the definitely mounted items that touch a loss input; `uncertain` is set when a decided
    /// slot whose mounted item is still open could change a loss input.
    fn visit(&self, s: &mut Session, g: usize, open: &mut Vec<(usize, usize)>, depth: usize, core: &mut Vec<usize>, uncertain: &mut u8, ov: &HashMap<usize, Contrib>) -> Contrib {
        let mut acc = Contrib::zero();
        if depth > 16 {
            return acc;
        }
        for (k, (decision, list)) in self.slots[g].iter().enumerate() {
            if let Some(d) = decision {
                if s.assignment[*d] == UNDECIDED {
                    open.push((g, k));
                    continue;
                }
            }
            // Possible items (activation upper bound 1) and whether one is definitely mounted; `atom_bounds` is
            // memoized per session epoch, so the passes below re-read it cheaply instead of collecting a list.
            let mut definite = None;
            let mut first = None;
            let mut count = 0usize;
            let mut any_loss = false;
            let mut any_hard = false;
            for &n in list {
                let (lo, hi) = s.atom_bounds(self.nodes[n].active);
                if hi == 1 {
                    count += 1;
                    first.get_or_insert(n);
                    any_loss |= !self.node_loss_free[n];
                    any_hard |= !self.node_loss_free[n] && !self.node_main_only[n];
                    if lo == 1 {
                        definite = Some(n);
                    }
                }
            }
            if count == 0 {
                continue;
            }
            let part = |n: usize, s: &mut Session, open: &mut Vec<(usize, usize)>, core: &mut Vec<usize>, uncertain: &mut u8| -> Contrib {
                let mut c = ov.get(&n).copied().unwrap_or(self.nodes[n].contrib);
                if let Some(child) = self.nodes[n].child {
                    c = c.plus(&self.visit(s, child, open, depth + 1, core, uncertain, ov));
                }
                c
            };
            if count == 1 && definite.is_some() {
                let only = first.unwrap();
                if !self.node_loss_free[only] {
                    core.push(only);
                }
                let c = part(only, s, open, core, uncertain);
                acc = acc.plus(&c);
            } else {
                if any_hard {
                    *uncertain |= 1;
                } else if any_loss {
                    *uncertain |= 2;
                }
                let mut h: Option<Contrib> = if definite.is_some() { None } else { Some(Contrib::zero()) };
                for &n in list {
                    if s.atom_bounds(self.nodes[n].active).1 != 1 {
                        continue;
                    }
                    let c = part(n, s, open, core, uncertain);
                    h = Some(match h {
                        None => c,
                        Some(x) => x.hull(&c),
                    });
                }
                acc = acc.plus(&h.unwrap());
            }
        }
        acc
    }

    /// What every completion of the session's assignment within the remaining budget adds up to, with the certainly
    /// mounted items' own controls left out: (that box, the schedule, those items). None over budget.
    pub fn open_part(&self, p: &Prepared, s: &mut Session, selected_cost: f64) -> Option<(Contrib, Sched, Vec<usize>)> {
        let remaining = ((self.budget - selected_cost) / self.levels.step).floor();
        if remaining < 0.0 {
            return None;
        }
        let r = if self.per_slot_only { self.levels.count - 1 } else { (remaining as usize).min(self.levels.count - 1) };
        let mut items = Vec::new();
        self.mounted_items(s, self.root, 0, &mut items);
        items.retain(|&n| !self.nodes[n].controls.is_empty());
        let ov: HashMap<usize, Contrib> = items.iter().map(|&n| (n, self.nodes[n].fixed)).collect();
        let mut open = Vec::new();
        let mut acc = self.visit(s, self.root, &mut open, 0, &mut Vec::new(), &mut 0, &ov);
        for &(g, k) in open.iter().filter(|&&(g, k)| self.skip.is_none() || self.slots[g][k].0 != self.skip) {
            acc = acc.plus(&self.tables[g][k].cells[r]);
        }
        Some((acc, self.timing(p, s), items))
    }

    /// The items `visit` adds on their own, not inside a hull or a table: the one possible item of a decided slot.
    fn mounted_items(&self, s: &mut Session, g: usize, depth: usize, out: &mut Vec<usize>) {
        if depth > 16 {
            return;
        }
        for (decision, list) in &self.slots[g] {
            if decision.is_some_and(|d| s.assignment[d] == UNDECIDED) {
                continue;
            }
            let mut possible = list.iter().filter_map(|&n| Some((n, s.atom_bounds(self.nodes[n].active))).filter(|x| x.1.1 == 1));
            let (Some((n, (1, _))), None) = (possible.next(), possible.next()) else { continue };
            out.push(n);
            if let Some(child) = self.nodes[n].child {
                self.mounted_items(s, child, depth + 1, out);
            }
        }
    }

    /// Plateau pin (`pruning_proofs.md`, "Plateau pins"): the open choices move only curve-mapped mains, and the
    /// loss mappings are not constant over `range` but are over the largest box around the decided part alone (the
    /// representative `pinned_loss` scores). Returns that box's mapped values and the least loss bound over the rest
    /// of `bx` (one slab per main and side, others at their full range). Every completion in the box shares the
    /// representative's exact loss; the caller keeps the pin only when every other completion is bounded above it.
    /// None when the decided part alone is not on a flat stretch. `alone` can count an open slot's default part,
    /// which the representative does not mount, so the caller must also check the representative
    /// (`on_plateau`). M4A1 camera only: nodes whose rail patches push stability past the curve's clamp stayed open
    /// (2026-12-07 stall report).
    fn plateau(&self, p: &Prepared, bx: &BoxIn, range: &[(i64, i64)], alone: &Contrib) -> Option<(Vec<f64>, Vec<(i64, i64)>, f64)> {
        let mut plat = range.to_vec();
        for k in 0..range.len() {
            let (lo, hi) = range[k];
            let (mut a, mut z) = (alone.main(k).0.max(lo), alone.main(k).1.min(hi));
            if a > z || !(a..z).all(|t| self.eval.loss_mappings_equal(k, t, t + 1)) {
                return None;
            }
            while a > lo && self.eval.loss_mappings_equal(k, a - 1, a) {
                a -= 1;
            }
            while z < hi && self.eval.loss_mappings_equal(k, z, z + 1) {
                z += 1;
            }
            plat[k] = (a, z);
        }
        let values = self.eval.loss_mappings_flat(&plat)?;
        let mut off = f64::INFINITY;
        for k in 0..range.len() {
            let (lo, hi) = bx.mains[k];
            for (x, y) in [(lo, plat[k].0 - 1), (plat[k].1 + 1, hi)] {
                if x > y {
                    continue;
                }
                let mut slab = bx.clone();
                slab.mains[k] = (x, y);
                if let Some(b) = self.eval.bound(p, &slab) {
                    off = off.min(b.loss);
                }
            }
        }
        Some((values, plat, off))
    }

    /// Do a layout's mains lie inside `plat` under every tuning? Its range is the weapon plus each mounted node's
    /// contribution, which spans the node's control positions.
    pub fn on_plateau(&self, mounted: &[MountedNode], plat: &[(i64, i64)]) -> bool {
        let c = mounted.iter().fold(self.weapon, |a, m| a.plus(&self.nodes[m.node].contrib));
        plat.iter().enumerate().all(|(k, &(lo, hi))| lo <= c.main(k).0 && c.main(k).1 <= hi)
    }

    /// The longest `Components::string_ms`, and the evaluator's `recovery`, over every choice of at most one timing writer per slot path, a superset of
    /// the layouts' (a schedule depends on its active timing writers only, `timing_of`). Infinite, a valid but weak
    /// bound (and no recovery ranges), when tuning moves the schedule or there are too many choices.
    fn slowest_string(&self, p: &Prepared) -> (f64, Vec<Vec<[Iv; 2]>>) {
        const MAX_CHOICES: usize = 4096;
        let unknown = (f64::INFINITY, Vec::new());
        if !self.eval.uses_timing() {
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
                for &n in nodes {
                    let mut next = choices[i].clone();
                    next.push(n);
                    choices.push(next);
                }
            }
        }
        let mut slowest = 0.0f64;
        let mut ranges: Vec<Vec<[Iv; 2]>> = vec![Vec::new(); self.eval.profiles.len()];
        for active in choices {
            match self.timing_of(p, active).chart {
                Timing::Known(t) => {
                    slowest = slowest.max(t.string_ms());
                    for (range, id) in ranges.iter_mut().zip(&self.eval.profiles) {
                        let Some(profile) = p.model.recoil_profiles.get(id) else { continue };
                        let factors: Vec<[Iv; 2]> = crate::chart::recovery(profile, &p.model, &t.gaps).iter().map(|r| r.map(Iv::point)).collect();
                        if range.is_empty() {
                            *range = factors;
                        } else {
                            for (a, b) in range.iter_mut().zip(factors) {
                                *a = [a[0].hull(b[0]), a[1].hull(b[1])];
                            }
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

    /// The firing schedules shared by every completion, when every timing writer's activation is decided.
    fn timing(&self, p: &Prepared, s: &mut Session) -> Sched {
        let profile = self.profile_nodes.as_ref().and_then(|list| {
            let mut active = Vec::new();
            for &n in list {
                let (lo, hi) = s.atom_bounds(self.nodes[n].active);
                if lo != hi {
                    return None;
                }
                if lo == 1 {
                    active.push(n);
                }
            }
            self.profile_of(p, active)
        });
        let refs = self.ref_nodes.as_ref().and_then(|list| {
            let mut active = Vec::new();
            for &n in list {
                let (lo, hi) = s.atom_bounds(self.nodes[n].active);
                if lo != hi {
                    return None;
                }
                if lo == 1 {
                    active.push(n);
                }
            }
            self.refs_of(p, active)
        });
        let mut active = Vec::new();
        for &n in &self.timing_nodes {
            let (lo, hi) = s.atom_bounds(self.nodes[n].active);
            if lo != hi {
                return Sched { profile, refs, ..Sched::unknown() };
            }
            if lo == 1 {
                active.push(n);
            }
        }
        Sched { profile, refs, ..self.timing_of(p, active) }
    }

    /// The firing schedules of a layout whose mounted nodes are `mounted` (any order).
    pub fn layout_timing(&self, p: &Prepared, mounted: &[usize]) -> Sched {
        let active = mounted.iter().copied().filter(|n| self.timing_nodes.contains(n)).collect();
        let profile = self.profile_nodes.as_ref()
            .and_then(|list| self.profile_of(p, mounted.iter().copied().filter(|n| list.contains(n)).collect()));
        let refs = self.ref_nodes.as_ref()
            .and_then(|list| self.refs_of(p, mounted.iter().copied().filter(|n| list.contains(n)).collect()));
        Sched { profile, refs, ..self.timing_of(p, active) }
    }

    /// The profile references when exactly the reference writers `active` are mounted: references fold in native
    /// order from the weapon's own, and no other node writes one (as `profile_of`).
    fn refs_of(&self, p: &Prepared, mut active: Vec<usize>) -> Option<crate::boxeval::Refs> {
        active.sort_by_key(|&n| self.rank[n]);
        if let Some(r) = self.ref_cache.get(&active) {
            return r;
        }
        let mounted: Vec<MountedNode> = active.iter().map(|&n| MountedNode { node: n, equipped: true }).collect();
        let r = fold::evaluate(p, &mounted, &Tunes::new()).ok().map(|state| Arc::new(state.references));
        self.ref_cache.insert(active, r.clone());
        r
    }

    /// The ADS recoil profile when exactly the profile writers `active` are mounted: the reference folds in native
    /// order from the weapon's own, and no other node writes it.
    fn profile_of(&self, p: &Prepared, mut active: Vec<usize>) -> Option<usize> {
        active.sort_by_key(|&n| self.rank[n]);
        if let Some(r) = self.profile_cache.get(&active) {
            return r;
        }
        let mounted: Vec<MountedNode> = active.iter().map(|&n| MountedNode { node: n, equipped: true }).collect();
        let r = fold::evaluate(p, &mounted, &Tunes::new()).ok()
            .and_then(|state| state.references.get("adsRecoilProfileId").and_then(|id| self.eval.profile_index(id)));
        self.profile_cache.insert(active, r);
        r
    }

    fn timing_of(&self, p: &Prepared, mut active: Vec<usize>) -> Sched {
        let want_chart = self.eval.uses_timing();
        if !want_chart || active.iter().any(|&n| self.nodes[n].timing_tuned) {
            // Neither schedule is read (never a reason to prune), or tuning moves it.
            return Sched::unknown();
        }
        active.sort_by_key(|&n| self.rank[n]);
        if let Some(t) = self.timing_cache.get(&active) {
            return t;
        }
        let mounted: Vec<MountedNode> = active.iter().map(|&n| MountedNode { node: n, equipped: true }).collect();
        let state = fold::evaluate(p, &mounted, &Tunes::new());
        let chart = match (want_chart, &state) {
            (false, _) => Timing::Unknown,
            (true, Err(_)) => Timing::Unknown,
            (true, Ok(state)) => match chart_timing(p, state, 20) {
                Ok(t) => Timing::Known(Arc::new(t)),
                Err(e) if e.starts_with("Candidate scoring protocol unavailable") || e.starts_with("Invalid source firing") => {
                    Timing::Infeasible
                }
                Err(_) => Timing::Unknown,
            },
        };
        let t = Sched { chart, profile: None, refs: None };
        self.timing_cache.insert(active, t.clone());
        t
    }

    /// The exact (loss, handling) of a layout under a tuning, or None when it cannot be scored or misses a stat
    /// limit (`detailedViolation !== 0`).
    pub fn exact(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes) -> Result<Option<(f64, crate::objective::Tail)>, String> {
        self.exact_with(p, mounted, tunes, true)
    }

    /// The exact (loss, handling) ignoring stat limits.
    pub fn exact_unlimited(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes) -> Result<Option<(f64, crate::objective::Tail)>, String> {
        self.exact_with(p, mounted, tunes, false)
    }

    fn exact_with(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes, check_limits: bool) -> Result<Option<(f64, crate::objective::Tail)>, String> {
        let state = fold::evaluate(p, mounted, tunes)?;
        let Ok(c) = crate::scorer::components(p, &state) else { return Ok(None) };
        let limits = &self.eval.limits;
        if check_limits && limits.any() {
            if !limits.meets(p, &state, &c)? {
                return Ok(None);
            }
        }
        // Custom lists read no recoil term unless they list perceived recoil (their weights may all be zero, which `objectives` refuses).
        let recoil = if self.eval.objective.custom && !self.eval.objective.has_recoil() { (0.0, 0.0) } else { crate::scorer::objectives(&c, &p.baseline, &self.eval.weights, &p.model.perceived)? };
        if check_limits && limits.recoil_max.is_some_and(|cap| !(recoil.0 <= cap)) {
            return Ok(None);
        }
        self.eval.objective.exact(p, &state, recoil)
    }

    /// A node's contribution with some controls fixed at grid positions (`fixed`: (control index, position)).
    pub fn with_controls(&self, n: usize, fixed: &[(usize, usize)]) -> Contrib {
        let info = &self.nodes[n];
        let mut c = info.fixed;
        for (ci, control) in info.controls.iter().enumerate() {
            match fixed.iter().find(|(i, _)| *i == ci) {
                Some(&(_, k)) => c = c.plus(&control.points[k]),
                None => c = c.plus(&control.hull),
            }
        }
        c
    }

    /// Is this node a timing writer whose activation matters for the schedule?
    pub fn is_timing_writer(&self, n: usize) -> bool {
        self.nodes[n].timing_writer
    }
}

#[derive(Clone, Debug)]
pub struct NodeBound {
    pub loss: f64,
    pub tail: crate::objective::Tail,
    /// Selected (purchased) cost level.
    pub selected: usize,
    /// Reachable additional cost levels of the open part.
    pub costs: Bits,
    pub feasible: bool,
    /// When every completion has the same loss (nothing open can change a loss input): the mounted items that
    /// determine it.
    pub core: Option<Vec<usize>>,
    /// A plateau pin (`Bounder::plateau`): the plateau's main ranges and the loss bound of the completions off it.
    /// The pin holds only when the representative lies on the plateau (`Bounder::on_plateau`) and that bound is
    /// above the core's exact loss (those completions are then strictly worse).
    pub plateau: Option<(Vec<(i64, i64)>, f64)>,
}

impl NodeBound {
    pub fn infeasible() -> NodeBound {
        NodeBound { loss: f64::INFINITY, tail: crate::objective::Tail::infinite(crate::objective::MAX_TERMS as u8), selected: 0, costs: Bits::new(1), feasible: false, core: None, plateau: None }
    }
}

#[cfg(test)]
mod tests {
    /// `Table::compose` skips repeated splits: same cells as the hull over every split.
    #[test]
    fn compose_equals_every_split() {
        let table = |seed: usize| {
            let mut t = Table::zero(40);
            for k in 1..6usize {
                let mut item = Contrib::zero();
                item.add[k % SCORED] = Sum::term(-0.1 * (k * seed) as f64, 0.3 * k as f64);
                item.mains[0] = (-((k * seed % 7) as i64), (k * k) as i64);
                item.joint[0] = -0.7 * (k * seed % 5) as f64;
                t.allow(&item, None, k * seed % 37);
            }
            t
        };
        for (a, b) in [(3, 11), (5, 5), (17, 2), (8, 29)] {
            let (x, y) = (table(a), table(b));
            let fast = x.compose(&y);
            for level in 0..40 {
                let every = (1..=level).fold(x.cells[0].plus(&y.cells[level]), |h, i| h.hull(&x.cells[i].plus(&y.cells[level - i])));
                assert_eq!(fast.cells[level], every);
            }
        }
    }

    use super::{Bits, Contrib, Sum, Table, SCORED};

    fn naive(x: &Bits, o: &Bits, limit: usize) -> Bits {
        let mut r = Bits::new(x.0.len() * 64);
        for a in 0..=limit {
            if !x.get(a) {
                continue;
            }
            for b in 0..=(limit - a) {
                if o.get(b) {
                    r.set(a + b);
                }
            }
        }
        r
    }

    #[test]
    fn minkowski_matches_pairwise() {
        // xorshift, so the test needs no dependency
        let mut seed = 0x9e3779b97f4a7c15u64;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        for n in [1usize, 63, 64, 65, 127, 128, 200, 256, 1000] {
            for _ in 0..200 {
                let density = next() % 4;
                let mut x = Bits::new(n);
                let mut o = Bits::new(n);
                for i in 0..n {
                    if next() % (1 + density * 8) == 0 {
                        x.set(i);
                    }
                    if next() % (1 + density * 8) == 0 {
                        o.set(i);
                    }
                }
                let limit = (next() as usize) % n;
                assert_eq!(x.minkowski(&o, limit), naive(&x, &o, limit), "n {n} limit {limit}");
                assert_eq!(x.iter().collect::<Vec<_>>(), (0..x.0.len() * 64).filter(|&i| x.get(i)).collect::<Vec<_>>());
            }
        }
    }
}
