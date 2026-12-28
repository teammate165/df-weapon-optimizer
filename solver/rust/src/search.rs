//! The shared search (spec §5.2, §5.3): one frontier of partial assignments, each bounded once, tested against
//! Maximum, Minimum Acceptable and Balanced. A node is dropped only when every phase can drop it. Nodes that
//! only a later phase still needs are parked with their stored bounds and re-tested once that phase's
//! objective is fixed (Max's certified score fixes Min's threshold; Max and Min fix Balanced's endpoint line).
//! Workers expand the frontier best-first by the current phase's bound and dive depth-first below `dive_depth`.
//!
//! Parallelism (spec §7): one worker per logical CPU (`Options::threads`). The frontier (`Pool`) is a set of
//! locked heaps: a push goes to a random heap, a pop takes the better top of two, so exploration is best-first
//! only approximately. Past `frontier_cap` open nodes a popped node is dived instead of expanded, and past
//! `park_cap` parked nodes the next phase restarts from the root. Pinned tunings over their budget wait in a
//! deferred heap, taken only when the others are empty. The row archive and the phase's incumbents (`Shared`)
//! sit behind their own mutex with a version counter; a worker prunes with a copy (`View`) refreshed when the
//! version changes. Incumbents only improve within a phase, so a stale copy prunes less, never wrongly. The
//! pinned-loss cache (`PinCache`) runs one tuning per core at a time. A phase ends when `pending` (open plus
//! held nodes) reaches 0; phase transitions run on one thread. Every phase is an exact search under a total order
//! (`compare_rows`), so the certificates do not depend on the order nodes are explored in, nor on the number of
//! workers; node counts do. Proofs: `docs/optimization/pruning_proofs.md`, "CPU speed changes".
//!
//! Categories and ties follow today's rules (`tools/exact_ordinary.mjs` `categories`, `exact_ordinary_phase.mjs`):
//! - Max: smallest loss, then handling, then price, then canonical keys.
//! - Min: cheapest price with score ≥ 0.6 × Max's score; at that price the strongest row.
//! - Balanced: price strictly between Min's and Max's, score above Min's, largest endpoint-line merit
//!   `score − minScore − slope·(price − minPrice)`; ties to the stronger row.
//!
//! Operations with alternates (`Options::differ`) runs one phase instead, `Stage::Top`, for three results together:
//! Max, then the best build that differs from it in at least `MIN_DIFFERENCE` part families, then the best that
//! differs so from both. A node is alive while a completion could still beat one of the three and differ enough from
//! the better ones. A better Max or first alternate changes which builds are allowed, so dead nodes are parked and
//! tested again when the frontier runs dry; the phase ends when none is alive. Proof: `pruning_proofs.md`,
//! "Operations alternates".
//!
//! Pruning is tie-safe: a node is dropped for a phase only when its bound is strictly worse than the
//! incumbent (an equal bound may still win a tie).
//!
//! Interruption (spec §8): the deadline or the shared stop flag (stop or pause command, Ctrl+C) makes every
//! worker hand its unfinished nodes back to the frontier: a dive pushes its remaining children, a leaf whose
//! tuning was cut short is pushed back whole, and a pinned tuning cut short is neither cached nor used (the node
//! keeps its plain bound). The frontier plus the parked nodes then cover every completion not yet decided, so
//! the state can be saved (`Saved`) and resumed into the same certificates as an uninterrupted run.
use crate::priced::{Effort, LOOK, NODE, TUNING};
use crate::bound::{Bits, Bounder, Contrib, NodeBound};
use crate::differ::{count, Apart, Differ, Signature, MIN_DIFFERENCE};
use crate::legal::{Legality, Session, UNDECIDED};
use crate::scorer::Prepared;
use crate::objective::Tail;
use crate::tune::{best_tuning, compare_rows, loss_ties, Row, Ties, TuneStats};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BinaryHeap, HashMap};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

/// `ACCEL_TARGET=slot=item,slot=item,…`: trace every node whose decided items all belong to that build (a
/// certificate that should have been found, say), with its bound before and after pinning. Read once.
fn target_build() -> Option<&'static [String]> {
    static TARGET: std::sync::OnceLock<Option<Vec<String>>> = std::sync::OnceLock::new();
    TARGET.get_or_init(|| std::env::var("ACCEL_TARGET").ok().map(|t| t.split(',').map(str::to_string).collect())).as_deref()
}

/// A pinned core's exact loss.
#[derive(Clone)]
enum Pin {
    /// The loss, the loss-optimal tunings of the core's loss controls when at most `TIE_CAP`, and (Custom, when the
    /// tuning walked every loss-optimal tuning) the least first tail entry among them: the primary's raw key, which
    /// reads only loss inputs, so every completion's is at least this.
    Exact(f64, Option<std::sync::Arc<Ties>>, Option<f64>),
    /// The decided purchases cannot be scored (cannot fire): neither can any completion.
    Unscorable,
    /// Pinning failed for another reason: keep the plain bound.
    Failed,
    /// Every completion's loss is strictly above this value (a tuning with a cutoff found nothing at or below it).
    Above(f64),
    /// The tuning gave up at this budget (bound evaluations); the next attempt gets four times as much.
    Deferred(u64),
}

/// The pinned-loss cache, shared by every worker: sharded by core, and a core whose tuning is running is marked
/// busy, so another worker that reaches the same core waits for that result instead of tuning it again (spec §10
/// item 6, "pinned tunings"). A busy entry keeps the value it replaced, restored if the tuning is cut short.
struct PinCache {
    shards: Vec<(Mutex<HashMap<Vec<usize>, PinSlot>>, Condvar)>,
    /// Per class of cores (`Bounder::alike`): what no build is below, and the largest budget a tuning ran out of.
    classes: Mutex<HashMap<Vec<usize>, (f64, u64)>>,
}

enum PinSlot {
    Busy(Option<Pin>),
    Done(Pin),
}

/// What `PinCache::claim` found: a usable value, or the caller now owns the core's tuning.
enum Claim {
    Hit(Pin),
    /// The caller tunes; the budget of the core's last deferred attempt, if any.
    Mine(Option<u64>),
}

const PIN_SHARDS: usize = 64;
/// `Pool::push` target for the deferred queue.
const DEFERRED: usize = usize::MAX;

impl PinCache {
    fn new() -> PinCache {
        PinCache { shards: (0..PIN_SHARDS).map(|_| (Mutex::new(HashMap::new()), Condvar::new())).collect(), classes: Mutex::default() }
    }

    fn shard(&self, core: &[usize]) -> &(Mutex<HashMap<Vec<usize>, PinSlot>>, Condvar) {
        let h = core.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, &x| (h ^ x as u64).wrapping_mul(0x0000_0100_0000_01b3));
        &self.shards[(h >> 32) as usize % PIN_SHARDS]
    }

    /// A cached value that `reuse` accepts, waiting while another worker tunes the core; otherwise the core is
    /// marked busy and the caller must call `finish`.
    fn claim(&self, core: &[usize], reuse: impl Fn(&Pin) -> bool) -> Claim {
        let (lock, cv) = self.shard(core);
        let mut map = locked(lock);
        loop {
            match map.get_mut(core) {
                Some(PinSlot::Done(v)) if !matches!(v, Pin::Deferred(_)) && reuse(v) => return Claim::Hit(v.clone()),
                Some(PinSlot::Busy(_)) => {
                    map = cv.wait(map).unwrap_or_else(|e| e.into_inner());
                }
                Some(slot) => {
                    let PinSlot::Done(old) = std::mem::replace(slot, PinSlot::Busy(None)) else { unreachable!() };
                    let budget = if let Pin::Deferred(b) = old { Some(b) } else { None };
                    *slot = PinSlot::Busy(Some(old));
                    return Claim::Mine(budget);
                }
                None => {
                    map.insert(core.to_vec(), PinSlot::Busy(None));
                    return Claim::Mine(None);
                }
            }
        }
    }

    /// End a claimed tuning: store its exact result, or (None: cut short) restore what was there before.
    fn finish(&self, core: &[usize], result: Option<Pin>) {
        let (lock, cv) = self.shard(core);
        let mut map = locked(lock);
        let previous = match map.remove(core) {
            Some(PinSlot::Busy(previous)) => previous,
            _ => None,
        };
        if let Some(v) = result.or(previous) {
            map.insert(core.to_vec(), PinSlot::Done(v));
        }
        cv.notify_all();
    }
}

/// Diagnostic (`ACCEL_CHECK_LEGALITY`): compare every incremental legality check with the full one.
fn check_legality() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("ACCEL_CHECK_LEGALITY").is_some())
}

/// Test hook (`ACCEL_TEST_NODE_DELAY_US`): sleep this many microseconds per node, so a stop or Ctrl+C test lands
/// mid-search whatever the weapon's natural solve time.
fn test_node_delay() -> Option<std::time::Duration> {
    static DELAY: std::sync::OnceLock<Option<std::time::Duration>> = std::sync::OnceLock::new();
    *DELAY.get_or_init(|| {
        std::env::var("ACCEL_TEST_NODE_DELAY_US").ok()?.parse().ok().filter(|&us: &u64| us > 0).map(std::time::Duration::from_micros)
    })
}

/// Order-preserving map of finite floats to integers (and back), for bisection over floats.
/// The decided choices of an assignment as (slot path, item id) rows.
fn config_from(legality: &Legality, assign: &[u16]) -> Vec<(String, String)> {
    let mut config = Vec::new();
    for (g, &c) in assign.iter().enumerate() {
        if c != 0 && c != UNDECIDED {
            let ch = &legality.groups[g].choices[c as usize - 1];
            config.push((legality.groups[g].path.clone(), ch.item.clone()));
        }
    }
    config
}

fn ordered(x: f64) -> u64 {
    let b = x.to_bits();
    if b >> 63 == 1 { !b } else { b | (1 << 63) }
}
fn unordered(k: u64) -> f64 {
    f64::from_bits(if k >> 63 == 1 { k & !(1 << 63) } else { !k })
}

/// The smallest float above a finite x.
fn next_up(x: f64) -> f64 {
    if x == 0.0 {
        return f64::from_bits(1);
    }
    let bits = x.to_bits();
    f64::from_bits(if x > 0.0 { bits + 1 } else { bits - 1 })
}

const TIE_CAP: usize = 64;
/// Choice tries per early-incumbent completion (`Worker::complete`), so a hard-to-complete node costs little.
const PROPOSE_STEPS: u32 = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Stage {
    Max,
    Min,
    Balanced,
    /// Max and both alternates together (Operations). Their rows sit in the Max, Min and Balanced fields, in order.
    Top,
    Done,
}

#[derive(Clone, Debug)]
pub struct Node {
    assign: Box<[u16]>,
    depth: usize,
    selected_cost: f64,
    loss: f64,
    /// The loss is exact for every completion (not just a lower bound).
    pinned: bool,
    /// For a pinned node: the core's loss-optimal tunings, when few enough to list.
    ties: Option<std::sync::Arc<Ties>>,
    /// Lower bound of priorities 2..N (Lowest Recoil: handling).
    tail: Tail,
    open_costs: Box<[u64]>,
    /// Its pinned tuning ran over budget: the node keeps its plain bound and waits in the deferred queue, where
    /// it is bounded again (with a larger budget) once the frontier has run dry.
    deferred: bool,
    /// Per group: the choices that the limits leave no completion with (`Priced::refutes`), as bits.
    ban: Arc<Vec<u64>>,
    /// The choices of group `depth` that other branches of a `Tree` hold, as bits.
    elsewhere: u64,
    /// A trade's branches: the room its parent had (`Priced::room`). Speed only: the most room comes first.
    room: f64,
}

impl Node {
    /// Its prefix alone: what holds for every question.
    fn bare(self, ban: &Arc<Vec<u64>>) -> Node {
        let whole = self.depth == self.assign.len();
        Node { loss: 0.0, tail: Tail::from_slice(&[0.0; 2]), pinned: false, ties: None, deferred: whole, ban: ban.clone(), room: 0.0, ..self }
    }

    fn score_ub(&self) -> f64 {
        100.0 - self.loss
    }
}

struct Entry {
    k1: f64,
    k2: f64,
    seq: u64,
    node: Node,
}

impl PartialEq for Entry {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == Ordering::Equal
    }
}
impl Eq for Entry {}
impl PartialOrd for Entry {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Entry {
    // BinaryHeap is a max-heap: the smallest keys come out first.
    fn cmp(&self, o: &Self) -> Ordering {
        o.k1.total_cmp(&self.k1).then(o.k2.total_cmp(&self.k2)).then(o.seq.cmp(&self.seq))
    }
}

#[derive(Default, Clone, Debug)]
pub struct PhaseStats {
    pub nodes: u64,
    pub layouts: u64,
    pub ms: u128,
    pub parked: u64,
}

pub struct Outcome {
    pub max: Option<Row>,
    pub min: Option<Row>,
    pub balanced: Option<Row>,
    /// Phase certified (search finished with every node closed for it).
    pub proven: [bool; 3],
    /// Max's global lower bound on loss when it stopped.
    pub max_lower: f64,
    pub stats: [PhaseStats; 3],
    pub total_nodes: u64,
    pub symmetry_cuts: u64,
    /// Patch packages: walk choices dropped (node cut) and complete layouts skipped (leaf cut).
    pub package_cuts: u64,
    pub package_leaf_cuts: u64,
    pub tune_leaves: u64,
    pub tune_bounds: u64,
    pub pinned_tunings: u64,
    pub proposals: u64,
    pub deferrals: u64,
    pub frontier_peak: usize,
    pub elapsed_ms: u128,
    /// The search stopped early (deadline or stop flag) with nodes still open.
    pub interrupted: bool,
    /// Per phase: the bound over the open nodes when the search stopped in that phase (Max: lowest loss, Min:
    /// lowest price, Balanced: highest merit), None for a phase that finished or never started.
    pub open_bound: [Option<f64>; 3],
    /// Open and parked nodes when the search ended.
    pub open_nodes: usize,
    pub parked_nodes: usize,
    /// The resumable state, when the search was interrupted.
    pub saved: Option<Saved>,
    /// The open and the closed branches of a search started from `Options::open`.
    pub branches: (Vec<Node>, Vec<Node>),
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct SavedStats {
    pub nodes: u64,
    pub layouts: u64,
    pub ms: u64,
    pub parked: u64,
}

/// A paused search (spec §8 pause/resume): the phase, every incumbent and bracket, the row archive, the open and
/// parked nodes, and the counters so far. The caller adds the model stamp and the request and refuses a
/// mismatch, so a resumed certificate answers the same question.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct Saved {
    /// "max", "min" or "bal".
    pub stage: String,
    pub max: Option<Row>,
    pub min: Option<Row>,
    pub balanced: Option<Row>,
    pub threshold: Option<f64>,
    pub line: Option<(f64, f64, f64, f64)>,
    pub balanced_merit: Option<f64>,
    pub archive: Vec<Row>,
    pub proven: [bool; 3],
    pub stats: [SavedStats; 3],
    /// Open nodes as their decided prefixes (`prefix_text`); a resumed search bounds them again (a bound is a
    /// function of the node, so the restored bounds are as sound as the saved ones, and the file stays small).
    pub frontier: Vec<String>,
    /// Nodes parked for a later phase, in the same form.
    pub parked: Vec<String>,
    /// Parking overflowed in the saved phase (`Options::park_cap`): the next phase restarts from the root.
    #[serde(default)]
    pub rewalk: bool,
    pub elapsed_ms: u64,
    pub total_nodes: u64,
    pub frontier_peak: usize,
}

impl Saved {
    /// An `Options::first` search stopped at a build, to be continued under tighter limits: its open nodes alone. Every
    /// closed node has no build within the looser limits (proof in `pruning_proofs.md`, "Quick build").
    pub fn tighter(self) -> Saved {
        Saved { max: None, archive: Vec::new(), parked: Vec::new(), elapsed_ms: 0, total_nodes: 0, ..self }
    }
}

fn stage_name(stage: Stage) -> &'static str {
    match stage {
        Stage::Max => "max",
        Stage::Min => "min",
        Stage::Balanced => "bal",
        Stage::Top => "top",
        Stage::Done => "done",
    }
}

/// All that a trade's questions know (proof in `pruning_proofs.md`, "One tree"): every legal build lies below a branch, and
/// a closed branch holds none within its recoil cap whose goal is below its cutoff.
#[derive(Default, Clone)]
pub struct Tree {
    branches: Vec<Branch>,
}

#[derive(Clone)]
struct Branch {
    node: Node,
    closed: bool,
    /// The question it was bounded or closed under.
    cap: f64,
    cutoff: f64,
}

impl Tree {
    pub fn is_empty(&self) -> bool {
        self.branches.is_empty()
    }

    /// Take the branches that may hold a build within `cap` with a goal below `cutoff`.
    pub fn ask(&mut self, cap: f64, cutoff: f64) -> Vec<Node> {
        let holds = |b: &Branch| b.cap >= cap && b.cutoff >= cutoff;
        let (done, open): (Vec<Branch>, Vec<Branch>) = std::mem::take(&mut self.branches).into_iter().partition(|b| b.closed && holds(b));
        self.branches = done;
        let ban = Arc::new(vec![0; open.first().map_or(0, |b| b.node.assign.len())]);
        open.into_iter().map(|b| {
            let tighter = holds(&b);
            let n = b.node;
            if tighter {
                // The best tuning may no longer fit, so what was exact is only a bound until it is tuned again.
                Node { deferred: n.deferred || n.pinned, pinned: false, ties: None, ..n }
            } else {
                n.bare(&ban)
            }
        }).collect()
    }

    /// The branches a question left: `open` ones it did not finish, and those it closed.
    pub fn tell(&mut self, cap: f64, cutoff: f64, (open, closed): (Vec<Node>, Vec<Node>)) {
        let of = |closed: bool| move |node: Node| Branch { node, closed, cap, cutoff };
        self.branches.extend(open.into_iter().map(of(false)));
        self.branches.extend(closed.into_iter().map(of(true)));
    }
}

/// A node's decided prefix, two hex digits per decision in walk order (every later decision is undecided).
fn prefix_text(n: &Node) -> String {
    n.assign[..n.depth].iter().map(|&c| format!("{c:02x}")).collect()
}

/// The assignment and price of a saved prefix, checked against the decision groups.
fn prefix_node(text: &str, legality: &Legality) -> Result<(Vec<u16>, usize, f64), String> {
    let groups = &legality.groups;
    let bad = || format!("checkpoint: node {text:?} does not match the decision groups");
    if text.len() % 2 != 0 || text.len() / 2 > groups.len() {
        return Err(bad());
    }
    let mut assign = vec![UNDECIDED; groups.len()];
    let mut cost = 0.0;
    for (d, slot) in assign.iter_mut().enumerate().take(text.len() / 2) {
        let c = u16::from_str_radix(text.get(2 * d..2 * d + 2).ok_or_else(bad)?, 16).map_err(|_| bad())?;
        if c as usize > groups[d].choices.len() {
            return Err(bad());
        }
        if c > 0 {
            cost += groups[d].choices[c as usize - 1].cost;
        }
        *slot = c;
    }
    Ok((assign, text.len() / 2, cost))
}

#[derive(Clone)]
pub struct Options {
    /// Worker threads (at least 1).
    pub threads: usize,
    pub seconds: f64,
    pub dive_depth: usize,
    /// Seconds between compact progress lines on stdout (0: none). See `progress_line` for the keys.
    pub progress_every: f64,
    /// Set from outside (stop or pause command, Ctrl+C): the search stops as at the deadline.
    pub stop: Arc<AtomicBool>,
    /// Continue a saved search instead of starting at the root (`--resume`).
    pub resume: Option<Saved>,
    /// Start from these branches instead of the root, and record every branch closed (`Tree`).
    pub open: Option<Vec<Node>>,
    /// Seconds between hook lines (`--hook-ms`; 0: none): worker 0 prints `{"hook":<progress line>,"results":[rows]}`
    /// with the current Max, Min and Balanced picks, so a host that cannot interrupt the search (WebAssembly in a
    /// browser worker) can stop it and still return the best rows found. Read-only: the search is unchanged.
    pub hook_every: f64,
    /// Test hook (`--stop-after <phase>:<nodes>`): set the stop flag once this phase (0 Max, 1 Min, 2 Balanced)
    /// has bounded this many nodes, so tests interrupt each phase at a reproducible point. Phase 3 (`tune:<n>`):
    /// once a worker's tunings have evaluated n bounds, so the stop lands inside a tuning.
    pub stop_after: Option<(usize, u64)>,
    /// Flattened decisions (ticket 03 experiment): `block_end[d]` > d + 1 makes groups d..block_end[d] one
    /// composite choice, bounded only once complete. Empty: every group is its own (nested) step.
    pub block_end: Vec<usize>,
    /// Interchangeable-slot classes (`symmetry.rs`): only the canonical member of each orbit is walked.
    pub symmetry: crate::symmetry::Symmetry,
    /// Patch packages (`packages.rs`): None when off or not applicable.
    pub packages: Option<crate::packages::Packages>,
    /// Warfare: no prices, so only Max (`oracleCategories`: a null cost has no Min or Balanced).
    pub max_only: bool,
    /// Stop once any row is offered. Nothing is closed because of that row, so `Saved::tighter` can continue the search.
    pub first: bool,
    /// Bounded frontier (see `Pool`): past this many open nodes, popped nodes are dived instead of expanded.
    pub frontier_cap: usize,
    /// Past this many parked nodes, parking stops and the next phase restarts from the root.
    pub park_cap: usize,
    /// Early incumbents from pinned nodes (`Worker::propose`); `--no-propose` turns them off.
    pub propose: bool,
    /// First budget (tuning bound evaluations) of a pinned tuning before it is deferred; 0: never defer.
    pub tune_budget: u64,
    /// Operations: search Max and two alternates together (`Stage::Top`), told apart by these part families.
    pub differ: Option<Arc<Differ>>,
    /// Max only: search among the builds that differ enough from these.
    pub apart: Option<Arc<Apart>>,
}

/// The result labels, in the order of the Max, Min and Balanced fields.
pub fn labels(top: bool) -> [&'static str; 3] {
    if top { ["Max", "Alternate 1", "Alternate 2"] } else { ["Max", "Min", "Balanced"] }
}

/// One of `Stage::Top`'s three results, as a worker prunes with it.
#[derive(Clone)]
struct Pick {
    loss: f64,
    tail: Tail,
    cost: f64,
    parts: Signature,
}

/// The incumbents a worker prunes with (see the module comment).
#[derive(Clone)]
struct View {
    stage: Stage,
    /// Max incumbent: (loss, tail, score).
    max: Option<(f64, Tail, f64)>,
    /// Max's price (NaN before a Max row exists).
    max_cost: f64,
    threshold: f64,
    /// Min incumbent: (cost, loss, tail).
    min: Option<(f64, f64, Tail)>,
    line: Option<(f64, f64, f64, f64)>, // (min score, min cost, slope, max cost)
    balanced_merit: f64,
    exact_levels: bool,
    step: f64,
    /// A Custom objective: every node's tail is a lexicographic lower bound (each entry is bounded), so Max also prunes
    /// unpinned nodes on it, and on an equal (loss, tail) on the price, which Max ranks next. This closes the plateaus
    /// where every build ties (a stat that is 0 on every build: 725 spring kick, 20 s Best found -> 4 ms).
    custom: bool,
    /// `Stage::Top`: Max and the alternates found so far, how builds are told apart, and the loss no final result
    /// can exceed (`Shared::horizon`).
    top: Arc<[Option<Pick>; 3]>,
    differ: Option<Arc<Differ>>,
    horizon: f64,
    apart: Option<Arc<Apart>>,
    /// The recoil cap (`Limits::recoil_max`): no build above it is offered, so it is a cutoff before any row exists.
    /// With `Evaluator::best_so_far`: the loss at the goal nothing below which is cut.
    recoil_max: Option<f64>,
}

impl View {
    fn stage_index(&self) -> usize {
        match self.stage {
            Stage::Max | Stage::Top => 0,
            Stage::Min => 1,
            _ => 2,
        }
    }

    /// A lower bound of the total price of the node's completions whose price lies in the exclusive window
    /// (after, before), or None when none can. With exact levels the bound is the smallest reachable price there;
    /// with quantized levels each candidate `selected + c·step` is at most the true price of its completions.
    fn cost_lb(&self, n: &Node, after: Option<f64>, before: Option<f64>) -> Option<f64> {
        Bits::iter_words(&n.open_costs).map(|c| n.selected_cost + c as f64 * self.step).find_map(|t| {
            if before.is_some_and(|b| t >= b) {
                return None;
            }
            if self.exact_levels {
                after.is_none_or(|a| t > a).then_some(t)
            } else {
                Some(after.map_or(t, |a| t.max(a)))
            }
        })
    }

    fn merit(&self, score: f64, cost: f64) -> f64 {
        let (min_score, min_cost, slope, _) = self.line.unwrap();
        score - min_score - slope * (cost - min_cost)
    }

    /// The largest loss at which a node with this selected price could still be alive in the current phase (the
    /// phase tests are nonincreasing in the loss), or None when no loss is too large. A core whose every tuning
    /// has a larger loss can only make its nodes dead, so its pinned tuning may stop there.
    fn loss_cutoff(&self, assign: &[u16], selected_cost: f64) -> Option<f64> {
        let phase = self.phase_cutoff(assign, selected_cost);
        phase.into_iter().chain(self.recoil_max).reduce(f64::min)
    }

    /// `loss_cutoff` from the incumbents alone.
    fn phase_cutoff(&self, assign: &[u16], selected_cost: f64) -> Option<f64> {
        if self.stage == Stage::Top {
            let mut cutoff = -f64::MAX;
            for (pick, _) in self.top.iter().zip(self.reach(assign)).filter(|(_, reach)| *reach) {
                cutoff = cutoff.max(pick.as_ref()?.loss);
            }
            return Some(cutoff);
        }
        let alive = |loss: f64| -> bool {
            match self.stage {
                Stage::Max => self.max.is_none_or(|m| loss <= m.0),
                Stage::Min => 100.0 - loss >= self.threshold,
                Stage::Balanced => match self.line {
                    None => true,
                    Some((min_score, _, _, _)) => {
                        let score = 100.0 - loss;
                        score > min_score && self.merit(score, selected_cost) >= self.balanced_merit
                    }
                },
                Stage::Top | Stage::Done => false,
            }
        };
        let (mut lo, mut hi) = (ordered(-f64::MAX), ordered(f64::MAX));
        if alive(f64::MAX) {
            return None;
        }
        if !alive(-f64::MAX) {
            return Some(-f64::MAX);
        }
        // alive(lo), !alive(hi)
        while hi - lo > 1 {
            let mid = lo + (hi - lo) / 2;
            if alive(unordered(mid)) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        Some(unordered(lo))
    }

    // ---- phase tests ----

    /// Could a completion rank at or before a row with this loss, tail and price?
    fn could_beat(&self, n: &Node, loss: f64, tail: &Tail, cost: f64) -> bool {
        n.loss < loss || n.loss == loss && (!self.custom && !n.pinned || match n.tail.cmp_lex(tail) {
            Ordering::Less => true,
            Ordering::Equal => cost.is_nan() || self.cost_lb(n, None, None).is_some_and(|c| c <= cost),
            Ordering::Greater => false,
        })
    }

    /// `Stage::Top`: for each result, could a completion still differ enough from every better one?
    fn reach(&self, assign: &[u16]) -> [bool; 3] {
        let differ = self.differ.as_ref().expect("Stage::Top has part families");
        let far = |pick: &Option<Pick>| pick.as_ref().is_none_or(|p| differ.most(assign, &p.parts) >= MIN_DIFFERENCE);
        let first = far(&self.top[0]);
        [true, first, first && far(&self.top[1])]
    }

    /// `Stage::Top`: which of the three results a completion could still take.
    fn top_alive(&self, n: &Node) -> [bool; 3] {
        let beats: [bool; 3] = std::array::from_fn(|i| self.top[i].as_ref().is_none_or(|p| self.could_beat(n, p.loss, &p.tail, p.cost)));
        if !beats.contains(&true) {
            return beats;
        }
        let reach = self.reach(&n.assign);
        std::array::from_fn(|i| beats[i] && reach[i])
    }

    fn max_alive(&self, n: &Node) -> bool {
        let alive = self.max.is_none_or(|m| self.could_beat(n, m.0, &m.1, self.max_cost)) && self.apart.as_ref().is_none_or(|a| a.reaches(&n.assign));
        if crate::why::on() {
            crate::why::keep(match self.max {
                None => 1,
                Some(_) if !alive => 0,
                Some(m) if n.loss < m.0 => if n.pinned { 2 } else { 3 },
                Some(_) if !n.pinned => 4,
                Some(m) if n.tail.cmp_lex(&m.1) == std::cmp::Ordering::Less => 5,
                Some(_) => 6,
            });
        }
        alive
    }

    fn min_alive(&self, n: &Node) -> bool {
        if !(n.score_ub() >= self.threshold) {
            return false;
        }
        let Some(c) = self.cost_lb(n, None, None) else { return false };
        match self.min {
            None => true,
            Some((cost, loss, tail)) => {
                // At an equal price only a stronger row can win; with quantized levels an equal bound may hide a
                // cheaper true price, so it stays alive.
                c < cost || (c == cost && (!self.exact_levels || n.loss < loss || n.loss == loss && (!n.pinned || n.tail.le_lex(&tail))))
            }
        }
    }

    fn balanced_bound(&self, n: &Node) -> Option<f64> {
        let (min_score, min_cost, _, max_cost) = self.line?;
        if !(n.score_ub() > min_score) {
            return None;
        }
        let c = self.cost_lb(n, Some(min_cost), Some(max_cost))?;
        Some(self.merit(n.score_ub(), c))
    }

    /// The highest open cost level at which a completion with this loss could still be Balanced (`balanced_alive`), or
    /// None. Proof in `pruning_proofs.md`, "Balanced price shaving".
    fn dearest(&self, selected_cost: f64, loss: f64, open: &Bits) -> Option<usize> {
        let (min_score, min_cost, _, max_cost) = self.line?;
        let score = 100.0 - loss;
        if !(score > min_score) {
            return None;
        }
        Bits::iter_words(&open.0).filter(|&c| {
            let price = selected_cost + c as f64 * self.step;
            price < max_cost && !(self.exact_levels && price <= min_cost) && self.merit(score, price.max(min_cost)) >= self.balanced_merit
        }).last()
    }

    fn balanced_alive(&self, n: &Node) -> bool {
        self.balanced_bound(n).is_some_and(|m| m >= self.balanced_merit)
    }

    fn alive(&self, n: &Node) -> bool {
        match self.stage {
            Stage::Max => self.max_alive(n),
            Stage::Min => self.min_alive(n),
            Stage::Balanced => self.balanced_alive(n),
            Stage::Top => self.top_alive(n).contains(&true),
            Stage::Done => false,
        }
    }

    /// Could a later phase still need this node? (Conservative before that phase's objective is fixed.)
    fn later(&self, n: &Node) -> bool {
        match self.stage {
            Stage::Max => match self.max {
                // Min's threshold is at least 0.6 × the best score found so far.
                Some(m) if m.2 > 0.0 => n.score_ub() >= 0.6 * m.2,
                _ => true,
            },
            Stage::Min => {
                if self.max.is_none() {
                    return false;
                }
                n.score_ub() >= self.threshold && self.cost_lb(n, None, Some(self.max_cost)).is_some()
            }
            Stage::Top => n.loss <= self.horizon,
            _ => false,
        }
    }

    fn keys(&self, n: &Node) -> (f64, f64) {
        match self.stage {
            // A Custom list's first tail entry is its loss again: order by the second, or by price when there is none
            // (whole plateaus tie on a lone entry, and the cheapest build wins).
            Stage::Max | Stage::Top if self.custom => (n.loss, n.tail.values().get(1).copied()
                .unwrap_or_else(|| self.cost_lb(n, None, None).unwrap_or(f64::INFINITY))),
            Stage::Max | Stage::Top => (n.loss, n.tail.values().first().copied().unwrap_or(0.0)),
            Stage::Min => (self.cost_lb(n, None, None).unwrap_or(f64::INFINITY), n.loss),
            _ => (-self.balanced_bound(n).unwrap_or(f64::NEG_INFINITY), n.loss),
        }
    }
}

/// The phase state every worker shares.
struct Shared {
    /// `Options::first`.
    first: bool,
    stage: Stage,
    archive: BTreeMap<u64, Row>,
    max: Option<Row>,
    /// Min's threshold (score) once Max is certified.
    threshold: f64,
    min: Option<Row>,
    balanced: Option<Row>,
    balanced_merit: f64,
    line: Option<(f64, f64, f64, f64)>,
    error: Option<String>,
    differ: Option<Arc<Differ>>,
    apart: Option<Arc<Apart>>,
    /// `Stage::Top`: the best row per set of counted parts. Such builds differ equally from every other build, so
    /// the three results can always be picked again from here.
    by_parts: HashMap<Signature, Row>,
    top: Arc<[Option<Pick>; 3]>,
    /// The loss no final result can exceed: the worst of three rows that pairwise differ in at least 5 families.
    /// Any build is within 2 families of at most one of them (triangle inequality), so Max and the first alternate
    /// leave one of the three allowed. Nodes above it are dropped for good.
    horizon: f64,
    /// Have the counted parts of Max and the first alternate stayed the same since the last walk from the root began?
    /// Changing back does not count: nodes dropped in between were tested against other parts.
    walk: bool,
}

/// The best row, the best at least `apart` families from it, and the best at least that far from both.
fn spread(rows: &HashMap<Signature, Row>, apart: usize) -> [Option<(&Signature, &Row)>; 3] {
    let mut out: [Option<(&Signature, &Row)>; 3] = [None; 3];
    for i in 0..3 {
        let taken: Vec<&Signature> = out[..i].iter().flatten().map(|x| x.0).collect();
        if taken.len() < i {
            break;
        }
        out[i] = rows.iter().filter(|(parts, _)| taken.iter().all(|t| count(parts, t) >= apart))
            .min_by(|a, b| compare_rows(a.1, b.1));
    }
    out
}

/// The frontier and everything workers exchange per node (spec §5.2), kept off the incumbents' lock. The open
/// nodes sit in several independently locked heaps (a MultiQueue: a push goes to a random heap, a pop takes the
/// better top of two random heaps), so workers rarely meet on one lock; best-first order is approximate, which
/// changes node counts but never a certificate (every phase is exact under a total order). With one worker there
/// is one heap, so the order is exact best-first as before.
///
/// Termination is exact: `pending` counts the nodes in the heaps plus the nodes workers hold. A worker pushes a
/// node's children before it releases the node, so `pending` reaches 0 only when nothing is open or held.
///
/// Bounded frontier (spec §5.2, §10 item 6): once `queued` reaches `Options::frontier_cap`, a popped node is dived
/// depth-first by its worker instead of being expanded into the heaps, so the heaps stop growing (a dive hands
/// back its unfinished children only when stopped). Once the parked nodes reach `Options::park_cap`, parking stops
/// for the rest of the phase (`park_overflow`) and the next phase restarts from the root instead of from the
/// parked nodes: the root covers every completion, so nothing a later phase needs is lost.
struct Pool {
    /// Order by `Node::room`: a question of a `Tree`.
    by_room: bool,
    queues: Vec<Mutex<BinaryHeap<Entry>>>,
    /// Nodes with a deferred pinned tuning, taken only when every queue is empty.
    deferred: Mutex<BinaryHeap<Entry>>,
    pending: AtomicUsize,
    queued: AtomicUsize,
    seq: AtomicU64,
    peak: AtomicUsize,
    /// Idle workers sleep here (with a timeout, so a wakeup missed in a race costs at most a millisecond).
    idle: Mutex<()>,
    wake: Condvar,
    sleepers: AtomicUsize,
    /// Workers holding a popped node.
    active: AtomicUsize,
    /// Per worker: the frontier key (f64 bits) of the node it holds, infinity when none, so the phase bound
    /// covers held nodes too.
    held: Vec<AtomicU64>,
    /// Nodes bounded in the current phase, as workers flush them.
    phase_nodes: AtomicU64,
    stopped: AtomicBool,
    parked: Mutex<Vec<Node>>,
    park_overflow: AtomicBool,
    /// What a `Tree`'s question closed.
    closed: Mutex<Vec<Node>>,
    /// Bumped whenever an incumbent or the phase changes, so workers refresh their `View` only then.
    version: AtomicU64,
}

impl Pool {
    fn new(threads: usize, by_room: bool) -> Pool {
        let queues = if threads == 1 { 1 } else { 2 * threads };
        Pool {
            by_room,
            queues: (0..queues).map(|_| Mutex::new(BinaryHeap::new())).collect(),
            deferred: Mutex::new(BinaryHeap::new()),
            pending: AtomicUsize::new(0),
            queued: AtomicUsize::new(0),
            seq: AtomicU64::new(0),
            peak: AtomicUsize::new(0),
            idle: Mutex::new(()),
            wake: Condvar::new(),
            sleepers: AtomicUsize::new(0),
            active: AtomicUsize::new(0),
            held: (0..threads).map(|_| AtomicU64::new(f64::INFINITY.to_bits())).collect(),
            phase_nodes: AtomicU64::new(0),
            stopped: AtomicBool::new(false),
            parked: Mutex::new(Vec::new()),
            closed: Mutex::default(),
            park_overflow: AtomicBool::new(false),
            version: AtomicU64::new(0),
        }
    }

    /// Push nodes (keyed under `view`) into heap `q`; they count as pending from now on.
    fn push(&self, nodes: impl ExactSizeIterator<Item = Node>, view: &View, q: usize) {
        let count = nodes.len();
        if count == 0 {
            return;
        }
        self.pending.fetch_add(count, AtomicOrdering::SeqCst);
        let base = self.seq.fetch_add(count as u64, AtomicOrdering::Relaxed);
        let entries: Vec<Entry> = nodes.enumerate().map(|(i, node)| {
            let (k1, k2) = if self.by_room { (node.room, node.loss) } else { view.keys(&node) };
            Entry { k1, k2, seq: base + i as u64 + 1, node }
        }).collect();
        {
            let mut heap = if q == DEFERRED { locked(&self.deferred) } else { locked(&self.queues[q % self.queues.len()]) };
            heap.extend(entries);
        }
        let now = self.queued.fetch_add(count, AtomicOrdering::Relaxed) + count;
        self.peak.fetch_max(now, AtomicOrdering::Relaxed);
        if self.sleepers.load(AtomicOrdering::Relaxed) > 0 {
            self.wake.notify_all();
        }
    }

    fn top(&self, q: usize) -> Option<(f64, f64, u64)> {
        locked(&self.queues[q]).peek().map(|e| (e.k1, e.k2, e.seq))
    }

    /// The better top of two random heaps, else the first non-empty heap from a random start.
    /// `max_loss`: with alternates, Max's loss so far. The heaps keep nodes that only an alternate needs, so a deferred
    /// node that could still beat Max goes before them; otherwise Max would wait for the alternates' whole search.
    fn pop(&self, rng: &mut u64, max_loss: Option<f64>) -> Option<Entry> {
        let n = self.queues.len();
        let mut next = || {
            *rng ^= *rng << 13;
            *rng ^= *rng >> 7;
            *rng ^= *rng << 17;
            (*rng % n as u64) as usize
        };
        let (a, b) = (next(), next());
        let pick = match (self.top(a), self.top(b)) {
            (Some(x), Some(y)) => Some(if (y.0, y.1, y.2) < (x.0, x.1, x.2) { b } else { a }),
            (Some(_), None) => Some(a),
            (None, Some(_)) => Some(b),
            (None, None) => None,
        };
        let start = pick.unwrap_or_else(&mut next);
        if let Some(loss) = max_loss.filter(|loss| self.top(start).is_some_and(|t| t.0 > *loss)) {
            let mut deferred = locked(&self.deferred);
            if deferred.peek().is_some_and(|e| e.k1 <= loss) {
                self.queued.fetch_sub(1, AtomicOrdering::Relaxed);
                return deferred.pop();
            }
        }
        for i in 0..n {
            if let Some(e) = locked(&self.queues[(start + i) % n]).pop() {
                self.queued.fetch_sub(1, AtomicOrdering::Relaxed);
                return Some(e);
            }
        }
        let e = locked(&self.deferred).pop()?;
        self.queued.fetch_sub(1, AtomicOrdering::Relaxed);
        Some(e)
    }

    /// The smallest key over every heap (infinity when empty).
    fn min_key(&self) -> f64 {
        let deferred = locked(&self.deferred).peek().map_or(f64::INFINITY, |e| e.k1);
        (0..self.queues.len()).filter_map(|q| self.top(q).map(|t| t.0)).fold(deferred, f64::min)
    }

    fn held_min(&self) -> f64 {
        self.held.iter().map(|h| f64::from_bits(h.load(AtomicOrdering::Relaxed))).fold(f64::INFINITY, f64::min)
    }

    fn for_each_open(&self, mut f: impl FnMut(&Node)) {
        for q in self.queues.iter().chain(std::iter::once(&self.deferred)) {
            for e in locked(q).iter() {
                f(&e.node);
            }
        }
    }
}

impl Shared {
    fn view(&self, b: &Bounder) -> View {
        View {
            stage: self.stage,
            max: self.max.as_ref().filter(|_| !self.first).map(|m| (m.loss, m.tail, m.score())),
            max_cost: self.max.as_ref().map_or(f64::NAN, |m| m.cost),
            threshold: self.threshold,
            min: self.min.as_ref().map(|m| (m.cost, m.loss, m.tail)),
            line: self.line,
            balanced_merit: self.balanced_merit,
            exact_levels: b.levels.exact,
            step: b.levels.step,
            custom: b.eval.objective.custom,
            top: self.top.clone(),
            differ: self.differ.clone(),
            horizon: self.horizon,
            apart: self.apart.clone(),
            recoil_max: match &b.eval.best_so_far {
                Some(best) => Some(b.eval.objective.primary_loss(best.goal())),
                None => if b.eval.objective.custom { None } else { b.eval.limits.recoil_max },
            },
        }
    }

    /// The counted parts of Max and the first alternate: what decides which builds the later results allow.
    fn walk_key(&self) -> [Signature; 2] {
        std::array::from_fn(|i| self.top[i].as_ref().map_or_else(Vec::new, |p| p.parts.clone()))
    }

    fn offer_top(&mut self, row: Row) {
        let parts = self.differ.as_ref().expect("Stage::Top has part families").config_signature(&row.config);
        if self.by_parts.get(&parts).is_some_and(|old| compare_rows(&row, old) != Ordering::Less) {
            return;
        }
        let (loss, matters) = (row.loss, self.balanced.as_ref().is_none_or(|worst| compare_rows(&row, worst) == Ordering::Less));
        self.by_parts.insert(parts, row);
        if matters {
            let key = self.walk_key();
            let picks = spread(&self.by_parts, MIN_DIFFERENCE);
            self.top = Arc::new(picks.map(|x| x.map(|(parts, r)| Pick { loss: r.loss, tail: r.tail, cost: r.cost, parts: parts.clone() })));
            let [max, first, second] = picks.map(|x| x.map(|(_, r)| r.clone()));
            (self.max, self.min, self.balanced) = (max, first, second);
            if self.walk_key() != key {
                self.walk = false;
            }
        }
        if loss < self.horizon {
            if let [_, _, Some((_, third))] = spread(&self.by_parts, 2 * MIN_DIFFERENCE - 1) {
                self.horizon = self.horizon.min(third.loss);
            }
        }
    }

    fn merit(&self, score: f64, cost: f64) -> f64 {
        let (min_score, min_cost, slope, _) = self.line.unwrap();
        score - min_score - slope * (cost - min_cost)
    }

    fn offer(&mut self, row: Row) {
        if self.stage == Stage::Top {
            return self.offer_top(row);
        }
        // Best row per exact price (prices are nonnegative, so bit order is price order).
        let key = row.cost.to_bits();
        match self.archive.get(&key) {
            Some(old) if compare_rows(&row, old) != Ordering::Less => {}
            _ => {
                self.archive.insert(key, row.clone());
            }
        }
        match self.stage {
            Stage::Max => {
                if self.max.as_ref().is_none_or(|m| compare_rows(&row, m) == Ordering::Less) {
                    self.max = Some(row);
                }
            }
            Stage::Min => {
                if row.score() >= self.threshold
                    && self.min.as_ref().is_none_or(|m| row.cost < m.cost || (row.cost == m.cost && compare_rows(&row, m) == Ordering::Less))
                {
                    self.min = Some(row);
                }
            }
            Stage::Balanced => {
                let (min_score, min_cost, _, max_cost) = self.line.unwrap();
                if row.cost > min_cost && row.cost < max_cost && row.score() > min_score {
                    let m = self.merit(row.score(), row.cost);
                    if m > self.balanced_merit
                        || (m == self.balanced_merit && self.balanced.as_ref().is_none_or(|b| compare_rows(&row, b) == Ordering::Less))
                    {
                        self.balanced_merit = m;
                        self.balanced = Some(row);
                    }
                }
            }
            Stage::Top | Stage::Done => {}
        }
    }
}

/// One worker's own state: its legality session, tuning state, counters and buffers.
struct Worker<'a> {
    goal_floors: HashMap<Vec<usize>, Option<(f64, f64)>>,
    priced: Option<crate::priced::Priced>,
    climb: Option<Climb<'a>>,
    /// `Node::ban` of the node being expanded; none banned otherwise.
    ban: Arc<Vec<u64>>,
    no_ban: Arc<Vec<u64>>,
    id: usize,
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    opts: &'a Options,
    shared: &'a Mutex<Shared>,
    pool: &'a Pool,
    pinned: &'a PinCache,
    s: Session<'a>,
    tune: TuneStats,
    view: View,
    stats: [PhaseStats; 3],
    pinned_tunings: u64,
    /// Early-incumbent builds offered (`propose`).
    proposals: u64,
    nodes: u64,
    /// Seconds in node bounds, pinned tunings, tie bounds, leaf tunings, frontier pops, flushes, idle waits,
    /// legality checks and sliders of partial builds (diagnostic, ACCEL_PROFILE).
    prof: [f64; 9],
    symmetry_cuts: u64,
    package_cuts: u64,
    package_leaf_cuts: u64,
    deadline: Option<Instant>,
    stopped: bool,
    /// The `Pool::version` the view was read at.
    view_version: u64,
    rng: u64,
    /// Nodes bounded since the last flush (added to `Pool::phase_nodes`).
    unflushed: u64,
    /// Nodes to push and to park, flushed under the lock.
    to_push: Vec<Node>,
    to_park: Vec<Node>,
    to_defer: Vec<Node>,
    to_close: Vec<Node>,
    /// The last `bound_after` failed legality, which rules a branch out for every question.
    illegal: bool,
    /// Pinned tunings that ran over budget.
    deferrals: u64,
    /// Hook lines (`Options::hook_every`): the search start, prior elapsed time, the last line's time and state.
    hook_started: Instant,
    hook_prior_ms: u64,
    hook_last: Instant,
    hook_prev: (Stage, u64, f64),
    hook_calls: u64,
    /// A hook line has carried a Max row: until then every clock check prints one, so an early stop has rows.
    hook_rows: bool,
}

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl<'a> Worker<'a> {
    // ---- bounds ----

    fn bound(&mut self, assign: &[u16], depth: usize, selected_cost: f64) -> Option<Node> {
        self.bound_after(assign, depth, selected_cost, u64::MAX)
    }

    /// `bound` for an assignment that differs from an already legal one only in the groups of `changed`
    /// (`Legality::group_bit`), so the legality check reads only the rows those groups reach.
    fn bound_after(&mut self, assign: &[u16], depth: usize, selected_cost: f64, changed: u64) -> Option<Node> {
        self.nodes += 1;
        self.unflushed += 1;
        self.stats[self.view.stage_index()].nodes += 1;
        if let Some(delay) = test_node_delay() {
            std::thread::sleep(delay);
        }
        self.s.assignment.copy_from_slice(assign);
        self.s.touch();
        let t_legal = std::time::Instant::now();
        let possible = self.s.possible_after(changed);
        self.prof[7] += t_legal.elapsed().as_secs_f64();
        if check_legality() && possible != self.s.possible() {
            eprintln!("LEGALITY MISMATCH at depth {depth}: incremental {possible}, full {}", !possible);
        }
        self.illegal = !possible;
        if !possible {
            return None;
        }
        let t_node = std::time::Instant::now();
        let target = if self.b.eval.best_so_far.is_some() {
            // The priced bound finds the same out for less than finer boxes.
            Some(f64::NEG_INFINITY)
        } else if self.b.eval.splits() { self.view.loss_cutoff(assign, selected_cost).filter(|k| k.is_finite()) } else { None };
        let view = &self.view;
        let dearest = |loss: f64, open: &Bits| view.dearest(selected_cost, loss, open);
        let nb: NodeBound = self.b.node_with(self.p, &mut self.s, selected_cost, &HashMap::new(), target,
            if view.stage == Stage::Balanced && view.line.is_some() { Some(&dearest) } else { None });
        self.prof[0] += t_node.elapsed().as_secs_f64();
        if !nb.feasible {
            return None;
        }
        let mut loss = nb.loss;
        let mut tail = nb.tail;
        let mut pinned = false;
        let mut ties = None;
        let mut tuned_here = false;
        let mut deferred = false;
        let mut pin_note = String::new();
        // A node its own bound already kills in this phase needs no exact loss: the tuning could only confirm it.
        // These were most tunings of a Balanced proof (CAR-15: 71k tunings, 13k needed).
        let mut dead = nb.core.is_some() && {
            self.refresh_view();
            self.view.loss_cutoff(assign, selected_cost).is_some_and(|k| nb.loss > k)
        };
        // Under stat limits: the goal's exact least value, limits aside. The widened bound sits just below it, so builds
        // that only tie the best row stayed alive at any price (gun kick under an ADS limit: 2026-12-23).
        if let Some((v, first)) = self.goal_floor(assign) {
            loss = loss.max(v);
            tail = tail.lift_first(first);
            self.refresh_view();
            let node = Node { assign: assign.into(), depth, selected_cost, pinned, ties: None, loss, tail,
                open_costs: nb.costs.0.clone().into_boxed_slice(), deferred, ban: self.ban.clone(), elsewhere: 0, room: 0.0 };
            dead |= !self.view.alive(&node);
        }
        if dead && crate::why::on() {
            crate::why::DEAD_PINS.fetch_add(1, AtomicOrdering::Relaxed);
        }
        if let Some(core) = nb.core.filter(|_| !dead) {
            // Every completion shares this loss: the best tuning of the decided purchases gives it exactly.
            // A cached "above c" still decides the node when c is at least this phase's cutoff.
            let cutoff = self.view.loss_cutoff(assign, selected_cost);
            let reuse = |v: &Pin| match v {
                Pin::Above(c) => cutoff.is_some_and(|k| *c >= k),
                _ => true,
            };
            let t_pin = std::time::Instant::now();
            // A trade proven only to a precision: cores whose parts add the same share what their tunings show, up to the
            // order of float sums (`trade_search` allows for it). PTR-32 tuned one such core 20 times over.
            let class = (nb.plateau.is_none() && self.b.eval.best_so_far.as_ref().is_some_and(|b| b.loss_floor.is_some() && b.precision > 1.0)).then(|| self.b.alike(&core));
            if let (Some(k), Some(class)) = (cutoff, &class) {
                if locked(&self.pinned.classes).get(class).is_some_and(|c| c.0 >= k) {
                    return None;
                }
            }
            let shown = |above: f64, budget: u64| {
                if let Some(class) = &class {
                    let mut map = locked(&self.pinned.classes);
                    let c = map.entry(class.clone()).or_insert((f64::NEG_INFINITY, 0));
                    *c = (c.0.max(above), c.1.max(budget));
                }
            };
            let classes = &self.pinned.classes;
            let spent = |class: &Option<Vec<usize>>| class.as_ref().and_then(|c| locked(classes).get(c).map(|c| c.1)).filter(|&b| b > 0);
            let claim = self.pinned.claim(&core, reuse);
            // Most tunings of a Quick proof only showed that nothing fits; the priced bound often shows it for far less.
            let mine = matches!(claim, Claim::Mine(_));
            // The budget its last tuning ran out of.
            let again = if let Claim::Mine(b) = claim { b } else { None };
            let mut dead = mine && self.limits_refute(selected_cost, &mut self.ban.to_vec(), TUNING);
            if mine && !dead && self.improve(assign) {
                self.s.assignment.copy_from_slice(assign);
                self.s.touch();
                dead = self.limits_refute(selected_cost, &mut self.ban.to_vec(), TUNING);
            }
            if let Some(b) = again.filter(|_| !dead) {
                dead = self.split_sliders(assign, depth, selected_cost, b / SPLIT_SHARE);
            }
            if dead {
                if let Some(k) = self.view.loss_cutoff(assign, selected_cost) {
                    shown(k, 0);
                }
                self.pinned.finish(&core, None);
                return None;
            }
            let exact = match claim {
                Claim::Hit(v) => v,
                // A plateau pin's value holds only when its representative lies on the plateau; a cached value
                // already came from one that did, with the same mapped constants (`pruning_proofs.md`).
                Claim::Mine(_) if nb.plateau.as_ref().is_some_and(|(plat, _)| {
                    let config = self.config_of(assign);
                    !self.p.graph.mount(&self.p.model.mounts, &config).is_ok_and(|(mounted, _)| self.b.on_plateau(&mounted, plat))
                }) => {
                    self.pinned.finish(&core, None);
                    Pin::Failed
                }
                // A core like it ran out of budget: it waits with that one, or each of its kind would get four times the last's
                // before anything else is tried (AK-12: 2 million bounds in one tuning, with builds a few nodes away).
                Claim::Mine(None) if spent(&class).is_some() => {
                    self.pinned.finish(&core, spent(&class).map(Pin::Deferred));
                    deferred = true;
                    self.deferrals += 1;
                    Pin::Failed
                }
                Claim::Mine(prior) => {
                    // The claim may have waited on another worker's tuning: tune against today's incumbents.
                    self.refresh_view();
                    let prior = prior.max(spent(&class));
                    let budget = (self.opts.tune_budget > 0).then(|| prior.map_or(self.opts.tune_budget, |b| b.saturating_mul(4)));
                    self.tune.budget = budget.map(|b| self.tune.bounds + b);
                    self.tune.over_budget = false;
                    let v = self.pinned_loss(assign);
                    self.tune.budget = None;
                    if self.tune.over_budget {
                        // Gave up: nothing is known about this core yet. Plain bound, deferred.
                        self.tune.over_budget = false;
                        shown(f64::NEG_INFINITY, budget.unwrap());
                        self.pinned.finish(&core, Some(Pin::Deferred(budget.unwrap())));
                        deferred = true;
                        self.deferrals += 1;
                        crate::why::DEFERRALS.fetch_add(1, AtomicOrdering::Relaxed);
                        // Its finer root bound still holds, and so does the best tuning it reached: a real build there
                        // is an early incumbent (M4A1 at 300 ms ADS time deferred nearly every pin and had none).
                        loss = loss.max(self.tune.root_loss.min(nb.plateau.as_ref().map_or(f64::INFINITY, |x| x.1)));
                        // By its own tuning: under many exact ties the list overflows, and every build found was dropped (.357
                        // Revolver in Warfare: no result at all).
                        if let Pin::Exact(found, ..) = v {
                            let node = Node { assign: assign.into(), depth, selected_cost, pinned: false, ties: Some(std::sync::Arc::new(vec![self.tune.own_tie.clone()])),
                                loss: found, tail, open_costs: nb.costs.0.clone().into_boxed_slice(), deferred, ban: self.ban.clone(), elsewhere: 0, room: 0.0 };
                            if self.opts.propose && self.view.alive(&node) {
                                self.propose(&node);
                            }
                        }
                        Pin::Failed
                    } else if self.tune.stopped {
                        // Cut short by a stop: its result is not exact. Keep the plain bound, cache nothing.
                        self.pinned.finish(&core, None);
                        Pin::Failed
                    } else {
                        if let Pin::Above(x) | Pin::Exact(x, ..) = v {
                            shown(x, 0);
                        }
                        self.pinned.finish(&core, Some(v.clone()));
                        tuned_here = true;
                        v
                    }
                }
            };
            self.prof[1] += t_pin.elapsed().as_secs_f64();
            // A plateau pin covers the completions on the plateau; the rest must be strictly worse (`Bounder::plateau`).
            if target_build().is_some() {
                pin_note = format!("bound {} pin {}", nb.loss, match &exact {
                    Pin::Exact(v, ..) => format!("exact {v}"),
                    Pin::Above(c) => format!("above {c}"),
                    Pin::Failed => "failed".into(),
                    Pin::Deferred(_) => "deferred".into(),
                    Pin::Unscorable => "unscorable".into(),
                });
            }
            let exact = match (exact, nb.plateau.as_ref().map(|x| x.1)) {
                (Pin::Exact(v, ..), Some(off)) if !(off > v) => Pin::Failed,
                // Off-plateau completions map other values than the representative: keep the plain bound.
                (Pin::Unscorable, Some(_)) => Pin::Failed,
                (Pin::Above(c), Some(off)) => {
                    loss = loss.max(next_up(c).min(off));
                    Pin::Failed
                }
                (e, _) => e,
            };
            match exact {
                // The core's representative layout cannot be scored. With the firing schedule unread by the loss, the
                // schedule writers are loss-free and left out of the core, so a completion may schedule (and score)
                // differently: keep the plain bound. Otherwise every completion shares the schedule: drop the node.
                Pin::Unscorable if !self.b.eval.uses_timing() => {}
                Pin::Unscorable => return None,
                Pin::Failed | Pin::Deferred(_) => {}
                Pin::Above(c) => loss = loss.max(next_up(c)),
                Pin::Exact(v, t, first) => {
                    loss = v; // at least the goal floor: the limits only remove tunings
                    pinned = true;
                    // The node bound's widened tail sits just below the exact key, so exact ties stayed alive
                    // whatever their price (AKM lowest gun kick: 3.3M nodes in 5 s).
                    if let Some(x) = first {
                        tail = tail.lift_first(x);
                    }
                    // A one-entry Custom list's tail is its key, already exact after the lift: the tie bounds below
                    // could not raise it (M4A1 lowest vertical camera shake: 40 of 230 core-seconds).
                    let exact_tail = first.is_some() && tail.len() == 1;
                    if let Some(t) = t {
                        // Only loss-optimal tunings can be best: the handling bound under each, fixed.
                        let mut h: Option<Tail> = None;
                        for tie in t.iter().filter(|_| !exact_tail) {
                            let mut ov: HashMap<usize, Contrib> = HashMap::new();
                            let mut per: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
                            for &(n, c, k) in tie {
                                per.entry(n).or_default().push((c, k));
                            }
                            for (n, fixed) in per {
                                ov.insert(n, self.b.with_controls(n, &fixed));
                            }
                            let t_tie = std::time::Instant::now();
                            let tb = self.b.node_with(self.p, &mut self.s, selected_cost, &ov, None, None);
                            self.prof[2] += t_tie.elapsed().as_secs_f64();
                            if tb.feasible {
                                h = Some(h.map_or(tb.tail, |x| x.min_lex(tb.tail)));
                            }
                        }
                        if let Some(h) = h.filter(|h| h.values().iter().all(|v| v.is_finite())) {
                            tail = tail.max_lex(h);
                        }
                        ties = Some(t);
                    }
                }
            }
        }
        // Every completion's loss is at least this one, and `Bounder::exact` refuses rows above the cap.
        if self.view.recoil_max.is_some_and(|cap| loss > cap) {
            return None;
        }
        let node = Node {
            assign: assign.into(),
            depth,
            selected_cost,
            pinned,
            ties,
            loss,
            tail,
            open_costs: nb.costs.0.into_boxed_slice(),
            deferred,
            ban: self.ban.clone(),
            elsewhere: 0,
            room: 0.0,
        };
        if let Some(target) = target_build() {
            let config = self.config_of(&node.assign);
            if config.iter().all(|(slot, item)| target.iter().any(|t| *t == format!("{slot}={item}"))) {
                eprintln!("target d{} loss {} tail {:?} pinned {} plateau-off {:?} alive {} {} decided {:?}", node.depth, node.loss,
                    node.tail.values(), node.pinned, nb.plateau.as_ref().map(|x| x.1), self.view.alive(&node), pin_note, config);
            }
        }
        // A pinned node whose loss-optimal tunings overflowed the tie record (ties None) still proposes: its full
        // tuning is slower, but without it a run whose every pin overflows never gets an incumbent.
        if tuned_here && node.pinned && node.depth < self.legality.groups.len() && self.opts.propose && self.view.alive(&node) {
            self.propose(&node);
        }
        Some(node)
    }

    // ---- early incumbents ----

    /// Live early incumbent (spec §10 item 6): a pinned node that is still alive has the same exact loss for
    /// every completion, so its cheapest legal completion, tuned among the core's loss-optimal tunings, is a real
    /// build at that loss. Offer it now instead of waiting for the walk to reach a leaf under this node: tighter
    /// incumbents prune nodes before their long pinned tunings start. The row is scored exactly like any leaf
    /// (`best_tuning`), so it is a genuine candidate; offering extra genuine rows never changes a certificate
    /// (each phase's winner is the unique best under `compare_rows`), only how soon nodes are pruned. Nothing is
    /// stored or looked up across runs: the build comes from this request's own search.
    fn propose(&mut self, n: &Node) {
        if self.view.stage != Stage::Top {
            let from = self.opts.apart.as_ref().map_or_else(Vec::new, |a| a.from.clone());
            return self.propose_apart(n, &from);
        }
        // One completion per result the node could still take, each far enough from the better ones.
        for i in 0..3 {
            if self.view.top_alive(n)[i] {
                let better: Vec<Signature> = self.view.top[..i].iter().flatten().map(|p| p.parts.clone()).collect();
                self.propose_apart(n, &better);
            }
        }
    }

    fn propose_apart(&mut self, n: &Node, better: &[Signature]) {
        let mut assign = n.assign.to_vec();
        let mut cost = n.selected_cost;
        let mut steps = PROPOSE_STEPS;
        if !self.complete(&mut assign, n.depth, &mut cost, &mut steps, better) {
            return;
        }
        self.proposals += 1;
        let config = self.config_of(&assign);
        let Ok((mounted, price)) = self.p.graph.mount(&self.p.model.mounts, &config) else { return };
        let t = Instant::now();
        // A genuine row at the core's exact loss is what prunes; its leaf tunes the tiebreak in full later.
        self.tune.loss_only = true;
        let tuned = best_tuning(self.p, self.b, &config, &mounted, price, &mut self.tune, n.ties.as_deref());
        self.tune.loss_only = false;
        self.prof[3] += t.elapsed().as_secs_f64();
        if let Ok(Some(row)) = tuned {
            self.offer(row);
        }
    }

    /// Early Balanced incumbent: hill climbing on the merit from the best row so far (else Max), one slot changed per
    /// step (swap, add, or remove with whatever it hosts). Best-first search alone reaches a good Balanced row late
    /// (CAR-15 on WebAssembly: 44 s). Candidates are bounded, tuned and offered like any node, so this only prunes
    /// sooner, as `propose` does.
    fn climb_balanced(&mut self) {
        self.refresh_view();
        let start = {
            let g = locked(self.shared);
            g.balanced.as_ref().or(g.max.as_ref()).map(|row| row.config.clone())
        };
        let (Some(config), Some((_, min_cost, _, max_cost))) = (start, self.view.line) else { return };
        let legality = self.legality;
        let mut at = assignment_of(legality, &config);
        loop {
            // Every neighbour by its plain merit bound, best first.
            let mut near: Vec<(f64, f64, Vec<u16>)> = Vec::new();
            for (g, group) in legality.groups.iter().enumerate() {
                for c in (0..=group.choices.len() as u16).filter(|&c| c != at[g]) {
                    if self.time_up() {
                        return;
                    }
                    let mut next = at.clone();
                    next[g] = c;
                    let hosted = format!("{}/", group.path);
                    for (slot, other) in next.iter_mut().zip(&legality.groups) {
                        if other.path.starts_with(&hosted) {
                            *slot = 0;
                        }
                    }
                    let cost: f64 = next.iter().zip(&legality.groups).map(|(&c, g)| if c == 0 { 0.0 } else { g.choices[c as usize - 1].cost }).sum();
                    if !(cost > min_cost && cost < max_cost && cost <= self.b.budget) {
                        continue;
                    }
                    self.s.assignment.copy_from_slice(&next);
                    self.s.touch();
                    if !self.s.possible() {
                        continue;
                    }
                    let bound = self.b.node(self.p, &mut self.s, cost);
                    if bound.feasible {
                        near.push((self.view.merit(100.0 - bound.loss, cost), cost, next));
                    }
                }
            }
            near.sort_by(|a, b| b.0.total_cmp(&a.0));
            let before = self.view.balanced_merit;
            for (merit, cost, next) in near {
                if merit <= self.view.balanced_merit || self.time_up() {
                    break;
                }
                let best = self.view.balanced_merit;
                if let Some(node) = self.bound(&next, next.len(), cost).filter(|n| n.pinned && self.view.balanced_alive(n)) {
                    self.propose(&node);
                    if self.view.balanced_merit > best {
                        at = next;
                    }
                }
            }
            if self.view.balanced_merit <= before {
                return;
            }
        }
    }

    /// The cheapest-first legal completion of groups d.. within the budget (depth-first, at most `steps` tries)
    /// that differs in at least `MIN_DIFFERENCE` families from each of `better`.
    fn complete(&mut self, assign: &mut [u16], d: usize, cost: &mut f64, steps: &mut u32, better: &[Signature]) -> bool {
        if better.iter().any(|b| self.view.differ.as_deref().or(self.view.apart.as_deref().map(|a| &a.differ)).is_some_and(|x| x.most(assign, b) < MIN_DIFFERENCE)) {
            return false;
        }
        if d == assign.len() {
            return true;
        }
        let group = &self.legality.groups[d];
        let price = |c: usize| if c == 0 { 0.0 } else { group.choices[c - 1].cost };
        let mut order: Vec<usize> = (0..=group.choices.len()).filter(|&c| price(c).is_finite()).collect();
        order.sort_by(|&a, &b| price(a).total_cmp(&price(b)).then(a.cmp(&b)));
        for c in order {
            if *steps == 0 {
                break;
            }
            *steps -= 1;
            let p = price(c);
            if *cost + p > self.b.budget {
                continue;
            }
            assign[d] = c as u16;
            // An equal twin of a walked part must not pass for a different one.
            if (self.view.stage == Stage::Top || self.view.apart.is_some()) && self.opts.symmetry.is_redundant(d, c) {
                continue;
            }
            self.s.assignment.copy_from_slice(assign);
            self.s.touch();
            // The prefix before d is legal (the node, then each step below): only group d changed.
            if self.s.possible_after(self.legality.group_bit(d)) {
                *cost += p;
                if self.complete(assign, d + 1, cost, steps, better) {
                    return true;
                }
                *cost -= p;
            }
        }
        assign[d] = UNDECIDED;
        false
    }

    fn config_of(&self, assign: &[u16]) -> Vec<(String, String)> {
        config_from(self.legality, assign)
    }

    /// `tune::goal_floor` of the session's current assignment (`assign`), cached by goal core.
    fn goal_floor(&mut self, assign: &[u16]) -> Option<(f64, f64)> {
        let core = self.b.goal_core(&mut self.s)?;
        if let Some(known) = self.goal_floors.get(&core) {
            return *known;
        }
        let config = self.config_of(assign);
        let floor = self.p.graph.mount(&self.p.model.mounts, &config).ok()
            .and_then(|(mounted, _)| crate::tune::goal_floor(self.p, self.b, &mounted).ok().flatten());
        self.goal_floors.insert(core, floor);
        floor
    }

    /// A trade's core that may hold a better build: offer one now. Its tuning otherwise spends its whole budget on builds
    /// that miss the cutoff by a hair (PTR-32: 0.06%), and a better goal moves the cutoff away from them.
    fn improve(&mut self, assign: &[u16]) -> bool {
        if self.b.eval.best_so_far.as_ref().is_none_or(|b| b.loss_floor.is_none()) {
            return false;
        }
        let over = || false;
        let mut climb = self.climb.take().unwrap_or_else(|| Climb::new(self.p, self.b, self.legality));
        climb.left = IMPROVE_NODES;
        let found = climb.better(&mut assign.to_vec(), &self.ban.to_vec(), &over).ok().flatten();
        self.climb = Some(climb);
        let Some((_, row)) = found else { return false };
        self.offer(row);
        true
    }

    /// Before a trade's core is tuned again: does `Priced::split` leave no tuning of it? A build it finds is offered.
    fn split_sliders(&mut self, assign: &[u16], depth: usize, selected_cost: f64, tests: u64) -> bool {
        let (Some(best), Some(cap)) = (self.b.eval.best_so_far.as_ref().filter(|b| b.loss_floor.is_some()), self.b.eval.limits.recoil_max) else { return false };
        // The core as a whole weapon, to score tunings on.
        let (mut full, mut cost, mut steps) = (assign.to_vec(), selected_cost, PROPOSE_STEPS);
        let layout = if self.complete(&mut full, depth, &mut cost, &mut steps, &[]) {
            let config = self.config_of(&full);
            self.p.graph.mount(&self.p.model.mounts, &config).ok().map(|(mounted, cost)| (config, mounted, cost))
        } else { None };
        self.s.assignment.copy_from_slice(assign);
        self.s.touch();
        let (t, ban) = (Instant::now(), self.ban.clone());
        let Some(mut priced) = self.priced.take() else { return false };
        let mut found = None;
        let (p, b, opts, deadline) = (self.p, self.b, self.opts, self.deadline);
        let over = || opts.stop.load(AtomicOrdering::Relaxed) || deadline.is_some_and(|d| Instant::now() >= d);
        let out = priced.split(p, b, &mut self.s, selected_cost, Some(cap), None, &ban, tests, &over, &mut |mix| {
            let Some((config, mounted, cost)) = &layout else { return false };
            found = crate::tune::polish(p, b, config, mounted, *cost, mix, f64::from_bits(best.goal.load(AtomicOrdering::Relaxed)), cap).ok().flatten();
            found.is_some()
        });
        self.priced = Some(priced);
        self.prof[8] += t.elapsed().as_secs_f64();
        if let Some(row) = found {
            self.offer(row);
        }
        out == Some(true)
    }

    fn pinned_loss(&mut self, assign: &[u16]) -> Pin {
        let config = self.config_of(assign);
        let Ok((mounted, cost)) = self.p.graph.mount(&self.p.model.mounts, &config) else { return Pin::Failed };
        self.pinned_tunings += 1;
        self.tune.record_ties = true;
        self.tune.ties.clear();
        self.tune.ties_overflow = false;
        // Only tunings that can keep a node alive in this phase matter: tune up to the loss cutoff (proof in
        // pruning_proofs.md, "Pinned loss with a cutoff").
        let cutoff = self.view.loss_cutoff(assign, cost);
        self.tune.cutoff = cutoff;
        self.tune.cut = false;
        self.tune.loss_only = true;
        let tuned = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, None);
        self.tune.loss_only = false;
        self.tune.record_ties = false;
        self.tune.cutoff = None;
        match tuned {
            Err(_) => Pin::Failed,
            Ok(None) if self.tune.cut => Pin::Above(cutoff.unwrap()),
            Ok(None) => Pin::Unscorable,
            Ok(Some(r)) => {
                // Loss-optimal combinations, recorded during the tuning (see `TuneStats::record_ties`). A row
                // with loss-free controls only has no loss controls: one empty combination, as `loss_ties` gives.
                let mut ties: Vec<Vec<(usize, usize, usize)>> = Vec::new();
                let mut ok = !self.tune.ties_overflow && !self.tune.stopped;
                // Neighbouring keys can round to one loss, so the row's own key may not be the least.
                let mut least = r.tail.values()[0];
                for (loss, key, combo) in self.tune.ties.drain(..) {
                    if loss == r.loss {
                        least = least.min(key);
                        if !ties.contains(&combo) {
                            ties.push(combo);
                        }
                    }
                }
                if ties.len() > TIE_CAP {
                    ok = false;
                }
                let ties = (ok && !ties.is_empty()).then_some(ties);
                if std::env::var_os("ACCEL_CHECK_TIES").is_some() {
                    let walked = loss_ties(self.p, self.b, &mounted, r.loss, TIE_CAP).ok().flatten().filter(|t| !t.is_empty());
                    let norm = |t: &Option<Vec<Vec<(usize, usize, usize)>>>| t.as_ref().map(|v| { let mut v = v.clone(); v.sort(); v });
                    if norm(&walked) != norm(&ties) {
                        eprintln!("TIE MISMATCH recorded {:?} walked {:?}", norm(&ties), norm(&walked));
                    }
                }
                let first = (self.b.eval.objective.custom && !self.tune.ties_overflow && !self.tune.stopped)
                    .then_some(least);
                Pin::Exact(r.loss, ties.map(std::sync::Arc::new), first)
            }
        }
    }

    // ---- rows ----

    /// Re-read the phase's incumbents when another worker has offered a row since this worker last looked.
    fn refresh_view(&mut self) {
        let version = self.pool.version.load(AtomicOrdering::SeqCst);
        if version != self.view_version {
            self.view = locked(self.shared).view(self.b);
            self.view_version = version;
        }
    }

    fn offer(&mut self, row: Row) {
        if self.opts.apart.as_ref().is_some_and(|a| !a.holds(&row.config)) {
            return;
        }
        let mut g = locked(self.shared);
        g.offer(row);
        self.pool.version.fetch_add(1, AtomicOrdering::SeqCst);
        self.view_version = self.pool.version.load(AtomicOrdering::SeqCst);
        // The first tail entry is the goal's raw value; only Max runs (`single_search`). A search that ends at its first build
        // keeps its goal: its open nodes must cover all it was asked for (`Open`).
        if let (Some(best), Some(max), false) = (&self.b.eval.best_so_far, &g.max, self.opts.first) {
            if max.tail.values()[0] < f64::from_bits(best.goal.load(AtomicOrdering::Relaxed)) {
                best.goal.store(max.tail.values()[0].to_bits(), AtomicOrdering::Relaxed);
            }
        }
        self.view = g.view(self.b);
        if self.opts.first {
            self.opts.stop.store(true, AtomicOrdering::SeqCst);
        }
    }

    /// Record a branch that this question closes (`Tree`).
    fn close(&mut self, n: Node) {
        if self.opts.open.is_some() {
            self.to_close.push(Node { ban: self.no_ban.clone(), open_costs: Box::default(), ties: None, ..n });
        }
    }

    /// A prefix as a node, without bounds.
    fn prefix(&self, assign: &[u16], depth: usize, selected_cost: f64, elsewhere: u64) -> Node {
        Node { assign: assign.into(), depth, selected_cost, loss: 0.0, pinned: false, ties: None, tail: Tail::from_slice(&[0.0; 2]),
            open_costs: Box::default(), deferred: false, ban: self.no_ban.clone(), elsewhere, room: 0.0 }
    }

    /// Park a node a later phase may need, unless parking overflowed in this phase (then the next phase
    /// restarts from the root and the node is dropped).
    fn park(&mut self, n: Node) {
        if self.opts.open.is_some() {
            return self.close(n);
        }
        if self.pool.park_overflow.load(AtomicOrdering::Relaxed) {
            return;
        }
        if self.view.later(&n) {
            self.to_park.push(n);
            self.stats[self.view.stage_index()].parked += 1;
        }
    }

    fn evaluate_leaf(&mut self, n: &Node) -> Result<(), String> {
        if let Some(k) = &self.opts.packages {
            let legality = self.legality;
            let key = |a: &[u16]| crate::tune::config_key(&config_from(legality, a));
            if k.leaf_cut(&n.assign, &mut self.s, legality, &key) {
                self.package_leaf_cuts += 1;
                return Ok(());
            }
        }
        let config = self.config_of(&n.assign);
        let (mounted, cost) = self.p.graph.mount(&self.p.model.mounts, &config)?;
        self.stats[self.view.stage_index()].layouts += 1;
        let t_leaf = std::time::Instant::now();
        // Later phases need each price's best row, not only one that beats Max.
        self.tune.beat = if self.opts.max_only && self.view.stage == Stage::Max { self.view.max.map(|m| (m.0, m.1, self.view.max_cost)) } else { None };
        let tuned = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, n.ties.as_deref());
        self.tune.beat = None;
        let tuned = tuned?;
        self.prof[3] += t_leaf.elapsed().as_secs_f64();
        if self.tune.stopped {
            // The tuning was cut short: the layout stays open (its partial row, a real build, may still be offered).
            self.to_push.push(n.clone());
        }
        // A trade asks for a build at its goal; this layout has none (or, cut short, none yet).
        let goal = self.b.eval.best_so_far.as_ref().filter(|b| self.opts.first && b.loss_floor.is_some()).map(|b| f64::from_bits(b.goal.load(AtomicOrdering::Relaxed)));
        if let Some(row) = tuned.filter(|r| goal.is_none_or(|g| r.tail.values()[0] <= g)) {
            if self.opts.first && !self.tune.stopped {
                // Under a tighter limit another tuning of this layout may still fit.
                self.to_push.push(n.clone());
            }
            if std::env::var_os("ACCEL_LEAF_TRACE").is_some() {
                eprintln!("leaf lb {} pinned {} exact {} {:?} {} {}", n.loss, n.pinned, row.loss, row.tail, row.cost, row.config_key);
            }
            self.offer(row);
        } else if !self.tune.stopped {
            self.close(n.clone());
        }
        Ok(())
    }

    // ---- expansion ----

    fn children(&mut self, n: &Node) -> Vec<Node> {
        let mut ban = n.ban.to_vec();
        if n.elsewhere != 0 {
            ban[n.depth] |= n.elsewhere;
        }
        if self.sliders_refute(n, &mut ban) {
            self.close(n.clone());
            return Vec::new();
        }
        let room = self.priced.as_ref().map_or(0.0, |p| p.room);
        self.ban = if ban == *n.ban { n.ban.clone() } else { Arc::new(ban) };
        let mut out = self.expand(n);
        // An only child says nothing new: on to its children without the priced bound, which refuted none of these. Only in
        // a trade: a plain search then finds its first build far later (M4A1 Detonation: 7.8 s to a proof, not 0.9).
        let trade = self.b.eval.best_so_far.as_ref().is_some_and(|b| b.loss_floor.is_some());
        while let [k] = &out[..] {
            if !trade || k.pinned || k.deferred || k.depth == self.legality.groups.len() || !self.view.alive(k) {
                break;
            }
            let k = out.pop().unwrap();
            out = self.expand(&k);
        }
        self.ban = self.no_ban.clone();
        out.iter_mut().for_each(|k| k.room = room);
        out
    }

    fn expand(&mut self, n: &Node) -> Vec<Node> {
        let d = n.depth;
        let mut out = Vec::new();
        let mut assign = n.assign.to_vec();
        if let Some(&end) = self.opts.block_end.get(d) {
            if end > d + 1 {
                self.composite(&mut assign, d, end, n.selected_cost, &mut out);
                return out;
            }
        }
        let choices = self.legality.groups[d].choices.len();
        let ban = self.ban.clone();
        // The choices this question closes, as bits; those past the mask are recorded one by one.
        let mut lost = 0u64;
        for c in 0..=choices {
            if c < 64 && n.elsewhere >> c & 1 == 1 {
                continue;
            }
            if crate::priced::banned(&ban, d, c) {
                lost |= 1 << c;
                continue;
            }
            assign[d] = c as u16;
            if self.opts.symmetry.violates(&assign, d) {
                self.symmetry_cuts += 1;
                continue;
            }
            if self.opts.packages.as_ref().is_some_and(|k| k.cuts(&assign, d)) {
                self.package_cuts += 1;
                continue;
            }
            let cost = if c == 0 { 0.0 } else { self.legality.groups[d].choices[c - 1].cost };
            if !cost.is_finite() {
                continue;
            }
            let selected = n.selected_cost + cost;
            if selected > self.b.budget {
                continue;
            }
            if let Some(child) = self.bound_after(&assign, d + 1, selected, self.legality.group_bit(d)) {
                out.push(child);
            } else if !self.illegal && c < 64 {
                lost |= 1 << c;
            } else if !self.illegal {
                self.close(self.prefix(&assign, d + 1, selected, 0));
            }
        }
        if lost != 0 {
            self.close(self.prefix(&n.assign, d, n.selected_cost, !lost));
        }
        out
    }

    /// Do the stat limits and the recoil cap together leave no completion of the session's assignment
    /// (`Priced::refutes`)? The node bound takes each stat's best on its own, so QBZ95-1 walked 170,000 nodes of sights
    /// and patches under main parts whose sliders already ruled each other out.
    fn limits_refute(&mut self, selected_cost: f64, ban: &mut [u64], effort: Effort) -> bool {
        if !self.b.eval.limits.any() {
            return false;
        }
        let t = Instant::now();
        let out = self.priced.get_or_insert_with(|| crate::priced::Priced::new(self.p, self.b, self.legality))
            .refutes(self.p, self.b, &mut self.s, selected_cost, self.b.eval.limits.recoil_max, None, ban, effort);
        self.prof[8] += t.elapsed().as_secs_f64();
        out == Some(true)
    }

    /// Before a node is expanded; a pinned one has its exact loss under the limits.
    fn sliders_refute(&mut self, n: &Node, ban: &mut [u64]) -> bool {
        if n.pinned || !self.b.eval.limits.any() {
            return false;
        }
        self.s.assignment.copy_from_slice(&n.assign);
        self.s.touch();
        self.limits_refute(n.selected_cost, ban, NODE)
    }

    /// Every legal completion of groups d..end within the budget, each bounded once as one composite choice.
    fn composite(&mut self, assign: &mut Vec<u16>, d: usize, end: usize, selected: f64, out: &mut Vec<Node>) {
        if d == end {
            if let Some(child) = self.bound_after(assign, end, selected, self.legality.group_bit(end - 1)) {
                out.push(child);
            } else if !self.illegal {
                self.close(self.prefix(assign, end, selected, 0));
            }
            return;
        }
        for c in 0..=self.legality.groups[d].choices.len() {
            assign[d] = c as u16;
            if self.opts.symmetry.violates(assign, d) {
                self.symmetry_cuts += 1;
                continue;
            }
            if self.opts.packages.as_ref().is_some_and(|k| k.cuts(assign, d)) {
                self.package_cuts += 1;
                continue;
            }
            let cost = if c == 0 { 0.0 } else { self.legality.groups[d].choices[c - 1].cost };
            let next = selected + cost;
            if !cost.is_finite() || next > self.b.budget {
                continue;
            }
            self.s.assignment.copy_from_slice(assign);
            self.s.touch();
            // The prefix before d was legal (checked one level up, or the node itself): only group d changed.
            if self.s.possible_after(self.legality.group_bit(d)) {
                self.composite(assign, d + 1, end, next, out);
            }
        }
        assign[d] = UNDECIDED;
    }

    /// Keep a node for this phase (frontier) or a later one (parked), or drop it.
    fn settle(&mut self, n: Node) {
        if !self.view.alive(&n) {
            self.park(n);
        } else if n.deferred {
            self.to_defer.push(n);
        } else {
            self.to_push.push(n);
        }
    }

    fn time_up(&mut self) -> bool {
        if self.stopped || self.tune.stopped {
            self.stopped = true;
            return true;
        }
        if self.opts.stop.load(AtomicOrdering::Relaxed) {
            self.stopped = true;
            return true;
        }
        if self.nodes % 256 == 0 && self.deadline.is_some_and(|d| Instant::now() >= d) {
            self.stopped = true;
            return true;
        }
        // Every 64th call reads the clock (`nodes` advances by several per call, so it is no reliable tick).
        self.hook_calls = self.hook_calls.wrapping_add(1);
        if self.id == 0 && self.opts.hook_every > 0.0 && self.hook_calls % 64 == 0
            && (!self.hook_rows || self.hook_last.elapsed().as_secs_f64() >= self.opts.hook_every)
        {
            let g = locked(self.shared);
            if g.max.is_some() || self.hook_last.elapsed().as_secs_f64() >= self.opts.hook_every {
                self.hook_last = Instant::now();
                self.hook_rows = g.max.is_some();
                let elapsed = self.hook_prior_ms as f64 / 1e3 + self.hook_started.elapsed().as_secs_f64();
                println!("{}", hook_line(&g, self.pool, elapsed, &mut self.hook_prev, self.opts.max_only));
            }
        }
        false
    }

    fn dive(&mut self, n: Node) -> Result<(), String> {
        if self.time_up() {
            self.to_push.push(n);
            return Ok(());
        }
        if !self.view.alive(&n) {
            self.park(n);
            return Ok(());
        }
        if n.deferred {
            self.to_defer.push(n);
            return Ok(());
        }
        if n.depth == self.legality.groups.len() {
            return self.evaluate_leaf(&n);
        }
        let mut kids = self.children(&n);
        kids.sort_by(|a, b| {
            let (x, y) = (self.view.keys(a), self.view.keys(b));
            x.0.total_cmp(&y.0).then(x.1.total_cmp(&y.1))
        });
        let mut rest = kids.into_iter();
        while let Some(k) = rest.next() {
            // Others sleep on an empty frontier: hand them this subtree's other children. A dive keeps its subtree, so
            // one worker finished M4A1 [ADS time, perceived recoil]'s last subtree alone for up to 30 s (2026-12-21).
            // `pending` counts this held node, so the phase cannot end before the pushed children are taken.
            if rest.len() > 0 && self.pool.sleepers.load(AtomicOrdering::Relaxed) > 0 && self.pool.queued.load(AtomicOrdering::Relaxed) == 0 {
                for x in rest.by_ref() {
                    self.settle(x);
                }
                self.flush();
            }
            self.dive(k)?;
        }
        Ok(())
    }

    /// One popped node: re-tested, then expanded (best-first) or dived.
    fn process(&mut self, node: Node) -> Result<(), String> {
        if self.time_up() {
            self.to_push.push(node);
            return Ok(());
        }
        let node = if node.deferred {
            // Bound it again: its pinned tuning gets a larger budget and today's (tighter) incumbents.
            let Some(again) = self.bound(&node.assign, node.depth, node.selected_cost) else {
                self.close(node);
                return Ok(());
            };
            let again = Node { elsewhere: node.elsewhere, room: node.room, ..again };
            if self.tune.stopped {
                self.to_push.push(node);
                return Ok(());
            }
            again
        } else {
            node
        };
        if node.deferred && self.view.alive(&node) {
            self.to_defer.push(node);
            return Ok(());
        }
        if !self.view.alive(&node) {
            self.park(node);
            return Ok(());
        }
        if node.depth >= self.opts.dive_depth
            || node.depth == self.legality.groups.len()
            || self.pool.queued.load(AtomicOrdering::Relaxed) >= self.opts.frontier_cap
        {
            return self.dive(node);
        }
        for k in self.children(&node) {
            self.settle(k);
        }
        Ok(())
    }

    /// Hand the buffered nodes to the frontier and the parked list.
    fn flush(&mut self) {
        let pool = self.pool;
        let total = pool.phase_nodes.fetch_add(self.unflushed, AtomicOrdering::Relaxed) + self.unflushed;
        self.unflushed = 0;
        if self.opts.stop_after.is_some_and(|(phase, nodes)| self.view.stage_index() == phase && total >= nodes) {
            self.opts.stop.store(true, AtomicOrdering::SeqCst);
        }
        if !self.to_push.is_empty() {
            let q = (self.rng % pool.queues.len() as u64) as usize;
            pool.push(self.to_push.drain(..), &self.view, q);
        }
        if !self.to_defer.is_empty() {
            pool.push(self.to_defer.drain(..), &self.view, DEFERRED);
        }
        if !self.to_close.is_empty() {
            locked(&pool.closed).append(&mut self.to_close);
        }
        if !self.to_park.is_empty() {
            let mut parked = locked(&pool.parked);
            if parked.len() + self.to_park.len() > self.opts.park_cap {
                // Too many parked nodes: the next phase restarts from the root instead (see `Pool`).
                pool.park_overflow.store(true, AtomicOrdering::SeqCst);
                parked.clear();
                parked.shrink_to_fit();
                self.to_park.clear();
            } else {
                parked.append(&mut self.to_park);
            }
        }
    }

    /// Work on the shared frontier until nothing is open or held in this phase, or the search stops.
    fn work(&mut self) {
        let pool = self.pool;
        loop {
            if pool.stopped.load(AtomicOrdering::Relaxed) {
                break;
            }
            let t_pop = Instant::now();
            let Some(entry) = pool.pop(&mut self.rng, (self.view.stage == Stage::Top).then(|| self.view.max.map(|m| m.0)).flatten()) else {
                self.prof[4] += t_pop.elapsed().as_secs_f64();
                if pool.pending.load(AtomicOrdering::SeqCst) == 0 {
                    pool.wake.notify_all();
                    break;
                }
                // Other workers hold nodes whose children may come: sleep briefly.
                let t_idle = Instant::now();
                pool.sleepers.fetch_add(1, AtomicOrdering::SeqCst);
                let g = locked(&pool.idle);
                let _ = pool.wake.wait_timeout(g, std::time::Duration::from_millis(1));
                pool.sleepers.fetch_sub(1, AtomicOrdering::SeqCst);
                self.prof[6] += t_idle.elapsed().as_secs_f64();
                continue;
            };
            self.prof[4] += t_pop.elapsed().as_secs_f64();
            pool.active.fetch_add(1, AtomicOrdering::Relaxed);
            pool.held[self.id].store(entry.k1.to_bits(), AtomicOrdering::Relaxed);
            let version = pool.version.load(AtomicOrdering::SeqCst);
            if version != self.view_version {
                self.view = locked(self.shared).view(self.b);
                self.view_version = version;
            }
            let result = self.process(entry.node);
            let t_flush = Instant::now();
            self.flush();
            self.prof[5] += t_flush.elapsed().as_secs_f64();
            pool.held[self.id].store(f64::INFINITY.to_bits(), AtomicOrdering::Relaxed);
            pool.active.fetch_sub(1, AtomicOrdering::Relaxed);
            if let Err(e) = result {
                locked(self.shared).error.get_or_insert(e);
                self.stopped = true;
            }
            if self.stopped {
                pool.stopped.store(true, AtomicOrdering::SeqCst);
                pool.wake.notify_all();
            }
            // This node is done: its children (if any) are already pending.
            if pool.pending.fetch_sub(1, AtomicOrdering::SeqCst) == 1 {
                pool.wake.notify_all();
            }
        }
    }
}

/// The current phase's objective: its incumbent, the bound over the open and held nodes (never past the
/// incumbent), and the gap between them (0 when the phase is proven). Max: loss (lower bound), Min: price (lower
/// bound), Balanced: endpoint-line merit (upper bound).
fn phase_gap(g: &Shared, pool: &Pool) -> (Option<f64>, Option<f64>, Option<f64>) {
    let key = pool.min_key().min(pool.held_min());
    let open = key.is_finite().then_some(key);
    match g.stage {
        Stage::Max | Stage::Min | Stage::Top => {
            let inc = match g.stage {
                Stage::Max => g.max.as_ref().map(|r| r.loss),
                Stage::Min => g.min.as_ref().map(|r| r.cost),
                // All three close together: the gap is the last one's, open while one is missing.
                _ => g.balanced.as_ref().map(|r| r.loss),
            };
            let bound = match (open, inc) {
                (Some(b), Some(i)) => Some(b.min(i)),
                (b, None) => b,
                (None, i) => i,
            };
            (inc, bound, inc.zip(bound).map(|(i, b)| i - b))
        }
        Stage::Balanced => {
            let inc = g.balanced.as_ref().map(|_| g.balanced_merit);
            let bound = match (open.map(|k| -k), inc) {
                (Some(b), Some(i)) => Some(b.max(i)),
                (b, None) => b,
                (None, i) => i,
            };
            (inc, bound, inc.zip(bound).map(|(i, b)| b - i))
        }
        Stage::Done => (None, None, None),
    }
}

/// An interrupted `Stage::Top`: per result, is it proven, and the lowest loss a node that could still take it allows.
/// Max's test only tightens, so nodes dropped by a parking overflow cannot take it; an alternate they might.
fn top_state(g: &Shared, pool: &Pool, b: &Bounder) -> ([bool; 3], [Option<f64>; 3]) {
    let view = g.view(b);
    let mut open = [f64::INFINITY; 3];
    let mut test = |n: &Node| {
        for (bound, _) in open.iter_mut().zip(view.top_alive(n)).filter(|(_, alive)| *alive) {
            *bound = bound.min(n.loss);
        }
    };
    pool.for_each_open(&mut test);
    locked(&pool.parked).iter().for_each(&mut test);
    let dropped = pool.park_overflow.load(AtomicOrdering::SeqCst);
    let mut proven = [false; 3];
    for i in 0..3 {
        proven[i] = open[i] == f64::INFINITY && (i == 0 || proven[i - 1] && !dropped);
    }
    let bounds = std::array::from_fn(|i| {
        let row = view.top[i].as_ref().map_or(f64::INFINITY, |p| p.loss);
        Some(open[i].min(row)).filter(|x| x.is_finite() && !proven[i] && (i == 0 || !dropped))
    });
    (proven, bounds)
}

/// Number formatting for progress lines: 7 significant digits, null when absent or not finite.
fn num(v: Option<f64>) -> String {
    match v {
        Some(x) if x.is_finite() => {
            let s = format!("{:.6e}", x);
            s.parse::<f64>().map_or("null".into(), |y| format!("{y}"))
        }
        _ => "null".into(),
    }
}

/// The final picks from the archive (best row per price), as `categories` selects them: Max, then Min (cheapest row
/// scoring at least 0.6 of Max) and Balanced (largest endpoint-line merit between them). An interrupted Max still
/// yields Min and Balanced picks from its incumbent (Best found). A Max-only solve (Warfare; Custom whose priority 1
/// has no positive stock value, so `100 - loss` is no score) picks Max alone.
fn picks(g: &Shared, max_only: bool) -> (Option<Row>, Option<Row>, Option<Row>) {
    let max = g.max.clone();
    if g.differ.is_some() {
        return (max, g.min.clone(), g.balanced.clone());
    }
    let (mut min, mut balanced) = (None, None);
    if let Some(mx) = max.as_ref().filter(|_| !max_only) {
        if mx.score() > 0.0 {
            let t = 0.6 * mx.score();
            min = g.archive.values().find(|r| r.score() >= t).cloned();
            if let Some(mn) = &min {
                if mn.config_key == mx.config_key && mn.tunes_key == mx.tunes_key {
                    min = None;
                } else if mx.score() > mn.score() {
                    let slope = (mx.score() - mn.score()) / (mx.cost - mn.cost);
                    let merit = |r: &Row| r.score() - mn.score() - slope * (r.cost - mn.cost);
                    for r in g.archive.values() {
                        if r.cost <= mn.cost || r.cost >= mx.cost || r.score() <= mn.score() {
                            continue;
                        }
                        let better = match &balanced {
                            None => true,
                            Some(b) => merit(r) > merit(b) || (merit(r) == merit(b) && compare_rows(r, b) == Ordering::Less),
                        };
                        if better {
                            balanced = Some(r.clone());
                        }
                    }
                }
            }
        }
    }
    (max, min, balanced)
}

/// One hook line: the progress line, `proven` per phase (Max, Min, Balanced) and the current picks as result rows.
/// Phases run in order and a phase ends only when proven, so every phase before the current stage is proven and its
/// row is certified; the rest are Best found.
fn hook_line(g: &Shared, pool: &Pool, elapsed: f64, prev: &mut (Stage, u64, f64), max_only: bool) -> String {
    let progress = progress_line(g, pool, elapsed, false, prev);
    let proven = if g.stage == Stage::Top {
        // Exact with one worker only: with more, a node can change hands between the two reads.
        let open = pool.min_key().min(pool.held_min());
        [pool.held.len() == 1 && g.max.as_ref().is_some_and(|m| open > m.loss), false, false]
    } else {
        [g.stage > Stage::Max, g.stage > Stage::Min, g.stage > Stage::Balanced]
    };
    let (max, min, balanced) = picks(g, max_only);
    let rows: Vec<serde_json::Value> = labels(g.differ.is_some()).into_iter().zip([max, min, balanced]).zip(proven)
        .filter_map(|((label, row), proven)| row.map(|r| {
            let mut j = row_json(&r);
            j["label"] = serde_json::json!(label);
            j["status"] = serde_json::json!(if proven { "certified" } else { "best_found" });
            j
        }))
        .collect();
    format!("{{\"hook\":{progress},\"proven\":{},\"results\":{}}}", serde_json::json!(proven), serde_json::Value::Array(rows))
}

/// A result row's JSON (`solver solve` output and hook lines).
pub fn row_json(row: &Row) -> serde_json::Value {
    serde_json::json!({"loss": row.loss, "handling": row.tail.values().first(), "tail": row.tail, "cost": row.cost, "score": row.score(),
        "config": row.config.iter().map(|(s, i)| serde_json::json!({"slotPath": s, "itemId": i})).collect::<Vec<_>>(),
        "tunes": row.tunes})
}

/// One compact progress line (spec §8, about 200 bytes), keys in this order:
/// `t` seconds since the search started (resumed runs continue the count), `ph` max | min | bal | top,
/// `inc` the phase's incumbent and `lb` (Max loss, Min price) or `ub` (Balanced merit) its bound over the open
/// nodes, `gap` their distance (0 = proven), `n` nodes bounded in this phase, `nps` nodes per second since the
/// previous line, `fr` frontier size, `pk` parked nodes, `act` workers holding a node, `done` 1 when the phase
/// just finished. `prev` carries (phase, nodes, seconds) between lines.
fn progress_line(g: &Shared, pool: &Pool, elapsed: f64, done: bool, prev: &mut (Stage, u64, f64)) -> String {
    let (inc, bound, gap) = phase_gap(g, pool);
    let n = pool.phase_nodes.load(AtomicOrdering::Relaxed);
    let nps = if prev.0 == g.stage && elapsed > prev.2 && n >= prev.1 { Some(((n - prev.1) as f64 / (elapsed - prev.2)).round()) } else { None };
    *prev = (g.stage, n, elapsed);
    let bound_key = if g.stage == Stage::Balanced { "ub" } else { "lb" };
    format!(
        "{{\"t\":{elapsed:.1},\"ph\":\"{}\",\"inc\":{},\"{bound_key}\":{},\"gap\":{},\"n\":{n},\"nps\":{},\"fr\":{},\"pk\":{},\"act\":{},\"df\":{}{}}}",
        stage_name(g.stage),
        num(inc),
        num(bound),
        num(gap.map(|x| x.max(0.0))),
        nps.map_or("null".into(), |v| format!("{v}")),
        pool.queued.load(AtomicOrdering::Relaxed),
        locked(&pool.parked).len(),
        pool.active.load(AtomicOrdering::Relaxed),
        crate::why::DEFERRALS.load(AtomicOrdering::Relaxed),
        if done { ",\"done\":1" } else { "" }
    )
}

/// A full build's assignment.
fn assignment_of(legality: &Legality, config: &[(String, String)]) -> Vec<u16> {
    legality.groups.iter()
        .map(|g| config.iter().find(|(path, _)| *path == g.path)
            .and_then(|(_, item)| g.choices.iter().position(|c| c.item == *item)).map_or(0, |i| i as u16 + 1))
        .collect()
}

/// A quick search's local step: from a found build, tighten the `i`th stat limit while its own parts can be tuned to
/// meet it, then while a build one slot away can (a swapped host keeps its attachments, else loses them), until none
/// can or `over`. The proof that follows starts near its end: a found build otherwise sits just under the step's limit,
/// as its tuning seeks the least recoil. Every row is scored exactly, so this never changes what is proven.
/// Leaves the limit moved; returns the last build and its value.
#[allow(clippy::too_many_arguments)]
pub fn quicken(p: &Prepared, b: &mut Bounder, legality: &Legality, opts: &Options, i: usize, mut row: Row, mut value: f64,
    value_of: &dyn Fn(&Bounder, &Row) -> Result<f64, String>, over: &dyn Fn() -> bool, pairs: bool) -> Result<(Row, f64), String> {
    let mut s = legality.session();
    let mut tuning = TuneStats { stop: Some(opts.stop.clone()), loss_only: true, ..TuneStats::default() };
    let mut tuned = |b: &Bounder, assign: &[u16], cost: f64, budget: u64| -> Result<Option<Row>, String> {
        let config = config_from(legality, assign);
        let Ok((mounted, _)) = p.graph.mount(&p.model.mounts, &config) else { return Ok(None) };
        tuning.cutoff = b.eval.limits.recoil_max;
        tuning.budget = Some(tuning.bounds + budget);
        tuning.over_budget = false;
        best_tuning(p, b, &config, &mounted, cost, &mut tuning, None)
    };
    let price = |assign: &[u16]| -> f64 { assign.iter().zip(&legality.groups).map(|(&c, g)| if c == 0 { 0.0 } else { g.choices[c as usize - 1].cost }).sum() };
    let mut at = assignment_of(legality, &row.config);
    let slots = legality.groups.len();
    // `quiet`: slots tried since the last faster build.
    let (mut g, mut quiet) = (0, 0);
    let mut own = true;
    while !over() {
        if own {
            own = false;
            let mut cut = 0.08;
            while cut > QUICKEN_STEP && !over() {
                b.eval.set_limit(i, value * (1.0 - cut));
                match tuned(b, &at, row.cost, QUICKEN_BUDGET)? {
                    Some(r) => (value, row) = (value_of(b, &r)?, r),
                    None => cut *= 0.5,
                }
            }
            b.eval.set_limit(i, value * (1.0 - QUICKEN_STEP));
        }
        if quiet == slots {
            if !pairs {
                break;
            }
            let Some((next, r)) = pair_swap(p, b, legality, opts, &at, &mut s, &price, &mut tuned, over)? else { break };
            (value, row, at, own, quiet) = (value_of(b, &r)?, r, next, true, 0);
            continue;
        }
        let hosted = format!("{}/", legality.groups[g].path);
        let below: Vec<usize> = (0..slots).filter(|&k| at[k] != 0 && legality.groups[k].path.starts_with(&hosted)).collect();
        'slot: for c in (0..=legality.groups[g].choices.len() as u16).filter(|&c| c != at[g]) {
            for keep in [true, false] {
                if !keep && below.is_empty() || over() {
                    break;
                }
                let mut next = at.clone();
                next[g] = c;
                if !keep {
                    below.iter().for_each(|&k| next[k] = 0);
                }
                let cost = price(&next);
                if cost > b.budget || opts.apart.as_ref().is_some_and(|a| !a.reaches(&next)) {
                    continue;
                }
                s.assignment.copy_from_slice(&next);
                s.touch();
                if !s.possible() || !b.node(p, &mut s, cost).feasible {
                    continue;
                }
                if let Some(r) = tuned(b, &next, cost, QUICKEN_BUDGET)? {
                    (value, row, at, own, quiet) = (value_of(b, &r)?, r, next, true, 0);
                    break 'slot;
                }
            }
        }
        if !own {
            quiet += 1;
            g = (g + 1) % slots;
        }
    }
    Ok((row, value))
}

/// Local search on a trade (`b`'s goal: `BestSoFar` over the whole recoil range).
struct Climb<'a> {
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    priced: crate::priced::Priced,
    s: Session<'a>,
    /// Partial builds one round may still look at.
    left: u64,
    tried: u64,
    tunings: u64,
}

impl<'a> Climb<'a> {
    fn new(p: &'a Prepared, b: &'a Bounder, legality: &'a Legality) -> Climb<'a> {
        Climb { p, b, legality, priced: crate::priced::Priced::new(p, b, legality), s: legality.session(), left: 0, tried: 0, tunings: 0 }
    }

    /// The first better build found among the completions of `at` (undecided slots free). `Priced::refutes` skips what
    /// cannot help.
    fn better(&mut self, at: &mut [u16], ban: &[u64], over: &dyn Fn() -> bool) -> Result<Option<(Vec<u16>, Row)>, String> {
        let (b, legality) = (self.b, self.legality);
        let cost = at.iter().zip(&legality.groups).map(|(&c, g)| if c == 0 || c == UNDECIDED { 0.0 } else { g.choices[c as usize - 1].cost }).sum::<f64>();
        if self.left == 0 || !(cost <= b.budget) || over() {
            return Ok(None);
        }
        self.s.assignment.copy_from_slice(at);
        self.s.touch();
        if !self.s.possible() {
            return Ok(None);
        }
        (self.left, self.tried) = (self.left - 1, self.tried + 1);
        let mut ban = ban.to_vec();
        if self.priced.refutes(self.p, b, &mut self.s, cost, b.eval.limits.recoil_max, None, &mut ban, if at.contains(&UNDECIDED) { NODE } else { LOOK }) == Some(true) {
            return Ok(None);
        }
        if let Some(g) = at.iter().position(|&c| c == UNDECIDED) {
            let mut order: Vec<(f64, usize)> = (0..=legality.groups[g].choices.len()).filter(|&c| !crate::priced::banned(&ban, g, c)).map(|c| (0.0, c)).collect();
            // The parts of the bound's best mix first; what no part has is the empty slot's share.
            let mut rest = 1.0;
            for &(_, c, share) in self.priced.lean.iter().filter(|x| x.0 == g) {
                rest -= share;
                order.iter_mut().filter(|x| x.1 == c).for_each(|x| x.0 += share);
            }
            order.iter_mut().filter(|x| x.1 == 0).for_each(|x| x.0 += rest);
            order.sort_by(|a, b| b.0.total_cmp(&a.0));
            for (_, c) in order {
                at[g] = c as u16;
                let found = self.better(at, &ban, over)?;
                at[g] = UNDECIDED;
                if found.is_some() {
                    return Ok(found);
                }
            }
            return Ok(None);
        }
        let config = config_from(legality, at);
        let Ok((mounted, _)) = self.p.graph.mount(&self.p.model.mounts, &config) else { return Ok(None) };
        self.tunings += 1;
        let best = &b.eval.best_so_far.as_ref().unwrap().goal;
        let goal = f64::from_bits(best.load(AtomicOrdering::Relaxed));
        if let Some(cap) = b.eval.limits.recoil_max {
            if let Some(r) = crate::tune::polish(self.p, b, &config, &mounted, cost, &self.priced.sliders, goal * (1.0 - CLIMB_STEP), cap)? {
                return Ok(Some((at.to_vec(), r)));
            }
        }
        Ok(None)
    }
}

/// From `row`: one slot at a time, then up to two families of slots (a host and all it carries), as long as the goal falls. Only finds builds: every row is scored exactly.
pub fn climb(p: &Prepared, b: &Bounder, legality: &Legality, row: &Row, over: &dyn Fn() -> bool) -> Result<Option<Row>, String> {
    let mut c = Climb::new(p, b, legality);
    let none = vec![0u64; legality.groups.len()];
    let mut at = assignment_of(legality, &row.config);
    let mut out = None;
    let family = |g: usize| legality.groups[g].path.split('/').next().unwrap();
    let mut families: Vec<&str> = (0..none.len()).map(family).collect();
    families.sort_unstable();
    families.dedup();
    let mut sets: Vec<Vec<usize>> = (0..none.len()).map(|g| vec![g]).collect();
    sets.extend((0..families.len()).flat_map(|i| (i..families.len()).map(move |j| (i, j)))
        .map(|(i, j)| (0..none.len()).filter(|&g| [families[i], families[j]].contains(&family(g))).collect::<Vec<_>>()));
    let goal = &b.eval.best_so_far.as_ref().unwrap().goal;
    let reached = |r: &Row| goal.store(r.tail.values()[0].to_bits(), AtomicOrdering::Relaxed);
    loop {
        // Since the last better build: `quiet`, sets tried; `since`, the tunings before it.
        let (mut k, mut quiet, mut since) = (0, 0, c.tunings);
        while quiet < sets.len() && c.tunings - since < CLIMB_TUNINGS && !over() {
            c.left = CLIMB_NODES;
            let mut next = at.clone();
            sets[k].iter().for_each(|&g| next[g] = UNDECIDED);
            if let Some((found, r)) = c.better(&mut next, &none, over)? {
                reached(&r);
                (at, out, quiet, since) = (found, Some(r), 0, c.tunings);
                if sets[k].len() > 1 { k = 0; }
                continue;
            }
            (k, quiet) = ((k + 1) % sets.len(), quiet + 1);
        }
        // Stuck: any build that is better by a lot, the boldest goal first. Near what is possible the bound's mix is close
        // to a build, and out of reach it ends at once.
        let own = goal.load(AtomicOrdering::Relaxed);
        let mut jumped = false;
        for share in LEAPS {
            goal.store((f64::from_bits(own) * share).to_bits(), AtomicOrdering::Relaxed);
            c.left = CLIMB_LEAP_NODES;
            if let Some((found, r)) = c.better(&mut vec![UNDECIDED; none.len()], &none, over)? {
                reached(&r);
                (at, out, jumped) = (found, Some(r), true);
                break;
            }
        }
        if !jumped {
            goal.store(own, AtomicOrdering::Relaxed);
            break;
        }
    }
    eprintln!("climb: goal {:.4}, {} partial builds, {} tunings", f64::from_bits(b.eval.best_so_far.as_ref().unwrap().goal.load(AtomicOrdering::Relaxed)), c.tried, c.tunings);
    Ok(out)
}

/// A build at or below `b`'s goal, sought from an empty weapon along the bound's mix; none found says nothing.
pub fn leap(p: &Prepared, b: &Bounder, legality: &Legality, over: &dyn Fn() -> bool) -> Result<Option<Row>, String> {
    let mut c = Climb::new(p, b, legality);
    c.left = LEAP_NODES;
    let groups = legality.groups.len();
    Ok(c.better(&mut vec![UNDECIDED; groups], &vec![0; groups], over)?.map(|x| x.1))
}

/// `climb`, speed only: partial builds per set of slots, the least relative gain a tuning looks for, and the
/// tunings in a row without a better build that end the search (CI-19 spent 7 s on 800).
const CLIMB_NODES: u64 = 400;
const CLIMB_STEP: f64 = 0.001;
const CLIMB_TUNINGS: u64 = 100;
/// Its leaps from an empty weapon: the goals as shares of its own, and partial builds per leap.
const LEAPS: [f64; 8] = [0.8, 0.84, 0.88, 0.91, 0.94, 0.96, 0.98, 0.99];
const CLIMB_LEAP_NODES: u64 = 100;
/// Partial builds of `leap`.
const LEAP_NODES: u64 = 300;
/// Tuning bounds spent on a core per test of `Priced::split`: it costs little where it does not help (S12K).
const SPLIT_SHARE: u64 = 80;
/// `Worker::improve`: partial builds per core.
const IMPROVE_NODES: u64 = 60;

/// `quicken`'s last resort: the first build two swaps away that fits the tightened limit. A swapped host keeps its
/// attachments; pairs that differ only in how a slot's leftovers fall are left to the proof.
#[allow(clippy::too_many_arguments)]
fn pair_swap(p: &Prepared, b: &Bounder, legality: &Legality, opts: &Options, at: &[u16], s: &mut Session, price: &dyn Fn(&[u16]) -> f64,
    tuned: &mut dyn FnMut(&Bounder, &[u16], f64, u64) -> Result<Option<Row>, String>, over: &dyn Fn() -> bool) -> Result<Option<(Vec<u16>, Row)>, String> {
    let slots = legality.groups.len();
    let (mut tried, mut fit) = (0u64, 0u64);
    for g in 0..slots {
        for h in g + 1..slots {
            for c in (0..=legality.groups[g].choices.len() as u16).filter(|&c| c != at[g]) {
                for d in (0..=legality.groups[h].choices.len() as u16).filter(|&d| d != at[h]) {
                    if over() {
                        return Ok(None);
                    }
                    let mut next = at.to_vec();
                    (next[g], next[h]) = (c, d);
                    let cost = price(&next);
                    if cost > b.budget || opts.apart.as_ref().is_some_and(|a| !a.reaches(&next)) {
                        continue;
                    }
                    s.assignment.copy_from_slice(&next);
                    s.touch();
                    if !s.possible() {
                        continue;
                    }
                    tried += 1;
                    if !b.node(p, s, cost).feasible {
                        continue;
                    }
                    fit += 1;
                    if let Some(r) = tuned(b, &next, cost, PAIR_BUDGET)? {
                        eprintln!("quick pairs: found after {tried} bounds, {fit} tunings");
                        return Ok(Some((next, r)));
                    }
                }
            }
        }
    }
    eprintln!("quick pairs: none in {tried} bounds, {fit} tunings");
    Ok(None)
}

/// `quicken`: bounds per tuning, and the least relative gain worth a step.
const QUICKEN_BUDGET: u64 = 4_000;
const PAIR_BUDGET: u64 = 4_000;
const QUICKEN_STEP: f64 = 0.004;

pub struct Search<'a> {
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    opts: Options,
}

impl<'a> Search<'a> {
    /// The branch that holds every build.
    pub fn root(legality: &Legality) -> Node {
        let groups = legality.groups.len();
        Node { assign: vec![UNDECIDED; groups].into(), depth: 0, selected_cost: 0.0, loss: 0.0, pinned: false, ties: None, tail: Tail::from_slice(&[0.0; 2]),
            open_costs: Box::default(), deferred: true, ban: Arc::new(vec![0; groups]), elsewhere: 0, room: 0.0 }
    }

    pub fn new(p: &'a Prepared, b: &'a Bounder, legality: &'a Legality, opts: Options) -> Search<'a> {
        Search { p, b, legality, opts }
    }

    /// Move to the next stage: fix its objective from the certified earlier phases and re-test parked nodes.
    fn advance(g: &mut Shared, b: &Bounder, opts: &Options, stats: &mut [PhaseStats; 3], pool: &Pool) -> Option<bool> {
        let parked = std::mem::take(&mut *locked(&pool.parked));
        let rewalk = pool.park_overflow.swap(false, AtomicOrdering::SeqCst);
        match g.stage {
            Stage::Top => {
                // Nodes dropped by a parking overflow were tested against the results of their time. A whole walk
                // under the same Max and first alternate has tested everything against today's.
                if rewalk && g.walk {
                    g.stage = Stage::Done;
                    return None;
                }
                if rewalk {
                    g.walk = true;
                } else {
                    let view = g.view(b);
                    if !parked.iter().any(|n| view.alive(n)) {
                        *locked(&pool.parked) = parked;
                        g.stage = Stage::Done;
                        return None;
                    }
                }
            }
            Stage::Max => {
                let Some(max) = &g.max else {
                    g.stage = Stage::Done;
                    return None;
                };
                if max.score() <= 0.0 || opts.max_only {
                    g.stage = Stage::Done;
                    return None;
                }
                g.threshold = 0.6 * max.score();
                g.stage = Stage::Min;
                // Min incumbent from the archive (best row per price).
                let threshold = g.threshold;
                g.min = g.archive.values().find(|r| r.score() >= threshold).cloned();
            }
            Stage::Min => {
                let (Some(max), Some(min)) = (g.max.clone(), g.min.clone()) else {
                    g.stage = Stage::Done;
                    return None;
                };
                let min = g.archive.values().find(|r| r.score() >= g.threshold).cloned().unwrap_or(min);
                g.min = Some(min.clone());
                if min.config_key == max.config_key && min.tunes_key == max.tunes_key || !(max.score() > min.score()) {
                    g.stage = Stage::Done;
                    return None;
                }
                let slope = (max.score() - min.score()) / (max.cost - min.cost);
                g.line = Some((min.score(), min.cost, slope, max.cost));
                g.stage = Stage::Balanced;
                let rows: Vec<Row> = g.archive.values().cloned().collect();
                for r in rows {
                    g.offer(r);
                }
            }
            _ => {
                g.stage = Stage::Done;
                return None;
            }
        }
        pool.version.fetch_add(1, AtomicOrdering::SeqCst);
        if rewalk {
            // Parking overflowed: the caller restarts this phase from the root.
            return Some(true);
        }
        let view = g.view(b);
        let mut alive = Vec::new();
        let mut keep = Vec::new();
        for n in parked {
            if view.alive(&n) {
                alive.push(n);
            } else if view.later(&n) {
                keep.push(n);
                stats[view.stage_index()].parked += 1;
            }
        }
        // Spread over the heaps, so the first pops do not all meet on one lock.
        let q = pool.queues.len();
        let per = alive.len().div_ceil(q).max(1);
        let mut rest = alive.into_iter();
        for k in 0..q {
            let part: Vec<Node> = rest.by_ref().take(per).collect();
            pool.push(part.into_iter(), &view, k);
        }
        *locked(&pool.parked) = keep;
        Some(false)
    }

    pub fn run(self) -> Result<Outcome, String> {
        let started = Instant::now();
        let deadline = if self.opts.seconds > 0.0 { Some(started + std::time::Duration::from_secs_f64(self.opts.seconds)) } else { None };
        let threads = self.opts.threads.max(1);
        let resume = self.opts.resume.clone();
        let prior_ms = resume.as_ref().map_or(0, |r| r.elapsed_ms);
        let stage_of = |name: &str| match name {
            "max" => Ok(Stage::Max),
            "min" => Ok(Stage::Min),
            "bal" => Ok(Stage::Balanced),
            "top" => Ok(Stage::Top),
            other => Err(format!("checkpoint: unknown phase {other}")),
        };
        let pool = Arc::new(Pool::new(threads, self.opts.open.is_some()));
        let shared = Arc::new(
            Mutex::new(Shared {
                first: self.opts.first,
                stage: match &resume {
                    Some(r) => stage_of(&r.stage)?,
                    None if self.opts.differ.is_some() => Stage::Top,
                    None => Stage::Max,
                },
                archive: resume.as_ref().map_or_else(BTreeMap::new, |r| r.archive.iter().map(|row| (row.cost.to_bits(), row.clone())).collect()),
                max: resume.as_ref().and_then(|r| r.max.clone()),
                threshold: resume.as_ref().and_then(|r| r.threshold).unwrap_or(f64::NAN),
                min: resume.as_ref().and_then(|r| r.min.clone()),
                balanced: resume.as_ref().and_then(|r| r.balanced.clone()),
                balanced_merit: resume.as_ref().and_then(|r| r.balanced_merit).unwrap_or(f64::NEG_INFINITY),
                line: resume.as_ref().and_then(|r| r.line),
                error: None,
                differ: self.opts.differ.clone(),
                apart: self.opts.apart.clone(),
                by_parts: HashMap::new(),
                top: Arc::new([None, None, None]),
                horizon: f64::INFINITY,
                walk: false,
            }),
        );
        if self.opts.differ.is_some() {
            let mut g = locked(&shared);
            for row in resume.iter().flat_map(|r| &r.archive) {
                g.offer(row.clone());
            }
        }
        pool.peak.store(resume.as_ref().map_or(0, |r| r.frontier_peak), AtomicOrdering::Relaxed);
        pool.park_overflow.store(resume.as_ref().is_some_and(|r| r.rewalk), AtomicOrdering::SeqCst);
        let pinned = PinCache::new();
        let view = locked(&shared).view(self.b);
        let no_ban = Arc::new(vec![0; self.legality.groups.len()]);
        let mut workers: Vec<Worker> = (0..threads)
            .map(|id| Worker {
                id,
                p: self.p,
                b: self.b,
                legality: self.legality,
                opts: &self.opts,
                shared: &shared,
                pool: &pool,
                goal_floors: HashMap::new(),
                priced: None,
                climb: None,
                ban: no_ban.clone(),
                no_ban: no_ban.clone(),
                pinned: &pinned,
                s: self.legality.session(),
                tune: TuneStats {
                    deadline,
                    stop: Some(self.opts.stop.clone()),
                    stop_at_bounds: self.opts.stop_after.filter(|&(phase, _)| phase == 3).map(|(_, n)| n),
                    ..TuneStats::default()
                },
                view: view.clone(),
                stats: Default::default(),
                pinned_tunings: 0,
                proposals: 0,
                nodes: 0,
                prof: [0.0; 9],
                symmetry_cuts: 0,
                package_cuts: 0,
                package_leaf_cuts: 0,
                deadline,
                stopped: false,
                view_version: 0,
                rng: 0x9e37_79b9_7f4a_7c15u64 ^ (id as u64 + 1).wrapping_mul(0xbf58_476d_1ce4_e5b9),
                unflushed: 0,
                to_push: Vec::new(),
                to_park: Vec::new(),
                to_defer: Vec::new(),
                to_close: Vec::new(),
                illegal: false,
                deferrals: 0,
                hook_started: started,
                hook_prior_ms: prior_ms,
                hook_last: started,
                hook_prev: (Stage::Done, 0, 0.0),
                hook_calls: 0,
                hook_rows: false,
            })
            .collect();
        let mut proven = [false; 3];
        let mut stats: [PhaseStats; 3] = Default::default();
        let mut prior_nodes = 0;
        match &resume {
            None if self.opts.open.is_some() => {
                let nodes = self.opts.open.as_ref().unwrap();
                let (later, now): (Vec<Node>, Vec<Node>) = nodes.iter().cloned()
                    // A whole layout whose tuning the stop cut short: tuned again within a budget, not to the end.
                    .map(|n| Node { deferred: n.deferred || !n.pinned && n.depth == self.legality.groups.len(), ..n })
                    .partition(|n| n.deferred);
                for (k, part) in now.chunks(now.len().div_ceil(pool.queues.len()).max(1)).enumerate() {
                    pool.push(part.to_vec().into_iter(), &view, k);
                }
                pool.push(later.into_iter(), &view, DEFERRED);
            }
            None => {
                let root = vec![UNDECIDED; self.legality.groups.len()];
                if let Some(n) = workers[0].bound(&root, 0, 0.0) {
                    pool.push(std::iter::once(n), &view, 0);
                }
            }
            Some(r) => {
                proven = r.proven;
                prior_nodes = r.total_nodes;
                for (s, saved) in stats.iter_mut().zip(&r.stats) {
                    *s = PhaseStats { nodes: saved.nodes, layouts: saved.layouts, ms: saved.ms as u128, parked: saved.parked };
                }
                // Bound every saved node again under the restored incumbents, on every worker; this is not counted
                // as search work.
                let mut todo = Vec::with_capacity(r.frontier.len() + r.parked.len());
                for (list, park) in [(&r.frontier, false), (&r.parked, true)] {
                    for text in list {
                        todo.push((prefix_node(text, self.legality)?, park));
                    }
                }
                let chunk = todo.len().div_ceil(threads).max(1);
                fn again(w: &mut Worker, part: &[((Vec<u16>, usize, f64), bool)]) -> Vec<(Node, bool)> {
                    let out = part.iter()
                        .filter_map(|((assign, depth, cost), park)| w.bound(assign, *depth, *cost).map(|b| (b, *park)))
                        .collect();
                    w.nodes = 0;
                    w.unflushed = 0;
                    w.stats = Default::default();
                    w.pinned_tunings = 0;
                    out
                }
                // WebAssembly has no threads: one worker bounds them here.
                let bounded: Vec<Vec<(Node, bool)>> = if threads == 1 { vec![again(&mut workers[0], &todo)] } else { std::thread::scope(|scope| {
                    let jobs: Vec<_> = workers.iter_mut().zip(todo.chunks(chunk)).map(|(w, part)| scope.spawn(move || again(w, part))).collect();
                    // A lost part would be missing from the proof.
                    jobs.into_iter().map(|j| j.join().expect("bounding the saved nodes")).collect()
                }) };
                let q = pool.queues.len();
                for (k, part) in bounded.into_iter().enumerate() {
                    let (parked, open): (Vec<(Node, bool)>, Vec<(Node, bool)>) = part.into_iter().partition(|(_, park)| *park);
                    locked(&pool.parked).extend(parked.into_iter().map(|(b, _)| b));
                    pool.push(open.into_iter().map(|(b, _)| b).collect::<Vec<_>>().into_iter(), &view, k % q);
                }
            }
        }
        // Progress lines on stdout from their own thread, so a long tuning or dive never delays them.
        let finished = Arc::new(AtomicBool::new(false));
        let reporter = (self.opts.progress_every > 0.0).then(|| {
            let (shared, pool, finished, every) = (shared.clone(), pool.clone(), finished.clone(), self.opts.progress_every);
            std::thread::spawn(move || {
                let mut prev = (Stage::Done, 0, 0.0);
                let mut next = every;
                while !finished.load(AtomicOrdering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                    let elapsed = prior_ms as f64 / 1e3 + started.elapsed().as_secs_f64();
                    if elapsed - prior_ms as f64 / 1e3 < next {
                        continue;
                    }
                    next += every;
                    let line = progress_line(&locked(&shared), &pool, elapsed, false, &mut prev);
                    println!("{line}");
                    if crate::why::on() {
                        eprintln!("{}", crate::why::report());
                    }
                }
            })
        });
        let mut done_prev = (Stage::Done, 0, 0.0);
        let mut max_lower = f64::NEG_INFINITY;
        let mut interrupted = false;
        let mut open_bound = [None; 3];
        let mut failure = None;
        let mut advanced = false;
        loop {
            let stage_started = Instant::now();
            let stage = locked(&shared).stage;
            if advanced && stage == Stage::Balanced && self.opts.propose {
                workers[0].climb_balanced();
            }
            if workers.len() == 1 {
                workers[0].work();
            } else {
                std::thread::scope(|scope| {
                    for w in workers.iter_mut() {
                        scope.spawn(move || w.work());
                    }
                });
            }
            let mut g = locked(&shared);
            if let Some(e) = g.error.take() {
                failure = Some(e);
                break;
            }
            let index = match stage {
                Stage::Max | Stage::Top => 0,
                Stage::Min => 1,
                _ => 2,
            };
            stats[index].ms += stage_started.elapsed().as_millis();
            let done = !pool.stopped.load(AtomicOrdering::SeqCst) && pool.queued.load(AtomicOrdering::SeqCst) == 0;
            if index == 0 {
                max_lower = if done {
                    g.max.as_ref().map_or(f64::INFINITY, |m| m.loss)
                } else {
                    let mut lowest = f64::INFINITY;
                    pool.for_each_open(|n| lowest = lowest.min(n.loss));
                    lowest.min(g.max.as_ref().map_or(f64::INFINITY, |m| m.loss))
                };
            }
            if !done {
                interrupted = true;
                open_bound[index] = phase_gap(&g, &pool).1;
                if stage == Stage::Top {
                    (proven, open_bound) = top_state(&g, &pool, self.b);
                }
                break;
            }
            proven[index] = stage != Stage::Top;
            if self.opts.progress_every > 0.0 {
                let elapsed = prior_ms as f64 / 1e3 + started.elapsed().as_secs_f64();
                println!("{}", progress_line(&g, &pool, elapsed, true, &mut done_prev));
            }
            match Self::advance(&mut g, self.b, &self.opts, &mut stats, &pool) {
                None => {
                    if stage == Stage::Top {
                        proven = [true; 3];
                    }
                    break;
                }
                Some(rewalk) => {
                    let view = g.view(self.b);
                    drop(g);
                    if rewalk {
                        // Parking overflowed in the phase that just ended: this phase starts from the root.
                        let root = vec![UNDECIDED; self.legality.groups.len()];
                        workers[0].view = view.clone();
                        if let Some(n) = workers[0].bound(&root, 0, 0.0) {
                            if view.alive(&n) {
                                pool.push(std::iter::once(n), &view, 0);
                            } else if view.later(&n) {
                                locked(&pool.parked).push(n);
                            }
                        }
                    }
                }
            }
            pool.phase_nodes.store(0, AtomicOrdering::Relaxed);
            advanced = true;
        }
        finished.store(true, AtomicOrdering::Relaxed);
        if let Some(h) = reporter {
            let _ = h.join();
        }
        if let Some(e) = failure {
            return Err(e);
        }
        let mut out = {
            let g = locked(&shared);
            // The final picks, from the archive (best row per price), as `categories` selects them. An interrupted
            // Max still yields Min and Balanced picks from its incumbent (Best found).
            let (max, min, balanced) = picks(&g, self.opts.max_only);
            if proven[0] {
                max_lower = max.as_ref().map_or(f64::INFINITY, |m| m.loss);
            }
            if min.is_none() && proven[0] {
                // No Min/Balanced upgrade: those phases are settled by Max alone.
                proven[1] = proven[1] || g.stage == Stage::Done;
                proven[2] = proven[2] || g.stage == Stage::Done;
            }
            if balanced.is_none() && proven[1] && g.stage == Stage::Done {
                proven[2] = true;
            }
            Outcome {
                max,
                min,
                balanced,
                proven,
                max_lower,
                stats,
                total_nodes: prior_nodes,
                symmetry_cuts: 0,
                package_cuts: 0,
                package_leaf_cuts: 0,
                tune_leaves: 0,
                tune_bounds: 0,
                pinned_tunings: 0,
                proposals: 0,
                deferrals: 0,
                frontier_peak: pool.peak.load(AtomicOrdering::Relaxed),
                elapsed_ms: prior_ms as u128 + started.elapsed().as_millis(),
                interrupted,
                open_bound,
                open_nodes: pool.queued.load(AtomicOrdering::Relaxed),
                parked_nodes: locked(&pool.parked).len(),
                saved: None,
                branches: Default::default(),
            }
        };
        let mut prof = [0.0; 9];
        for w in &workers {
            for i in 0..3 {
                out.stats[i].nodes += w.stats[i].nodes;
                out.stats[i].layouts += w.stats[i].layouts;
                out.stats[i].parked += w.stats[i].parked;
            }
            out.total_nodes += w.nodes;
            out.symmetry_cuts += w.symmetry_cuts;
            out.package_cuts += w.package_cuts;
            out.package_leaf_cuts += w.package_leaf_cuts;
            out.tune_leaves += w.tune.leaves;
            out.tune_bounds += w.tune.bounds;
            out.pinned_tunings += w.pinned_tunings;
            out.proposals += w.proposals;
            out.deferrals += w.deferrals;
            for (p, q) in prof.iter_mut().zip(w.prof) {
                *p += q;
            }
        }
        if self.opts.open.is_some() {
            pool.for_each_open(|n| out.branches.0.push(n.clone()));
            out.branches.1 = std::mem::take(&mut *locked(&pool.closed));
            // The queue's keys are rooms, not losses.
            out.open_bound = [None; 3];
        }
        if interrupted {
            let g = locked(&shared);
            let mut frontier = Vec::new();
            pool.for_each_open(|n| frontier.push(prefix_text(n)));
            out.saved = Some(Saved {
                stage: stage_name(g.stage).into(),
                max: g.max.clone(),
                min: g.min.clone(),
                balanced: g.balanced.clone(),
                threshold: g.threshold.is_finite().then_some(g.threshold),
                line: g.line,
                balanced_merit: g.balanced_merit.is_finite().then_some(g.balanced_merit),
                archive: g.archive.values().chain(g.by_parts.values()).cloned().collect(),
                proven: out.proven,
                stats: std::array::from_fn(|i| SavedStats {
                    nodes: out.stats[i].nodes,
                    layouts: out.stats[i].layouts,
                    ms: out.stats[i].ms as u64,
                    parked: out.stats[i].parked,
                }),
                frontier,
                parked: locked(&pool.parked).iter().map(prefix_text).collect(),
                rewalk: pool.park_overflow.load(AtomicOrdering::SeqCst),
                elapsed_ms: out.elapsed_ms as u64,
                total_nodes: out.total_nodes,
                frontier_peak: out.frontier_peak,
            });
        }
        if crate::why::on() {
            eprintln!("{}", crate::why::report());
        }
        if std::env::var_os("ACCEL_PROFILE").is_some() {
            eprintln!("profile s (summed over workers): node bounds {:.1}, pinned tunings {:.1}, tie bounds {:.1}, leaf tunings {:.1}, frontier pop {:.1}, flush {:.1}, idle {:.1}, legality {:.1}, priced bound {:.1}; frontier pushes {}",
                prof[0], prof[1], prof[2], prof[3], prof[4], prof[5], prof[6], prof[7], prof[8], pool.seq.load(AtomicOrdering::Relaxed));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(loss: f64, cost: f64, key: &str) -> Row {
        Row { loss, tail: Tail::one(-loss), cost, config: vec![], tunes: Default::default(), config_key: key.into(), tunes_key: String::new() }
    }

    /// A Max-only solve (Custom with a stock value <= 0, Warfare) returns no Min or Balanced row, even when the archive
    /// holds a row that clears Min's threshold on the raw key's `100 - loss` score.
    #[test]
    fn max_only_picks_no_min_or_balanced() {
        let max = row(-5.0, 10.0, "max");
        let mut archive = BTreeMap::new();
        archive.insert(0, row(0.0, 0.0, "stock"));
        archive.insert(10, max.clone());
        let g = Shared { first: false, stage: Stage::Done, archive, max: Some(max), threshold: f64::NEG_INFINITY, min: None, balanced: None,
            balanced_merit: f64::NEG_INFINITY, line: None, error: None, differ: None, apart: None, by_parts: HashMap::new(),
            top: Arc::new([None, None, None]), horizon: f64::INFINITY, walk: false };
        let (mx, mn, bal) = picks(&g, true);
        assert!(mx.is_some() && mn.is_none() && bal.is_none());
        let (_, mn, _) = picks(&g, false);
        assert!(mn.is_some(), "without max_only the stock row is Min");
    }

    /// A walk from the root in which Max's parts change and change back dropped nodes against the parts in between,
    /// so it is not a whole walk under one Max.
    #[test]
    fn a_walk_ends_when_max_changes_parts_and_back() {
        let slots = ["x", "y", "z"];
        let differ = Differ {
            parts: (0..3).map(|f| vec![None, Some((f, 2 * f)), Some((f, 2 * f + 1))]).collect(),
            touches: vec![1, 2, 4],
            paths: slots.iter().enumerate().map(|(i, s)| (s.to_string(), i)).collect(),
            items: vec![HashMap::from([("a".into(), 1), ("b".into(), 2)]); 3],
        };
        let build = |loss: f64, item: &str| Row { config: slots.iter().map(|s| (s.to_string(), item.to_string())).collect(), ..row(loss, 1.0, item) };
        let mut g = Shared { first: false, stage: Stage::Top, archive: BTreeMap::new(), max: None, threshold: f64::NEG_INFINITY, min: None, balanced: None,
            balanced_merit: f64::NEG_INFINITY, line: None, error: None, differ: Some(Arc::new(differ)), apart: None, by_parts: HashMap::new(),
            top: Arc::new([None, None, None]), horizon: f64::INFINITY, walk: false };
        g.offer(build(10.0, "a"));
        g.offer(build(11.0, "b"));
        g.walk = true;
        g.offer(build(9.5, "a"));
        assert!(g.walk, "a better Max with the same parts keeps the walk");
        g.offer(build(9.0, "b"));
        g.offer(build(8.0, "a"));
        assert!(!g.walk, "the walk saw two different Max builds");
    }
}
