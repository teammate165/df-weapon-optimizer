//! Joint kick bound (proof: `docs/optimization/pruning_proofs.md`, "Rust joint kick bound"). `kick_lower` takes each of
//! the six kick inputs at its own best, and each may come from another part. Here every part and slider position gets one
//! number for all six together. ln(kick) is convex in the logs of the inputs, so its tangent plane at the stock gun lies
//! below it and splits into one number per part; a multiplier on Control pays each part for the curve it moves along.
use crate::bounds::{Evaluator, Mapping};
use crate::rows::{BoxIn, Contrib};
use crate::expr::{GKK_H, GKK_V, GK_H, GK_V, KICK_RANDOM, KICK_SPRING};
use crate::model::MappingType;
use crate::scorer::Prepared;

const INPUTS: [usize; 6] = [KICK_RANDOM, KICK_SPRING, GK_H, GKK_H, GK_V, GKK_V];
/// Multipliers: the curve's slope over each of the first three quarters of its main's reachable range. The fourth, and 0,
/// changed no node count by more than a few (69 weapons, 2026-12-27).
pub const NJ: usize = 3;

#[derive(Clone, Debug)]
pub struct JointKick {
    /// Per input: the tangent's slope in its logarithm, and the slope of the chord of ln(1 + Mult_A sum).
    alpha: [f64; 6],
    chord: [f64; 6],
    /// The one main whose curve scales the inputs, its multipliers, and per multiplier the priced curve plus the
    /// tangent's constant, from main offset `off`.
    main: usize,
    pub lambda: [f64; NJ],
    curve: [Vec<f64>; NJ],
    off: i64,
}

impl JointKick {
    /// None when it does not apply: a part or slider writes an input other than by Mult_A or Mult_C, the inputs are
    /// not scaled by exactly one main's curve, or a value is not positive. `weapon`: the bare gun; `all`: the hull of
    /// every build, the gun included.
    pub fn new(ev: &Evaluator, p: &Prepared, weapon: &Contrib, all: &Contrib) -> Option<JointKick> {
        let k = &p.model.kick_score;
        let r = k.reference;
        let velocity = p.model.controls.values().flatten().flat_map(|c| &c.functions)
            .any(|f| f.velocity && INPUTS.iter().any(|&t| f.writes.contains(&ev.target_ids[t])));
        // Over every row a build may select: the least coefficients, and the constant dropped (both lower the kick).
        let least = k.least_axes()?;
        let c = [least.h.random, least.h.spring, least.v.random, least.v.spring];
        let maps: Vec<&Mapping> = ev.mappings.iter().filter(|m| INPUTS.contains(&m.target)).collect();
        let main = maps.first()?.main;
        if velocity || !(ev.weight("kick") > 0.0 && r > 0.0 && r.is_finite()) || c.iter().any(|x| !(x.is_finite() && *x >= 0.0))
            || maps.iter().any(|m| m.main != main || m.kind != MappingType::DeltaThenScale)
            || INPUTS.iter().any(|&t| all.add[t].n != weapon.add[t].n || all.initial[t] != weapon.initial[t]) {
            return None;
        }
        let off = ev.main_range.0;
        let (mut x, mut chord, mut start) = ([0.0; 6], [0.0; 6], [0.0; 6]);
        for (i, &t) in INPUTS.iter().enumerate() {
            let first = match (weapon.initial[t], weapon.forced[t]) {
                (Some(v), true) => v,
                (Some(v), false) => v.hull(ev.fallbacks[t]),
                (None, _) => ev.fallbacks[t],
            };
            let base = first.add(weapon.add[t].widen());
            let (sums, own) = (all.mult_a[t].widen(), weapon.mult_a[t].widen());
            if !(base.lo > 0.0 && base.hi.is_finite() && sums.lo > -1.0 && sums.hi.is_finite()) {
                return None;
            }
            if sums.hi - sums.lo > 1e-12 {
                chord[i] = ((1.0 + sums.hi).ln() - (1.0 + sums.lo).ln()) / (sums.hi - sums.lo);
            }
            // ln(1 + s) lies above its chord.
            start[i] = base.lo.ln() + (1.0 + sums.lo).ln() - chord[i] * sums.lo;
            let curve = maps.iter().find(|m| m.target == t).map_or(Some(1.0), |m| m.table.get((weapon.mains[main].0 - off) as usize).copied())?;
            x[i] = base.lo * (1.0 + own.lo) * weapon.mult_c[t].widen().lo * curve;
        }
        // The stock kick h² + v² and its slopes in the logs of the inputs.
        let (h, v) = (x[2] * x[3] / r, x[4] * x[5] / r);
        let (hr, hs, vr, vs) = (h * c[0] * x[0], h * c[1] * x[1], v * c[2] * x[0], v * c[3] * x[1]);
        let (h, v) = (hr + hs, vr + vs);
        let kick = h * h + v * v;
        if !(kick > 0.0 && kick.is_finite() && x.iter().all(|x| *x > 0.0)) {
            return None;
        }
        let axis = [2.0 * h * h / kick, 2.0 * v * v / kick];
        let alpha = [2.0 * (h * hr + v * vr) / kick, 2.0 * (h * hs + v * vs) / kick, axis[0], axis[0], axis[1], axis[1]];
        let constant = kick.ln() + (0..6).map(|i| alpha[i] * (start[i] - x[i].ln())).sum::<f64>();
        let priced: Vec<f64> = (0..=(ev.main_range.1 - off) as usize).map(|j| maps.iter().map(|m| {
            let a = alpha[INPUTS.iter().position(|&t| t == m.target).unwrap()];
            if a == 0.0 { 0.0 } else if m.table[j] > 0.0 { a * m.table[j].ln() } else { f64::NEG_INFINITY }
        }).sum::<f64>()).collect();
        let (lo, hi) = ((all.mains[main].0 - off).max(0), (all.mains[main].1 - off).min(priced.len() as i64 - 1));
        let lambda: [f64; NJ] = std::array::from_fn(|q| {
            let [a, z] = [q as i64, q as i64 + 1].map(|q| lo + (hi - lo) * q / 4);
            let slope = (priced[z as usize] - priced[a as usize]) / (z - a) as f64;
            if slope.is_finite() { slope } else { 0.0 }
        });
        let curve = lambda.map(|l| priced.iter().enumerate().map(|(j, y)| y - l * (off + j as i64) as f64 + constant).collect());
        Some(JointKick { alpha, chord, main, lambda, curve, off })
    }

    /// Raise the bound by a factor, for `--check-bound --raise joint:<factor>`: the sampling must then fail.
    pub fn raise(&mut self, factor: f64) {
        self.curve.iter_mut().flatten().for_each(|y| *y += factor.ln());
    }

    /// A part's numbers: a lower bound over a hull, exact up to rounding for one item or slider position.
    pub fn of(&self, c: &Contrib) -> [f64; NJ] {
        let mut s = 0.0;
        for (i, &t) in INPUTS.iter().enumerate().filter(|(i, _)| self.alpha[*i] != 0.0) {
            let (p, a) = (&c.mult_c[t], &c.mult_a[t]);
            if p.n != 0 {
                s += if p.lo > 0.0 && p.lo.is_finite() { self.alpha[i] * p.lo.ln() } else { f64::NEG_INFINITY };
            }
            if a.n != 0 {
                s += self.alpha[i] * self.chord[i] * a.lo;
            }
        }
        // `mains`, not `main`: these add up over the parts, so an outshone laser must be able to count as nothing.
        let (lo, hi) = c.mains[self.main];
        self.lambda.map(|l| s + l * if l >= 0.0 { lo } else { hi } as f64)
    }

    /// Lower bound of the kick over a box; shrunk for rounding.
    pub fn lower(&self, b: &BoxIn) -> f64 {
        let (a, z) = (b.mains[self.main].0 - self.off, b.mains[self.main].1 - self.off);
        if a < 0 || z < a || z as usize >= self.curve[0].len() {
            return 0.0;
        }
        let best = self.curve.iter().zip(&b.joint)
            .map(|(y, sum)| sum + y[a as usize..=z as usize].iter().copied().fold(f64::INFINITY, f64::min))
            .fold(f64::NEG_INFINITY, f64::max);
        let r = (best - 1e-9).exp() * (1.0 - 1e-9);
        if r.is_finite() { r } else { 0.0 }
    }
}
