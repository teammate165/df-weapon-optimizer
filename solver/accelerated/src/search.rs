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
    selected_level: usize,
    open_costs: Box<[u64]>,
}

impl Node {
    fn score_ub(&self) -> f64 {
        100.0 - self.loss
    }
    fn costs(&self) -> Bits {
        Bits(self.open_costs.to_vec())
    }
    /// Smallest total cost level reachable, with optional exclusive window (lo, hi).
    fn first_cost(&self, after: Option<usize>, before: Option<usize>) -> Option<usize> {
        let bits = self.costs();
        let n = bits.0.len() * 64;
        (0..n).filter(|&c| bits.get(c)).map(|c| c + self.selected_level).find(|&c| {
            after.is_none_or(|a| c > a) && before.is_none_or(|b| c < b)
        })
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
            tune: TuneStats { leaves: 0, bounds: 0, checks: 0 },
            pinned: HashMap::new(),
            pinned_tunings: 0,
            nodes: 0,
            frontier_peak: 0,
            started,
            deadline: if opts.seconds > 0.0 { Some(started + std::time::Duration::from_secs_f64(opts.seconds)) } else { None },
            stopped: false,
            last_progress: started,
            opts,
        }
    }

    fn level(&self, cost: f64) -> u64 {
        (cost / self.b.levels.step).round() as u64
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
        let nb: NodeBound = self.b.node(self.p, &mut self.s, selected_cost);
        if !nb.feasible {
            return None;
        }
        let mut loss = nb.loss;
        let mut handling = nb.handling;
        let mut pinned = false;
        let mut ties = None;
        if let Some(core) = nb.core {
            // Every completion shares this loss: the best tuning of the decided purchases gives it exactly.
            let exact = match self.pinned.get(&core) {
                Some(v) => v.clone(),
                None => {
                    let v = self.pinned_loss(assign);
                    self.pinned.insert(core, v.clone());
                    v
                }
            };
            match exact {
                Pin::Unscorable => return None,
                Pin::Failed => {}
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
                            let tb = self.b.node_with(self.p, &mut self.s, selected_cost, &ov);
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
            selected_level: nb.selected,
            open_costs: nb.costs.0.into_boxed_slice(),
        })
    }

    fn config_of(&self, assign: &[u16]) -> Vec<(String, String)> {
        let mut config = Vec::new();
        for (g, &c) in assign.iter().enumerate() {
            if c != 0 && c != UNDECIDED {
                let ch = &self.legality.groups[g].choices[c as usize - 1];
                config.push((self.legality.groups[g].path.clone(), ch.item.clone()));
            }
        }
        config
    }

    fn pinned_loss(&mut self, assign: &[u16]) -> Pin {
        let config = self.config_of(assign);
        let Ok((mounted, cost)) = self.p.graph.mount(&self.p.model.mounts, &config) else { return Pin::Failed };
        self.pinned_tunings += 1;
        match best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, None) {
            Err(_) => Pin::Failed,
            Ok(None) => Pin::Unscorable,
            Ok(Some(r)) => {
                let ties = loss_ties(self.p, self.b, &mounted, r.loss, TIE_CAP).ok().flatten().filter(|t| !t.is_empty());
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
        let Some(c) = n.first_cost(None, None) else { return false };
        match &self.min {
            None => true,
            Some(m) => {
                let mc = self.level(m.cost) as usize;
                c < mc || (c == mc && (n.loss < m.loss || n.loss == m.loss && (!n.pinned || n.handling <= m.handling)))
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
        let c = n.first_cost(Some(self.level(min_cost) as usize), Some(self.level(max_cost) as usize))?;
        Some(self.merit(n.score_ub(), c as f64 * self.b.levels.step))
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
                n.score_ub() >= self.threshold && n.first_cost(None, Some(self.level(m.cost) as usize)).is_some()
            }
            _ => false,
        }
    }

    fn keys(&self, n: &Node) -> (f64, f64) {
        match self.stage {
            Stage::Max => (n.loss, n.handling),
            Stage::Min => (n.first_cost(None, None).map_or(f64::INFINITY, |c| c as f64), n.loss),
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
        let level = self.level(row.cost);
        match self.archive.get(&level) {
            Some(old) if compare_rows(&row, old) != Ordering::Less => {}
            _ => {
                self.archive.insert(level, row.clone());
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
        let config = self.config_of(&n.assign);
        let (mounted, cost) = self.p.graph.mount(&self.p.model.mounts, &config)?;
        self.stats[self.stage_index()].layouts += 1;
        if let Some(row) = best_tuning(self.p, self.b, &config, &mounted, cost, &mut self.tune, n.ties.as_deref())? {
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
        if self.stopped {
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
                if max.score() <= 0.0 {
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
            total_nodes: self.nodes,
            tune_leaves: self.tune.leaves,
            tune_bounds: self.tune.bounds,
            pinned_tunings: self.pinned_tunings,
            frontier_peak: self.frontier_peak,
            elapsed_ms: self.started.elapsed().as_millis(),
        })
    }
}
