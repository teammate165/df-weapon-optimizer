//! The order slots are decided in. Any order is exact; this one makes the bounds tight early.
use crate::legal::Legality;
use crate::nodes::Bounder;
use crate::scorer::Prepared;
use std::collections::HashMap;

/// Group indices in walk order. A slot follows its host. `apart`: slots whose parts tell two builds apart go before the rest, so
/// a branch that cannot differ enough ends before its patches and sights are enumerated.
pub fn arrange(p: &Prepared, legality: &Legality, b: &mut Bounder, apart: bool) -> Vec<usize> {
    let groups = &legality.groups;
    let n = groups.len();
    // Influence reads the plain bound (no joint kick bound): a joint-aware order took M4A1 kick-only Max from 45k to 3.7k nodes
    // but QJB 201 50/50 from 7.5M to 9.6M (2026-12-07).
    let joint = b.eval.joint.take();
    let influence: Vec<f64> = (0..n).map(|g| b.slot_influence(p, g)).collect();
    let index: HashMap<&str, usize> = groups.iter().enumerate().map(|(i, g)| (g.path.as_str(), i)).collect();
    let parents: Vec<Option<usize>> = groups.iter().map(|g| {
        std::iter::successors(g.path.rsplit_once('/'), |(head, _)| head.rsplit_once('/')).find_map(|(head, _)| index.get(head).copied())
    }).collect();
    let under = |g: usize, host: usize| std::iter::successors(parents[g], |&x| parents[x]).any(|x| x == host);
    // x gates h when an item's activation reads x and the item carries h (its slot's group or one below it), x not being h or one
    // of h's hosts. QJB 201's slot 5 magazine switches slot 72's default barrel on and slot 2's barrels off; left late, the bound
    // counts both hosts' subtrees.
    let mut gates: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (reads, carried) in b.activation_links(legality) {
        for &x in &reads {
            for &h in &carried {
                if x != h && !under(h, x) && !gates[x].contains(&h) {
                    gates[x].push(h);
                }
            }
        }
    }
    // What ranks a slot besides its influence. Influence sees neither a locked slot, which counts as possibly empty until it is
    // decided (SG552, locked magazine under an ADS limit: bound 22.5 to 26.6), nor an open firing schedule, which counts as the
    // slowest one (QJB 201 gas block: 1.6 to 5.3): those two go first (2026-12-26). At equal influence, slots that can change the
    // loss go first, as a node pins only once every such slot is decided (M4A1 camera-only, 2026-12-07); then, for a Custom list,
    // those that loosen the first tiebreak most (AKM lowest gun kick, then ADS time).
    let first: Vec<(bool, bool, bool)> = (0..n).map(|g| {
        let counts = groups[g].choices.iter().any(|c| p.model.mounts.players[c.player].family.is_some());
        (groups[g].filled, b.decision_times(&b.eval, g), apart && counts)
    }).collect();
    let then: Vec<(bool, f64)> = (0..n).map(|g| (b.decision_touches_loss(g), if b.eval.objective.custom { b.slot_tail_influence(p, g) } else { 0.0 })).collect();
    b.eval.joint = joint;
    let mut placed = vec![false; n];
    let mut order = Vec::with_capacity(n);
    while order.len() < n {
        // A gating slot ranks with the most influential unplaced one it gates, and goes before it.
        let lift = |g: usize| gates[g].iter().filter(|&&h| !placed[h]).fold((influence[g], false), |(m, _), &h| (m.max(influence[h]), true));
        let next = (0..n).filter(|&g| !placed[g] && parents[g].is_none_or(|q| placed[q])).max_by(|&x, &y| {
            let (a, c) = (lift(x), lift(y));
            first[x].cmp(&first[y]).then(a.0.total_cmp(&c.0)).then(a.1.cmp(&c.1)).then(influence[x].total_cmp(&influence[y]))
                .then(then[x].0.cmp(&then[y].0)).then(then[x].1.total_cmp(&then[y].1)).then(y.cmp(&x))
        }).unwrap();
        placed[next] = true;
        order.push(next);
    }
    order
}
