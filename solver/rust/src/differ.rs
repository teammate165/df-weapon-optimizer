//! How many parts differ between two builds, for Operations' alternates. The rules live in
//! `tools/build_difference.mjs`; the exporter gives each purchasable part its family and label, or none when it
//! never counts. A build's value in a family is the set of its labels there, and two builds differ by the number of
//! families whose sets differ (a Hamming distance, so the triangle inequality holds).
use crate::legal::{Legality, UNDECIDED};
use crate::model::Mounts;
use std::collections::HashMap;

/// Each alternate differs from every better result in at least this many families (`MIN_DIFFERENCE`).
pub const MIN_DIFFERENCE: usize = 3;

/// A build's counted parts: (family, label) pairs, sorted, without repeats.
pub type Signature = Vec<(u32, u32)>;

pub struct Differ {
    /// Per decision group, per domain index (0 = nothing bought): the counted part.
    pub(crate) parts: Vec<Vec<Option<(u32, u32)>>>,
    /// Per decision group: the families its choices can change, as a bit mask.
    pub(crate) touches: Vec<u64>,
    /// Slot path → decision group, for builds given as configurations.
    pub(crate) paths: HashMap<String, usize>,
    pub(crate) items: Vec<HashMap<String, usize>>,
}

impl Differ {
    pub fn new(mounts: &Mounts, legality: &Legality) -> Result<Differ, String> {
        let (mut families, mut labels) = (HashMap::new(), HashMap::new());
        let mut parts = Vec::new();
        let mut touches = Vec::new();
        for group in &legality.groups {
            let mut row = vec![None];
            let mut mask = 0u64;
            for choice in &group.choices {
                let player = &mounts.players[choice.player];
                row.push(match (&player.family, &player.label) {
                    (Some(family), Some(label)) => {
                        let next = families.len() as u32;
                        let family = *families.entry(family.clone()).or_insert(next);
                        let next = labels.len() as u32;
                        let label = *labels.entry(label.clone()).or_insert(next);
                        if family >= 64 {
                            return Err("more than 64 part families".into());
                        }
                        mask |= 1 << family;
                        Some((family, label))
                    }
                    _ => None,
                });
            }
            parts.push(row);
            touches.push(mask);
        }
        Ok(Differ {
            parts,
            touches,
            paths: legality.groups.iter().enumerate().map(|(g, x)| (x.path.clone(), g)).collect(),
            items: legality.groups.iter().map(|x| x.choices.iter().enumerate().map(|(c, y)| (y.item.clone(), c + 1)).collect()).collect(),
        })
    }

    /// The counted parts decided so far.
    pub fn signature(&self, assign: &[u16]) -> Signature {
        let mut out: Signature = assign.iter().zip(&self.parts).filter(|&(&c, _)| c != UNDECIDED).filter_map(|(&c, row)| row[c as usize]).collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    pub fn config_signature(&self, config: &[(String, String)]) -> Signature {
        let mut out: Signature = config.iter().filter_map(|(path, item)| {
            let g = *self.paths.get(path)?;
            self.parts[g][*self.items[g].get(item)?]
        }).collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    /// `config_signature` of a build from an earlier search, which must hold no counted part this search left out.
    pub fn known_signature(&self, mounts: &Mounts, config: &[(String, String)]) -> Result<Signature, String> {
        for (path, item) in config {
            let counted = mounts.players.iter().any(|p| p.path == *path && p.item == *item && p.family.is_some());
            if counted && !self.paths.get(path).is_some_and(|&g| self.items[g].contains_key(item)) {
                return Err(format!("apart: part {item} at {path} is not in this search"));
            }
        }
        Ok(self.config_signature(config))
    }

    /// The families an undecided group can still change.
    pub fn open(&self, assign: &[u16]) -> u64 {
        assign.iter().zip(&self.touches).filter(|&(&c, _)| c == UNDECIDED).fold(0, |mask, (_, &t)| mask | t)
    }

    /// The most families in which a completion can differ from `other`: every open family counts as different.
    pub fn most(&self, assign: &[u16], other: &Signature) -> usize {
        let open = self.open(assign);
        (open | different(&self.signature(assign), other)).count_ones() as usize
    }
}

/// Every result must differ from each of these builds in at least `MIN_DIFFERENCE` families (the quick alternates).
pub struct Apart {
    pub differ: Differ,
    pub from: Vec<Signature>,
}

impl Apart {
    /// Can a completion still differ enough from each? Exact once every group is decided.
    pub fn reaches(&self, assign: &[u16]) -> bool {
        self.from.iter().all(|s| self.differ.most(assign, s) >= MIN_DIFFERENCE)
    }

    /// Bans each choice of an undecided group after which no completion differs enough: once a branch has no family to
    /// spare, the earlier build's own parts there (`Priced::refutes` then prices the rest without them).
    pub fn bans(&self, assign: &[u16], ban: &mut [u64]) {
        let mut one = assign.to_vec();
        for s in &self.from {
            let spare = self.differ.most(assign, s).saturating_sub(MIN_DIFFERENCE);
            for g in 0..assign.len() {
                if assign[g] != UNDECIDED || self.differ.touches[g].count_ones() as usize <= spare {
                    continue;
                }
                for c in 0..self.differ.parts[g].len().min(64) {
                    one[g] = c as u16;
                    if self.differ.most(&one, s) < MIN_DIFFERENCE {
                        ban[g] |= 1 << c;
                    }
                }
                one[g] = UNDECIDED;
            }
        }
    }

    /// `holds` for a build another search found; no when it has a counted part this search left out.
    pub fn takes(&self, mounts: &Mounts, config: &[(String, String)]) -> bool {
        self.differ.known_signature(mounts, config).is_ok_and(|own| self.from.iter().all(|s| count(&own, s) >= MIN_DIFFERENCE))
    }

    pub fn holds(&self, config: &[(String, String)]) -> bool {
        let own = self.differ.config_signature(config);
        self.from.iter().all(|s| count(&own, s) >= MIN_DIFFERENCE)
    }
}

/// The families in which two signatures differ, as a bit mask.
pub fn different(a: &Signature, b: &Signature) -> u64 {
    let (mut i, mut j, mut mask) = (0, 0, 0u64);
    while i < a.len() || j < b.len() {
        match (a.get(i), b.get(j)) {
            (Some(x), Some(y)) if x == y => {
                i += 1;
                j += 1;
            }
            (Some(x), y) if y.is_none_or(|y| x < y) => {
                mask |= 1 << x.0;
                i += 1;
            }
            (_, Some(y)) => {
                mask |= 1 << y.0;
                j += 1;
            }
            _ => unreachable!(),
        }
    }
    mask
}

pub fn count(a: &Signature, b: &Signature) -> usize {
    different(a, b).count_ones() as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Four groups: a stock and its pad (one family), a muzzle, and an uncounted patch.
    fn differ() -> Differ {
        Differ {
            parts: vec![vec![None, Some((0, 0)), Some((0, 1))], vec![None, Some((0, 2))], vec![None, Some((1, 3)), Some((1, 4))], vec![None, None]],
            touches: vec![1, 1, 2, 0],
            paths: HashMap::new(),
            items: Vec::new(),
        }
    }

    #[test]
    fn linked_parts_count_once_and_patches_never() {
        let d = differ();
        let s = |a: &[u16]| d.signature(a);
        assert_eq!(count(&s(&[1, 1, 1, 1]), &s(&[2, 0, 1, 0])), 1);
        assert_eq!(count(&s(&[1, 1, 1, 0]), &s(&[1, 0, 1, 1])), 1);
        assert_eq!(count(&s(&[1, 1, 1, 0]), &s(&[2, 1, 2, 0])), 2);
        assert_eq!(count(&s(&[0, 0, 0, 0]), &s(&[0, 0, 0, 1])), 0);
    }

    #[test]
    fn the_partial_bound_covers_every_completion() {
        let d = differ();
        let sizes = [3u16, 2, 3, 2];
        let mut full: Vec<Vec<u16>> = vec![vec![]];
        for n in sizes {
            full = full.iter().flat_map(|a| (0..n).map(move |c| [a.clone(), vec![c]].concat())).collect();
        }
        for target in &full {
            let target = d.signature(target);
            for build in &full {
                let exact = count(&d.signature(build), &target);
                assert_eq!(d.most(build, &target), exact);
                for depth in 0..4 {
                    let mut partial = build.clone();
                    partial[depth..].fill(UNDECIDED);
                    assert!(d.most(&partial, &target) >= exact);
                }
            }
        }
    }
}
