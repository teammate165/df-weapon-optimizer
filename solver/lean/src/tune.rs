//! A layout's best slider positions: branch and bound over every grid position of every slider that counts, pruned by the box
//! bound, with exact scoring at the leaves. The result is the layout's best row in the total order: loss, then the later
//! entries (Lowest Recoil: handling), then price, then the configuration's key, then the sliders' key.
use crate::fold::{self, Tunes};
use crate::jsmath::js_number;
use crate::nodes::Bounder;
use crate::objective::Tail;
use crate::rows::{BoxIn, Contrib, Sched, Timing, TuneControl, BLOCK};
use crate::scorer::{MountedNode, Prepared};
use std::cmp::Ordering;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Instant;

/// A layout: (slot path, item) pairs.
pub type Config = [(String, String)];

/// A scored build.
#[derive(Clone, Debug)]
pub struct Row {
    pub loss: f64,
    /// Priorities 2..N (Lowest Recoil: handling).
    pub tail: Tail,
    pub cost: f64,
    pub config: Vec<(String, String)>,
    pub tunes: Tunes,
    pub config_key: String,
    pub tunes_key: String,
}

impl Row {
    pub fn score(&self) -> f64 {
        100.0 - self.loss
    }
}

/// `compareOrdinaryScores`: loss, then handling, then price.
pub fn compare_scores(a: &Row, b: &Row) -> Ordering {
    let by = |x: f64, y: f64| x.partial_cmp(&y).unwrap_or(Ordering::Equal);
    by(a.loss, b.loss).then_with(|| a.tail.cmp_lex(&b.tail)).then_with(|| by(a.cost, b.cost))
}

/// `compareOrdinaryRows` without seeds: score order, then canonical configuration, then canonical tuning.
pub fn compare_rows(a: &Row, b: &Row) -> Ordering {
    compare_scores(a, b).then_with(|| a.config_key.cmp(&b.config_key)).then_with(|| a.tunes_key.cmp(&b.tunes_key))
}

/// `ordinaryConfigKey`: JSON of the sorted (slot, item) pairs.
pub fn config_key(config: &Config) -> String {
    let mut rows: Vec<&(String, String)> = config.iter().collect();
    rows.sort();
    serde_json::to_string(&rows).unwrap()
}

/// `ordinaryTunesKey`: JSON of sorted paths, each with its sorted (control, position) pairs; empty paths omitted.
pub fn tunes_key(tunes: &Tunes) -> String {
    let text = |s: &str| serde_json::to_string(s).unwrap();
    let mut paths: Vec<_> = tunes.iter().filter(|x| !x.1.is_empty()).collect();
    paths.sort_by_key(|x| x.0);
    let body: Vec<String> = paths.iter().map(|(path, ids)| {
        let mut ids: Vec<_> = ids.iter().collect();
        ids.sort_by_key(|x| x.0);
        let pairs: Vec<String> = ids.iter().map(|(id, v)| format!("[{},{}]", text(id), js_number(**v))).collect();
        format!("[{},[{}]]", text(path), pairs.join(","))
    }).collect();
    format!("[{}]", body.join(","))
}

/// What a tuning is for.
#[derive(Clone, Copy, Default, PartialEq)]
pub enum Aim {
    /// The layout's best row.
    #[default]
    Full,
    /// A build to prune with: once the loss is fixed, sliders that only later entries read stay where they are.
    Look,
    /// The exact loss of a pinned core, and the least first later entry at that loss (`Tuning::pinned`).
    Pin,
}

/// `Aim::Pin`: settings of the loss sliders that share the least loss but not the entry, looked at most.
const SHARED: u32 = 4096;

/// What a tuning is asked, and what it reports. The counters run on over several tunings.
#[derive(Default)]
pub struct Tuning {
    pub aim: Aim,
    /// Rows that rank after this (loss, tail, price) are of no use.
    pub beat: Option<(f64, Tail, f64)>,
    /// Losses above this are of no use; `cut`: one was skipped, so None then says "above the cutoff", not "cannot be scored".
    pub cutoff: Option<f64>,
    pub cut: bool,
    /// Give up once `bounds` reaches this; `over_budget`: the result is not exact and must not be used.
    pub budget: Option<u64>,
    pub over_budget: bool,
    /// Stop early, with `stopped`: the row is then not certified.
    pub deadline: Option<Instant>,
    pub stop: Option<Arc<AtomicBool>>,
    /// The same, from the other threads of a search.
    pub crew: Option<Arc<AtomicBool>>,
    pub stopped: bool,
    pub leaves: u64,
    pub bounds: u64,
    /// `Aim::Pin`: the least loss of a setting of the loss sliders, with the least first later entry at that loss (none below it
    /// was left out unless `tied` passed `SHARED`), and how many had it.
    pub pinned: (f64, f64),
    pub tied: u32,
}

impl Tuning {
    /// After `Aim::Pin` with a row of this loss: the least first later entry of a build that shares the core.
    pub fn first(&self, loss: f64) -> Option<f64> {
        (self.pinned.0 == loss && self.tied <= SHARED && !self.stopped).then_some(self.pinned.1)
    }

    /// Out of time or told to stop?
    fn ends(&mut self) -> bool {
        self.stopped |= self.deadline.is_some_and(|d| Instant::now() >= d) || self.stop.iter().chain(&self.crew).any(|s| s.load(Relaxed));
        self.stopped
    }
}

struct Slider<'a> {
    node: usize,
    control: usize,
    path: &'a str,
    c: &'a TuneControl,
}

/// A layout with its sliders: those the loss reads, then those only a stat limit reads, then the rest.
struct Layout<'a> {
    p: &'a Prepared,
    b: &'a Bounder,
    mounted: &'a [MountedNode],
    config: &'a Config,
    config_key: String,
    cost: f64,
    sched: Sched,
    fixed: Contrib,
    sliders: Vec<Slider<'a>>,
    /// How many the loss reads, and how many the loss or a limit reads.
    losses: usize,
    limits: usize,
}

/// `suffix[i]`: the sum of `hulls[i..]`.
fn suffixes(hulls: &[Contrib]) -> Vec<Contrib> {
    let mut out = vec![Contrib::zero(); hulls.len() + 1];
    for i in (0..hulls.len()).rev() {
        out[i] = out[i + 1].plus(&hulls[i]);
    }
    out
}

impl<'a> Layout<'a> {
    /// None: the layout cannot fire.
    fn new(p: &'a Prepared, b: &'a Bounder, config: &'a Config, mounted: &'a [MountedNode], cost: f64) -> Option<Layout<'a>> {
        let sched = b.layout_sched(p, &b.eval, mounted);
        if let Timing::Infeasible = sched.chart {
            return None;
        }
        let mut sliders: Vec<Slider> = mounted.iter().flat_map(|m| b.nodes[m.node].controls.iter().enumerate()
            .map(|(control, c)| Slider { node: m.node, control, path: &p.model.mounts.nodes[m.node].path, c })).collect();
        // Larger ranges first within each kind. Under stat limits smaller ones go first: a slider whose own positions trade the
        // loss against a limit is then decided before its hull hides the conflict (AN-94 limited), and of the loss sliders those
        // that also write a limit input: until they are decided, coupled pairs let each trade assume another one pays for the
        // limit (M4A1, ADS limit: 2026-12-22).
        let small = b.eval.limits.any();
        sliders.sort_by_key(|s| {
            let size = s.c.distinct.len() as i64;
            (if s.c.loss { 0 } else if s.c.limit { 1 } else { 2 }, !(small && s.c.limited), if small { size } else { -size })
        });
        Some(Layout {
            fixed: mounted.iter().fold(Contrib::zero(), |sum, m| sum.plus(&b.nodes[m.node].fixed)),
            losses: sliders.iter().filter(|s| s.c.loss).count(),
            limits: sliders.iter().filter(|s| s.c.loss || s.c.limit).count(),
            config_key: config_key(config),
            p, b, mounted, config, cost, sched, sliders,
        })
    }

    fn boxed(&self, c: &Contrib) -> BoxIn {
        c.to_box(&self.b.weapon, self.sched.clone(), self.b.mains)
    }

    /// The sliders at grid indices `at`; those past its end where their key sorts first.
    fn tunes(&self, at: &[usize]) -> Tunes {
        let mut t = Tunes::new();
        for (i, s) in self.sliders.iter().enumerate() {
            let k = at.get(i).copied().unwrap_or(s.c.distinct[0]);
            t.entry(s.path.into()).or_default().insert(s.c.tune_id.clone(), s.c.grid[k]);
        }
        t
    }

    fn row(&self, tunes: Tunes, (loss, tail): (f64, Tail)) -> Row {
        Row { loss, tail, cost: self.cost, config: self.config.to_vec(), tunes_key: tunes_key(&tunes), tunes, config_key: self.config_key.clone() }
    }

    /// Limit-restricted hulls (stat limits only; proof in `docs/optimization/pruning_proofs.md`, "Limit-restricted hulls"). For
    /// each slider after `depth` and before `end`, keep only the positions whose box (the prefix `acc`, slider `depth` and every
    /// other open slider at its current hull) can still meet the limits; a completion that meets them uses only such positions.
    /// None: no completion of this prefix does.
    fn restrict(&self, acc: &Contrib, hulls: &[Contrib], depth: usize, end: usize, bounds: &mut u64) -> Option<Vec<Contrib>> {
        let (n, eval) = (self.sliders.len(), &self.b.eval);
        let mut h = hulls.to_vec();
        // Per slider, the run of positions not yet refuted: a later pass only tests smaller boxes.
        let mut runs: Vec<(usize, usize)> = self.sliders.iter().map(|s| (0, s.c.distinct.len())).collect();
        // Repeat until no hull narrows: a narrowed hull tightens every other slider's test. One pass left two-sided bands (each
        // limit with a floor) to an exhaustive walk: 2M bounds per pinned tuning (2026-12-21).
        for _ in 0..8 {
            let mut post = vec![Contrib::zero(); n + 1];
            for i in (depth..n).rev() {
                post[i] = post[i + 1].plus(&h[i]);
            }
            let mut pre = acc.plus(&h[depth]);
            let mut narrowed = false;
            for j in depth + 1..end.min(n) {
                let c = self.sliders[j].c;
                // Skipping a slider only leaves its hull wider. One that writes no limit input is rarely narrowed (only through a
                // coupled pair), and testing those was most of a pinned tuning's time (AKM, ADS limit: 2026-12-22).
                if !(c.limited || eval.limits.recoil_max.is_some() && (c.loss || eval.objective.custom && c.limit)) && eval.limits.pattern_max.is_none() {
                    pre = pre.plus(&h[j]);
                    continue;
                }
                let others = pre.plus(&post[j + 1]);
                let mut possible = |part: &Contrib| {
                    *bounds += 1;
                    let bx = self.boxed(&others.plus(part));
                    // A recoil cap pulls the sliders against the limits: each position must leave room for both.
                    match eval.limits.recoil_max {
                        Some(_) => eval.bound_until(self.p, &bx, f64::NEG_INFINITY).is_some(),
                        None => eval.possible(self.p, &bx),
                    }
                };
                // Cut the refuted positions off each end, a whole block at a time where its hull is refuted. What lies between the
                // outermost admissible positions stays untested: the hull spans it anyway.
                let (mut lo, mut hi) = runs[j];
                while lo < hi && !possible(&c.points[c.distinct[lo]]) {
                    lo += 1;
                    while lo < hi && lo % BLOCK == 0 && !possible(&c.blocks[lo / BLOCK]) {
                        lo += BLOCK;
                    }
                }
                while lo < hi && !possible(&c.points[c.distinct[hi - 1]]) {
                    hi -= 1;
                    while lo < hi && hi % BLOCK == 0 && !possible(&c.blocks[hi / BLOCK - 1]) {
                        hi = hi.saturating_sub(BLOCK);
                    }
                }
                if lo >= hi {
                    return None;
                }
                if (lo, hi) != runs[j] {
                    runs[j] = (lo, hi);
                    let run = &c.distinct[lo..hi];
                    let hull = run[1..].iter().fold(c.points[run[0]], |x, &k| x.hull(&c.points[k]));
                    narrowed |= hull != h[j];
                    h[j] = hull;
                }
                pre = pre.plus(&h[j]);
            }
            if !narrowed {
                break;
            }
        }
        Some(h)
    }
}

/// The search over one layout's sliders.
struct Walk<'a, 's> {
    l: &'a Layout<'a>,
    t: &'s mut Tuning,
    /// Grid index per decided slider.
    at: Vec<usize>,
    best: Option<Row>,
    /// Once every loss slider is decided: the loss, and the whole tail when no other slider writes one of its inputs.
    loss: Option<f64>,
    known: Option<Tail>,
    tail_fixed: bool,
    /// Can another first entry round to the best row's loss (`Objective::least_key`)?
    shared: bool,
}

/// The sliders that only later entries read, in the order of `tunes_key`.
struct Rest {
    order: Vec<usize>,
    positions: Vec<Vec<usize>>,
    suffix: Vec<Contrib>,
    /// The layout's best tail at this loss so far: one above it cannot win.
    ceiling: Option<Tail>,
}

impl Walk<'_, '_> {
    fn offer(&mut self, row: Row) {
        if self.best.as_ref().is_none_or(|b| compare_rows(&row, b).is_lt()) {
            let objective = &self.l.b.eval.objective;
            self.shared = objective.custom && objective.least_key(row.tail.values()[0]) != row.tail.values()[0];
            self.best = Some(row);
        }
    }

    /// The loss above which a tuning is of no use.
    fn target(&self) -> f64 {
        self.best.as_ref().map_or(f64::INFINITY, |x| x.loss).min(self.t.cutoff.unwrap_or(f64::INFINITY))
    }

    /// Every slider before `depth` is set, and adds up to `acc` with the parts; the others' hulls.
    fn descend(&mut self, depth: usize, acc: Contrib, hulls: &[Contrib]) -> Result<(), String> {
        let l = self.l;
        let (p, b, custom, limited) = (l.p, l.b, l.b.eval.objective.custom, l.b.eval.limits.any());
        if depth == l.losses {
            // The loss is exact now: the rest change only limit values and later entries.
            let Some((loss, tail)) = b.exact_unlimited(p, l.mounted, &l.tunes(&self.at))? else { return Ok(()) };
            if self.best.as_ref().is_some_and(|x| loss > x.loss) {
                return Ok(());
            }
            if self.t.cutoff.is_some_and(|c| loss > c) {
                self.t.cut = true;
                return Ok(());
            }
            if self.t.aim == Aim::Pin {
                let key = tail.values()[0];
                match loss.total_cmp(&self.t.pinned.0) {
                    Ordering::Less => (self.t.pinned, self.t.tied) = ((loss, key), 1),
                    Ordering::Equal => (self.t.pinned.1, self.t.tied) = (self.t.pinned.1.min(key), self.t.tied + 1),
                    Ordering::Greater => {}
                }
            }
            self.loss = Some(loss);
            self.known = self.tail_fixed.then_some(tail);
        }
        // Without a full tail to find, the limit sliders are still set first; otherwise they too go to `finish`: they often tie on
        // the whole tail (a lone gun kick entry under an ADS limit walked 101^4 of them, 2026-12-23).
        let quick = self.t.aim != Aim::Full;
        if custom && depth < l.sliders.len() && depth == if quick { l.limits } else { l.losses } {
            if !quick {
                return if self.t.stopped || self.t.over_budget { Ok(()) } else { self.finish(depth, acc) };
            }
            // The sliders left write no loss or limit input: every completion meets the limits or none does.
            let tunes = l.tunes(&self.at);
            if let Some(x) = b.exact(p, l.mounted, &tunes)? {
                self.offer(l.row(tunes, x));
            }
            return Ok(());
        }
        // Every limit input is set: if these positions miss a limit, so does every completion.
        if depth == l.limits && depth < l.sliders.len() && limited && b.exact(p, l.mounted, &l.tunes(&self.at))?.is_none() {
            return Ok(());
        }
        if depth == l.sliders.len() {
            self.t.leaves += 1;
            let tunes = l.tunes(&self.at);
            if let Some(x) = b.exact(p, l.mounted, &tunes)? {
                self.offer(l.row(tunes, x));
            }
            return Ok(());
        }
        self.t.over_budget |= self.t.budget.is_some_and(|b| self.t.bounds >= b);
        if self.t.over_budget || self.t.ends() {
            return Ok(());
        }
        // After a slider that writes no limit input, the parent's narrowed hulls stand.
        let narrow = depth == 0 || l.sliders[depth - 1].c.limited || b.eval.limits.pattern_max.is_some() || b.eval.limits.recoil_max.is_some();
        let restricted;
        let hulls = if narrow && limited && depth + 1 < l.limits {
            let Some(h) = l.restrict(&acc, hulls, depth, l.limits, &mut self.t.bounds) else { return Ok(()) };
            restricted = h;
            &restricted[..]
        } else {
            hulls
        };
        let rest = hulls[depth + 1..].iter().rev().fold(Contrib::zero(), |sum, h| sum.plus(h));
        let c = l.sliders[depth].c;
        // Best bound last, over blocks and positions: a block's bound holds for each of its positions, so a pruned block needs no
        // bound per position. `Err(j)`: block j; `Ok(k)`: position k.
        let mut children: Vec<(f64, Tail, Result<usize, usize>, Contrib)> = Vec::with_capacity(c.distinct.len());
        let expand = |of: Option<usize>, target: f64, children: &mut Vec<_>, bounds: &mut u64| {
            let mut push = |child: Result<usize, usize>, part: &Contrib| {
                let next = acc.plus(part);
                *bounds += 1;
                if let Some(x) = b.eval.bound_until(p, &l.boxed(&next.plus(&rest)), target) {
                    children.push((x.loss, x.tail, child, next));
                }
            };
            match of {
                None if c.distinct.len() > 2 * BLOCK => c.blocks.iter().enumerate().for_each(|(j, h)| push(Err(j), h)),
                None => c.distinct.iter().for_each(|&k| push(Ok(k), &c.points[k])),
                Some(j) => c.distinct.chunks(BLOCK).nth(j).unwrap().iter().for_each(|&k| push(Ok(k), &c.points[k])),
            }
            children.sort_by(|a, c| c.0.total_cmp(&a.0).then(c.1.total_cmp(&a.1)));
        };
        expand(None, self.target(), &mut children, &mut self.t.bounds);
        while let Some((loss, tail, child, next)) = children.pop() {
            if self.t.cutoff.is_some_and(|c| loss > c) {
                self.t.cut = true;
                continue;
            }
            if self.useless(depth, loss, &tail) {
                continue;
            }
            match child {
                Err(j) => expand(Some(j), self.target(), &mut children, &mut self.t.bounds),
                Ok(k) => {
                    self.at.truncate(depth);
                    self.at.push(k);
                    let (loss, known) = (self.loss, self.known);
                    self.descend(depth + 1, next, hulls)?;
                    self.at.truncate(depth);
                    (self.loss, self.known) = (loss, known);
                }
            }
        }
        Ok(())
    }

    /// Can a box with these bounds hold nothing that `aim` still needs?
    fn useless(&self, depth: usize, loss: f64, tail: &Tail) -> bool {
        // Rows rank by loss, tail, price.
        let after = |l: f64, t: &Tail| loss > l || loss == l && tail.cmp_lex(t).is_gt();
        if self.t.beat.as_ref().is_some_and(|(l, t, price)| after(*l, t) || loss == *l && self.l.cost > *price && tail.cmp_lex(t).is_eq()) {
            return true;
        }
        let Some(best) = &self.best else { return false };
        let aim = self.t.aim;
        let tied = self.loss == Some(best.loss);
        loss > best.loss
            || aim == Aim::Full && after(best.loss, &best.tail)
            // Another setting with the same loss tells nothing new, unless its first entry can be lower.
            || aim == Aim::Pin && loss >= best.loss && (!self.shared || self.t.tied > SHARED)
            // One that cannot beat the row's tail adds nothing. Ties on ADS time (whole ms) walked 101^4 positions (M4A1, gun kick
            // then ADS time: 4 s per proposal).
            || aim == Aim::Look && tied && tail.lift_first(best.tail.values()[0]).cmp_lex(&best.tail).is_ge()
            // Pins read only the loss and the entry it fixes: once a row meets the limits at this loss, the other completions
            // change nothing they need. The same when the loss fixes the whole tail.
            || depth >= self.l.losses && tied && (aim == Aim::Pin || aim == Aim::Look && self.tail_fixed || best.tail.cmp_lex(tail).is_lt())
    }

    /// Custom: the sliders `start..` under a fixed loss. Later entries are often whole numbers (ADS time in ms), so many tunings
    /// tie on the whole tail and `tunes_key` decides: a best-first walk then visits every tied tuning (AKM lowest gun kick, then
    /// ADS time: 3 s per layout). Pass 1 finds the best tail; pass 2 walks the sliders in `tunes_key` order (sorted path, then
    /// tune id; each position's key text with the separator that follows it) and stops at the first tuning that reaches that
    /// tail, the smallest key among them. Without a slider that writes a tail input (`known`) pass 1 is skipped, and a walk that
    /// reaches no tuning means none meets the limits.
    fn finish(&mut self, start: usize, acc: Contrib) -> Result<(), String> {
        let l = self.l;
        let loss = self.loss.unwrap();
        let id = |i: usize| (l.sliders[i].path, &l.sliders[i].c.tune_id);
        let mut order: Vec<usize> = (start..l.sliders.len()).collect();
        order.sort_by(|&x, &y| id(x).cmp(&id(y)));
        let positions = order.iter().map(|&i| {
            let last = !(0..l.sliders.len()).any(|o| id(o).0 == id(i).0 && id(o).1 > id(i).1);
            let mut ks = l.sliders[i].c.distinct.clone();
            ks.sort_by_cached_key(|&k| js_number(l.sliders[i].c.grid[k]) + if last { "]" } else { "," });
            ks
        }).collect();
        let suffix = suffixes(&order.iter().map(|&i| l.sliders[i].c.hull).collect::<Vec<_>>());
        let rest = Rest { order, positions, suffix, ceiling: self.best.as_ref().filter(|b| b.loss == loss).map(|b| b.tail) };
        self.at.resize(l.sliders.len(), 0);
        let mut least = self.known;
        if least.is_none() {
            self.tails(0, acc, &rest, None, &mut least)?;
        }
        let Some(tail) = least else { return Ok(()) };
        if self.t.stopped || self.best.as_ref().is_some_and(|b| loss > b.loss || loss == b.loss && tail.cmp_lex(&b.tail).is_gt()) {
            return Ok(());
        }
        if !self.tails(0, acc, &rest, Some(&tail), &mut None)? {
            // A stop leaves the walk short of the tail: nothing found, not an error.
            return if self.t.stopped || self.known.is_some() { Ok(()) } else { Err("no tuning reaches the best tail".into()) };
        }
        let tunes = l.tunes(&self.at);
        let x = l.b.exact(l.p, l.mounted, &tunes)?.ok_or("the best tuning has no score")?;
        self.offer(l.row(tunes, x));
        Ok(())
    }

    /// With a `target`: is there a tuning with that tail? The first is left in `at`. Without: the least tail goes to `least`.
    fn tails(&mut self, j: usize, acc: Contrib, r: &Rest, target: Option<&Tail>, least: &mut Option<Tail>) -> Result<bool, String> {
        let l = self.l;
        if j == r.order.len() {
            self.t.leaves += 1;
            let Some((_, tail)) = l.b.exact(l.p, l.mounted, &l.tunes(&self.at))? else { return Ok(false) };
            if target.is_none() && least.as_ref().is_none_or(|x| tail.cmp_lex(x).is_lt()) {
                *least = Some(tail);
            }
            return Ok(target.is_some_and(|t| tail.cmp_lex(t).is_eq()));
        }
        if self.t.ends() {
            return Ok(false);
        }
        let c = l.sliders[r.order[j]].c;
        let mut children: Vec<(Tail, usize, Contrib)> = Vec::with_capacity(r.positions[j].len());
        for &k in &r.positions[j] {
            let next = acc.plus(&c.points[k]);
            self.t.bounds += 1;
            if let Some(x) = l.b.eval.bound(l.p, &l.boxed(&next.plus(&r.suffix[j + 1]))) {
                children.push((x.tail, k, next));
            }
        }
        if target.is_none() {
            children.sort_by(|a, c| a.0.cmp_lex(&c.0));
        }
        for (tail, k, next) in children {
            // The loss is fixed here, so is the first entry: lift the bound's widened one to it.
            let tail = target.or(least.as_ref()).map_or(tail, |t| tail.lift_first(t.values()[0]));
            let keep = match target {
                Some(t) => tail.cmp_lex(t).is_le(),
                None => least.as_ref().is_none_or(|x| tail.cmp_lex(x).is_lt()) && r.ceiling.as_ref().is_none_or(|c| tail.cmp_lex(c).is_le()),
            };
            if keep {
                self.at[r.order[j]] = k;
                if self.tails(j + 1, next, r, target, least)? {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }
}

/// The best row of a layout, or None when it cannot be scored (see also `Tuning::cut`).
pub fn best_tuning(p: &Prepared, b: &Bounder, config: &Config, mounted: &[MountedNode], cost: f64, t: &mut Tuning) -> Result<Option<Row>, String> {
    let Some(l) = Layout::new(p, b, config, mounted, cost) else { return Ok(None) };
    let hulls: Vec<Contrib> = l.sliders.iter().map(|s| s.c.hull).collect();
    let tail_fixed = b.eval.objective.custom && !l.sliders[l.losses..].iter().any(|s| s.c.handling) && !mounted.iter().any(|m| b.nodes[m.node].timing_tuned);
    (t.pinned, t.tied) = ((f64::INFINITY, f64::INFINITY), 0);
    let mut w = Walk { l: &l, t, at: Vec::new(), best: None, loss: None, known: None, tail_fixed, shared: false };
    w.descend(0, l.fixed, &hulls)?;
    Ok(w.best)
}

/// The least (loss, first tail entry) of a layout over its loss sliders, stat limits ignored: a lower bound for every build that
/// shares the layout's goal core (`Bounder::goal_core`). None when it cannot be scored, or takes more than `GOAL_BUDGET` bounds.
pub fn goal_floor(p: &Prepared, b: &Bounder, mounted: &[MountedNode]) -> Result<Option<(f64, f64)>, String> {
    const GOAL_BUDGET: u32 = 20_000;
    let Some(l) = Layout::new(p, b, &[], mounted, 0.0) else { return Ok(None) };
    // Boxes hold the loss sliders alone: the others do not reach the loss.
    let suffix = suffixes(&l.sliders[..l.losses].iter().map(|s| s.c.hull).collect::<Vec<_>>());
    let mut best: Option<(f64, f64)> = None;
    let mut open = vec![(f64::NEG_INFINITY, Vec::<usize>::new(), l.fixed)];
    let mut bounds = 0;
    // Another key may round to the best loss (`Objective::least_key`): then every tie is walked for the least one.
    let (mut shared, mut all) = (false, false);
    loop {
        let Some((bound, at, acc)) = open.pop() else {
            if !shared || all {
                return Ok(best);
            }
            (all, open) = (true, vec![(f64::NEG_INFINITY, Vec::new(), l.fixed)]);
            continue;
        };
        if best.is_some_and(|x| if all { bound > x.0 } else { bound >= x.0 }) {
            continue;
        }
        if at.len() == l.losses {
            let Some((loss, tail)) = b.exact_unlimited(p, mounted, &l.tunes(&at))? else { return Ok(None) };
            let key = tail.values()[0];
            if best.is_none_or(|x| loss < x.0 || loss == x.0 && key < x.1) {
                best = Some((loss, key));
                shared = b.eval.objective.least_key(key) != key;
            }
            continue;
        }
        let (from, c) = (open.len(), l.sliders[at.len()].c);
        for &k in &c.distinct {
            bounds += 1;
            let next = acc.plus(&c.points[k]);
            // No bound: unscorable at some position, so nothing is claimed.
            let Some(x) = b.eval.bound_unlimited(p, &l.boxed(&next.plus(&suffix[at.len() + 1]))) else { return Ok(None) };
            open.push((x.loss, [&at[..], &[k]].concat(), next));
        }
        if bounds > GOAL_BUDGET {
            return Ok(None);
        }
        open[from..].sort_by(|x, y| y.0.total_cmp(&x.0)); // depth first, least bound first
    }
}

/// `polish`: tunings scored at most.
const POLISH_TRIES: u64 = 400;

/// A trade's tuning near `mix` (`Priced::sliders`) with recoil at most `cap` and the goal below `goal`: the nearest positions,
/// then one slider or two at a time while that helps. Every try is scored exactly; None says nothing.
#[allow(clippy::too_many_arguments)]
pub fn polish(p: &Prepared, b: &Bounder, config: &Config, mounted: &[MountedNode], cost: f64, mix: &[(usize, usize, f64, f64)], goal: f64, cap: f64) -> Result<Option<Row>, String> {
    let Some(l) = Layout::new(p, b, config, mounted, cost) else { return Ok(None) };
    // Per slider its positions by grid value.
    let lines: Vec<Vec<usize>> = l.sliders.iter().map(|s| { let mut k = s.c.distinct.clone(); k.sort_by(|&x, &y| s.c.grid[x].total_cmp(&s.c.grid[y])); k }).collect();
    let mut at: Vec<usize> = l.sliders.iter().zip(&lines).map(|(s, line)| {
        let (sum, share) = mix.iter().filter(|x| (x.0, x.1) == (s.node, s.control)).fold((0.0, 0.0), |r, x| (r.0 + x.2 * x.3, r.1 + x.3));
        let off = |k: usize| (s.c.grid[line[k]] - sum / share).abs();
        if (s.c.loss || s.c.limited) && share > 0.0 { (0..line.len()).min_by(|&x, &y| off(x).total_cmp(&off(y))).unwrap() } else { line.iter().position(|&k| k == s.c.distinct[0]).unwrap() }
    }).collect();
    let tunes_at = |at: &[usize]| l.tunes(&at.iter().zip(&lines).map(|(&i, line)| line[i]).collect::<Vec<_>>());
    // How far the worst of goal, recoil and stat limits is over what is asked; below 0 it is a build that was sought. The
    // limits are read only where the rest is below `least`.
    let miss = |at: &[usize], least: f64| -> Result<f64, String> {
        let tunes = tunes_at(at);
        let x = b.exact_unlimited(p, mounted, &tunes)?.map_or(f64::INFINITY, |(_, t)| (t.values()[0] / goal).ln().max(0.5 * (t.values()[1] / cap).ln()));
        if x >= least { return Ok(x); }
        Ok(x.max(b.eval.limits.past(p, &fold::evaluate(p, mounted, &tunes)?)?.unwrap_or(x)))
    };
    let mut best = miss(&at, f64::INFINITY)?;
    let moving: Vec<usize> = (0..at.len()).filter(|&i| (l.sliders[i].c.loss || l.sliders[i].c.limited) && lines[i].len() > 1).collect();
    let single = moving.iter().flat_map(|&i| [-1i64, 1].map(|d| vec![(i, d)]));
    let double = moving.iter().enumerate().flat_map(|(n, &i)| moving[n + 1..].iter().flat_map(move |&j| [(-1i64, 1i64), (1, -1), (1, 1), (-1, -1)].map(|(d, e)| vec![(i, d), (j, e)])));
    let moves: Vec<Vec<(usize, i64)>> = single.chain(double).collect();
    let mut tries = POLISH_TRIES;
    'step: for step in [8i64, 3, 1] {
        let (mut k, mut quiet) = (0, 0);
        while quiet < moves.len() {
            if tries == 0 { break 'step; }
            let mut next = at.clone();
            for &(i, d) in &moves[k] { next[i] = (next[i] as i64 + d * step).clamp(0, lines[i].len() as i64 - 1) as usize; }
            if next != at {
                tries -= 1;
                let x = miss(&next, best)?;
                // The same move again while it helps.
                if x < best - 1e-9 { (at, best, quiet) = (next, x, 0); continue; }
            }
            (k, quiet) = ((k + 1) % moves.len(), quiet + 1);
        }
    }
    if best >= 0.0 { return Ok(None); }
    let tunes = tunes_at(&at);
    Ok(b.exact(p, mounted, &tunes)?.map(|x| l.row(tunes, x)))
}

/// Soundness sampling: one random tuning of a layout: what it adds up to, its schedule, its sliders and its exact (loss, tail),
/// when it can be scored.
#[allow(clippy::type_complexity)]
pub fn sample_point(p: &Prepared, b: &Bounder, mounted: &[MountedNode], next: &mut dyn FnMut(usize) -> usize) -> Result<Option<(Contrib, Sched, Tunes, (f64, Tail))>, String> {
    let Some(l) = Layout::new(p, b, &[], mounted, 0.0) else { return Ok(None) };
    let at: Vec<usize> = l.sliders.iter().map(|s| next(s.c.grid.len())).collect();
    let sum = l.sliders.iter().zip(&at).fold(l.fixed, |sum, (s, &k)| sum.plus(&s.c.points[k]));
    let tunes = l.tunes(&at);
    Ok(b.exact(p, mounted, &tunes)?.map(|x| (sum, l.sched, tunes, x)))
}
