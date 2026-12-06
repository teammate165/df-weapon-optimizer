//! The shared search (spec §5.2, §5.3): one frontier of partial assignments, each bounded once, tested against
//! Maximum, Minimum Acceptable and Balanced. A node is dropped only when every phase can drop it. Nodes that
//! only a later phase still needs are parked with their stored bounds and re-tested once that phase's
//! objective is fixed (Max's certified score fixes Min's threshold; Max and Min fix Balanced's endpoint line).
//! Workers expand the frontier best-first by the current phase's bound and dive depth-first below `dive_depth`.
//!
//! Parallelism (spec §7): one worker per logical CPU (`Options::threads`) shares the frontier, the parked nodes,
//! the row archive and the phase's incumbents (`Shared`, one mutex), and the pinned-loss cache. A worker prunes
//! with a copy of the incumbents (`View`) refreshed whenever it takes the lock; incumbents only improve within a
//! phase, so a stale copy prunes less, never wrongly. A phase ends when the frontier is empty and no worker holds
//! a node; phase transitions run on one thread. Every phase is an exact search under a total order
//! (`compare_rows`), so the certificates do not depend on the order nodes are explored in, nor on the number of
//! workers; node counts do.
//!
//! Categories and ties follow today's rules (`tools/exact_ordinary.mjs` `categories`, `exact_ordinary_phase.mjs`):
//! - Max: smallest loss, then handling, then price, then canonical keys.
//! - Min: cheapest price with score ≥ 0.6 × Max's score; at that price the strongest row.
//! - Balanced: price strictly between Min's and Max's, score above Min's, largest endpoint-line merit
//!   `score − minScore − slope·(price − minPrice)`; ties to the stronger row.
//!
//! Pruning is tie-safe: a node is dropped for a phase only when its bound is strictly worse than the
//! incumbent (an equal bound may still win a tie).
//!
//! Interruption (spec §8): the deadline or the shared stop flag (stop or pause command, Ctrl+C) makes every
//! worker hand its unfinished nodes back to the frontier: a dive pushes its remaining children, a leaf whose
//! tuning was cut short is pushed back whole, and a pinned tuning cut short is neither cached nor used (the node
//! keeps its plain bound). The frontier plus the parked nodes then cover every completion not yet decided, so
//! the state can be saved (`Saved`) and resumed into the same certificates as an uninterrupted run.
use crate::bound::{Bits, Bounder, Contrib, NodeBound};
use crate::legal::{Legality, Session, UNDECIDED};
use crate::scorer::Prepared;
use crate::tune::{best_tuning, compare_rows, loss_ties, Row, Ties, TuneStats};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BinaryHeap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

/// A pinned core's exact loss.
#[derive(Clone)]
enum Pin {
    /// The loss, and the loss-optimal tunings of the core's loss controls when at most `TIE_CAP`.
    Exact(f64, Option<std::sync::Arc<Ties>>),
    /// The decided purchases cannot be scored (cannot fire): neither can any completion.
    Unscorable,
    /// Pinning failed for another reason: keep the plain bound.
    Failed,
    /// Every completion's loss is strictly above this value (a tuning with a cutoff found nothing at or below it).
    Above(f64),
}

/// The pinned-loss cache, shared by every worker: sharded by core, and a core whose tuning is running is marked
/// busy, so another worker that reaches the same core waits for that result instead of tuning it again (spec §10
/// item 6, "pinned tunings"). A busy entry keeps the value it replaced, restored if the tuning is cut short.
struct PinCache {
    shards: Vec<(Mutex<HashMap<Vec<usize>, PinSlot>>, Condvar)>,
}

enum PinSlot {
    Busy(Option<Pin>),
    Done(Pin),
}

/// What `PinCache::claim` found: a usable value, or the caller now owns the core's tuning.
enum Claim {
    Hit(Pin),
    Mine,
}

const PIN_SHARDS: usize = 64;

impl PinCache {
    fn new() -> PinCache {
        PinCache { shards: (0..PIN_SHARDS).map(|_| (Mutex::new(HashMap::new()), Condvar::new())).collect() }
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
                Some(PinSlot::Done(v)) if reuse(v) => return Claim::Hit(v.clone()),
                Some(PinSlot::Busy(_)) => {
                    map = cv.wait(map).unwrap_or_else(|e| e.into_inner());
                }
                Some(slot) => {
                    let PinSlot::Done(old) = std::mem::replace(slot, PinSlot::Busy(None)) else { unreachable!() };
                    *slot = PinSlot::Busy(Some(old));
                    return Claim::Mine;
                }
                None => {
                    map.insert(core.to_vec(), PinSlot::Busy(None));
                    return Claim::Mine;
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Stage {
    Max,
    Min,
    Balanced,
    Done,
}

#[derive(Clone, Debug)]
struct Node {
    assign: Box<[u16]>,
    depth: usize,
    selected_cost: f64,
    loss: f64,
    /// The loss is exact for every completion (not just a lower bound).
    pinned: bool,
    /// For a pinned node: the core's loss-optimal tunings, when few enough to list.
    ties: Option<std::sync::Arc<Ties>>,
    handling: f64,
    open_costs: Box<[u64]>,
}

impl Node {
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
    pub elapsed_ms: u64,
    pub total_nodes: u64,
    pub frontier_peak: usize,
}

fn stage_name(stage: Stage) -> &'static str {
    match stage {
        Stage::Max => "max",
        Stage::Min => "min",
        Stage::Balanced => "bal",
        Stage::Done => "done",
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
    /// Test hook (`--stop-after <phase>:<nodes>`): set the stop flag once this phase (0 Max, 1 Min, 2 Balanced)
    /// has bounded this many nodes, so tests interrupt each phase at a reproducible point.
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
}

/// The incumbents a worker prunes with (see the module comment).
#[derive(Clone)]
struct View {
    stage: Stage,
    /// Max incumbent: (loss, handling, score).
    max: Option<(f64, f64, f64)>,
    /// Max's price (NaN before a Max row exists).
    max_cost: f64,
    threshold: f64,
    /// Min incumbent: (cost, loss, handling).
    min: Option<(f64, f64, f64)>,
    line: Option<(f64, f64, f64, f64)>, // (min score, min cost, slope, max cost)
    balanced_merit: f64,
    exact_levels: bool,
    step: f64,
}

impl View {
    fn stage_index(&self) -> usize {
        match self.stage {
            Stage::Max => 0,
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
    fn loss_cutoff(&self, selected_cost: f64) -> Option<f64> {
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
                Stage::Done => false,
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

    fn max_alive(&self, n: &Node) -> bool {
        self.max.is_none_or(|m| n.loss < m.0 || n.loss == m.0 && (!n.pinned || n.handling <= m.1))
    }

    fn min_alive(&self, n: &Node) -> bool {
        if !(n.score_ub() >= self.threshold) {
            return false;
        }
        let Some(c) = self.cost_lb(n, None, None) else { return false };
        match self.min {
            None => true,
            Some((cost, loss, handling)) => {
                // At an equal price only a stronger row can win; with quantized levels an equal bound may hide a
                // cheaper true price, so it stays alive.
                c < cost || (c == cost && (!self.exact_levels || n.loss < loss || n.loss == loss && (!n.pinned || n.handling <= handling)))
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

    fn balanced_alive(&self, n: &Node) -> bool {
        self.balanced_bound(n).is_some_and(|m| m >= self.balanced_merit)
    }

    fn alive(&self, n: &Node) -> bool {
        match self.stage {
            Stage::Max => self.max_alive(n),
            Stage::Min => self.min_alive(n),
            Stage::Balanced => self.balanced_alive(n),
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
            _ => false,
        }
    }

    fn keys(&self, n: &Node) -> (f64, f64) {
        match self.stage {
            Stage::Max => (n.loss, n.handling),
            Stage::Min => (self.cost_lb(n, None, None).unwrap_or(f64::INFINITY), n.loss),
            _ => (-self.balanced_bound(n).unwrap_or(f64::NEG_INFINITY), n.loss),
        }
    }
}

/// The phase state every worker shares.
struct Shared {
    stage: Stage,
    archive: BTreeMap<u64, Row>,
    max: Option<Row>,
    /// Min's threshold (score) once Max is certified.
    threshold: f64,
    min: Option<Row>,
    balanced: Option<Row>,
    balanced_merit: f64,
    line: Option<(f64, f64, f64, f64)>,
    heap: BinaryHeap<Entry>,
    parked: Vec<Node>,
    seq: u64,
    frontier_peak: usize,
    /// Workers holding a popped node.
    active: usize,
    /// Workers blocked on the condition variable (waiting for nodes).
    waiting: usize,
    /// Per worker: the frontier key of the node it holds (infinity when none), so the phase bound covers held
    /// nodes too.
    held: Vec<f64>,
    /// Nodes bounded in the current phase, as workers flush them.
    phase_nodes: u64,
    stopped: bool,
    error: Option<String>,
}

impl Shared {
    fn view(&self, b: &Bounder) -> View {
        View {
            stage: self.stage,
            max: self.max.as_ref().map(|m| (m.loss, m.handling, m.score())),
            max_cost: self.max.as_ref().map_or(f64::NAN, |m| m.cost),
            threshold: self.threshold,
            min: self.min.as_ref().map(|m| (m.cost, m.loss, m.handling)),
            line: self.line,
            balanced_merit: self.balanced_merit,
            exact_levels: b.levels.exact,
            step: b.levels.step,
        }
    }

    fn push(&mut self, n: Node, view: &View) {
        let (k1, k2) = view.keys(&n);
        self.seq += 1;
        self.heap.push(Entry { k1, k2, seq: self.seq, node: n });
        self.frontier_peak = self.frontier_peak.max(self.heap.len());
    }

    fn merit(&self, score: f64, cost: f64) -> f64 {
        let (min_score, min_cost, slope, _) = self.line.unwrap();
        score - min_score - slope * (cost - min_cost)
    }

    fn offer(&mut self, row: Row) {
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
            Stage::Done => {}
        }
    }
}

/// One worker's own state: its legality session, tuning state, counters and buffers.
struct Worker<'a> {
    id: usize,
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    opts: &'a Options,
    shared: &'a (Mutex<Shared>, Condvar),
    pinned: &'a PinCache,
    s: Session<'a>,
    tune: TuneStats,
    view: View,
    stats: [PhaseStats; 3],
    pinned_tunings: u64,
    nodes: u64,
    /// Seconds in node bounds, pinned tunings, tie bounds, leaf tunings (diagnostic, ACCEL_PROFILE).
    prof: [f64; 4],
    symmetry_cuts: u64,
    package_cuts: u64,
    package_leaf_cuts: u64,
    deadline: Option<Instant>,
    stopped: bool,
    /// Nodes bounded since the last flush (added to `Shared::phase_nodes`).
    unflushed: u64,
    /// Nodes to push and to park, flushed under the lock.
    to_push: Vec<Node>,
    to_park: Vec<Node>,
}

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl<'a> Worker<'a> {
    // ---- bounds ----

    fn bound(&mut self, assign: &[u16], depth: usize, selected_cost: f64) -> Option<Node> {
        self.nodes += 1;
        self.unflushed += 1;
        self.stats[self.view.stage_index()].nodes += 1;
        self.s.assignment.copy_from_slice(assign);
        self.s.touch();
        if !self.s.possible() {
            return None;
        }
        let t_node = std::time::Instant::now();
        let nb: NodeBound = self.b.node(self.p, &mut self.s, selected_cost);
        self.prof[0] += t_node.elapsed().as_secs_f64();
        if !nb.feasible {
            return None;
        }
        let mut loss = nb.loss;
        let mut handling = nb.handling;
        let mut pinned = false;
        let mut ties = None;
        if let Some(core) = nb.core {
            // Every completion shares this loss: the best tuning of the decided purchases gives it exactly.
            // A cached "above c" still decides the node when c is at least this phase's cutoff.
            let cutoff = self.view.loss_cutoff(selected_cost);
            let reuse = |v: &Pin| match v {
                Pin::Above(c) => cutoff.is_some_and(|k| *c >= k),
                _ => true,
            };
            let t_pin = std::time::Instant::now();
            let exact = match self.pinned.claim(&core, reuse) {
                Claim::Hit(v) => v,
                Claim::Mine => {
                    let v = self.pinned_loss(assign);
                    if self.tune.stopped {
                        // Cut short by a stop: its result is not exact. Keep the plain bound, cache nothing.
                        self.pinned.finish(&core, None);
                        Pin::Failed
                    } else {
                        self.pinned.finish(&core, Some(v.clone()));
                        v
                    }
                }
            };
            self.prof[1] += t_pin.elapsed().as_secs_f64();
            match exact {
                Pin::Unscorable => return None,
                Pin::Failed => {}
                Pin::Above(c) => loss = loss.max(next_up(c)),
                Pin::Exact(v, t) => {
                    loss = v;
                    pinned = true;
                    if let Some(t) = t {
                        // Only loss-optimal tunings can be best: the handling bound under each, fixed.
                        let mut h = f64::INFINITY;
                        for tie in t.iter() {
                            let mut ov: HashMap<usize, Contrib> = HashMap::new();
                            let mut per: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
                            for &(n, c, k) in tie {
                                per.entry(n).or_default().push((c, k));
                            }
                            for (n, fixed) in per {
                                ov.insert(n, self.b.with_controls(n, &fixed));
                            }
                            let t_tie = std::time::Instant::now();
                            let tb = self.b.node_with(self.p, &mut self.s, selected_cost, &ov);
                            self.prof[2] += t_tie.elapsed().as_secs_f64();
                            if tb.feasible {
                                h = h.min(tb.handling);
                            }
                        }
                        if h.is_finite() {
                            handling = handling.max(h);
                        }
                        ties = Some(t);
                    }
                }
            }
        }
        Some(Node {
            assign: assign.into(),
            depth,
            selected_cost,
            pinned,
            ties,
            loss,
            handling,
            open_costs: nb.costs.0.into_boxed_slice(),
        })
    }

    fn config_of(&self, assign: &[u16]) -> Vec<(String, String)> {
        config_from(self.legality, assign)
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
        let cutoff = self.view.loss_cutoff(cost);
        self.tune.cutoff = cutoff;
        self.tune.cut = false;
        let tuned = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, None);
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
                for (loss, combo) in self.tune.ties.drain(..) {
                    if loss == r.loss && !ties.contains(&combo) {
                        ties.push(combo);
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
                Pin::Exact(r.loss, ties.map(std::sync::Arc::new))
            }
        }
    }

    // ---- rows ----

    fn offer(&mut self, row: Row) {
        let mut g = locked(&self.shared.0);
        g.offer(row);
        self.view = g.view(self.b);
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
        let tuned = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, n.ties.as_deref())?;
        self.prof[3] += t_leaf.elapsed().as_secs_f64();
        if self.tune.stopped {
            // The tuning was cut short: the layout stays open (its partial row, a real build, may still be offered).
            self.to_push.push(n.clone());
        }
        if let Some(row) = tuned {
            if std::env::var_os("ACCEL_LEAF_TRACE").is_some() {
                eprintln!("leaf lb {} pinned {} exact {} {} {} {}", n.loss, n.pinned, row.loss, row.handling, row.cost, row.config_key);
            }
            self.offer(row);
        }
        Ok(())
    }

    // ---- expansion ----

    fn children(&mut self, n: &Node) -> Vec<Node> {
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
        for c in 0..=choices {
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
            if let Some(child) = self.bound(&assign, d + 1, selected) {
                out.push(child);
            }
        }
        out
    }

    /// Every legal completion of groups d..end within the budget, each bounded once as one composite choice.
    fn composite(&mut self, assign: &mut Vec<u16>, d: usize, end: usize, selected: f64, out: &mut Vec<Node>) {
        if d == end {
            if let Some(child) = self.bound(assign, end, selected) {
                out.push(child);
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
            if self.s.possible() {
                self.composite(assign, d + 1, end, next, out);
            }
        }
        assign[d] = UNDECIDED;
    }

    /// Keep a node for this phase (frontier) or a later one (parked), or drop it.
    fn settle(&mut self, n: Node) {
        if self.view.alive(&n) {
            self.to_push.push(n);
        } else if self.view.later(&n) {
            self.to_park.push(n);
            self.stats[self.view.stage_index()].parked += 1;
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
        false
    }

    fn dive(&mut self, n: Node) -> Result<(), String> {
        if self.time_up() {
            self.to_push.push(n);
            return Ok(());
        }
        if !self.view.alive(&n) {
            if self.view.later(&n) {
                self.to_park.push(n);
                self.stats[self.view.stage_index()].parked += 1;
            }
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
        for k in kids {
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
        if !self.view.alive(&node) {
            if self.view.later(&node) {
                self.to_park.push(node);
                self.stats[self.view.stage_index()].parked += 1;
            }
            return Ok(());
        }
        if node.depth >= self.opts.dive_depth || node.depth == self.legality.groups.len() {
            return self.dive(node);
        }
        for k in self.children(&node) {
            self.settle(k);
        }
        Ok(())
    }

    /// Hand the buffered nodes to the frontier and the parked list; returns how many were pushed to the frontier.
    fn flush(&mut self, g: &mut Shared) -> usize {
        g.phase_nodes += self.unflushed;
        self.unflushed = 0;
        if self.opts.stop_after.is_some_and(|(phase, nodes)| self.view.stage_index() == phase && g.stage == self.view.stage && g.phase_nodes >= nodes) {
            self.opts.stop.store(true, AtomicOrdering::SeqCst);
        }
        let pushed = self.to_push.len();
        for n in self.to_push.drain(..) {
            g.push(n, &self.view);
        }
        g.parked.append(&mut self.to_park);
        pushed
    }

    /// Work on the shared frontier until the phase's frontier is empty with no node held, or the search stops.
    fn work(&mut self) {
        let (lock, cv) = self.shared;
        let mut g = locked(lock);
        loop {
            if g.stopped {
                break;
            }
            let Some(entry) = g.heap.pop() else {
                if g.active == 0 {
                    cv.notify_all();
                    break;
                }
                g.waiting += 1;
                g = cv.wait(g).unwrap_or_else(|e| e.into_inner());
                g.waiting -= 1;
                continue;
            };
            g.active += 1;
            if g.waiting > 0 && !g.heap.is_empty() {
                // Chain wake: nodes remain, so another waiter can start too.
                cv.notify_one();
            }
            g.held[self.id] = entry.k1;
            self.view = g.view(self.b);
            drop(g);
            let result = self.process(entry.node);
            g = locked(lock);
            let pushed = self.flush(&mut g);
            g.active -= 1;
            g.held[self.id] = f64::INFINITY;
            if let Err(e) = result {
                g.error.get_or_insert(e);
                self.stopped = true;
            }
            if self.stopped {
                g.stopped = true;
            }
            // Wake a waiting worker per pushed node, or every waiter when the phase may be over (nothing open and
            // nothing held) or the search stops; this worker loops back to pop a node itself.
            if g.waiting > 0 {
                if g.stopped || g.active == 0 && g.heap.is_empty() || pushed > g.waiting {
                    cv.notify_all();
                } else {
                    for _ in 1..pushed {
                        cv.notify_one();
                    }
                }
            }
        }
    }
}

/// The current phase's objective: its incumbent, the bound over the open and held nodes (never past the
/// incumbent), and the gap between them (0 when the phase is proven). Max: loss (lower bound), Min: price (lower
/// bound), Balanced: endpoint-line merit (upper bound).
fn phase_gap(g: &Shared) -> (Option<f64>, Option<f64>, Option<f64>) {
    let key = g.heap.peek().map_or(f64::INFINITY, |e| e.k1).min(g.held.iter().copied().fold(f64::INFINITY, f64::min));
    let open = key.is_finite().then_some(key);
    match g.stage {
        Stage::Max | Stage::Min => {
            let inc = if g.stage == Stage::Max { g.max.as_ref().map(|r| r.loss) } else { g.min.as_ref().map(|r| r.cost) };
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

/// One compact progress line (spec §8, about 200 bytes), keys in this order:
/// `t` seconds since the search started (resumed runs continue the count), `ph` max | min | bal,
/// `inc` the phase's incumbent and `lb` (Max loss, Min price) or `ub` (Balanced merit) its bound over the open
/// nodes, `gap` their distance (0 = proven), `n` nodes bounded in this phase, `nps` nodes per second since the
/// previous line, `fr` frontier size, `pk` parked nodes, `act` workers holding a node, `done` 1 when the phase
/// just finished. `prev` carries (phase, nodes, seconds) between lines.
fn progress_line(g: &Shared, elapsed: f64, done: bool, prev: &mut (Stage, u64, f64)) -> String {
    let (inc, bound, gap) = phase_gap(g);
    let n = g.phase_nodes;
    let nps = if prev.0 == g.stage && elapsed > prev.2 && n >= prev.1 { Some(((n - prev.1) as f64 / (elapsed - prev.2)).round()) } else { None };
    *prev = (g.stage, n, elapsed);
    let bound_key = if g.stage == Stage::Balanced { "ub" } else { "lb" };
    format!(
        "{{\"t\":{elapsed:.1},\"ph\":\"{}\",\"inc\":{},\"{bound_key}\":{},\"gap\":{},\"n\":{n},\"nps\":{},\"fr\":{},\"pk\":{},\"act\":{}{}}}",
        stage_name(g.stage),
        num(inc),
        num(bound),
        num(gap.map(|x| x.max(0.0))),
        nps.map_or("null".into(), |v| format!("{v}")),
        g.heap.len(),
        g.parked.len(),
        g.active,
        if done { ",\"done\":1" } else { "" }
    )
}

pub struct Search<'a> {
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    opts: Options,
}

impl<'a> Search<'a> {
    pub fn new(p: &'a Prepared, b: &'a Bounder, legality: &'a Legality, opts: Options) -> Search<'a> {
        Search { p, b, legality, opts }
    }

    /// Move to the next stage: fix its objective from the certified earlier phases and re-test parked nodes.
    fn advance(g: &mut Shared, b: &Bounder, opts: &Options, stats: &mut [PhaseStats; 3]) -> bool {
        let parked = std::mem::take(&mut g.parked);
        match g.stage {
            Stage::Max => {
                let Some(max) = &g.max else {
                    g.stage = Stage::Done;
                    return false;
                };
                if max.score() <= 0.0 || opts.max_only {
                    g.stage = Stage::Done;
                    return false;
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
                    return false;
                };
                let min = g.archive.values().find(|r| r.score() >= g.threshold).cloned().unwrap_or(min);
                g.min = Some(min.clone());
                if min.config_key == max.config_key && min.tunes_key == max.tunes_key || !(max.score() > min.score()) {
                    g.stage = Stage::Done;
                    return false;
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
                return false;
            }
        }
        let view = g.view(b);
        for n in parked {
            if view.alive(&n) {
                g.push(n, &view);
            } else if view.later(&n) {
                g.parked.push(n);
                stats[view.stage_index()].parked += 1;
            }
        }
        true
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
            other => Err(format!("checkpoint: unknown phase {other}")),
        };
        let shared = Arc::new((
            Mutex::new(Shared {
                stage: match &resume {
                    Some(r) => stage_of(&r.stage)?,
                    None => Stage::Max,
                },
                archive: resume.as_ref().map_or_else(BTreeMap::new, |r| r.archive.iter().map(|row| (row.cost.to_bits(), row.clone())).collect()),
                max: resume.as_ref().and_then(|r| r.max.clone()),
                threshold: resume.as_ref().and_then(|r| r.threshold).unwrap_or(f64::NAN),
                min: resume.as_ref().and_then(|r| r.min.clone()),
                balanced: resume.as_ref().and_then(|r| r.balanced.clone()),
                balanced_merit: resume.as_ref().and_then(|r| r.balanced_merit).unwrap_or(f64::NEG_INFINITY),
                line: resume.as_ref().and_then(|r| r.line),
                heap: BinaryHeap::new(),
                parked: Vec::new(),
                seq: 0,
                frontier_peak: resume.as_ref().map_or(0, |r| r.frontier_peak),
                active: 0,
                waiting: 0,
                held: vec![f64::INFINITY; threads],
                phase_nodes: 0,
                stopped: false,
                error: None,
            }),
            Condvar::new(),
        ));
        let pinned = PinCache::new();
        let view = locked(&shared.0).view(self.b);
        let mut workers: Vec<Worker> = (0..threads)
            .map(|id| Worker {
                id,
                p: self.p,
                b: self.b,
                legality: self.legality,
                opts: &self.opts,
                shared: &shared,
                pinned: &pinned,
                s: self.legality.session(),
                tune: TuneStats { deadline, stop: Some(self.opts.stop.clone()), ..TuneStats::default() },
                view: view.clone(),
                stats: Default::default(),
                pinned_tunings: 0,
                nodes: 0,
                prof: [0.0; 4],
                symmetry_cuts: 0,
                package_cuts: 0,
                package_leaf_cuts: 0,
                deadline,
                stopped: false,
                unflushed: 0,
                to_push: Vec::new(),
                to_park: Vec::new(),
            })
            .collect();
        let mut proven = [false; 3];
        let mut stats: [PhaseStats; 3] = Default::default();
        let mut prior_nodes = 0;
        match &resume {
            None => {
                let root = vec![UNDECIDED; self.legality.groups.len()];
                if let Some(n) = workers[0].bound(&root, 0, 0.0) {
                    locked(&shared.0).push(n, &view);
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
                let bounded: Vec<Vec<(Node, bool)>> = std::thread::scope(|scope| {
                    let jobs: Vec<_> = workers.iter_mut().zip(todo.chunks(chunk)).map(|(w, part)| {
                        scope.spawn(move || {
                            let out: Vec<(Node, bool)> = part.iter()
                                .filter_map(|((assign, depth, cost), park)| w.bound(assign, *depth, *cost).map(|b| (b, *park)))
                                .collect();
                            w.nodes = 0;
                            w.unflushed = 0;
                            w.stats = Default::default();
                            w.pinned_tunings = 0;
                            out
                        })
                    }).collect();
                    jobs.into_iter().map(|j| j.join().unwrap_or_default()).collect()
                });
                let mut g = locked(&shared.0);
                for (b, park) in bounded.into_iter().flatten() {
                    if park {
                        g.parked.push(b);
                    } else {
                        g.push(b, &view);
                    }
                }
            }
        }
        // Progress lines on stdout from their own thread, so a long tuning or dive never delays them.
        let finished = Arc::new(AtomicBool::new(false));
        let reporter = (self.opts.progress_every > 0.0).then(|| {
            let (shared, finished, every) = (shared.clone(), finished.clone(), self.opts.progress_every);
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
                    let line = progress_line(&locked(&shared.0), elapsed, false, &mut prev);
                    println!("{line}");
                }
            })
        });
        let mut done_prev = (Stage::Done, 0, 0.0);
        let mut max_lower = f64::NEG_INFINITY;
        let mut interrupted = false;
        let mut open_bound = [None; 3];
        let mut failure = None;
        loop {
            let stage_started = Instant::now();
            let stage = locked(&shared.0).stage;
            if workers.len() == 1 {
                workers[0].work();
            } else {
                std::thread::scope(|scope| {
                    for w in workers.iter_mut() {
                        scope.spawn(move || w.work());
                    }
                });
            }
            let mut g = locked(&shared.0);
            if let Some(e) = g.error.take() {
                failure = Some(e);
                break;
            }
            let index = match stage {
                Stage::Max => 0,
                Stage::Min => 1,
                _ => 2,
            };
            stats[index].ms += stage_started.elapsed().as_millis();
            let done = !g.stopped && g.heap.is_empty();
            if stage == Stage::Max {
                max_lower = if done {
                    g.max.as_ref().map_or(f64::INFINITY, |m| m.loss)
                } else {
                    g.heap.iter().map(|e| e.node.loss).fold(f64::INFINITY, f64::min).min(g.max.as_ref().map_or(f64::INFINITY, |m| m.loss))
                };
            }
            if !done {
                interrupted = true;
                open_bound[index] = phase_gap(&g).1;
                break;
            }
            proven[index] = true;
            if self.opts.progress_every > 0.0 {
                let elapsed = prior_ms as f64 / 1e3 + started.elapsed().as_secs_f64();
                println!("{}", progress_line(&g, elapsed, true, &mut done_prev));
            }
            if !Self::advance(&mut g, self.b, &self.opts, &mut stats) {
                break;
            }
            g.phase_nodes = 0;
        }
        finished.store(true, AtomicOrdering::Relaxed);
        if let Some(h) = reporter {
            let _ = h.join();
        }
        if let Some(e) = failure {
            return Err(e);
        }
        let mut out = {
            let g = locked(&shared.0);
            // The final picks, from the archive (best row per price), as `categories` selects them. An interrupted
            // Max still yields Min and Balanced picks from its incumbent (Best found).
            let max = g.max.clone();
            let (mut min, mut balanced) = (None, None);
            if let Some(mx) = &max {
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
                frontier_peak: g.frontier_peak,
                elapsed_ms: prior_ms as u128 + started.elapsed().as_millis(),
                interrupted,
                open_bound,
                open_nodes: g.heap.len(),
                parked_nodes: g.parked.len(),
                saved: None,
            }
        };
        let mut prof = [0.0; 4];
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
            for (p, q) in prof.iter_mut().zip(w.prof) {
                *p += q;
            }
        }
        if interrupted {
            let g = locked(&shared.0);
            out.saved = Some(Saved {
                stage: stage_name(g.stage).into(),
                max: g.max.clone(),
                min: g.min.clone(),
                balanced: g.balanced.clone(),
                threshold: g.threshold.is_finite().then_some(g.threshold),
                line: g.line,
                balanced_merit: g.balanced_merit.is_finite().then_some(g.balanced_merit),
                archive: g.archive.values().cloned().collect(),
                proven: out.proven,
                stats: std::array::from_fn(|i| SavedStats {
                    nodes: out.stats[i].nodes,
                    layouts: out.stats[i].layouts,
                    ms: out.stats[i].ms as u64,
                    parked: out.stats[i].parked,
                }),
                frontier: g.heap.iter().map(|e| prefix_text(&e.node)).collect(),
                parked: g.parked.iter().map(prefix_text).collect(),
                elapsed_ms: out.elapsed_ms as u64,
                total_nodes: out.total_nodes,
                frontier_peak: out.frontier_peak,
            });
        }
        if std::env::var_os("ACCEL_PROFILE").is_some() {
            eprintln!("profile s (summed over workers): node bounds {:.1}, pinned tunings {:.1}, tie bounds {:.1}, leaf tunings {:.1}", prof[0], prof[1], prof[2], prof[3]);
        }
        Ok(out)
    }
}
