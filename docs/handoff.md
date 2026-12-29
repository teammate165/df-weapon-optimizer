# Handoff: lean solver rewrite is prepared, not started (2026-12-29)

## State

- **Rewrite:** studied and measured, no solver code changed. Principles, what each rule is worth, plan with gates, and the user's decisions: [lean solver rewrite](research/2026-12-29-lean-solver-rewrite.md). Its tools and raw results are in `.scratch/lean-rewrite-20261229/` (local only; keep it).
- **Live site:** source `7b4f37d` (Pages `c383d14`), verified. All-Round in Operations shows Max and up to two alternates, found in one solver call: 121 cases in 327 s, worst 20.1 s, everything certified.
- **Live price Worker:** deployed 2026-12-28 21:32 UTC from `8ff2c9c`; the user keeps it. Refreshes took at most 9 ms of CPU in the first 3 hours (limit 10); the daily history save took up to 27, and asks 12 items a run in place of 45 since the redeploy of 2026-12-29 04:19 UTC.
- Local copies: `.scratch/rust/rel-3.exe` and `.wasm` are the released solver, the control for the next change; the `bench_wasm` baselines are its. The All-Round agent's report and measurements are in `.scratch/all-round-20261229/`.

## Next action

Read the [rewrite page](research/2026-12-29-lean-solver-rewrite.md). The user has decided: a new crate beside the old solver, and native drops threads, checkpoints and resume. Do step 2 of its plan only: model, score formula, reductions. Stop when `tests/rust_scoring.mjs` is bit-exact, or report why not.

## Then

- **Price Worker, separate from the rewrite:** after 03:00 UTC on 2026-12-30, check its smaller history batches against its TODO item.
- **Meta page:** updated 2026-12-29 from `.scratch/meta-20261229/` (local only; keep it). Its builds use Low Recoil, not All-Round.
- **Price Worker:** if `prices-missed` lines become common, look at the API's answer time first (two groups missed a turn in the first night).
- **Solver:** every idea of the last handoff has a verdict. Do not retry: joining two halves of the gun, learning from dead ends by testing which choices matter, starting a bound from its neighbours' mixes, stopping it once a mix breaks no limit, approximate exp and ln, the next slot chosen by prices, more or fewer cuts per node.

## Open, unverified

- The priced bound is still most of a hard solve. A dead end's cause read from the bound's own prices would be nearly free, for at most 28% of its time, but needs its own proof.
- Warfare with a Holographic Sight locked: the SCAR-H's tie-break stayed open at 30 s on 2026-12-28; not rerun with the new solver. The same for the M700 with a Whirlwind kit locked in WebAssembly.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [CPU speed notes](optimization/rust_cpu_speed.md#cheap-memory-2026-12-29), [soundness arguments](optimization/pruning_proofs.md), [prices](mechanics/catalog_sync_and_prices.md#price-worker-cpu-time-2026-12-29).
- Local only: `.scratch/solver-rebuild/research/24-two-halves.md`, `25-memory-and-warm-mixes.md`, `26-dead-ends.md`; site times per gun in `.scratch/bench-20261229/` (`fast/` is the new solver).
