//! Mount activation from the compiled mount graph (`compileMounts`): which nodes a set of purchases
//! mounts, in the native resolver's order (depth-first, sockets in source order).
use crate::model::{Mounts, Ref};
use std::collections::HashMap;

pub struct MountGraph {
    player_index: HashMap<(String, String), usize>,
    group_index: HashMap<String, usize>,
    root: usize,
}

#[derive(Clone, Debug)]
pub struct MountedNode {
    pub node: usize,
    pub equipped: bool,
}

impl MountGraph {
    pub fn new(mounts: &Mounts, weapon_id: &str) -> Result<Self, String> {
        let player_index = mounts
            .players
            .iter()
            .enumerate()
            .map(|(i, p)| ((p.path.clone(), p.item.clone()), i))
            .collect();
        let group_index: HashMap<String, usize> =
            mounts.groups.iter().enumerate().map(|(i, g)| (g.key.clone(), i)).collect();
        let root = *group_index
            .get(&format!("|{weapon_id}"))
            .ok_or("mount graph has no root group")?;
        Ok(MountGraph { player_index, group_index, root })
    }

    /// Mounted nodes for a configuration (purchased `(slotPath, itemId)` pairs), and its price.
    pub fn mount<'a>(&self, mounts: &'a Mounts, config: &[(String, String)]) -> Result<(Vec<MountedNode>, f64), String> {
        let mut values: HashMap<&str, bool> = HashMap::new();
        for (path, item) in config {
            let index = self
                .player_index
                .get(&(path.clone(), item.clone()))
                .ok_or_else(|| format!("no purchase {item} at slot {path}"))?;
            match &mounts.players[*index].var {
                Ref::Var(name) => {
                    values.insert(name.as_str(), true);
                }
                Ref::Const(_) => return Err(format!("purchase {item} at slot {path} is unavailable")),
            }
        }
        for player in &mounts.players {
            if let Ref::Var(name) = &player.var {
                values.entry(name.as_str()).or_insert(false);
            }
        }
        let mut evaluator = Evaluator { mounts, values };
        let mut out = Vec::new();
        let mut cost = 0.0;
        self.visit(mounts, self.root, &mut evaluator, &mut out, &mut cost)?;
        Ok((out, cost))
    }

    fn visit<'a>(
        &self,
        mounts: &'a Mounts,
        group: usize,
        evaluator: &mut Evaluator<'a>,
        out: &mut Vec<MountedNode>,
        cost: &mut f64,
    ) -> Result<(), String> {
        for slot in &mounts.groups[group].slots {
            let mut mounted = None;
            for &index in &slot.nodes {
                if evaluator.truth(&mounts.nodes[index].active)? {
                    if mounted.is_some() {
                        return Err(format!("two items mounted at slot {}", slot.path));
                    }
                    mounted = Some(index);
                }
            }
            let Some(index) = mounted else { continue };
            let node = &mounts.nodes[index];
            let equipped = evaluator.truth(&node.equipped)?;
            if equipped {
                let player = self
                    .player_index
                    .get(&(node.path.clone(), node.item.clone()))
                    .ok_or("equipped node without a purchase")?;
                *cost += mounts.players[*player].cost.unwrap_or(f64::NAN);
            }
            out.push(MountedNode { node: index, equipped });
            if let Some(&child) = self.group_index.get(&format!("{}|{}", node.path, node.item)) {
                self.visit(mounts, child, evaluator, out, cost)?;
            }
        }
        Ok(())
    }
}

struct Evaluator<'a> {
    mounts: &'a Mounts,
    values: HashMap<&'a str, bool>,
}

impl<'a> Evaluator<'a> {
    fn truth(&mut self, r: &'a Ref) -> Result<bool, String> {
        match r {
            Ref::Const(v) => Ok(*v != 0.0),
            Ref::Var(name) => self.var(name),
        }
    }

    fn var(&mut self, name: &'a str) -> Result<bool, String> {
        if let Some(&v) = self.values.get(name) {
            return Ok(v);
        }
        let node = self.mounts.booleans.get(name).ok_or_else(|| format!("unknown mount variable {name}"))?;
        let value = match node.kind.as_str() {
            "and" => {
                let mut all = true;
                for arg in &node.args {
                    if !self.truth(arg)? {
                        all = false;
                        break;
                    }
                }
                all
            }
            "or" => {
                let mut any = false;
                for arg in &node.args {
                    if self.truth(arg)? {
                        any = true;
                        break;
                    }
                }
                any
            }
            "not" => !self.truth(&node.args[0])?,
            other => return Err(format!("unknown boolean kind {other}")),
        };
        self.values.insert(name, value);
        Ok(value)
    }
}
