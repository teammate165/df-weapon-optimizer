//! A layout's best tuning (spec §5.4): a branch-and-bound sub-search over every grid position of every scored
//! control of the mounted items, pruned by the same box bound, with exact native scoring at the leaves.
//! The result is the layout's best row in the ordinary order: loss, then handling, then the canonical tuning key.
use crate::bound::{Bounder, Contrib};
use crate::fold::{self, Tunes};
use crate::scorer::{components, objectives, MountedNode, Prepared};
use std::cmp::Ordering;
use std::collections::HashMap;

/// A scored build.
#[derive(Clone, Debug)]
pub struct Row {
    pub loss: f64,
    pub handling: f64,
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
    if a.handling != b.handling {
        return if a.handling < b.handling { Ordering::Less } else { Ordering::Greater };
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
    hull: Contrib,
    loss: bool,
}

#[derive(Default)]
pub struct TuneStats {
    pub leaves: u64,
    pub bounds: u64,
    pub checks: u64,
}

/// A layout's controls: (timing, fixed contribution, slots ordered loss controls first, loss-control count,
/// suffix hulls). None when the layout cannot fire.
#[allow(clippy::type_complexity)]
fn layout_slots<'a>(p: &'a Prepared, b: &'a Bounder, mounted: &[MountedNode]) -> Option<(crate::boxeval::Timing, Contrib, Vec<Slot<'a>>, usize, Vec<Contrib>)> {
    let m = &p.model;
    let timing = b.layout_timing(p, &mounted.iter().map(|x| x.node).collect::<Vec<_>>());
    if let crate::boxeval::Timing::Infeasible = timing {
        return None;
    }
    let mut fixed = Contrib::zero();
    let mut slots: Vec<Slot> = Vec::new();
    for mn in mounted {
        let info = &b.nodes[mn.node];
        fixed = fixed.plus(&info.fixed);
        let path = m.mounts.nodes[mn.node].path.as_str();
        for (ci, c) in info.controls.iter().enumerate() {
            // Equivalent positions: identical contributions. Keep the one whose key text sorts first.
            let mut groups: Vec<usize> = Vec::new();
            for k in 0..c.grid.len() {
                match groups.iter_mut().find(|g| same(&c.points[**g], &c.points[k])) {
                    Some(g) => {
                        if key_text(c.grid[k]) < key_text(c.grid[*g]) {
                            *g = k;
                        }
                    }
                    None => groups.push(k),
                }
            }
            slots.push(Slot { node: mn.node, control: ci, path, tune_id: &c.tune_id, positions: groups, grid: &c.grid, points: &c.points, hull: c.hull, loss: c.loss });
        }
    }
    // Loss controls first (larger domains first), then handling-only controls.
    slots.sort_by_key(|s| (!s.loss, std::cmp::Reverse(s.positions.len())));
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
        timing: &crate::boxeval::Timing,
        mains: usize,
        slots: &[Slot],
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
            let state = fold::evaluate(p, mounted, &tunes)?;
            if let Ok(c) = components(p, &state) {
                let (loss, _) = objectives(&c, &p.baseline, &b.eval.weights)?;
                if loss == target {
                    if out.len() == cap {
                        return Ok(false);
                    }
                    out.push((0..loss_controls).map(|i| (slots[i].node, slots[i].control, chosen[i])).collect());
                }
            }
            return Ok(true);
        }
        for &k in &slots[depth].positions {
            let next = acc.plus(&slots[depth].points[k]);
            let Some(bound) = b.eval.bound(p, &next.plus(&suffix[depth + 1]).to_box(timing.clone(), mains)) else { continue };
            if bound.loss > target {
                continue;
            }
            chosen[depth] = k;
            if !walk(depth + 1, next, p, b, mounted, timing, mains, slots, suffix, loss_controls, target, cap, chosen, out)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
    let complete = walk(0, fixed, p, b, mounted, &timing, mains, &slots, &suffix, loss_controls, target, cap, &mut chosen, &mut out)?;
    Ok(complete.then_some(out))
}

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
    let exact = |tunes: &Tunes| -> Result<Option<(f64, f64)>, String> {
        let state = fold::evaluate(p, mounted, tunes)?;
        match components(p, &state) {
            Ok(c) => Ok(Some(objectives(&c, &p.baseline, &b.eval.weights)?)),
            Err(_) => Ok(None),
        }
    };
    let config_key = config_key(config);

    struct Ctx<'c> {
        exact_loss: Option<f64>,
        _p: std::marker::PhantomData<&'c ()>,
    }
    #[allow(clippy::too_many_arguments)]
    fn recurse(
        depth: usize,
        acc: Contrib,
        ctx: &mut Ctx,
        slots: &[Slot],
        suffix: &[Contrib],
        loss_controls: usize,
        chosen: &mut Vec<usize>,
        best: &mut Option<Row>,
        stats: &mut TuneStats,
        p: &Prepared,
        b: &Bounder,
        timing: &crate::boxeval::Timing,
        mains: usize,
        tunes_of: &dyn Fn(&[usize], usize) -> Tunes,
        exact: &dyn Fn(&Tunes) -> Result<Option<(f64, f64)>, String>,
        config: &[(String, String)],
        config_key: &str,
        cost: f64,
    ) -> Result<(), String> {
        if depth == loss_controls {
            // Every loss control is set: the loss is exact now (the rest only change handling).
            let tunes = tunes_of(chosen, depth);
            match exact(&tunes)? {
                None => return Ok(()),
                Some((loss, _)) => {
                    if let Some(bst) = best.as_ref() {
                        if loss > bst.loss {
                            return Ok(());
                        }
                    }
                    ctx.exact_loss = Some(loss);
                }
            }
        }
        if depth == slots.len() {
            stats.leaves += 1;
            if std::env::var_os("ACCEL_CHECK_BOUND").is_some() {
                // Soundness check: at a leaf the box is a point, so its bound must not exceed the exact score.
                let bnd = b.eval.bound(p, &acc.to_box(timing.clone(), mains));
                if let (Some(bd), Some((l, h))) = (bnd, exact(&tunes_of(chosen, depth))?) {
                    if bd.loss > l || bd.handling > h {
                        eprintln!("BOUND VIOLATION {config_key} bound ({}, {}) exact ({l}, {h})", bd.loss, bd.handling);
                    }
                }
                stats.checks += 1;
            }
            let tunes = tunes_of(chosen, depth);
            let Some((loss, handling)) = exact(&tunes)? else { return Ok(()) };
            let row = Row {
                loss,
                handling,
                cost,
                config: config.to_vec(),
                tunes_key: tunes_key(&tunes),
                tunes,
                config_key: config_key.to_string(),
            };
            if best.as_ref().is_none_or(|bst| compare_rows(&row, bst) == Ordering::Less) {
                *best = Some(row);
            }
            return Ok(());
        }
        let s = &slots[depth];
        let mut children: Vec<(f64, f64, usize, Contrib)> = Vec::with_capacity(s.positions.len());
        for &k in &s.positions {
            let next = acc.plus(&s.points[k]);
            stats.bounds += 1;
            let bound = b.eval.bound(p, &next.plus(&suffix[depth + 1]).to_box(timing.clone(), mains));
            let Some(bound) = bound else { continue };
            children.push((bound.loss, bound.handling, k, next));
        }
        children.sort_by(|a, c| a.0.total_cmp(&c.0).then(a.1.total_cmp(&c.1)));
        for (loss_lb, handling_lb, k, next) in children {
            if let Some(bst) = best.as_ref() {
                if loss_lb > bst.loss {
                    continue;
                }
                if let Some(exact_loss) = ctx.exact_loss {
                    if depth >= loss_controls && exact_loss == bst.loss && handling_lb > bst.handling {
                        continue;
                    }
                }
            }
            chosen[depth] = k;
            let saved = ctx.exact_loss;
            recurse(depth + 1, next, ctx, slots, suffix, loss_controls, chosen, best, stats, p, b, timing, mains, tunes_of, exact, config, config_key, cost)?;
            ctx.exact_loss = saved;
        }
        Ok(())
    }
    let mut ctx = Ctx { exact_loss: None, _p: std::marker::PhantomData };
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
            recurse(loss_controls, acc, &mut ctx, &slots, &suffix, loss_controls, &mut chosen, &mut best, stats, p, b, &timing, mains, &tunes_of, &exact, config, &config_key, cost)?;
        }
        return Ok(best);
    }
    recurse(0, fixed, &mut ctx, &slots, &suffix, loss_controls, &mut chosen, &mut best, stats, p, b, &timing, mains, &tunes_of, &exact, config, &config_key, cost)?;
    Ok(best)
}

/// Soundness sampling: one random tuning of a layout. Returns the point contribution (fixed parts plus the
/// chosen grid points), the tunes, and the exact (loss, handling), when the layout can be scored.
pub fn sample_point(p: &Prepared, b: &Bounder, mounted: &[MountedNode], next: &mut dyn FnMut(usize) -> usize) -> Result<Option<(Contrib, crate::boxeval::Timing, Tunes, (f64, f64))>, String> {
    let m = &p.model;
    let timing = b.layout_timing(p, &mounted.iter().map(|x| x.node).collect::<Vec<_>>());
    if let crate::boxeval::Timing::Infeasible = timing {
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
    let state = fold::evaluate(p, mounted, &tunes)?;
    match components(p, &state) {
        Ok(c) => Ok(Some((acc, timing, tunes, objectives(&c, &p.baseline, &b.eval.weights)?))),
        Err(_) => Ok(None),
    }
}

/// Text that decides key order between two positions of one control (the value is followed by `]`).
fn key_text(v: f64) -> String {
    js_number(v) + "]"
}

fn same(a: &Contrib, b: &Contrib) -> bool {
    format!("{a:?}") == format!("{b:?}")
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
