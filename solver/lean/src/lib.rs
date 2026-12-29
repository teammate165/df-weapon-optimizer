//! The lean solver (plan: `docs/research/2026-12-29-lean-solver-rewrite.md`). Same model and request in, same result out as
//! `solver/rust`. In reading order: the score (`model` to `scorer`), what each part adds (`expr`, `rows`), what no search needs
//! (`reduce`, `packages`, `symmetry`).
pub mod bounds;
pub mod chart;
pub mod curves;
pub mod expr;
pub mod fire;
pub mod fold;
pub mod formula;
pub mod interval;
pub mod jsmath;
pub mod kick;
pub mod legal;
pub mod model;
pub mod mounts;
pub mod objective;
pub mod packages;
pub mod reduce;
pub mod request;
pub mod rows;
pub mod scorer;
pub mod stats;
pub mod symmetry;
