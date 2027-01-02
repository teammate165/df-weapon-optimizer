//! All-Round: the least felt recoil times a stat (the goal) within the limits, by a loop of questions, each "is there a build with
//! recoil at most X and a goal below Y?". What one question closes stays closed for every tighter one (`Tree`).
use crate::bounds::BestSoFar;
use crate::differ::{Apart, Differ};
use crate::find::Finder;
use crate::legal::{Legality, UNDECIDED};
use crate::nodes::Bounder;
use crate::objective::{Objective, TermSpec};
use crate::request::{Question, QuickSpec, Steady};
use crate::search::{Clock, Node, Report, Request, Search, Space};
use crate::solve::{labels, prepare, row_json, space, Options, Outcome};
use crate::stats::Limits;
use crate::tune::{compare_rows, Row};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::Arc;

/// The loop closes in on the best trade to this factor, then to the asked precision in one search.
const TRADE_STEP: f64 = 1.01;
/// The tie-break stops at a build whose felt recoil is proven within this factor of the steadiest's.
const STEADY_STEP: f64 = 0.99;
/// It leaves out steadier builds whose trade misses the slack by less than this factor: a proof up to the exact threshold tunes
/// builds that miss it by a hair for a minute (M16A4 with a sight).
const STEADY_PRECISION: f64 = 1.002;
/// Within a question for one build, goals count as lower from this factor on: speed only.
const GOAL_PRECISION: f64 = 1.002;
/// The first bold goal is halfway (in ln) to this share of the first build's, and the nodes one may take: speed only.
const BOLDEST: f64 = 0.5;
const BOLD_NODES: u64 = 500;
/// The first goal asked of an alternate is this much above the greatest one proven to have no build: speed only.
const FIRST_REACH: f64 = 1.2;
/// Balanced is certified when no price between Min's and Max's has a build that does better by over 3% of its trade.
const TIER_PRECISION: f64 = 1.03;

fn goal_of(loss: f64, pace: f64) -> f64 {
    loss.sqrt() * pace
}

/// All that a trade's questions know (`pruning_proofs.md`, "One tree"): every legal build lies below a branch, and a closed branch
/// holds none within its recoil cap whose goal is below its cutoff.
#[derive(Default, Clone)]
struct Tree(Vec<Branch>);

#[derive(Clone)]
struct Branch {
    node: Node,
    closed: bool,
    /// The question it was bounded or closed under.
    cap: f64,
    cutoff: f64,
}

impl Tree {
    /// Take the branches that may hold a build within `cap` with a goal below `cutoff`.
    fn ask(&mut self, cap: f64, cutoff: f64) -> Vec<Node> {
        let holds = |b: &Branch| b.cap >= cap && b.cutoff >= cutoff;
        let (done, open): (Vec<Branch>, Vec<Branch>) = std::mem::take(&mut self.0).into_iter().partition(|b| b.closed && holds(b));
        self.0 = done;
        open.into_iter().map(|b| if holds(&b) { b.node.tighter() } else { b.node.bare() }).collect()
    }

    fn tell(&mut self, cap: f64, cutoff: f64, open: Vec<Node>, closed: Vec<Node>) {
        let of = |closed: bool| move |node: Node| Branch { node, closed, cap, cutoff };
        self.0.extend(open.into_iter().map(of(false)).chain(closed.into_iter().map(of(true))));
    }
}

/// The bounds of a trade's questions, and what they have shown.
struct Questions {
    one: Bounder,
    goal: Arc<AtomicU64>,
    tree: Tree,
}

/// One question's answer. `proven`: no such build.
struct Reply {
    row: Option<Row>,
    proven: bool,
    /// No loss of the trade's objective below this.
    lower: f64,
}

/// The bounds a trade starts from, whatever the budget and the limits' values.
struct Bases {
    recoil: Bounder,
    goal: Bounder,
}

impl Bases {
    /// `recoil`: the bounds of the question itself.
    fn new(q: &Question, legality: &Legality, recoil: Bounder) -> Result<Bases, String> {
        let specs = [format!("trade:{}", q.limits.stats[q.quick_stat()?].id), "perceivedRecoil".into()].map(|stat| TermSpec { stat, direction: "lower".into() });
        let goal = q.bounder(legality, q.limits.clone(), Objective::parse(&q.p, &specs)?, q.budget()?)?;
        Ok(Bases { recoil, goal })
    }
}

struct Trade<'a> {
    q: &'a Question,
    bases: &'a Bases,
    precision: f64,
    steady: Option<&'a Steady>,
    space: &'a Space<'a>,
    report: Report<'a>,
    /// The stat limit the goal reads.
    i: usize,
    /// Scores builds under the plain limits.
    b: Bounder,
    apart: Option<Arc<Apart>>,
    /// Prints each better build under this label, for hosts that stop the search from outside.
    label: Option<&'static str>,
    ask: Option<Questions>,
    /// `Request::most` and `hasty` of the next question.
    most: Option<u64>,
    hasty: bool,
    /// True of all these builds, so of any part of them: none has less recoil, none a lower goal, and these were found.
    foot: f64,
    none: f64,
    seen: Vec<(Row, f64)>,
    out: Outcome,
}

/// What a trade came to.
#[derive(Default)]
struct Pick {
    row: Option<Row>,
    pace: f64,
    /// No build has a goal below this.
    below: f64,
    proven: bool,
    /// The tie-break is proven.
    steady: bool,
    /// Proven: no build at all.
    empty: bool,
}

impl<'a> Trade<'a> {
    fn new(q: &'a Question, spec: &'a QuickSpec, space: &'a Space<'a>, report: Report<'a>, bases: &'a Bases, limits: &Limits, budget: f64) -> Result<Trade<'a>, String> {
        let mut b = bases.recoil.with_budget(&q.p, space.legality, budget)?;
        b.eval.set_limits(limits);
        Ok(Trade { q, bases, precision: spec.precision, steady: spec.steady.as_ref(), space, report, i: q.quick_stat()?, b,
            apart: None, label: None, ask: None, most: None, hasty: false, foot: 0.0, none: 0.0, seen: Vec::new(), out: Outcome::default() })
    }

    fn cap(&self) -> f64 {
        self.b.eval.limits.recoil_max.unwrap()
    }

    /// The best trade, then the tie-break. `known`: a proven one with at least this budget that costs no more than it.
    fn best(&mut self, known: Option<Pick>, clock: &Clock) -> Result<Pick, String> {
        let (cap, any) = (self.cap(), self.b.eval.limits.stats[self.i].limit);
        let carried = self.foot > 0.0 && known.is_none();
        let fresh = !carried && known.is_none();
        let mut best;
        if let Some(k) = known {
            self.none = k.below;
            best = k.row.map(|r| (r, k.pace));
        } else if carried {
            best = self.seen.iter().filter(|x| self.apart.as_ref().is_none_or(|a| a.takes(&self.space.p.model.mounts, &x.0.config)))
                .min_by(|x, y| goal_of(x.0.loss, x.1).total_cmp(&goal_of(y.0.loss, y.1))).cloned();
        } else {
            // A first build, and a recoil no build is below: the foot.
            let x = Request { first: true, dive: Some(0), apart: self.apart.clone(), ..Request::new(clock) }.run(self.space, &self.b, self.report)?;
            self.out.count(&x.counts);
            let Some(row) = x.row else { return Ok(Pick { pace: any, empty: x.proven, ..Pick::default() }) };
            self.foot = x.lower.min(row.loss);
            if self.foot < cap * 1e-3 {
                // The first bound says little, so find the least recoil itself.
                let x = Request { apart: self.apart.clone(), ..Request::new(clock) }.run(self.space, &self.b, self.report)?;
                self.out.count(&x.counts);
                self.foot = x.lower;
            }
            best = Some((row.clone(), self.q.limited(self.i, &row)?));
        }
        if !(self.foot > 0.0) {
            return Err("a trade needs a least recoil above 0".into());
        }
        self.foot = self.foot.min(cap);
        eprintln!("trade: least recoil at least {:.4}, first goal {:?}", self.foot, best.as_ref().map(|x| goal_of(x.0.loss, x.1)));
        if self.ask.is_none() {
            self.ask = Some(self.questions(GOAL_PRECISION, None)?);
        }
        // A tree from a better result helps only when that search settled this trade too: else the goals are higher, and nearly every
        // closed branch opens again.
        if best.as_ref().is_none_or(|x| self.none < goal_of(x.0.loss, x.1) / TRADE_STEP * (1.0 - 1e-12)) {
            self.ask.as_mut().unwrap().tree = Tree::default();
        }
        // Every build within the limits has a goal below this. No build that differs enough was seen: ask ever further above what is
        // proven to have none.
        let ceiling = goal_of(cap, any) * 1.001;
        let mut reach = FIRST_REACH;
        while best.is_none() && !clock.over() && self.none < ceiling {
            let aim = (self.none * reach).min(ceiling);
            reach *= reach;
            let x = self.seek(cap, aim * GOAL_PRECISION, GOAL_PRECISION, true, clock)?;
            if x.proven {
                self.none = aim;
            }
            best = x.row.map(|r| self.rescored(r)).transpose()?;
        }
        let Some((mut best, mut pace)) = best else { return Ok(Pick { pace: any, empty: self.none >= ceiling, ..Pick::default() }) };
        self.show(&best);
        self.seen.push((best.clone(), pace));
        // Ask for a build at a lower goal until there is provably none a step below the best. Bold goals first, by halving what is left
        // down to `low`: one far out of reach is refuted at once, and one in reach skips the builds between.
        let wide = self.precision.max(TRADE_STEP);
        let mut low = if carried { self.none } else { goal_of(best.loss, pace) * if fresh { BOLDEST } else { 1.0 } };
        // Goals of the last step that got stuck (`Request::hasty`). Any goal from there up to the best build's proves as much.
        let mut stuck = 0;
        while !clock.over() {
            let high = goal_of(best.loss, pace);
            if self.none >= high / wide * (1.0 - 1e-12) {
                break;
            }
            let bold = low * wide * wide < high;
            let aim = if bold { (low * high).sqrt() } else if stuck == 1 { high / wide.sqrt() } else { high / wide };
            (self.most, self.hasty) = (bold.then_some(BOLD_NODES), bold || stuck < 2);
            let x = self.seek(cap, aim * GOAL_PRECISION, GOAL_PRECISION, true, clock)?;
            if let Some(r) = x.row {
                (best, pace) = self.found(r)?;
                stuck = 0;
            } else {
                low = low.max(aim);
                stuck += usize::from(!bold && !x.proven);
                if x.proven {
                    self.none = self.none.max(aim);
                }
            }
        }
        if self.precision < wide && !clock.over() {
            let own = goal_of(best.loss, pace);
            let x = self.seek(cap, own, self.precision, false, clock)?;
            if let Some(r) = x.row {
                let got = r.tail.values()[0];
                let (r, own_pace) = self.rescored(r)?;
                // Equal goals: recoil, then price, as inside the search; Lowest Recoil's handling does not count.
                if got < own || got == own && compare_rows(&Row { tail: best.tail, ..r.clone() }, &best).is_lt() {
                    (best, pace) = (r, own_pace);
                }
            }
            if x.proven {
                self.none = goal_of(best.loss, pace) / self.precision;
            } else {
                let stock = self.ask.as_ref().unwrap().one.eval.objective.stock_primary;
                self.none = self.none.max(x.lower * stock / 100.0 * (1.0 - 1e-12));
            }
        }
        // `Bounder::alike`: a build may miss the cutoff by the rounding of a float sum.
        let goal = goal_of(best.loss, pace);
        let below = self.none.min(goal) * if self.precision > 1.0 { 1.0 - 1e-12 } else { 1.0 };
        let proven = below >= goal / self.precision * (1.0 - 1e-11);
        self.none = below;
        let mut steady = false;
        if let Some(s) = self.steady.filter(|_| proven) {
            (best, pace, steady) = self.steadiest(best, pace, goal * s.slack, s.floor, clock)?;
        }
        Ok(Pick { row: Some(best), pace, below, proven, steady, empty: false })
    }

    /// The least recoil among the builds whose goal is at most `most`, to 1% of felt recoil: each cap has a build that good, or
    /// provably none. Then the best trade no less steady.
    fn steadiest(&mut self, mut best: Row, mut pace: f64, most: f64, floor: f64, clock: &Clock) -> Result<(Row, f64, bool), String> {
        let mut proven = true;
        while best.loss > floor {
            if clock.over() {
                proven = false;
                break;
            }
            // Each cap is tighter than the last, so what one closes stays closed.
            let x = self.seek(best.loss * STEADY_STEP * STEADY_STEP, most, STEADY_PRECISION, true, clock)?;
            match x.row {
                Some(r) => (best, pace) = self.found(r)?,
                None if x.proven => break,
                None => {}
            }
        }
        if !clock.over() {
            if let Some(r) = self.seek(best.loss, goal_of(best.loss, pace), self.precision, false, clock)?.row {
                (best, pace) = self.rescored(r)?;
            }
        }
        Ok((best, pace, proven))
    }

    /// Builds with recoil at most `cap` and a goal at or below `from`: the first one found, or the best.
    fn seek(&mut self, cap: f64, from: f64, precision: f64, first: bool, clock: &Clock) -> Result<Reply, String> {
        let (most, hasty) = (self.most.take(), std::mem::take(&mut self.hasty));
        let a = self.ask.as_mut().unwrap();
        a.one.eval.limits.recoil_max = Some(cap);
        let shared = a.one.eval.best_so_far.as_mut().unwrap();
        (shared.precision, shared.loss_floor) = (precision, Some(self.foot.min(cap)));
        a.goal.store(from.to_bits(), Relaxed);
        a.seek(self.space, cap, first, self.apart.clone(), most, hasty, clock, self.report, &mut self.out)
    }

    /// The bounds of its questions; `line`: `BestSoFar::line`.
    fn questions(&self, precision: f64, line: Option<(f64, f64)>) -> Result<Questions, String> {
        let goal = Arc::new(AtomicU64::new(0));
        let mut one = self.bases.goal.with_budget(self.space.p, self.space.legality, self.b.budget)?;
        one.eval.set_limits(&self.b.eval.limits);
        one.eval.best_so_far = Some(BestSoFar { stat: self.i, goal: goal.clone(), loss_floor: Some(self.foot), precision, line });
        Ok(Questions { one, goal, tree: Tree::default() })
    }

    /// A found build with Lowest Recoil's own loss and handling, and its stat.
    fn rescored(&self, r: Row) -> Result<(Row, f64), String> {
        let p = self.space.p;
        let (mounted, _) = p.graph.mount(&p.model.mounts, &r.config)?;
        let (loss, tail) = self.b.exact_unlimited(p, &mounted, &r.tunes)?.ok_or("the found build cannot be scored")?;
        let r = Row { loss, tail, ..r };
        let pace = self.q.limited(self.i, &r)?;
        Ok((r, pace))
    }

    fn found(&mut self, r: Row) -> Result<(Row, f64), String> {
        let x = self.rescored(r)?;
        self.show(&x.0);
        self.seen.push(x.clone());
        Ok(x)
    }

    fn show(&self, row: &Row) {
        if let (Some(label), true) = (self.label, self.report.hook) {
            println!("{}", json!({"found": row_json(row), "label": label, "held": false}));
        }
    }
}

impl Questions {
    #[allow(clippy::too_many_arguments)]
    fn seek(&mut self, space: &Space, cap: f64, first: bool, apart: Option<Arc<Apart>>, most: Option<u64>, hasty: bool, clock: &Clock, report: Report, out: &mut Outcome) -> Result<Reply, String> {
        let (cutoff, precision) = { let x = self.one.eval.best_so_far.as_ref().unwrap(); (x.goal(), x.precision) };
        if self.tree.0.is_empty() {
            // Once the tree has branches, the one with the most room finds a build sooner than a leap from an empty weapon.
            if first {
                let n = space.legality.groups.len();
                let row = crate::profile::part("finder", || Finder::new(space, &self.one, apart.clone()).look(&vec![UNDECIDED; n], &vec![0; n], Finder::FROM_ROOT, &|| clock.over()),
                    |r| matches!(r, Ok(Some(_))))?;
                if row.is_some() {
                    return Ok(Reply { row, proven: false, lower: 0.0 });
                }
            }
            self.tree.tell(0.0, 0.0, vec![Search::root(space.legality)], Vec::new());
        }
        // A search for the best lowers its goal as it goes, so it leaves the tree as it was. An exact one starts from the root: the
        // others may close a build that ties to the last bit (`Bounder::alike`).
        let open = if first { Some(self.tree.ask(cap, cutoff)) } else if precision > 1.0 { Some(self.tree.clone().ask(cap, cutoff)) } else { None };
        let x = Request { first, apart, most, hasty, tree: open.is_some(), open, ..Request::new(clock) }.run(space, &self.one, report)?;
        out.count(&x.counts);
        eprintln!("trade: recoil at most {cap:.3}, goal below {cutoff:.4}{}: {} {} nodes {} bounds {:.2} s", if first { "" } else { ", best" },
            if x.row.is_some() { "found" } else if x.proven { "none" } else { "open" }, x.counts.nodes, x.counts.tune_bounds, clock.started.elapsed().as_secs_f64());
        if first {
            self.tree.tell(cap, cutoff, x.open, x.closed);
        }
        Ok(Reply { row: x.row, proven: x.proven, lower: x.lower })
    }
}

/// A finished result: a stop keeps it as it is (builder/wasm-solver.mjs).
fn held(report: Report, label: &str, row: &Row, steady: Option<bool>) {
    if report.hook {
        let mut j = row_json(row);
        if let Some(steady) = steady {
            (j["status"], j["steadiest"]) = (json!("certified"), json!(steady));
        }
        println!("{}", json!({"found": j, "label": label, "held": true}));
    }
}

/// Max, then Min and Balanced (`tiers`) or two alternates (`apart`).
pub fn run(q: &Question, spec: &QuickSpec, space: &Space, report: Report, b: Bounder, clock: &Clock, options: &Options) -> Result<Outcome, String> {
    let r = &q.request;
    if !(spec.precision >= 1.0) || !r.max_only || spec.alternates.is_some() || q.objective.custom || q.weights != crate::scorer::default_weights(&q.p.model.perceived) {
        return Err("a trade needs a precision of at least 1, max_only and the default weights, and has no quick alternates".into());
    }
    let bases = Bases::new(q, space.legality, b)?;
    let mut t = Trade::new(q, spec, space, report, &bases, &q.limits, q.budget()?)?;
    t.label = Some("Max");
    if spec.cheapest.is_some() {
        t.steady = None;
    }
    let mut max = t.best(None, clock)?;
    let mut goal = max.below * spec.precision;
    if let (Some(within), true) = (spec.cheapest, max.proven) {
        max = cheapest(q, spec, space, report, &bases, clock, within, max, t.foot, &mut t.seen, &mut t.out)?;
        goal = max.row.as_ref().map_or(goal, |r| goal_of(r.loss, max.pace));
    }
    let mut steady = max.proven.then_some(max.steady).filter(|_| spec.steady.is_some());
    let mut out = std::mem::take(&mut t.out);
    (out.max_lower, out.proven) = (t.foot, [max.proven; 3]);
    out.rows[0] = max.row.clone();
    let mut others = Vec::new();
    if let (Some(row), true) = (&max.row, max.proven) {
        held(report, "Max", row, Some(max.steady));
        if let Some(most) = spec.tiers {
            steady = Some(tiers(q, spec, space, report, &bases, clock, most, &max, goal, t.foot, std::mem::take(&mut t.seen), &mut out)? && (max.steady || spec.cheapest.is_some()));
        } else if spec.apart {
            others = alternates(q, spec, report, clock, options, (t.foot, t.none, std::mem::take(&mut t.seen)), &mut out)?;
        }
    }
    // No build at all below the stat's limit.
    let below = if max.empty { max.pace } else { max.below };
    out.quick = json!({"stat": spec.stat, "limit": max.pace, "none_below": below, "alternates_complete": false, "steadiest": steady, "alternates_steadiest": others});
    out.interrupted = out.proven != [true; 3] && !max.empty;
    Ok(out)
}

/// Up to two alternates (Operations): each what the preset picks among the builds that differ enough from every better result
/// (`pruning_proofs.md`, "All-Round alternates"). `known`: what Max's search showed. Returns whether each tie-break is proven.
fn alternates(q: &Question, spec: &QuickSpec, report: Report, clock: &Clock, options: &Options, known: (f64, f64, Vec<(Row, f64)>), out: &mut Outcome) -> Result<Vec<bool>, String> {
    // Their own decisions: only parts that count alike replace each other.
    let prepared = prepare(q, &q.limits, true, options.dominance)?;
    let space = space(q, &prepared.legality, options, true);
    let differ = || Differ::new(&space.p.model.mounts, space.legality);
    let mut from = vec![differ()?.known_signature(&space.p.model.mounts, &out.rows[0].as_ref().unwrap().config)?];
    let bases = Bases::new(q, &prepared.legality, prepared.b)?;
    let mut t = Trade::new(q, spec, &space, report, &bases, &q.limits, q.budget()?)?;
    (t.foot, t.none, t.seen) = known;
    let mut steady = Vec::new();
    out.proven = [true, false, false];
    for place in 1..3 {
        if clock.over() {
            break;
        }
        t.label = Some(labels(true)[place]);
        t.apart = Some(Arc::new(Apart { differ: differ()?, from: from.clone() }));
        // An open first alternate leaves the second open too, so the first gets most of the time.
        let x = t.best(None, &clock.part(if place == 1 { 0.8 } else { 1.0 }))?;
        out.proven[place] = x.proven;
        let Some(row) = x.row else {
            if x.empty {
                // Nothing differs enough, so a later place is empty too.
                out.proven = [true; 3];
            }
            break;
        };
        from.push(differ()?.config_signature(&row.config));
        steady.push(x.steady);
        if x.proven {
            held(report, labels(true)[place], &row, Some(x.steady));
        }
        out.rows[place] = Some(row);
        if !x.proven {
            break;
        }
    }
    out.count(&t.out.counts);
    Ok(steady)
}

/// All prices are whole multiples of it: tables may round a price down, but a whole build is held to its true one.
fn price_step(bases: &Bases) -> f64 {
    let levels = &bases.recoil.levels;
    if levels.exact { levels.step } else { 1.0 }
}

/// Auto budget's Max: the lowest price of a build whose goal is at most `within` times the best one; then the best trade for
/// that money. Goals compared to `STEADY_PRECISION`.
#[allow(clippy::too_many_arguments)]
fn cheapest(q: &Question, spec: &QuickSpec, space: &Space, report: Report, bases: &Bases, clock: &Clock, within: f64, best: Pick, foot: f64, seen: &mut Vec<(Row, f64)>, out: &mut Outcome) -> Result<Pick, String> {
    let most = goal_of(best.row.as_ref().unwrap().loss, best.pace) * within;
    let (row, pace) = seen.iter().filter(|x| goal_of(x.0.loss, x.1) <= most).min_by(|x, y| x.0.cost.total_cmp(&y.0.cost)).cloned().unwrap();
    let mut t = Trade::new(q, spec, space, report, bases, &q.limits, row.cost)?;
    t.foot = foot;
    let mut one = t.questions(STEADY_PRECISION, None)?;
    one.one.eval.limits.recoil_max = Some(t.cap());
    one.goal.store(most.to_bits(), Relaxed);
    let x = Request { cheapest: Some(row.cost), tree: true, ..Request::new(clock) }.run(space, &one.one, report)?;
    out.count(&x.counts);
    let proven = x.proven;
    let row = match x.row {
        Some(r) => { let r = t.rescored(r)?; seen.push(r.clone()); r.0 }
        None => row,
    };
    if !proven {
        let pace = q.limited(q.quick_stat()?, &row).unwrap_or(pace);
        return Ok(Pick { row: Some(row), pace, below: best.below, ..Pick::default() });
    }
    let mut t = Trade::new(q, spec, space, report, bases, &q.limits, row.cost)?;
    (t.steady, t.foot, t.none) = (None, foot, best.below);
    t.seen = seen.iter().filter(|x| x.0.cost <= row.cost).cloned().collect();
    let x = t.best(None, clock)?;
    out.count(&t.out.counts);
    Ok(Pick { below: best.below, row: x.row.or(Some(row)), ..x })
}

/// Min and Balanced (Detonation; `pruning_proofs.md`, "All-Round by price"). Min: what the preset picks at the lowest price any build
/// within the limits and `most` has. Balanced: what it picks at the price between Min's and Max's where the best trade is furthest
/// below the straight line between them, trades compared to `TIER_PRECISION`. Returns whether every tie-break is proven.
#[allow(clippy::too_many_arguments)]
fn tiers(q: &Question, spec: &QuickSpec, space: &Space, report: Report, bases: &Bases, clock: &Clock, most: f64, best_max: &Pick, max_goal: f64, foot: f64, mut seen: Vec<(Row, f64)>, out: &mut Outcome) -> Result<bool, String> {
    let i = q.quick_stat()?;
    let max = best_max.row.clone().unwrap();
    out.proven = [true, false, false];
    let limits = &q.limits;
    let mut fast = limits.clone();
    fast.stats[i].limit = most.min(limits.stats[i].limit);
    // Any build Min may be, for this money.
    let any_min = |price: f64, out: &mut Outcome| -> Result<_, String> {
        let mut b = bases.recoil.with_budget(&q.p, space.legality, price)?;
        b.eval.set_limits(&fast);
        let x = Request { first: true, dive: Some(0), ..Request::new(clock) }.run(space, &b, report)?;
        out.count(&x.counts);
        Ok((x.row, x.proven))
    };
    // Less money or a tighter limit allows fewer builds, so what Max's search showed holds: `foot`, and no goal below Max's.
    let solve = |price: f64, limits: &Limits, steady: bool, known: Option<Pick>, seen: &[(Row, f64)], out: &mut Outcome| -> Result<Pick, String> {
        let mut t = Trade::new(q, spec, space, report, bases, limits, price)?;
        if !steady {
            t.steady = None;
        }
        (t.foot, t.none) = (foot, best_max.below);
        t.seen = seen.iter().filter(|x| x.0.cost <= price && x.1 <= limits.stats[i].limit).cloned().collect();
        let x = t.best(known, clock)?;
        out.count(&t.out.counts);
        Ok(x)
    };
    let step = price_step(bases);
    let mut min = max.clone();
    if best_max.pace > fast.stats[i].limit {
        match any_min(max.cost, out)? {
            (Some(row), _) => min = row,
            (None, proven) => {
                // Without a Min there is no line for Balanced either.
                out.proven = [true, proven, proven];
                return Ok(proven);
            }
        }
    }
    for (row, pace) in &seen {
        if *pace <= fast.stats[i].limit && row.cost < min.cost {
            min = row.clone();
        }
    }
    let mut proven = !(min.cost > 0.0);
    if bases.recoil.levels.exact {
        // Few prices: halving what is left of them took a quarter of the nodes of the search below on some guns. `none`: no such build.
        let mut none = -step;
        while min.cost - none > step * 1.5 && !clock.over() {
            let price = none + ((min.cost - none) / step / 2.0).floor() * step;
            match any_min(price, out)? {
                (Some(row), _) => min = row,
                (None, true) => none = price,
                _ => {}
            }
        }
        proven = min.cost - none <= step * 1.5;
    } else if !proven {
        let from = min.cost;
        let mut b = bases.recoil.with_budget(&q.p, space.legality, from)?;
        b.eval.set_limits(&fast);
        let x = Request { cheapest: Some(from), ..Request::new(clock) }.run(space, &b, report)?;
        out.count(&x.counts);
        min = x.row.unwrap_or(min);
        proven = x.proven;
    }
    if !proven {
        if min.cost < max.cost {
            out.rows[1] = Some(min);
        }
        return Ok(false);
    }
    if min.cost >= max.cost {
        out.proven = [true; 3];
        return Ok(true);
    }
    seen.push((min.clone(), q.limited(i, &min)?));
    let x = solve(min.cost, &fast, true, None, &seen, out)?;
    seen.extend(x.row.iter().map(|r| (r.clone(), x.pace)));
    let (picked, mut steady) = (x.row.as_ref().map_or(f64::INFINITY, |r| goal_of(r.loss, x.pace)), x.steady);
    let min = x.row.unwrap_or(min);
    let from = min.cost;
    out.proven[1] = x.proven;
    held(report, "Min", &min, None);
    out.rows[1] = Some(min);
    if !x.proven {
        return Ok(false);
    }
    // The line runs between the best trades, not the tie-breaks' picks. `merit` is how far a trade lies below it.
    let min_goal = x.below * spec.precision;
    let slope = (min_goal - max_goal) / (max.cost - from);
    let merit = |goal: f64, price: f64| min_goal - goal - slope * (price - from);
    let count = ((max.cost - from) / step).round() as usize;
    let price = |level: usize| from + level as f64 * step;
    let mut best: Option<(f64, Row)> = None;
    // The first build's proof, while it is the best: it holds for less money too.
    let mut first = None;
    let mut settled = !(slope > 0.0 && count > 1);
    if !settled {
        // A strong first build, so most questions end at once: the trade falls about as one over the price.
        let near = ((((from * max.cost).sqrt() - from) / step).round() as usize).clamp(1, count - 1);
        let x = solve(price(near), limits, false, None, &seen, out)?;
        best = x.row.clone().map(|r| (merit(goal_of(r.loss, x.pace), r.cost), r)).filter(|(own, r)| r.cost > from && *own > 0.0);
        first = best.as_ref().filter(|_| x.proven).map(|_| x);
    }
    // Every price at once: a dearer build needs a goal lower by the line's slope. `foot` holds at Max's price and any lower one.
    let mut t = Trade::new(q, spec, space, report, bases, limits, price(count.max(2) - 1))?;
    t.foot = foot;
    let mut asked = t.questions(1.0, Some((price(1), slope / TIER_PRECISION)))?;
    asked.tree.tell(0.0, 0.0, vec![Search::root(space.legality)], Vec::new());
    while !settled && !clock.over() {
        let beaten = best.as_ref().map_or(0.0, |b| b.0);
        // The goal that wins at the first price.
        asked.goal.store(((min_goal - slope * step - beaten) / TIER_PRECISION).to_bits(), Relaxed);
        let x = asked.seek(space, t.cap(), true, None, None, false, clock, report, out)?;
        match x.row {
            Some(row) => {
                let own = merit(row.tail.values()[0], row.cost);
                if !(row.cost > from && own > beaten) {
                    break; // It would be asked again, so nothing is claimed.
                }
                (best, first) = (Some((own, row)), None);
            }
            None if x.proven => settled = true,
            None => break,
        }
    }
    out.proven[2] = settled;
    if let Some((own, row)) = best {
        // Without that proof, the one above holds at this price too: the line falls, so for less money the goal asked for was higher.
        let below = (min_goal - own - slope * (row.cost - from)) / TIER_PRECISION * (1.0 - 1e-12);
        let (row, pace) = t.rescored(row)?;
        let known = first.or_else(|| settled.then(|| Pick { row: Some(row.clone()), pace, below, ..Pick::default() }));
        // The preset's own pick at that price, unless its tie-break falls back to Min.
        let x = solve(row.cost, limits, true, known, &seen, out)?;
        let (row, own) = match x.row.filter(|r| x.proven && r.cost > from && goal_of(r.loss, x.pace) < picked) {
            Some(r) => (r, x.steady),
            None => (row, false),
        };
        steady &= own;
        held(report, "Balanced", &row, None);
        out.rows[2] = Some(row);
    }
    Ok(steady)
}
