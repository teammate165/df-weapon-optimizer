//! Diagnostic prototype (`ACCEL_PRICED`): one bound that prices trade-offs. Experiment note 17.
//! Under a recoil cap and stat limits every kept build has f_i <= 0 for each f_i = ln(value_i / limit_i), convex in the
//! logs of the scored values. For weights w >= 0, the tangents of the f_i at any point sum to a function linear in
//! those logs, so it splits into one number per part and slider position. Its least total above 0: no build is left.
use crate::bound::{Bounder, Contrib, MAX_MAINS};
use crate::boxeval::*;
use crate::interval::Iv;
use crate::legal::{Legality, Session, UNDECIDED};
use crate::model::MappingType;
use crate::scorer::{kick_fade, perceived_sum, Prepared};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

/// Linear coordinates: Mult_A sum and ln Mult_C per slot, each main without lasers, and the open price.
const P: usize = 2 * SCORED;
const COST: usize = P + MAX_MAINS;
/// Addend sum per slot (read by `one_plus` variables).
const ADD: usize = COST + 1;
const NF: usize = ADD + SCORED;
fn rounds() -> usize {
    static N: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *N.get_or_init(|| std::env::var("ACCEL_PRICED_ROUNDS").ok().and_then(|x| x.parse().ok()).unwrap_or(30))
}
/// Above every rounding here: the scorer rounds the pattern to 5 decimals (ASh-12, AUG failed at 1e-6).
const MARGIN: f64 = 1e-4;

fn margin() -> f64 {
    static M: std::sync::OnceLock<f64> = std::sync::OnceLock::new();
    *M.get_or_init(|| std::env::var("ACCEL_PRICED_MARGIN").ok().and_then(|x| x.parse().ok()).unwrap_or(MARGIN))
}

type Part = Vec<(usize, f64, f64)>;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode { Unset, Count, Only, Both, Neither }
pub fn mode() -> Mode {
    static MODE: std::sync::OnceLock<Mode> = std::sync::OnceLock::new();
    *MODE.get_or_init(|| match std::env::var("ACCEL_PRICED").as_deref() {
        Ok("count") => Mode::Count, Ok("only") => Mode::Only, Ok("both") => Mode::Both, Ok("neither") => Mode::Neither, _ => Mode::Unset })
}

/// both, priced only, sliders only, neither; ns priced, ns sliders; rounds; part scores; not applicable
pub static TALLY: [AtomicU64; 49] = [const { AtomicU64::new(0) }; 49];
pub fn add(i: usize, n: u64) { TALLY[i].fetch_add(n, Relaxed); }
pub fn report() -> String {
    let t: Vec<u64> = TALLY.iter().map(|x| x.load(Relaxed)).collect();
    format!("priced: both {} pricedonly {} slidersonly {} neither {} na {} priced_s {:.2} sliders_s {:.2} rounds {} scores {} refuted at round {:?}",
        t[0], t[1], t[2], t[3], t[8], t[4] as f64 / 1e9, t[5] as f64 / 1e9, t[6], t[7], &t[9..])
}

thread_local! { pub static LAST: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) }; }

pub struct Priced {
    fixed: Vec<Part>,
    controls: Vec<Vec<Vec<Part>>>,
    cost: Vec<f64>,
    weapon: Part,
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
fn corners(points: Vec<Part>) -> Vec<Part> {
    let dense: Vec<[f64; NF]> = points.iter().map(|p| { let mut d = [0.0; NF]; for &(i, lo, hi) in p { d[i] = 0.5 * (lo + hi); } d }).collect();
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

/// The same inequality without the chord: a power of a sum of products, each product replaced by its plane at the low
/// (`high`: high) corner of its factors' ranges, plus the other terms in the log form, minus 1.
struct Flat { groups: Vec<(f64, i32, Vec<(f64, Vec<usize>)>)>, rest: Vec<Term>, high: bool }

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

    /// The loss over the cap, as a sum of products that is at most every build's.
    fn loss(&mut self, p: &Prepared, cap: f64) -> Option<(Vec<Term>, Vec<(f64, i32, Vec<(f64, Vec<usize>)>)>, Vec<Term>)> {
        let mut group = Vec::new();
        let ev = &self.b.eval;
        let s = &p.model.perceived;
        if ev.pattern_kind != "chart" { return None; }
        let norm = perceived_sum(&p.baseline, &ev.weights, s);
        let k = 100.0 / (norm * cap);
        let string = match &self.bx.timing { Timing::Known(t) => t.string_ms(), _ => ev.slowest_ms };
        let value = |c: &mut Self, t: usize| { let f = c.b.eval.fallbacks[t]; c.value(t, f, false) };
        let mut out = Vec::new();
        let scaled = |t: Term, c: f64| Term { c: t.c * c, ..t };
        let wp = ev.weight("pattern") * k;
        if wp > 0.0 && s.pattern_scale != 0.0 {
            let r = if string > 0.0 { (s.string_ms / string).max(1.0) } else { 1.0 } / s.pattern_scale;
            let at = |h: f64, v: f64| (ev.chart_lower(p, Iv::point(h), Iv::point(v), &self.bx.timing, self.bx.profile) / 1e3 - 1e-7).max(0.0) * r;
            let (ah, av) = (at(1e3, 0.0), at(0.0, 1e3));
            let parts: Vec<Term> = [(H, ah), (V, av)].into_iter().filter(|x| x.1 > 0.0).filter_map(|(t, a)| value(self, t).map(|x| scaled(x, a))).collect();
            out.extend(parts.iter().flat_map(|a| parts.iter().map(move |b| times(a, b))).map(|t| scaled(t, wp)));
            group.push((wp, 2, parts.iter().map(|t| (t.c, t.e.iter().map(|x| x.0).collect())).collect()));
        }
        let pattern = out.len();
        let wc = ev.weight("camera") * k;
        if wc > 0.0 && s.shake_scale != 0.0 {
            let ids = match self.bx.profile { Some(i) => i..i + 1, None => 0..ev.profiles.len() };
            let amp = |i: usize| if s.shake_form == "multiplier" { 1.0 } else { ids.clone().map(|j| p.model.recoil_profiles.get(&ev.profiles[j]).map_or(0.0, |r| r.shake[i].powi(2))).fold(f64::INFINITY, f64::min) };
            for (t, a) in [(V_SHAKE, amp(0)), (H_SHAKE, amp(1))] {
                if a > 0.0 && a.is_finite() { if let Some(x) = value(self, t) { out.push(scaled(times(&x, &x), wc * a / s.shake_scale)); } }
            }
        }
        let wk = ev.weight("kick") * k;
        if wk > 0.0 {
            let ks = &p.model.kick_score;
            let row = fold_box(&self.tb[FIRE_ANIM], ev.fallbacks[FIRE_ANIM]);
            let sets = ks.axes_in(row.lo, row.hi);
            let c = wk * kick_fade(string, s).powi(2) * s.kick_to_units2 / s.kick2_ref / ks.reference.powi(2);
            for (g, gg, h) in [(GK_H, GKK_H, true), (GK_V, GKK_V, false)] {
                let least = |f: &dyn Fn(&crate::model::KickPair) -> f64| sets.iter().map(|a| f(if h { &a.h } else { &a.v })).fold(f64::INFINITY, f64::min);
                let (r, q, n) = (least(&|a| a.random), least(&|a| a.spring), least(&|a| a.constant));
                if sets.is_empty() || !(r >= 0.0 && q >= 0.0 && n >= 0.0) { continue; }
                let (Some(x), Some(y)) = (value(self, g), value(self, gg)) else { continue };
                let gain = times(&x, &y);
                let mut parts = Vec::new();
                for (t, a) in [(KICK_RANDOM, r), (KICK_SPRING, q)] { if a > 0.0 { if let Some(v) = value(self, t) { parts.push(scaled(times(&gain, &v), a)); } } }
                if n > 0.0 { parts.push(scaled(gain, n)); }
                out.extend(parts.iter().flat_map(|a| parts.iter().map(move |b| times(a, b))).map(|t| scaled(t, c)));
            }
        }
        (!out.is_empty()).then(|| { let rest = out[pattern..].to_vec(); (out, group, rest) })
    }
}

struct Slot { optional: bool, open: bool, items: Vec<(usize, Option<usize>)> }

fn tree(b: &Bounder, s: &mut Session, g: usize, depth: usize, out: &mut Vec<Vec<Slot>>) -> usize {
    let me = out.len();
    out.push(Vec::new());
    if depth > 16 { return me; }
    for (decision, list) in &b.slots[g] {
        let open = decision.is_some_and(|d| s.assignment[d] == UNDECIDED);
        let (mut items, mut definite) = (Vec::new(), false);
        for &n in list {
            let (lo, hi) = s.atom_bounds(b.nodes[n].active);
            if hi != 1 { continue; }
            definite |= lo == 1;
            let child = b.nodes[n].child.map(|c| tree(b, s, c, depth + 1, out));
            items.push((n, child));
        }
        if !items.is_empty() { out[me].push(Slot { optional: open || !definite, open, items }); }
    }
    me
}

fn end(a: f64, lo: f64, hi: f64) -> f64 { if a >= 0.0 { lo } else { hi } }
fn score(x: &Part, a: &[f64; NF]) -> f64 { x.iter().filter(|q| a[q.0] != 0.0).map(|&(i, lo, hi)| a[i] * end(a[i], lo, hi)).sum() }
fn take(x: &Part, a: &[f64; NF], z: &mut [f64; NF]) { for &(i, lo, hi) in x { z[i] += end(a[i], lo, hi); } }

impl Priced {
    pub fn new(p: &Prepared, b: &Bounder, legality: &Legality) -> Priced {
        let costs: std::collections::HashMap<(&str, &str), f64> = legality.groups.iter().flat_map(|g| g.choices.iter().map(move |c| ((g.path.as_str(), c.item.as_str()), c.cost))).collect();
        Priced {
            fixed: b.nodes.iter().map(|n| part(&n.fixed)).collect(),
            controls: b.nodes.iter().map(|n| n.controls.iter().map(|c| corners(c.distinct.iter().map(|&k| part(&c.points[k])).collect())).collect()).collect(),
            cost: p.model.mounts.nodes.iter().map(|n| if matches!(n.default_mounted, crate::model::Ref::Const(v) if v == 0.0) { costs.get(&(n.path.as_str(), n.item.as_str())).copied().unwrap_or(0.0) } else { 0.0 }).collect(),
            weapon: part(&b.weapon),
        }
    }

    fn item(&self, n: usize, child: Option<usize>, open: bool, a: &[f64; NF], t: &[Vec<Slot>], memo: &mut [f64], scores: &mut u64) -> f64 {
        if memo[n].is_nan() {
            *scores += 1 + self.controls[n].iter().map(|c| c.len() as u64).sum::<u64>();
            memo[n] = score(&self.fixed[n], a) + if open { a[COST] * self.cost[n] } else { 0.0 }
                + self.controls[n].iter().map(|c| c.iter().map(|x| score(x, a)).fold(f64::INFINITY, f64::min)).sum::<f64>()
                + child.map_or(0.0, |c| self.least(c, a, t, memo, None, scores));
        }
        memo[n]
    }

    fn least(&self, g: usize, a: &[f64; NF], t: &[Vec<Slot>], memo: &mut [f64], mut z: Option<&mut [f64; NF]>, scores: &mut u64) -> f64 {
        let mut sum = 0.0;
        for s in &t[g] {
            let mut best = if s.optional { (0.0, None) } else { (f64::INFINITY, None) };
            for &(n, child) in &s.items {
                let x = self.item(n, child, s.open, a, t, memo, scores);
                if x < best.0 { best = (x, Some((n, child))); }
            }
            sum += best.0;
            if let (Some(z), Some((n, child))) = (z.as_deref_mut(), best.1) {
                take(&self.fixed[n], a, z);
                if s.open { z[COST] += self.cost[n]; }
                for c in &self.controls[n] {
                    if let Some(x) = c.iter().min_by(|x, y| score(x, a).total_cmp(&score(y, a))) { take(x, a, z); }
                }
                if let Some(c) = child { self.least(c, a, t, memo, Some(z), scores); }
            }
        }
        sum
    }

    /// Is no build left below this node? None: the test does not apply. `cap`: the recoil cap to use.
    pub fn refutes(&self, p: &Prepared, b: &Bounder, s: &mut Session, selected: f64, cap: Option<f64>, tight: Option<&[f64]>) -> Option<bool> {
        let (mut acc, timing, items) = b.open_part(p, s, selected)?;
        for &n in &items { for c in &b.nodes[n].controls { acc = acc.plus(&c.hull); } }
        let bx = acc.to_box(&b.weapon, timing, b.relevant_mains);
        let ev = &b.eval;
        let mut tb = ev.mapped(&bx)?;
        if matches!(bx.timing, Timing::Infeasible) || !ev.narrow(&mut tb, &bx) { return Some(true); }
        // `narrow` cuts Mult_A ranges only: kept builds lie inside, and only they matter.
        let mut c = Ctx { b, raw: &bx.targets, tb: &tb, bx: &bx, vars: Vec::new() };
        let mut fs: Vec<Vec<Term>> = Vec::new();
        let mut flats: Vec<Flat> = Vec::new();
        if let Some(cap) = cap {
            let (all, groups, rest) = c.loss(p, cap)?;
            fs.push(all);
            for high in [false, true] { flats.push(Flat { groups: groups.clone(), rest: rest.clone(), high }); }
        }
        for (i, (e, limit, minimum)) in ev.stat_bounds.iter().enumerate() {
            // Soundness sampling: a build's own values as its limits.
            let limit = &tight.map_or(*limit, |t| t[i]);
            let (e, limit) = if let BExpr::Floor(a) = e { (&**a, limit + if *minimum { 0.0 } else { 1.0 }) } else { (e, *limit) };
            if !(limit > 0.0) { continue; }
            let Some(x) = c.poly(e, *minimum) else { continue };
            if *minimum {
                if let [t] = &x[..] { fs.push(vec![Term { c: limit / t.c, e: t.e.iter().map(|&(v, x)| (v, -x)).collect() }]); }
            } else {
                let x: Vec<Term> = x.into_iter().map(|t| Term { c: t.c / limit, ..t }).collect();
                let plain = |t: &&Term| !t.e.is_empty() && t.e.iter().all(|e| e.1 == 1.0);
                if x.iter().any(|t| plain(&t)) {
                    for high in [false, true] {
                        flats.push(Flat { groups: vec![(1.0, 1, x.iter().filter(plain).map(|t| (t.c, t.e.iter().map(|e| e.0).collect())).collect())],
                            rest: x.iter().filter(|t| !plain(t)).cloned().collect(), high });
                    }
                }
                fs.push(x);
            }
        }
        let vars = c.vars;
        if flats.iter().any(|f| f.rest.iter().any(|t| t.e.iter().any(|&(v, e)| e > 0.0 && vars[v].one_plus.is_some()))) { return None; }
        let nv = vars.len();
        // One sign per variable and function, or the chord or tangent would be on the wrong side.
        let sign: Vec<Vec<f64>> = fs.iter().map(|f| (0..nv).map(|v| {
            let e: Vec<f64> = f.iter().flat_map(|t| t.e.iter().filter(|x| x.0 == v).map(|x| x.1)).collect();
            if e.iter().all(|x| *x >= 0.0) { 1.0 } else if e.iter().all(|x| *x <= 0.0) { -1.0 } else { f64::NAN }
        }).collect()).collect();
        if (0..fs.len()).any(|i| (0..nv).any(|v| sign[i][v].is_nan() || sign[i][v] > 0.0 && vars[v].one_plus.is_some() && fs[i].iter().any(|t| t.e.iter().any(|x| x.0 == v)))) { return None; }
        let ma: Vec<Iv> = vars.iter().map(|v| tb[v.slot].mult_a).collect();
        // Curves: (variable, main, ln value per main total from the box's least).
        let mut curves: Vec<(usize, usize, Vec<f64>)> = Vec::new();
        for m in &ev.mappings {
            let Some(v) = vars.iter().position(|v| v.slot == m.target && v.one_plus.is_none()) else { continue };
            let (lo, hi) = bx.mains[m.main];
            let at = ev.main_bases[m.main] as i64 - m.lo;
            curves.push((v, m.main, (at + lo..=at + hi).map(|i| m.table[i as usize].ln()).collect()));
        }
        for (v, x) in vars.iter().enumerate() { if let Some((main, ln)) = &x.curve { curves.push((v, *main, ln.clone())); } }
        if curves.iter().any(|c| c.2.iter().any(|x| !x.is_finite())) { return None; }
        let whole = b.weapon.plus(&acc);
        let lasers = whole.lasers;
        let remaining = (b.budget - selected).max(1.0);
        let mut t = Vec::new();
        let root = tree(b, s, b.root, 0, &mut t);
        // Averages of the choices so far, starting at the middle of the box.
        let mut z = [0.0; NF];
        for i in 0..SCORED {
            z[i] = 0.5 * (tb[i].mult_a.lo + tb[i].mult_a.hi);
            z[ADD + i] = 0.5 * (bx.targets[i].addend.lo + bx.targets[i].addend.hi);
            let m = bx.targets[i].mult_c;
            z[SCORED + i] = if m.lo > 0.0 { 0.5 * (m.lo.ln() + m.hi.ln()) } else { 0.0 };
        }
        let mains = bx.mains.len();
        let mut total: Vec<f64> = bx.mains.iter().map(|m| 0.5 * (m.0 + m.1) as f64).collect();
        let mut curved: Vec<f64> = curves.iter().map(|c| c.2[c.2.len() / 2]).collect();
        let mut memo = vec![f64::NAN; b.nodes.len()];
        let mut scores = 0;
        let nf = fs.len();
        // Each variable's other factors as one, e^y with y their ln: its range.
        let other: Vec<(f64, f64)> = vars.iter().enumerate().map(|(v, x)| {
            let m = bx.targets[x.slot].mult_c;
            curves.iter().filter(|c| c.0 == v).fold((m.lo.max(1e-300), m.hi), |(l, h), c| (l * c.2.iter().copied().fold(f64::INFINITY, f64::min).exp(), h * c.2.iter().copied().fold(f64::NEG_INFINITY, f64::max).exp()))
        }).collect();
        let mut found = false;
        let trace = std::env::var_os("ACCEL_PRICED_TRACE").is_some();
        let mut log = (f64::NEG_INFINITY, 0, String::new());
        let mut primal = f64::INFINITY;
        let mut best = f64::NEG_INFINITY;
        let forms = |z: &[f64; NF], curved: &[f64]| -> (Vec<f64>, Vec<(Vec<f64>, Vec<f64>)>) {
            // ln of each variable at the averages, as the chord (raises a value) or the tangent (lowers one) sees it.
            let mut lin = vec![[(0.0, 0.0); 2]; nv];
            let mut scale = vec![1.0; nv];
            for (v, x) in vars.iter().enumerate() {
                let m = z[x.slot].clamp(ma[v].lo, ma[v].hi);
                if let Some((k0, f)) = x.one_plus {
                    let y = k0 + f * z[ADD + x.slot] + curves.iter().zip(curved).filter(|(c, _)| c.0 == v).map(|x| x.1).sum::<f64>();
                    lin[v][1] = (y.ln(), f / y);
                    scale[v] = 1.0 / y;
                    continue;
                }
                let rest = z[SCORED + x.slot] + curves.iter().zip(curved).filter(|(c, _)| c.0 == v).map(|x| x.1).sum::<f64>();
                let (l, h) = ((1.0 + ma[v].lo).ln(), (1.0 + ma[v].hi).ln());
                let chord = if ma[v].hi - ma[v].lo > 1e-12 { (h - l) / (ma[v].hi - ma[v].lo) } else { 0.0 };
                lin[v][0] = (l + chord * (z[x.slot] - ma[v].lo) + rest, chord);
                lin[v][1] = ((1.0 + m).ln() + (z[x.slot] - m) / (1.0 + m) + rest, 1.0 / (1.0 + m));
            }
            let side = |i: usize, v: usize| if sign[i][v] > 0.0 { 0 } else { 1 };
            let mut value = vec![0.0; nf + 1 + flats.len()];
            let mut grad = vec![vec![0.0; nv]; nf];
            for i in 0..nf {
                let logs: Vec<f64> = fs[i].iter().map(|t| t.c.ln() + t.e.iter().map(|&(v, e)| e * lin[v][side(i, v)].0).sum::<f64>()).collect();
                let top = logs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let sum: f64 = logs.iter().map(|x| (x - top).exp()).sum();
                value[i] = top + sum.ln();
                for (t, l) in fs[i].iter().zip(&logs) { for &(v, e) in &t.e { grad[i][v] += (l - top).exp() / sum * e; } }
            }
            value[nf] = (z[COST] - remaining) / remaining;
            // Flat forms: value, slope per Mult_A sum, slope per ln of the other factors.
            let mut flat: Vec<(Vec<f64>, Vec<f64>)> = Vec::new();
            for (q, f) in flats.iter().enumerate() {
                let (mut da, mut dy) = (vec![0.0; nv], vec![0.0; nv]);
                let mut sum = -1.0;
                for (c, power, parts) in &f.groups {
                    let (mut inner, mut ia, mut iy) = (0.0, vec![0.0; nv], vec![0.0; nv]);
                    for (k, vs) in parts {
                        // Factors: (variable, is e^y, value, slope, low, high).
                        let mut fac: Vec<(usize, bool, f64, f64, f64, f64)> = Vec::new();
                        for &v in vs {
                            fac.push((v, false, 1.0 + z[vars[v].slot], 1.0, 1.0 + ma[v].lo, 1.0 + ma[v].hi));
                            let y = (z[SCORED + vars[v].slot] + curves.iter().zip(curved).filter(|(c, _)| c.0 == v).map(|x| x.1).sum::<f64>()).exp();
                            fac.push((v, true, y, y, other[v].0, other[v].1));
                        }
                        let wide = fac.iter().filter(|x| x.5 - x.4 > 1e-9).count();
                        let high = f.high && wide == 2;
                        // Two wide factors at the high corner; the narrow ones at their low end.
                        let at = |x: &(usize, bool, f64, f64, f64, f64)| if high && x.5 - x.4 > 1e-9 { x.5 } else { x.4 };
                        let corner: f64 = fac.iter().map(at).product();
                        inner += k * corner;
                        for x in &fac {
                            if x.5 - x.4 <= 1e-9 { continue; }
                            let others = corner / at(x);
                            inner += k * others * (x.2 - at(x));
                            if x.1 { iy[x.0] += k * others * x.3; } else { ia[x.0] += k * others * x.3; }
                        }
                    }
                    let inner = if *power == 2 { inner.max(0.0) } else { inner };
                    sum += c * inner.powi(*power);
                    let d = c * if *power == 2 { 2.0 * inner } else { 1.0 };
                    for v in 0..nv { da[v] += d * ia[v]; dy[v] += d * iy[v]; }
                }
                for t in &f.rest {
                    let x = t.c * t.e.iter().map(|&(v, e)| e * lin[v][if e > 0.0 { 0 } else { 1 }].0).sum::<f64>().exp();
                    sum += x;
                    for &(v, e) in &t.e { dy[v] += x * e; da[v] += x * e * lin[v][if e > 0.0 { 0 } else { 1 }].1; }
                }
                value[nf + 1 + q] = sum;
                flat.push((da, dy));
            }
            // Per function: slope per Mult_A sum and per ln of the other factors.
            let mut rows: Vec<(Vec<f64>, Vec<f64>)> = (0..nf).map(|i| ((0..nv).map(|v| grad[i][v] * lin[v][side(i, v)].1).collect(), grad[i].clone())).collect();
            rows.push((vec![0.0; nv], vec![0.0; nv]));
            rows.extend(flat);
            for (_, dy) in &mut rows { for v in 0..nv { dy[v] *= scale[v]; } }
            (value, rows)
        };
        // The curves at a fractional main total: between the two corners of the lower hull around it.
        let curve_at = |total: &[f64], hulls: &[Vec<usize>]| -> Vec<f64> {
            curves.iter().map(|c| {
                let h = &hulls[c.1];
                let at = (total[c.1] - bx.mains[c.1].0 as f64).clamp(0.0, (c.2.len() - 1) as f64);
                match h.windows(2).find(|x| at <= x[1] as f64) {
                    Some(x) => { let t = (at - x[0] as f64) / (x[1] - x[0]) as f64; c.2[x[0]] * (1.0 - t) + c.2[x[1]] * t }
                    None => c.2[h[0]],
                }
            }).collect()
        };
        let weigh = |value: &[f64], beta: f64| -> (Vec<f64>, f64) {
            let top = value.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let mut w: Vec<f64> = value.iter().map(|v| (beta * (v - top)).exp()).collect();
            let sum: f64 = w.iter().sum();
            w.iter_mut().for_each(|x| *x /= sum);
            (w, top + sum.ln() / beta)
        };
        // Prices of the weighted tangents: per coordinate, per variable's curve, each main's slope and lower hull.
        let price = |w: &[f64], rows: &[(Vec<f64>, Vec<f64>)], total: &[f64]| {
            let (mut a, mut net) = ([0.0; NF], vec![0.0; nv]);
            for (w, (da, dy)) in w.iter().zip(rows) { for v in 0..nv {
                a[if vars[v].one_plus.is_some() { ADD } else { 0 } + vars[v].slot] += w * da[v];
                if vars[v].one_plus.is_none() { a[SCORED + vars[v].slot] += w * dy[v]; }
                if vars[v].one_plus.is_none() || vars[v].curve.is_some() { net[v] += w * dy[v]; }
            } }
            a[COST] = w[nf] / remaining;
            let (mut hulls, mut free) = (Vec::new(), 0.0);
            for k in 0..mains {
                let (lo, hi) = bx.mains[k];
                let n = (hi - lo + 1) as usize;
                let mut phi = vec![0.0; n];
                for c in curves.iter().filter(|c| c.1 == k) { for (x, y) in phi.iter_mut().zip(&c.2) { *x += net[c.0] * y; } }
                let mut hull: Vec<usize> = Vec::new();
                for i in 0..n {
                    while hull.len() >= 2 {
                        let (p, q) = (hull[hull.len() - 2], hull[hull.len() - 1]);
                        if (phi[q] - phi[p]) * (i - p) as f64 >= (phi[i] - phi[p]) * (q - p) as f64 { hull.pop(); } else { break; }
                    }
                    hull.push(i);
                }
                let at = (total[k] - lo as f64).clamp(0.0, (n - 1) as f64);
                let slope = hull.windows(2).find(|x| at <= x[1] as f64).map_or(0.0, |x| (phi[x[1]] - phi[x[0]]) / (x[1] - x[0]) as f64);
                a[P + k] = slope;
                free += phi.iter().enumerate().map(|(i, y)| y - slope * (lo + i as i64) as f64).fold(f64::INFINITY, f64::min);
                hulls.push(hull);
            }
            (a, net, hulls, free)
        };
        // Choices found so far (coordinates, main totals) and their shares.
        let mut columns: Vec<([f64; NF], Vec<f64>)> = Vec::new();
        let mut share: Vec<f64> = Vec::new();
        let mut hulls: Vec<Vec<usize>> = bx.mains.iter().map(|m| (0..=(m.1 - m.0) as usize).collect()).collect();
        for round in 0..rounds() {
            add(6, 1);
            let beta = [100.0, 300.0, 1000.0, 3000.0][(round / 6).min(3)];
            curved = curve_at(&total, &hulls);
            // The best mix of the choices so far: move share from the worst to the best one.
            for _ in 0..if columns.len() > 1 { 80 } else { 0 } {
                let (value, rows) = forms(&z, &curved);
                let (w, now) = weigh(&value, beta);
                let (a, _, h, _) = price(&w, &rows, &total);
                hulls = h;
                let worth: Vec<f64> = columns.iter().map(|(y, t)| (0..P).chain(COST..NF).map(|i| a[i] * y[i]).sum::<f64>() + (0..mains).map(|k| a[P + k] * t[k]).sum::<f64>()).collect();
                let to = (0..worth.len()).min_by(|&i, &j| worth[i].total_cmp(&worth[j])).unwrap();
                let from = (0..worth.len()).filter(|&i| share[i] > 0.0).max_by(|&i, &j| worth[i].total_cmp(&worth[j])).unwrap();
                if worth[from] - worth[to] < 1e-5 { break; }
                let mut step = share[from];
                let mut moved = false;
                for _ in 0..12 {
                    let mut y = z;
                    for i in 0..NF { y[i] += step * (columns[to].0[i] - columns[from].0[i]); }
                    let t: Vec<f64> = (0..mains).map(|k| total[k] + step * (columns[to].1[k] - columns[from].1[k])).collect();
                    let cv = curve_at(&t, &hulls);
                    if weigh(&forms(&y, &cv).0, beta).1 < now - 0.1 * step * (worth[from] - worth[to]) {
                        (z, total, curved) = (y, t, cv);
                        share[from] -= step;
                        share[to] += step;
                        moved = true;
                        break;
                    }
                    step *= 0.4;
                }
                if !moved { break; }
            }
            let (value, rows) = forms(&z, &curved);
            let (w, _) = weigh(&value, beta);
            let top = value.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let (a, net, h, free) = price(&w, &rows, &total);
            hulls = h;
            let mut bound: f64 = w.iter().zip(&value).map(|(w, v)| w * v).sum::<f64>() + free;
            for i in (0..P).chain(COST..NF) { bound -= a[i] * z[i]; }
            bound -= curves.iter().zip(&curved).map(|(c, x)| net[c.0] * x).sum::<f64>();
            for k in 0..mains { bound += (a[P + k] * lasers[k].0 as f64).min(a[P + k] * lasers[k].1 as f64); }
            memo.iter_mut().for_each(|x| *x = f64::NAN);
            let mut y = [0.0; NF];
            bound += score(&self.weapon, &a) + self.least(root, &a, &t, &mut memo, Some(&mut y), &mut scores);
            take(&self.weapon, &a, &mut y);
            if round > 0 { primal = primal.min(top); }
            best = best.max(bound);
            if trace && bound == best { log = (bound, round, format!("f {:.4?} w {:.3?} total {:.2?} mains {:?}", value, w, total, bx.mains)); }
            if bound > margin() { found = true; add(9 + round.min(39), 1); break; }
            // A mix that breaks no limit, or nothing left to gain: this bound cannot refute the node.
            if round > 0 && (top <= 0.0 || top - best < 1e-4) { break; }
            let l: Vec<f64> = (0..mains).map(|k| y[P + k] + if a[P + k] >= 0.0 { lasers[k].0 } else { lasers[k].1 } as f64).collect();
            columns.push((y, l));
            share.push(0.0);
            if columns.len() == 1 {
                (z, total) = columns[0].clone();
                share[0] = 1.0;
            }
        }
        add(7, scores);
        if trace {
            let desc: Vec<String> = vars.iter().map(|v| format!("{}{}:A[{:.3},{:.3}]", v.slot, if v.curve.is_some() { "+1c" } else if v.one_plus.is_some() { "+1" } else { "" }, tb[v.slot].mult_a.lo, tb[v.slot].mult_a.hi)).collect();
            LAST.with(|l| *l.borrow_mut() = format!("bound {:.5} at {} primal {primal:.5} of {} fns(terms) {:?} {} | vars {}", log.0, log.1, nf, fs.iter().map(|f| f.len()).collect::<Vec<_>>(), log.2, desc.join(" ")));
        }
        Some(found)
    }
}
