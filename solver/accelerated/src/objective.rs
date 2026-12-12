//! The solver's objective: an ordered priority list of terms compared strictly in order (spec
//! docs/superpowers/specs/2026-12-12-priority-objective-design.md). Priority 1 is the minimized `loss` key the
//! engine already carries; priorities 2..N form the `Tail`, compared lexicographically on exact values.

use crate::fold::{self, State, Tunes};
use crate::scorer::Prepared;
use crate::stats::{self, Gun};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::cmp::Ordering;

/// Most entries a priority list may hold (priority 1 plus the tail).
pub const MAX_TERMS: usize = 8;

/// Priorities 2..N as exact values, compared lexicographically. `Copy` and fixed-size so rows and nodes stay cheap.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tail {
    v: [f64; MAX_TERMS - 1],
    n: u8,
}

impl Tail {
    pub fn one(x: f64) -> Tail {
        Tail::from_slice(&[x])
    }
    pub fn from_slice(xs: &[f64]) -> Tail {
        assert!(xs.len() < MAX_TERMS, "tail holds at most {} entries", MAX_TERMS - 1);
        let mut v = [0.0; MAX_TERMS - 1];
        v[..xs.len()].copy_from_slice(xs);
        Tail { v, n: xs.len() as u8 }
    }
    /// The worst tail of `n` entries (infeasible nodes).
    pub fn infinite(n: u8) -> Tail {
        Tail { v: [f64::INFINITY; MAX_TERMS - 1], n }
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
}

impl Serialize for Tail {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.values().serialize(s)
    }
}

impl<'de> Deserialize<'de> for Tail {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Tail, D::Error> {
        let v = Vec::<f64>::deserialize(d)?;
        if v.len() >= MAX_TERMS {
            return Err(serde::de::Error::custom("tail too long"));
        }
        Ok(Tail::from_slice(&v))
    }
}

/// One priority entry of a request.
#[derive(Deserialize, Clone, Debug)]
pub struct TermSpec {
    pub stat: String,
    pub direction: String,
}

#[derive(Clone, Debug)]
pub enum Term {
    /// Lowest Recoil's weighted loss (`scorer::objectives`).
    RecoilLoss,
    /// Lowest Recoil's handling tiebreak.
    Handling,
    /// A main attribute (`mainAttr[k]`, the bucket over its raw base, as floors read it).
    Main { key: String, target: u32, base: f64, higher: bool },
    /// A registered detailed stat (index into `model.detailed_stats`).
    Detailed { stat: usize, higher: bool, gun_stability: bool },
}

impl Term {
    pub fn higher(&self) -> bool {
        match self {
            Term::Main { higher, .. } | Term::Detailed { higher, .. } => *higher,
            _ => false,
        }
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
            primary: Term::Detailed { stat: 0, higher, gun_stability: false },
            tail: Vec::new(),
            stock_primary: stock,
            custom: true,
        }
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
            if let Some(&(key, main)) = stats::FLOOR_STATS.iter().find(|(k, _)| *k == s.stat) {
                let name = format!("WeaponMainAttribute.MainAttrValues.{main}");
                let target = m.targets.iter().position(|t| *t == name).ok_or_else(|| format!("model lacks {name}"))? as u32;
                let base = m.main_attr_bases.get(main).copied().flatten().unwrap_or(f64::NAN);
                terms.push(Term::Main { key: key.to_string(), target, base, higher });
            } else if let Some(stat) = m.detailed_stats.iter().position(|d| d.id == s.stat) {
                let d = &m.detailed_stats[stat];
                if !d.available {
                    return Err(format!("objective stat {} cannot be measured on this weapon", s.stat));
                }
                let gun_stability = stats::reads_gun_stability(&d.value);
                if gun_stability {
                    if let Err(e) = &p.kick {
                        return Err(format!("cannot use {}: {e}", s.stat));
                    }
                }
                terms.push(Term::Detailed { stat, higher, gun_stability });
            } else {
                return Err(format!("objective stat {} is neither a main stat nor a registered detailed stat", s.stat));
            }
        }
        let tail = terms.split_off(1);
        let primary = terms.pop().unwrap();
        let mut o = Objective { primary, tail, stock_primary: 0.0, custom: true };
        let (mounted, _) = p.graph.mount(&p.model.mounts, &[])?;
        let state = fold::evaluate(p, &mounted, &Tunes::new())?;
        let gun_fn = || match &p.kick {
            Ok(Some(k)) => crate::rms::gun_stability(p, k, &state),
            _ => Ok(None),
        };
        let gun = Gun::new(&gun_fn);
        o.stock_primary = o.raw(p, &state, &o.primary, (0.0, 0.0), &gun)?;
        Ok(o)
    }

    /// The minimized key of a raw value.
    pub fn key(&self, v: f64, higher: bool) -> f64 {
        if higher {
            -v
        } else {
            v
        }
    }

    /// Min and Balanced's score from priority 1's key: recoil `100 - loss`; custom, the percent improvement over the
    /// stock build (None when the stock value is 0 or not finite).
    pub fn score(&self, loss: f64) -> Option<f64> {
        if !self.custom {
            return Some(100.0 - loss);
        }
        let stock = self.stock_primary;
        if stock == 0.0 || !stock.is_finite() {
            return None;
        }
        Some(if self.primary.higher() { 100.0 * (-loss - stock) / stock } else { 100.0 * (stock - loss) / stock })
    }

    fn raw(&self, p: &Prepared, state: &State, t: &Term, recoil: (f64, f64), gun: &Gun) -> Result<f64, String> {
        Ok(match t {
            Term::RecoilLoss => recoil.0,
            Term::Handling => recoil.1,
            Term::Main { target, base, .. } => state.numeric.value(*target, *base),
            Term::Detailed { stat, .. } => stats::value(p, state, &p.model.detailed_stats[*stat].value, gun)?.num(),
        })
    }

    /// A build's (loss key, tail) from its state and its recoil (loss, handling); None when a custom term is not
    /// finite (the build cannot be ranked).
    pub fn exact(&self, p: &Prepared, state: &State, recoil: (f64, f64), gun: &Gun) -> Result<Option<(f64, Tail)>, String> {
        if !self.custom {
            return Ok(Some((recoil.0, Tail::one(recoil.1))));
        }
        let mut keys = [0.0; MAX_TERMS];
        for (i, t) in std::iter::once(&self.primary).chain(&self.tail).enumerate() {
            let v = self.raw(p, state, t, recoil, gun)?;
            if !v.is_finite() {
                return Ok(None);
            }
            keys[i] = self.key(v, t.higher());
        }
        Ok(Some((keys[0], Tail::from_slice(&keys[1..=self.tail.len()]))))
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
    fn recoil_score_is_today() {
        let o = Objective::recoil();
        assert_eq!(o.score(37.25).map(f64::to_bits), Some((100.0f64 - 37.25).to_bits()));
    }

    #[test]
    fn custom_score() {
        let lower = Objective::custom_for_test(5.6, false);
        assert_eq!(lower.score(1.881), Some(100.0 * (5.6 - 1.881) / 5.6));
        let higher = Objective::custom_for_test(50.0, true);
        assert_eq!(higher.score(higher.key(60.0, true)), Some(20.0));
        assert_eq!(Objective::custom_for_test(0.0, false).score(1.0), None);
    }
}
