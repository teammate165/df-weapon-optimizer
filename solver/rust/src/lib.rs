//! Rust solver core (spec: .scratch/solver-rebuild/spec.md). Milestone 1: the scoring core that
//! reproduces the JavaScript calculator bit for bit from an exported model.
pub mod alloc;
pub mod bound;
pub mod boxeval;
pub mod chart;
pub mod curves;
pub mod differ;
pub mod dominance;
pub mod fire;
pub mod fold;
pub mod interval;
pub mod kick;
pub mod legal;
pub mod jsmath;
pub mod model;
pub mod mounts;
pub mod objective;
pub mod packages;
pub mod priced;
pub mod scorer;
pub mod search;
pub mod shard;
pub mod stats;
pub mod symmetry;
pub mod tune;
pub mod why;
