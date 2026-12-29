//! The lean solver (plan: `docs/research/2026-12-29-lean-solver-rewrite.md`). Same model and request in, same result out as
//! `solver/rust`. In reading order: the score (`model` to `scorer`), what each part adds (`expr`, `rows`), what no search needs
//! (`reduce`, `packages`, `symmetry`), bounds (`chart_bound`, `kick`, `bounds`, `tables`, `nodes`, `priced`), one layout's sliders
//! (`tune`), the slot order (`order`), the search with one question type (`search`, helped by `find`), and the questions a request
//! asks of it: Max, Min, Balanced and alternates (`solve`, `differ`), Low Recoil's quick build (`quick`), All-Round (`trade`).
//! `check` samples builds that every bound must let through.
pub mod alloc;
pub mod bounds;
pub mod chart;
pub mod check;
pub mod chart_bound;
pub mod curves;
pub mod differ;
pub mod expr;
pub mod find;
pub mod fire;
pub mod fold;
pub mod formula;
pub mod interval;
pub mod jsmath;
pub mod kick;
pub mod legal;
pub mod model;
pub mod mounts;
pub mod nodes;
pub mod objective;
pub mod order;
pub mod packages;
pub mod priced;
pub mod profile;
pub mod quick;
pub mod reduce;
pub mod request;
pub mod rows;
pub mod scorer;
pub mod search;
pub mod solve;
pub mod stats;
pub mod symmetry;
pub mod tables;
pub mod trade;
pub mod tune;
