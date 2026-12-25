//! Interchangeable-slot symmetry (spec §5.4, carried over from `tools/exact_ordinary_symmetry.mjs`; proof in
//! `docs/optimization/pruning_proofs.md#interchangeable-patch-slots`, Rust conditions in
//! `#rust-solver`).
//!
//! A class is a set of decision groups (slot paths) that offer the same pure patches at the same prices, where
//! swapping two of the slots' contents maps the compiled model onto itself:
//! - pure patch: integer `Addend` and zero `Mult_A` writes only; no laser, reference, tuning, sockets, ammo,
//!   special fire, and no override requires it;
//! - every `Addend` that anything (weapon, item, laser, tuning grid point) writes to a bucket a patch writes is
//!   an integer of magnitude ≤ 2^20, so those sums are exact in any order and the native fold does not depend on
//!   where in native order a patch sits;
//! - the swap σ of the slots' purchase and node variables leaves the Boolean network and every constraint
//!   invariant, so legality is invariant;
//! - no other slot path sorts between the class's paths, and no node in the class has a default mount.
//!
//! Then permuting a class's contents keeps the price, the native state and every objective, so builds in one
//! permutation orbit tie exactly. Of each orbit the search keeps only the member with the smallest canonical
//! configuration key: positions in quoted-path order, filled positions first, quoted item ids non-decreasing.
//! That member is the one `compare_rows` certifies among the tied builds, so certificates do not change.
use crate::legal::{Legality, UNDECIDED};
use crate::model::{Model, Node, Player, Ref};
use std::collections::{HashMap, HashSet};

const EMPTY: u32 = u32::MAX;

#[derive(Clone)]
pub struct Symmetry {
    /// Per decision group: (class, position in the class's quoted-path order).
    member: Vec<Option<(usize, usize)>>,
    /// Per class: its groups in position order.
    classes: Vec<Vec<usize>>,
    /// Per decision group, per domain index (0 = empty): the item's rank in quoted-id order, EMPTY for 0.
    rank: Vec<Vec<u32>>,
    /// Per decision group, per domain index: an equivalent item with a smaller quoted id is offered at the same
    /// slot and price (equivalent items, see `equivalent_items`), so this choice is never walked.
    redundant: Vec<Vec<bool>>,
    redundant_count: usize,
}

fn quoted(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

impl Symmetry {
    pub fn none(groups: usize) -> Symmetry {
        Symmetry { member: vec![None; groups], classes: Vec::new(), rank: vec![Vec::new(); groups], redundant: vec![Vec::new(); groups], redundant_count: 0 }
    }

    /// Choices dropped as equivalent to a smaller-id item at the same slot.
    pub fn redundant_count(&self) -> usize {
        self.redundant_count
    }

    /// Is this choice an equal twin of a smaller-id item at the same slot?
    pub fn is_redundant(&self, d: usize, c: usize) -> bool {
        self.redundant[d].get(c).copied().unwrap_or(false)
    }

    pub fn classes(&self) -> &[Vec<usize>] {
        &self.classes
    }

    /// Does deciding group `d` put two decided members of its class out of canonical order, or choose an item
    /// with an equivalent smaller-id twin?
    pub fn violates(&self, assign: &[u16], d: usize) -> bool {
        let c = assign[d];
        if c != UNDECIDED && self.is_redundant(d, c as usize) {
            return true;
        }
        let Some((class, pos)) = self.member[d] else { return false };
        let rank = |g: usize| -> Option<u32> {
            let c = assign[g];
            (c != UNDECIDED).then(|| self.rank[g][c as usize])
        };
        let Some(v) = rank(d) else { return false };
        for (other_pos, &g) in self.classes[class].iter().enumerate() {
            if g == d {
                continue;
            }
            let Some(w) = rank(g) else { continue };
            // Canonical: v_i ≤ v_j for i < j, with EMPTY largest.
            let (first, second) = if other_pos < pos { (w, v) } else { (v, w) };
            if first > second {
                return true;
            }
        }
        false
    }

    /// `alternates`: builds are told apart by their counted parts (`differ.rs`), so only parts that count alike merge.
    pub fn new(m: &Model, legality: &Legality, control_adds: &dyn Fn(u32) -> bool, alternates: bool) -> Symmetry {
        let groups = &legality.groups;
        let mut sym = Symmetry::none(groups.len());
        let mounts = &m.mounts;
        let group_keys: HashSet<&str> = mounts.groups.iter().map(|g| g.key.as_str()).collect();
        let required: HashSet<&str> = m.items.values().filter_map(|i| i.r#override.as_ref()).flat_map(|o| o.requires.iter().map(String::as_str)).collect();
        let mut by_signature: HashMap<String, Vec<usize>> = HashMap::new();
        for g in patch_groups(m, legality, control_adds, alternates) {
            let group = &groups[g];
            let mut sig: Vec<String> = group.choices.iter().map(|c| format!("{}={}", c.item, c.cost)).collect();
            sig.sort();
            by_signature.entry(sig.join(",")).or_default().push(g);
        }
        let all_paths: Vec<String> = mounts.players.iter().map(|p| quoted(&p.path)).chain(mounts.nodes.iter().map(|n| quoted(&n.path))).collect();
        let mut items: Vec<String> = Vec::new();
        let trace = std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some();
        // A signature class whose slots are not all interchangeable (e.g. one slot exists under more hosts than the
        // others) is split into sub-classes of mutually swap-invariant slots; each sub-class must then pass every
        // condition on its own (the proof covers any class that does).
        let mut candidates: Vec<Vec<usize>> = Vec::new();
        for mut class in by_signature.into_values().filter(|c| c.len() > 1) {
            class.sort_by_key(|&g| quoted(&groups[g].path));
            if class.windows(2).all(|w| swap_invariant(m, &groups[w[0]].path, &groups[w[1]].path)) {
                candidates.push(class);
                continue;
            }
            let mut parts: Vec<Vec<usize>> = Vec::new();
            for g in class {
                match parts.iter_mut().find(|part| swap_invariant(m, &groups[part[0]].path, &groups[g].path)) {
                    Some(part) => part.push(g),
                    None => parts.push(vec![g]),
                }
            }
            candidates.extend(parts.into_iter().filter(|part| part.len() > 1));
        }
        candidates.sort_by_key(|c| quoted(&groups[c[0]].path));
        for class in candidates {
            let names: Vec<&str> = class.iter().map(|&g| groups[g].path.as_str()).collect();
            let (lo, hi) = (quoted(&groups[class[0]].path), quoted(&groups[*class.last().unwrap()].path));
            let paths: HashSet<String> = class.iter().map(|&g| quoted(&groups[g].path)).collect();
            if let Some(p) = all_paths.iter().find(|p| *p > &lo && *p < &hi && !paths.contains(*p)) {
                if trace {
                    eprintln!("symmetry: {names:?} rejected: path {p} sorts between them");
                }
                continue;
            }
            if !class.windows(2).all(|w| swap_invariant(m, &groups[w[0]].path, &groups[w[1]].path)) {
                if trace {
                    eprintln!("symmetry: {names:?} rejected: swapping is not a legality automorphism");
                }
                continue;
            }
            let id = sym.classes.len();
            for (pos, &g) in class.iter().enumerate() {
                sym.member[g] = Some((id, pos));
                for c in &groups[g].choices {
                    if !items.contains(&c.item) {
                        items.push(c.item.clone());
                    }
                }
            }
            sym.classes.push(class);
        }
        // Equivalent items: same slot, same price, the same compiled operations, no tuning, no child slots, no
        // per-item model data, and swapping them is an automorphism of the legality model.
        let referenced = format!("{:?}{:?}{:?}", m.fire_control, m.kick_score, m.baseline);
        let item_plain = |path: &str, item: &str| -> bool {
            let Some(it) = m.items.get(item) else { return false };
            it.tune_ids.is_empty()
                && it.r#override.is_none()
                && !required.contains(item)
                && !group_keys.contains(format!("{path}|{item}").as_str())
                && !referenced.contains(item)
                && mounts.nodes.iter().filter(|n| n.path == path && n.item == item).all(|n| m.controls.get(&n.controls).is_none_or(|c| c.is_empty()))
        };
        let signature = |item: &str| -> String {
            let it = &m.items[item];
            format!("{:?}|{:?}|{:?}|{:?}|{:?}|{:?}", it.ops, it.bound_ammo, it.unmodeled, m.references.get(item), m.aiming_ads_seconds.get(item), m.profile_ids.get(item))
        };
        for (g, group) in groups.iter().enumerate() {
            sym.redundant[g] = vec![false; group.choices.len() + 1];
            if sym.member[g].is_some() {
                continue; // a symmetry class already orders these choices
            }
            for (i, ci) in group.choices.iter().enumerate() {
                if !ci.cost.is_finite() || !item_plain(&group.path, &ci.item) {
                    continue;
                }
                let twin = group.choices.iter().any(|cj| {
                    quoted(&cj.item) < quoted(&ci.item)
                        && cj.cost == ci.cost
                        && (!alternates || counted(m, cj) == counted(m, ci))
                        && item_plain(&group.path, &cj.item)
                        && signature(&cj.item) == signature(&ci.item)
                        && item_swap_invariant(m, &group.path, &ci.item, &cj.item)
                });
                if twin {
                    sym.redundant[g][i + 1] = true;
                    sym.redundant_count += 1;
                }
            }
        }
        items.sort_by_key(|i| quoted(i));
        for (g, group) in groups.iter().enumerate() {
            if sym.member[g].is_some() {
                let mut r = vec![EMPTY];
                r.extend(group.choices.iter().map(|c| items.iter().position(|i| *i == c.item).unwrap() as u32));
                sym.rank[g] = r;
            }
        }
        sym
    }
}

/// Is the compiled model invariant under swapping the contents of slot paths `a` and `b`?
fn swap_invariant(m: &Model, a: &str, b: &str) -> bool {
    let mounts = &m.mounts;
    let players_a: Vec<&Player> = mounts.players.iter().filter(|p| p.path == a).collect();
    let players_b: Vec<&Player> = mounts.players.iter().filter(|p| p.path == b).collect();
    let nodes_a: Vec<&Node> = mounts.nodes.iter().filter(|n| n.path == a).collect();
    let nodes_b: Vec<&Node> = mounts.nodes.iter().filter(|n| n.path == b).collect();
    let trace = std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some();
    if players_a.len() != players_b.len() || nodes_a.len() != nodes_b.len() {
        if trace {
            eprintln!("symmetry: {a} vs {b}: {}/{} players, {}/{} nodes", players_a.len(), players_b.len(), nodes_a.len(), nodes_b.len());
        }
        return false;
    }
    let mut players = Vec::new();
    for pa in &players_a {
        let Some(pb) = players_b.iter().find(|p| p.item == pa.item) else { return false };
        if pa.cost != pb.cost {
            return false;
        }
        players.push((*pa, *pb));
    }
    let mut nodes = Vec::new();
    for na in &nodes_a {
        let Some(nb) = nodes_b.iter().find(|n| n.item == na.item && n.host == na.host) else {
            if trace {
                eprintln!("symmetry: {a} vs {b}: no node for item {} host {:?} at {b}", na.item, na.host);
            }
            return false;
        };
        nodes.push((*na, *nb));
    }
    automorphism(m, &players, &nodes, false)
}

/// Is the compiled model invariant under swapping items `a` and `b` at slot path `path`?
fn item_swap_invariant(m: &Model, path: &str, a: &str, b: &str) -> bool {
    item_swap(m, path, a, b, false)
}

/// Is the compiled model invariant under swapping items `a` and `b` at slot path `path`, with the attachment budget
/// row ignored when `ignore_budget` (their prices may then differ; a twin that costs no more keeps the budget)?
pub fn item_swap(m: &Model, path: &str, a: &str, b: &str, ignore_budget: bool) -> bool {
    let mounts = &m.mounts;
    let player = |item: &str| -> Vec<&Player> { mounts.players.iter().filter(|p| p.path == path && p.item == item).collect() };
    let node = |item: &str| -> Vec<&Node> { mounts.nodes.iter().filter(|n| n.path == path && n.item == item).collect() };
    let (pa, pb, na, nb) = (player(a), player(b), node(a), node(b));
    if pa.len() != 1 || pb.len() != 1 || (!ignore_budget && pa[0].cost != pb[0].cost) || na.len() != nb.len() {
        return false;
    }
    let mut nodes = Vec::new();
    for x in &na {
        let Some(y) = nb.iter().find(|n| n.host == x.host) else { return false };
        nodes.push((*x, *y));
    }
    automorphism(m, &[(pa[0], pb[0])], &nodes, ignore_budget)
}

/// Does σ (exchanging each pair's purchase variable and mount-node variables) map the Boolean network and the
/// constraint rows onto themselves?
fn automorphism(m: &Model, players: &[(&Player, &Player)], nodes: &[(&Node, &Node)], ignore_budget: bool) -> bool {
    let mounts = &m.mounts;
    let mut map: HashMap<String, String> = HashMap::new();
    let pair = |x: &Ref, y: &Ref, map: &mut HashMap<String, String>| -> bool {
        match (x, y) {
            (Ref::Const(u), Ref::Const(v)) => u == v,
            (Ref::Var(u), Ref::Var(v)) => {
                for (from, to) in [(u, v), (v, u)] {
                    match map.get(from) {
                        Some(t) if t != to => return false,
                        _ => {
                            map.insert(from.clone(), to.clone());
                        }
                    }
                }
                true
            }
            _ => false,
        }
    };
    for (pa, pb) in players {
        if !pair(&pa.var, &pb.var, &mut map) {
            return false;
        }
    }
    for (na, nb) in nodes {
        if !pair(&na.equipped, &nb.equipped, &mut map) || !pair(&na.default_mounted, &nb.default_mounted, &mut map) || !pair(&na.active, &nb.active, &mut map) {
            return false;
        }
    }
    // Extend σ through the Boolean network: a mapped node's arguments map position by position onto its image's
    // (e.g. the slot-availability atoms under each mount node), to a fixpoint. Conflicts fail; the invariance
    // checks below then verify the extended σ on the whole network and every constraint.
    loop {
        let mut grew = false;
        let pairs: Vec<(String, String)> = map.iter().map(|(a, b)| (a.clone(), b.clone())).collect();
        for (from, to) in pairs {
            let (Some(x), Some(y)) = (mounts.booleans.get(&from), mounts.booleans.get(&to)) else { continue };
            if x.kind != y.kind || x.args.len() != y.args.len() {
                return false;
            }
            for (u, v) in x.args.iter().zip(&y.args) {
                let before = map.len();
                if !pair(u, v, &mut map) {
                    if std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some() {
                        eprintln!("symmetry: downward conflict {from} -> {to}: {u:?} vs {v:?}");
                    }
                    return false;
                }
                grew |= map.len() != before;
            }
        }
        // Upward: a node whose arguments' images are exactly another node's arguments (same kind) is its image.
        let key = |kind: &str, args: Vec<String>| -> String {
            let mut a = args;
            if kind != "not" {
                a.sort();
            }
            format!("{kind}({})", a.join(","))
        };
        let text = |r: &Ref, map: &HashMap<String, String>| -> String {
            match r {
                Ref::Const(v) => format!("#{v}"),
                Ref::Var(n) => map.get(n).cloned().unwrap_or_else(|| n.clone()),
            }
        };
        let plain_text = |r: &Ref| -> String {
            match r {
                Ref::Const(v) => format!("#{v}"),
                Ref::Var(n) => n.clone(),
            }
        };
        let by_key: HashMap<String, &String> = mounts.booleans.iter().map(|(n, b)| (key(&b.kind, b.args.iter().map(plain_text).collect()), n)).collect();
        let mut names: Vec<&String> = mounts.booleans.keys().collect();
        names.sort();
        for name in names {
            if map.contains_key(name.as_str()) {
                continue;
            }
            let b = &mounts.booleans[name];
            if !b.args.iter().any(|a| matches!(a, Ref::Var(v) if map.contains_key(v))) {
                continue;
            }
            let Some(&image) = by_key.get(&key(&b.kind, b.args.iter().map(|a| text(a, &map)).collect())) else {
                if std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some() {
                    eprintln!("symmetry: upward: no image for {name} = {}", key(&b.kind, b.args.iter().map(|a| text(a, &map)).collect()));
                }
                return false;
            };
            if image != name {
                let before = map.len();
                if !pair(&Ref::Var(name.clone()), &Ref::Var(image.clone()), &mut map) {
                    return false;
                }
                grew |= map.len() != before;
            }
        }
        if !grew {
            break;
        }
    }
    let sigma = |name: &str| -> String { map.get(name).cloned().unwrap_or_else(|| name.to_string()) };
    let arg = |r: &Ref| -> String {
        match r {
            Ref::Const(v) => format!("#{v}"),
            Ref::Var(n) => sigma(n),
        }
    };
    let plain = |r: &Ref| -> String {
        match r {
            Ref::Const(v) => format!("#{v}"),
            Ref::Var(n) => n.clone(),
        }
    };
    let trace = std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some();
    // Boolean network: σ(node) must be the node at σ(name).
    for (name, node) in &mounts.booleans {
        let Some(image) = mounts.booleans.get(&sigma(name)) else { return false };
        if image.kind != node.kind {
            if trace {
                eprintln!("symmetry: σ({name}) = {} has kind {} vs {}", sigma(name), image.kind, node.kind);
            }
            return false;
        }
        let mut x: Vec<String> = node.args.iter().map(arg).collect();
        let mut y: Vec<String> = image.args.iter().map(plain).collect();
        if node.kind != "not" {
            x.sort();
            y.sort();
        }
        if x != y {
            if trace {
                eprintln!("symmetry: σ({name}) = {}: arguments {x:?} vs {y:?}", sigma(name));
            }
            return false;
        }
    }
    // Constraints: the multiset of rows is invariant.
    let row = |terms: Vec<(String, f64)>, sense: &str, bound: f64| -> String {
        let mut t = terms;
        t.sort_by(|p, q| p.0.cmp(&q.0).then(p.1.total_cmp(&q.1)));
        format!("{t:?}{sense}{bound}")
    };
    let mut before: HashMap<String, i64> = HashMap::new();
    for c in mounts.constraints.iter().filter(|c| !(ignore_budget && c.name == "attachment_budget")) {
        *before.entry(row(c.terms.clone(), &c.sense, c.bound)).or_default() += 1;
        *before.entry(row(c.terms.iter().map(|(n, v)| (sigma(n), *v)).collect(), &c.sense, c.bound)).or_default() -= 1;
    }
    let ok = before.values().all(|&v| v == 0);
    if !ok && trace {
        let unmatched: Vec<&String> = before.iter().filter(|(_, v)| **v != 0).map(|(k, _)| k).take(4).collect();
        eprintln!("symmetry: constraint rows not invariant, e.g. {unmatched:?}");
    }
    ok
}

/// What a choice counts as when builds are told apart: (family, label), or none.
fn counted<'a>(m: &'a Model, c: &crate::legal::Choice) -> Option<(&'a String, &'a String)> {
    let p = &m.mounts.players[c.player];
    p.family.as_ref().zip(p.label.as_ref())
}

/// Decision groups whose every choice is a pure patch at a finite price, on plain nodes (no default mount, no
/// hosted sockets, no tuning): the candidate slots of symmetry classes and patch packages.
///
/// A pure patch writes only integer `Addend`s (magnitude ≤ 2^20, to buckets no other source writes inexactly and no
/// tuning control adds to) and zero `Mult_A`; it has no laser, reference, tuning, sockets, ammo, special fire, and no
/// override requires it. With `alternates`, slots with a counted part stay out: a build that ranks behind its twin may
/// still be the alternate when the two hold different counted parts.
pub fn patch_groups(m: &Model, legality: &Legality, control_adds: &dyn Fn(u32) -> bool, alternates: bool) -> Vec<usize> {
    let groups = &legality.groups;
    let mounts = &m.mounts;
    let group_keys: HashSet<&str> = mounts.groups.iter().map(|g| g.key.as_str()).collect();
    let mut out = Vec::new();
    let required: HashSet<&str> = m.items.values().filter_map(|i| i.r#override.as_ref()).flat_map(|o| o.requires.iter().map(String::as_str)).collect();
    // Buckets with a non-integer (or huge) Addend from any operation.
    let mut inexact: HashSet<u32> = HashSet::new();
    let integer = |v: f64| v.fract() == 0.0 && v.abs() <= (1u64 << 20) as f64;
    for op in m.weapon_ops.iter().chain(m.items.values().flat_map(|i| i.ops.iter())) {
        if op.modifier == crate::model::Modifier::Add && !integer(op.value) {
            inexact.extend(op.writes.iter().copied());
        }
    }
    let pure = |item: &str| -> bool {
        let Some(it) = m.items.get(item) else { return false };
        it.tune_ids.is_empty()
            && !it.bound_ammo
            && it.r#override.is_none()
            && !it.unmodeled
            && !required.contains(item)
            && it.ops.iter().all(|op| {
                op.laser.is_none()
                    && op.reference.is_none()
                    && match op.modifier {
                        crate::model::Modifier::Add => {
                            integer(op.value) && op.writes.iter().all(|w| !inexact.contains(w) && !control_adds(*w))
                        }
                        crate::model::Modifier::MultA => op.value == 0.0,
                        _ => op.writes.is_empty(),
                    }
            })
    };
    for (g, group) in groups.iter().enumerate() {
        if alternates && group.choices.iter().any(|c| counted(m, c).is_some()) {
            continue;
        }
        if group.choices.is_empty() || !group.choices.iter().all(|c| pure(&c.item) && c.cost.is_finite()) {
            if std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some() && group.choices.iter().any(|c| pure(&c.item)) {
                let impure: Vec<&str> = group.choices.iter().filter(|c| !pure(&c.item)).map(|c| c.item.as_str()).collect();
                eprintln!("symmetry: slot {} not a candidate: impure choices {impure:?}", group.path);
            }
            continue;
        }
        let nodes: Vec<&crate::model::Node> = mounts.nodes.iter().filter(|n| n.path == group.path).collect();
        let plain = nodes.iter().all(|n| {
            matches!(n.default_mounted, Ref::Const(v) if v == 0.0)
                && !group_keys.contains(format!("{}|{}", n.path, n.item).as_str())
                && m.controls.get(&n.controls).is_none_or(|c| c.is_empty())
        });
        if !plain {
            if std::env::var_os("ACCEL_TRACE_SYMMETRY").is_some() {
                eprintln!("symmetry: slot {} not a candidate: a node is default-mounted, hosts sockets or is tuned", group.path);
            }
            continue;
        }
        out.push(g);
    }
    out
}
