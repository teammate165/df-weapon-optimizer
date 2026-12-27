//! The solver's objective: an ordered priority list of terms compared strictly in order (spec
//! docs/superpowers/specs/2026-12-12-priority-objective-design.md). Priority 1 is the minimized `loss` key the
//! engine already carries; priorities 2..N form the `Tail`, compared lexicographically on exact values.

use crate::fold::{self, State, Tunes};
use crate::scorer::Prepared;
use crate::stats;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::cmp::Ordering;

/// Most entries a priority list may hold (priority 1 plus the tail).
pub const MAX_TERMS: usize = 8;

/// The tie-breaking keys after the engine's `loss`, compared lexicographically: Lowest Recoil `[handling]`; Custom
/// the raw key of every entry, priority 1 first (so ties on the scaled loss still compare exact values).
/// `Copy` and fixed-size so rows and nodes stay cheap.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tail {
    v: [f64; MAX_TERMS],
    n: u8,
}

impl Tail {
    pub fn one(x: f64) -> Tail {
        Tail::from_slice(&[x])
    }
    pub fn from_slice(xs: &[f64]) -> Tail {
        assert!(xs.len() <= MAX_TERMS, "tail holds at most {MAX_TERMS} entries");
        let mut v = [0.0; MAX_TERMS];
        v[..xs.len()].copy_from_slice(xs);
        Tail { v, n: xs.len() as u8 }
    }
    /// The worst tail of `n` entries (infeasible nodes).
    pub fn infinite(n: u8) -> Tail {
        Tail { v: [f64::INFINITY; MAX_TERMS], n }
    }
    pub fn values(&self) -> &[f64] {
        &self.v[..self.n as usize]
    }
    pub fn len(&self) -> usize {
        self.n as usize
    }
    pub fn is_empty(&self) -> bool {
        self.n == 0
    }
    /// The first differing entry decides by `<`; equal lengths assumed (one objective per solve).
    pub fn cmp_lex(&self, o: &Tail) -> Ordering {
        for (a, b) in self.values().iter().zip(o.values()) {
            if a != b {
                return if a < b { Ordering::Less } else { Ordering::Greater };
            }
        }
        Ordering::Equal
    }
    pub fn le_lex(&self, o: &Tail) -> bool {
        self.cmp_lex(o) != Ordering::Greater
    }
    /// `f64::total_cmp` entry by entry (sorting bounds that may hold NaN).
    pub fn total_cmp(&self, o: &Tail) -> Ordering {
        for (a, b) in self.values().iter().zip(o.values()) {
            match a.total_cmp(b) {
                Ordering::Equal => continue,
                x => return x,
            }
        }
        Ordering::Equal
    }
    pub fn min_lex(self, o: Tail) -> Tail {
        if o.cmp_lex(&self) == Ordering::Less { o } else { self }
    }
    pub fn max_lex(self, o: Tail) -> Tail {
        if o.cmp_lex(&self) == Ordering::Greater { o } else { self }
    }
    /// This bound with its first entry raised to at least `x` (entries are bounded one by one, so raising one keeps a
    /// valid lower bound).
    pub fn lift_first(mut self, x: f64) -> Tail {
        if self.n > 0 && self.v[0] < x {
            self.v[0] = x;
        }
        self
    }
    /// The best tail of `n` entries (a bound that excludes nothing).
    pub fn neg_infinite(n: u8) -> Tail {
        Tail { v: [f64::NEG_INFINITY; MAX_TERMS], n }
    }
}

impl Serialize for Tail {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.values().serialize(s)
    }
}

impl<'de> Deserialize<'de> for Tail {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Tail, D::Error> {
        let v = Vec::<f64>::deserialize(d)?;
        if v.len() > MAX_TERMS {
            return Err(serde::de::Error::custom("tail too long"));
        }
        Ok(Tail::from_slice(&v))
    }
}

/// One priority entry of a request.
#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TermSpec {
    pub stat: String,
    pub direction: String,
}

#[derive(Clone, Debug)]
pub enum Term {
    /// Lowest Recoil's weighted loss (`scorer::objectives`); in a Custom list, at the default weights.
    RecoilLoss,
    /// Percent for percent (`trade:<stat>`): felt recoil, the square root of that loss, times a detailed stat; lower is better.
    Trade { stat: usize },
    /// Lowest Recoil's handling tiebreak.
    Handling,
    /// A main attribute (`mainAttr[k]`, the bucket over its raw base, as floors read it).
    Main { key: String, target: u32, base: f64, higher: bool },
    /// A registered detailed stat (index into `model.detailed_stats`).
    Detailed { stat: usize, higher: bool },
}

impl Term {
    pub fn higher(&self) -> bool {
        match self {
            Term::Main { higher, .. } | Term::Detailed { higher, .. } => *higher,
            _ => false,
        }
    }
}

/// Does a detailed-stat expression read recoil or the firing schedule (a 20-shot span)? Those
/// parts are not enclosed over a box, so every recoil input must count as an input of the entry.
pub fn reads_recoil(e: &crate::model::StatExpr) -> bool {
    use crate::model::StatExpr as E;
    match e {
        E::RecoilSpan { .. } => true,
        E::Value { fallback, .. } => reads_recoil(fallback),
        E::Or { args } | E::Add { args } | E::Mul { args } | E::Div { args } | E::Fround { args } | E::Floor { args } | E::Abs { args }
        | E::RatioToBase { args, .. } => args.iter().any(reads_recoil),
        _ => false,
    }
}

#[derive(Clone, Debug)]
pub struct Objective {
    pub primary: Term,
    pub tail: Vec<Term>,
    /// Priority 1's raw value on the stock build (custom objectives; 0 for recoil, whose score is `100 - loss`).
    pub stock_primary: f64,
    pub custom: bool,
}

impl Objective {
    /// Lowest Recoil: the weighted loss, then handling.
    pub fn recoil() -> Objective {
        Objective { primary: Term::RecoilLoss, tail: vec![Term::Handling], stock_primary: 0.0, custom: false }
    }

    #[cfg(test)]
    fn custom_for_test(stock: f64, higher: bool) -> Objective {
        Objective {
            primary: Term::Detailed { stat: 0, higher },
            tail: Vec::new(),
            stock_primary: stock,
            custom: true,
        }
    }

    /// Does a Custom list hold the perceived recoil entry (Lowest Recoil's loss at the default weights)?
    pub fn has_recoil(&self) -> bool {
        self.custom && std::iter::once(&self.primary).chain(&self.tail).any(|t| matches!(t, Term::RecoilLoss | Term::Trade { .. }))
    }

    /// Validate a Custom priority list (`objective` on the request line) against the model.
    pub fn parse(p: &Prepared, specs: &[TermSpec]) -> Result<Objective, String> {
        if specs.is_empty() || specs.len() > MAX_TERMS {
            return Err(format!("objective needs 1 to {MAX_TERMS} entries"));
        }
        let m = &p.model;
        let mut terms = Vec::new();
        for (i, s) in specs.iter().enumerate() {
            if specs[..i].iter().any(|o| o.stat == s.stat) {
                return Err(format!("objective lists {} twice", s.stat));
            }
            let higher = match s.direction.as_str() {
                "lower" => false,
                "higher" => true,
                other => return Err(format!("objective direction must be lower or higher, not {other}")),
            };
            if let Some(id) = s.stat.strip_prefix("trade:") {
                let stat = m.detailed_stats.iter().position(|d| d.id == id && d.available && d.direction == "max").ok_or_else(|| format!("{id} cannot be traded for recoil"))?;
                if higher || i > 0 {
                    return Err("a trade goes first and can only be lowered".into());
                }
                terms.push(Term::Trade { stat });
            } else if s.stat == "perceivedRecoil" {
                if higher {
                    return Err("perceivedRecoil can only be lowered".into());
                }
                terms.push(Term::RecoilLoss);
            } else if let Some(&(key, main)) = stats::FLOOR_STATS.iter().find(|(k, _)| *k == s.stat) {
                let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
                let target = m.targets.iter().position(|t| *t == name).ok_or_else(|| format!("model lacks {name}"))? as u32;
                let base = m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
                terms.push(Term::Main { key: key.to_string(), target, base, higher });
            } else if let Some(stat) = m.detailed_stats.iter().position(|d| d.id == s.stat) {
                let d = &m.detailed_stats[stat];
                if !d.available {
                    return Err(format!("objective stat {} cannot be measured on this weapon", s.stat));
                }
                terms.push(Term::Detailed { stat, higher });
            } else {
                return Err(format!("objective stat {} is neither a main stat nor a registered detailed stat", s.stat));
            }
        }
        let tail = terms.split_off(1);
        let primary = terms.pop().unwrap();
        let mut o = Objective { primary, tail, stock_primary: 0.0, custom: true };
        let (mounted, _) = p.graph.mount(&p.model.mounts, &[])?;
        let state = fold::evaluate(p, &mounted, &Tunes::new())?;
        let recoil = if o.has_recoil() {
            let c = crate::scorer::components(p, &state)?;
            crate::scorer::objectives(&c, &p.baseline, &crate::scorer::default_weights(&p.model.perceived), &p.model.perceived)?
        } else {
            (0.0, 0.0)
        };
        // An entry with no value on the stock build cannot be measured on this weapon: refused, not searched.
        for (t, spec) in std::iter::once(&o.primary).chain(&o.tail).zip(specs) {
            if !o.raw(p, &state, t, recoil)?.is_finite() {
                return Err(format!("objective stat {} has no value on the stock build", spec.stat));
            }
        }
        o.stock_primary = o.raw(p, &state, &o.primary, recoil)?;
        Ok(o)
    }

    /// Custom: each entry's stat-direction reader (`tools/stat_directions.mjs` tables in the model), flipped when the
    /// entry runs against the stat's own direction (a main stat reads higher; a detailed stat as its limit does:
    /// registry `max` lower, `min` higher). An entry without a declared reader makes every stat `any`.
    pub fn readers(&self, m: &crate::model::Model) -> Vec<crate::model::Reader> {
        let d = &m.stat_directions;
        let flip = |r: &crate::model::Reader| -> crate::model::Reader {
            r.iter().map(|(k, v)| (k.clone(), match v.as_str() {
                "higher" => "lower".to_string(),
                "lower" => "higher".to_string(),
                other => other.to_string(),
            })).collect()
        };
        let any = crate::model::Reader::new();
        if !self.custom {
            return Vec::new();
        }
        std::iter::once(&self.primary).chain(&self.tail).map(|t| match t {
            Term::Main { key, higher, .. } => match d.floors.get(key) {
                Some(r) => if *higher { r.clone() } else { flip(r) },
                None => any.clone(),
            },
            Term::Detailed { stat, higher, .. } => {
                let s = &m.detailed_stats[*stat];
                match d.detailed.get(&s.id) {
                    // The limit reader reads the stat in its registry direction: `max` is lower-is-better.
                    Some(r) => if *higher == (s.direction == "min") { r.clone() } else { flip(r) },
                    None => any.clone(),
                }
            }
            _ => any.clone(),
        }).collect()
    }

    /// The minimized key of a raw value.
    pub fn key(&self, v: f64, higher: bool) -> f64 {
        if higher {
            -v
        } else {
            v
        }
    }

    /// Can priority 1 be scaled against the stock build (Custom: a finite, positive stock value)?
    fn scaled(&self) -> bool {
        !self.custom || (self.stock_primary.is_finite() && self.stock_primary > 0.0)
    }

    /// Custom with an unscalable priority 1: Min and Balanced have no score, only Max is searched.
    pub fn max_only(&self) -> bool {
        !self.scaled()
    }

    /// The engine's `loss` from priority 1's raw value, chosen so `100 - loss` is the percent improvement over the
    /// stock build: lower `100·v/stock`, higher `200 − 100·v/stock`. Monotone in v (IEEE multiply, divide and
    /// subtract by constants are), so a bound on v maps to a bound on the loss. Unscalable: the raw key.
    pub fn primary_loss(&self, v: f64) -> f64 {
        if !self.scaled() {
            return self.key(v, self.primary.higher());
        }
        let r = 100.0 * v / self.stock_primary;
        if self.primary.higher() {
            200.0 - r
        } else {
            r
        }
    }

    /// Min and Balanced's score: `100 - loss` (Lowest Recoil's, and Custom's improvement percent); None when only Max
    /// is searched.
    pub fn score(&self, loss: f64) -> Option<f64> {
        self.scaled().then(|| 100.0 - loss)
    }

    fn raw(&self, p: &Prepared, state: &State, t: &Term, recoil: (f64, f64)) -> Result<f64, String> {
        Ok(match t {
            Term::RecoilLoss => recoil.0,
            Term::Trade { stat } => recoil.0.sqrt() * stats::value(p, state, &p.model.detailed_stats[*stat].value)?.num(),
            Term::Handling => recoil.1,
            Term::Main { target, base, .. } => state.numeric.value(*target, *base),
            Term::Detailed { stat, .. } => stats::value(p, state, &p.model.detailed_stats[*stat].value)?.num(),
        })
    }

    /// The least first key with the loss of first key `key`: scaling to a loss can round neighbouring keys together, so
    /// a least loss alone does not fix the key. Negative infinity when more than a few share it.
    pub fn least_key(&self, key: f64) -> f64 {
        let loss = |k: f64| self.primary_loss(self.key(k, self.primary.higher()));
        let mut least = key;
        for _ in 0..8 {
            if loss(least.next_down()) < loss(key) {
                return least;
            }
            least = least.next_down();
        }
        f64::NEG_INFINITY
    }

    /// A build's (loss key, tail) from its state and its recoil (loss, handling); None when a custom term is not
    /// finite (the build cannot be ranked).
    pub fn exact(&self, p: &Prepared, state: &State, recoil: (f64, f64)) -> Result<Option<(f64, Tail)>, String> {
        if !self.custom {
            return Ok(Some((recoil.0, Tail::one(recoil.1))));
        }
        let mut keys = [0.0; MAX_TERMS];
        let mut first = 0.0;
        for (i, t) in std::iter::once(&self.primary).chain(&self.tail).enumerate() {
            let v = self.raw(p, state, t, recoil)?;
            if !v.is_finite() {
                return Ok(None);
            }
            if i == 0 {
                first = v;
            }
            keys[i] = self.key(v, t.higher());
        }
        Ok(Some((self.primary_loss(first), Tail::from_slice(&keys[..=self.tail.len()]))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cmp::Ordering;

    #[test]
    fn tail_lex_order() {
        assert_eq!(Tail::from_slice(&[1.0, 5.0]).cmp_lex(&Tail::from_slice(&[1.0, 6.0])), Ordering::Less);
        assert_eq!(Tail::from_slice(&[2.0, 0.0]).cmp_lex(&Tail::from_slice(&[1.0, 9.0])), Ordering::Greater);
        assert!(Tail::from_slice(&[1.0, 5.0]).le_lex(&Tail::from_slice(&[1.0, 5.0])));
        for x in [-1.0, 0.0, 3.5] {
            for y in [-1.0, 0.0, 3.5] {
                assert_eq!(Tail::one(x).cmp_lex(&Tail::one(y)), x.partial_cmp(&y).unwrap());
            }
        }
    }

    #[test]
    fn least_key_shares_the_loss() {
        let mut shared = 0;
        for higher in [false, true] {
            let o = Objective::custom_for_test(77.3, higher);
            let loss = |k: f64| o.primary_loss(o.key(k, higher));
            for i in 1..2000 {
                let key = if higher { -0.137 } else { 0.137 } * i as f64;
                let least = o.least_key(key);
                shared += (least < key) as u32;
                assert!(least <= key);
                assert!(least == f64::NEG_INFINITY || loss(least) == loss(key) && loss(least.next_down()) < loss(key));
            }
        }
        assert!(shared > 0, "no key shared a loss: the case this guards never arose");
    }

    #[test]
    fn recoil_score_is_today() {
        let o = Objective::recoil();
        assert_eq!(o.score(37.25).map(f64::to_bits), Some((100.0f64 - 37.25).to_bits()));
    }

    #[test]
    fn custom_score() {
        let lower = Objective::custom_for_test(5.6, false);
        let loss = lower.primary_loss(1.881);
        assert_eq!(loss, 100.0 * 1.881 / 5.6);
        assert!((lower.score(loss).unwrap() - 100.0 * (5.6 - 1.881) / 5.6).abs() < 1e-12);
        let higher = Objective::custom_for_test(50.0, true);
        assert_eq!(higher.score(higher.primary_loss(60.0)), Some(20.0));
        assert!(higher.primary_loss(60.0) < higher.primary_loss(55.0));
        let flat = Objective::custom_for_test(0.0, true);
        assert_eq!(flat.score(1.0), None);
        assert!(flat.max_only());
        assert_eq!(flat.primary_loss(3.0), -3.0);
    }
}
