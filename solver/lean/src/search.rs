//! The search. A node is a partial build: the slots before `depth` are decided. The most promising open node is split at its next
//! slot; whatever cannot matter to the goal is closed, and kept only when a later goal may still want it.
//!
//! Every goal has a total order (`tune::compare_rows`), so the answer does not depend on the order of the walk. Only bounds may
//! say that no build is left; the side searches (`propose`, `find.rs`) only bring real, exactly scored builds early.
use crate::differ::{count, Apart, Differ, Signature, MIN_DIFFERENCE};
use crate::find::Finder;
use crate::legal::{Legality, Session, UNDECIDED};
use crate::nodes::{Bounder, Plateau};
use crate::objective::Tail;
use crate::packages::Packages;
use crate::priced::{self, banned, Ask, Effort, Priced};
use crate::profile::part;
use crate::scorer::Prepared;
use crate::symmetry::Symmetry;
use crate::tables::Bits;
use crate::tune::{self, best_tuning, compare_rows, Aim, Row, Tuning};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::{Relaxed, SeqCst}};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Closed nodes kept for later goals; past it the next goal starts from the root instead.
const KEEP: usize = 1 << 21;
/// Open nodes; past it nodes are walked depth first.
const OPEN: usize = 1 << 20;
/// `Search::refutes`: the priced bounds tried on trust, and without credit one in this many.
const CREDIT: u32 = 64;
const ASK_ANYWAY: u32 = 16;
/// Bounds a pinned tuning may take before its node waits; four times the last after that.
const TUNE_BUDGET: u64 = 8_000;
/// `Request::hasty`: a core at the very edge of its goal takes tunings without end (8f2bce38: 12 times the question's usual time).
const HASTE: u64 = 8_000;
/// For tests (`ACCEL_TEST_NODE_DELAY_US`): sleep so long per node, so that a stop lands in the middle of a search.
fn test_delay() -> Option<Duration> {
    static DELAY: OnceLock<Option<Duration>> = OnceLock::new();
    *DELAY.get_or_init(|| std::env::var("ACCEL_TEST_NODE_DELAY_US").ok()?.parse().ok().map(Duration::from_micros))
}

/// Tries of `complete`.
const STEPS: u32 = 256;
/// Tuning bounds spent on a core per test of `Priced::split`: it costs little where it does not help (S12K).
const SPLIT_SHARE: u64 = 10;

/// A question that is not done after this long gets the other threads.
const ALONE: Duration = Duration::from_millis(2);

/// What does not change from one goal to the next.
pub struct Space<'a> {
    pub p: &'a Prepared,
    pub legality: &'a Legality,
    pub symmetry: Symmetry,
    pub packages: Option<Packages>,
    /// Threads a search may use.
    pub threads: usize,
}

impl Space<'_> {
    /// The decisions of a legal layout.
    pub fn assignment(&self, config: &crate::tune::Config) -> Vec<u16> {
        self.legality.groups.iter().map(|g| config.iter().find(|x| x.0 == g.path)
            .and_then(|x| g.choices.iter().position(|c| c.item == x.1)).map_or(0, |c| c as u16 + 1)).collect()
    }

    pub fn config(&self, assign: &[u16]) -> Vec<(String, String)> {
        assign.iter().zip(&self.legality.groups).filter(|x| *x.0 != 0 && *x.0 != UNDECIDED).map(|(&c, g)| (g.path.clone(), g.choices[c as usize - 1].item.clone())).collect()
    }

    pub fn price(&self, g: usize, c: usize) -> f64 {
        if c == 0 { 0.0 } else { self.legality.groups[g].choices[c - 1].cost }
    }

    pub fn cost(&self, assign: &[u16]) -> f64 {
        assign.iter().enumerate().filter(|x| *x.1 != UNDECIDED).map(|(g, &c)| self.price(g, c as usize)).sum()
    }
}

/// When a search must end. `stop` is set from outside.
#[derive(Clone)]
pub struct Clock {
    pub started: Instant,
    pub deadline: Option<Instant>,
    pub stop: Arc<AtomicBool>,
}

impl Clock {
    pub fn over(&self) -> bool {
        self.stop.load(Relaxed) || self.deadline.is_some_and(|d| Instant::now() >= d)
    }

    /// This share of the time that is left.
    pub fn part(&self, share: f64) -> Clock {
        let now = Instant::now();
        Clock { deadline: self.deadline.map(|d| now + d.saturating_duration_since(now).mul_f64(share)), ..self.clone() }
    }
}

#[derive(Clone)]
pub struct Node {
    pub assign: Box<[u16]>,
    pub depth: usize,
    /// Price of the decided slots, and the price levels its open slots can add.
    pub cost: f64,
    open_costs: Box<[u64]>,
    /// Bounds of every build below it; exact when `pinned`: then they all share the loss.
    pub loss: f64,
    tail: Tail,
    pub pinned: bool,
    /// Its pinned tuning ran out of budget: it waits until nothing else is open.
    pub deferred: bool,
    /// Choices of open slots that no build this goal wants can hold (`Priced::refutes`).
    ban: Arc<Vec<u64>>,
    /// Choices of the next slot that lie below other nodes.
    pub elsewhere: u64,
    /// How far from its limits the best mix stays: a trade's order (`Priced::room`).
    room: f64,
}

impl Node {
    /// For a tighter question. The best tuning may no longer fit, so what was exact is only a bound until it is tuned again.
    pub fn tighter(self) -> Node {
        Node { deferred: self.deferred || self.pinned, pinned: false, ..self }
    }

    /// For any other question: only which builds it stands for.
    pub fn bare(self) -> Node {
        let ban = Arc::new(vec![0; self.assign.len()]);
        Node { deferred: self.depth == self.assign.len(), loss: 0.0, tail: Tail::from_slice(&[0.0; 2]), pinned: false, ban, room: 0.0, ..self }
    }
}

/// The straight line from Min to Max in price and score. Balanced is the row furthest above it.
#[derive(Clone, Copy)]
pub struct Line {
    pub score: f64,
    pub cost: f64,
    pub slope: f64,
    pub dearest: f64,
}

impl Line {
    pub fn merit(&self, score: f64, cost: f64) -> f64 {
        score - self.score - self.slope * (cost - self.cost)
    }
}

#[derive(Clone, Copy)]
pub enum Goal {
    /// The first row in the total order.
    Best,
    /// The least price of a row with at least this score, below the other price; then the first row there.
    Cheapest(f64, f64),
    Balanced(Line),
}

/// What closed nodes are kept for.
#[derive(Clone, Copy, PartialEq)]
pub enum Later {
    Nothing,
    /// Min and Balanced.
    Prices,
    /// Alternates, told apart by their parts.
    Apart,
    /// Tighter questions of the same trade (`trade::Tree`).
    Trade,
}

enum Bound {
    Illegal,
    /// No build here is within the limits, or none that the goal wants.
    Empty,
    Node(Node),
}

/// What a core's tuning showed.
#[derive(Clone)]
enum Pin {
    /// The loss, and the least first later entry at that loss when known.
    Exact(f64, Option<f64>),
    Above(f64),
    /// Nothing within this many bounds.
    Open(u64),
    Unscorable,
}

#[derive(Default, Clone)]
pub struct Counts {
    pub nodes: u64,
    pub layouts: u64,
    pub symmetry_cuts: u64,
    pub package_cuts: u64,
    pub package_leaf_cuts: u64,
    pub pinned_tunings: u64,
    pub proposals: u64,
    pub deferrals: u64,
    pub tune_leaves: u64,
    pub tune_bounds: u64,
    pub peak: usize,
}

impl Counts {
    pub fn add(&mut self, o: &Counts) {
        for (x, y) in [(&mut self.nodes, o.nodes), (&mut self.layouts, o.layouts), (&mut self.symmetry_cuts, o.symmetry_cuts), (&mut self.package_cuts, o.package_cuts),
            (&mut self.package_leaf_cuts, o.package_leaf_cuts), (&mut self.pinned_tunings, o.pinned_tunings), (&mut self.proposals, o.proposals),
            (&mut self.deferrals, o.deferrals), (&mut self.tune_leaves, o.tune_leaves), (&mut self.tune_bounds, o.tune_bounds)] {
            *x += y;
        }
        self.peak = self.peak.max(o.peak);
    }
}

struct Entry {
    key: (f64, f64),
    at: u64,
    node: Node,
}

impl PartialEq for Entry {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o).is_eq()
    }
}
impl Eq for Entry {}
impl PartialOrd for Entry {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Entry {
    /// The least key is on top of the heap; the older of two equal ones.
    fn cmp(&self, o: &Self) -> Ordering {
        o.key.0.total_cmp(&self.key.0).then(o.key.1.total_cmp(&self.key.1)).then(o.at.cmp(&self.at))
    }
}

/// The least float above x.
fn next_up(x: f64) -> f64 {
    x.next_up()
}

/// The first row, the first at least `apart` families from it, and the first at least that far from both.
fn spread(rows: &HashMap<(u64, Signature), Row>, apart: usize) -> [Option<(&Signature, &Row)>; 3] {
    let mut out: [Option<(&Signature, &Row)>; 3] = [None; 3];
    for i in 0..3 {
        let taken: Vec<&Signature> = out[..i].iter().flatten().map(|x| x.0).collect();
        if taken.len() < i {
            break;
        }
        out[i] = rows.iter().map(|((_, parts), row)| (parts, row)).filter(|(parts, _)| taken.iter().all(|t| count(parts, t) >= apart))
            .min_by(|a, b| compare_rows(a.1, b.1));
    }
    out
}

type Known<T> = Arc<Mutex<HashMap<Vec<usize>, T>>>;

/// What the threads of a search share. Each is a `Search` of its own, with this pool in place of its own open nodes. A thread takes
/// up the others' rows only between two nodes (`Search::sync`), so what a proof counts on does not move under it.
struct Crew {
    pool: Mutex<Pool>,
    wake: Condvar,
    /// Open nodes, and threads that wait for one.
    open: AtomicUsize,
    idle: AtomicUsize,
    /// Nodes of all threads.
    nodes: AtomicU64,
    /// Every row that was news to its finder, in order; `news`: how many.
    rows: Mutex<Vec<Row>>,
    news: AtomicUsize,
    /// A thread is out of time, has the first row asked for, or failed: all end, and their nodes stay open.
    stop: Arc<AtomicBool>,
    /// The keys of the nodes at hand, for `least_open`.
    held: Vec<AtomicU64>,
}

struct Pool {
    open: BinaryHeap<Entry>,
    waiting: BinaryHeap<Entry>,
    pushed: u64,
    /// Threads with a node at hand, which may still open others.
    busy: usize,
}

impl Crew {
    /// The next node for a thread; None: nothing is open and none can come, or all end.
    fn take(&self, id: usize) -> Option<Entry> {
        let mut pool = self.pool.lock().unwrap();
        loop {
            if self.stop.load(SeqCst) {
                return None;
            }
            if let Some(e) = pool.open.pop().or_else(|| pool.waiting.pop()) {
                pool.busy += 1;
                self.open.fetch_sub(1, Relaxed);
                self.held[id].store(e.key.0.to_bits(), Relaxed);
                return Some(e);
            }
            if pool.busy == 0 {
                return None;
            }
            self.idle.fetch_add(1, Relaxed);
            pool = self.wake.wait(pool).unwrap();
            self.idle.fetch_sub(1, Relaxed);
        }
    }

    /// The thread is done with its node: what it left open is in the pool.
    fn put_down(&self, id: usize) {
        let mut pool = self.pool.lock().unwrap();
        pool.busy -= 1;
        self.held[id].store(f64::INFINITY.to_bits(), Relaxed);
        if pool.busy == 0 {
            self.wake.notify_all();
        }
    }

    fn end(&self) {
        // Under the lock, so that no thread goes to sleep between its test and the call.
        let _pool = self.pool.lock().unwrap();
        self.stop.store(true, SeqCst);
        self.wake.notify_all();
    }
}

fn silent(_: &Search) {}

/// `watch` is called now and then with the search, for progress lines; `hook`: a host wants each better build of a preset.
#[derive(Clone, Copy)]
pub struct Report<'a> {
    pub watch: &'a dyn Fn(&Search),
    pub hook: bool,
}

/// One question of a preset: the best row, or with `first` any row.
pub struct Request {
    pub clock: Clock,
    pub first: bool,
    /// Nodes this deep are walked depth first (default: half the slots).
    pub dive: Option<usize>,
    pub apart: Option<Arc<Apart>>,
    /// Only builds below this price, then only below each one found: the last is the cheapest.
    pub cheapest: Option<f64>,
    /// Start from these nodes, not from the root.
    pub open: Option<Vec<Node>>,
    /// They are a trade's tree: the one with the most room goes first, and `first` keeps what it closes.
    pub tree: bool,
    /// Give up after so many nodes.
    pub most: Option<u64>,
    /// Give up where only cores that spent `HASTE` bounds in vain are left: another goal is easier to settle.
    pub hasty: bool,
}

pub struct Answer {
    pub row: Option<Row>,
    /// The row is the best; with `first`: there is none.
    pub proven: bool,
    /// No build has less loss.
    pub lower: f64,
    pub open: Vec<Node>,
    pub closed: Vec<Node>,
    pub counts: Counts,
}

impl Request {
    pub fn new(clock: &Clock) -> Request {
        Request { clock: clock.clone(), first: false, dive: None, apart: None, cheapest: None, open: None, tree: false, most: None, hasty: false }
    }

    pub fn run(self, space: &Space, b: &Bounder, report: Report) -> Result<Answer, String> {
        let later = if self.tree && self.first { Later::Trade } else { Later::Nothing };
        let mut s = Search::new(space, b, self.clock, later, None, report);
        (s.first, s.apart, s.by_room, s.most, s.hasty) = (self.first, self.apart, self.tree, self.most, self.hasty);
        s.dive = self.dive.unwrap_or(s.dive);
        if let Some(price) = self.cheapest {
            s.goal = Goal::Cheapest(f64::NEG_INFINITY, price);
            s.falling = true;
            b.spend_below(price);
        }
        s.start(self.open.unwrap_or_else(|| vec![Search::root(space.legality)]));
        let proven = s.run()?;
        let (open, closed) = s.branches();
        let row = s.best.take();
        let lower = open.iter().map(|n| n.loss).chain(row.as_ref().map(|r| r.loss)).fold(f64::INFINITY, f64::min);
        Ok(Answer { row, proven, lower, open, closed, counts: s.counts })
    }
}

pub struct Search<'a> {
    pub space: &'a Space<'a>,
    pub b: &'a Bounder,
    pub goal: Goal,
    pub later: Later,
    /// End at the first row.
    pub first: bool,
    /// Only rows that differ enough from these.
    pub apart: Option<Arc<Apart>>,
    /// How rows are told apart, with `Later::Apart` or `apart`.
    differ: Option<Arc<Differ>>,
    pub best: Option<Row>,
    /// The first row per price; per set of counted parts where rows are told apart.
    seen: HashMap<(u64, Signature), Row>,
    /// The loss that no result of the alternates can exceed: the worst of three rows that differ pairwise in at least 5 families.
    /// Any build is within 2 families of at most one of them, so two results leave one of the three allowed.
    horizon: f64,
    open: BinaryHeap<Entry>,
    waiting: BinaryHeap<Entry>,
    pub closed: Vec<Node>,
    overflow: bool,
    /// The key of the node at hand, for `least_open`.
    held: f64,
    pushed: u64,
    s: Session<'a>,
    pins: Known<Pin>,
    /// Per share class of cores (`Bounder::alike`): a goal none of them is below, and the bounds the last tuning took in vain.
    classes: Known<(f64, u64)>,
    floors: HashMap<Vec<usize>, Option<(f64, f64)>>,
    priced: Priced,
    finder: Option<Finder<'a>>,
    /// `Node::ban` of the node being split.
    ban: Arc<Vec<u64>>,
    no_ban: Arc<Vec<u64>>,
    tune: Tuning,
    pub clock: Clock,
    report: Report<'a>,
    /// Nodes this deep are walked depth first.
    dive: usize,
    /// Order open nodes by `Node::room`.
    by_room: bool,
    /// Out of time, or told to stop: open nodes are left.
    pub stopped: bool,
    /// `first`, and there is one.
    done: bool,
    /// Give up after so many nodes.
    pub most: Option<u64>,
    hasty: bool,
    /// `Request::cheapest`.
    falling: bool,
    pub counts: Counts,
    /// Priced bounds still to try when none closes a node, and those skipped without credit.
    credit: u32,
    skipped: u32,
    crew: Option<Arc<Crew>>,
    /// Of the crew's rows and of the own nodes: how many it has taken up and told.
    synced: (usize, u64),
}

impl<'a> Search<'a> {
    pub fn new(space: &'a Space<'a>, b: &'a Bounder, clock: Clock, later: Later, differ: Option<Arc<Differ>>, report: Report<'a>) -> Search<'a> {
        let no_ban = Arc::new(vec![0; space.legality.groups.len()]);
        Search {
            space, b, goal: Goal::Best, later, first: false, apart: None, differ, best: None, seen: HashMap::new(), horizon: f64::INFINITY,
            open: BinaryHeap::new(), waiting: BinaryHeap::new(), closed: Vec::new(), overflow: false, held: f64::INFINITY, pushed: 0,
            s: space.legality.session(), pins: Default::default(), classes: Default::default(), floors: HashMap::new(),
            priced: Priced::new(space.p, b, space.legality), finder: None, ban: no_ban.clone(), no_ban,
            tune: Tuning { deadline: clock.deadline, stop: Some(clock.stop.clone()), ..Tuning::default() },
            clock, report, dive: space.legality.groups.len() / 2, by_room: false, stopped: false, done: false, most: None, hasty: false, falling: false, counts: Counts::default(), credit: CREDIT, skipped: 0, crew: None, synced: (0, 0),
        }
    }

    /// The node that every build lies below.
    pub fn root(legality: &Legality) -> Node {
        let n = legality.groups.len();
        Node { assign: vec![UNDECIDED; n].into(), depth: 0, cost: 0.0, open_costs: Box::default(), loss: 0.0, tail: Tail::from_slice(&[0.0; 2]), pinned: false,
            deferred: true, ban: Arc::new(vec![0; n]), elsewhere: 0, room: 0.0 }
    }

    /// Is this a question of a trade: a goal to reach, not a best row to beat?
    fn trade(&self) -> bool {
        self.b.eval.best_so_far.as_ref().is_some_and(|b| b.loss_floor.is_some())
    }

    // ---- goals ----

    /// Take up a goal: the rows seen so far, and the nodes kept for it.
    pub fn aim(&mut self, goal: Goal, later: Later, apart: Option<Arc<Apart>>) {
        (self.goal, self.later, self.apart, self.best) = (goal, later, apart, None);
        let mut rows: Vec<Row> = self.seen.values().cloned().collect();
        rows.sort_by(compare_rows);
        rows.iter().for_each(|r| { self.consider(r); });
        let kept = std::mem::take(&mut self.closed);
        if std::mem::take(&mut self.overflow) {
            return self.start(vec![Search::root(self.space.legality)]);
        }
        kept.into_iter().for_each(|n| self.settle(n));
    }

    /// Open these nodes.
    pub fn start(&mut self, nodes: Vec<Node>) {
        for n in nodes {
            // A whole layout whose tuning was cut short is tuned within a budget again, not to the end.
            let deferred = n.deferred || !n.pinned && n.depth == n.assign.len();
            self.push(Node { deferred, ..n });
        }
    }

    /// Work until nothing is open. False: stopped before that.
    pub fn run(&mut self) -> Result<bool, String> {
        let begun = Instant::now();
        while !self.stopped && !self.done {
            if self.space.threads > 1 && self.open_count() > 1 && begun.elapsed() > ALONE {
                self.share()?;
                break;
            }
            let Some(e) = self.open.pop().or_else(|| self.waiting.pop()) else { break };
            self.held = e.key.0;
            self.process(e.node)?;
            self.held = f64::INFINITY;
        }
        (self.counts.tune_leaves, self.counts.tune_bounds) = (self.tune.leaves, self.tune.bounds);
        Ok(!self.stopped && !self.done)
    }

    /// The rest of `run`, on all threads.
    fn share(&mut self) -> Result<(), String> {
        let threads = self.space.threads;
        let pool = Pool { open: std::mem::take(&mut self.open), waiting: std::mem::take(&mut self.waiting), pushed: self.pushed, busy: 0 };
        let crew = Arc::new(Crew { open: (pool.open.len() + pool.waiting.len()).into(), pool: Mutex::new(pool), wake: Condvar::new(), idle: 0.into(), nodes: self.counts.nodes.into(),
            rows: Mutex::default(), news: 0.into(), stop: Arc::default(), held: (0..threads).map(|_| f64::INFINITY.to_bits().into()).collect() });
        let falling = self.falling;
        let (space, b, clock, hook) = (self.space, self.b, &self.clock, self.report.hook);
        let (goal, later, first, dive, by_room, most, hasty, horizon) = (self.goal, self.later, self.first, self.dive, self.by_room, self.most, self.hasty, self.horizon);
        let (apart, differ, best, seen, pins, classes) = (&self.apart, &self.differ, &self.best, &self.seen, &self.pins, &self.classes);
        let known = (apart.clone(), differ.clone(), best.clone(), seen.clone(), pins.clone(), classes.clone(), clock.clone());
        let (mine, others) = std::thread::scope(|scope| {
            let others: Vec<_> = (1..threads).map(|id| {
                let (crew, (apart, differ, best, seen, pins, classes, clock)) = (crew.clone(), known.clone());
                scope.spawn(move || {
                    let mut s = Search::new(space, b, clock, later, differ, Report { watch: &silent, hook });
                    (s.goal, s.first, s.apart, s.best, s.seen, s.horizon) = (goal, first, apart, best, seen, horizon);
                    (s.dive, s.by_room, s.most, s.hasty, s.pins, s.classes, s.falling) = (dive, by_room, most, hasty, pins, classes, falling);
                    let done = s.work(id, crew);
                    let out = done.map(|()| (std::mem::take(&mut s.closed), s.overflow, s.stopped, std::mem::take(&mut s.counts)));
                    drop(s);
                    crate::alloc::give_back();
                    out
                })
            }).collect();
            let mine = self.work(0, crew.clone());
            (mine, others.into_iter().map(|h| h.join().unwrap_or_else(|_| Err("a search thread failed".into()))).collect::<Vec<_>>())
        });
        mine?;
        self.sync();
        self.crew = None;
        let mut pool = crew.pool.lock().unwrap();
        (self.open, self.waiting, self.pushed) = (std::mem::take(&mut pool.open), std::mem::take(&mut pool.waiting), pool.pushed);
        for x in others {
            let (closed, overflow, stopped, counts) = x?;
            self.closed.extend(closed);
            self.overflow |= overflow;
            self.stopped |= stopped;
            // Its tuning counts are of its own tuner; `run` sets this search's.
            self.tune.leaves += counts.tune_leaves;
            self.tune.bounds += counts.tune_bounds;
            self.counts.add(&Counts { tune_leaves: 0, tune_bounds: 0, ..counts });
        }
        if self.overflow {
            self.closed = Vec::new();
        }
        self.synced = (0, 0);
        self.tune.crew = None;
        Ok(())
    }

    /// One thread's share of the work.
    fn work(&mut self, id: usize, crew: Arc<Crew>) -> Result<(), String> {
        self.tune.crew = Some(crew.stop.clone());
        self.synced = (0, self.counts.nodes);
        self.crew = Some(crew.clone());
        // Also when it panics: the others would wait for its node.
        struct Leave<'c>(&'c Crew);
        impl Drop for Leave<'_> {
            fn drop(&mut self) {
                if std::thread::panicking() {
                    let _pool = self.0.pool.lock();
                    self.0.stop.store(true, SeqCst);
                    self.0.wake.notify_all();
                }
            }
        }
        let _leave = Leave(&crew);
        let mut result = Ok(());
        while let Some(e) = crew.take(id) {
            result = self.process(e.node);
            crew.put_down(id);
            if result.is_err() || self.stopped || self.done {
                crew.end();
            }
        }
        (self.counts.tune_leaves, self.counts.tune_bounds) = (self.tune.leaves, self.tune.bounds);
        result
    }

    /// Take up what the other threads found, and tell them the own nodes.
    fn sync(&mut self) {
        let Some(crew) = self.crew.clone() else { return };
        crew.nodes.fetch_add(self.counts.nodes - self.synced.1, Relaxed);
        self.synced.1 = self.counts.nodes;
        self.stopped |= crew.stop.load(Relaxed);
        if crew.news.load(SeqCst) > self.synced.0 {
            let news = crew.rows.lock().unwrap()[self.synced.0..].to_vec();
            self.synced.0 += news.len();
            news.into_iter().for_each(|r| { self.adopt(r); });
        }
    }

    /// Nodes so far, of all threads.
    pub fn nodes(&self) -> u64 {
        self.crew.as_ref().map_or(self.counts.nodes, |c| c.nodes.load(Relaxed))
    }

    /// The least key of an open node, infinite when none is.
    pub fn least_open(&self) -> f64 {
        if let Some(crew) = &self.crew {
            let pool = crew.pool.lock().unwrap();
            let held = crew.held.iter().map(|x| f64::from_bits(x.load(Relaxed)));
            return held.chain([&pool.open, &pool.waiting].iter().filter_map(|q| q.peek()).map(|e| e.key.0)).fold(f64::INFINITY, f64::min);
        }
        [&self.open, &self.waiting].iter().filter_map(|q| q.peek()).fold(self.held, |x, e| x.min(e.key.0))
    }

    pub fn open_count(&self) -> usize {
        self.crew.as_ref().map_or(self.open.len() + self.waiting.len(), |c| c.open.load(Relaxed))
    }

    /// The nodes left open, and those closed.
    pub fn branches(&mut self) -> (Vec<Node>, Vec<Node>) {
        (self.open.drain().chain(self.waiting.drain()).map(|e| e.node).collect(), std::mem::take(&mut self.closed))
    }

    /// Losses above this are of no use to the goal, for builds that cost at least this much; None: any may be. A little too
    /// high is sound.
    fn cutoff(&self, cost: f64) -> Option<f64> {
        let e = &self.b.eval;
        if let Some(best) = &e.best_so_far {
            return Some(e.objective.primary_loss(best.goal()));
        }
        let goal = match self.goal {
            Goal::Best => self.best.as_ref().map(|r| r.loss),
            Goal::Cheapest(score, _) => Some(100.0 - score + 1e-9),
            Goal::Balanced(l) => {
                let merit = self.best.as_ref().map_or(f64::NEG_INFINITY, |r| l.merit(r.score(), r.cost));
                Some(100.0 - l.score - (merit + l.slope * (cost - l.cost)).max(0.0) + 1e-9)
            }
        };
        goal.into_iter().chain(e.limits.recoil_max.filter(|_| !e.objective.custom)).reduce(f64::min)
    }

    /// The least price in the open window (after, before) of a build below the node, or a little less where levels are rounded.
    fn least_cost(&self, n: &Node, after: f64, before: f64) -> Option<f64> {
        let exact = self.b.levels.exact;
        Bits::iter_words(&n.open_costs).map(|c| n.cost + c as f64 * self.b.levels.step).take_while(|&t| t < before)
            .find(|&t| t > after || !exact).map(|t| if exact { t } else { t.max(after) })
    }

    /// The most merit of a build below the node.
    fn merit(&self, n: &Node, l: &Line) -> Option<f64> {
        let score = 100.0 - n.loss;
        if !(score > l.score) {
            return None;
        }
        Some(l.merit(score, self.least_cost(n, l.cost, l.dearest)?))
    }

    /// May a build below the node rank at or before the best row?
    fn alive(&self, n: &Node) -> bool {
        let custom = self.b.eval.objective.custom;
        let may = match (self.goal, &self.best) {
            (Goal::Best, None) => true,
            (Goal::Best, Some(r)) => n.loss < r.loss || n.loss == r.loss && (!custom && !n.pinned || match n.tail.cmp_lex(&r.tail) {
                Ordering::Less => true,
                Ordering::Equal => self.least_cost(n, -1.0, f64::INFINITY).is_some_and(|c| c <= r.cost),
                Ordering::Greater => false,
            }),
            (Goal::Cheapest(score, _), best) => 100.0 - n.loss >= score && self.least_cost(n, -1.0, f64::INFINITY).is_some_and(|c| best.as_ref().is_none_or(|r| {
                // Where levels are rounded, an equal price may hide a lower one.
                c < r.cost || c == r.cost && (!self.b.levels.exact || n.loss < r.loss || n.loss == r.loss && (!n.pinned || n.tail.le_lex(&r.tail)))
            })),
            (Goal::Balanced(l), best) => self.merit(n, &l).is_some_and(|m| best.as_ref().is_none_or(|r| m >= l.merit(r.score(), r.cost))),
        };
        may && self.apart.as_ref().is_none_or(|a| a.reaches(&n.assign))
    }

    /// May a later goal want a build below the node?
    fn wanted_later(&self, n: &Node) -> bool {
        match (self.later, self.goal) {
            (Later::Nothing, _) | (_, Goal::Balanced(_)) => false,
            (Later::Trade, _) => true,
            (Later::Apart, _) => n.loss <= self.horizon,
            // Min's score is at least 0.6 times the best one found so far.
            (Later::Prices, Goal::Best) => self.best.as_ref().is_none_or(|r| !(r.score() > 0.0) || 100.0 - n.loss >= 0.6 * r.score()),
            (Later::Prices, Goal::Cheapest(score, before)) => 100.0 - n.loss >= score && self.least_cost(n, -1.0, before).is_some(),
        }
    }

    fn key(&self, n: &Node) -> (f64, f64) {
        if self.by_room {
            return (n.room, n.loss);
        }
        let cost = || self.least_cost(n, -1.0, f64::INFINITY).unwrap_or(f64::INFINITY);
        match self.goal {
            // A Custom list's first later entry is its loss again: by the second, or by price when there is none (whole plateaus
            // tie on a lone entry, and the cheapest build wins).
            Goal::Best if self.b.eval.objective.custom => (n.loss, n.tail.values().get(1).copied().unwrap_or_else(cost)),
            Goal::Best => (n.loss, n.tail.values()[0]),
            Goal::Cheapest(..) => (cost(), n.loss),
            Goal::Balanced(l) => (-self.merit(n, &l).unwrap_or(f64::NEG_INFINITY), n.loss),
        }
    }

    /// What the priced bound may count on: every wanted build's recoil and first entry.
    fn ask(&self, cost: f64) -> Ask<'static> {
        let e = &self.b.eval;
        if e.best_so_far.is_some() {
            return Ask { cap: e.limits.recoil_max, ..Ask::default() };
        }
        if e.objective.custom {
            // Only Max is the least first entry; and nodes kept for later hold no such bound of theirs.
            let key = self.best.as_ref().filter(|_| self.later == Later::Nothing && matches!(self.goal, Goal::Best)).map(|r| r.tail.values()[0]);
            return Ask { key, ..Ask::default() };
        }
        // Balanced's cutoff at the decided parts' price alone is too loose to refute much: 4 times that goal's time (944d89dd).
        let cap = if let Goal::Balanced(_) = self.goal { e.limits.recoil_max } else { self.cutoff(cost) };
        Ask { cap, ..Ask::default() }
    }

    // ---- rows ----

    /// Is this row the goal's best so far?
    fn consider(&mut self, r: &Row) -> bool {
        if self.apart.as_ref().is_some_and(|a| !a.holds(&r.config)) {
            return false;
        }
        let before = |x: &Row| compare_rows(r, x).is_lt();
        let better = match (self.goal, &self.best) {
            (Goal::Best, best) => best.as_ref().is_none_or(before),
            (Goal::Cheapest(score, _), best) => r.score() >= score && best.as_ref().is_none_or(|x| r.cost < x.cost || r.cost == x.cost && before(x)),
            (Goal::Balanced(l), best) => r.cost > l.cost && r.cost < l.dearest && r.score() > l.score && best.as_ref().is_none_or(|x| {
                let (m, n) = (l.merit(r.score(), r.cost), l.merit(x.score(), x.cost));
                m > n || m == n && before(x)
            }),
        };
        if better {
            self.best = Some(r.clone());
        }
        better
    }

    /// A real build from an earlier goal.
    pub fn know(&mut self, r: &Row) {
        self.consider(r);
    }

    fn offer(&mut self, row: Row) {
        let Some(crew) = self.crew.clone() else {
            self.adopt(row);
            return;
        };
        if self.adopt(row.clone()) {
            let mut rows = crew.rows.lock().unwrap();
            rows.push(row);
            crew.news.store(rows.len(), SeqCst);
        }
    }

    /// Take up a row; is it news?
    fn adopt(&mut self, row: Row) -> bool {
        if let Some(best) = &self.b.eval.best_so_far {
            // A side search may bring one that misses the question's goal at its price.
            if (self.falling || best.line.is_some()) && row.tail.values()[0] > best.wanted(row.cost) {
                return false;
            }
        }
        let news = self.consider(&row);
        if self.falling {
            self.b.spend_below(row.cost);
        }
        // A search that ends at its first row keeps its goal: its open nodes must cover all it was asked for.
        if let (Some(goal), Some(row), false) = (&self.b.eval.best_so_far, &self.best, self.first || self.falling) {
            // Goals are above 0, so their bits are in the same order.
            goal.goal.fetch_min(row.tail.values()[0].to_bits(), Relaxed);
        }
        self.done |= self.first && self.best.is_some();
        if matches!(self.later, Later::Nothing | Later::Trade) && self.differ.is_none() && !matches!(self.goal, Goal::Balanced(_)) {
            return news;
        }
        let parts = self.differ.as_ref().map_or_else(Vec::new, |d| d.config_signature(&row.config));
        let key = (if self.differ.is_some() { 0 } else { row.cost.to_bits() }, parts);
        if self.seen.get(&key).is_some_and(|old| !compare_rows(&row, old).is_lt()) {
            return news;
        }
        let loss = row.loss;
        self.seen.insert(key, row);
        if self.later == Later::Apart && loss < self.horizon {
            if let [.., Some((_, third))] = spread(&self.seen, 2 * MIN_DIFFERENCE - 1) {
                self.horizon = self.horizon.min(third.loss);
            }
        }
        true
    }

    /// The results so far: Max, Min and Balanced, or Max and two alternates.
    pub fn picks(&self) -> [Option<Row>; 3] {
        if self.differ.is_some() {
            return spread(&self.seen, MIN_DIFFERENCE).map(|x| x.map(|x| x.1.clone()));
        }
        let Some(max) = self.seen.values().min_by(|a, b| compare_rows(a, b)).or(self.best.as_ref()).cloned() else { return [None, None, None] };
        let least = 0.6 * max.score();
        let min = self.seen.values().filter(|r| r.score() >= least).min_by(|a, b| a.cost.total_cmp(&b.cost)).cloned();
        let Some(min) = min.filter(|m| max.score() > 0.0 && (&m.config_key, &m.tunes_key) != (&max.config_key, &max.tunes_key)) else { return [Some(max), None, None] };
        let balanced = Line::between(&min, &max).and_then(|l| {
            let merit = |r: &Row| l.merit(r.score(), r.cost);
            self.seen.values().filter(|r| r.cost > l.cost && r.cost < l.dearest && r.score() > l.score)
                .min_by(|a, b| merit(b).total_cmp(&merit(a)).then_with(|| compare_rows(a, b))).cloned()
        });
        [Some(max), Some(min), balanced]
    }

    // ---- bounds ----

    fn refutes(&mut self, cost: f64, ban: &mut [u64], effort: Effort) -> bool {
        let ask = self.ask(cost);
        let limited = self.b.eval.limits.any();
        if !limited && ask.cap.is_none() && ask.key.is_none() {
            return false;
        }
        // Without limits it seldom closes a node on some questions (camera alone: 3 times the cycles), so it must earn its asks:
        // one that closes a node pays for four that do not.
        if !limited && self.credit == 0 {
            self.skipped += 1;
            if self.skipped % ASK_ANYWAY != 0 {
                return false;
            }
        }
        let yes = part("priced bound", || self.priced.refutes(self.space.p, self.b, &mut self.s, cost, ask, ban, effort) == Some(true), |yes| *yes);
        self.credit = if yes { (self.credit + 4).min(CREDIT) } else { self.credit.saturating_sub(1) };
        yes
    }

    /// The bound of a partial build that differs from a legal one only in the groups of `changed` (`Legality::group_bit`).
    fn bound(&mut self, assign: &[u16], depth: usize, cost: f64, changed: u64) -> Bound {
        self.counts.nodes += 1;
        self.s.set(assign);
        if !self.s.possible_after(changed) {
            return Bound::Illegal;
        }
        let (p, b) = (self.space.p, self.b);
        // In a trade the priced bound finds the same out for less than finer boxes.
        let target = if b.eval.best_so_far.is_some() { f64::NEG_INFINITY } else { self.cutoff(cost).unwrap_or(f64::INFINITY) };
        let line = if let Goal::Balanced(l) = self.goal { Some(l) } else { None };
        let merit = self.best.as_ref().zip(line).map_or(f64::NEG_INFINITY, |(r, l)| l.merit(r.score(), r.cost));
        // The highest price level at which a build with this loss could still be Balanced (`pruning_proofs.md`, "Balanced price shaving").
        let dearest = |loss: f64, open: &Bits| {
            let (l, score) = (line?, 100.0 - loss);
            Bits::iter_words(&open.0).filter(|&c| {
                let price = cost + c as f64 * b.levels.step;
                score > l.score && price < l.dearest && !(b.levels.exact && price <= l.cost) && l.merit(score, price.max(l.cost)) >= merit
            }).last()
        };
        let x = b.node_with(p, &mut self.s, cost, target, if line.is_some() { Some(&dearest) } else { None });
        if !x.feasible {
            return Bound::Empty;
        }
        let mut n = Node { assign: assign.into(), depth, cost, open_costs: x.costs.0.into_boxed_slice(), loss: x.loss, tail: x.tail, pinned: false, deferred: false,
            ban: self.ban.clone(), elsewhere: 0, room: 0.0 };
        // The goal's exact least value, limits aside. The widened bound sits just below it, so builds that only tie the best row
        // stayed alive at any price (gun kick under an ADS limit: 2026-12-23).
        if let Some((loss, first)) = self.goal_floor(assign) {
            n.loss = n.loss.max(loss);
            n.tail = n.tail.lift_first(first);
        }
        // A node that its bound closes needs no exact loss.
        let useful = self.alive(&n) && self.cutoff(cost).is_none_or(|k| n.loss <= k);
        if let Some(core) = x.core.filter(|_| useful) {
            if !self.pin(core, x.plateau, &mut n) {
                return Bound::Empty;
            }
        }
        // `Bounder::exact` refuses rows above the cap.
        if !b.eval.objective.custom && b.eval.limits.recoil_max.is_some_and(|cap| n.loss > cap) || b.eval.best_so_far.is_some() && self.cutoff(cost).is_some_and(|k| n.loss > k) {
            return Bound::Empty;
        }
        Bound::Node(n)
    }

    /// `tune::goal_floor` of the session's build.
    fn goal_floor(&mut self, assign: &[u16]) -> Option<(f64, f64)> {
        let core = self.b.goal_core(&mut self.s)?;
        if let Some(known) = self.floors.get(&core) {
            return *known;
        }
        let (p, b) = (self.space.p, self.b);
        let floor = p.graph.mount(&p.model.mounts, &self.space.config(assign)).ok().and_then(|(mounted, _)| tune::goal_floor(p, b, &mounted).ok().flatten());
        self.floors.insert(core, floor);
        floor
    }

    /// Nothing open can change the loss of `n` (with a `plateau`: of its builds there), so tuning the decided parts gives it exactly.
    /// False: no build here is wanted.
    fn pin(&mut self, core: Vec<usize>, plateau: Option<Plateau>, n: &mut Node) -> bool {
        let cutoff = self.cutoff(n.cost);
        // A trade proven only to a precision: cores whose parts add the same share what their tunings show, up to the order of
        // float sums (`trade.rs` allows for it). PTR-32 tuned one such core 20 times over.
        let class = self.b.eval.best_so_far.as_ref().filter(|b| plateau.is_none() && b.loss_floor.is_some() && b.precision > 1.0).map(|_| self.b.alike(&core));
        let (above, spent) = class.as_ref().and_then(|c| self.classes.lock().unwrap().get(c).copied()).unwrap_or((f64::NEG_INFINITY, 0));
        if class.is_some() && cutoff.is_some_and(|k| above >= k) {
            return false;
        }
        // The bounds that its last tuning took in vain.
        let mut again = None;
        let known = self.pins.lock().unwrap().get(&core).cloned();
        let known = match known {
            Some(Pin::Above(c)) if cutoff.is_none_or(|k| c < k) => None,
            Some(Pin::Open(bounds)) => {
                again = Some(bounds);
                None
            }
            x => x,
        };
        if self.hasty && again.is_some_and(|x| x >= HASTE) {
            self.stopped = true;
            n.deferred = true;
            return true;
        }
        let pin = match known {
            Some(pin) => pin,
            // The decided parts alone must lie on the plateau; those of a known pin did, with the same mapped values.
            None if plateau.as_ref().is_some_and(|x| {
                let mounted = self.space.p.graph.mount(&self.space.p.model.mounts, &self.space.config(&n.assign));
                !mounted.is_ok_and(|(m, _)| self.b.on_plateau(&m, x))
            }) => return true,
            None => {
                // Most tunings of a proof only show that nothing fits; the priced bound often shows it for far less.
                let mut empty = self.refutes(n.cost, &mut n.ban.to_vec(), priced::TUNING);
                if self.trade() && !empty && self.improve(&n.assign) && !self.done {
                    self.s.set(&n.assign);
                    empty = self.refutes(n.cost, &mut n.ban.to_vec(), priced::TUNING);
                }
                // The cheapest build needs any tuning within its limits; many layouts at the edge have none (RM277: 60 s of tunings).
                let splits = self.trade() || matches!(self.goal, Goal::Cheapest(..));
                if let Some(bounds) = again.filter(|_| splits && !empty) {
                    empty = part("slider split", || self.split_sliders(n, bounds.max(spent) / SPLIT_SHARE), |yes| *yes);
                }
                if self.done {
                    return true; // Its first build was found: the node stays open.
                }
                if empty {
                    if let (Some(class), Some(k)) = (class, self.cutoff(n.cost)) {
                        let mut all = self.classes.lock().unwrap();
                        let c = all.entry(class).or_insert((k, 0));
                        c.0 = c.0.max(k);
                    }
                    return self.lift(n);
                }
                if again.is_none() && spent > 0 {
                    // A core like it ran out of budget: it waits with that one, or each of its kind would get four times the last's
                    // before anything else is tried (AK-12: 2 million bounds in one tuning, with builds a few nodes away).
                    self.pins.lock().unwrap().insert(core, Pin::Open(spent));
                    self.counts.deferrals += 1;
                    n.deferred = true;
                    return true;
                }
                let budget = again.max(Some(spent)).filter(|&b| b > 0).map_or(TUNE_BUDGET, |b| b.saturating_mul(4));
                let Some(pin) = part("pinned tuning", || self.tune_core(n, budget), Option::is_some) else { return true };
                if let Some(class) = class {
                    let (above, bounds) = match pin { Pin::Above(x) | Pin::Exact(x, _) => (x, 0), Pin::Open(b) => (f64::NEG_INFINITY, b), Pin::Unscorable => (f64::NEG_INFINITY, 0) };
                    let mut all = self.classes.lock().unwrap();
                    let c = all.entry(class).or_insert((above, bounds));
                    *c = (c.0.max(above), c.1.max(bounds));
                }
                self.pins.lock().unwrap().insert(core, pin.clone());
                if let Pin::Exact(loss, _) = pin {
                    if n.depth < n.assign.len() && self.alive(&Node { loss, pinned: true, ..n.clone() }) {
                        self.propose(n, Ok(loss));
                    }
                }
                pin
            }
        };
        let off = plateau.map_or(f64::INFINITY, |x| x.off);
        match pin {
            Pin::Above(c) => n.loss = n.loss.max(next_up(c).min(off)),
            Pin::Exact(loss, _) if off <= loss => n.loss = n.loss.max(off),
            Pin::Exact(loss, first) => {
                (n.loss, n.pinned) = (loss, true);
                // The bound sits just below the exact entry, so ties stayed alive at any price (AKM lowest gun kick: 3.3M nodes in 5 s).
                if let Some(x) = first {
                    n.tail = n.tail.lift_first(x);
                }
            }
            Pin::Open(_) => n.deferred = true,
            // Where the loss does not read the firing schedule, a build below may be scheduled, and scored, differently.
            Pin::Unscorable => return off < f64::INFINITY || !self.b.eval.uses_timing(),
        }
        true
    }

    /// The priced bound left nothing here within the cutoff: true when a later goal may look above it, and the node's loss then
    /// says so. Without a cutoff it was the limits alone, which stay.
    fn lift(&self, n: &mut Node) -> bool {
        let prices = matches!(self.later, Later::Prices | Later::Apart) && !self.b.eval.objective.custom;
        let Some(k) = self.cutoff(n.cost).filter(|_| prices) else { return false };
        n.loss = n.loss.max(next_up(k));
        true
    }

    /// The best tuning of the decided parts within a budget; None when it was cut short by a stop.
    fn tune_core(&mut self, n: &Node, budget: u64) -> Option<Pin> {
        let (p, b) = (self.space.p, self.b);
        let config = self.space.config(&n.assign);
        let (mounted, cost) = p.graph.mount(&p.model.mounts, &config).ok()?;
        self.counts.pinned_tunings += 1;
        let cutoff = self.cutoff(cost);
        let t = &mut self.tune;
        (t.aim, t.cutoff, t.cut, t.budget, t.over_budget) = (Aim::Pin, cutoff, false, Some(t.bounds + budget), false);
        let row = best_tuning(p, b, &config, &mounted, cost, t);
        (t.aim, t.cutoff, t.budget) = (Aim::Full, None, None);
        let row = row.ok()?;
        if t.stopped {
            return None;
        }
        if std::mem::take(&mut t.over_budget) {
            self.counts.deferrals += 1;
            // The best tuning it reached is a real build: an early row (M4A1 at 300 ms ADS time deferred nearly every pin and had none).
            if let Some(r) = row.filter(|r| self.alive(&Node { loss: r.loss, ..n.clone() })) {
                self.propose(n, Err(r));
            }
            return Some(Pin::Open(budget));
        }
        Some(match row {
            Some(r) => Pin::Exact(r.loss, t.first(r.loss).filter(|_| b.eval.objective.custom)),
            None if t.cut => Pin::Above(cutoff.unwrap()),
            None => Pin::Unscorable,
        })
    }

    // ---- early rows ----

    /// Offer the cheapest legal build below a node, long before the walk gets there. `Ok`: the least loss of its decided parts, to
    /// tune to; `Err`: a tuning of them that may not be the best, to take as it is.
    fn propose(&mut self, n: &Node, known: Result<f64, Row>) {
        let (p, b) = (self.space.p, self.b);
        let mut full = n.assign.to_vec();
        if !self.complete(&mut full, n.depth, n.cost, &mut { STEPS }) {
            return;
        }
        self.counts.proposals += 1;
        let config = self.space.config(&full);
        let Ok((mounted, cost)) = p.graph.mount(&p.model.mounts, &config) else { return };
        let row = match known {
            Ok(loss) => {
                (self.tune.aim, self.tune.cutoff) = (Aim::Look, Some(loss));
                let row = best_tuning(p, b, &config, &mounted, cost, &mut self.tune);
                (self.tune.aim, self.tune.cutoff) = (Aim::Full, None);
                row
            }
            Err(r) => b.exact(p, &mounted, &r.tunes).map(|x| x.map(|(loss, tail)| Row { loss, tail, cost, config_key: tune::config_key(&config), config, ..r })),
        };
        if let Ok(Some(row)) = row {
            self.offer(row);
        }
    }

    /// Decide the slots from d on, cheapest parts first, to a legal build within the budget that differs enough.
    fn complete(&mut self, assign: &mut [u16], d: usize, cost: f64, steps: &mut u32) -> bool {
        if self.apart.as_ref().is_some_and(|a| !a.reaches(assign)) {
            return false;
        }
        if d == assign.len() {
            return true;
        }
        let space = self.space;
        let mut order: Vec<usize> = (0..=space.legality.groups[d].choices.len()).filter(|&c| cost + space.price(d, c) <= self.b.spend()).collect();
        order.sort_by(|&x, &y| space.price(d, x).total_cmp(&space.price(d, y)));
        for c in order {
            if *steps == 0 {
                break;
            }
            *steps -= 1;
            assign[d] = c as u16;
            self.s.set(assign);
            if self.s.possible_after(space.legality.group_bit(d)) && self.complete(assign, d + 1, cost + space.price(d, c), steps) {
                return true;
            }
        }
        assign[d] = UNDECIDED;
        false
    }

    /// A trade's core that may hold a better build: offer one now. Its tuning otherwise spends its whole budget on builds that miss
    /// the cutoff by a hair (PTR-32: 0.06%), and a better goal moves the cutoff away from them.
    fn improve(&mut self, assign: &[u16]) -> bool {
        let mut finder = self.finder.take().unwrap_or_else(|| Finder::new(self.space, self.b, self.apart.clone()));
        let row = part("finder", || finder.look(assign, &self.ban, Finder::PER_CORE, &|| false).ok().flatten(), Option::is_some);
        self.finder = Some(finder);
        let found = row.is_some();
        row.into_iter().for_each(|r| self.offer(r));
        found
    }

    /// Before a core is tuned again, for a trade or the cheapest build: does `Priced::split` leave no tuning of it? A trade's build
    /// it finds is offered.
    fn split_sliders(&mut self, n: &Node, tests: u64) -> bool {
        let (p, b) = (self.space.p, self.b);
        let best = b.eval.best_so_far.as_ref();
        let Some(cap) = b.eval.limits.recoil_max.or_else(|| self.cutoff(n.cost)) else { return false };
        // The core as a whole weapon, to score tunings on.
        let mut full = n.assign.to_vec();
        let layout = self.complete(&mut full, n.depth, n.cost, &mut { STEPS }).then(|| self.space.config(&full))
            .and_then(|config| p.graph.mount(&p.model.mounts, &config).ok().map(|(mounted, cost)| (config, mounted, cost)));
        self.s.set(&n.assign);
        let (ask, ban, clock) = (self.ask(n.cost), self.ban.clone(), self.clock.clone());
        let crew = self.crew.clone();
        let mut found = None;
        let empty = self.priced.split(p, b, &mut self.s, n.cost, ask, &ban, tests, &|| clock.over() || crew.as_ref().is_some_and(|c| c.stop.load(Relaxed)), &mut |mix| {
            let (Some(best), Some((config, mounted, cost))) = (best, &layout) else { return false };
            found = tune::polish(p, b, config, mounted, *cost, mix, best.wanted(*cost), cap).ok().flatten();
            found.is_some()
        });
        found.into_iter().for_each(|r| self.offer(r));
        empty == Some(true)
    }

    /// An early Balanced row: from the best so far (else `max`), change one slot at a time (what it hosts goes with it) while the
    /// merit grows. The walk alone finds a good one late (944d89dd: every bound twice as dear until then). Speed only.
    pub fn climb(&mut self, max: &Row) {
        let Goal::Balanced(l) = self.goal else { return };
        let (space, b) = (self.space, self.b);
        let groups = &space.legality.groups;
        let mut at = space.assignment(&self.best.as_ref().unwrap_or(max).config);
        let merit = |s: &Self| s.best.as_ref().map_or(f64::NEG_INFINITY, |r| l.merit(r.score(), r.cost));
        loop {
            // Every neighbour by its bound, best first.
            let mut near: Vec<(f64, f64, Vec<u16>)> = Vec::new();
            for (g, group) in groups.iter().enumerate() {
                let hosted = format!("{}/", group.path);
                for c in (0..=group.choices.len() as u16).filter(|&c| c != at[g]) {
                    if self.time_up() {
                        return;
                    }
                    let mut next = at.clone();
                    next.iter_mut().zip(groups).filter(|x| x.1.path.starts_with(&hosted)).for_each(|x| *x.0 = 0);
                    next[g] = c;
                    let cost = space.cost(&next);
                    if !(cost > l.cost && cost < l.dearest && cost <= b.budget) {
                        continue;
                    }
                    self.s.set(&next);
                    if self.s.possible() {
                        let x = b.node(space.p, &mut self.s, cost);
                        if x.feasible { near.push((l.merit(100.0 - x.loss, cost), cost, next)); }
                    }
                }
            }
            near.sort_by(|a, b| b.0.total_cmp(&a.0));
            let before = merit(self);
            for (bound, cost, next) in near {
                let best = merit(self);
                if bound <= best || self.time_up() {
                    break;
                }
                if let Bound::Node(n) = self.bound(&next, next.len(), cost, u64::MAX) {
                    if n.pinned && self.alive(&n) {
                        self.propose(&n, Ok(n.loss));
                    }
                }
                if merit(self) > best {
                    at = next;
                }
            }
            if merit(self) <= before {
                return;
            }
        }
    }

    // ---- the walk ----

    fn push(&mut self, node: Node) {
        if let Some(crew) = self.crew.clone() {
            let key = self.key(&node);
            let mut pool = crew.pool.lock().unwrap();
            pool.pushed += 1;
            let e = Entry { key, at: pool.pushed, node };
            if e.node.deferred { pool.waiting.push(e) } else { pool.open.push(e) }
            let open = crew.open.fetch_add(1, Relaxed) + 1;
            drop(pool);
            self.counts.peak = self.counts.peak.max(open);
            if crew.idle.load(Relaxed) > 0 {
                crew.wake.notify_one();
            }
            return;
        }
        self.pushed += 1;
        let e = Entry { key: self.key(&node), at: self.pushed, node };
        if e.node.deferred { self.waiting.push(e) } else { self.open.push(e) }
        self.counts.peak = self.counts.peak.max(self.open_count());
    }

    /// Keep a node open, for later, or not at all. A search that ends at its first row keeps them all: the next question is tighter
    /// than that row, so what it beats is not done with.
    fn settle(&mut self, n: Node) {
        if self.first && self.done || self.alive(&n) { self.push(n) } else { self.close(n) }
    }

    /// This goal is done with the node.
    fn close(&mut self, n: Node) {
        if self.overflow || !self.wanted_later(&n) {
            return;
        }
        if self.closed.len() >= KEEP / self.crew.as_ref().map_or(1, |_| self.space.threads) && self.later != Later::Trade {
            (self.closed, self.overflow) = (Vec::new(), true);
            return;
        }
        self.closed.push(Node { ban: self.no_ban.clone(), ..n });
    }

    /// Must the thread leave its node open? Also once `sync` brings another thread's row to a search that ends at its first.
    fn time_up(&mut self) -> bool {
        self.sync();
        self.stopped |= self.tune.stopped || self.clock.over() || self.most.is_some_and(|m| self.nodes() >= m);
        (self.report.watch)(self);
        if let Some(delay) = test_delay() {
            std::thread::sleep(delay);
        }
        self.stopped || self.done
    }

    /// One open node: tested again, then split, or walked depth first.
    fn process(&mut self, n: Node) -> Result<(), String> {
        if self.time_up() {
            self.push(n);
            return Ok(());
        }
        let n = if n.deferred {
            // Its pinned tuning now gets a larger budget and today's rows.
            let again = self.bound(&n.assign, n.depth, n.cost, u64::MAX);
            if self.tune.stopped {
                self.push(n);
                return Ok(());
            }
            match again {
                Bound::Node(x) => Node { elsewhere: n.elsewhere, room: n.room, loss: x.loss.max(n.loss), ..x },
                Bound::Illegal => return Ok(()),
                Bound::Empty => {
                    if self.later == Later::Trade { self.close(n) }
                    return Ok(());
                }
            }
        } else { n };
        if n.deferred || !self.alive(&n) {
            self.settle(n);
        } else if n.depth >= self.dive || n.depth == n.assign.len() || self.open_count() >= OPEN {
            return self.dive(n);
        } else {
            self.children(&n).into_iter().for_each(|k| self.settle(k));
        }
        Ok(())
    }

    /// Depth first, best child first.
    fn dive(&mut self, n: Node) -> Result<(), String> {
        if self.done || self.time_up() {
            self.push(n);
            return Ok(());
        }
        if n.deferred || !self.alive(&n) {
            self.settle(n);
            return Ok(());
        }
        if n.depth == n.assign.len() {
            return self.leaf(n);
        }
        let mut kids: Vec<((f64, f64), Node)> = self.children(&n).into_iter().map(|k| (self.key(&k), k)).collect();
        kids.sort_by(|a, b| a.0.0.total_cmp(&b.0.0).then(a.0.1.total_cmp(&b.0.1)));
        for (i, (_, k)) in kids.into_iter().enumerate() {
            // Others wait: they get this subtree's other branches.
            if i > 0 && self.crew.as_ref().is_some_and(|c| c.idle.load(Relaxed) > c.open.load(Relaxed)) {
                self.settle(k);
            } else {
                self.dive(k)?;
            }
        }
        Ok(())
    }

    /// A whole layout: its best tuning.
    fn leaf(&mut self, n: Node) -> Result<(), String> {
        let (space, b) = (self.space, self.b);
        if let Some(k) = &space.packages {
            if k.leaf_cut(&n.assign, &mut self.s, space.legality, &|a| tune::config_key(&space.config(a))) {
                self.counts.package_leaf_cuts += 1;
                return Ok(());
            }
        }
        let config = space.config(&n.assign);
        let (mounted, cost) = space.p.graph.mount(&space.p.model.mounts, &config)?;
        self.counts.layouts += 1;
        // Later goals need each layout's best row, not only one that beats this goal's.
        self.tune.beat = self.best.as_ref().filter(|_| self.later == Later::Nothing && matches!(self.goal, Goal::Best)).map(|r| (r.loss, r.tail, r.cost));
        // A pinned loss is what its best tuning has. Were it ever missed by a rounding, all of them are tried.
        (self.tune.cutoff, self.tune.cut) = (n.pinned.then_some(n.loss), false);
        let mut row = best_tuning(space.p, b, &config, &mounted, cost, &mut self.tune);
        self.tune.cutoff = None;
        if n.pinned && matches!(row, Ok(None)) && self.tune.cut {
            row = best_tuning(space.p, b, &config, &mounted, cost, &mut self.tune);
        }
        self.tune.beat = None;
        let row = row?;
        let cut_short = self.tune.stopped;
        // A trade asks for a build at its goal; this layout has none, or none yet.
        let row = row.filter(|r| !self.first || !self.trade() || r.tail.values()[0] <= b.eval.best_so_far.as_ref().unwrap().wanted(r.cost));
        if cut_short || row.is_some() && self.first {
            // Its tuning is not over; or another tuning may still fit a tighter limit.
            self.push(n);
        } else if row.is_none() && self.later == Later::Trade {
            self.close(n);
        }
        row.into_iter().for_each(|r| self.offer(r));
        Ok(())
    }

    /// Split a node at its next slot, without the choices the priced bound rules out.
    fn children(&mut self, n: &Node) -> Vec<Node> {
        let mut ban = n.ban.to_vec();
        ban[n.depth] |= n.elsewhere;
        if let Some(a) = &self.apart {
            a.bans(&n.assign, &mut ban);
        }
        // A pinned node has its exact loss under the limits.
        if !n.pinned {
            self.s.set(&n.assign);
            if self.refutes(n.cost, &mut ban, priced::NODE) {
                let mut n = n.clone();
                if self.lift(&mut n) || self.later == Later::Trade {
                    self.close(n);
                }
                return Vec::new();
            }
        }
        let room = self.priced.room;
        self.ban = if ban == *n.ban { n.ban.clone() } else { Arc::new(ban) };
        let mut out = self.split(n);
        // An only child says nothing new: on to its children without the priced bound, which refuted none of these. Only in a trade:
        // a plain search then finds its first row far later (M4A1 Detonation: 7.8 s to a proof, not 0.9).
        while let [k] = &out[..] {
            if !self.trade() || k.pinned || k.deferred || k.depth == k.assign.len() || !self.alive(k) {
                break;
            }
            let k = out.pop().unwrap();
            out = self.split(&k);
        }
        self.ban = self.no_ban.clone();
        out.iter_mut().for_each(|k| k.room = room);
        out
    }

    fn split(&mut self, n: &Node) -> Vec<Node> {
        let (space, d, ban) = (self.space, n.depth, self.ban.clone());
        let mut out = Vec::new();
        let mut assign = n.assign.to_vec();
        // The choices this goal rules out, as bits; those past the mask are closed one by one.
        let mut lost = 0u64;
        for c in 0..=space.legality.groups[d].choices.len() {
            if c < 64 && n.elsewhere >> c & 1 == 1 {
                continue;
            }
            if banned(&ban[..], d, c) {
                lost |= 1 << c;
                continue;
            }
            assign[d] = c as u16;
            if space.symmetry.violates(&assign, d) {
                self.counts.symmetry_cuts += 1;
                continue;
            }
            if space.packages.as_ref().is_some_and(|k| k.cuts(&assign, d)) {
                self.counts.package_cuts += 1;
                continue;
            }
            let cost = n.cost + space.price(d, c);
            if !(cost <= self.b.spend()) {
                continue;
            }
            match self.bound(&assign, d + 1, cost, space.legality.group_bit(d)) {
                Bound::Node(k) => out.push(k),
                // Only a trade's limits get tighter from goal to goal.
                Bound::Empty if self.later == Later::Trade => if c < 64 { lost |= 1 << c } else {
                    self.close(Node { assign: assign.clone().into(), depth: d + 1, cost, pinned: false, deferred: false, elsewhere: 0, ..n.clone() });
                },
                _ => {}
            }
        }
        let mut rest = Node { elsewhere: !lost, pinned: false, ..n.clone() };
        if lost != 0 && (self.lift(&mut rest) || self.later == Later::Trade) {
            self.close(rest);
        }
        out
    }
}

impl Line {
    /// None when Max does not score higher.
    pub fn between(min: &Row, max: &Row) -> Option<Line> {
        (max.score() > min.score()).then(|| Line { score: min.score(), cost: min.cost, slope: (max.score() - min.score()) / (max.cost - min.cost), dearest: max.cost })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A search that ends at its first row leaves every branch open, also when another thread found the row: the next question
    /// asks for more than that row, and a branch dropped as worse than it once certified a wrong alternate (2026-12-30, 1 run in 50).
    #[test]
    #[ignore = "needs MODEL=<exported model>; tools/verify_rust.mjs gives one"]
    fn another_threads_row_drops_no_branch() {
        let model = std::fs::read_to_string(std::env::var("MODEL").expect("MODEL")).unwrap();
        let q = crate::request::Question::new(&model, r#"{"weights": {"pattern": 1}}"#).unwrap();
        let ready = crate::solve::prepare(&q, &q.limits, false, true).unwrap();
        let space = Space { p: &q.p, legality: &ready.legality, symmetry: Symmetry::none(ready.legality.groups.len()), packages: None, threads: 2 };
        let clock = Clock { started: Instant::now(), deadline: None, stop: Arc::default() };
        let report = Report { watch: &silent, hook: false };
        let row = Request { first: true, ..Request::new(&clock) }.run(&space, &ready.b, report).unwrap().row.unwrap();

        let mut s = Search::new(&space, &ready.b, clock, Later::Nothing, None, report);
        s.first = true;
        let crew = Arc::new(Crew { pool: Mutex::new(Pool { open: BinaryHeap::new(), waiting: BinaryHeap::new(), pushed: 0, busy: 0 }), wake: Condvar::new(),
            open: 0.into(), idle: 0.into(), nodes: 0.into(), rows: Mutex::new(vec![row.clone()]), news: 1.into(), stop: Arc::default(), held: Vec::new() });
        s.crew = Some(crew.clone());
        let worse = Node { loss: row.loss + 1.0, ..Search::root(space.legality) };

        assert!(s.time_up(), "the other thread's row must end this thread's work");
        assert!(!s.alive(&worse), "the test needs a branch that is worse than the row");
        s.settle(worse.clone());
        assert_eq!(crew.open.load(Relaxed), 1, "settle dropped a branch");
        s.process(worse).unwrap();
        assert_eq!(crew.open.load(Relaxed), 2, "process dropped a branch");
    }
}
