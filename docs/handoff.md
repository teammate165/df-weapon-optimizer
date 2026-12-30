# Handoff: the steady kick counts as climb, live (2026-12-30)

## State

- **Solver:** `solver/lean` is released, threads kept in the native build, no checkpoints or resume. The old one stays in `solver/rust` (built as `solver-old`) until TODO.md says otherwise. [Principles and numbers](research/2026-12-29-lean-solver-rewrite.md); the worker's report, logs and answers are in `.scratch/lean-solver-20261229/` (local only).
- **Live site:** source `11db021` (Pages `1ef8449`), verified 2026-12-30. All-Round, 30 s on one core: everything certified in Operations (121 cases, worst 26.4 s) and Detonation (120, worst 23.8 s), both timed with Delta Force running and, for Operations, other solves beside it, so they read high. Warfare not rerun.
- **Live price Worker:** deployed 2026-12-28 21:32 UTC from `8ff2c9c`; the user keeps it. Refreshes took at most 9 ms of CPU in the first 3 hours (limit 10); the daily history save took up to 27, and asks 12 items a run in place of 45 since the redeploy of 2026-12-29 04:19 UTC.
- Local copies: `.scratch/rust/rel-5.exe` and `.wasm` are the released solver (`rel-4` is the way back, with the old score), the control for the next change. The `verify_rust` baseline is `rel-5`'s; the `bench_wasm` baselines are still `rel-4`'s ([TODO](../TODO.md)). This release's check logs and sway comparison are in `.scratch/steady-kick-20261230/`.

## Next action

Take the `rel-5` site baselines with the game closed. Open work is in [TODO.md](../TODO.md); tight Operations budgets (120,000 to 200,000 for attachments) are the slowest searches left, and the user chose to leave them.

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
