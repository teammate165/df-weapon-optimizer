//! The shared search (spec §5.2, §5.3): one frontier of partial assignments, each bounded once, tested against
//! Maximum, Minimum Acceptable and Balanced. A node is dropped only when every phase can drop it. Nodes that
//! only a later phase still needs are parked with their stored bounds and re-tested once that phase's
//! objective is fixed (Max's certified score fixes Min's threshold; Max and Min fix Balanced's endpoint line).
//! The coordinator expands the frontier best-first by the current phase's bound and dives depth-first below
//! `dive_depth`.
//!
//! Categories and ties follow today's rules (`tools/exact_ordinary.mjs` `categories`, `exact_ordinary_phase.mjs`):
//! - Max: smallest loss, then handling, then price, then canonical keys.
//! - Min: cheapest price with score ≥ 0.6 × Max's score; at that price the strongest row.
//! - Balanced: price strictly between Min's and Max's, score above Min's, largest endpoint-line merit
//!   `score − minScore − slope·(price − minPrice)`; ties to the stronger row.
//!
//! Pruning is tie-safe: a node is dropped for a phase only when its bound is strictly worse than the
//! incumbent (an equal bound may still win a tie).
use crate::bound::{Bits, Bounder, Contrib, NodeBound};
use crate::legal::{Legality, Session, UNDECIDED};
use crate::scorer::Prepared;
use crate::tune::{best_tuning, compare_rows, loss_ties, Row, Ties, TuneStats};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BinaryHeap, HashMap};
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
    fn costs(&self) -> Bits {
        Bits(self.open_costs.to_vec())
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
}

pub struct Options {
    pub seconds: f64,
    pub dive_depth: usize,
    pub progress: bool,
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

pub struct Search<'a> {
    p: &'a Prepared,
    b: &'a Bounder,
    legality: &'a Legality,
    s: Session<'a>,
    stage: Stage,
    archive: BTreeMap<u64, Row>,
    max: Option<Row>,
    /// Min's threshold (score) once Max is certified.
    threshold: f64,
    min: Option<Row>,
    balanced: Option<Row>,
    balanced_merit: f64,
    line: Option<(f64, f64, f64, f64)>, // (min score, min cost, slope, max cost)
    heap: BinaryHeap<Entry>,
    parked: Vec<Node>,
    seq: u64,
    stats: [PhaseStats; 3],
    tune: TuneStats,
    pinned: HashMap<Vec<usize>, Pin>,
    pinned_tunings: u64,
    nodes: u64,
    /// Seconds in node bounds, pinned tunings, tie bounds, leaf tunings (diagnostic, ACCEL_PROFILE).
    prof: [f64; 4],
    symmetry_cuts: u64,
    package_cuts: u64,
    package_leaf_cuts: u64,
    frontier_peak: usize,
    started: Instant,
    deadline: Option<Instant>,
    stopped: bool,
    opts: Options,
    last_progress: Instant,
}

impl<'a> Search<'a> {
    pub fn new(p: &'a Prepared, b: &'a Bounder, legality: &'a Legality, opts: Options) -> Search<'a> {
        let started = Instant::now();
        Search {
            p,
            b,
            legality,
            s: legality.session(),
            stage: Stage::Max,
            archive: BTreeMap::new(),
            max: None,
            threshold: f64::NAN,
            min: None,
            balanced: None,
            balanced_merit: f64::NEG_INFINITY,
            line: None,
            heap: BinaryHeap::new(),
            parked: Vec::new(),
            seq: 0,
            stats: Default::default(),
            tune: TuneStats {
                deadline: if opts.seconds > 0.0 { Some(started + std::time::Duration::from_secs_f64(opts.seconds)) } else { None },
                ..TuneStats::default()
            },
            pinned: HashMap::new(),
            pinned_tunings: 0,
            nodes: 0,
            prof: [0.0; 4],
            symmetry_cuts: 0,
            package_cuts: 0,
            package_leaf_cuts: 0,
            frontier_peak: 0,
            started,
            deadline: if opts.seconds > 0.0 { Some(started + std::time::Duration::from_secs_f64(opts.seconds)) } else { None },
            stopped: false,
            last_progress: started,
            opts,
        }
    }

    /// A lower bound of the total price of the node's completions whose price lies in the exclusive window
    /// (after, before), or None when none can. With exact levels the bound is the smallest reachable price there;
    /// with quantized levels each candidate `selected + c·step` is at most the true price of its completions.
    fn cost_lb(&self, n: &Node, after: Option<f64>, before: Option<f64>) -> Option<f64> {
        let bits = n.costs();
        let step = self.b.levels.step;
        let exact = self.b.levels.exact;
        (0..bits.0.len() * 64).filter(|&c| bits.get(c)).map(|c| n.selected_cost + c as f64 * step).find_map(|t| {
            if before.is_some_and(|b| t >= b) {
                return None;
            }
            if exact {
                after.is_none_or(|a| t > a).then_some(t)
            } else {
                Some(after.map_or(t, |a| t.max(a)))
            }
        })
    }

    // ---- bounds ----

    fn bound(&mut self, assign: &[u16], depth: usize, selected_cost: f64) -> Option<Node> {
        self.nodes += 1;
        self.stats[self.stage_index()].nodes += 1;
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
            let cutoff = self.loss_cutoff(selected_cost);
            let reuse = |v: &&Pin| match v {
                Pin::Above(c) => cutoff.is_some_and(|k| *c >= k),
                _ => true,
            };
            let exact = match self.pinned.get(&core).filter(reuse) {
                Some(v) => v.clone(),
                None => {
                    let t_pin = std::time::Instant::now();
                    let v = self.pinned_loss(assign);
                    self.prof[1] += t_pin.elapsed().as_secs_f64();
                    self.pinned.insert(core, v.clone());
                    v
                }
            };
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

    /// The largest loss at which a node with this selected price could still be alive in the current phase (the
    /// phase tests are nonincreasing in the loss), or None when no loss is too large. A core whose every tuning
    /// has a larger loss can only make its nodes dead, so its pinned tuning may stop there.
    fn loss_cutoff(&self, selected_cost: f64) -> Option<f64> {
        let alive = |loss: f64| -> bool {
            match self.stage {
                Stage::Max => self.max.as_ref().is_none_or(|m| loss <= m.loss),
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

    fn pinned_loss(&mut self, assign: &[u16]) -> Pin {
        let config = self.config_of(assign);
        let Ok((mounted, cost)) = self.p.graph.mount(&self.p.model.mounts, &config) else { return Pin::Failed };
        self.pinned_tunings += 1;
        self.tune.record_ties = true;
        self.tune.ties.clear();
        self.tune.ties_overflow = false;
        // Only tunings that can keep a node alive in this phase matter: tune up to the loss cutoff (proof in
        // pruning_proofs.md, "Pinned loss with a cutoff").
        let cutoff = self.loss_cutoff(cost);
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

    fn stage_index(&self) -> usize {
        match self.stage {
            Stage::Max => 0,
            Stage::Min => 1,
            _ => 2,
        }
    }

    // ---- phase tests ----

    fn max_alive(&self, n: &Node) -> bool {
        self.max.as_ref().is_none_or(|m| n.loss < m.loss || n.loss == m.loss && (!n.pinned || n.handling <= m.handling))
    }

    fn min_alive(&self, n: &Node) -> bool {
        if !(n.score_ub() >= self.threshold) {
            return false;
        }
        let Some(c) = self.cost_lb(n, None, None) else { return false };
        match &self.min {
            None => true,
            Some(m) => {
                // At an equal price only a stronger row can win; with quantized levels an equal bound may hide a
                // cheaper true price, so it stays alive.
                c < m.cost
                    || (c == m.cost
                        && (!self.b.levels.exact || n.loss < m.loss || n.loss == m.loss && (!n.pinned || n.handling <= m.handling)))
            }
        }
    }

    fn merit(&self, score: f64, cost: f64) -> f64 {
        let (min_score, min_cost, slope, _) = self.line.unwrap();
        score - min_score - slope * (cost - min_cost)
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
            Stage::Max => match &self.max {
                // Min's threshold is at least 0.6 × the best score found so far.
                Some(m) if m.score() > 0.0 => n.score_ub() >= 0.6 * m.score(),
                _ => true,
            },
            Stage::Min => {
                let Some(m) = &self.max else { return false };
                n.score_ub() >= self.threshold && self.cost_lb(n, None, Some(m.cost)).is_some()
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

    fn push(&mut self, n: Node) {
        let (k1, k2) = self.keys(&n);
        self.seq += 1;
        self.heap.push(Entry { k1, k2, seq: self.seq, node: n });
        self.frontier_peak = self.frontier_peak.max(self.heap.len());
    }

    fn settle(&mut self, n: Node) {
        if self.alive(&n) {
            self.push(n);
        } else if self.later(&n) {
            self.parked.push(n);
            self.stats[self.stage_index()].parked += 1;
        }
    }

    // ---- rows ----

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
        self.stats[self.stage_index()].layouts += 1;
        let t_leaf = std::time::Instant::now();
        let tuned = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, n.ties.as_deref())?;
        self.prof[3] += t_leaf.elapsed().as_secs_f64();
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

    fn time_up(&mut self) -> bool {
        if self.stopped || self.tune.stopped {
            self.stopped = true;
            return true;
        }
        if self.nodes % 256 == 0 {
            let now = Instant::now();
            if self.deadline.is_some_and(|d| now >= d) {
                self.stopped = true;
                return true;
            }
            if self.opts.progress && now.duration_since(self.last_progress).as_secs_f64() >= 2.0 {
                self.last_progress = now;
                eprintln!("{}", self.progress_line());
            }
        }
        false
    }

    fn progress_line(&self) -> String {
        let phase = match self.stage {
            Stage::Max => "max",
            Stage::Min => "min",
            Stage::Balanced => "bal",
            Stage::Done => "done",
        };
        let inc = match self.stage {
            Stage::Max => self.max.as_ref().map(|r| r.loss),
            Stage::Min => self.min.as_ref().map(|r| r.cost),
            _ => Some(self.balanced_merit),
        };
        let lb = self.heap.peek().map(|e| e.k1);
        let el = self.started.elapsed().as_secs_f64();
        format!(
            "{{\"ph\":\"{phase}\",\"t\":{el:.1},\"inc\":{},\"lb\":{},\"n\":{},\"fr\":{},\"pk\":{},\"nps\":{:.0}}}",
            inc.map_or("null".into(), |v| format!("{v}")),
            lb.map_or("null".into(), |v| format!("{v}")),
            self.nodes,
            self.heap.len(),
            self.parked.len(),
            self.nodes as f64 / el.max(1e-9)
        )
    }

    fn dive(&mut self, n: Node) -> Result<(), String> {
        if self.time_up() {
            self.push(n);
            return Ok(());
        }
        if !self.alive(&n) {
            if self.later(&n) {
                self.parked.push(n);
                self.stats[self.stage_index()].parked += 1;
            }
            return Ok(());
        }
        if n.depth == self.legality.groups.len() {
            return self.evaluate_leaf(&n);
        }
        let mut kids = self.children(&n);
        kids.sort_by(|a, b| {
            let (x, y) = (self.keys(a), self.keys(b));
            x.0.total_cmp(&y.0).then(x.1.total_cmp(&y.1))
        });
        for k in kids {
            self.dive(k)?;
        }
        Ok(())
    }

    fn run_stage(&mut self) -> Result<bool, String> {
        let started = Instant::now();
        while let Some(Entry { node, .. }) = self.heap.pop() {
            if self.time_up() {
                self.push(node);
                break;
            }
            if !self.alive(&node) {
                if self.later(&node) {
                    self.parked.push(node);
                    self.stats[self.stage_index()].parked += 1;
                }
                continue;
            }
            if node.depth >= self.opts.dive_depth || node.depth == self.legality.groups.len() {
                self.dive(node)?;
                continue;
            }
            for k in self.children(&node) {
                self.settle(k);
            }
        }
        self.stats[self.stage_index()].ms += started.elapsed().as_millis();
        Ok(!self.stopped && self.heap.is_empty())
    }

    /// Move to the next stage: fix its objective from the certified earlier phases and re-test parked nodes.
    fn advance(&mut self) -> bool {
        let parked = std::mem::take(&mut self.parked);
        match self.stage {
            Stage::Max => {
                let Some(max) = &self.max else {
                    self.stage = Stage::Done;
                    return false;
                };
                if max.score() <= 0.0 || self.opts.max_only {
                    self.stage = Stage::Done;
                    return false;
                }
                self.threshold = 0.6 * max.score();
                self.stage = Stage::Min;
                // Min incumbent from the archive (best row per price).
                let threshold = self.threshold;
                self.min = self.archive.values().find(|r| r.score() >= threshold).cloned();
            }
            Stage::Min => {
                let (Some(max), Some(min)) = (&self.max, &self.min) else {
                    self.stage = Stage::Done;
                    return false;
                };
                let min = self.archive.values().find(|r| r.score() >= self.threshold).cloned().unwrap_or(min.clone());
                self.min = Some(min.clone());
                if min.config_key == max.config_key && min.tunes_key == max.tunes_key || !(max.score() > min.score()) {
                    self.stage = Stage::Done;
                    return false;
                }
                let slope = (max.score() - min.score()) / (max.cost - min.cost);
                self.line = Some((min.score(), min.cost, slope, max.cost));
                self.stage = Stage::Balanced;
                let rows: Vec<Row> = self.archive.values().cloned().collect();
                for r in rows {
                    self.offer(r);
                }
            }
            _ => {
                self.stage = Stage::Done;
                return false;
            }
        }
        for n in parked {
            self.settle(n);
        }
        true
    }

    pub fn run(mut self) -> Result<Outcome, String> {
        let groups = self.legality.groups.len();
        let root = vec![UNDECIDED; groups];
        let mut proven = [false; 3];
        let mut max_lower = f64::NEG_INFINITY;
        if let Some(n) = self.bound(&root, 0, 0.0) {
            self.push(n);
        }
        loop {
            let stage = self.stage;
            let done = self.run_stage()?;
            if stage == Stage::Max {
                max_lower = if done {
                    self.max.as_ref().map_or(f64::INFINITY, |m| m.loss)
                } else {
                    self.heap.iter().map(|e| e.node.loss).fold(f64::INFINITY, f64::min).min(self.max.as_ref().map_or(f64::INFINITY, |m| m.loss))
                };
            }
            if !done {
                break;
            }
            proven[self.stage_index()] = true;
            if !self.advance() {
                break;
            }
        }
        // The final picks, from the archive (best row per price), as `categories` selects them.
        let max = self.max.clone();
        let (mut min, mut balanced) = (None, None);
        if proven[0] || self.stage >= Stage::Min {
            if let Some(mx) = &max {
                if mx.score() > 0.0 {
                    let t = 0.6 * mx.score();
                    min = self.archive.values().find(|r| r.score() >= t).cloned();
                    if let Some(mn) = &min {
                        if mn.config_key == mx.config_key && mn.tunes_key == mx.tunes_key {
                            min = None;
                        } else if mx.score() > mn.score() {
                            let slope = (mx.score() - mn.score()) / (mx.cost - mn.cost);
                            let merit = |r: &Row| r.score() - mn.score() - slope * (r.cost - mn.cost);
                            for r in self.archive.values() {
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
        }
        if min.is_none() && proven[0] {
            // No Min/Balanced upgrade: those phases are settled by Max alone.
            proven[1] = proven[1] || self.stage == Stage::Done;
            proven[2] = proven[2] || self.stage == Stage::Done;
        }
        if balanced.is_none() && proven[1] && self.stage == Stage::Done {
            proven[2] = true;
        }
        Ok(Outcome {
            max,
            min,
            balanced,
            proven,
            max_lower,
            stats: self.stats.clone(),
            total_nodes: {
                if std::env::var_os("ACCEL_PROFILE").is_some() {
                    eprintln!("profile s: node bounds {:.1}, pinned tunings {:.1}, tie bounds {:.1}, leaf tunings {:.1}", self.prof[0], self.prof[1], self.prof[2], self.prof[3]);
                }
                self.nodes
            },
            symmetry_cuts: self.symmetry_cuts,
            package_cuts: self.package_cuts,
            package_leaf_cuts: self.package_leaf_cuts,
            tune_leaves: self.tune.leaves,
            tune_bounds: self.tune.bounds,
            pinned_tunings: self.pinned_tunings,
            frontier_peak: self.frontier_peak,
            elapsed_ms: self.started.elapsed().as_millis(),
        })
    }
}
