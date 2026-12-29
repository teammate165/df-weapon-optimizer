//! Legality of attachment choices: the compiled mount model's decision groups (one per slot path), its Boolean
//! activation network and its policy constraints, evaluated three-valued on partial assignments as
//! `tools/mount_search.mjs` does (`session().possible()`, `bounds()`). Boolean definition rows (`c_*`) are
//! evaluated directly, and one-request rows are enforced by each group's domain.
use crate::model::{Mounts, Ref};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Atom {
    Const(bool),
    Var(u32),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Decision,
    And,
    Or,
    Not,
}

struct Var {
    kind: Kind,
    args: Vec<Atom>,
    /// For a decision variable: its group and its position in the group's domain (1-based; 0 is "none").
    group: u32,
    choice: u32,
}

struct Row {
    terms: Vec<(u32, f64)>,
    constant: f64,
    sense: Sense,
    bound: f64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Sense {
    Le,
    Ge,
    Eq,
}

/// One purchasable choice in a decision group.
#[derive(Clone, Debug)]
pub struct Choice {
    pub player: usize,
    pub var: u32,
    pub item: String,
    pub cost: f64,
}

/// A decision group: every purchase at one slot path. Domain index 0 is "nothing purchased here".
#[derive(Clone, Debug)]
pub struct Group {
    pub path: String,
    pub choices: Vec<Choice>,
    /// No legal build leaves the slot empty: a lock, on the part itself or on one it carries (`Legality::settle`).
    pub filled: bool,
}

pub struct Legality {
    vars: Vec<Var>,
    names: HashMap<String, u32>,
    rows: Vec<Row>,
    /// Per row: the decision groups its value depends on (through the Boolean network), as a bit mask; every bit
    /// when there are more than 64 groups. Recomputed by `reorder`.
    row_groups: Vec<u64>,
    /// Per row: those of them that can break it by staying empty (`Session::may_be_empty`).
    row_empties: Vec<u64>,
    pub groups: Vec<Group>,
    /// For each player (model order): its group and domain index, if it is a decision.
    pub player_choice: Vec<Option<(usize, usize)>>,
}

/// An assignment: for each group, `UNDECIDED` or the chosen domain index (0 = none).
pub const UNDECIDED: u16 = u16::MAX;

/// Three-valued evaluation state for one assignment.
pub struct Session<'a> {
    pub legality: &'a Legality,
    pub assignment: Vec<u16>,
    epoch: u32,
    /// Per variable, packed so one load answers a lookup: `epoch << 2 | low << 1 | high`, valid when its epoch
    /// is the session's (epochs stay below 2^30).
    memo: Vec<u32>,
    pub evaluations: u64,
}

const EPOCH_LIMIT: u32 = 1 << 30;

impl Legality {
    pub fn new(mounts: &Mounts) -> Result<Legality, String> {
        let mut names: HashMap<String, u32> = HashMap::new();
        let mut vars: Vec<Var> = Vec::new();
        let mut intern = |name: &str, vars: &mut Vec<Var>| -> u32 {
            if let Some(&i) = names.get(name) {
                return i;
            }
            let i = vars.len() as u32;
            names.insert(name.to_string(), i);
            vars.push(Var { kind: Kind::Decision, args: Vec::new(), group: u32::MAX, choice: 0 });
            i
        };
        // Decision groups, ordered by path depth, then path (as mount_search orders them without priorities).
        let mut by_path: Vec<(String, Vec<usize>)> = Vec::new();
        let mut path_index: HashMap<String, usize> = HashMap::new();
        for (i, p) in mounts.players.iter().enumerate() {
            if let Ref::Var(_) = p.var {
                let k = *path_index.entry(p.path.clone()).or_insert_with(|| {
                    by_path.push((p.path.clone(), Vec::new()));
                    by_path.len() - 1
                });
                by_path[k].1.push(i);
            }
        }
        let depth = |p: &str| p.split('/').filter(|s| !s.is_empty()).count();
        by_path.sort_by(|a, b| depth(&a.0).cmp(&depth(&b.0)).then_with(|| a.0.cmp(&b.0)));
        let mut groups = Vec::new();
        let mut player_choice = vec![None; mounts.players.len()];
        for (g, (path, players)) in by_path.into_iter().enumerate() {
            let mut choices = Vec::new();
            for (c, &pi) in players.iter().enumerate() {
                let p = &mounts.players[pi];
                let Ref::Var(name) = &p.var else { unreachable!() };
                let v = intern(name, &mut vars);
                vars[v as usize].group = g as u32;
                vars[v as usize].choice = (c + 1) as u32;
                let cost = p.cost.unwrap_or(f64::NAN);
                choices.push(Choice { player: pi, var: v, item: p.item.clone(), cost });
                player_choice[pi] = Some((g, c + 1));
            }
            groups.push(Group { path, choices, filled: false });
        }
        let mut names_sorted: Vec<&String> = mounts.booleans.keys().collect();
        names_sorted.sort();
        for name in &names_sorted {
            intern(name, &mut vars);
        }
        let atom = |r: &Ref, vars: &mut Vec<Var>, intern: &mut dyn FnMut(&str, &mut Vec<Var>) -> u32| match r {
            Ref::Const(v) => Atom::Const(*v != 0.0),
            Ref::Var(name) => Atom::Var(intern(name, vars)),
        };
        for name in &names_sorted {
            let node = &mounts.booleans[*name];
            let kind = match node.kind.as_str() {
                "and" => Kind::And,
                "or" => Kind::Or,
                "not" => Kind::Not,
                other => return Err(format!("unknown boolean kind {other}")),
            };
            let args: Vec<Atom> = node.args.iter().map(|a| atom(a, &mut vars, &mut intern)).collect();
            let i = intern(name, &mut vars) as usize;
            vars[i].kind = kind;
            vars[i].args = args;
        }
        // Every remaining variable must be a decision (mount_search refuses other free variables).
        for (name, &i) in &names {
            let v = &vars[i as usize];
            if v.kind == Kind::Decision && v.group == u32::MAX {
                return Err(format!("mount variable {name} is neither a purchase nor a Boolean"));
            }
        }
        let mut rows = Vec::new();
        for c in &mounts.constraints {
            if c.name.starts_with("c_") || c.name.starts_with("one_request_") {
                continue;
            }
            let sense = match c.sense.as_str() {
                "<=" => Sense::Le,
                ">=" => Sense::Ge,
                "==" => Sense::Eq,
                other => return Err(format!("unknown constraint sense {other}")),
            };
            let mut terms = Vec::new();
            for (name, a) in &c.terms {
                let i = *names.get(name).ok_or_else(|| format!("constraint {} reads unknown variable {name}", c.name))?;
                terms.push((i, *a));
            }
            // A row whose terms all folded to constants holds always or never. One that never holds is a request no
            // build meets, such as a lock on a part that cannot mount.
            let holds = match sense {
                Sense::Eq => c.bound == 0.0,
                Sense::Le => c.bound >= 0.0,
                Sense::Ge => c.bound <= 0.0,
            };
            if terms.is_empty() && holds {
                continue;
            }
            rows.push(Row { terms, constant: 0.0, sense, bound: c.bound });
        }
        let mut legality = Legality { vars, names, rows, groups, player_choice, row_groups: Vec::new(), row_empties: Vec::new() };
        legality.index_rows();
        Ok(legality)
    }

    /// Take the marked choices (per group and domain index) out, then every choice no legal build holds.
    pub fn forbid<T>(&mut self, gone: &[Vec<Option<T>>]) {
        self.remove(&|g, c| gone[g][c].is_some());
        self.settle();
    }

    /// Take out every choice that alone breaks a row, with the slots left without one and the rows that then always hold:
    /// the search would try each at every node, to find the same (M700 with the Whirlwind frame: 21 of 35 slots).
    /// Slots with one choice possible count as decided meanwhile, so a locked part takes out what it switches off.
    pub fn settle(&mut self) {
        let mut sure = vec![UNDECIDED; self.groups.len()];
        let mut gone: Vec<Vec<bool>> = self.groups.iter().map(|g| vec![false; g.choices.len() + 1]).collect();
        loop {
            let mut s = self.session();
            s.set(&sure);
            if !s.possible() {
                return; // No legal build: the search says so.
            }
            let before = sure.clone();
            let mut found = false;
            for g in 0..gone.len() {
                for c in 0..gone[g].len() {
                    if gone[g][c] || sure[g] != UNDECIDED {
                        continue;
                    }
                    let mut one = sure.clone();
                    one[g] = c as u16;
                    s.set(&one);
                    if !s.possible() {
                        gone[g][c] = true;
                        found = true;
                    }
                }
                let mut left = (0..gone[g].len()).filter(|&c| !gone[g][c]);
                if let (Some(c), None) = (left.next(), left.next()) {
                    sure[g] = c as u16;
                }
            }
            if !found && sure == before {
                break;
            }
        }
        self.remove(&|g, c| gone[g][c]);
    }

    /// Choices that never happen become constants, and rows that always hold go. "None" stays in every domain left.
    fn remove(&mut self, gone: &dyn Fn(usize, usize) -> bool) {
        let mut at: Vec<Vec<Option<usize>>> = Vec::new();
        let mut groups = Vec::new();
        let mut index = Vec::new();
        for (g, group) in std::mem::take(&mut self.groups).into_iter().enumerate() {
            let mut next = 0;
            at.push((0..=group.choices.len()).map(|c| (c > 0 && !gone(g, c)).then(|| { next += 1; next })).collect());
            index.push(groups.len());
            if next > 0 {
                let choices = group.choices.into_iter().enumerate().filter(|(c, _)| !gone(g, c + 1)).map(|(_, x)| x).collect();
                groups.push(Group { path: group.path, choices, filled: group.filled || gone(g, 0) });
            }
        }
        self.groups = groups;
        for v in self.vars.iter_mut().filter(|v| v.kind == Kind::Decision) {
            match at[v.group as usize][v.choice as usize] {
                Some(c) => (v.group, v.choice) = (index[v.group as usize] as u32, c as u32),
                None => (v.kind, v.group) = (Kind::Or, u32::MAX), // An empty "or": false.
            }
        }
        for pc in &mut self.player_choice {
            *pc = pc.and_then(|(g, c)| at[g][c].map(|c| (index[g], c)));
        }
        let mut s = self.session();
        let open: Vec<bool> = self.rows.iter().map(|r| {
            let (lower, upper) = s.range(r);
            r.sense != Sense::Le && lower < r.bound - 1e-8 || r.sense != Sense::Ge && upper > r.bound + 1e-8
        }).collect();
        let mut open = open.into_iter();
        self.rows.retain(|_| open.next().unwrap());
        self.index_rows();
    }

    fn index_rows(&mut self) {
        self.row_groups = self.compute_row_groups();
        self.row_empties = self.compute_row_empties();
    }

    /// See `row_empties`. An empty slot only lowers the upper ends of its choices, so a variable's upper end can fall by the
    /// slots read through an even number of "not"s, and its lower end rise by the others.
    fn compute_row_empties(&self) -> Vec<u64> {
        if self.groups.len() > 64 {
            return vec![u64::MAX; self.rows.len()];
        }
        // Per variable: the slots that can (lower its upper end, raise its lower end).
        fn ends(l: &Legality, i: usize, memo: &mut [Option<(u64, u64)>]) -> (u64, u64) {
            if let Some(m) = memo[i] {
                return m;
            }
            let v = &l.vars[i];
            let m = match v.kind {
                Kind::Decision => (if v.group == u32::MAX { 0 } else { 1 << v.group }, 0),
                _ => v.args.iter().fold((0, 0), |m, a| match a {
                    Atom::Const(_) => m,
                    Atom::Var(j) => { let (fall, rise) = ends(l, *j as usize, memo); if v.kind == Kind::Not { (m.0 | rise, m.1 | fall) } else { (m.0 | fall, m.1 | rise) } }
                }),
            };
            memo[i] = Some(m);
            m
        }
        let mut memo = vec![None; self.vars.len()];
        self.rows.iter().map(|r| r.terms.iter().fold(0, |m, &(i, a)| {
            let (fall, rise) = ends(self, i as usize, &mut memo);
            // The row's upper end falls with that of a positive term, and with the lower end of a negative one.
            let (upper, lower) = if a >= 0.0 { (fall, rise) } else { (rise, fall) };
            m | if r.sense == Sense::Le { 0 } else { upper } | if r.sense == Sense::Ge { 0 } else { lower }
        })).collect()
    }

    /// The decision groups each row depends on (see `row_groups`).
    fn compute_row_groups(&self) -> Vec<u64> {
        if self.groups.len() > 64 {
            return vec![u64::MAX; self.rows.len()];
        }
        // Memoized depth-first walk of the Boolean network (acyclic: a definition only reads earlier atoms).
        fn deps(l: &Legality, i: usize, memo: &mut [Option<u64>], depth: usize) -> u64 {
            if let Some(m) = memo[i] {
                return m;
            }
            let v = &l.vars[i];
            let m = if depth > 4096 {
                u64::MAX
            } else {
                match v.kind {
                    Kind::Decision if v.group != u32::MAX => 1u64 << v.group,
                    Kind::Decision => 0,
                    _ => v.args.iter().fold(0, |m, a| match a {
                        Atom::Const(_) => m,
                        Atom::Var(j) => m | deps(l, *j as usize, memo, depth + 1),
                    }),
                }
            };
            memo[i] = Some(m);
            m
        }
        let mut memo = vec![None; self.vars.len()];
        // A row that depends on no group is checked every time: no change of one would ever trigger it.
        self.rows.iter().map(|r| match r.terms.iter().fold(0, |m, &(i, _)| m | deps(self, i as usize, &mut memo, 0)) {
            0 => u64::MAX,
            m => m,
        }).collect()
    }

    /// The decision groups an atom's value depends on, through the Boolean network (no 64-group limit).
    pub fn atom_groups(&self, a: Atom) -> Vec<usize> {
        let mut seen = vec![false; self.vars.len()];
        let mut stack: Vec<u32> = match a {
            Atom::Var(i) => vec![i],
            Atom::Const(_) => Vec::new(),
        };
        let mut out = Vec::new();
        while let Some(i) = stack.pop() {
            if std::mem::replace(&mut seen[i as usize], true) {
                continue;
            }
            let v = &self.vars[i as usize];
            match v.kind {
                Kind::Decision if v.group != u32::MAX => out.push(v.group as usize),
                Kind::Decision => {}
                _ => stack.extend(v.args.iter().filter_map(|a| if let Atom::Var(j) = a { Some(*j) } else { None })),
            }
        }
        out.sort_unstable();
        out.dedup();
        out
    }

    /// The bit of decision group `g` for `Session::possible_after`.
    pub fn group_bit(&self, g: usize) -> u64 {
        if self.groups.len() > 64 { u64::MAX } else { 1u64 << g }
    }

    /// Reorder the decision groups: position i takes the group now at `order[i]`.
    pub fn reorder(&mut self, order: &[usize]) {
        let mut inverse = vec![0usize; order.len()];
        for (new, &old) in order.iter().enumerate() {
            inverse[old] = new;
        }
        self.groups = order.iter().map(|&old| self.groups[old].clone()).collect();
        for v in &mut self.vars {
            if v.kind == Kind::Decision && v.group != u32::MAX {
                v.group = inverse[v.group as usize] as u32;
            }
        }
        for pc in self.player_choice.iter_mut().flatten() {
            pc.0 = inverse[pc.0];
        }
        self.index_rows();
    }

    pub fn atom(&self, r: &Ref) -> Atom {
        match r {
            Ref::Const(v) => Atom::Const(*v != 0.0),
            Ref::Var(name) => self.names.get(name).map(|&i| Atom::Var(i)).unwrap_or(Atom::Const(false)),
        }
    }

    /// (variables, constraint rows, row terms): diagnostics.
    pub fn size(&self) -> (usize, usize, usize) {
        (self.vars.len(), self.rows.len(), self.rows.iter().map(|r| r.terms.len()).sum())
    }

    pub fn session(&self) -> Session<'_> {
        let n = self.vars.len();
        Session {
            legality: self,
            assignment: vec![UNDECIDED; self.groups.len()],
            epoch: 1,
            memo: vec![0; n],
            evaluations: 0,
        }
    }
}

impl<'a> Session<'a> {
    /// Forget cached values; call after changing the assignment.
    pub fn touch(&mut self) {
        self.epoch += 1;
        if self.epoch == EPOCH_LIMIT {
            self.memo.iter_mut().for_each(|s| *s = 0);
            self.epoch = 1;
        }
    }

    pub fn set(&mut self, assignment: &[u16]) {
        self.assignment.copy_from_slice(assignment);
        self.touch();
    }

    fn bounds(&mut self, i: u32) -> (u8, u8) {
        let iu = i as usize;
        let m = self.memo[iu];
        if m >> 2 == self.epoch {
            return (((m >> 1) & 1) as u8, (m & 1) as u8);
        }
        self.evaluations += 1;
        let l = self.legality;
        let v = &l.vars[iu];
        let (lo, hi) = match v.kind {
            Kind::Decision => match self.assignment[v.group as usize] {
                UNDECIDED => (0, 1),
                c => {
                    let x = (c as u32 == v.choice) as u8;
                    (x, x)
                }
            },
            Kind::Not => {
                let (a, b) = self.atom_bounds(l.vars[iu].args[0]);
                (1 - b, 1 - a)
            }
            Kind::And => {
                let (mut lo, mut hi) = (1u8, 1u8);
                for k in 0..l.vars[iu].args.len() {
                    let (a, b) = self.atom_bounds(l.vars[iu].args[k]);
                    lo &= a;
                    hi &= b;
                    if hi == 0 {
                        break;
                    }
                }
                (lo, hi)
            }
            Kind::Or => {
                let (mut lo, mut hi) = (0u8, 0u8);
                for k in 0..l.vars[iu].args.len() {
                    let (a, b) = self.atom_bounds(l.vars[iu].args[k]);
                    lo |= a;
                    hi |= b;
                    if lo == 1 {
                        break;
                    }
                }
                (lo, hi)
            }
        };
        self.memo[iu] = self.epoch << 2 | (lo as u32) << 1 | hi as u32;
        (lo, hi)
    }

    /// (low, high) of an atom: (1,1) certainly true, (0,0) certainly false, (0,1) undetermined.
    pub fn atom_bounds(&mut self, a: Atom) -> (u8, u8) {
        match a {
            Atom::Const(b) => (b as u8, b as u8),
            Atom::Var(i) => self.bounds(i),
        }
    }

    /// The least and most a row's sum can reach.
    fn range(&mut self, r: &Row) -> (f64, f64) {
        let (mut lower, mut upper) = (r.constant, r.constant);
        for &(i, a) in &r.terms {
            let (lo, hi) = self.bounds(i);
            let (lo, hi) = (lo as f64, hi as f64);
            lower += a * if a < 0.0 { hi } else { lo };
            upper += a * if a < 0.0 { lo } else { hi };
        }
        (lower, upper)
    }

    /// Can the current partial assignment still be completed legally, as far as interval reasoning shows?
    /// (Exact on complete assignments.)
    pub fn possible(&mut self) -> bool {
        self.possible_after(u64::MAX)
    }

    /// `possible()` for an assignment that differs only in the groups of `changed` (a bit mask, `group_bit`) from
    /// one already known to be possible: a row that depends on none of those groups has the same bounds as there,
    /// so only the other rows are checked. `u64::MAX` checks every row.
    pub fn possible_after(&mut self, changed: u64) -> bool {
        self.rows_hold(&self.legality.row_groups, changed)
    }

    /// `possible_after` for one slot that went from undecided to empty.
    pub fn may_be_empty(&mut self, g: usize) -> bool {
        let out = self.rows_hold(&self.legality.row_empties, self.legality.group_bit(g));
        debug_assert_eq!(out, self.possible_after(self.legality.group_bit(g)));
        out
    }

    fn rows_hold(&mut self, reads: &[u64], changed: u64) -> bool {
        for (r, &groups) in self.legality.rows.iter().zip(reads) {
            if groups & changed == 0 {
                continue;
            }
            let (lower, upper) = self.range(r);
            if r.sense != Sense::Le && upper < r.bound - 1e-8 || r.sense != Sense::Ge && lower > r.bound + 1e-8 {
                return false;
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legality(either: [&str; 2]) -> Legality {
        let player = |path: &str, var: &str| serde_json::json!({"path": path, "item": var, "var": var, "cost": 0.0, "family": null, "label": null});
        let mounts = serde_json::json!({"budget": null, "nodes": [], "groups": [],
            "players": [player("1", "a"), player("1", "b"), player("2", "c")],
            "booleans": {"any": {"kind": "or", "args": either}},
            "constraints": [{"name": "one_of", "terms": [["any", 1.0]], "sense": "==", "bound": 1.0}]});
        Legality::new(&serde_json::from_value(mounts).unwrap()).unwrap()
    }

    #[test]
    fn any_of_one_slot_fills_it() {
        for (either, filled) in [(["a", "b"], true), (["a", "c"], false)] {
            let mut l = legality(either);
            l.settle();
            assert_eq!(l.groups.iter().map(|g| g.filled).collect::<Vec<_>>(), [filled, false]);
            let mut s = l.session();
            s.assignment[0] = 0;
            s.touch();
            assert_eq!(s.may_be_empty(0), !filled);
        }
    }
}
