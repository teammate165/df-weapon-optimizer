//! Soundness by sampling (`solve --check-bound N`): random legal builds, each of which every bound must let through.
use crate::fold;
use crate::legal::{Legality, UNDECIDED};
use crate::nodes::Bounder;
use crate::priced::{self, Ask, Priced};
use crate::reduce::{dominated, Directions};
use crate::rows::{Contrib, BLOCK};
use crate::scorer::Prepared;
use crate::stats;
use crate::tune::{best_tuning, compare_rows, sample_point, Aim, Row, Tuning};

/// Prints what it did as JSON on stdout and each violation on stderr. True: none found.
pub fn check_bound(p: &Prepared, legality: &Legality, b: &Bounder, dirs: &Directions, samples: usize) -> Result<bool, String> {
    let mut seed: u64 = 0x9e3779b97f4a7c15;
    let mut next = move |n: usize| -> usize {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let groups = &legality.groups;
    let n = groups.len();
    let custom = b.eval.objective.custom;
    let (mut checked, mut attempts, mut violations, mut pinned_checks, mut swaps, mut na) = (0usize, 0usize, 0usize, 0usize, 0usize, 0usize);
    let (mut worst, mut losses, mut gaps) = (f64::INFINITY, 0.0, 0.0);
    let mut wrong = |what: &str, text: String| {
        violations += 1;
        eprintln!("{what} VIOLATION {text}");
    };
    // Every stored hull must contain each position it stands for, in its final form. Blocks built before the joint kick sums were
    // set certified wrong M4A1 builds (2026-12-22), which random tunings almost never expose.
    for c in b.nodes.iter().flat_map(|n| &n.controls) {
        let holds = |hull: &Contrib, k: usize| hull.hull(&c.points[k]) == *hull;
        let runs = c.distinct.chunks(BLOCK);
        if runs.len() != c.blocks.len() || runs.zip(&c.blocks).any(|(run, hull)| run.iter().any(|&k| !holds(hull, k))) || c.distinct.iter().any(|&k| !holds(&c.hull, k)) {
            wrong("HULL", format!("{}: a stored hull misses a position", c.tune_id));
        }
    }
    // Dominated choices, as (group, choice, the one that replaces it).
    let gone: Vec<(usize, u16, u16)> = dominated(&p.model, legality, b, dirs, false).iter().enumerate()
        .flat_map(|(g, x)| x.iter().enumerate().filter_map(move |(c, w)| Some((g, c as u16, (*w)?)))).collect();
    let config_of = |at: &[u16]| -> Vec<(String, String)> {
        at.iter().zip(groups).filter(|x| *x.0 != 0 && *x.0 != UNDECIDED).map(|(&c, g)| (g.path.clone(), g.choices[c as usize - 1].item.clone())).collect()
    };
    let tuned = |config: &[(String, String)], t: &mut Tuning| -> Result<(f64, Option<Row>), String> {
        let (mounted, cost) = p.graph.mount(&p.model.mounts, config)?;
        Ok((cost, best_tuning(p, b, config, &mounted, cost, t)?))
    };
    let mut priced = Priced::new(p, b, legality);
    let mut s = legality.session();
    while checked < samples && attempts < samples * 50 {
        attempts += 1;
        // A random legal layout: each group in order takes a random choice that keeps the assignment possible.
        let mut assign = vec![UNDECIDED; n];
        let placed = (0..n).all(|g| {
            let options = groups[g].choices.len() + 1;
            let start = next(options);
            (0..options).any(|t| {
                assign[g] = ((start + t) % options) as u16;
                s.set(&assign);
                s.possible()
            })
        });
        if !placed {
            continue;
        }
        let config = config_of(&assign);
        let (mounted, cost) = p.graph.mount(&p.model.mounts, &config)?;
        if cost > b.budget {
            continue;
        }
        let Some((acc, sched, tunes, (loss, tail))) = sample_point(p, b, &mounted, &mut next)? else { continue };
        checked += 1;
        // The layout's best tuning is no worse than this one, and a cutoff at this loss still finds it.
        let best = tuned(&config, &mut Tuning::default())?.1;
        if !best.as_ref().is_some_and(|r| r.loss < loss || r.loss == loss && r.tail.le_lex(&tail)) {
            wrong("TUNE", format!("{config:?}: best {:?} worse than sample ({loss}, {tail:?})", best.as_ref().map(|r| (r.loss, r.tail))));
        }
        let cut = tuned(&config, &mut Tuning { cutoff: Some(loss), ..Tuning::default() })?.1;
        if cut.as_ref().map(|r| &r.tunes_key) != best.as_ref().map(|r| &r.tunes_key) {
            wrong("CUTOFF", format!("{config:?}: with cutoff {loss} {:?}, without {:?}", cut.map(|r| (r.loss, r.tail)), best.as_ref().map(|r| (r.loss, r.tail))));
        }
        match b.eval.bound(p, &acc.to_box(&b.weapon, sched, b.mains)) {
            Some(x) => {
                (worst, losses, gaps) = (worst.min(loss - x.loss), losses + loss, gaps + loss - x.loss);
                if x.loss > loss || tail.cmp_lex(&x.tail).is_lt() {
                    wrong("POINT", format!("{config:?} bound ({}, {:?}) exact ({loss}, {tail:?})", x.loss, x.tail));
                }
            }
            None => wrong("POINT", format!("{config:?}: bound says infeasible, exact ({loss}, {tail:?})")),
        }
        // With a dominated choice put in, the build with its replacement is legal, no dearer and no worse.
        for _ in 0..gone.len().min(8) {
            let (g, c, w) = gone[next(gone.len())];
            let mut with = |c: u16| {
                let mut at = assign.clone();
                at[g] = c;
                s.set(&at);
                if s.possible() { tuned(&config_of(&at), &mut Tuning::default()).map(Some) } else { Ok(None) }
            };
            let Some((cost, Some(own))) = with(c)? else { continue };
            swaps += 1;
            let other = with(w)?;
            if !other.as_ref().is_some_and(|(price, r)| *price <= cost && r.as_ref().is_some_and(|r| compare_rows(r, &own).is_lt())) {
                wrong("DOMINANCE", format!("{}: {w} for {c} gives {:?}, not better than {:?}: {config:?}", groups[g].path, other.and_then(|x| x.1).map(|r| (r.loss, r.tail)), (own.loss, own.tail)));
            }
        }
        // The sample, and the layout's best tuning: there the bound is tight, so an error shows. Every prefix, up to the whole
        // build, each with no more left to spend than the build does.
        for (tunes, loss, tail) in [(&tunes, loss, tail)].into_iter().chain(best.iter().map(|r| (&r.tunes, r.loss, r.tail))) {
            let state = fold::evaluate(p, &mounted, tunes)?;
            let own = b.eval.limits.stats.iter().map(|x| Ok(stats::value(p, &state, &p.model.detailed_stats[x.stat].value)?.num())).collect::<Result<Vec<f64>, String>>()?;
            let ask = Ask { cap: (!custom).then_some(loss), key: custom.then(|| tail.values()[0]), own: Some(&own) };
            let (mut at, mut spent) = (vec![UNDECIDED; n], b.budget - cost);
            for cut in 0..=n {
                if cut > 0 {
                    at[cut - 1] = assign[cut - 1];
                    spent += (assign[cut - 1] as usize).checked_sub(1).map_or(0.0, |c| groups[cut - 1].choices[c].cost);
                }
                s.set(&at);
                let mut ban = vec![0; n];
                match priced.refutes(p, b, &mut s, spent, ask, &mut ban, priced::TUNING) {
                    Some(true) => wrong("PRICED", format!("depth {cut} refuted, exact {loss} own {own:?} {config:?}")),
                    None => na += 1,
                    // Nor may a choice of the build itself be ruled out.
                    Some(false) => for g in (0..n).filter(|&g| at[g] == UNDECIDED && priced::banned(&ban, g, assign[g] as usize)) {
                        wrong("BAN", format!("depth {cut} {}={} {config:?}", groups[g].path, assign[g]));
                    },
                }
            }
            // Cut into parts of its sliders' ranges, one part must keep the build's own positions.
            if priced.split(p, b, &mut s, spent, ask, &vec![0; n], 100, &|| false, &mut |_| false) == Some(true) {
                wrong("SPLIT", format!("exact {loss} own {own:?} {config:?}"));
            }
        }
        // The node bound of a random prefix. Where it pins, the decided purchases' best loss is the layout's too.
        let cut = next(n + 1);
        let mut prefix = assign.clone();
        prefix[cut..].fill(UNDECIDED);
        s.set(&prefix);
        let spent = prefix.iter().zip(groups).filter(|x| *x.0 != 0 && *x.0 != UNDECIDED).map(|(&c, g)| g.choices[c as usize - 1].cost).sum();
        let node = b.node(p, &mut s, spent);
        if !node.feasible || node.loss > loss {
            wrong("NODE", format!("depth {cut} {config:?}: bound {} exact {loss}", node.loss));
        }
        if node.core.is_none() {
            continue;
        }
        pinned_checks += 1;
        let mut t = Tuning { aim: Aim::Pin, ..Tuning::default() };
        let own = config_of(&prefix);
        if let Some(x) = &node.plateau {
            // It claims less: with the decided parts alone on the plateau, a layout has their loss or at least the bound off it.
            let (pin, on) = (tuned(&own, &mut t)?.1, b.on_plateau(&p.graph.mount(&p.model.mounts, &own)?.0, x));
            if let (true, Some(pin), Some(best)) = (on, pin, best) {
                if pin.loss != best.loss && best.loss < x.off {
                    wrong("PLATEAU", format!("depth {cut} {config:?}: pinned {} off it {} exact {}", pin.loss, x.off, best.loss));
                }
            }
            continue;
        }
        match (tuned(&own, &mut t)?.1, best) {
            (Some(pin), Some(best)) if pin.loss != best.loss => wrong("PIN", format!("depth {cut} {config:?}: pinned {} exact {}", pin.loss, best.loss)),
            (Some(pin), Some(best)) if custom && t.first(pin.loss).is_some_and(|x| x > best.tail.values()[0]) =>
                wrong("PIN", format!("depth {cut} {config:?}: pinned key {:?} exact {:?}", t.first(pin.loss), best.tail)),
            (None, Some(_)) => wrong("PIN", format!("depth {cut} {config:?}: decided purchases unscorable, layout scorable")),
            _ => {}
        }
    }
    let count = checked as f64;
    println!("{}", serde_json::json!({"samples": checked, "priced_na": na, "pinned_checks": pinned_checks, "swaps": swaps, "violations": violations,
        "min_gap": worst, "mean_loss": losses / count, "mean_gap": gaps / count, "weapon": p.model.weapon_id}));
    Ok(violations == 0)
}
