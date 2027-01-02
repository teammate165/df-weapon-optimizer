//! The bound of a search node: the decided parts' rows, plus per open slot what its choices can still add within the budget.
use std::sync::Arc;
use crate::bounds::Evaluator;
use crate::fold::{self, Tunes};
use crate::legal::{Legality, Session, UNDECIDED};
use crate::model::{Modifier, Ref};
use crate::objective::{Tail, MAX_TERMS};
use crate::rows::{BoxIn, Contrib, Rows, Sched, Timing};
use crate::scorer::{MountedNode, Prepared};
use crate::tables::{Bits, Levels, Table};
use std::collections::HashMap;

/// Most goal values, and products on the way to them, that `Bounder::list_goal_values` lists.
const GOAL_VALUES: usize = 100_000;

/// Rounds of `dearest` per node bound (one loss bound each).
const DEAREST_STEPS: usize = 6;

/// A property of each node, and of each (group, slot) with all it carries.
#[derive(Default)]
#[derive(Clone)]
struct Flags {
    node: Vec<bool>,
    slot: Vec<Vec<bool>>,
}

/// What `Bounder::visit` collects.
#[derive(Default)]
struct Visit {
    /// Undecided slots, as (group, slot).
    open: Vec<(usize, usize)>,
    /// The certainly mounted items that touch a loss input.
    core: Vec<usize>,
    /// Can a decided slot whose item is still open change a loss input, and one other than through a main?
    uncertain_main: bool,
    uncertain: bool,
    /// When asked for: the certainly mounted items with sliders, whose own sliders are then left out.
    bare: Option<Vec<usize>>,
}

/// The parts' rows with a budget and a request's bounds.
#[derive(Clone)]
pub struct Bounder {
    pub eval: Evaluator,
    rows: Arc<Rows>,
    pub levels: Levels,
    pub budget: f64,
    /// The budget, or less where a search looks for ever cheaper builds (f64 bits). It only falls.
    spend: Arc<std::sync::atomic::AtomicU64>,
    /// Per (group, slot).
    tables: Arc<Vec<Vec<Table>>>,
    /// Every (loss, first key) a build can have, ascending, when few enough to list (`list_goal_values`).
    goal_values: Option<Vec<(f64, f64)>>,
    /// Can change no loss input at all: no loss target, no main feeding one, no firing schedule the loss reads, no profile
    /// reference. Completions that differ only in such parts share one exact loss when they score. The schedule is read by the
    /// chart pattern (weighted or capped) and the kick's fade; otherwise it only decides whether a layout scores, which the
    /// leaves check. Tuned schedules stay conservative.
    loss_free: Flags,
    /// The same for the Custom goal alone, limit inputs left out (`goal_core`). Empty when no request needs it.
    goal_free: Flags,
    /// Loss-free apart from curve-mapped mains, which add whole numbers: such a part leaves the loss unchanged wherever every
    /// loss mapping is constant over the main's range (`node`).
    main_only: Flags,
}

impl std::ops::Deref for Bounder {
    type Target = Rows;
    fn deref(&self) -> &Rows {
        &self.rows
    }
}

impl Bounder {
    /// `rows` must follow `legality` (`Rows::bind`): what it dropped is not in the tables.
    pub fn new(p: &Prepared, legality: &Legality, rows: Arc<Rows>, eval: Evaluator, budget: f64) -> Result<Bounder, String> {
        let mounts = &p.model.mounts;
        let bought: HashMap<(&str, &str), f64> = mounts.players.iter().zip(&legality.player_choice)
            .filter(|(player, choice)| match &player.var { Ref::Var(_) => choice.is_some(), Ref::Const(v) => *v != 0.0 })
            .filter_map(|(player, _)| Some(((player.path.as_str(), player.item.as_str()), player.cost?))).collect();
        let levels = Levels::new(bought.values().copied(), budget)?;
        let mut b = Bounder { eval, rows, levels, budget, spend: Arc::new(budget.to_bits().into()), tables: Arc::default(), goal_values: None, loss_free: Flags::default(), goal_free: Flags::default(), main_only: Flags::default() };
        b.goal_values = b.list_goal_values(p);
        b.flag();
        // What each node costs to mount: its price when it can be bought, nothing when it comes with its host.
        let costs: Vec<Vec<usize>> = mounts.nodes.iter().map(|n| {
            let price = bought.get(&(n.path.as_str(), n.item.as_str())).map(|&c| levels.of(c));
            price.into_iter().chain((!matches!(n.default_mounted, Ref::Const(v) if v == 0.0)).then_some(0)).collect()
        }).collect();
        let mut tables = b.slots.iter().map(|row| vec![Table::zero(1); row.len()]).collect();
        let mut done: Vec<Option<Table>> = vec![None; b.slots.len()];
        for g in 0..b.slots.len() { b.fill(g, &costs, &mut tables, &mut done, 0); }
        b.tables = Arc::new(tables);
        Ok(b)
    }

    /// The tables of group `g`'s slots and of all it carries; `done`: of whole groups.
    fn fill(&self, g: usize, costs: &[Vec<usize>], tables: &mut Vec<Vec<Table>>, done: &mut Vec<Option<Table>>, depth: usize) {
        if done[g].is_some() || depth > 16 { return; }
        let mut whole = Table::zero(self.levels.count);
        for k in 0..self.slots[g].len() {
            let rows = &self.rows;
            let list = &rows.slots[g][k].1;
            for c in list.iter().filter_map(|&n| rows.nodes[n].child) { self.fill(c, costs, tables, done, depth + 1); }
            let slot = Table::slot(self.levels.count, list.iter().flat_map(|&n| costs[n].iter().map(move |&cost| (n, cost)))
                .map(|(n, cost)| (&rows.nodes[n].contrib, rows.nodes[n].child.and_then(|c| done[c].as_ref()), cost)));
            whole = whole.compose(&slot);
            tables[g][k] = slot;
        }
        done[g] = Some(whole);
    }

    fn flags(&self, node: Vec<bool>) -> Flags {
        fn all(b: &Bounder, node: &[bool], list: &[usize], depth: usize) -> bool {
            depth <= 16 && list.iter().all(|&n| node[n] && b.nodes[n].child.is_none_or(|c| b.slots[c].iter().all(|(_, list)| all(b, node, list, depth + 1))))
        }
        Flags { slot: self.slots.iter().map(|row| row.iter().map(|(_, list)| all(self, &node, list, 0)).collect()).collect(), node }
    }

    fn flag(&mut self) {
        let eval = &self.eval;
        let schedule_read = eval.uses_timing();
        let free = |targets: &[usize], mains: &[bool]| -> Vec<bool> {
            self.nodes.iter().map(|n| n.contrib.loss_free(targets, mains) && (!n.timing_writer || !schedule_read) && !n.timing_tuned && !n.writes_reference).collect()
        };
        let targets = eval.loss_targets();
        let loss_free = free(&targets, &eval.loss_mains());
        // Off under floors and stat limits, which read mains (or more) for eligibility, so a flat mapping would not make
        // completions interchangeable. Custom: only when the first entry is a detailed stat that reads no main target, so it
        // reads mains through the curve mappings `loss_mappings_flat` checks (later entries play Handling's part).
        let custom_ok = !eval.objective.custom || matches!(eval.objective.primary, crate::objective::Term::Detailed { .. }) && eval.primary_reads().iter().all(|t| !eval.mains.contains(t));
        let allowed = !eval.limits.any() && custom_ok;
        let main_only: Vec<bool> = free(&targets, &vec![false; eval.mains.len()]).into_iter().zip(&loss_free).zip(&self.nodes)
            .map(|((x, &free), n)| free || allowed && x && n.controls.iter().all(|c| !c.loss)).collect();
        let goal = (eval.objective.custom && eval.limits.any() && !eval.objective.has_recoil()).then(|| {
            let goal = eval.core_loss_targets();
            free(&goal, &eval.mains_feeding(&goal))
        });
        (self.loss_free, self.main_only) = (self.flags(loss_free), self.flags(main_only));
        if let Some(goal) = goal { self.goal_free = self.flags(goal); }
    }

    /// Follow `Legality::reorder`, before the rows are shared: only the slots and the activation variables name decisions.
    pub fn bind(&mut self, p: &Prepared, legality: &Legality) {
        Arc::get_mut(&mut self.rows).expect("rows are shared").bind(p, legality);
    }

    /// The same bounds with another budget. The rows know no price, nor any limit's value.
    pub fn with_budget(&self, p: &Prepared, legality: &Legality, budget: f64) -> Result<Bounder, String> {
        if budget == self.budget { Ok(Bounder { spend: Arc::new(budget.to_bits().into()), ..self.clone() }) } else { Bounder::new(p, legality, self.rows.clone(), self.eval.clone(), budget) }
    }

    pub fn slot_influence(&self, p: &Prepared, decision: usize) -> f64 {
        let r = self.levels.count - 1;
        let base = self.eval.bound_unlimited(p, &Contrib::zero().to_box(&self.weapon, Sched::unknown(), self.mains)).map_or(f64::NAN, |b| b.loss);
        let mut best: f64 = 0.0;
        for (g, row) in self.slots.iter().enumerate() {
            for (k, (d, _)) in row.iter().enumerate() {
                if *d == Some(decision) {
                    let c = &self.tables[g][k].cells[r];
                    let b = self.eval.bound_unlimited(p, &c.to_box(&self.weapon, Sched::unknown(), self.mains)).map_or(f64::NAN, |b| b.loss);
                    best = best.max(base - b);
                }
            }
        }
        best
    }

    /// As `slot_influence`, for the first tiebreak entry (the tail's second value; 0 when there is none). Orders
    /// slots of equal loss influence: a Custom list's tiebreak is then bounded tightly early.
    pub fn slot_tail_influence(&self, p: &Prepared, decision: usize) -> f64 {
        let r = self.levels.count - 1;
        let second = |c: &Contrib| self.eval.bound_unlimited(p, &c.to_box(&self.weapon, Sched::unknown(), self.mains)).and_then(|b| b.tail.values().get(1).copied());
        let Some(base) = second(&Contrib::zero()) else { return 0.0 };
        let mut best: f64 = 0.0;
        for (g, row) in self.slots.iter().enumerate() {
            for (k, (d, _)) in row.iter().enumerate() {
                if *d == Some(decision) {
                    if let Some(b) = second(&self.tables[g][k].cells[r]) {
                        if (base - b).is_finite() {
                            best = best.max(base - b);
                        }
                    }
                }
            }
        }
        best
    }

    /// How far a decision group's slot table (at the full budget, under any host) can lower the stock loss
    /// bound on its own: a static measure of how much leaving the slot open loosens bounds.
    /// Can deciding this group change the loss? False when every slot it decides holds loss-free choices only.
    /// Influence counts improvements only, so a group that can only worsen the loss scores 0 like a loss-free one.
    pub fn decision_touches_loss(&self, decision: usize) -> bool {
        self.slots.iter().enumerate().any(|(g, row)| {
            row.iter().enumerate().any(|(k, (d, _))| *d == Some(decision) && !self.loss_free.slot[g][k])
        })
    }

    /// Per slot node: the decision groups its activation reads, and the decision groups it carries (its own slot's
    /// group and every group in its subtree). A group read by an item's activation switches those groups' items on
    /// or off (decision order, research note 16).
    pub fn activation_links(&self, legality: &Legality) -> Vec<(Vec<usize>, Vec<usize>)> {
        fn under(b: &Bounder, n: usize, out: &mut Vec<usize>, depth: usize) {
            let Some(child) = b.nodes[n].child else { return };
            if depth > 16 {
                return;
            }
            for (d, list) in &b.slots[child] {
                out.extend(*d);
                for &m in list {
                    under(b, m, out, depth + 1);
                }
            }
        }
        let mut links = Vec::new();
        for row in &self.slots {
            for (d, list) in row {
                for &n in list {
                    let mut carried: Vec<usize> = d.iter().copied().collect();
                    under(self, n, &mut carried, 0);
                    links.push((legality.atom_groups(self.nodes[n].active), carried));
                }
            }
        }
        links
    }

    /// The bound of a search node, plus its reachable cost levels (total, including the selected cost).
    pub fn node(&self, p: &Prepared, s: &mut Session, selected_cost: f64) -> NodeBound {
        self.node_with(p, s, selected_cost, f64::INFINITY, None)
    }

    /// `target`: a loss bound above it needs no more refining (`Evaluator::bound_until`).
    ///
    /// `dearest(loss, open_costs)` ties price to score (Balanced): the highest open cost level at which a completion
    /// with that loss could still win, or None. Levels above it are dropped and the loss is bounded again at the
    /// lower spend, until neither moves. The result then covers only the completions that could still win.
    #[allow(clippy::type_complexity)]
    pub fn node_with(&self, p: &Prepared, s: &mut Session, selected_cost: f64, target: f64,
        dearest: Option<&dyn Fn(f64, &Bits) -> Option<usize>>) -> NodeBound {
        let Some(r) = self.affordable(selected_cost) else { return NodeBound::infeasible() };
        let mut v = Visit::default();
        let total = self.visit(s, self.root, 0, true, &mut v);
        let Visit { open, mut core, .. } = v;
        let mut acc = total;
        let selected = self.levels.of(selected_cost);
        let mut costs = Bits::new(self.levels.count);
        costs.set(0);
        for &(g, slot) in &open {
            let t = &self.tables[g][slot];
            acc = acc.plus(&t.cells[r]);
            costs = costs.minkowski(&t.costs, r);
        }
        let timing = self.sched(p, &self.eval, &mut |n| s.atom_bounds(self.nodes[n].active));
        // Pinned: every completion shares one exact loss. Open (or uncertain) choices may still move curve-mapped
        // mains when every loss mapping is constant over the whole range those mains can take here, including the
        // decided part alone (the representative `pinned_loss` scores): main values are integer sums, so the mapped
        // inputs are the same constant, and these choices write no other loss input.
        let main_open = v.uncertain_main || open.iter().any(|&(g, k)| !self.loss_free.slot[g][k]);
        let bx = acc.to_box(&self.weapon, timing.clone(), self.mains);
        let mut bound = self.eval.bound_until(p, &bx, target);
        let own = bound.as_ref().map_or(f64::INFINITY, |b| b.loss);
        let mut plateau = None;
        let pinned = !v.uncertain
            && (matches!(timing.chart, Timing::Known(_)) || !self.eval.uses_timing())
            && open.iter().all(|&(g, k)| self.main_only.slot[g][k])
            && (!main_open || {
                let (with, alone) = (acc.plus(&self.weapon), total.plus(&self.weapon));
                let range: Vec<(i64, i64)> = (0..self.mains)
                    .map(|k| (with.main(k).0.min(alone.main(k).0), with.main(k).1.max(alone.main(k).1)))
                    .collect();
                // The constants join the pin cache key: a core shares its exact loss only with nodes whose mapped
                // loss inputs are the same constants (another flat stretch of a curve has another value).
                let flat = self.eval.loss_mappings_flat(&range).or_else(|| {
                    let (values, found) = self.plateau(p, &bx, &range, &alone, own)?;
                    plateau = Some(found);
                    Some(values)
                });
                match flat {
                    Some(values) => {
                        core.push(usize::MAX);
                        core.extend(values.iter().map(|v| v.to_bits() as usize));
                        true
                    }
                    None => false,
                }
            });
        if let (Some(dearest), Some(b), false) = (dearest, bound.as_mut(), pinned) {
            let mut top = r;
            for _ in 0..DEAREST_STEPS {
                let Some(level) = dearest(b.loss, &costs) else { return NodeBound::infeasible() };
                if level >= top {
                    break;
                }
                top = level;
                costs.clear_above(top);
                let acc = open.iter().fold(total, |a, &(g, k)| a.plus(&self.tables[g][k].cells[top]));
                let Some(x) = self.eval.bound(p, &acc.to_box(&self.weapon, timing.clone(), self.mains)) else { return NodeBound::infeasible() };
                b.loss = b.loss.max(x.loss);
            }
        }
        // The bound sits just below an exact value, so builds that only tie the best row stayed alive (M4A1 lowest
        // shake under a band: 2.2M nodes, gap 1e-12): raise it to the least value a build can have.
        if let (Some(values), Some(b)) = (&self.goal_values, bound.as_mut()) {
            let key = b.tail.values()[0];
            let Some(&(loss, key)) = values.get(values.partition_point(|v| v.0 < b.loss || v.1 < key)) else { return NodeBound::infeasible() };
            b.loss = loss;
            b.tail = b.tail.lift_first(key);
        }
        match bound {
            None => NodeBound::infeasible(),
            Some(b) => NodeBound {
                loss: b.loss,
                tail: b.tail,
                selected,
                costs,
                feasible: true,
                plateau,
                core: pinned.then(|| {
                    // Sort the items only; a flat-mapping suffix (after `usize::MAX`) keeps its order.
                    let items = core.iter().position(|&x| x == usize::MAX).unwrap_or(core.len());
                    core[..items].sort_unstable();
                    core
                }),
            },
        }
    }

    /// Plateau pin (`pruning_proofs.md`, "Plateau pins"): the open choices move only curve-mapped mains, and the loss mappings vary
    /// over `range` but not over the largest box around the decided part alone (`alone`). Returns that box's mapped values, and the
    /// box; None when the builds off it leave the node's bound at its `own`. M4A1 camera only: nodes whose rail patches push stability past the curve's clamp stayed open (2026-12-07); without it
    /// such questions walk twice the nodes.
    fn plateau(&self, p: &Prepared, bx: &BoxIn, range: &[(i64, i64)], alone: &Contrib, own: f64) -> Option<(Vec<f64>, Plateau)> {
        let mut mains = range.to_vec();
        for (k, &(lo, hi)) in range.iter().enumerate() {
            let same = |t: i64| self.eval.loss_mappings_equal(k, t, t + 1);
            let (mut a, mut z) = (alone.main(k).0.max(lo), alone.main(k).1.min(hi));
            if a > z || !(a..z).all(same) {
                return None;
            }
            while a > lo && same(a - 1) {
                a -= 1;
            }
            while z < hi && same(z) {
                z += 1;
            }
            mains[k] = (a, z);
        }
        let values = self.eval.loss_mappings_flat(&mains)?;
        // The rest of the box: one slab per main and side, the others at their full range.
        let mut off = f64::INFINITY;
        for (k, &(a, z)) in mains.iter().enumerate() {
            for (x, y) in [(bx.mains[k].0, a - 1), (z + 1, bx.mains[k].1)] {
                if x <= y {
                    let mut slab = bx.clone();
                    slab.mains[k] = (x, y);
                    off = off.min(self.eval.bound_until(p, &slab, own).map_or(f64::INFINITY, |b| b.loss));
                    if off <= own {
                        return None;
                    }
                }
            }
        }
        Some((values, Plateau { mains, off }))
    }

    /// Do a layout's mains lie on the plateau under every tuning? `Bounder::plateau` can count an open slot's default part, which
    /// the decided parts alone do not mount.
    pub fn on_plateau(&self, mounted: &[MountedNode], plateau: &Plateau) -> bool {
        let c = mounted.iter().fold(self.weapon, |a, m| a.plus(&self.nodes[m.node].contrib));
        plateau.mains.iter().enumerate().all(|(k, &(lo, hi))| lo <= c.main(k).0 && c.main(k).1 <= hi)
    }

    /// Every (loss, first key) a build can have, ascending, when the first entry reads one target that only fixed Mult_C
    /// factors and at most one main-attribute curve write (camera shake): the factors' float products in mount order,
    /// at most one part per slot, times each curve value. None when anything else writes the target, or there are more
    /// than `GOAL_VALUES` (proof in `docs/optimization/pruning_proofs.md`, "Goal values").
    fn list_goal_values(&self, p: &Prepared) -> Option<Vec<(f64, f64)>> {
        let m = &p.model;
        let reads = self.eval.primary_reads();
        let [target] = reads[..] else { return None };
        let curve = self.eval.goal_curve(target)?;
        let factors = |ops: &[crate::model::Op]| -> Option<Vec<f64>> {
            ops.iter().filter(|op| op.writes.contains(&target))
                .map(|op| (op.modifier == Modifier::MultC && op.laser.is_none() && op.value.is_finite()).then_some(op.value))
                .collect()
        };
        let tuned = |control: &crate::model::Control| control.functions.iter().any(|f| f.writes.contains(&target));
        if m.controls.values().flatten().any(tuned) {
            return None;
        }
        let mut writers = Vec::new();
        for (i, n) in m.mounts.nodes.iter().enumerate() {
            let f = factors(&m.items.get(&n.item)?.ops)?;
            if !f.is_empty() {
                writers.push((self.rank[i], n.path.as_str(), f));
            }
        }
        writers.sort_by_key(|w| w.0);
        let mut paths: Vec<&str> = writers.iter().map(|w| w.1).collect();
        paths.sort();
        paths.dedup();
        if paths.len() > 64 || writers.iter().any(|w| w.0 == usize::MAX) {
            return None;
        }
        // (product's bits, slots used)
        let start = factors(&m.weapon_ops)?.iter().fold(1.0, |x, f| x * f);
        let mut products = std::collections::HashSet::from([(start.to_bits(), 0u64)]);
        for (_, path, f) in &writers {
            let bit = 1u64 << paths.binary_search(path).unwrap();
            let with: Vec<(u64, u64)> = products.iter().filter(|x| x.1 & bit == 0)
                .map(|x| (f.iter().fold(f64::from_bits(x.0), |x, f| x * f).to_bits(), x.1 | bit)).collect();
            products.extend(with);
            if products.len() > GOAL_VALUES {
                return None;
            }
        }
        let mut products: Vec<u64> = products.into_iter().map(|x| x.0).collect();
        products.sort_unstable();
        products.dedup();
        if products.len() * curve.len() > GOAL_VALUES {
            return None;
        }
        let mut out = Vec::with_capacity(products.len() * curve.len());
        for x in products {
            for c in &curve {
                out.push(self.eval.goal_at(target, f64::from_bits(x) * c)?);
            }
        }
        out.sort_by(|a, b| a.1.total_cmp(&b.1));
        out.dedup();
        Some(out)
    }

    /// The mounted items that decide the Custom goal's value, when nothing open can change it, stat limits aside: every
    /// completion then has the goal value of the decided part (at equal loss controls). None when something can, or
    /// when goal cores are off.
    pub fn goal_core(&self, s: &mut Session) -> Option<Vec<usize>> {
        fn walk(b: &Bounder, s: &mut Session, g: usize, depth: usize, core: &mut Vec<usize>) -> bool {
            if depth > 16 {
                return false;
            }
            for (k, (decision, list)) in b.slots[g].iter().enumerate() {
                if b.goal_free.slot[g][k] {
                    continue;
                }
                if decision.is_some_and(|d| s.assignment[d] == UNDECIDED) {
                    return false;
                }
                let (mut possible, mut definite) = (Vec::new(), false);
                for &n in list {
                    let (lo, hi) = s.atom_bounds(b.nodes[n].active);
                    if hi == 1 {
                        possible.push(n);
                        definite |= lo == 1;
                    }
                }
                if possible.is_empty() {
                    continue;
                }
                if possible.len() > 1 || !definite {
                    return false;
                }
                if !b.goal_free.node[possible[0]] {
                    core.push(possible[0]);
                }
                if b.nodes[possible[0]].child.is_some_and(|c| !walk(b, s, c, depth + 1, core)) {
                    return false;
                }
            }
            true
        }
        let mut core = Vec::new();
        let decided = !self.goal_free.node.is_empty() && walk(self, s, self.root, 0, &mut core);
        core.sort_unstable();
        decided.then_some(core)
    }

    /// The class of a core (without plateau values): equal for cores whose tunings differ only by the order of float sums.
    pub fn alike(&self, core: &[usize]) -> Vec<usize> {
        let mut class: Vec<usize> = core.iter().map(|&n| self.twin[n]).collect();
        class.sort_unstable();
        class
    }

    /// The decided parts' sum. `single`: no other part may take the place of group `g`'s host.
    fn visit(&self, s: &mut Session, g: usize, depth: usize, single: bool, v: &mut Visit) -> Contrib {
        let mut acc = Contrib::zero();
        if depth > 16 {
            return acc;
        }
        for (k, (decision, list)) in self.slots[g].iter().enumerate() {
            if decision.is_some_and(|d| s.assignment[d] == UNDECIDED) {
                v.open.push((g, k));
                continue;
            }
            let (mut possible, mut definite) = (Vec::new(), false);
            for &n in list {
                let (lo, hi) = s.atom_bounds(self.nodes[n].active);
                if hi == 1 {
                    possible.push(n);
                    definite |= lo == 1;
                }
            }
            let mut below = |n: usize, s: &mut Session, single: bool| self.nodes[n].child.map(|c| self.visit(s, c, depth + 1, single, v));
            if let (&[n], true) = (&possible[..], definite) {
                let child = below(n, s, single);
                if !self.loss_free.node[n] {
                    v.core.push(n);
                }
                let mut own = &self.nodes[n].contrib;
                if let Some(items) = v.bare.as_mut().filter(|_| single && !self.nodes[n].controls.is_empty()) {
                    items.push(n);
                    own = &self.nodes[n].fixed;
                }
                acc = acc.plus(&child.map_or(*own, |c| own.plus(&c)));
            } else if !possible.is_empty() {
                let mut hull = (!definite).then(Contrib::zero);
                for &n in &possible {
                    let c = below(n, s, false).map_or(self.nodes[n].contrib, |c| self.nodes[n].contrib.plus(&c));
                    hull = Some(hull.map_or(c, |h| h.hull(&c)));
                }
                acc = acc.plus(&hull.unwrap());
                v.uncertain |= possible.iter().any(|&n| !self.main_only.node[n]);
                v.uncertain_main |= possible.iter().any(|&n| !self.loss_free.node[n]);
            }
        }
        acc
    }

    /// What every completion of the session's assignment within the remaining budget adds up to, with the certainly mounted
    /// items' own sliders left out: (that box, the schedule, the items with sliders). None over budget.
    pub fn open_part(&self, p: &Prepared, s: &mut Session, selected_cost: f64) -> Option<(Contrib, Sched, Vec<usize>)> {
        let r = self.affordable(selected_cost)?;
        let mut v = Visit { bare: Some(Vec::new()), ..Visit::default() };
        let acc = self.visit(s, self.root, 0, true, &mut v);
        let acc = v.open.iter().fold(acc, |a, &(g, k)| a.plus(&self.tables[g][k].cells[r]));
        Some((acc, self.sched(p, &self.eval, &mut |n| s.atom_bounds(self.nodes[n].active)), v.bare.unwrap()))
    }

    pub fn spend(&self) -> f64 {
        f64::from_bits(self.spend.load(std::sync::atomic::Ordering::Relaxed))
    }

    /// From now on only builds below this price (prices are whole numbers).
    pub fn spend_below(&self, price: f64) {
        self.spend.fetch_min((price - 1.0).max(0.0).to_bits(), std::sync::atomic::Ordering::Relaxed);
    }

    /// The price level that what is left pays for.
    fn affordable(&self, selected_cost: f64) -> Option<usize> {
        let remaining = ((self.spend() - selected_cost) / self.levels.step).floor();
        (remaining >= 0.0).then(|| (remaining as usize).min(self.levels.count - 1))
    }

    /// The exact (loss, handling) of a layout under a tuning, or None when it cannot be scored or misses a stat
    /// limit (`detailedViolation !== 0`).
    pub fn exact(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes) -> Result<Option<(f64, Tail)>, String> {
        self.exact_with(p, mounted, tunes, true)
    }

    /// The exact (loss, handling) ignoring stat limits.
    pub fn exact_unlimited(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes) -> Result<Option<(f64, Tail)>, String> {
        self.exact_with(p, mounted, tunes, false)
    }

    fn exact_with(&self, p: &Prepared, mounted: &[MountedNode], tunes: &Tunes, check_limits: bool) -> Result<Option<(f64, Tail)>, String> {
        let state = fold::evaluate(p, mounted, tunes)?;
        let Ok(c) = crate::scorer::components(p, &state) else { return Ok(None) };
        let limits = &self.eval.limits;
        if check_limits && limits.any() {
            if !limits.meets(p, &state, &c)? {
                return Ok(None);
            }
        }
        // Custom lists read no recoil term unless they list perceived recoil (their weights may all be zero, which `objectives` refuses).
        let recoil = if self.eval.objective.custom && !self.eval.objective.has_recoil() { (0.0, 0.0) } else { crate::scorer::objectives(&c, &p.baseline, &self.eval.weights, &p.model.perceived)? };
        if check_limits && limits.recoil_max.is_some_and(|cap| !(recoil.0 <= cap)) {
            return Ok(None);
        }
        self.eval.objective.exact(p, &state, recoil)
    }

}

#[derive(Clone, Debug)]
pub struct NodeBound {
    pub loss: f64,
    pub tail: Tail,
    /// Selected (purchased) cost level.
    pub selected: usize,
    /// Reachable additional cost levels of the open part.
    pub costs: Bits,
    pub feasible: bool,
    /// When every completion has the same loss (nothing open can change a loss input): the mounted items that
    /// determine it.
    pub core: Option<Vec<usize>>,
    /// Only the completions on this plateau do.
    pub plateau: Option<Plateau>,
}

/// Where the loss mappings are flat around the decided parts.
#[derive(Clone, Debug)]
pub struct Plateau {
    pub mains: Vec<(i64, i64)>,
    /// No completion off it has less loss.
    pub off: f64,
}

impl NodeBound {
    pub fn infeasible() -> NodeBound {
        NodeBound { loss: f64::INFINITY, tail: Tail::infinite(MAX_TERMS as u8), selected: 0, costs: Bits::new(1), feasible: false, core: None, plateau: None }
    }
}
