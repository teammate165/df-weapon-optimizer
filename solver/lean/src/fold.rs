//! Fold-operation interpreter: the calculator's `u(pack, build, {tacticalEffective: true, tunes})` state.
//! Collect operations in native order, keep the strongest laser bonus per target, resolve references,
//! fold the buckets, map main attributes through their curves, and read stats with `value`.
use crate::curves;
use crate::jsmath;
use crate::model::{MappingType, Modifier};
use crate::scorer::{MountedNode, Prepared};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
pub struct Bucket {
    pub initial: Option<f64>,
    pub addend: f64,
    pub mult_a: f64,
    pub mult_c: f64,
}

impl Default for Bucket {
    fn default() -> Self {
        Bucket { initial: None, addend: 0.0, mult_a: 0.0, mult_c: 1.0 }
    }
}

/// Bucket set indexed by target id.
#[derive(Clone)]
pub struct Buckets(pub Vec<Bucket>);

impl Buckets {
    pub fn new(size: usize) -> Self {
        Buckets(vec![Bucket::default(); size])
    }

    /// Calculator `k`: one write of an already-converted number (nonfinite values are ignored).
    pub fn write(&mut self, target: u32, modifier: Modifier, value: f64) {
        if !value.is_finite() {
            return;
        }
        let b = &mut self.0[target as usize];
        match modifier {
            Modifier::Set => b.initial = Some(value),
            Modifier::Add => b.addend += value,
            Modifier::MultA => b.mult_a += value,
            Modifier::MultC => b.mult_c *= value,
            Modifier::None => {}
        }
    }

    /// Calculator `A`: `((initial ?? Number(base)||0) + addend) * (1 + multA) * multC`.
    pub fn value(&self, target: u32, base: f64) -> f64 {
        let b = &self.0[target as usize];
        let start = match b.initial {
            Some(v) => v,
            None => jsmath::or_zero(base),
        };
        (start + b.addend) * (1.0 + b.mult_a) * b.mult_c
    }
}

/// One collected operation (exported, or produced by a tuning slider at evaluation time).
struct Collected<'a> {
    writes: &'a [u32],
    modifier: Modifier,
    value: f64,
    laser: Option<u32>,
    reference: Option<(&'a str, &'a str)>,
    velocity_tune: bool,
}

pub struct State {
    pub numeric: Buckets,
    pub velocity: Buckets,
    pub references: HashMap<String, String>,
    pub base_targets: HashMap<u32, f64>,
    pub applied: Vec<String>,
}

impl State {
    /// Calculator `value(target, fallback = baseTargets[target] || 0)`.
    pub fn value(&self, target: u32, fallback: Option<f64>) -> f64 {
        let fallback = match fallback {
            Some(v) => v,
            None => jsmath::or_zero(self.base_targets.get(&target).copied().unwrap_or(0.0)),
        };
        self.velocity.value(target, self.numeric.value(target, fallback))
    }
}

pub type Tunes = HashMap<String, HashMap<String, f64>>;

pub fn evaluate(p: &Prepared, mounted: &[MountedNode], tunes: &Tunes) -> Result<State, String> {
    let m = &p.model;
    let mut ops: Vec<Collected> = Vec::with_capacity(256);
    for op in &m.weapon_ops {
        ops.push(Collected {
            writes: &op.writes,
            modifier: op.modifier,
            value: op.value,
            laser: op.laser,
            reference: op.reference.as_ref().map(|r| (r.key.as_str(), r.value.as_str())),
            velocity_tune: false,
        });
    }
    let mut bound_ammo = 0;
    let no_tunes = HashMap::new();
    for node in mounted {
        let n = &m.mounts.nodes[node.node];
        let item = m.items.get(&n.item).ok_or_else(|| format!("model has no item {}", n.item))?;
        if item.bound_ammo {
            bound_ammo += 1;
        }
        for op in &item.ops {
            ops.push(Collected {
                writes: &op.writes,
                modifier: op.modifier,
                value: op.value,
                laser: op.laser,
                reference: op.reference.as_ref().map(|r| (r.key.as_str(), r.value.as_str())),
                velocity_tune: false,
            });
        }
        let requested = tunes.get(&n.path).unwrap_or(&no_tunes);
        let controls = m.controls.get(&n.controls).ok_or_else(|| format!("model has no controls {}", n.controls))?;
        for control in controls {
            let Some(&position) = requested.get(&control.tune_id) else { continue };
            if !control.present || !control.enabled {
                continue;
            }
            let applied = curves::tune_value(control, position);
            for function in &control.functions {
                let points = function.curve.as_ref().and_then(|id| m.curves.get(id));
                let Some(value) = points.and_then(|points| curves::evaluate(points, applied)) else { continue };
                if !value.is_finite() {
                    continue;
                }
                ops.push(Collected {
                    writes: &function.writes,
                    modifier: function.modifier,
                    value: if function.velocity { jsmath::fround(value) } else { value },
                    laser: None,
                    reference: None,
                    velocity_tune: function.velocity,
                });
            }
        }
    }
    if bound_ammo > 1 {
        return Err("a build cannot bind more than one ammunition".into());
    }

    // Enabled laser bonuses do not stack: keep the first strongest operation per target.
    let mut best: HashMap<u32, (usize, f64)> = HashMap::new();
    for (index, op) in ops.iter().enumerate() {
        if let Some(target) = op.laser {
            match best.get(&target) {
                Some(&(_, value)) if !(op.value > value) => {}
                _ => {
                    best.insert(target, (index, op.value));
                }
            }
        }
    }
    let kept = |index: usize, op: &Collected| match op.laser {
        Some(target) => best.get(&target).map(|&(i, _)| i) == Some(index),
        None => true,
    };

    let mut references: HashMap<String, String> = m
        .references
        .iter()
        .filter_map(|(k, v)| v.as_ref().map(|v| (k.clone(), v.clone())))
        .collect();
    let mut numeric = Buckets::new(p.target_count);
    let mut velocity = Buckets::new(p.target_count);
    for (index, op) in ops.iter().enumerate() {
        if !kept(index, op) {
            continue;
        }
        if let Some((key, value)) = op.reference {
            references.insert(key.to_string(), value.to_string());
        }
        let buckets = if op.velocity_tune {
            &mut velocity
        } else {
            &mut numeric
        };
        for &target in op.writes {
            buckets.write(target, op.modifier, op.value);
        }
    }

    // Base targets from the resolved references.
    let mut base_targets = p.fixed_targets.clone();
    for (key, table) in &p.profile_targets {
        let id = references.get(key);
        let values = id.and_then(|id| table.profiles.get(id)).unwrap_or(&table.missing);
        for (&target, &value) in values {
            base_targets.insert(target, value);
        }
    }

    // Main-attribute curve mappings, from main attributes read before any mapping writes.
    let mains: Vec<f64> = m.mappings.iter().map(|map| numeric.value(map.main, map.main_base)).collect();
    for (map, &c) in m.mappings.iter().zip(&mains) {
        let points = m.curves.get(&map.curve).ok_or("mapping curve missing")?;
        let l = map.main_base;
        match map.r#type {
            MappingType::Absolute => {
                numeric.write(map.target, Modifier::Set, curves::as_number(curves::evaluate(points, c)));
            }
            MappingType::AbsoluteThenScale => {
                let e = curves::evaluate(points, l);
                let scale = match e {
                    Some(e) if jsmath::truthy(e) => {
                        jsmath::or_zero(base_targets.get(&map.target).copied().unwrap_or(0.0)) / e
                    }
                    _ => 1.0,
                };
                let s = curves::as_number(curves::evaluate(points, c)) * scale;
                numeric.write(map.target, Modifier::Set, s);
            }
            MappingType::Delta => {
                let r = curves::evaluate(points, (c - l) + map.anchor);
                numeric.write(map.target, Modifier::Add, curves::as_number(r));
            }
            MappingType::DeltaThenScale => {
                let r = curves::evaluate(points, (c - l) + map.anchor);
                numeric.write(map.target, Modifier::MultC, curves::as_number(r));
            }
        }
    }

    let applied = mounted.iter().map(|node| m.mounts.nodes[node.node].item.clone()).collect();
    Ok(State { numeric, velocity, references, base_targets, applied })
}
