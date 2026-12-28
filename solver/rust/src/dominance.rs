//! Choices no search needs: another choice of the same slot (or none) is legal wherever this one is, is preferred at
//! equal scores (cheaper, or as cheap with a smaller id), and is at least as good on every number the request reads.
//! Proof: `docs/optimization/pruning_proofs.md`, "Dominated choices". They are forbidden before the search is built, so
//! its tables and bounds never see them.
use crate::bound::{Bounder, Contrib, NodeInfo};
use crate::boxeval::*;
use crate::legal::{Choice, Legality};
use crate::model::{Model, Mounts, Ref};
use crate::packages::{combine, Dir};
use std::collections::{HashMap, HashSet};

/// How raising each number of a `Contrib` moves the request, all its readers together.
pub struct Directions {
    slots: [Dir; SCORED],
    mains: Vec<Dir>,
}

fn flip(d: Dir) -> Dir {
    match d {
        Dir::Higher => Dir::Lower,
        Dir::Lower => Dir::Higher,
        d => d,
    }
}

/// How raising `slot` moves `e`: `Higher` up, `Lower` down. Every value a stat reads is at least 0.
fn moves(e: &BExpr, slot: usize) -> Dir {
    let both = |a, b| combine(moves(a, slot), moves(b, slot));
    let unknown = |d| if d == Dir::Ignore { Dir::Ignore } else { Dir::Any };
    match e {
        BExpr::Const(_) | BExpr::Read { .. } => Dir::Ignore,
        BExpr::Value { slot: own, layer, fallback, .. } => {
            combine(if *own == slot || *layer == Some(slot) { Dir::Higher } else { Dir::Ignore }, moves(fallback, slot))
        }
        BExpr::Add(a, b) | BExpr::Mul(a, b) => both(a, b),
        BExpr::Div(a, b) => combine(moves(a, slot), flip(moves(b, slot))),
        BExpr::Fround(a) | BExpr::Floor(a) | BExpr::Ratio(a, _) => moves(a, slot),
        BExpr::Row { slot: own, .. } => if *own == slot { Dir::Any } else { Dir::Ignore },
        BExpr::Abs(a) => unknown(moves(a, slot)),
        BExpr::Or(a, b) => unknown(both(a, b)),
        BExpr::Span { scales, .. } => both(&scales[0], &scales[1]),
    }
}

impl Directions {
    /// `stats`: the main stats' own (`packages::request_directions`).
    pub fn new(m: &Model, b: &Bounder, stats: &HashMap<String, Dir>) -> Directions {
        let e = &b.eval;
        let slots = std::array::from_fn(|t| {
            if e.objective.custom {
                return Dir::Any;
            }
            // Recoil, shake, kick, ADS and sprint-to-fire time: less is never worse. The firing animation is a row's id.
            let own = if t < FIRE_ANIM { Dir::Lower } else if t == FIRE_ANIM { Dir::Any } else { Dir::Ignore };
            e.stat_bounds.iter().fold(own, |d, (x, _, minimum)| combine(d, if *minimum { moves(x, t) } else { flip(moves(x, t)) }))
        });
        let stat_of: HashMap<String, &Dir> = m.stat_directions.main_stat_ids.iter()
            .filter_map(|(stat, id)| Some((format!("WeaponMainAttribute.MainAttrValues.{id}"), stats.get(stat)?))).collect();
        let mains = e.mains.iter().map(|&id| stat_of.get(&m.targets[id as usize]).map_or(Dir::Any, |d| **d)).collect();
        Directions { slots, mains }
    }

    /// Sampling test (`--raise dominance:1`): takes every part for as good as any other.
    pub fn blind(&mut self) {
        self.slots = [Dir::Ignore; SCORED];
        self.mains.fill(Dir::Ignore);
    }

    /// Is `a` at least as good as `b` on every number, whatever else is mounted?
    fn covers(&self, a: &Contrib, b: &Contrib) -> bool {
        let ok = |d: Dir, x: (f64, f64), y: (f64, f64)| match d {
            Dir::Ignore => true,
            Dir::Higher => x.0 >= y.1 || x == y,
            Dir::Lower => x.1 <= y.0 || x == y,
            Dir::Any => x == y,
        };
        let whole = |x: (i64, i64)| (x.0 as f64, x.1 as f64);
        (0..SCORED).all(|t| {
            let d = self.slots[t];
            a.initial[t] == b.initial[t]
                && a.forced[t] == b.forced[t]
                && ok(d, (a.add[t].lo, a.add[t].hi), (b.add[t].lo, b.add[t].hi))
                && ok(d, (a.mult_a[t].lo, a.mult_a[t].hi), (b.mult_a[t].lo, b.mult_a[t].hi))
                && ok(d, (a.mult_c[t].lo, a.mult_c[t].hi), (b.mult_c[t].lo, b.mult_c[t].hi))
        }) && self.mains.iter().enumerate().all(|(k, &d)| ok(d, whole(a.plain[k]), whole(b.plain[k])) && ok(d, whole(a.lasers[k]), whole(b.lasers[k])))
    }

    /// The same for two parts: slider by slider, position by position.
    fn part_covers(&self, a: &NodeInfo, b: &NodeInfo) -> bool {
        self.covers(&a.fixed, &b.fixed)
            && a.controls.len() == b.controls.len()
            && a.controls.iter().zip(&b.controls).all(|(x, y)| x.points.len() == y.points.len() && x.points.iter().zip(&y.points).all(|(x, y)| self.covers(x, y)))
    }
}

/// Per group and domain index: the choice that makes this one needless (0: none), if any. `alternates`: builds are told
/// apart by their counted parts, so only parts that count alike replace each other.
pub fn dominated(m: &Model, legality: &Legality, b: &Bounder, dirs: &Directions, alternates: bool) -> Vec<Vec<Option<u16>>> {
    let mounts = &m.mounts;
    let quoted = |s: &str| serde_json::to_string(s).unwrap();
    let required: HashSet<&str> = m.items.values().filter_map(|i| i.r#override.as_ref()).flat_map(|o| o.requires.iter().map(String::as_str)).collect();
    let referenced = format!("{:?}{:?}{:?}", m.fire_control, m.kick_score, m.baseline);
    let counted = |c: &Choice| (&mounts.players[c.player].family, &mounts.players[c.player].label);
    // What a part brings that no `Contrib` holds: two parts must agree on it. None: the part is never compared.
    let rest = |item: &str| {
        let it = &m.items[item];
        let references: Vec<_> = it.ops.iter().filter_map(|o| o.reference.as_ref()).collect();
        (it.r#override.is_none() && !it.unmodeled && !required.contains(item) && !referenced.contains(item))
            .then(|| (it.bound_ammo, format!("{references:?}")))
    };
    let zero = Contrib::zero();
    legality.groups.iter().map(|group| {
        // Per choice: its mount nodes, unless it changes the firing schedule.
        let parts: Vec<Option<(Vec<usize>, _)>> = group.choices.iter().map(|c| {
            let nodes: Vec<usize> = (0..mounts.nodes.len()).filter(|&n| mounts.nodes[n].path == group.path && mounts.nodes[n].item == c.item).collect();
            let still = nodes.iter().all(|&n| !b.nodes[n].timing_writer && !b.nodes[n].timing_tuned);
            (still && c.cost.is_finite()).then(|| rest(&c.item)).flatten().map(|r| (nodes, r))
        }).collect();
        let winner = |i: usize| -> Option<u16> {
            let (c, (nodes, own)) = (&group.choices[i], parts[i].as_ref()?);
            let bare = !own.0 && own.1 == "[]" && nodes.iter().all(|&n| {
                b.nodes[n].child.is_none() && b.nodes[n].controls.is_empty() && dirs.covers(&zero, &b.nodes[n].fixed)
            });
            if bare && c.cost > 0.0 && !alternates && removable(m, c.player, nodes) {
                return Some(0);
            }
            let j = (0..parts.len()).find(|&j| {
                let (w, Some((theirs, other))) = (&group.choices[j], &parts[j]) else { return false };
                (w.cost < c.cost || w.cost == c.cost && quoted(&w.item) < quoted(&c.item))
                    && own == other
                    && (!alternates || counted(w) == counted(c))
                    && theirs.len() == nodes.len()
                    && nodes.iter().all(|&x| theirs.iter().any(|&y| mounts.nodes[y].host == mounts.nodes[x].host && dirs.part_covers(&b.nodes[y], &b.nodes[x])))
                    && crate::symmetry::item_swap(m, &group.path, &c.item, &w.item, true)
            })?;
            Some(j as u16 + 1)
        };
        std::iter::once(None).chain((0..parts.len()).map(winner)).collect()
    }).collect()
}

fn within(r: &Ref, set: &HashSet<&str>) -> bool {
    matches!(r, Ref::Var(v) if set.contains(v.as_str()))
}

/// `set` with every variable that reads one of it, directly or not.
fn readers<'a>(mounts: &'a Mounts, mut set: HashSet<&'a str>) -> HashSet<&'a str> {
    loop {
        let more: Vec<&str> = mounts.booleans.iter().filter(|(n, x)| !set.contains(n.as_str()) && x.args.iter().any(|a| within(a, &set))).map(|(n, _)| n.as_str()).collect();
        if more.is_empty() {
            return set;
        }
        set.extend(more);
    }
}

/// Does every legal build stay legal, with nothing else mounted or unmounted, when it leaves this part out?
fn removable(m: &Model, player: usize, nodes: &[usize]) -> bool {
    let mounts = &m.mounts;
    let Ref::Var(own) = &mounts.players[player].var else { return false };
    let reads = readers(mounts, [own.as_str()].into());
    if mounts.nodes.iter().enumerate().any(|(i, n)| !nodes.contains(&i) && [&n.active, &n.equipped, &n.default_mounted].iter().any(|r| within(r, &reads))) {
        return false;
    }
    // What reads a `not` may turn on when the part goes, so no row may name it. The rest only turn off.
    let on = readers(mounts, reads.iter().copied().filter(|v| mounts.booleans.get(*v).is_some_and(|x| x.kind == "not")).collect());
    // `c_` rows only define the variables (`Legality::new`). A row all of whose terms turn off is left with 0.
    mounts.constraints.iter().filter(|c| !c.name.starts_with("c_")).all(|c| {
        let read = |t: &&(String, f64)| reads.contains(t.0.as_str());
        if !c.terms.iter().any(|t| read(&t)) {
            return true;
        }
        let empties = c.terms.iter().all(|t| read(&t)) && c.bound >= 0.0;
        c.sense == "<=" && !c.terms.iter().any(|t| on.contains(t.0.as_str())) && (empties || c.terms.iter().filter(read).all(|t| t.1 >= 0.0))
    })
}
