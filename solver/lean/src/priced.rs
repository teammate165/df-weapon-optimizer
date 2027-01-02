//! One bound that prices trade-offs (proof: `docs/optimization/pruning_proofs.md`, "Priced trade-offs").
//! Under a recoil cap and stat limits every kept build has f_i <= 0 for each f_i = ln(value_i / limit_i), convex in the
//! logs of the scored values. For weights w >= 0, the tangents of the f_i at any point sum to a function linear in
//! those logs, so it splits into one number per part and slider position. Its least total above 0: no build is left.
use crate::chart;
use crate::expr::*;
use crate::formula::{self, Num};
use crate::interval::Iv;
use crate::legal::{Legality, Session, UNDECIDED};
use crate::model::{KickAxes, KickPair, MappingType};
use crate::nodes::Bounder;
use crate::rows::{BoxIn, Contrib, Timing, MAX_MAINS};
use crate::scorer::{perceived_sum, Prepared};

/// Linear coordinates: Mult_A sum and ln Mult_C per slot, each main without lasers, and the open price.
const P: usize = 2 * SCORED;
const COST: usize = P + MAX_MAINS;
/// Addend sum per slot (read by `one_plus` variables).
const ADD: usize = COST + 1;
/// Laser points per main over the one sure to be mounted (`Priced::lasers`).
const LASER: usize = ADD + SCORED;
const NF: usize = LASER + MAX_MAINS;
/// Above every float rounding here (`Fround` is the coarsest, 6e-8 a step); the chart's own rounding is in `Ctx::loss`.
const MARGIN: f64 = 1e-6;
/// Tangent points tried per node, and moves of the mix between two: speed only (fewer leave nodes open).
const ROUNDS: usize = 8;
const STEPS: usize = 5;
/// Pieces after which a node is given up when, at the pace so far, its piece limit would not see it refuted. K416 spent half its time
/// on nodes cut into many pieces in vain.
const LOOKS: usize = 2;
/// The most price levels left for which only whole choices are mixed: speed only.
const WHOLE_LEVELS: f64 = 100.0;
/// With more levels left, the money is cut into so many and prices are rounded down to them: speed only.
const ROUGH_LEVELS: usize = 24;
/// How far from a corner of a main's curve its slope is rounded off, in main points: speed only.
const CORNER: f64 = 1.0;
/// Pieces a node's slider ranges are cut into at most, and the violation of a mix worth another cut: speed only.
/// With the tangent points per piece, where its ranges cannot be cut further.
pub const NODE: Effort = (24, 1e-3, ROUNDS);
/// The same before a tuning that must be exhaustive, which costs far more than many cuts.
pub const TUNING: Effort = (400, 2e-5, 40);
/// And before one that only looks for a build (M1014: 13 s with the one above).
pub const LOOK: Effort = (60, 2e-5, ROUNDS);
/// And for each part of `Priced::split`.
const SPLIT: Effort = (24, 2e-5, 40);
pub type Effort = (usize, f64, usize);

type Part = Vec<(usize, f64, f64)>;
/// `Priced::fixed` and `Priced::controls`.
pub type Parts = (Vec<Part>, Vec<Vec<Vec<(f64, Part)>>>);

/// What every kept build must meet, besides the stat limits.
#[derive(Clone, Copy, Default)]
pub struct Ask<'a> {
    /// Recoil at most this.
    pub cap: Option<f64>,
    /// A Custom list's first entry at most this, as its minimized key.
    pub key: Option<f64>,
    /// Soundness sampling: a build's own values as the stat limits.
    pub own: Option<&'a [f64]>,
}

/// Per part, under one round's prices: its own least value, and with all it carries (NaN: not yet known).
struct Memo {
    own: Vec<f64>,
    all: Vec<f64>,
    /// `whole`'s buffer.
    tables: Vec<f64>,
}

pub struct Priced {
    /// Of the last node not refuted: (group, choice, share) of the mix that breaks its limits the least. A build close to it
    /// is a good one to try first.
    pub lean: Vec<(usize, usize, f64)>,
    /// Its bound on how far each completion is over the limits, at most 0.
    pub room: f64,
    /// Of the last node not refuted: (node, control, grid value, share) of the same mix. Near its average the
    /// whole layout has a tuning, if any (`tune::polish`).
    pub sliders: Vec<(usize, usize, f64, f64)>,
    /// Where the last test ended, and its variables' slots: most tests are of siblings, a part apart, and any point is valid.
    warm: (Vec<(usize, bool)>, Point),
    fixed: Vec<Part>,
    /// Per node and control: its positions' grid values and parts.
    controls: Vec<Vec<Vec<(f64, Part)>>>,
    /// While `split` runs: the controls held to a part of their range, with the hull of the positions left.
    held: Vec<(usize, usize, Contrib)>,
    cost: Vec<f64>,
    /// The largest step all prices are whole multiples of; 0: there is none.
    step: f64,
    /// What a level is worth in this test: `step`, or one of `ROUGH_LEVELS`.
    unit: f64,
    /// The laser bonus each node brings to each main: only the strongest mounted one counts, at most the strongest that is
    /// sure to be mounted plus what each other laser has over it.
    lasers: Vec<[i64; MAX_MAINS]>,
    /// Per node: its choice in its decision group (0: none), and whether it can be mounted without being bought.
    choice: Vec<usize>,
    stock: Vec<bool>,
    weapon: Part,
    /// ln of each main-attribute curve (`Evaluator::mappings` order), and the slot it scales.
    logs: Vec<Vec<f64>>,
    targets: Vec<usize>,
}

fn part(c: &Contrib) -> Part {
    let mut out = Vec::new();
    for t in 0..SCORED {
        if c.add[t].n != 0 { out.push((ADD + t, c.add[t].lo, c.add[t].hi)); }
        if c.mult_a[t].n != 0 { out.push((t, c.mult_a[t].lo, c.mult_a[t].hi)); }
        if c.mult_c[t].n != 0 { out.push((SCORED + t, if c.mult_c[t].lo > 0.0 { c.mult_c[t].lo.ln() } else { f64::NEG_INFINITY }, c.mult_c[t].hi.ln())); }
    }
    for k in 0..MAX_MAINS {
        if c.plain[k] != (0, 0) { out.push((P + k, c.plain[k].0 as f64, c.plain[k].1 as f64)); }
    }
    out
}

/// Slider positions that can be least for some prices: those on a straight line between two kept ones never are alone.
fn corners(points: Vec<(f64, Part)>) -> Vec<(f64, Part)> {
    let dense: Vec<[f64; NF]> = points.iter().map(|(_, p)| { let mut d = [0.0; NF]; for &(i, lo, hi) in p { d[i] = 0.5 * (lo + hi); } d }).collect();
    let mut order: Vec<usize> = (0..points.len()).collect();
    order.sort_by(|&a, &b| dense[a].iter().zip(&dense[b]).map(|(x, y)| x.total_cmp(y)).find(|o| o.is_ne()).unwrap_or(std::cmp::Ordering::Equal));
    let mut keep: Vec<usize> = Vec::new();
    for (n, &i) in order.iter().enumerate() {
        if let (Some(&a), Some(&z)) = (keep.last(), order.get(n + 1)) {
            let (a, x, z) = (&dense[a], &dense[i], &dense[z]);
            let j = (0..NF).max_by(|&i, &j| (z[i] - a[i]).abs().total_cmp(&(z[j] - a[j]).abs())).unwrap();
            let t = (x[j] - a[j]) / (z[j] - a[j]);
            if (0.0..=1.0).contains(&t) && (0..NF).all(|q| (a[q] + t * (z[q] - a[q]) - x[q]).abs() < 1e-11) { continue; }
        }
        keep.push(i);
    }
    keep.into_iter().map(|i| points[i].clone()).collect()
}

/// `one_plus`: the variable is k0 + m · (the slot's addend sum) + a function of one main (`curve`: main, values).
struct Var { slot: usize, one_plus: Option<(f64, f64)>, curve: Option<(usize, Vec<f64>)> }
#[derive(Clone)]
struct Term { c: f64, e: Vec<(usize, f64)> }

/// Coefficient, power, products (coefficient, variables): coefficient · (sum of products)^power.
type Group = (f64, i32, Vec<(f64, Vec<usize>)>);

const MV: usize = 24;
const MT: usize = 64;
const MF: usize = 40;

/// A mix of choices in the variables' own coordinates: each one's Mult_A (`one_plus`: addend) sum and ln Mult_C.
#[derive(Clone, Copy)]
struct Point { x: [f64; MV], y: [f64; MV], total: [f64; MAX_MAINS], laser: [f64; MAX_MAINS], cost: f64 }
impl Default for Point { fn default() -> Self { Point { x: [0.0; MV], y: [0.0; MV], total: [0.0; MAX_MAINS], laser: [0.0; MAX_MAINS], cost: 0.0 } } }
impl Point {
    fn moved(&self, to: &Point, from: &Point, step: f64, nv: usize) -> Point {
        let mut q = *self;
        for v in 0..nv { q.x[v] += step * (to.x[v] - from.x[v]); q.y[v] += step * (to.y[v] - from.y[v]); }
        for k in 0..MAX_MAINS { q.total[k] += step * (to.total[k] - from.total[k]); q.laser[k] += step * (to.laser[k] - from.laser[k]); }
        q.cost += step * (to.cost - from.cost);
        q
    }
}

/// Corners of the lower hull of a main's priced curves, and whether they go on flat below and above it. Laser points push a
/// mix past the end of the range; charged at the last slope there, the prices stopped 4% short (PTR-32, 2026-12-28).
#[derive(Clone)]
struct Hull { at: Vec<usize>, flat: [bool; 2] }

/// A mix's choices: (group, choice), and (node, control, grid value).
type Picks = (Vec<(usize, usize)>, Vec<(usize, usize, f64)>);

/// One part of a node's completions: those whose Mult_A sums lie in `tb`, and where its search for prices starts.
/// `size`: its share of the node, halved by each cut.
struct Piece { size: f64, tb: [TargetBox; SCORED], ban: Vec<u64>, at: Point, columns: Vec<(Point, f64)>, picks: Vec<Picks>, hulls: Vec<Hull> }

/// Weights lean on the most violated limits; also the smooth maximum they are the slope of.
fn weigh(value: &[f64], beta: f64) -> ([f64; MF], f64) {
    let top = value.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let mut w = [0.0; MF];
    let mut sum = 0.0;
    for (w, v) in w.iter_mut().zip(value) { let x = beta * (v - top); if x > -40.0 { *w = x.exp(); sum += *w; } }
    w.iter_mut().for_each(|x| *x /= sum);
    (w, top + sum.ln() / beta)
}

struct Lin { one_plus: Option<(f64, f64)>, lo: f64, hi: f64, ln_lo: f64, chord: f64, up: bool, down: bool, grouped: bool }
/// A flat form: the power of a sum of products, each replaced by its plane at a corner of its factors' ranges, so
/// linear in 1 + Mult_A and in e^y: constant and (variable, is e^y, slope).
struct Plane { c: f64, power: i32, c0: f64, parts: Vec<(usize, bool, f64)> }
/// Per family: its terms' range, where the terms its flat forms share start, and those two forms.
struct Family { from: usize, rest: usize, to: usize, planes: Option<[Plane; 2]> }

/// A node's inequalities, ready to be evaluated at many mixes. Values: per family the log form and the two flat forms
/// minus 1; the open price last.
struct Mix { vars: Vec<Lin>, terms: Vec<(f64, u32, u32)>, powers: Vec<(usize, f64)>, fams: Vec<Family>, remaining: f64 }
struct Eval { value: [f64; MF], terms: [f64; MT], sums: [f64; MF], inner: [f64; MF], slope: [[f64; 2]; MV], ey: [f64; MV], scale: [f64; MV] }

impl Mix {
    fn new(vars: &[Var], ma: &[Iv], other: &[(f64, f64)], fams: &[(Vec<Term>, usize, Option<Group>)], remaining: f64) -> Mix {
        let (mut terms, mut powers, mut out) = (Vec::new(), Vec::new(), Vec::new());
        for (list, rest, group) in fams {
            let from = terms.len();
            for t in list {
                let p = powers.len() as u32;
                powers.extend(t.e.iter().filter(|e| e.1 != 0.0));
                terms.push((t.c.ln(), p, powers.len() as u32));
            }
            let planes = group.as_ref().map(|(c, power, products)| [false, true].map(|high| {
                let mut plane = Plane { c: *c, power: *power, c0: 0.0, parts: Vec::new() };
                for (k, vs) in products {
                    // Factors: (variable, is e^y, low, high). Two wide ones may take the high corner, narrow ones their low end.
                    let fac: Vec<(usize, bool, f64, f64)> = vs.iter().flat_map(|&v| [(v, false, 1.0 + ma[v].lo, 1.0 + ma[v].hi), (v, true, other[v].0, other[v].1)]).collect();
                    let wide = |x: &(usize, bool, f64, f64)| x.3 - x.2 > 1e-9;
                    let high = high && fac.iter().filter(|x| wide(x)).count() == 2;
                    let at = |x: &(usize, bool, f64, f64)| if high && wide(x) { x.3 } else { x.2 };
                    let corner: f64 = k * fac.iter().map(at).product::<f64>();
                    plane.c0 += corner;
                    for x in fac.iter().filter(|x| wide(x)) { plane.c0 -= corner; plane.parts.push((x.0, x.1, corner / at(x))); }
                }
                plane
            }));
            out.push(Family { from, rest: from + rest, to: terms.len(), planes });
        }
        let used = |v: usize, up: bool| powers.iter().any(|&(u, e): &(usize, f64)| u == v && (e > 0.0) == up);
        let lin = vars.iter().enumerate().map(|(v, x)| {
            let (l, h) = ((1.0 + ma[v].lo).ln(), (1.0 + ma[v].hi).ln());
            Lin { one_plus: x.one_plus, lo: ma[v].lo, hi: ma[v].hi, ln_lo: l, chord: if ma[v].hi - ma[v].lo > 1e-12 { (h - l) / (ma[v].hi - ma[v].lo) } else { 0.0 },
                up: used(v, true), down: used(v, false), grouped: out.iter().flat_map(|f: &Family| f.planes.iter().flatten()).any(|p| p.parts.iter().any(|q| q.0 == v && q.1)) }
        }).collect();
        Mix { vars: lin, terms, powers, fams: out, remaining }
    }

    fn eval(&self, z: &Point, cur: &[f64; MV]) -> Eval {
        let mut e = Eval { value: [0.0; MF], terms: [0.0; MT], sums: [0.0; MF], inner: [0.0; MF], slope: [[0.0; 2]; MV], ey: [0.0; MV], scale: [1.0; MV] };
        // ln of each variable, as the chord (raises a value) or the tangent (lowers one) sees it.
        let mut ln = [[0.0; 2]; MV];
        for (v, x) in self.vars.iter().enumerate() {
            if let Some((k0, f)) = x.one_plus {
                let y = k0 + f * z.x[v] + cur[v];
                (ln[v][1], e.slope[v][1], e.scale[v]) = (y.ln(), f / y, 1.0 / y);
                continue;
            }
            let rest = z.y[v] + cur[v];
            if x.up { (ln[v][0], e.slope[v][0]) = (x.ln_lo + x.chord * (z.x[v] - x.lo) + rest, x.chord); }
            if x.down {
                let m = z.x[v].clamp(x.lo, x.hi);
                (ln[v][1], e.slope[v][1]) = ((1.0 + m).ln() + (z.x[v] - m) / (1.0 + m) + rest, 1.0 / (1.0 + m));
            }
            if x.grouped { e.ey[v] = rest.exp(); }
        }
        let mut i = 0;
        for (n, f) in self.fams.iter().enumerate() {
            let (mut head, mut rest) = (0.0, 0.0);
            for t in f.from..f.to {
                let (c, a, z) = self.terms[t];
                let x = self.powers[a as usize..z as usize].iter().fold(c, |s, &(v, p)| s + p * ln[v][(p < 0.0) as usize]).exp();
                e.terms[t] = x;
                if t < f.rest { head += x } else { rest += x }
            }
            e.sums[n] = head + rest;
            e.value[i] = e.sums[n].ln();
            i += 1;
            for p in f.planes.iter().flatten() {
                let inner = p.parts.iter().fold(p.c0, |s, &(v, ey, k)| s + k * if ey { e.ey[v] } else { 1.0 + z.x[v] });
                let inner = if p.power == 2 { inner.max(0.0) } else { inner };
                e.inner[i] = inner;
                e.value[i] = p.c * if p.power == 2 { inner * inner } else { inner } + rest - 1.0;
                i += 1;
            }
        }
        e.value[i] = (z.cost - self.remaining) / self.remaining;
        e
    }

    /// The mix's own values, without chords: per family its log form.
    fn truth(&self, z: &Point, cur: &[f64; MV]) -> [f64; MF] {
        let mut ln = [0.0; MV];
        for (v, x) in self.vars.iter().enumerate() {
            ln[v] = if let Some((k0, f)) = x.one_plus { (k0 + f * z.x[v] + cur[v]).ln() } else { (1.0 + z.x[v]).ln() + z.y[v] + cur[v] };
        }
        let mut out = [f64::NEG_INFINITY; MF];
        for (o, f) in out.iter_mut().zip(&self.fams) {
            *o = self.terms[f.from..f.to].iter().map(|&(c, a, z)| self.powers[a as usize..z as usize].iter().fold(c, |s, &(v, p)| s + p * ln[v]).exp()).sum::<f64>().ln();
        }
        out
    }

    /// The variable whose chord hides the most of the weighted values at `z`, and where to cut its range.
    fn widest(&self, e: &Eval, w: &[f64; MF], z: &Point) -> Option<(usize, f64)> {
        let mut raise = [0.0; MV];
        let mut i = 0;
        for (n, f) in self.fams.iter().enumerate() {
            let log = w[i] / e.sums[n];
            let flat = if f.planes.is_some() { w[i + 1] + w[i + 2] } else { 0.0 };
            i += if f.planes.is_some() { 3 } else { 1 };
            for t in f.from..f.to {
                let g = e.terms[t] * (log + flat);
                let (_, a, z) = self.terms[t];
                for &(v, p) in &self.powers[a as usize..z as usize] { if p > 0.0 { raise[v] += g * p; } }
            }
        }
        let hidden = |v: usize| {
            let x = &self.vars[v];
            if x.one_plus.is_some() || x.hi - x.lo < 1e-6 { return 0.0; }
            let m = z.x[v].clamp(x.lo, x.hi);
            raise[v] * ((1.0 + m).ln() - x.ln_lo - x.chord * (m - x.lo))
        };
        let v = (0..self.vars.len()).max_by(|&a, &b| hidden(a).total_cmp(&hidden(b)))?;
        let x = &self.vars[v];
        (hidden(v) > 1e-5).then(|| (v, z.x[v].clamp(x.lo + 0.2 * (x.hi - x.lo), x.hi - 0.2 * (x.hi - x.lo))))
    }

    /// The weighted tangents' slopes: per variable's `x`, and per its `y` and curve.
    fn prices(&self, e: &Eval, w: &[f64; MF]) -> ([f64; MV], [f64; MV]) {
        let (mut gx, mut gy) = ([0.0; MV], [0.0; MV]);
        let mut i = 0;
        for (n, f) in self.fams.iter().enumerate() {
            let log = w[i] / e.sums[n];
            let flat = if f.planes.is_some() { w[i + 1] + w[i + 2] } else { 0.0 };
            i += 1;
            for t in f.from..f.to {
                let g = e.terms[t] * (log + if t >= f.rest { flat } else { 0.0 });
                if g == 0.0 { continue; }
                let (_, a, z) = self.terms[t];
                for &(v, p) in &self.powers[a as usize..z as usize] { gx[v] += g * p * e.slope[v][(p < 0.0) as usize]; gy[v] += g * p * e.scale[v]; }
            }
            for p in f.planes.iter().flatten() {
                let g = w[i] * p.c * if p.power == 2 { 2.0 * e.inner[i] } else { 1.0 };
                i += 1;
                if g == 0.0 { continue; }
                for &(v, ey, k) in &p.parts { if ey { gy[v] += g * k * e.ey[v]; } else { gx[v] += g * k; } }
            }
        }
        (gx, gy)
    }
}

/// A sum of products, each at most the build's: what is not surely above 0 is left out.
#[derive(Clone, Default)]
struct Poly {
    terms: Vec<Term>,
    /// Its square is the sum of its terms' squares (hypot).
    apart: bool,
}

impl Num for Poly {
    fn plus(&self, o: &Poly) -> Poly { Poly { terms: [&self.terms[..], &o.terms[..]].concat(), apart: self.apart } }
    fn times(&self, o: &Poly) -> Poly { Poly { terms: self.terms.iter().flat_map(|a| o.terms.iter().map(move |b| times(a, b))).collect(), apart: false } }
    fn shift(&self, c: f64) -> Poly { self.plus(&Poly { terms: if c > 0.0 { vec![Term { c, e: vec![] }] } else { vec![] }, apart: false }) }
    fn scale(&self, c: f64) -> Poly { Poly { terms: if c > 0.0 { self.terms.iter().map(|t| Term { c: t.c * c, ..t.clone() }).collect() } else { vec![] }, ..*self } }
    fn over(&self, c: f64) -> Poly { self.scale(1.0 / c) }
    fn square(&self) -> Poly { if self.apart { Poly { terms: self.terms.iter().map(|t| times(t, t)).collect(), apart: false } } else { self.times(self) } }
}

struct Ctx<'a> { b: &'a Bounder, raw: &'a [TargetBox; SCORED], tb: &'a [TargetBox; SCORED], bx: &'a BoxIn, vars: Vec<Var> }

fn times(a: &Term, b: &Term) -> Term {
    let mut e = a.e.clone();
    for &(v, x) in &b.e {
        match e.iter_mut().find(|y| y.0 == v) { Some(y) => y.1 += x, None => e.push((v, x)) }
    }
    Term { c: a.c * b.c, e }
}

impl Ctx<'_> {
    /// Slot `t`'s value from `start`: a constant times a variable, at most (`up`: at least) the value of every build.
    fn value(&mut self, t: usize, start: Iv, up: bool) -> Option<Term> {
        let end = |x: Iv| if up { x.hi } else { x.lo };
        let r = &self.raw[t];
        let kinds: Vec<MappingType> = self.b.eval.mappings.iter().filter(|m| m.target == t).map(|m| m.kind).collect();
        // An absolute curve replaces every earlier start: the value is the curve's times the factors.
        let absolute = kinds.len() == 1 && kinds[0] == MappingType::Absolute;
        let base = if absolute { Iv::point(1.0) } else { match (r.initial, r.forced) { (Some(v), true) => v, (Some(v), false) => v.hull(start), _ => start }.add(r.addend) };
        let maps = absolute && r.addend == Iv::point(0.0) || kinds.iter().all(|&k| k == MappingType::DeltaThenScale);
        if !(maps && base.lo > 0.0 && base.hi.is_finite() && self.tb[t].mult_a.lo > -1.0 && self.tb[t].mult_a.hi.is_finite() && r.mult_c.lo > 0.0 && r.mult_c.hi.is_finite()) {
            let c = end(fold_box(&self.tb[t], start));
            return (c > 0.0 && c.is_finite()).then(|| Term { c, e: vec![] });
        }
        let v = self.vars.iter().position(|v| v.slot == t && v.one_plus.is_none()).unwrap_or_else(|| { self.vars.push(Var { slot: t, one_plus: None, curve: None }); self.vars.len() - 1 });
        Some(Term { c: end(base), e: vec![(v, 1.0)] })
    }

    fn poly(&mut self, e: &BExpr, up: bool) -> Option<Vec<Term>> {
        let whole = |s: &Self| {
            let x = e.eval(s.tb, s.bx.profile, s.bx.refs.as_ref());
            let c = x.iv.map(|x| if up { x.hi } else { x.lo })?;
            (!x.nan && !x.undef && c > 0.0 && c.is_finite()).then(|| vec![Term { c, e: vec![] }])
        };
        let one = |x: Vec<Term>| if x.len() == 1 { x.into_iter().next() } else { None };
        match e {
            BExpr::Value { slot, layer: None, fallback, .. } if matches!(**fallback, BExpr::Mul(..)) && self.raw[*slot].initial.is_none() && self.raw[*slot].addend == Iv::point(0.0)
                && self.b.eval.mappings.iter().all(|m| m.target != *slot || m.kind == MappingType::DeltaThenScale) => {
                // Only factors write it, so it is its start times them. As a range, the start (breathing sway: another scored
                // value) would be at its best whatever its parts are.
                let f = self.value(*slot, Iv::point(1.0), up)?;
                Some(self.poly(fallback, up)?.iter().map(|t| times(t, &f)).collect())
            }
            BExpr::Value { slot, layer, fallback, .. } => {
                let f = fallback.eval(self.tb, self.bx.profile, self.bx.refs.as_ref());
                let Some(start) = f.iv.filter(|x| !f.nan && !f.undef && x.lo > 0.0) else { return whole(self) };
                let mut t = self.value(*slot, start, up)?;
                if let Some(l) = layer { t = times(&t, &self.value(*l, Iv::point(1.0), up)?); if self.raw[*l].initial.is_some() || self.raw[*l].addend != Iv::point(0.0) { return whole(self); } }
                Some(vec![t])
            }
            BExpr::Add(a, c) if up => {
                // 1 + v with v linear in its Mult_A sum: concave in it, so its tangent is an upper bound.
                let (BExpr::Const(k), BExpr::Value { slot, layer: None, fallback, .. }) = (&**a, &**c) else { return whole(self) };
                let (f, r, k) = (fallback.eval(self.tb, self.bx.profile, self.bx.refs.as_ref()), &self.raw[*slot], k.iv?);
                let Some(s) = f.iv.filter(|_| !f.nan && !f.undef) else { return whole(self) };
                let m = r.mult_c;
                let maps: Vec<_> = self.b.eval.mappings.iter().filter(|x| x.target == *slot).collect();
                let ma = r.mult_a;
                if r.initial.is_some() || ma.hi - ma.lo > 1e-9 || m.hi - m.lo > 1e-9 || maps.len() > 1 || maps.iter().any(|x| x.kind != MappingType::Delta) { return whole(self); }
                let f = (1.0 + ma.lo) * m.lo;
                let known = self.vars.iter().position(|v| v.slot == *slot && v.one_plus.is_some());
                let var = if let Some(v) = known { v } else {
                    let curve = maps.first().map(|x| {
                        let ((lo, hi), at) = (self.bx.mains[x.main], self.b.eval.main_bases[x.main] as i64 - x.lo);
                        (x.main, (at + lo..=at + hi).map(|i| f * x.table[i as usize]).collect::<Vec<f64>>())
                    });
                    let k0 = k.hi + s.hi * f + 1e-9;
                    let least = curve.as_ref().map_or(0.0, |c| c.1.iter().copied().fold(f64::INFINITY, f64::min));
                    if !(f > 0.0 && k0 + f * r.addend.lo + least > 0.0) { return whole(self); }
                    self.vars.push(Var { slot: *slot, one_plus: Some((k0, f)), curve });
                    self.vars.len() - 1
                };
                Some(vec![Term { c: 1.0, e: vec![(var, 1.0)] }])
            }
            BExpr::Add(a, c) => { let mut x = self.poly(a, up)?; x.extend(self.poly(c, up)?); Some(x) }
            BExpr::Mul(a, c) => {
                let (x, y) = (self.poly(a, up)?, self.poly(c, up)?);
                Some(x.iter().flat_map(|a| y.iter().map(move |c| times(a, c))).collect())
            }
            BExpr::Div(a, c) => {
                let (x, d) = (self.poly(a, up)?, one(self.poly(c, !up)?)?);
                let inv = Term { c: 1.0 / d.c, e: d.e.iter().map(|&(v, x)| (v, -x)).collect() };
                Some(x.iter().map(|a| times(a, &inv)).collect())
            }
            BExpr::Fround(a) => self.poly(a, up),
            BExpr::Ratio(a, Some(d)) if *d > 0.0 => Some(self.poly(a, up)?.into_iter().map(|t| Term { c: t.c / d, ..t }).collect()),
            _ => whole(self),
        }
    }

    /// The loss over the cap, as a sum of products that is at most every build's; how many of its first terms are the squared
    /// pattern, that pattern as a group, and its rounding allowance, √w·e at the cap.
    fn loss(&mut self, p: &Prepared, cap: f64) -> Option<(Vec<Term>, usize, Option<Group>, f64)> {
        let ev = &self.b.eval;
        let s = &p.model.perceived;
        let trigger = ev.pattern_kind == "trigger" && p.model.pattern.chart == Some(true);
        // Every other pattern is hypot(H, V), as in `Evaluator::recoil_lower`.
        let chart = ev.pattern_kind == "chart";
        if !chart && ev.pattern_kind != "legacy" && ev.pattern_kind != "trigger" { return None; }
        let weights: Vec<(String, f64)> = ev.weights.iter().map(|(k, _)| (k.clone(), ev.weight(k))).collect();
        let reads = |key: &str| ev.weight(key) > 0.0;
        let mut k = 100.0 / (perceived_sum(&p.baseline, &ev.weights, s) * cap);
        let string = match &self.bx.timing { _ if !chart => 0.0, Timing::Known(t) => t.string_ms(), _ => ev.slowest_ms };
        let zero = Poly::default();
        let value = |c: &mut Self, t: usize| Poly { terms: c.value(t, ev.fallbacks[t], false).into_iter().collect(), apart: false };
        let ids = match self.bx.profile { Some(i) => i..i + 1, None => 0..ev.profiles.len() };
        let least = |c: &Self, t: usize| fold_box(&c.tb[t], ev.fallbacks[t]).lo;
        // Of the firing-animation rows still possible, the least of each number; an axis that has one below 0 counts nothing.
        let ks = &p.model.kick_score;
        let row = fold_box(&self.tb[FIRE_ANIM], ev.fallbacks[FIRE_ANIM]);
        let sets = ks.axes_in(row.lo, row.hi);
        let axis = |of: fn(&KickAxes) -> &KickPair| {
            let least = |f: fn(&KickPair) -> f64| sets.iter().map(|a| f(of(a))).fold(f64::INFINITY, f64::min);
            let x = [least(|a| a.random), least(|a| a.spring), least(|a| a.constant), least(|a| a.climb)];
            let [random, spring, constant, climb] = if x.iter().all(|x| *x >= 0.0 && x.is_finite()) { x } else { [0.0; 4] };
            KickPair { random, spring, constant, climb }
        };
        let axes = KickAxes { h: axis(|a| &a.h), v: axis(|a| &a.v) };
        let (mut pattern, mut slack) = (zero.clone(), 0.0);
        if reads("pattern") && s.pattern_scale != 0.0 {
            let (mut ah, mut av) = (1.0, 1.0);
            if chart || trigger {
                // The scorer rounds each chart point to 5 decimals (one sideways, two vertical), so its pattern P is at least
                // the linear one L minus e, and wp·P² + rest ≤ 1 gives wp·L² + rest ≤ (1 + √wp·e)².
                let side = if trigger { chart::TRIGGER_SIDEWAYS_WEIGHT } else { chart::SIDEWAYS_WEIGHT };
                let e = 0.5001e-5 * ids.clone().filter_map(|i| p.model.recoil_profiles.get(&ev.profiles[i])).map(|q| side * q.random[0] + 2.0 * q.random[1]).fold(0.0, f64::max);
                slack = (ev.weight("pattern") * k).sqrt() * e * formula::haste(string, s) / s.pattern_scale;
                k /= (1.0 + slack).powi(2);
                let least = |h: Iv, v: Iv| if trigger { ev.trigger_lower(p, h, v, self.bx.profile) } else { ev.chart_lower(p, h, v, &self.bx.timing, self.bx.profile) };
                let at = |h: f64, v: f64| (least(Iv::point(h), Iv::point(v)) - e).max(0.0) / 1e3;
                (ah, av) = (at(1e3, 0.0), at(0.0, 1e3));
            }
            pattern = value(self, H).scale(ah).plus(&value(self, V).scale(av));
            pattern.apart = !chart && !trigger;
            if chart && [KICK_SPRING, GK_V, GKK_V].iter().all(|&t| least(self, t) >= 0.0) {
                let [spring, a, b] = [KICK_SPRING, GK_V, GKK_V].map(|t| value(self, t));
                pattern = pattern.plus(&formula::steady_climb(&axes, p.model.kick_score.reference, &spring, [&a, &b]));
            }
        }
        let mut shake2 = zero.clone();
        if reads("camera") {
            let amp = |i: usize| ids.clone().map(|j| p.model.recoil_profiles.get(&ev.profiles[j]).map_or(0.0, |r| r.shake[i].abs())).reduce(f64::min).unwrap_or(0.0);
            let amp = (s.shake_form != "multiplier").then(|| [amp(0), amp(1)]);
            shake2 = formula::shake2(amp, &value(self, V_SHAKE), &value(self, H_SHAKE));
        }
        let mut kick = zero.clone();
        // A factor that may be below 0 could turn its product either way.
        if reads("kick") && [KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V].iter().all(|&t| least(self, t) >= 0.0) {
            let [random, spring, a, b, c, d] = [KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V].map(|t| value(self, t));
            kick = formula::kick(&axes, ks.reference, &random, &spring, [&a, &b, &c, &d]);
        }
        let parts = pattern.over(s.pattern_scale).scale(formula::haste(string, s)).terms;
        let squared = if pattern.apart { 0 } else { parts.len().pow(2) };
        let group = (squared > 0).then(|| (ev.weight("pattern") * k, 2, parts.into_iter().map(|t| (t.c, t.e.into_iter().map(|x| x.0).collect())).collect()));
        let all = formula::felt(zero, &pattern, &shake2, &kick, string, &weights, s).scale(k).terms;
        (!all.is_empty()).then_some((all, squared, group, slack))
    }
}

/// `sure`: its host is mounted in every completion.
struct Slot { decision: usize, sure: bool, optional: bool, open: bool, items: Vec<(usize, Option<usize>)> }

/// Is choice `c` (below 64) of group `g` ruled out?
pub fn banned(ban: &[u64], g: usize, c: usize) -> bool { c < 64 && ban[g] >> c & 1 == 1 }

fn tree(q: &Priced, ban: &[u64], must: &[bool], b: &Bounder, s: &mut Session, g: usize, depth: usize, sure: bool, out: &mut Vec<Vec<Slot>>) -> usize {
    let me = out.len();
    out.push(Vec::new());
    if depth > 16 { return me; }
    for (decision, list) in &b.slots[g] {
        let open = decision.is_some_and(|d| s.assignment[d] == UNDECIDED);
        let (mut items, mut definite) = (Vec::new(), false);
        for &n in list {
            let (lo, hi) = s.atom_bounds(b.nodes[n].active);
            if hi != 1 || open && !q.stock[n] && banned(ban, decision.unwrap(), q.choice[n]) { continue; }
            definite |= lo == 1;
            let child = b.nodes[n].child.map(|c| tree(q, ban, must, b, s, c, depth + 1, sure && lo == 1, out));
            items.push((n, child));
        }
        if !items.is_empty() { out[me].push(Slot { decision: decision.unwrap_or(usize::MAX), sure, optional: if open { !must[decision.unwrap()] } else { !definite }, open, items }); }
    }
    me
}

/// `whole`'s tables per host's group: of its first slots together, and of each slot.
struct Tables { firsts: Vec<Vec<usize>>, slots: Vec<Vec<usize>> }

/// Of two parts that share the levels, the least sum. A table never rises, so with nothing beside it it stays.
fn join(w: &mut Vec<f64>, size: usize, x: usize, y: usize) -> usize {
    if x == 0 || y == 0 { return x + y; }
    let at = w.len();
    w.resize(at + size, f64::INFINITY);
    let (w, out) = w.split_at_mut(at);
    let y = &w[y..y + size];
    for (k, &x) in w[x..x + size].iter().enumerate() {
        if x == f64::INFINITY { continue; }
        for (o, y) in out[k..].iter_mut().zip(y) { let s = x + y; if s < *o { *o = s; } }
    }
    at
}

/// Of an item with `l` levels, what it carries included.
fn with(w: &[f64], firsts: &[Vec<usize>], (v, c): (f64, usize), child: Option<usize>, l: usize) -> f64 {
    if l < c { f64::INFINITY } else { v + child.map_or(0.0, |g| w[firsts[g].last().unwrap() + l - c]) }
}

fn end(a: f64, lo: f64, hi: f64) -> f64 { if a >= 0.0 { lo } else { hi } }
fn score(x: &Part, a: &[f64; NF]) -> f64 { x.iter().filter(|q| a[q.0] != 0.0).map(|&(i, lo, hi)| a[i] * end(a[i], lo, hi)).sum() }
fn take(x: &Part, a: &[f64; NF], z: &mut [f64; NF]) { for &(i, lo, hi) in x { z[i] += end(a[i], lo, hi); } }

impl Priced {
    pub fn new(p: &Prepared, b: &Bounder, legality: &Legality) -> Priced {
        let costs: std::collections::HashMap<(&str, &str), f64> = legality.groups.iter().flat_map(|g| g.choices.iter().map(move |c| ((g.path.as_str(), c.item.as_str()), c.cost))).collect();
        // Prices are whole numbers (`Levels`); any other leaves no step.
        let whole = costs.values().all(|c| *c >= 0.0 && c.fract() == 0.0);
        let gcd = |mut a: u64, mut b: u64| { while b > 0 { (a, b) = (b, a % b); } a };
        let step = if whole { costs.values().fold(0, |s, &c| gcd(s, c as u64)) as f64 } else { 0.0 };
        let (fixed, controls) = b.priced.get_or_init(|| (b.nodes.iter().map(|n| part(&n.fixed)).collect(),
            b.nodes.iter().map(|n| n.controls.iter().map(|c| corners(c.distinct.iter().map(|&k| (c.grid[k], part(&c.points[k]))).collect())).collect()).collect())).clone();
        Priced {
            step,
            unit: step,
            lean: Vec::new(),
            room: 0.0,
            sliders: Vec::new(),
            held: Vec::new(),
            warm: Default::default(),
            fixed,
            controls,
            cost: p.model.mounts.nodes.iter().map(|n| if matches!(n.default_mounted, crate::model::Ref::Const(v) if v == 0.0) { costs.get(&(n.path.as_str(), n.item.as_str())).copied().unwrap_or(0.0) } else { 0.0 }).collect(),
            choice: p.model.mounts.nodes.iter().map(|n| legality.groups.iter().find(|g| g.path == n.path).and_then(|g| g.choices.iter().position(|c| c.item == n.item)).map_or(0, |c| c + 1)).collect(),
            stock: p.model.mounts.nodes.iter().map(|n| !matches!(n.default_mounted, crate::model::Ref::Const(v) if v == 0.0)).collect(),
            weapon: part(&b.weapon),
            lasers: b.nodes.iter().map(|n| n.fixed.lasers.map(|l| l.1)).collect(),
            targets: b.eval.mappings.iter().map(|m| m.target).collect(),
            logs: b.eval.mappings.iter().map(|m| m.table.iter().map(|x| x.ln()).collect()).collect(),
        }
    }

    /// A value of the term that no kept build is below: each factor at its least, or its greatest under a negative power.
    fn least_term(&self, t: &Term, vars: &[Var], tb: &[TargetBox; SCORED], bx: &BoxIn) -> f64 {
        let ends = |y: &[f64]| y.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |r, &y| (r.0.min(y), r.1.max(y)));
        t.e.iter().fold(t.c * (1.0 - 1e-9), |at, &(v, power)| {
            let (x, raw) = (&vars[v], &bx.targets[vars[v].slot]);
            let (lo, hi) = if let Some((k0, f)) = x.one_plus {
                let c = x.curve.as_ref().map_or((0.0, 0.0), |c| ends(&c.1));
                (k0 + f * raw.addend.lo + c.0, k0 + f * raw.addend.hi + c.1)
            } else {
                let a = tb[x.slot].mult_a;
                self.logs.iter().zip(&self.targets).filter(|m| *m.1 == x.slot)
                    .fold(((1.0 + a.lo) * raw.mult_c.lo, (1.0 + a.hi) * raw.mult_c.hi), |r, m| { let c = ends(m.0); (r.0 * c.0.exp(), r.1 * c.1.exp()) })
            };
            at * if power > 0.0 { lo.max(0.0) } else { hi }.powf(power)
        })
    }

    /// What a node's laser adds to main `k` over the sure one, when more of the main is wanted (`a`: the prices).
    fn laser(&self, n: usize, k: usize, a: &[f64; NF], sure: &[(i64, i64); MAX_MAINS]) -> f64 {
        if a[LASER + k] < 0.0 { (self.lasers[n][k] - sure[k].0).max(0) as f64 } else { 0.0 }
    }

    /// A node's own least value: its fixed part, its best slider positions and its laser.
    fn own(&self, n: usize, a: &[f64; NF], sure: &[(i64, i64); MAX_MAINS]) -> f64 {
        score(&self.fixed[n], a) + self.controls[n].iter().map(|c| c.iter().map(|x| score(&x.1, a)).fold(f64::INFINITY, f64::min)).sum::<f64>()
            + (0..MAX_MAINS).map(|k| a[LASER + k] * self.laser(n, k, a, sure)).sum::<f64>()
    }

    fn item(&self, n: usize, child: Option<usize>, open: bool, a: &[f64; NF], t: &[Vec<Slot>], memo: &mut Memo, sure: &[(i64, i64); MAX_MAINS]) -> f64 {
        if memo.all[n].is_nan() {
            memo.own[n] = self.own(n, a, sure);
            memo.all[n] = memo.own[n] + if open { a[COST] * self.cost[n] } else { 0.0 }
                + child.map_or(0.0, |c| self.least(c, a, t, memo, None, sure));
        }
        memo.all[n]
    }

    fn least(&self, g: usize, a: &[f64; NF], t: &[Vec<Slot>], memo: &mut Memo, mut z: Option<(&mut [f64; NF], &mut Picks)>, sure: &[(i64, i64); MAX_MAINS]) -> f64 {
        let mut sum = 0.0;
        for s in &t[g] {
            let mut best = if s.optional { (0.0, None) } else { (f64::INFINITY, None) };
            for &(n, child) in &s.items {
                let x = self.item(n, child, s.open, a, t, memo, sure);
                if x < best.0 { best = (x, Some((n, child))); }
            }
            sum += best.0;
            if let (Some((z, picks)), Some((n, child))) = (&mut z, best.1) {
                self.pick(s, n, a, z, picks, sure);
                if let Some(c) = child { self.least(c, a, t, memo, Some((z, picks)), sure); }
            }
        }
        sum
    }

    /// Add node `n` of slot `s` at its best sliders to a mix's choices.
    fn pick(&self, s: &Slot, n: usize, a: &[f64; NF], z: &mut [f64; NF], picks: &mut Picks, sure: &[(i64, i64); MAX_MAINS]) {
        if s.open { picks.0.push((s.decision, self.choice[n])); }
        take(&self.fixed[n], a, z);
        for k in 0..MAX_MAINS { z[LASER + k] += self.laser(n, k, a, sure); }
        if s.open { z[COST] += self.cost[n]; }
        for (i, c) in self.controls[n].iter().enumerate() {
            if let Some((at, x)) = c.iter().min_by(|x, y| score(&x.1, a).total_cmp(&score(&y.1, a))) {
                take(x, a, z);
                picks.1.push((n, i, *at));
            }
        }
    }

    /// The least total over whole choices that `most` price levels pay for, those choices, and per open choice the least total
    /// with it held. A price per point instead buys shares of parts: the M16A4 in Detonation took 80,000 nodes at 600 points
    /// and 16,000 at 1,000.
    fn whole(&self, t: &[Vec<Slot>], a: &[f64; NF], memo: &mut Memo, sure: &[(i64, i64); MAX_MAINS], most: usize) -> (f64, [f64; NF], Picks, Tables) {
        let size = most + 1;
        // Tables by levels spent at most, all in one buffer, each named by where it starts; the first is all 0.
        let mut w = std::mem::take(&mut memo.tables);
        w.clear();
        w.resize(size, 0.0);
        let part = |s: &Slot, n: usize| self.priced_part(s, n, a, &memo.own);
        // Per host's group: the tables of its first slots, and of each slot.
        let mut firsts: Vec<Vec<usize>> = vec![Vec::new(); t.len()];
        let mut slots: Vec<Vec<usize>> = vec![Vec::new(); t.len()];
        // Hosts come before what they carry.
        for g in (0..t.len()).rev() {
            firsts[g].push(0);
            for s in &t[g] {
                let table = w.len();
                w.resize(table + size, if s.optional { 0.0 } else { f64::INFINITY });
                for &(n, child) in &s.items {
                    let own = part(s, n);
                    for l in own.1..size { w[table + l] = w[table + l].min(with(&w, &firsts, own, child, l)); }
                }
                let next = join(&mut w, size, *firsts[g].last().unwrap(), table);
                firsts[g].push(next);
                slots[g].push(table);
            }
        }
        let (mut z, mut picks) = ([0.0; NF], Picks::default());
        let total = w[firsts[0].last().unwrap() + most];
        let mut todo = if total.is_finite() { vec![(0, most)] } else { Vec::new() };
        while let Some((g, mut l)) = todo.pop() {
            for (i, s) in t[g].iter().enumerate().rev() {
                let (before, table) = (firsts[g][i], slots[g][i]);
                let k = (0..=l).min_by(|&x, &y| (w[before + x] + w[table + l - x]).total_cmp(&(w[before + y] + w[table + l - y]))).unwrap();
                let spent = l - k;
                l = k;
                let mut best = if s.optional { (0.0, None) } else { (f64::INFINITY, None) };
                for &(n, child) in &s.items {
                    let own = part(s, n);
                    let x = with(&w, &firsts, own, child, spent);
                    if x < best.0 { best = (x, Some((n, child, own.1))); }
                }
                if let Some((n, child, c)) = best.1 {
                    self.pick(s, n, a, &mut z, &mut picks, sure);
                    if let Some(child) = child { todo.push((child, spent - c)); }
                }
            }
        }
        memo.tables = w;
        (total, z, picks, Tables { firsts, slots })
    }

    /// A part's own value with its price, and its levels.
    fn priced_part(&self, s: &Slot, n: usize, a: &[f64; NF], own: &[f64]) -> (f64, usize) {
        if !s.open { return (own[n], 0); }
        let levels = self.cost[n] / self.unit;
        // Rounded down, so the levels of an affordable build never add up to more than there are.
        let levels = if self.unit == self.step { levels.round() } else { (levels - 1e-9).max(0.0).floor() };
        (own[n] + a[COST] * self.cost[n], levels as usize)
    }

    /// After `whole`: per open choice the least total with it held.
    fn held_totals(&self, t: &[Vec<Slot>], a: &[f64; NF], memo: &mut Memo, most: usize, total: f64, Tables { firsts, slots }: &Tables) -> Vec<(usize, usize, f64)> {
        let size = most + 1;
        let mut w = std::mem::take(&mut memo.tables);
        let part = |s: &Slot, n: usize| self.priced_part(s, n, a, &memo.own);
        let mut held = Vec::new();
        // Per group: the least total of all that is not below it.
        let mut outside: Vec<Option<usize>> = vec![None; t.len()];
        if total.is_finite() { outside[0] = Some(0); }
        for g in 0..t.len() {
            let Some(mut left) = outside[g] else { continue };
            let mut after = vec![0];
            for &table in slots[g].iter().skip(1).rev() { let next = join(&mut w, size, *after.last().unwrap(), table); after.push(next); }
            for (s, &table) in t[g].iter().zip(&slots[g]) {
                let rest = join(&mut w, size, left, after.pop().unwrap());
                if s.open { held.push((s.decision, 0, if s.sure { w[rest + most] } else { total })); }
                for &(n, child) in &s.items {
                    let own = part(s, n);
                    if s.open {
                        let x = (own.1..size).map(|l| w[rest + most - l] + with(&w, firsts, own, child, l)).fold(f64::INFINITY, f64::min);
                        held.push((s.decision, self.choice[n], x));
                        if self.stock[n] { held.push((s.decision, 0, x)); }
                    }
                    if let Some(child) = child {
                        outside[child] = Some(w.len());
                        for l in 0..size { w.push(if l < own.1 { f64::INFINITY } else { w[rest + l - own.1] + own.0 }); }
                    }
                }
                left = join(&mut w, size, left, table);
            }
        }
        memo.tables = w;
        held
    }

    /// `refutes` for a node whose sliders the mix sets at several positions at once: each such slider's range is cut there and
    /// both parts are tested, until none is left (true), `near` takes a mix (false), or `tests` are spent (None). The
    /// tuning takes one slider at a time and spent over 3 million bounds on one K416 layout at the edge of its limits.
    pub fn split(&mut self, p: &Prepared, b: &Bounder, s: &mut Session, selected: f64, ask: Ask, ban: &[u64], tests: u64, over: &dyn Fn() -> bool, near: &mut dyn FnMut(&[(usize, usize, f64, f64)]) -> bool) -> Option<bool> {
        let mut kept: Vec<(usize, usize, Vec<(f64, Part)>)> = Vec::new();
        let mut open: Vec<Vec<(usize, usize, f64, f64)>> = vec![Vec::new()];
        let mut out = Some(true);
        for tried in 0.. {
            let Some(spans) = open.pop() else { break };
            if tried == tests || over() { out = None; break; }
            for (n, i, x) in kept.drain(..) { self.controls[n][i] = x; }
            self.held.clear();
            for &(n, i, lo, hi) in &spans {
                let c = &b.nodes[n].controls[i];
                let left: Vec<usize> = c.distinct.iter().copied().filter(|&k| (lo..=hi).contains(&c.grid[k])).collect();
                let hull = left.iter().skip(1).fold(c.points[left[0]], |h, &k| h.hull(&c.points[k]));
                self.held.push((n, i, hull));
                kept.push((n, i, std::mem::replace(&mut self.controls[n][i], corners(left.iter().map(|&k| (c.grid[k], part(&c.points[k]))).collect()))));
            }
            match self.refutes(p, b, s, selected, ask, &mut ban.to_vec(), SPLIT) {
                Some(true) => continue,
                None => { out = None; break; }
                Some(false) => {}
            }
            // Per slider of the mix its average, and how many positions its picks lie apart.
            let mut at: Vec<(usize, usize, f64, f64, f64, f64)> = Vec::new();
            for &(n, i, x, share) in &self.sliders {
                if let Some(a) = at.iter_mut().find(|a| (a.0, a.1) == (n, i)) {
                    (a.2, a.3, a.4, a.5) = (a.2 + x * share, a.3 + share, a.4.min(x), a.5.max(x));
                } else { at.push((n, i, x * share, share, x, x)); }
            }
            // The positions of a slider still open, by grid value.
            let line = |n: usize, i: usize| {
                let (lo, hi) = spans.iter().find(|x| (x.0, x.1) == (n, i)).map_or((f64::NEG_INFINITY, f64::INFINITY), |x| (x.2, x.3));
                let c = &b.nodes[n].controls[i];
                let mut l: Vec<f64> = c.distinct.iter().map(|&k| c.grid[k]).filter(|g| (lo..=hi).contains(g)).collect();
                l.sort_by(f64::total_cmp);
                l
            };
            let apart = |a: &(usize, usize, f64, f64, f64, f64)| line(a.0, a.1).iter().filter(|&&g| g > a.4 && g <= a.5).count();
            let widest = at.iter().map(|a| (apart(a), a)).max_by_key(|x| x.0);
            if tried == 0 || widest.is_none_or(|w| w.0 <= 2) {
                if near(&self.sliders) { out = Some(false); break; }
            }
            // Where the mix agrees with itself, the slider with the most positions left.
            let cut = widest.filter(|w| w.0 > 0).map(|w| w.1).or_else(|| at.iter().max_by_key(|a| line(a.0, a.1).len()));
            let Some(&(n, i, sum, share, ..)) = cut else { out = None; break };
            let l = line(n, i);
            if l.len() < 2 { out = None; break; }
            let k = l.partition_point(|&g| g <= sum / share).clamp(1, l.len() - 1);
            for (lo, hi) in [(l[0], l[k - 1]), (l[k], l[l.len() - 1])] {
                let mut next: Vec<_> = spans.iter().copied().filter(|x| (x.0, x.1) != (n, i)).collect();
                next.push((n, i, lo, hi));
                open.push(next);
            }
        }
        for (n, i, x) in kept.drain(..) { self.controls[n][i] = x; }
        self.held.clear();
        if open.is_empty() || out != Some(true) { out } else { None }
    }

    /// Is no build that meets `ask` left below this node? None: the test does not apply.
    /// `ban`: per group, the choices already ruled out as bits; those ruled out here are added.
    pub fn refutes(&mut self, p: &Prepared, b: &Bounder, s: &mut Session, selected: f64, ask: Ask, ban: &mut [u64], effort: Effort) -> Option<bool> {
        let (most, gap, rounds) = effort;
        let (mut acc, timing, items) = b.open_part(p, s, selected)?;
        for &n in &items { for (i, c) in b.nodes[n].controls.iter().enumerate() {
            acc = acc.plus(self.held.iter().find(|h| (h.0, h.1) == (n, i)).map_or(&c.hull, |h| &h.2));
        } }
        let bx = acc.to_box(&b.weapon, timing, b.mains);
        let ev = &b.eval;
        let mut tb = ev.mapped(&bx)?;
        if matches!(bx.timing, Timing::Infeasible) || !ev.narrow(&mut tb, &bx) { return Some(true); }
        // `narrow` cuts Mult_A ranges only: kept builds lie inside, and only they matter.
        let mut c = Ctx { b, raw: &bx.targets, tb: &tb, bx: &bx, vars: Vec::new() };
        // Families: one inequality each, as the terms of its log form; `rest`: the terms its flat forms share with it.
        let mut fams: Vec<(Vec<Term>, usize, Option<Group>)> = Vec::new();
        let mut slack = 0.0;
        // The traded stat's family and the range its share of the limit lies in.
        let trade = ev.best_so_far.as_ref().filter(|b| b.loss_floor.is_some() && ask.own.is_none());
        let mut traded: Option<(usize, f64, f64)> = None;
        if let Some(cap) = ask.cap {
            let (all, from, group, allowance) = c.loss(p, cap)?;
            slack = allowance;
            fams.push((all, from, group));
        }
        let goal = ask.key.and_then(|key| ev.goal_expr().map(|(e, higher)| (e, if higher { -key } else { key }, higher)));
        let limits = ev.stat_bounds.iter().enumerate().map(|(i, (e, _, minimum))| (e, ask.own.map_or_else(|| ev.limit_at(i), |t| t[i]), *minimum));
        for (i, (e, limit, minimum)) in limits.chain(goal).enumerate() {
            let (e, limit) = if let BExpr::Floor(a) = e { (&**a, limit + if minimum { 0.0 } else { 1.0 }) } else { (e, limit) };
            if !(limit > 0.0) { continue; }
            let Some(x) = c.poly(e, minimum) else { continue };
            if minimum {
                if let [t] = &x[..] { fams.push((vec![Term { c: limit / t.c, e: t.e.iter().map(|&(v, x)| (v, -x)).collect() }], 0, None)); }
            } else {
                let (plain, rest): (Vec<Term>, Vec<Term>) = x.into_iter().map(|t| Term { c: t.c / limit, ..t }).partition(|t| !t.e.is_empty() && t.e.iter().all(|e| e.1 == 1.0));
                let group = (!plain.is_empty()).then(|| (1.0, 1, plain.iter().map(|t| (t.c, t.e.iter().map(|e| e.0).collect())).collect()));
                let from = plain.len();
                if trade.is_some_and(|t| t.stat == i) {
                    let mut least = e.eval(&tb, bx.profile, bx.refs.as_ref()).iv.map_or(0.0, |x| x.lo) / limit;
                    // No range from the stat itself (barrel 13020000512, G3 and PTR-32: one over a speed that may be 0): the terms' own.
                    if !(least > 0.0) { least = plain.iter().chain(&rest).map(|t| self.least_term(t, &c.vars, &tb, &bx)).sum(); }
                    if least > 0.0 { traded = Some((fams.len(), limit, least.min(1.0))); }
                }
                fams.push((plain.into_iter().chain(rest).collect(), from, group));
            }
        }
        let vars = c.vars;
        let nv = vars.len();
        let forms = |f: usize| { let at = fams[..f].iter().map(|f| if f.2.is_some() { 3 } else { 1 }).sum::<usize>(); at..at + if fams[f].2.is_some() { 3 } else { 1 } };
        let own = fams.iter().map(|f| if f.2.is_some() { 3 } else { 1 }).sum::<usize>() + 1;
        // Percent for percent: ½·ln(loss) + ln(stat) ≤ ln(goal), as sums of one form of each (`c0 + a·first + b·second`).
        let mut sums: Vec<(usize, f64, usize, f64, f64)> = Vec::new();
        if let (Some(t), Some(cap), Some((f, limit, least))) = (trade, ask.cap, traded) {
            // ln(x) on [low, 1] is at least its chord, slope · (x − 1).
            let chord = |low: f64| if low < 1.0 - 1e-9 { -low.ln() / (1.0 - low) } else { 1.0 };
            let low = (t.loss_floor.unwrap() / cap).min(1.0);
            // The recoil family over-counts the pattern's rounding by at most this factor for losses from the floor up.
            let over = ((1.0 + slack / low.sqrt()) / (1.0 + slack)).powi(2);
            let c0 = 0.5 * cap.ln() + limit.ln() - t.goal().ln();
            for (i, q) in forms(0).enumerate() { for (j, r) in forms(f).enumerate() {
                let (a, ca) = if i == 0 { (0.5, -0.5 * over.ln()) } else { let k = 0.5 * chord(low); (k / over, k * (1.0 / over - 1.0)) };
                let b = if j == 0 { 1.0 } else { chord(least) };
                sums.push((q, a, r, b, c0 + ca));
            } }
        }
        let nf = own + sums.len();
        // Few price levels: only whole choices within the budget are mixed (`whole`), so it needs no price.
        let spend = b.spend();
        let levels = (spend - selected) / self.step;
        let paid = self.step > 0.0 && levels < WHOLE_LEVELS;
        // What is left of a level buys nothing.
        let levels = if paid { (levels + 1e-9).max(0.0) as usize } else { ROUGH_LEVELS };
        let rough = !paid && spend - selected >= 1.0;
        self.unit = if rough { (spend - selected) / ROUGH_LEVELS as f64 } else { self.step };
        // What a dearer mix is further from its goal by, in ln, and that per point: convex, as the goal falls by a line
        // (`BestSoFar::line`). It goes on straight where hardly any goal is left.
        let dearer = |cost: f64| -> (f64, f64) {
            let Some((t, (from, slope))) = trade.and_then(|t| Some((t, t.line?))) else { return (0.0, 0.0) };
            let (goal, slope) = (t.goal(), slope / t.precision);
            let x = goal - slope * (selected + cost - from).max(0.0);
            let least = 0.01 * goal;
            let ln = |x: f64| -(x / goal).ln();
            if x >= goal { (0.0, 0.0) } else if x >= least { (ln(x), slope / x) } else { (ln(least) + (least - x) / least, slope / least) }
        };
        let full = |mut e: Eval, cost: f64| { if paid { e.value[own - 1] = -1e6; } let far = dearer(cost).0; for (n, &(q, a, r, b, c0)) in sums.iter().enumerate() { e.value[own + n] = c0 + far + a * e.value[q] + b * e.value[r]; } e };
        // The sums' weights as weights of their parts.
        let spread = |mut w: [f64; MF]| { for (n, &(q, a, r, b, _)) in sums.iter().enumerate() { let x = w[own + n]; w[q] += a * x; w[r] += b * x; } w };
        let remaining = (spend - selected).max(1.0);
        // The price of a point.
        let money = |w: &[f64; MF], cost: f64| w[own - 1] / remaining + w[own..nf].iter().sum::<f64>() * dearer(cost).1;
        if nv > MV || nf > MF || fams.iter().map(|f| f.0.len()).sum::<usize>() > MT || bx.mains.len() > MAX_MAINS { return None; }
        // One sign per variable and inequality, or the chord or tangent would be on the wrong side.
        for f in &fams { for v in 0..nv {
            let e = || f.0.iter().flat_map(|t| t.e.iter().filter(|x| x.0 == v).map(|x| x.1));
            if e().any(|x| x > 0.0) && (vars[v].one_plus.is_some() || e().any(|x| x < 0.0)) { return None; }
        } }
        // Curves: (variable, main, value per main total from the box's least; its ln, but for `one_plus`).
        let mut curves: Vec<(usize, usize, Vec<f64>)> = Vec::new();
        for (j, m) in ev.mappings.iter().enumerate() {
            let Some(v) = vars.iter().position(|v| v.slot == m.target && v.one_plus.is_none()) else { continue };
            let (lo, hi) = bx.mains[m.main];
            let at = ev.main_bases[m.main] as i64 - m.lo;
            curves.push((v, m.main, self.logs[j][(at + lo) as usize..=(at + hi) as usize].to_vec()));
        }
        for (v, x) in vars.iter().enumerate() { if let Some((main, y)) = &x.curve { curves.push((v, *main, y.clone())); } }
        if curves.iter().any(|c| c.2.iter().any(|x| !x.is_finite())) { return None; }
        let lasers = b.weapon.plus(&acc).lasers;
        // Each variable's other factors as one, e^y with y their ln: its range.
        let other: Vec<(f64, f64)> = vars.iter().enumerate().map(|(v, x)| {
            let m = bx.targets[x.slot].mult_c;
            curves.iter().filter(|c| c.0 == v).fold((m.lo.max(1e-300), m.hi), |(l, h), c| (l * c.2.iter().copied().fold(f64::INFINITY, f64::min).exp(), h * c.2.iter().copied().fold(f64::NEG_INFINITY, f64::max).exp()))
        }).collect();
        // The mix of the choices so far, starting at the middle of the box.
        let mains = bx.mains.len();
        let mut at = Point::default();
        for (v, x) in vars.iter().enumerate() {
            let (r, m) = (if x.one_plus.is_some() { bx.targets[x.slot].addend } else { tb[x.slot].mult_a }, bx.targets[x.slot].mult_c);
            at.x[v] = 0.5 * (r.lo + r.hi);
            at.y[v] = if x.one_plus.is_none() && m.lo > 0.0 { 0.5 * (m.lo.ln() + m.hi.ln()) } else { 0.0 };
        }
        for k in 0..mains { at.total[k] = 0.5 * (bx.mains[k].0 + bx.mains[k].1) as f64; }
        let slots: Vec<(usize, bool)> = vars.iter().map(|v| (v.slot, v.one_plus.is_some())).collect();
        if self.warm.0 == slots {
            let middle = std::mem::replace(&mut at, self.warm.1);
            for (v, x) in vars.iter().enumerate() {
                let r = if x.one_plus.is_some() { bx.targets[x.slot].addend } else { tb[x.slot].mult_a };
                at.x[v] = at.x[v].clamp(r.lo, r.hi);
                if !at.y[v].is_finite() { at.y[v] = middle.y[v]; }
            }
        }
        let mut memo = Memo { own: vec![0.0; b.nodes.len()], all: vec![f64::NAN; b.nodes.len()], tables: Vec::new() };
        // Corners of each main's lower hull of its priced curves, and the segment a total lies in.
        let hulls: Vec<Hull> = bx.mains.iter().map(|m| Hull { at: (0..=(m.1 - m.0) as usize).collect(), flat: [true; 2] }).collect();
        // As three corners' shares of the value and of the slope. Rounded off around a corner: a mix that is best right at
        // one needs a slope between those of its two sides, and with either side's alone the prices stop improving.
        let segment = |hull: &Hull, k: usize, total: f64| -> [(usize, f64, f64); 3] {
            let h = &hull.at[..];
            if h.len() < 2 { return [(h[0], 1.0, 0.0), (h[0], 0.0, 0.0), (h[0], 0.0, 0.0)]; }
            let x = total - bx.mains[k].0 as f64;
            // At an end that goes on flat: past it the value stays, and around it the slope fades out.
            for (high, _) in hull.flat.iter().enumerate().filter(|f| *f.1) {
                let (c, l) = if high == 1 { (h[h.len() - 1], h[h.len() - 2]) } else { (h[0], h[1]) };
                let n = c.abs_diff(l) as f64;
                // `u`: how far past the end.
                let (sign, d) = (if high == 1 { 1.0 } else { -1.0 }, (0.5 * n).min(CORNER));
                let u = sign * (x - c as f64);
                if u >= d { return [(c, 1.0, 0.0), (c, 0.0, 0.0), (c, 0.0, 0.0)]; }
                if u > -d {
                    let (a, p) = ((u - (u + d).powi(2) / (4.0 * d)) / n, (1.0 - (u + d) / (2.0 * d)) / n);
                    return [(l, -a, -sign * p), (c, 1.0 + a, sign * p), (c, 0.0, 0.0)];
                }
            }
            let x = x.clamp(0.0, (bx.mains[k].1 - bx.mains[k].0) as f64);
            let j = h.partition_point(|&c| (c as f64) < x).clamp(1, h.len() - 1);
            let near = if x - h[j - 1] as f64 <= h[j] as f64 - x { j - 1 } else { j };
            if near > 0 && near + 1 < h.len() {
                let (l, c, r) = (h[near - 1], h[near], h[near + 1]);
                let (left, right) = ((c - l) as f64, (r - c) as f64);
                let (d, u) = ((0.5 * left.min(right)).min(CORNER), x - c as f64);
                if u.abs() < d {
                    let (q, p) = ((u + d).powi(2) / (4.0 * d), (u + d) / (2.0 * d));
                    let (a, b) = ((u - q) / left, q / right);
                    return [(l, -a, (p - 1.0) / left), (c, 1.0 + a - b, (1.0 - p) / left - p / right), (r, b, p / right)];
                }
            }
            let (i, j) = (h[j - 1], h[j]);
            let n = (j - i) as f64;
            let t = (x - i as f64) / n;
            [(i, 1.0 - t, -1.0 / n), (j, t, 1.0 / n), (j, 0.0, 0.0)]
        };
        // Laser points of a mix that count: the parts' own, up to the strongest one still possible; rounded off around it,
        // like a corner. Also the share of their price that the parts pay.
        let count = |k: usize, points: f64| -> (f64, f64) {
            let cap = (lasers[k].1 - lasers[k].0) as f64;
            let (d, u) = (0.25 * cap, points - cap);
            if u >= d { (cap, 0.0) } else if u > -d { (cap + u - (u + d).powi(2) / (4.0 * d), 1.0 - (u + d) / (2.0 * d)) } else { (points, 1.0) }
        };
        let totals = |z: &Point| { let mut t = z.total; for k in 0..mains { t[k] += count(k, z.laser[k]).0; } t };
        let curved = |total: &[f64; MAX_MAINS], hulls: &[Hull]| {
            let mut out = [0.0; MV];
            let mut seg = [[(0, 0.0, 0.0); 3]; MAX_MAINS];
            for k in 0..mains { seg[k] = segment(&hulls[k], k, total[k]); }
            for c in &curves { out[c.0] += seg[c.1].iter().map(|&(i, w, _)| c.2[i] * w).sum::<f64>(); }
            out
        };
        // The open slots that no legal completion leaves empty.
        let mut must = vec![false; ban.len()];
        let undecided: Vec<bool> = s.assignment.iter().map(|&c| c == UNDECIDED).collect();
        for g in 0..ban.len() {
            if s.assignment[g] != UNDECIDED { continue; }
            s.assignment[g] = 0;
            s.touch();
            must[g] = !s.may_be_empty(g);
            s.assignment[g] = UNDECIDED;
        }
        s.touch();
        let groups = &s.legality.groups;
        let stuck = |held: &[u64]| (0..must.len()).any(|g| undecided[g] && (must[g] as usize..=groups[g].choices.len()).all(|c| banned(held, g, c)));
        // Every kept build's sums lie in some piece, so the node is refuted once each piece is.
        let mut open = vec![Piece { size: 1.0, tb, ban: ban.to_vec(), at, columns: Vec::with_capacity(ROUNDS), picks: Vec::new(), hulls }];
        let mut pieces = 0;
        'piece: while let Some(Piece { size, mut tb, ban: mut held, mut at, mut columns, picks: mut chosen, mut hulls }) = open.pop() {
            if pieces > 0 && !ev.narrow(&mut tb, &bx) { continue; }
            pieces += 1;
            if stuck(&held) { continue; }
            let ma: Vec<Iv> = vars.iter().map(|v| tb[v.slot].mult_a).collect();
            let mix = Mix::new(&vars, &ma, &other, &fams, remaining);
            let mut t = Vec::new();
            let root = tree(self, &held, &must, b, s, b.root, 0, true, &mut t);
            let mut best = f64::NEG_INFINITY;
            let mut last = None;
            for round in 0..rounds {
                let beta = [100.0, 300.0, 1000.0, 3000.0][(round / 6).min(3)];
                let mut cur = curved(&totals(&at), &hulls);
                // The best mix of the choices so far: move share from the worst to the best one.
                if columns.len() > 1 {
                    let mut e = full(mix.eval(&at, &cur), at.cost);
                    for _ in 0..STEPS {
                        let (w, now) = weigh(&e.value[..nf], beta);
                        let w = spread(w);
                        let (gx, gy) = mix.prices(&e, &w);
                        let mut gt = [0.0; MAX_MAINS];
                        let total = totals(&at);
                        let mut seg = [[(0, 0.0, 0.0); 3]; MAX_MAINS];
                        for k in 0..mains { seg[k] = segment(&hulls[k], k, total[k]); }
                        for c in &curves { gt[c.1] += gy[c.0] * seg[c.1].iter().map(|&(i, _, d)| c.2[i] * d).sum::<f64>(); }
                        let worth = |q: &Point| (0..nv).map(|v| gx[v] * q.x[v] + if vars[v].one_plus.is_none() { gy[v] * q.y[v] } else { 0.0 }).sum::<f64>()
                            + (0..mains).map(|k| gt[k] * (q.total[k] + count(k, at.laser[k]).1 * q.laser[k])).sum::<f64>() + money(&w, at.cost) * q.cost;
                        let (mut to, mut from) = ((f64::INFINITY, 0), (f64::NEG_INFINITY, 0));
                        for (i, (q, share)) in columns.iter().enumerate() {
                            let x = worth(q);
                            if x < to.0 { to = (x, i); }
                            if *share > 0.0 && x > from.0 { from = (x, i); }
                        }
                        if !(from.0 - to.0 >= 1e-5) { break; }
                        let mut step = columns[from.1].1;
                        let mut moved = false;
                        for _ in 0..12 {
                            let q = at.moved(&columns[to.1].0, &columns[from.1].0, step, nv);
                            let cv = curved(&totals(&q), &hulls);
                            let f = full(mix.eval(&q, &cv), q.cost);
                            let (then, drop) = (weigh(&f.value[..nf], beta).1, step * (from.0 - to.0));
                            if then < now - 0.1 * drop {
                                (at, cur, e) = (q, cv, f);
                                columns[from.1].1 -= step;
                                columns[to.1].1 += step;
                                moved = true;
                                break;
                            }
                            // The parabola through this try and the known slope has its least here.
                            step *= (0.5 * drop / (then - now + drop)).clamp(0.02, 0.4);
                        }
                        if !moved { break; }
                    }
                }
                let e = full(mix.eval(&at, &cur), at.cost);
                let (w, _) = weigh(&e.value[..nf], beta);
                let top = e.value[..nf].iter().copied().fold(f64::NEG_INFINITY, f64::max);
                // The weighted tangents: a constant, and one price per coordinate.
                let mut bound: f64 = w[..nf].iter().zip(&e.value).map(|(w, v)| w * v).sum();
                let w = spread(w);
                let (gx, gy) = mix.prices(&e, &w);
                let mut a = [0.0; NF];
                for (v, x) in vars.iter().enumerate() {
                    bound -= gx[v] * at.x[v] + gy[v] * cur[v];
                    if x.one_plus.is_some() { a[ADD + x.slot] += gx[v]; } else { a[x.slot] += gx[v]; a[SCORED + x.slot] += gy[v]; bound -= gy[v] * at.y[v]; }
                }
                a[COST] = money(&w, at.cost);
                bound -= a[COST] * at.cost;
                // Each main's priced curves, against the line through its lower hull at the mix.
                let total = totals(&at);
                for k in 0..mains {
                    let (lo, hi) = bx.mains[k];
                    let n = (hi - lo + 1) as usize;
                    let mut phi = vec![0.0; n];
                    for c in curves.iter().filter(|c| c.1 == k) { for (x, y) in phi.iter_mut().zip(&c.2) { *x += gy[c.0] * y; } }
                    let hull = &mut hulls[k].at;
                    hull.clear();
                    for i in 0..n {
                        while hull.len() >= 2 {
                            let (p, q) = (hull[hull.len() - 2], hull[hull.len() - 1]);
                            if (phi[q] - phi[p]) * (i - p) as f64 >= (phi[i] - phi[p]) * (q - p) as f64 { hull.pop(); } else { break; }
                        }
                        hull.push(i);
                    }
                    hulls[k].flat = [phi[hulls[k].at[0]] <= phi[hulls[k].at[1.min(hulls[k].at.len() - 1)]], phi[n - 1] <= phi[hulls[k].at[hulls[k].at.len().max(2) - 2]]];
                    let slope: f64 = segment(&hulls[k], k, total[k]).iter().map(|&(i, _, d)| phi[i] * d).sum();
                    a[P + k] = slope;
                    let share = count(k, at.laser[k]).1;
                    if slope < 0.0 { a[LASER + k] = share * slope; }
                    bound += phi.iter().enumerate().map(|(i, y)| y - slope * (lo + i as i64) as f64).fold(f64::INFINITY, f64::min)
                        + slope * lasers[k].0 as f64 + (slope.min(0.0) * (1.0 - share)) * (lasers[k].1 - lasers[k].0) as f64;
                }
                memo.all.iter_mut().for_each(|x| *x = f64::NAN);
                let mut y = [0.0; NF];
                let mut picks = Picks::default();
                bound += score(&self.weapon, &a);
                let mut least = self.least(root, &a, &t, &mut memo, Some((&mut y, &mut picks)), &lasers);
                let mut tables = None;
                if (paid || rough) && y[COST] > spend - selected {
                    let (x, z, chosen, made) = self.whole(&t, &a, &mut memo, &lasers, levels);
                    (least, y, picks, tables) = (x, z, chosen, Some(made));
                }
                let known = bound;
                bound += least;
                take(&self.weapon, &a, &mut y);
                best = best.max(bound);
                if bound > MARGIN {
                    self.warm = (slots.clone(), at);
                    continue 'piece;
                }
                let totals = tables.map(|x| self.held_totals(&t, &a, &mut memo, levels, least, &x));
                // The same total with one choice held: above 0, no completion has it. `kept`: another host's copy may stay.
                let (mut out, mut kept) = (vec![0u64; ban.len()], vec![0u64; ban.len()]);
                for &(d, c, x) in totals.iter().flatten().filter(|x| x.1 < 64) {
                    if known + x > MARGIN { out[d] |= 1 << c } else { kept[d] |= 1 << c }
                }
                for s in t.iter().flatten().filter(|s| s.open && totals.is_none()) {
                    let low = s.items.iter().map(|i| memo.all[i.0]).fold(if s.optional { 0.0 } else { f64::INFINITY }, f64::min);
                    let mut put = |c: usize, x: f64| if c < 64 { if bound + (x - low) > MARGIN { out[s.decision] |= 1 << c } else { kept[s.decision] |= 1 << c } };
                    // Without its host, an empty slot costs nothing.
                    put(0, if s.sure { 0.0 } else { low });
                    for &(n, _) in &s.items {
                        put(self.choice[n], memo.all[n]);
                        if self.stock[n] { put(0, memo.all[n]); }
                    }
                }
                for (b, (o, k)) in held.iter_mut().zip(out.iter().zip(&kept)) { *b |= o & !k; }
                if stuck(&held) { continue 'piece; }
                let cut = mix.widest(&e, &w, &at);
                last = Some((mix.truth(&at, &cur), e.value[own - 1], cut));
                // More rounds only sharpen the prices; where a range can be cut, that gains more.
                if round + 1 >= ROUNDS && cut.is_some() { break; }
                // A mix that breaks no limit, or nothing left to gain: this bound cannot refute the node.
                if round > 0 && (top <= 0.0 || top - best < 1e-4) { break; }
                let mut q = Point { cost: y[COST], ..Point::default() };
                for (v, x) in vars.iter().enumerate() {
                    if x.one_plus.is_some() { q.x[v] = y[ADD + x.slot]; } else { q.x[v] = y[x.slot]; q.y[v] = y[SCORED + x.slot]; }
                }
                for k in 0..mains { q.total[k] = y[P + k] + lasers[k].0 as f64; q.laser[k] = y[LASER + k]; }
                if columns.is_empty() { at = q; }
                columns.push((q, if columns.is_empty() { 1.0 } else { 0.0 }));
                chosen.push(picks);
            }
            let (own_values, price, cut) = last?;
            let goal = match (sums.first(), traded) { (Some(s), Some((f, _, _))) => s.4 + dearer(at.cost).0 + 0.5 * own_values[0] + own_values[f], _ => f64::NEG_INFINITY };
            let worst = own_values[..fams.len()].iter().copied().fold(goal.max(price), f64::max);
            // Of the node, the share refuted so far.
            let shut = 1.0 - size - open.iter().map(|o| o.size).sum::<f64>();
            let hopeless = pieces >= LOOKS && shut * (most as f64) < pieces as f64;
            // The mix itself breaks nothing: no cut refutes this piece.
            let Some((v, x)) = cut.filter(|_| worst > gap && pieces + open.len() < most && !hopeless) else {
                self.lean = columns.iter().zip(&chosen).filter(|c| c.0.1 > 0.0).flat_map(|(c, picks)| picks.0.iter().map(|&(g, i)| (g, i, c.1))).collect();
                self.room = best;
                // A choice banned in every piece left is banned in the node.
                for (g, x) in ban.iter_mut().enumerate() { *x = open.iter().fold(held[g], |all, o| all & o.ban[g]); }
                self.sliders = columns.iter().zip(&chosen).filter(|c| c.0.1 > 0.0).flat_map(|(c, picks)| picks.1.iter().map(|&(n, i, at)| (n, i, at, c.1))).collect();
                return Some(false);
            };
            for upper in [false, true] {
                let mut part = tb;
                let r = &mut part[vars[v].slot].mult_a;
                *r = if upper { Iv::new(x, r.hi) } else { Iv::new(r.lo, x) };
                open.push(Piece { size: 0.5 * size, tb: part, ban: held.clone(), at, columns: columns.clone(), picks: chosen.clone(), hulls: hulls.clone() });
            }
        }
        Some(true)
    }
}
