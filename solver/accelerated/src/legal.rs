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
}

pub struct Legality {
    vars: Vec<Var>,
    names: HashMap<String, u32>,
    rows: Vec<Row>,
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
    seen: Vec<u32>,
    low: Vec<u8>,
    high: Vec<u8>,
    pub evaluations: u64,
}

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
            groups.push(Group { path, choices });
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
            rows.push(Row { terms, constant: 0.0, sense, bound: c.bound });
        }
        Ok(Legality { vars, names, rows, groups, player_choice })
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
    }

    /// Purchase variables a single-variable row fixes at zero (policy exclusions, forbidden items).
    pub fn forced_zero(&self) -> std::collections::HashSet<&str> {
        let mut out = std::collections::HashSet::new();
        for r in &self.rows {
            if let [(i, a)] = r.terms[..] {
                let v = &self.vars[i as usize];
                let zero = match r.sense {
                    Sense::Eq => r.bound == 0.0,
                    Sense::Le => a > 0.0 && r.bound < a,
                    Sense::Ge => a < 0.0 && r.bound > a,
                };
                if zero && v.kind == Kind::Decision {
                    if let Some((name, _)) = self.names.iter().find(|(_, j)| **j == i) {
                        out.insert(name.as_str());
                    }
                }
            }
        }
        out
    }

    pub fn atom(&self, r: &Ref) -> Atom {
        match r {
            Ref::Const(v) => Atom::Const(*v != 0.0),
            Ref::Var(name) => self.names.get(name).map(|&i| Atom::Var(i)).unwrap_or(Atom::Const(false)),
        }
    }

    pub fn session(&self) -> Session<'_> {
        let n = self.vars.len();
        Session {
            legality: self,
            assignment: vec![UNDECIDED; self.groups.len()],
            epoch: 1,
            seen: vec![0; n],
            low: vec![0; n],
            high: vec![0; n],
            evaluations: 0,
        }
    }
}

impl<'a> Session<'a> {
    /// Forget cached values; call after changing the assignment.
    pub fn touch(&mut self) {
        self.epoch = self.epoch.wrapping_add(1);
        if self.epoch == 0 {
            self.seen.iter_mut().for_each(|s| *s = 0);
            self.epoch = 1;
        }
    }

    pub fn set(&mut self, assignment: &[u16]) {
        self.assignment.copy_from_slice(assignment);
        self.touch();
    }

    fn bounds(&mut self, i: u32) -> (u8, u8) {
        let iu = i as usize;
        if self.seen[iu] == self.epoch {
            return (self.low[iu], self.high[iu]);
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
        self.seen[iu] = self.epoch;
        self.low[iu] = lo;
        self.high[iu] = hi;
        (lo, hi)
    }

    /// (low, high) of an atom: (1,1) certainly true, (0,0) certainly false, (0,1) undetermined.
    pub fn atom_bounds(&mut self, a: Atom) -> (u8, u8) {
        match a {
            Atom::Const(b) => (b as u8, b as u8),
            Atom::Var(i) => self.bounds(i),
        }
    }

    /// Can the current partial assignment still be completed legally, as far as interval reasoning shows?
    /// (Exact on complete assignments.)
    pub fn possible(&mut self) -> bool {
        let l = self.legality;
        for r in &l.rows {
            let (mut lower, mut upper) = (r.constant, r.constant);
            for &(i, a) in &r.terms {
                let (lo, hi) = self.bounds(i);
                let (lo, hi) = (lo as f64, hi as f64);
                lower += a * if a < 0.0 { hi } else { lo };
                upper += a * if a < 0.0 { lo } else { hi };
            }
            if r.sense != Sense::Le && upper < r.bound - 1e-8 || r.sense != Sense::Ge && lower > r.bound + 1e-8 {
                return false;
            }
        }
        true
    }
}
