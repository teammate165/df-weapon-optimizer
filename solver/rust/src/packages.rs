//! Patch packages (spec §5.4, carried over from `tools/exact_ordinary_patch_packages.mjs`; proof in
//! `docs/optimization/pruning_proofs.md#patch-packages`, Rust conditions in `#rust-solver`).
//!
//! The **block** is every decision group whose choices are all pure patches on plain nodes
//! (`symmetry::patch_groups`). A **package** is the block's assignment; its **totals** are the per-key sums of its
//! patches' integer `Addend`s, a key being an operation's first written bucket (its main or display attribute; the
//! rest of the write list is the attribute's direct-rule targets, the same for every patch). Equal totals give a
//! bit-identical native state (integer sums ≤ 2^20 are exact in any order).
//!
//! Two layers drop a package `P` when a twin `Q` over the same block is strictly preferred by
//! `compare_rows` for every completion: it costs less, or the same with a smaller canonical key, and
//! - layer 1: its totals equal `P`'s (same state);
//! - layer 3: its totals cover `P`'s under the request's declared directions (`tools/stat_directions.mjs`, exported
//!   per reader; the solver combines the readers of its own request).
//!
//! Twin legality, two ways:
//! - **Node cut** (when the walk decides the block's last group): `Q` fills exactly the slots `P` fills, and at each
//!   slot where they differ, exchanging the two items is an automorphism of the legality model with the budget row
//!   ignored (`symmetry::item_swap`). Then `Q` is legal for every completion where `P` is, at no higher price.
//! - **Leaf cut** (a complete layout, before its tuning): any `Q` (it may fill other slots), checked exactly by
//!   evaluating the legality model on the complete assignment with `Q` substituted.
use crate::legal::{Legality, Session, UNDECIDED};
use crate::model::{Model, Modifier};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Dir {
    Higher,
    Lower,
    Ignore,
    Any,
}

fn dir(text: Option<&String>) -> Dir {
    match text.map(String::as_str) {
        Some("higher") => Dir::Higher,
        Some("lower") => Dir::Lower,
        Some("ignore") => Dir::Ignore,
        _ => Dir::Any,
    }
}

/// `combineDirections`.
pub fn combine(a: Dir, b: Dir) -> Dir {
    match (a, b) {
        (Dir::Ignore, x) | (x, Dir::Ignore) => x,
        (x, y) if x == y => x,
        _ => Dir::Any,
    }
}

/// The request's readers, combined per main stat key (`requestStatDirections` then `packStatDirections`).
pub fn request_directions(m: &Model, limits: &crate::stats::Limits, objective: &crate::objective::Objective) -> HashMap<String, Dir> {
    let d = &m.stat_directions;
    let mut readers: Vec<&crate::model::Reader> = Vec::new();
    let any_reader: crate::model::Reader = HashMap::new(); // every stat undeclared: `any`
    let custom_readers = objective.readers(m);
    if objective.custom {
        readers.extend(custom_readers.iter());
    } else {
        match &d.objectives {
            Some(objectives) => readers.extend(objectives.iter()),
            None => readers.push(&any_reader),
        }
    }
    if limits.pattern_max.is_some() {
        readers.push(&d.pattern);
    }
    for f in &limits.floors {
        readers.push(d.floors.get(&f.key).unwrap_or(&any_reader));
    }
    for s in &limits.stats {
        readers.push(d.detailed.get(&s.id).unwrap_or(&any_reader));
    }
    d.main_stat_ids
        .keys()
        .map(|stat| {
            let combined = readers.iter().fold(Dir::Ignore, |acc, r| combine(acc, dir(r.get(stat))));
            let matches = d.rule_matches.get(stat).copied().unwrap_or(false);
            (stat.clone(), if combined != Dir::Any && matches { combined } else { Dir::Any })
        })
        .collect()
}

/// Is `a` at least as good as `b` on every key?
fn covers(a: &[i64], b: &[i64], dirs: &[Dir]) -> bool {
    a.iter().zip(b).zip(dirs).all(|((&x, &y), d)| match d {
        Dir::Ignore => true,
        Dir::Higher => x >= y,
        Dir::Lower => x <= y,
        Dir::Any => x == y,
    })
}

#[derive(Clone)]
pub struct Packages {
    /// Block groups in canonical key order (quoted path order).
    block: Vec<usize>,
    /// The block group the walk decides last: the node cut applies when it is decided.
    last: usize,
    /// Packages the node cut drops (block assignments in `block` order).
    dropped: HashSet<Vec<u16>>,
    /// Per package (block assignment): its `MAX_TWINS` most preferred twins for the leaf cut, cheapest first:
    /// (assignment, price).
    leaf_twins: HashMap<Vec<u16>, Vec<(Vec<u16>, f64)>>,
    pub layer1: usize,
    pub layer3: usize,
}

const MAX_PACKAGES: usize = 1 << 15;
/// Twins kept per package. Every kept twin is a proof on its own, so dropping the rest only loses leaf cuts.
/// Keeping all is quadratic in the packages: gigabytes when every price differs (live Operations prices).
const MAX_TWINS: usize = 32;

fn quoted(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

impl Packages {
    /// None when any condition the proof needs fails (the reduction is then off).
    pub fn new(m: &Model, legality: &Legality, control_adds: &dyn Fn(u32) -> bool, dirs: &HashMap<String, Dir>, dominance: bool, alternates: bool) -> Option<Packages> {
        let groups = &legality.groups;
        let mut block = crate::symmetry::patch_groups(m, legality, control_adds, alternates);
        if block.len() < 2 {
            return None;
        }
        // Canonical key order: two configurations that differ only at block slots, with the same slots filled,
        // first differ at the first differing block slot in path order (`config_key` sorts by path).
        block.sort_by_key(|&g| quoted(&groups[g].path));
        let last = *block.iter().max().unwrap(); // groups are already in walk (decision) order
        // Totals per key (an Addend's first written bucket); every patch must write the same list for a key.
        let mut key_writes: HashMap<u32, &Vec<u32>> = HashMap::new();
        let mut keys: Vec<u32> = Vec::new();
        for &g in &block {
            for c in &groups[g].choices {
                if !(c.cost >= 0.0 && c.cost.fract() == 0.0 && c.cost < (1u64 << 53) as f64) {
                    return None;
                }
                for op in &m.items[&c.item].ops {
                    if op.modifier != Modifier::Add || op.writes.is_empty() {
                        continue;
                    }
                    match key_writes.get(&op.writes[0]) {
                        Some(w) if **w != op.writes => return None,
                        Some(_) => {}
                        None => {
                            key_writes.insert(op.writes[0], &op.writes);
                            keys.push(op.writes[0]);
                        }
                    }
                }
            }
        }
        keys.sort();
        let vector = |item: &str| -> Vec<i64> {
            let mut v = vec![0i64; keys.len()];
            for op in &m.items[item].ops {
                if op.modifier == Modifier::Add && !op.writes.is_empty() {
                    v[keys.binary_search(&op.writes[0]).unwrap()] += op.value as i64;
                }
            }
            v
        };
        // Directions per key: a main attribute's stat, display attributes ignored, anything else `any`.
        let stat_of: HashMap<String, &String> = m.stat_directions.main_stat_ids.iter().map(|(k, id)| (format!("WeaponMainAttribute.MainAttrValues.{id}"), k)).collect();
        let key_dirs: Vec<Dir> = keys
            .iter()
            .map(|&k| {
                let name = &m.targets[k as usize];
                if !dominance {
                    Dir::Any
                } else if name.starts_with("DisplayAttrValues.") {
                    Dir::Ignore
                } else {
                    stat_of.get(name).map(|s| dirs.get(*s).copied().unwrap_or(Dir::Any)).unwrap_or(Dir::Any)
                }
            })
            .collect();
        // Per group: domain vectors, prices, quoted-id ranks (empty last), cost-blind item-swap automorphisms.
        struct Slot {
            vectors: Vec<Vec<i64>>,
            price: Vec<f64>,
            rank: Vec<u32>,
            swap: Vec<Vec<bool>>,
        }
        let mut slots = Vec::new();
        let mut count: usize = 1;
        for &g in &block {
            let group = &groups[g];
            let n = group.choices.len() + 1;
            count = count.checked_mul(n)?;
            if count > MAX_PACKAGES {
                return None;
            }
            let mut vectors = vec![vec![0i64; keys.len()]];
            vectors.extend(group.choices.iter().map(|c| vector(&c.item)));
            let mut price = vec![0.0];
            price.extend(group.choices.iter().map(|c| c.cost));
            let mut ids: Vec<String> = group.choices.iter().map(|c| quoted(&c.item)).collect();
            ids.sort();
            let mut rank = vec![u32::MAX];
            rank.extend(group.choices.iter().map(|c| ids.iter().position(|i| *i == quoted(&c.item)).unwrap() as u32));
            let mut swap = vec![vec![false; n]; n];
            for a in 1..n {
                for b in 1..n {
                    swap[a][b] = a == b || crate::symmetry::item_swap(m, &group.path, &group.choices[a - 1].item, &group.choices[b - 1].item, true);
                }
            }
            slots.push(Slot { vectors, price, rank, swap });
        }
        // Every package with its totals, price and fill mask.
        let mut packages: Vec<(Vec<u16>, Vec<i64>, f64)> = Vec::with_capacity(count);
        let mut assign = vec![0u16; block.len()];
        loop {
            let mut totals = vec![0i64; keys.len()];
            let mut price = 0.0;
            for (i, &c) in assign.iter().enumerate() {
                for (t, v) in totals.iter_mut().zip(&slots[i].vectors[c as usize]) {
                    *t += v;
                }
                price += slots[i].price[c as usize];
            }
            packages.push((assign.clone(), totals, price));
            let mut i = 0;
            loop {
                if i == block.len() {
                    break;
                }
                assign[i] += 1;
                if (assign[i] as usize) < slots[i].vectors.len() {
                    break;
                }
                assign[i] = 0;
                i += 1;
            }
            if i == block.len() {
                break;
            }
        }
        // Key order of two packages over the block: the first differing slot, smaller quoted id first, empty last.
        let less = |q: &[u16], p: &[u16]| -> bool {
            for (i, (&a, &b)) in q.iter().zip(p).enumerate() {
                if a != b {
                    return slots[i].rank[a as usize] < slots[i].rank[b as usize];
                }
            }
            false
        };
        // Most preferred first, so a package's twins all come before it, cheapest first.
        let ranks = |p: &[u16]| -> Vec<u32> { p.iter().enumerate().map(|(i, &c)| slots[i].rank[c as usize]).collect() };
        packages.sort_by_cached_key(|p| (p.2 as u64, ranks(&p.0))); // prices are whole numbers (checked above)
        let mut dropped = HashSet::new();
        let mut leaf_twins: HashMap<Vec<u16>, Vec<(Vec<u16>, f64)>> = HashMap::new();
        let (mut layer1, mut layer3) = (0, 0);
        let mut by_fill: HashMap<Vec<bool>, Vec<usize>> = HashMap::new();
        for (at, p) in packages.iter().enumerate() {
            let preferred = |q: &(Vec<u16>, Vec<i64>, f64)| covers(&q.1, &p.1, &key_dirs) && (q.2 != p.2 || less(&q.0, &p.0));
            // The node cut first, among the packages that fill the same slots: it drops most packages, and only the rest
            // need their twins (M249: 2.8 s of comparing every pair).
            let filled = by_fill.entry(p.0.iter().map(|&c| c != 0).collect::<Vec<bool>>()).or_default();
            let node_cut = filled.iter().map(|&i: &usize| &packages[i])
                .find(|q| q.0.iter().zip(&p.0).enumerate().all(|(i, (&a, &b))| a == 0 || slots[i].swap[b as usize][a as usize]) && preferred(q))
                .map(|q| q.1 == p.1);
            filled.push(at);
            let twins: Vec<(Vec<u16>, f64)> = if node_cut.is_some() { Vec::new() } else {
                packages[..at].iter().filter(|q| preferred(q)).take(MAX_TWINS).map(|q| (q.0.clone(), q.2)).collect()
            };
            match node_cut {
                Some(equal) => {
                    dropped.insert(p.0.clone());
                    if equal { layer1 += 1 } else { layer3 += 1 }
                }
                None if !twins.is_empty() => {
                    leaf_twins.insert(p.0.clone(), twins);
                }
                None => {}
            }
        }
        if dropped.is_empty() && leaf_twins.is_empty() {
            return None;
        }
        Some(Packages { block, last, dropped, leaf_twins, layer1, layer3 })
    }

    fn package(&self, assign: &[u16]) -> Option<Vec<u16>> {
        let p: Vec<u16> = self.block.iter().map(|&g| assign[g]).collect();
        (!p.contains(&UNDECIDED)).then_some(p)
    }

    /// Node cut: deciding group `d` completes a dropped package.
    pub fn cuts(&self, assign: &[u16], d: usize) -> bool {
        d == self.last && self.package(assign).is_some_and(|p| self.dropped.contains(&p))
    }

    /// Leaf cut: a complete layout whose package has a legal, strictly preferred twin. `key` gives the canonical
    /// configuration key of a complete assignment (it breaks equal prices).
    pub fn leaf_cut(&self, assign: &[u16], session: &mut Session, legality: &Legality, key: &dyn Fn(&[u16]) -> String) -> bool {
        let Some(p) = self.package(assign) else { return false };
        let Some(twins) = self.leaf_twins.get(&p) else { return false };
        let price_p: f64 = self.block.iter().zip(&p).map(|(&g, &c)| if c == 0 { 0.0 } else { legality.groups[g].choices[c as usize - 1].cost }).sum();
        let own_key = key(assign);
        let mut twin = assign.to_vec();
        for (q, price_q) in twins {
            for (&g, &c) in self.block.iter().zip(q) {
                twin[g] = c;
            }
            if *price_q == price_p && key(&twin) >= own_key {
                continue;
            }
            session.assignment.copy_from_slice(&twin);
            session.touch();
            if session.possible() {
                session.assignment.copy_from_slice(assign);
                session.touch();
                return true;
            }
        }
        session.assignment.copy_from_slice(assign);
        session.touch();
        false
    }
}
