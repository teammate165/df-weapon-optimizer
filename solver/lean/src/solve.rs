//! `solve`: prepares a question, runs its goals one after the other, and prints the result.
use crate::differ::{Apart, Differ};
use crate::legal::Legality;
use crate::nodes::Bounder;
use crate::order::arrange;
use crate::packages::{request_directions, Packages};
use crate::reduce::dominated;
use crate::request::Question;
use crate::rows::Rows;
use crate::search::{Clock, Counts, Goal, Later, Line, Report, Search, Space};
use crate::stats::Limits;
use crate::symmetry::Symmetry;
use crate::tune::Row;
use serde_json::{json, Map, Value};
use std::cell::{Cell, RefCell};
use std::sync::Arc;
use std::time::Instant;

/// How to run, apart from the question.
pub struct Options {
    /// Seconds between progress lines and between hook lines, which also carry the builds so far (0: none).
    pub progress: f64,
    pub hook: f64,
    /// Merge interchangeable slots, use patch packages, drop dominated choices: off only for tests.
    pub symmetry: bool,
    pub packages: bool,
    pub dominance: bool,
    /// Threads a search may use; the result is as good with any number.
    pub threads: usize,
    /// Tests: stop after so many nodes of this goal (0 to 2), or so many steps of the quick build (3).
    pub stop_after: Option<(usize, u64)>,
}

/// A question's results: Max, Min and Balanced, or Max and two alternates.
#[derive(Default)]
pub struct Outcome {
    pub rows: [Option<Row>; 3],
    pub proven: [bool; 3],
    /// Of each goal left open: what no build is better than.
    pub open: [Option<f64>; 3],
    /// Per goal its milliseconds, nodes and layouts; then of all.
    pub phases: [(u128, u64, u64); 3],
    pub counts: Counts,
    pub max_lower: f64,
    pub left: usize,
    pub interrupted: bool,
    /// The quick build's own facts, and its finished alternates.
    pub quick: Value,
    pub extra: Vec<Value>,
}

impl Outcome {
    /// Add a question's work.
    pub fn count(&mut self, c: &Counts) {
        self.counts.add(c);
        (self.phases[0].1, self.phases[0].2) = (self.counts.nodes, self.counts.layouts);
    }
}

/// The decisions of a question, reduced and in walk order, with their bounds.
pub struct Prepared {
    pub legality: Legality,
    pub b: Bounder,
    pub dominated: usize,
}

pub fn prepare(q: &Question, limits: &Limits, apart: bool, dominance: bool) -> Result<Prepared, String> {
    let p = &q.p;
    let mut legality = Legality::new(&p.model.mounts)?;
    legality.settle();
    let mut gone = 0;
    let mut eval = q.evaluator(limits.clone(), q.objective.clone())?;
    let dirs = q.directions(&eval);
    let mut rows = Rows::new(p, &legality, &mut eval)?;
    if dominance {
        let lost = dominated(&p.model, &legality, &rows, &dirs, apart);
        gone = lost.iter().flatten().flatten().count();
        legality.forbid(&lost);
        rows.bind(p, &legality);
    }
    let mut b = Bounder::new(p, &legality, Arc::new(rows), eval, q.budget()?)?;
    let order = arrange(p, &legality, &mut b, apart);
    legality.reorder(&order);
    b.bind(p, &legality);
    Ok(Prepared { legality, b, dominated: gone })
}

/// The builds that need not be told apart.
pub fn space<'a>(q: &'a Question, legality: &'a Legality, options: &Options, apart: bool) -> Space<'a> {
    let (p, inexact) = (&q.p, q.inexact());
    let symmetry = if options.symmetry { Symmetry::new(&p.model, legality, &|w| inexact.contains(&w), apart) } else { Symmetry::none(legality.groups.len()) };
    let packages = if options.packages {
        Packages::new(&p.model, legality, &|w| inexact.contains(&w), &request_directions(&p.model, &q.limits, &q.objective), options.dominance, apart)
    } else { None };
    Space { p, legality, symmetry, packages, threads: options.threads }
}

pub fn labels(apart: bool) -> [&'static str; 3] {
    if apart { ["Max", "Alternate 1", "Alternate 2"] } else { ["Max", "Min", "Balanced"] }
}

/// A result row, also in hook lines.
pub fn row_json(row: &Row) -> Value {
    json!({"loss": row.loss, "handling": row.tail.values().first(), "tail": row.tail, "cost": row.cost, "score": row.score(),
        "config": row.config.iter().map(|(s, i)| json!({"slotPath": s, "itemId": i})).collect::<Vec<_>>(), "tunes": row.tunes})
}

pub fn status(proven: bool) -> &'static str {
    if proven { "certified" } else { "best_found" }
}

/// Prints progress and hook lines from inside a search.
struct Reporter {
    options: (f64, f64),
    /// When the last of each was printed, and the nodes then; `rows`: a hook line has carried Max. Until then every look prints
    /// one, so an early stop has a build.
    last: (Instant, Instant),
    nodes: u64,
    rows: bool,
}

impl Reporter {
    fn look(&mut self, s: &Search, phase: usize, apart: bool) {
        let (now, every) = (Instant::now(), self.options);
        let due = every.0 > 0.0 && (now - self.last.0).as_secs_f64() >= every.0;
        let hook = every.1 > 0.0 && (!self.rows && s.best.is_some() || (now - self.last.1).as_secs_f64() >= every.1);
        if !due && !hook {
            return;
        }
        let line = progress(s, phase, apart, (self.nodes, (now - self.last.0.max(self.last.1)).as_secs_f64()), false);
        self.nodes = s.nodes();
        if due {
            self.last.0 = now;
            println!("{}", serde_json::to_string(&line).unwrap());
        }
        if hook {
            (self.last.1, self.rows) = (now, s.best.is_some() || phase > 0);
            let proven: [bool; 3] = std::array::from_fn(|i| i < phase);
            // A trade's rows carry its own goal: its better builds have lines of their own.
            let picks = if s.b.eval.best_so_far.is_some() { [None, None, None] } else { s.picks() };
            let rows: Vec<Value> = labels(apart).iter().zip(picks).zip(proven).filter_map(|((label, row), proven)| {
                let mut j = row_json(&row?);
                (j["label"], j["status"]) = (json!(label), json!(status(proven)));
                Some(j)
            }).collect();
            println!("{}", json!({"hook": line, "proven": proven, "results": rows}));
        }
    }
}

/// What the goal's best row is worth, and the bound of what is open: loss, price, or merit (an upper bound).
fn standing(s: &Search) -> (Option<f64>, Option<f64>) {
    let own = s.best.as_ref().map(|r| match s.goal {
        Goal::Best => r.loss,
        Goal::Cheapest(..) => r.cost,
        Goal::Balanced(l) => -l.merit(r.score(), r.cost),
    });
    let least = Some(s.least_open()).filter(|x| x.is_finite());
    let bound = own.into_iter().chain(least).reduce(f64::min);
    let sign = if matches!(s.goal, Goal::Balanced(_)) { -1.0 } else { 1.0 };
    (own.map(|x| x * sign), bound.map(|x| x * sign))
}

/// `t` seconds, `ph` the goal, `inc` its best row, `lb` or `ub` the bound, `gap` between them, `n` nodes, `nps` nodes per second,
/// `fr` open and `pk` kept nodes, `act` always 1, `df` pinned tunings that ran out of budget.
#[derive(serde::Serialize)]
struct Progress {
    t: f64,
    ph: &'static str,
    inc: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lb: Option<Option<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ub: Option<Option<f64>>,
    gap: Option<f64>,
    n: u64,
    nps: Option<f64>,
    fr: usize,
    pk: usize,
    act: u8,
    df: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    done: Option<u8>,
}

fn progress(s: &Search, phase: usize, apart: bool, (nodes, seconds): (u64, f64), done: bool) -> Progress {
    let (own, bound) = standing(s);
    let bound = if done { own } else { bound };
    let upper = phase == 2 && !apart;
    Progress { t: (s.clock.started.elapsed().as_secs_f64() * 10.0).round() / 10.0, ph: if apart { "top" } else { ["max", "min", "bal"][phase] },
        inc: own, lb: (!upper).then_some(bound), ub: upper.then_some(bound), gap: own.zip(bound).map(|(x, y)| (x - y).abs()), n: s.nodes(),
        nps: (seconds > 0.0).then(|| (s.nodes().saturating_sub(nodes) as f64 / seconds).round()), fr: s.open_count(), pk: s.closed.len(),
        act: 1, df: s.counts.deferrals, done: done.then_some(1) }
}

/// Max, then Min and Balanced or two alternates: each a goal over what the one before it left.
fn plain(space: &Space, b: &Bounder, clock: &Clock, options: &Options, max_only: bool, apart: bool, phase: &Cell<usize>, report: Report) -> Result<Outcome, String> {
    let differ = || Differ::new(&space.p.model.mounts, space.legality).map(Arc::new);
    let later = if apart { Later::Apart } else if max_only { Later::Nothing } else { Later::Prices };
    let mut s = Search::new(space, b, clock.clone(), later, if apart { Some(differ()?) } else { None }, report);
    s.start(vec![Search::root(space.legality)]);
    let mut out = Outcome { max_lower: f64::INFINITY, ..Outcome::default() };
    let mut before = (0, 0);
    let mut goals = 0;
    while goals < 3 {
        let started = Instant::now();
        s.most = options.stop_after.filter(|x| x.0 == goals).map(|x| s.counts.nodes + x.1);
        let done = s.run()?;
        out.phases[goals] = (started.elapsed().as_millis(), s.counts.nodes - before.0, s.counts.layouts - before.1);
        before = (s.counts.nodes, s.counts.layouts);
        if goals == 0 {
            out.max_lower = if done { s.best.as_ref().map_or(f64::INFINITY, |r| r.loss) } else { standing(&s).1.unwrap_or(0.0) };
        }
        if !done {
            (out.open[goals], out.interrupted) = (standing(&s).1, true);
            break;
        }
        if options.progress > 0.0 {
            println!("{}", serde_json::to_string(&progress(&s, goals, apart, (0, 0.0), true)).unwrap());
        }
        out.proven[goals] = true;
        goals += 1;
        phase.set(goals);
        let rows = s.picks();
        let next = match (goals, &rows) {
            _ if max_only => None,
            (3, _) => None,
            // Without the one before it there is no further alternate either.
            (_, rows) if apart => match s.best {
                Some(_) => {
                    let d = Differ::new(&space.p.model.mounts, space.legality)?;
                    let from = rows[..goals].iter().flatten().map(|r| d.config_signature(&r.config)).collect();
                    Some((Goal::Best, if goals == 1 { Later::Apart } else { Later::Nothing }, Some(Arc::new(Apart { differ: d, from }))))
                }
                None => None,
            },
            (1, [Some(max), ..]) if max.score() > 0.0 => Some((Goal::Cheapest(0.6 * max.score(), max.cost), Later::Prices, None)),
            (2, [Some(max), Some(min), _]) => Line::between(min, max).map(|l| (Goal::Balanced(l), Later::Nothing, None)),
            _ => None,
        };
        let Some((goal, later, from)) = next else {
            out.proven = [true; 3];
            break;
        };
        s.aim(goal, later, from);
        if let (Goal::Balanced(_), [Some(max), ..]) = (goal, &rows) {
            s.climb(max);
        }
    }
    out.rows = s.picks();
    if max_only {
        out.rows[1..].fill(None);
    }
    (out.left, out.counts) = (s.open_count(), s.counts);
    Ok(out)
}

/// Auto budget: the best build, the cheapest nearly as good (Max), then Min and Balanced. Each goal's search has its own tables, at
/// the price of the dearest build it may return: rounded prices are finest there.
fn nearly(space: &Space, b: &Bounder, clock: &Clock, near: &crate::request::Nearly, report: Report) -> Result<Outcome, String> {
    let mut out = Outcome { max_lower: f64::INFINITY, ..Outcome::default() };
    let mut seen: Vec<Row> = Vec::new();
    let mut ask = |goal: Goal, budget: f64, seen: &mut Vec<Row>, out: &mut Outcome| -> Result<(Option<Row>, bool), String> {
        let started = Instant::now();
        let b = b.with_budget(space.p, space.legality, budget)?;
        let mut s = Search::new(space, &b, clock.clone(), Later::Nothing, None, report);
        s.goal = goal;
        seen.iter().filter(|r| r.cost <= budget).for_each(|r| s.know(r));
        s.start(vec![Search::root(space.legality)]);
        let done = s.run()?;
        out.counts.add(&s.counts);
        let row = s.best.take();
        seen.extend(row.iter().cloned());
        eprintln!("nearly: budget {budget} {} {} nodes {} {:.2} s", if done { "done" } else { "open" }, row.as_ref().map_or(-1.0, |r| r.cost), s.counts.nodes, started.elapsed().as_secs_f64());
        Ok((row, done))
    };
    out.interrupted = true;
    let (mut most, mut top) = (b.budget, near.best);
    if top.is_none() {
        let (row, done) = ask(Goal::Best, b.budget, &mut seen, &mut out)?;
        let Some(row) = row else { (out.proven, out.interrupted) = ([done; 3], !done); return Ok(out) };
        (top, most) = (Some(row.loss), row.cost);
        if !done { out.rows[0] = Some(row); return Ok(out); }
    }
    let score = 100.0 - (top.unwrap() * near.ratio + near.plus);
    let (row, done) = ask(Goal::Cheapest(score, most), most, &mut seen, &mut out)?;
    (out.rows[0], out.proven[0]) = (row, done);
    let (Some(max), true) = (out.rows[0].clone(), done) else { return Ok(out) };
    if !(max.score() > 0.0) { (out.proven, out.interrupted) = ([true; 3], false); return Ok(out); }
    let (row, done) = ask(Goal::Cheapest(0.6 * max.score(), max.cost), max.cost, &mut seen, &mut out)?;
    out.proven[1] = done;
    out.rows[1] = row.filter(|r| r.cost < max.cost);
    if !done { return Ok(out); }
    if let Some(l) = out.rows[1].as_ref().and_then(|min| Line::between(min, &max)) {
        (out.rows[2], out.proven[2]) = ask(Goal::Balanced(l), max.cost, &mut seen, &mut out)?;
    } else {
        out.proven[2] = true;
    }
    out.interrupted = !out.proven[2];
    Ok(out)
}

/// The constrained values of a build: each limited stat, and each main stat with a floor.
fn constrained(q: &Question, limits: &Limits, r: &Row) -> Result<(Value, Value), String> {
    let p = &q.p;
    let (mounted, _) = p.graph.mount(&p.model.mounts, &r.config)?;
    let state = crate::fold::evaluate(p, &mounted, &r.tunes)?;
    let detailed = limits.stats.iter().map(|s| Ok((s.id.clone(), json!(crate::stats::value(p, &state, &p.model.detailed_stats[s.stat].value)?.json())))).collect::<Result<Map<_, _>, String>>()?;
    let mains: Map<_, _> = limits.floors.iter().map(|f| (f.key.clone(), json!(Limits::floor_value(&state, f)))).collect();
    Ok((detailed.into(), mains.into()))
}

/// Answer a question: prints the result line. True: every goal is certified.
pub fn solve(q: &Question, clock: Clock, options: &Options) -> Result<bool, String> {
    let r = &q.request;
    let priceless = q.p.model.mode == "mp";
    let max_only = priceless || q.objective.max_only() || r.max_only;
    let apart = r.alternates && !r.max_only && !priceless;
    let prepared = prepare(q, &q.limits, q.told_apart(), options.dominance)?;
    let space = space(q, &prepared.legality, options, q.told_apart());
    let prepare_ms = clock.started.elapsed().as_secs_f64() * 1e3;
    let begun = Instant::now();
    let reporter = RefCell::new(Reporter { options: (options.progress, options.hook), last: (begun, begun), nodes: 0, rows: false });
    let phase = Cell::new(0);
    let watch = |s: &Search| reporter.borrow_mut().look(s, phase.get(), apart || s.apart.is_some());
    let report = Report { watch: &watch, hook: options.hook > 0.0 };
    let levels = prepared.b.levels.count;
    let mut out = match &r.quick {
        None if r.nearly.is_some() => nearly(&space, &prepared.b, &clock, r.nearly.as_ref().unwrap(), report)?,
        None => plain(&space, &prepared.b, &clock, options, max_only && !apart, apart, &phase, report)?,
        Some(spec) if spec.trade => crate::trade::run(q, spec, &space, report, prepared.b, &clock, options)?,
        Some(spec) => crate::quick::Quick { q, spec, space: &space, report, b: prepared.b,
            steps: options.stop_after.filter(|x| x.0 == 3).map(|x| x.1) }.run(&clock)?,
    };
    let apart = apart || r.quick.as_ref().is_some_and(|s| s.trade && s.apart);
    let limits = &q.limits;
    let mut results = Vec::new();
    for ((label, row), proven) in labels(apart).into_iter().zip(&out.rows).zip(out.proven) {
        let Some(row) = row else { continue };
        let mut j = row_json(row);
        if limits.any() {
            (j["detailedValues"], j["stats"]) = constrained(q, limits, row)?;
        }
        if priceless {
            j["cost"] = Value::Null;
        }
        (j["label"], j["status"]) = (json!(label), json!(status(proven)));
        results.push(j);
    }
    results.append(&mut out.extra);
    let names = if apart { ["maximum", "alternate1", "alternate2"] } else { ["maximum", "minimum", "balanced"] };
    let phases: Vec<Value> = (0..3).map(|i| {
        let own = out.rows[i].as_ref().map(|r| if i == 0 || apart { r.loss } else { r.cost });
        let own = match (&out.rows, i) {
            ([Some(max), Some(min), Some(r)], 2) if !apart => Line::between(min, max).map(|l| l.merit(r.score(), r.cost)),
            _ => own,
        };
        let gap = if out.proven[i] { Some(0.0) } else { own.zip(out.open[i]).map(|(x, y)| (x - y).abs()) };
        json!({"phase": names[i], "ms": out.phases[i].0, "nodes": out.phases[i].1, "layouts": out.phases[i].2, "parked": 0, "proven": out.proven[i],
            "bound": out.open[i], "gap": gap})
    }).collect();
    let (all, c, stamp) = (out.proven == [true; 3], &out.counts, &q.p.model.stamp);
    let classes: Vec<Vec<&str>> = space.symmetry.classes().iter().map(|c| c.iter().map(|&g| prepared.legality.groups[g].path.as_str()).collect()).collect();
    println!("{}", json!({"solver": "rust", "stamp": {"schema": stamp.schema, "runtime_hash": stamp.runtime_hash, "data_version": stamp.data_version, "data_hash": stamp.data_hash},
        "weapon_id": q.p.model.weapon_id, "mode": q.p.model.mode, "weights": r.weights, "stat_limits": r.stat_limits, "ignored_stat_limits": q.ignored,
        "minimum_stats": r.minimum_stats.iter().map(|(k, v)| (k.clone(), json!(v))).collect::<Map<_, _>>(), "pattern_max": r.pattern_max, "recoil_max": r.recoil_max, "quick": out.quick,
        "proven": {names[0]: out.proven[0], names[1]: out.proven[1], names[2]: out.proven[2]}, "search_complete": all, "interrupted": out.interrupted, "resumed": false, "checkpoint": null,
        "max_lower_bound": out.max_lower, "results": results, "phases": phases, "frontier": {"open": out.left, "parked": 0, "peak": c.peak},
        "stats": {"threads": space.threads, "nodes": c.nodes, "symmetry_cuts": c.symmetry_cuts,
            "patch_packages": space.packages.as_ref().map(|k| json!({"layer1": k.layer1, "layer3": k.layer3})), "package_cuts": c.package_cuts, "package_leaf_cuts": c.package_leaf_cuts,
            "symmetry_classes": classes, "dominated_choices": prepared.dominated, "frontier_peak": c.peak, "tune_leaves": c.tune_leaves, "tune_bounds": c.tune_bounds,
            "pinned_tunings": c.pinned_tunings, "proposals": c.proposals, "deferrals": c.deferrals, "elapsed_ms": begun.elapsed().as_millis(), "prepare_ms": prepare_ms,
            "budget_levels": levels, "decision_groups": prepared.legality.groups.len()}}));
    Ok(all)
}
