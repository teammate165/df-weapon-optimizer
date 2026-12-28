//! A layout's best tuning (spec §5.4): a branch-and-bound sub-search over every grid position of every scored
//! control of the mounted items, pruned by the same box bound, with exact native scoring at the leaves.
//! The result is the layout's best row in the ordinary order: loss, then handling, then the canonical tuning key.
use crate::bound::{Bounder, Contrib};
use crate::fold::Tunes;
use crate::objective::Tail;
use crate::scorer::{MountedNode, Prepared};
use std::cmp::Ordering;
use std::collections::HashMap;

/// A scored build.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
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
    if a.loss != b.loss {
        return if a.loss < b.loss { Ordering::Less } else { Ordering::Greater };
    }
    match a.tail.cmp_lex(&b.tail) {
        Ordering::Equal => {}
        x => return x,
    }
    a.cost.partial_cmp(&b.cost).unwrap_or(Ordering::Equal)
}

/// `compareOrdinaryRows` without seeds: score order, then canonical configuration, then canonical tuning.
pub fn compare_rows(a: &Row, b: &Row) -> Ordering {
    compare_scores(a, b).then_with(|| a.config_key.cmp(&b.config_key)).then_with(|| a.tunes_key.cmp(&b.tunes_key))
}

/// JavaScript `String(number)` for the finite values a key can hold.
pub fn js_number(x: f64) -> String {
    if x == 0.0 {
        return "0".into();
    }
    if !x.is_finite() {
        return if x.is_nan() { "NaN".into() } else if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let a = x.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{x}");
    }
    // Exponent form: shortest round-trip digits, `d.ddde±n`.
    let s = format!("{x:e}");
    let (mantissa, exponent) = s.split_once('e').unwrap();
    let e: i32 = exponent.parse().unwrap();
    format!("{mantissa}e{}{}", if e >= 0 { "+" } else { "-" }, e.abs())
}

/// `ordinaryConfigKey`: JSON of the sorted (slot, item) pairs.
pub fn config_key(config: &[(String, String)]) -> String {
    let mut rows: Vec<&(String, String)> = config.iter().collect();
    rows.sort();
    let body: Vec<String> = rows.iter().map(|(p, i)| format!("[{},{}]", json_string(p), json_string(i))).collect();
    format!("[{}]", body.join(","))
}

/// `ordinaryTunesKey`: JSON of sorted paths, each with its sorted (control, position) pairs; empty paths omitted.
pub fn tunes_key(tunes: &Tunes) -> String {
    let mut paths: Vec<&String> = tunes.keys().filter(|p| !tunes[*p].is_empty()).collect();
    paths.sort();
    let body: Vec<String> = paths
        .iter()
        .map(|p| {
            let mut ids: Vec<(&String, &f64)> = tunes[*p].iter().collect();
            ids.sort_by(|a, b| a.0.cmp(b.0));
            let pairs: Vec<String> = ids.iter().map(|(id, v)| format!("[{},{}]", json_string(id), js_number(**v))).collect();
            format!("[{},[{}]]", json_string(p), pairs.join(","))
        })
        .collect();
    format!("[{}]", body.join(","))
}

fn json_string(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

/// Positions per block (`TuneControl::blocks`): about the square root of the usual 101-position grid.
pub const BLOCK: usize = 10;

/// One control of the layout being tuned.
struct Slot<'a> {
    node: usize,
    control: usize,
    path: &'a str,
    tune_id: &'a str,
    /// Grid indices kept (one per distinct exact contribution: the one with the smallest key text), best first.
    positions: Vec<usize>,
    grid: &'a [f64],
    points: &'a [Contrib],
    blocks: &'a [Contrib],
    hull: Contrib,
    loss: bool,
    limit: bool,
    limited: bool,
    handling: bool,
}

impl<'a> Slot<'a> {
    fn of(node: usize, control: usize, path: &'a str, c: &'a crate::bound::TuneControl) -> Slot<'a> {
        Slot { node, control, path, tune_id: &c.tune_id, positions: c.distinct.clone(), grid: &c.grid, points: &c.points, blocks: &c.blocks,
            hull: c.hull, loss: c.loss, limit: c.limit, limited: c.limited, handling: c.handling }
    }
}

fn sort_slots(slots: &mut [Slot], small_first: bool) {
    slots.sort_by_key(|s| {
        let size = if small_first { s.positions.len() as i64 } else { -(s.positions.len() as i64) };
        (if s.loss { 0 } else if s.limit { 1 } else { 2 }, !(small_first && s.limited), size)
    });
}

#[derive(Default)]
pub struct TuneStats {
    pub leaves: u64,
    pub bounds: u64,
    pub checks: u64,
    /// The search deadline: a tuning past it stops early and sets `stopped` (its row is then not certified).
    pub deadline: Option<std::time::Instant>,
    /// The search's stop flag (a stop or pause command, Ctrl+C): a tuning stops early as at the deadline.
    pub stop: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    pub stopped: bool,
    /// Loss-control completions reached (diagnostic).
    pub loss_leaves: u64,
    /// When set, `best_tuning` records every loss-control combination it completes, with its exact loss, in
    /// `ties` (at most `TIE_RECORD_CAP`; more sets `ties_overflow`). A combination whose loss equals the returned
    /// row's is never pruned on loss, so filtering by that loss gives `loss_ties`'s list without a second walk.
    pub record_ties: bool,
    /// Custom pinned tunings (`search.rs` `pinned_loss`) read only the loss, its loss-optimal combinations and the
    /// primary key: once the loss is fixed, the tiebreak-only controls stay at default instead of `tail_tuning`
    /// (M4A1 [ADS time, perceived recoil]: 2 s per pin). The row's later entries are then not the layout's best.
    pub loss_only: bool,
    /// Full tunings of a search for Max alone: its incumbent (loss, tail, price). Tunings that rank after it are skipped.
    pub beat: Option<(f64, Tail, f64)>,
    /// When set, tunings with loss above it are not explored (`cut` records that one was skipped): a None result
    /// with `cut` then means "every tuning's loss exceeds the cutoff", not "cannot be scored".
    pub cutoff: Option<f64>,
    /// A pin's finer root bound (`Evaluator::loss_deep`): no tuning of the layout has a lower loss.
    pub root_loss: f64,
    pub cut: bool,
    /// When set, a tuning that reaches this many `bounds` (the running total) gives up and sets `over_budget`:
    /// its result is then not exact and must not be used (deferred pinned tunings, search.rs).
    pub budget: Option<u64>,
    pub over_budget: bool,
    /// Test hook (`--stop-after tune:<n>`): set the stop flag once `bounds` reaches n, so a stop lands inside a
    /// tuning at a reproducible point.
    pub stop_at_bounds: Option<u64>,
    pub ties: Vec<(f64, f64, Vec<(usize, usize, usize)>)>,
    pub ties_overflow: bool,
    /// With `record_ties`: the best row's own combination, which the list may have no room for.
    pub own_tie: Vec<(usize, usize, usize)>,
}

/// A layout's controls: (timing, fixed contribution, slots ordered loss controls first, loss-control count,
/// suffix hulls). None when the layout cannot fire.
#[allow(clippy::type_complexity)]
fn layout_slots<'a>(p: &'a Prepared, b: &'a Bounder, mounted: &[MountedNode]) -> Option<(crate::boxeval::Sched, Contrib, Vec<Slot<'a>>, usize, Vec<Contrib>)> {
    let m = &p.model;
    let timing = b.layout_timing(p, &mounted.iter().map(|x| x.node).collect::<Vec<_>>());
    if let crate::boxeval::Timing::Infeasible = timing.chart {
        return None;
    }
    let mut fixed = Contrib::zero();
    let mut slots: Vec<Slot> = Vec::new();
    for mn in mounted {
        let info = &b.nodes[mn.node];
        fixed = fixed.plus(&info.fixed);
        let path = m.mounts.nodes[mn.node].path.as_str();
        for (ci, c) in info.controls.iter().enumerate() {
            slots.push(Slot::of(mn.node, ci, path, c));
        }
    }
    // Loss controls first, then controls that write only stat-limit inputs, then handling-only controls (larger
    // domains first within each tier).
    // Under stat limits smaller domains go first: a control whose own positions trade a loss input against a
    // limit input is then decided before its hull hides the conflict (measured on AN-94 limited).
    // Of the loss controls, those that also write a limit input go first: until they are decided, coupled pairs let
    // each trade assume another one pays for the limit (M4A1, ADS limit: 2026-12-22).
    sort_slots(&mut slots, b.eval.limits.any());
    let loss_controls = slots.iter().filter(|s| s.loss).count();
    // Suffix hulls of the remaining controls.
    let mut suffix = vec![Contrib::zero(); slots.len() + 1];
    for i in (0..slots.len()).rev() {
        suffix[i] = suffix[i + 1].plus(&slots[i].hull);
    }
    Some((timing, fixed, slots, loss_controls, suffix))
}

/// The loss-optimal tunings of a layout's loss controls: every combination of loss-control positions (one per
/// distinct contribution, as the tuning search keeps them) whose exact loss is `target`, each as
/// (node, control index, grid position) entries. None when there are more than `cap`.
pub type Ties = Vec<Vec<(usize, usize, usize)>>;

pub const TIE_RECORD_CAP: usize = 4096;

pub fn loss_ties(p: &Prepared, b: &Bounder, mounted: &[MountedNode], target: f64, cap: usize) -> Result<Option<Ties>, String> {
    let Some((timing, fixed, slots, loss_controls, suffix)) = layout_slots(p, b, mounted) else { return Ok(Some(Vec::new())) };
    let mains = b.relevant_mains;
    let mut out: Ties = Vec::new();
    let mut chosen = vec![0usize; loss_controls];
    #[allow(clippy::too_many_arguments)]
    fn walk(
        depth: usize,
        acc: Contrib,
        p: &Prepared,
        b: &Bounder,
        mounted: &[MountedNode],
        timing: &crate::boxeval::Sched,
        mains: usize,
        slots: &[Slot],
        hulls: &[Contrib],
        suffix: &[Contrib],
        loss_controls: usize,
        target: f64,
        cap: usize,
        chosen: &mut Vec<usize>,
        out: &mut Ties,
    ) -> Result<bool, String> {
        if depth == loss_controls {
            let mut tunes: Tunes = HashMap::new();
            for (i, s) in slots.iter().enumerate() {
                let k = if i < loss_controls { chosen[i] } else { s.positions[0] };
                tunes.entry(s.path.to_string()).or_default().insert(s.tune_id.to_string(), s.grid[k]);
            }
            // The loss is fixed by the loss controls; whether limits can be met depends on the later controls, so
            // the list may include combinations no limit-meeting tuning extends (a superset: still sound).
            if let Some((loss, _)) = b.exact_unlimited(p, mounted, &tunes)? {
                if loss == target {
                    if out.len() == cap {
                        return Ok(false);
                    }
                    out.push((0..loss_controls).map(|i| (slots[i].node, slots[i].control, chosen[i])).collect());
                }
            }
            return Ok(true);
        }
        let restricted;
        let (hulls, suffix) = if b.eval.limits.any() && depth + 1 < slots.len() {
            let mut ignored = 0;
            let Some(r) = restrict(p, b, &acc, slots, hulls, depth, slots.len(), timing, mains, &mut ignored) else { return Ok(true) };
            restricted = r;
            (&restricted.0[..], &restricted.1[..])
        } else {
            (hulls, suffix)
        };
        for &k in &slots[depth].positions {
            let next = acc.plus(&slots[depth].points[k]);
            let Some(bound) = b.eval.bound(p, &next.plus(&suffix[depth + 1]).to_box(&b.weapon, timing.clone(), mains)) else { continue };
            if bound.loss > target {
                continue;
            }
            chosen[depth] = k;
            if !walk(depth + 1, next, p, b, mounted, timing, mains, slots, hulls, suffix, loss_controls, target, cap, chosen, out)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
    let t0 = std::time::Instant::now();
    let hulls: Vec<Contrib> = slots.iter().map(|s| s.hull).collect();
    let complete = walk(0, fixed, p, b, mounted, &timing, mains, &slots, &hulls, &suffix, loss_controls, target, cap, &mut chosen, &mut out)?;
    if std::env::var_os("ACCEL_TRACE_TUNE").is_some() && t0.elapsed().as_millis() >= 200 {
        eprintln!("slow loss_ties {} ms, {} ties, complete {complete}", t0.elapsed().as_millis(), out.len());
    }
    Ok(complete.then_some(out))
}

/// The least (loss, first tail entry) of a layout over its loss controls, stat limits ignored: a lower bound for every
/// build that shares the layout's goal core (`Bounder::goal_core`). None when it cannot be scored, or takes more than
/// `GOAL_BUDGET` bounds.
pub fn goal_floor(p: &Prepared, b: &Bounder, mounted: &[MountedNode]) -> Result<Option<(f64, f64)>, String> {
    const GOAL_BUDGET: u32 = 20_000;
    let Some((timing, fixed, slots, loss_controls, _)) = layout_slots(p, b, mounted) else { return Ok(None) };
    // Boxes hold the loss controls alone: the others do not reach the loss.
    let mut suffix = vec![Contrib::zero(); loss_controls + 1];
    for i in (0..loss_controls).rev() {
        suffix[i] = suffix[i + 1].plus(&slots[i].hull);
    }
    let mut best: Option<(f64, f64)> = None;
    let mut open = vec![(f64::NEG_INFINITY, Vec::<usize>::new(), fixed)];
    let mut bounds = 0;
    // Another key may round to the best loss (`Objective::least_key`): then every tie is walked for the least one.
    let mut shared = false;
    let mut all = false;
    loop {
        let Some((bound, chosen, acc)) = open.pop() else {
            if shared && !all {
                (all, open) = (true, vec![(f64::NEG_INFINITY, Vec::new(), fixed)]);
                continue;
            }
            break;
        };
        if best.is_some_and(|x| if all { bound > x.0 } else { bound >= x.0 }) {
            continue;
        }
        let d = chosen.len();
        if d == loss_controls {
            let mut tunes: Tunes = HashMap::new();
            for (i, s) in slots.iter().enumerate() {
                let k = chosen.get(i).copied().unwrap_or(s.positions[0]);
                tunes.entry(s.path.to_string()).or_default().insert(s.tune_id.to_string(), s.grid[k]);
            }
            let Some((loss, tail)) = b.exact_unlimited(p, mounted, &tunes)? else { return Ok(None) };
            let key = tail.values()[0];
            if best.is_none_or(|x| loss < x.0 || loss == x.0 && key < x.1) {
                best = Some((loss, key));
                shared = b.eval.objective.least_key(key) != key;
            }
            continue;
        }
        let from = open.len();
        for &k in &slots[d].positions {
            bounds += 1;
            let next = acc.plus(&slots[d].points[k]);
            // No bound: unscorable at some position, so nothing is claimed.
            let Some(x) = b.eval.bound_unlimited(p, &next.plus(&suffix[d + 1]).to_box(&b.weapon, timing.clone(), b.relevant_mains)) else { return Ok(None) };
            let mut chosen = chosen.clone();
            chosen.push(k);
            open.push((x.loss, chosen, next));
        }
        if bounds > GOAL_BUDGET {
            return Ok(None);
        }
        open[from..].sort_by(|x, y| y.0.total_cmp(&x.0)); // depth first, least bound first
    }
    Ok(best)
}

/// Limit-restricted hulls (stat limits only; proof in `docs/optimization/pruning_proofs.md`, "Limit-restricted
/// hulls"). For each control after `depth` and before `end`, keep only the positions whose box (the prefix `acc`,
/// control `depth` and every other open control at their current hulls) can still meet the limits; a completion
/// that meets them uses only such positions. Returns the narrowed hulls and their suffix sums, or None when some
/// control has no admissible position (no completion of this prefix meets the limits).
#[allow(clippy::too_many_arguments)]
fn restrict(
    p: &Prepared,
    b: &Bounder,
    acc: &Contrib,
    slots: &[Slot],
    hulls: &[Contrib],
    depth: usize,
    end: usize,
    timing: &crate::boxeval::Sched,
    mains: usize,
    bounds: &mut u64,
) -> Option<(Vec<Contrib>, Vec<Contrib>)> {
    let n = slots.len();
    let mut h = hulls.to_vec();
    // Per control, the run of `positions` not yet refuted: a later pass only tests smaller boxes.
    let mut runs: Vec<(usize, usize)> = slots.iter().map(|s| (0, s.positions.len())).collect();
    // Repeat until no hull narrows (at most 8 passes): a narrowed hull tightens every other control's test. One pass
    // left two-sided bands (each limit with a floor) to an exhaustive walk: 2M bounds per pinned tuning (2026-12-21).
    for _ in 0..8 {
        let mut post = vec![Contrib::zero(); n + 1];
        for i in (depth..n).rev() {
            post[i] = post[i + 1].plus(&h[i]);
        }
        let mut pre = acc.plus(&h[depth]);
        let mut narrowed = false;
        for j in depth + 1..end.min(n) {
            // Skipping a control only leaves its hull wider. One that writes no limit input is rarely narrowed (only
            // through a coupled pair), and testing those was most of a pinned tuning's time (AKM, ADS limit: 2026-12-22).
            if !(slots[j].limited || b.eval.limits.recoil_max.is_some() && (slots[j].loss || b.eval.objective.custom && slots[j].limit)) && b.eval.limits.pattern_max.is_none() {
                pre = pre.plus(&h[j]);
                continue;
            }
            let others = pre.plus(&post[j + 1]);
            let s = &slots[j];
            let mut possible = |part: &Contrib| {
                *bounds += 1;
                let bx = others.plus(part).to_box(&b.weapon, timing.clone(), mains);
                // A recoil cap pulls the sliders against the limits: each position must leave room for both.
                match b.eval.limits.recoil_max {
                    Some(_) => b.eval.bound_until(p, &bx, f64::NEG_INFINITY).is_some(),
                    None => b.eval.possible(p, &bx),
                }
            };
            // Cut the refuted positions off each end, a whole block at a time where its hull is refuted. What lies
            // between the outermost admissible positions stays untested: the hull spans it anyway.
            let (from, to) = runs[j];
            let (mut lo, mut hi) = (from, to);
            while lo < hi && !possible(&s.points[s.positions[lo]]) {
                lo += 1;
                while lo < hi && lo % BLOCK == 0 && !possible(&s.blocks[lo / BLOCK]) {
                    lo += BLOCK;
                }
            }
            while lo < hi && !possible(&s.points[s.positions[hi - 1]]) {
                hi -= 1;
                while lo < hi && hi % BLOCK == 0 && !possible(&s.blocks[hi / BLOCK - 1]) {
                    hi = hi.saturating_sub(BLOCK);
                }
            }
            if lo >= hi {
                return None;
            }
            if (lo, hi) != (from, to) {
                runs[j] = (lo, hi);
                let run = &s.positions[lo..hi];
                let hull = run[1..].iter().fold(s.points[run[0]], |x, &k| x.hull(&s.points[k]));
                narrowed |= hull != h[j];
                h[j] = hull;
            }
            pre = pre.plus(&h[j]);
        }
        if !narrowed {
            break;
        }
    }
    let mut suffix = vec![Contrib::zero(); n + 1];
    for i in (depth + 1..n).rev() {
        suffix[i] = suffix[i + 1].plus(&h[i]);
    }
    Some((h, suffix))
}

/// Custom: the controls `slots[start..]` under a fixed loss, tiebreak-only or limit inputs (`bound` drops a box that
/// cannot meet the limits, `exact` a tuning that does not). Later entries are often integer valued
/// (ADS time in ms), so many tunings tie on the whole tail and `tunes_key` decides: a best-first walk then visits
/// every tied tuning (AKM lowest gun kick, then ADS time: 3 s per layout). Pass 1 finds the best tail with `>=`
/// pruning; pass 2 walks the controls in `tunes_key` order (sorted path, then tune id; each position's key text
/// with the separator that follows it) and stops at the first tuning that reaches that tail, the smallest key among
/// them. The other controls are fixed here, so the row equals what the full walk keeps.
/// `known`: the tail every completion has, when none of these controls writes a tail input: pass 1 is skipped, and a
/// walk that reaches no tuning means none meets the limits.
#[allow(clippy::too_many_arguments)]
fn tail_tuning(
    start: usize,
    acc: Contrib,
    slots: &[Slot],
    chosen: &mut [usize],
    best: &mut Option<Row>,
    stats: &mut TuneStats,
    p: &Prepared,
    b: &Bounder,
    timing: &crate::boxeval::Sched,
    mains: usize,
    tunes_of: &dyn Fn(&[usize], usize) -> Tunes,
    exact: &dyn Fn(&Tunes) -> Result<Option<(f64, Tail)>, String>,
    config: &[(String, String)],
    config_key: &str,
    cost: f64,
    loss: f64,
    known: Option<Tail>,
) -> Result<(), String> {
    let n = slots.len();
    // Key order of the controls; a value is followed by `]` when it is its path's last tune id, else `,`.
    let mut order: Vec<usize> = (start..n).collect();
    order.sort_by(|&x, &y| (slots[x].path, slots[x].tune_id).cmp(&(slots[y].path, slots[y].tune_id)));
    let last_of_path = |i: usize| !slots.iter().any(|o| o.path == slots[i].path && o.tune_id > slots[i].tune_id);
    let keyed: Vec<Vec<usize>> = order
        .iter()
        .map(|&i| {
            let sep = if last_of_path(i) { "]" } else { "," };
            let mut ks = slots[i].positions.clone();
            ks.sort_by_cached_key(|&k| js_number(slots[i].grid[k]) + sep);
            ks
        })
        .collect();
    let mut suffix = vec![Contrib::zero(); order.len() + 1];
    for j in (0..order.len()).rev() {
        suffix[j] = suffix[j + 1].plus(&slots[order[j]].hull);
    }
    // A child is worth visiting when its tail bound can still reach `want` (pass 1: beat it; pass 2: equal it).
    struct Walk<'w> {
        order: &'w [usize],
        keyed: &'w [Vec<usize>],
        suffix: &'w [Contrib],
        /// Pass 1: the layout's best tail at this same loss, if any. A tail above it cannot win `compare_rows`
        /// (equal loss, worse tail), so neither can a child whose tail bound is above it.
        ceiling: Option<Tail>,
    }
    #[allow(clippy::too_many_arguments)]
    fn walk(
        j: usize,
        acc: Contrib,
        w: &Walk,
        target: Option<&Tail>,
        bt: &mut Option<Tail>,
        slots: &[Slot],
        chosen: &mut [usize],
        stats: &mut TuneStats,
        p: &Prepared,
        b: &Bounder,
        timing: &crate::boxeval::Sched,
        mains: usize,
        tunes_of: &dyn Fn(&[usize], usize) -> Tunes,
        exact: &dyn Fn(&Tunes) -> Result<Option<(f64, Tail)>, String>,
    ) -> Result<bool, String> {
        if j == w.order.len() {
            stats.leaves += 1;
            let Some((_, tail)) = exact(&tunes_of(chosen, slots.len()))? else { return Ok(false) };
            return Ok(match target {
                Some(t) => tail.cmp_lex(t) == Ordering::Equal,
                None => {
                    if bt.as_ref().is_none_or(|x| tail.cmp_lex(x) == Ordering::Less) {
                        *bt = Some(tail);
                    }
                    false
                }
            });
        }
        if stats.deadline.is_some_and(|d| std::time::Instant::now() >= d) || stats.stop.as_ref().is_some_and(|s| s.load(std::sync::atomic::Ordering::Relaxed)) {
            stats.stopped = true;
        }
        if stats.stopped {
            return Ok(false);
        }
        let s = &slots[w.order[j]];
        let mut children: Vec<(Tail, usize, Contrib)> = Vec::with_capacity(w.keyed[j].len());
        for &k in &w.keyed[j] {
            let next = acc.plus(&s.points[k]);
            stats.bounds += 1;
            let Some(bound) = b.eval.bound(p, &next.plus(&w.suffix[j + 1]).to_box(&b.weapon, timing.clone(), mains)) else { continue };
            children.push((bound.tail, k, next));
        }
        if target.is_none() {
            children.sort_by(|a, c| a.0.cmp_lex(&c.0));
        }
        for (tail_lb, k, next) in children {
            // The loss is fixed here, so is the primary key: lift the bound's widened first entry to it.
            let tail_lb = match target.or(bt.as_ref()) {
                Some(t) => tail_lb.lift_first(t.values()[0]),
                None => tail_lb,
            };
            let keep = match target {
                Some(t) => tail_lb.cmp_lex(t) != Ordering::Greater,
                None => bt.as_ref().is_none_or(|x| tail_lb.cmp_lex(x) == Ordering::Less)
                    && w.ceiling.as_ref().is_none_or(|c| tail_lb.cmp_lex(c) != Ordering::Greater),
            };
            if !keep {
                continue;
            }
            chosen[w.order[j]] = k;
            if walk(j + 1, next, w, target, bt, slots, chosen, stats, p, b, timing, mains, tunes_of, exact)? {
                return Ok(true);
            }
        }
        Ok(false)
    }
    let ceiling = best.as_ref().filter(|bst| bst.loss == loss).map(|bst| bst.tail);
    let w = Walk { order: &order, keyed: &keyed, suffix: &suffix, ceiling };
    let mut bt: Option<Tail> = None;
    match known {
        Some(t) => bt = Some(t),
        None => _ = walk(0, acc, &w, None, &mut bt, slots, chosen, stats, p, b, timing, mains, tunes_of, exact)?,
    }
    let Some(t) = bt else { return Ok(()) };
    if stats.stopped {
        return Ok(());
    }
    if let Some(bst) = best.as_ref() {
        if loss > bst.loss || (loss == bst.loss && t.cmp_lex(&bst.tail) == Ordering::Greater) {
            return Ok(());
        }
    }
    if !walk(0, acc, &w, Some(&t), &mut None, slots, chosen, stats, p, b, timing, mains, tunes_of, exact)? {
        // A stop during this pass leaves the walk short of the tail: nothing found, not an error.
        if stats.stopped || known.is_some() {
            return Ok(());
        }
        return Err("tail tuning: no tuning reaches the best tail".into());
    }
    let tunes = tunes_of(chosen, slots.len());
    let Some((loss, tail)) = exact(&tunes)? else { return Err("tail tuning: the best tuning has no score".into()) };
    let row = Row { loss, tail, cost, config: config.to_vec(), tunes_key: tunes_key(&tunes), tunes, config_key: config_key.to_string() };
    if best.as_ref().is_none_or(|bst| compare_rows(&row, bst) == Ordering::Less) {
        *best = Some(row);
    }
    Ok(())
}

/// A trade's tuning near `mix` (`Priced::sliders`) with recoil at most `cap` and the goal below `goal`: the nearest
/// positions, then one slider or two at a time while that helps. Every try is scored exactly; None says nothing.
#[allow(clippy::too_many_arguments)]
pub fn polish(p: &Prepared, b: &Bounder, config: &[(String, String)], mounted: &[MountedNode], cost: f64, mix: &[(usize, usize, f64, f64)], goal: f64, cap: f64) -> Result<Option<Row>, String> {
    let Some((_, _, slots, _, _)) = layout_slots(p, b, mounted) else { return Ok(None) };
    // Per slider its positions by grid value.
    let lines: Vec<Vec<usize>> = slots.iter().map(|s| { let mut k = s.positions.clone(); k.sort_by(|&x, &y| s.grid[x].total_cmp(&s.grid[y])); k }).collect();
    let mut at: Vec<usize> = slots.iter().zip(&lines).map(|(s, line)| {
        let (sum, share) = mix.iter().filter(|x| (x.0, x.1) == (s.node, s.control)).fold((0.0, 0.0), |r, x| (r.0 + x.2 * x.3, r.1 + x.3));
        let off = |k: usize| (s.grid[line[k]] - sum / share).abs();
        if (s.loss || s.limited) && share > 0.0 { (0..line.len()).min_by(|&x, &y| off(x).total_cmp(&off(y))).unwrap() } else { line.iter().position(|&k| k == s.positions[0]).unwrap() }
    }).collect();
    let tunes_at = |at: &[usize]| {
        let mut t: Tunes = HashMap::new();
        for ((s, line), &i) in slots.iter().zip(&lines).zip(at) { t.entry(s.path.to_string()).or_default().insert(s.tune_id.to_string(), s.grid[line[i]]); }
        t
    };
    // How far the worst of goal, recoil and stat limits is over what is asked; below 0 it is a build that was sought. The
    // limits are read only where the rest is below `least`.
    let miss = |at: &[usize], least: f64| -> Result<f64, String> {
        let tunes = tunes_at(at);
        let x = b.exact_unlimited(p, mounted, &tunes)?.map_or(f64::INFINITY, |(_, t)| (t.values()[0] / goal).ln().max(0.5 * (t.values()[1] / cap).ln()));
        if x >= least { return Ok(x); }
        Ok(x.max(b.eval.limits.past(p, &crate::fold::evaluate(p, mounted, &tunes)?)?.unwrap_or(x)))
    };
    let mut best = miss(&at, f64::INFINITY)?;
    let moving: Vec<usize> = (0..slots.len()).filter(|&i| (slots[i].loss || slots[i].limited) && lines[i].len() > 1).collect();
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
    Ok(b.exact(p, mounted, &tunes)?.map(|(loss, tail)| Row { loss, tail, cost, config: config.to_vec(), tunes_key: tunes_key(&tunes), tunes, config_key: config_key(config) }))
}

/// `polish`: tunings scored at most.
const POLISH_TRIES: u64 = 400;

/// The best row of a layout, or None when it cannot be scored. `mounted` is the layout's mount list.
pub fn best_tuning(
    p: &Prepared,
    b: &Bounder,
    config: &[(String, String)],
    mounted: &[MountedNode],
    cost: f64,
    stats: &mut TuneStats,
    ties: Option<&Ties>,
) -> Result<Option<Row>, String> {
    let Some((timing, fixed, slots, loss_controls, suffix)) = layout_slots(p, b, mounted) else { return Ok(None) };
    let mains = b.relevant_mains;
    let mut best: Option<Row> = None;
    let mut chosen: Vec<usize> = vec![0; slots.len()];
    let tunes_of = |chosen: &[usize], upto: usize| -> Tunes {
        let mut t: Tunes = HashMap::new();
        for (i, s) in slots.iter().enumerate() {
            let k = if i < upto { chosen[i] } else { s.positions[0] };
            t.entry(s.path.to_string()).or_default().insert(s.tune_id.to_string(), s.grid[k]);
        }
        t
    };
    let exact = |tunes: &Tunes| -> Result<Option<(f64, Tail)>, String> { b.exact(p, mounted, tunes) };
    let exact_loss = |tunes: &Tunes| -> Result<Option<(f64, Tail)>, String> { b.exact_unlimited(p, mounted, tunes) };
    let hulls: Vec<Contrib> = slots.iter().map(|s| s.hull).collect();
    let limit_end = slots.iter().filter(|s| s.loss || s.limit).count();
    let config_key = config_key(config);

    struct Ctx<'c> {
        exact_loss: Option<f64>,
        /// No control after the loss controls writes a tail input, so each loss leaf fixes its whole tail.
        tail_fixed: bool,
        /// That tail, below a loss leaf.
        known: Option<Tail>,
        limit_end: usize,
        exact_loss_fn: &'c dyn Fn(&Tunes) -> Result<Option<(f64, Tail)>, String>,
        _p: std::marker::PhantomData<&'c ()>,
    }
    #[allow(clippy::too_many_arguments)]
    fn recurse(
        depth: usize,
        acc: Contrib,
        ctx: &mut Ctx,
        slots: &[Slot],
        hulls: &[Contrib],
        suffix: &[Contrib],
        loss_controls: usize,
        chosen: &mut Vec<usize>,
        best: &mut Option<Row>,
        stats: &mut TuneStats,
        p: &Prepared,
        b: &Bounder,
        timing: &crate::boxeval::Sched,
        mains: usize,
        tunes_of: &dyn Fn(&[usize], usize) -> Tunes,
        exact: &dyn Fn(&Tunes) -> Result<Option<(f64, Tail)>, String>,
        config: &[(String, String)],
        config_key: &str,
        cost: f64,
    ) -> Result<(), String> {
        if depth == loss_controls {
            // Every loss control is set: the loss is exact now (the rest change only limit values and handling).
            let tunes = tunes_of(chosen, depth);
            stats.loss_leaves += 1;
            match (ctx.exact_loss_fn)(&tunes)? {
                None => return Ok(()),
                Some((loss, tail)) => {
                    if let Some(bst) = best.as_ref() {
                        if loss > bst.loss {
                            return Ok(());
                        }
                    }
                    if stats.cutoff.is_some_and(|c| loss > c) {
                        stats.cut = true;
                        return Ok(());
                    }
                    if stats.record_ties {
                        if stats.ties.len() < TIE_RECORD_CAP {
                            stats.ties.push((loss, tail.values()[0], (0..loss_controls).map(|i| (slots[i].node, slots[i].control, chosen[i])).collect()));
                        } else {
                            stats.ties_overflow = true;
                        }
                    }
                    ctx.exact_loss = Some(loss);
                    ctx.known = ctx.tail_fixed.then_some(tail);
                }
            }
        }
        // Loss-only tunings still set the limit controls first; the others hand them to `tail_tuning` too: they often
        // tie on the whole tail (a lone gun kick entry under an ADS limit walked 101^4 of them, 2026-12-23).
        let tail_start = if stats.loss_only { ctx.limit_end } else { loss_controls };
        if b.eval.objective.custom && depth == tail_start && depth < slots.len() && depth >= loss_controls && ctx.exact_loss.is_some() {
            if stats.loss_only {
                // Tiebreak-only controls write no loss or limit input: every completion meets the limits or none does.
                let tunes = tunes_of(chosen, depth);
                if let Some((loss, tail)) = exact(&tunes)? {
                    let row = Row { loss, tail, cost, config: config.to_vec(), tunes_key: tunes_key(&tunes), tunes, config_key: config_key.to_string() };
                    if best.as_ref().is_none_or(|bst| compare_rows(&row, bst) == Ordering::Less) {
                        if stats.record_ties { stats.own_tie = (0..loss_controls).map(|i| (slots[i].node, slots[i].control, chosen[i])).collect(); }
                        *best = Some(row);
                    }
                }
            } else if !(stats.stopped || stats.over_budget) {
                tail_tuning(depth, acc, slots, chosen, best, stats, p, b, timing, mains, tunes_of, exact, config, config_key, cost, ctx.exact_loss.unwrap(), ctx.known)?;
            }
            return Ok(());
        }
        if depth == ctx.limit_end && depth < slots.len() && b.eval.limits.any() {
            // Every limit input is set too: if these positions miss a limit, so does every completion.
            if exact(&tunes_of(chosen, depth))?.is_none() {
                return Ok(());
            }
        }
        if depth == slots.len() {
            stats.leaves += 1;
            if std::env::var_os("ACCEL_CHECK_BOUND").is_some() {
                // Soundness check: at a leaf the box is a point, so its bound must not exceed the exact score.
                let bnd = b.eval.bound(p, &acc.to_box(&b.weapon, timing.clone(), mains));
                if let (Some(bd), Some((l, h))) = (bnd, exact(&tunes_of(chosen, depth))?) {
                    if bd.loss > l || h.cmp_lex(&bd.tail) == Ordering::Less {
                        eprintln!("BOUND VIOLATION {config_key} bound ({}, {:?}) exact ({l}, {h:?})", bd.loss, bd.tail);
                    }
                }
                stats.checks += 1;
            }
            let tunes = tunes_of(chosen, depth);
            let Some((loss, tail)) = exact(&tunes)? else { return Ok(()) };
            let row = Row {
                loss,
                tail,
                cost,
                config: config.to_vec(),
                tunes_key: tunes_key(&tunes),
                tunes,
                config_key: config_key.to_string(),
            };
            if best.as_ref().is_none_or(|bst| compare_rows(&row, bst) == Ordering::Less) {
                if std::env::var_os("ACCEL_TRACE_TUNE").is_some() {
                    eprintln!("  improved at loss leaf {}: ({}, {:?})", stats.loss_leaves, row.loss, row.tail);
                }
                if stats.record_ties { stats.own_tie = (0..loss_controls).map(|i| (slots[i].node, slots[i].control, chosen[i])).collect(); }
                *best = Some(row);
            }
            return Ok(());
        }
        if stats.stopped || stats.over_budget {
            return Ok(());
        }
        if stats.budget.is_some_and(|b| stats.bounds >= b) {
            stats.over_budget = true;
            return Ok(());
        }
        if let (Some(n), Some(flag)) = (stats.stop_at_bounds, &stats.stop) {
            if stats.bounds >= n {
                flag.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
        if stats.deadline.is_some_and(|d| std::time::Instant::now() >= d)
            || stats.stop.as_ref().is_some_and(|s| s.load(std::sync::atomic::Ordering::Relaxed))
        {
            stats.stopped = true;
            return Ok(());
        }
        let restricted;
        // After a control that writes no limit input, the parent's narrowed hulls stand (`restrict`).
        let narrow = depth == 0 || slots[depth - 1].limited || b.eval.limits.pattern_max.is_some() || b.eval.limits.recoil_max.is_some();
        let (hulls, suffix) = if narrow && b.eval.limits.any() && depth + 1 < ctx.limit_end {
            let Some(r) = restrict(p, b, &acc, slots, hulls, depth, ctx.limit_end, timing, mains, &mut stats.bounds) else { return Ok(()) };
            restricted = r;
            (&restricted.0[..], &restricted.1[..])
        } else {
            (hulls, suffix)
        };
        let s = &slots[depth];
        // Best bound first, over blocks and positions: a block's bound holds for each of its positions, so a pruned
        // block needs no bound per position. `Err(j)`: block j; `Ok(k)`: position k. Last is best.
        type Child = (f64, Tail, Result<usize, usize>, Contrib);
        let mut children: Vec<Child> = Vec::with_capacity(s.positions.len());
        let expand = |of: Option<usize>, target: f64, children: &mut Vec<Child>, stats: &mut TuneStats| {
            let mut push = |child: Result<usize, usize>, part: &Contrib| {
                let next = acc.plus(part);
                stats.bounds += 1;
                if let Some(bound) = b.eval.bound_until(p, &next.plus(&suffix[depth + 1]).to_box(&b.weapon, timing.clone(), mains), target) {
                    children.push((bound.loss, bound.tail, child, next));
                }
            };
            match of {
                None if s.positions.len() > 2 * BLOCK => s.blocks.iter().enumerate().for_each(|(j, h)| push(Err(j), h)),
                None => s.positions.iter().for_each(|&k| push(Ok(k), &s.points[k])),
                Some(j) => s.positions.chunks(BLOCK).nth(j).unwrap().iter().for_each(|&k| push(Ok(k), &s.points[k])),
            }
            children.sort_by(|a, c| c.0.total_cmp(&a.0).then(c.1.total_cmp(&a.1)));
        };
        // The loss above which a tuning is of no use.
        let target = |best: &Option<Row>, stats: &TuneStats| best.as_ref().map_or(f64::INFINITY, |x| x.loss).min(stats.cutoff.unwrap_or(f64::INFINITY));
        expand(None, target(best, stats), &mut children, stats);
        while let Some((loss_lb, tail_lb, child, next)) = children.pop() {
            if stats.cutoff.is_some_and(|c| loss_lb > c) {
                stats.cut = true;
                continue;
            }
            // Rows rank by loss, tail, price: a box whose bounds already rank after a row holds nothing better.
            let after = |loss: f64, tail: &Tail| loss_lb > loss || loss_lb == loss && tail_lb.cmp_lex(tail) == Ordering::Greater;
            if let Some((loss, tail, price)) = &stats.beat {
                if after(*loss, tail) || loss_lb == *loss && cost > *price && tail_lb.cmp_lex(tail) == Ordering::Equal {
                    continue;
                }
            }
            if let Some(bst) = best.as_ref() {
                if loss_lb > bst.loss || !stats.loss_only && after(bst.loss, &bst.tail) {
                    continue;
                }
                // A pin whose tie record overflowed keeps only the exact loss (`pinned_loss` drops the ties and
                // the row's tail), so a child that can at best tie it adds nothing: skip the tie plateau.
                if stats.record_ties && stats.ties_overflow && loss_lb >= bst.loss {
                    continue;
                }
                // A proposal only needs a build to prune with: one that cannot beat its row's tail adds nothing. Ties
                // on ADS time (whole ms) walked 101^4 positions (M4A1, gun kick then ADS time: 4 s per proposal).
                if stats.loss_only && !stats.record_ties && ctx.exact_loss == Some(bst.loss)
                    && tail_lb.lift_first(bst.tail.values()[0]).cmp_lex(&bst.tail) != Ordering::Less {
                    continue;
                }
                if let Some(exact_loss) = ctx.exact_loss {
                    // Pins (`pinned_loss`: loss-only, recording ties) read only the loss and the primary key it
                    // fixes: once a row meets the limits at this loss, the other completions only change later
                    // entries. Proposals keep the full tail, whose value prunes, unless the loss fixes all of it
                    // (`tail_fixed`): then any tuning that meets the limits is as good.
                    if depth >= loss_controls && exact_loss == bst.loss && ((stats.loss_only && (stats.record_ties || ctx.tail_fixed)) || bst.tail.cmp_lex(&tail_lb) == Ordering::Less) {
                        continue;
                    }
                }
            }
            let k = match child {
                Ok(k) => k,
                Err(j) => {
                    expand(Some(j), target(best, stats), &mut children, stats);
                    continue;
                }
            };
            // Finer split trades before searching below this position (`Evaluator::loss_deep`).
            if depth < loss_controls {
                let target = target(best, stats);
                stats.bounds += 1;
                if target < f64::INFINITY && b.eval.loss_deep(p, &next.plus(&suffix[depth + 1]).to_box(&b.weapon, timing.clone(), mains), target).is_some_and(|l| l > target) {
                    stats.cut |= stats.cutoff.is_some_and(|c| c <= target);
                    continue;
                }
            }
            chosen[depth] = k;
            let saved = ctx.exact_loss;
            recurse(depth + 1, next, ctx, slots, hulls, suffix, loss_controls, chosen, best, stats, p, b, timing, mains, tunes_of, exact, config, config_key, cost)?;
            ctx.exact_loss = saved;
        }
        Ok(())
    }
    let tail_fixed = b.eval.objective.custom && !slots[loss_controls..].iter().any(|s| s.handling)
        && !mounted.iter().any(|n| b.nodes[n.node].timing_tuned);
    let mut ctx = Ctx { exact_loss: None, tail_fixed, known: None, limit_end, exact_loss_fn: &exact_loss, _p: std::marker::PhantomData };
    let (t0, bounds0, leaves0) = (std::time::Instant::now(), stats.bounds, stats.loss_leaves);
    let trace = |best: &Option<Row>, stats: &TuneStats, kind: &str| {
        if std::env::var_os("ACCEL_TRACE_TUNE").is_some() && t0.elapsed().as_millis() >= 100 {
            let shape: Vec<String> = slots.iter().enumerate().map(|(i, s)| format!("{}{}:{}", if i < loss_controls { "L" } else if s.limit { "M" } else { "" }, s.tune_id.rsplit(":tune:").next().unwrap_or(""), s.positions.len())).collect();
                eprintln!("slow {kind} tuning {} ms, {} bounds, {} loss leaves, {} ties, best {:?}: {config_key} [{}]", t0.elapsed().as_millis(), stats.bounds - bounds0, stats.loss_leaves - leaves0, ties.map_or(0, |t| t.len()), best.as_ref().map(|r| (r.loss, r.tail)), shape.join(" "));
        }
    };
    if let Some(ties) = ties {
        // Only loss-optimal tunings can be best: tune the remaining controls under each.
        for tie in ties {
            let mut acc = fixed;
            for (i, s) in slots.iter().enumerate().take(loss_controls) {
                let &(_, _, k) = tie.iter().find(|(n, c, _)| *n == s.node && *c == s.control).ok_or("tie does not match the layout's loss controls")?;
                chosen[i] = k;
                acc = acc.plus(&s.points[k]);
            }
            if tie.len() != loss_controls {
                return Err("tie does not match the layout's loss controls".into());
            }
            ctx.exact_loss = None;
            recurse(loss_controls, acc, &mut ctx, &slots, &hulls, &suffix, loss_controls, &mut chosen, &mut best, stats, p, b, &timing, mains, &tunes_of, &exact, config, &config_key, cost)?;
        }
        trace(&best, stats, "tied");
        return Ok(best);
    }
    stats.root_loss = f64::NEG_INFINITY;
    if stats.record_ties {
        let target = stats.cutoff.unwrap_or(f64::INFINITY);
        if let Some(l) = b.eval.loss_deep(p, &fixed.plus(&suffix[0]).to_box(&b.weapon, timing.clone(), mains), target) {
            stats.root_loss = l;
            if l > target {
                stats.cut = true;
                return Ok(None);
            }
        }
    }
    recurse(0, fixed, &mut ctx, &slots, &hulls, &suffix, loss_controls, &mut chosen, &mut best, stats, p, b, &timing, mains, &tunes_of, &exact, config, &config_key, cost)?;
    trace(&best, stats, if stats.loss_only { "pinned" } else { "full" });
    Ok(best)
}

/// Soundness sampling: one random tuning of a layout. Returns the point contribution (fixed parts plus the
/// chosen grid points), the tunes, and the exact (loss, handling), when the layout can be scored.
pub fn sample_point(p: &Prepared, b: &Bounder, mounted: &[MountedNode], next: &mut dyn FnMut(usize) -> usize) -> Result<Option<(Contrib, crate::boxeval::Sched, Tunes, (f64, Tail))>, String> {
    let m = &p.model;
    let timing = b.layout_timing(p, &mounted.iter().map(|x| x.node).collect::<Vec<_>>());
    if let crate::boxeval::Timing::Infeasible = timing.chart {
        return Ok(None);
    }
    let mut acc = Contrib::zero();
    let mut tunes: Tunes = HashMap::new();
    for mn in mounted {
        let info = &b.nodes[mn.node];
        acc = acc.plus(&info.fixed);
        let path = m.mounts.nodes[mn.node].path.as_str();
        for c in &info.controls {
            let k = next(c.grid.len());
            acc = acc.plus(&c.points[k]);
            tunes.entry(path.to_string()).or_default().insert(c.tune_id.clone(), c.grid[k]);
        }
    }
    Ok(b.exact(p, mounted, &tunes)?.map(|e| (acc, timing, tunes, e)))
}

/// Text that decides key order between two positions of one control (the value is followed by `]`).
fn key_text(v: f64) -> String {
    js_number(v) + "]"
}

/// Grid indices with distinct contributions: of each set of identical contributions, the index whose key text
/// sorts first, in grid order of first occurrence.
pub fn distinct_positions(grid: &[f64], points: &[Contrib]) -> Vec<usize> {
    // Ordered, not hashed: most positions differ in the first few numbers of hundreds.
    let mut seen: std::collections::BTreeMap<Vec<u64>, usize> = Default::default();
    let mut groups: Vec<usize> = Vec::new();
    for k in 0..grid.len() {
        let bits = points[k].bits();
        match seen.get(&bits) {
            Some(&g) => {
                if key_text(grid[k]) < key_text(grid[groups[g]]) {
                    groups[g] = k;
                }
            }
            None => {
                seen.insert(bits, groups.len());
                groups.push(k);
            }
        }
    }
    groups
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn js_numbers() {
        assert_eq!(js_number(5.0), "5");
        assert_eq!(js_number(-0.0), "0");
        assert_eq!(js_number(0.25), "0.25");
        assert_eq!(js_number(-12.5), "-12.5");
        assert_eq!(js_number(1e-7), "1e-7");
        assert_eq!(js_number(1.5e21), "1.5e+21");
        assert_eq!(js_number(0.1 + 0.2), "0.30000000000000004");
    }
}
