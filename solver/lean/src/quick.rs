//! Low Recoil's quick build: the least `stat` within the stat limits and a recoil cap, by a loop of questions, each "is there a build
//! below this limit?"; then the least recoil at that stat. With `alternates`, the same again among builds that differ enough.
use crate::differ::{Apart, Differ};
use crate::nodes::Bounder;
use crate::request::{Question, QuickAlternates, QuickSpec};
use crate::search::{Clock, Node, Report, Request, Space};
use crate::solve::{labels, row_json, status, Outcome};
use crate::tune::{best_tuning, Aim, Row, Tuning};
use serde_json::{json, Map, Value};
use std::sync::Arc;

/// `Quick::quicken`: bounds per tuning, and the least relative gain worth a step.
const BUDGET: u64 = 4_000;
const STEP: f64 = 0.004;

pub struct Quick<'a> {
    pub q: &'a Question,
    pub spec: &'a QuickSpec,
    pub space: &'a Space<'a>,
    pub report: Report<'a>,
    /// Its limit on the stat moves.
    pub b: Bounder,
    /// Tests: stop after so many found builds.
    pub steps: Option<u64>,
}

/// A quick build, its stat, and the greatest limit proven to have none.
struct Found {
    row: Option<Row>,
    value: f64,
    below: f64,
    proven: bool,
}

impl Quick<'_> {
    pub fn run(mut self, clock: &Clock) -> Result<Outcome, String> {
        let i = self.q.quick_stat()?;
        if !(self.spec.precision > 1.0) || !self.q.request.max_only {
            return Err("quick needs max_only and a precision above 1".into());
        }
        let mut out = Outcome::default();
        // Max goes first; alternates get at least a quarter of the time.
        let own = clock.part(if self.spec.alternates.is_some() { 0.75 } else { 1.0 });
        let found = self.quickest(i, None, 0, &own, &mut out)?;
        let mut complete = false;
        if let (Some(a), Some(max)) = (&self.spec.alternates, &found.row) {
            (out.extra, complete) = self.alternates(i, a, max, found.proven, clock, &mut out)?;
        }
        out.proven = [found.proven, true, true];
        out.quick = json!({"stat": self.spec.stat, "limit": found.value, "none_below": found.below, "alternates_complete": complete, "steadiest": null, "alternates_steadiest": []});
        out.interrupted = !found.proven;
        out.rows[0] = found.row;
        Ok(out)
    }

    /// Each question proves that nothing fits at value / precision, or finds a build there, which `quicken` takes as far as it can.
    /// The limit only tightens, so the next one goes on with the nodes still open.
    fn quickest(&mut self, i: usize, apart: Option<Arc<Apart>>, place: usize, clock: &Clock, out: &mut Outcome) -> Result<Found, String> {
        let precision = self.spec.precision;
        // Relative slack for the division by the precision; far below what it promises.
        let reach = precision * (1.0 + 1e-12);
        let mut value = self.b.eval.limits.stats[i].limit;
        let (mut below, mut best, mut open) = (0.0f64, None, None);
        // With `pairs` first a short look just below the build at hand: a slightly faster one makes the proof much smaller. The proof's
        // limit is lower, so it goes on with the nodes the look leaves open.
        let looks = [(1.0 + (precision - 1.0) * 0.4, 0.1), (precision, 1.0)];
        while value > below * reach && !clock.over() {
            let mut row = None;
            for &(factor, share) in if self.spec.pairs { &looks[..] } else { &looks[1..] } {
                let limit = value / factor;
                self.b.eval.set_limit(i, limit);
                let mut x = Request { first: true, apart: apart.clone(), open: open.take(), ..Request::new(&clock.part(share)) }.run(self.space, &self.b, self.report)?;
                out.count(&x.counts);
                if x.proven {
                    below = limit;
                }
                open = Some(std::mem::take(&mut x.open).into_iter().map(Node::tighter).collect());
                row = x.row;
                if row.is_some() || x.proven || clock.over() {
                    break;
                }
            }
            let Some(row) = row else { break };
            value = self.q.limited(i, &row)?;
            let row = self.quicken(i, row, &mut value, apart.as_deref(), clock)?;
            if self.report.hook {
                println!("{}", json!({"found": row_json(&row), "label": labels(true)[place]}));
            }
            best = Some(row);
            if let Some(left) = &mut self.steps {
                *left = left.saturating_sub(1);
                clock.stop.fetch_or(*left == 0, std::sync::atomic::Ordering::Relaxed);
            }
        }
        self.b.eval.set_limit(i, value);
        if best.is_none() || !clock.over() {
            // Less recoil at this pace is a bonus outside the claim: it must not take the alternates' time.
            let x = Request { apart, ..Request::new(&clock.part(if best.is_some() { 0.05 } else { 1.0 })) }.run(self.space, &self.b, self.report)?;
            out.count(&x.counts);
            best = match (best, x.row) {
                (Some(a), Some(b)) => Some(if b.loss > a.loss { a } else { b }),
                (a, b) => a.or(b),
            };
        }
        Ok(Found { proven: value <= below * reach && best.is_some(), row: best, value, below })
    }

    /// A found build sits just under the question's limit, as its tuning seeks the least recoil. So tighten the limit while its own
    /// parts can be tuned to meet it, then while a build one slot away can (a swapped host keeps its attachments, else loses them),
    /// with `pairs` two slots away. Speed only: every row is scored exactly.
    fn quicken(&mut self, i: usize, mut row: Row, value: &mut f64, apart: Option<&Apart>, clock: &Clock) -> Result<Row, String> {
        let (space, groups) = (self.space, &self.space.legality.groups);
        let mut s = space.legality.session();
        let mut t = Tuning { aim: Aim::Look, stop: Some(clock.stop.clone()), ..Tuning::default() };
        let mut tuned = |b: &Bounder, at: &[u16]| -> Result<Option<Row>, String> {
            let config = space.config(at);
            let Ok((mounted, cost)) = space.p.graph.mount(&space.p.model.mounts, &config) else { return Ok(None) };
            (t.cutoff, t.budget, t.over_budget) = (b.eval.limits.recoil_max, Some(t.bounds + BUDGET), false);
            best_tuning(space.p, b, &config, &mounted, cost, &mut t)
        };
        let mut fits = |b: &Bounder, at: &[u16]| {
            let cost = space.cost(at);
            if !(cost <= b.budget) || apart.is_some_and(|a| !a.reaches(at)) {
                return false;
            }
            s.set(at);
            s.possible() && b.node(space.p, &mut s, cost).feasible
        };
        let mut at = space.assignment(&row.config);
        'better: loop {
            let mut cut = 0.08;
            while cut > STEP && !clock.over() {
                self.b.eval.set_limit(i, *value * (1.0 - cut));
                match tuned(&self.b, &at)? {
                    Some(r) => (*value, row) = (self.q.limited(i, &r)?, r),
                    None => cut *= 0.5,
                }
            }
            self.b.eval.set_limit(i, *value * (1.0 - STEP));
            let choices = |g: usize, at: &[u16]| { let own = at[g]; (0..=groups[g].choices.len() as u16).filter(move |&c| c != own) };
            for g in 0..groups.len() {
                let hosted = format!("{}/", groups[g].path);
                let below: Vec<usize> = (0..groups.len()).filter(|&k| at[k] != 0 && groups[k].path.starts_with(&hosted)).collect();
                for c in choices(g, &at) {
                    for keep in [true, false] {
                        if clock.over() {
                            return Ok(row);
                        }
                        let mut next = at.clone();
                        next[g] = c;
                        if !keep {
                            below.iter().for_each(|&k| next[k] = 0);
                        }
                        if keep || !below.is_empty() {
                            if let (true, b) = (fits(&self.b, &next), &self.b) {
                                if let Some(r) = tuned(b, &next)? {
                                    (*value, row, at) = (self.q.limited(i, &r)?, r, next);
                                    continue 'better;
                                }
                            }
                        }
                    }
                }
            }
            for g in 0..if self.spec.pairs { groups.len() } else { 0 } {
                for h in g + 1..groups.len() {
                    for c in choices(g, &at) {
                        for d in choices(h, &at) {
                            if clock.over() {
                                return Ok(row);
                            }
                            let mut next = at.clone();
                            (next[g], next[h]) = (c, d);
                            if fits(&self.b, &next) {
                                if let Some(r) = tuned(&self.b, &next)? {
                                    (*value, row, at) = (self.q.limited(i, &r)?, r, next);
                                    continue 'better;
                                }
                            }
                        }
                    }
                }
            }
            return Ok(row);
        }
    }

    /// Up to two alternates to `max`: each time the least recoil of the builds that differ enough from every one so far, then the
    /// quick build among those, capped at `loss_ratio` times that recoil. Their rows, with the cap and limits they were held to, and
    /// whether a missing one is proven not to exist.
    fn alternates(&mut self, pace: usize, a: &QuickAlternates, max: &Row, mut proven: bool, clock: &Clock, out: &mut Outcome) -> Result<(Vec<Value>, bool), String> {
        let differ = || Differ::new(&self.space.p.model.mounts, self.space.legality);
        let mut from = vec![differ()?.config_signature(&max.config)];
        // An alternate's least recoil is free of the pace and the default sway limits (the user's own stay). Its own tables: any
        // limit, however loose, makes every part that writes the stat count as a loss input.
        let mut own = self.b.eval.limits.clone();
        // A limit ignored on this weapon has no index.
        let raised: Vec<(usize, f64)> = a.limits.iter().filter_map(|(id, limit)| own.stats.iter().position(|s| s.id == *id && !s.minimum).map(|i| (i, *limit))).collect();
        own.recoil_max = None;
        own.stats.retain(|s| s.minimum || s.id != self.spec.stat && !a.limits.iter().any(|x| x.0 == s.id));
        let free = self.q.bounder(self.space.legality, own, self.q.objective.clone(), self.b.budget)?;
        let mut rows = Vec::new();
        for place in 1..3 {
            if clock.over() {
                return Ok((rows, false));
            }
            // The second alternate is certified only when the first is, so the first may use most of the time (M249 needs 3/4); within
            // each, half goes to its least recoil.
            let share = clock.part(if place == 1 { 0.8 } else { 1.0 });
            let apart = Some(Arc::new(Apart { differ: differ()?, from: from.clone() }));
            let least = Request { apart: apart.clone(), ..Request::new(&share.part(0.5)) }.run(self.space, &free, self.report)?;
            out.count(&least.counts);
            let Some(row) = least.row else { return Ok((rows, least.proven)) };
            for &(i, limit) in &raised {
                self.b.eval.set_limit(i, limit.max(self.q.limited(i, &row)?));
            }
            self.b.eval.set_limit(pace, self.q.limited(pace, &row)?);
            let cap = row.loss * a.loss_ratio;
            self.b.eval.limits.recoil_max = Some(cap);
            let held: Map<String, Value> = self.b.eval.limits.stats.iter().map(|s| (s.id.clone(), json!(s.limit))).collect();
            let found = self.quickest(pace, apart, place, &share, out)?;
            proven &= least.proven && found.proven;
            let row = found.row.unwrap_or(row);
            let mut j = row_json(&row);
            (j["label"], j["status"], j["held"]) = (json!(labels(true)[place]), json!(status(proven)), json!({"recoil_max": cap, "limits": held}));
            if self.report.hook {
                println!("{}", json!({"found": j, "label": labels(true)[place]}));
            }
            rows.push(j);
            from.push(differ()?.config_signature(&row.config));
        }
        Ok((rows, true))
    }
}
