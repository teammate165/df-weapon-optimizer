//! Accelerated solver core (spec: .scratch/solver-rebuild/spec.md). Milestone 1: the scoring core that
//! reproduces the JavaScript calculator bit for bit from an exported model.
pub mod chart;
pub mod curves;
pub mod exp;
pub mod fire;
pub mod fold;
pub mod jsmath;
pub mod model;
pub mod mounts;
pub mod scorer;
