# Handoff: sideways 8, kick 10, All-Round at 38%, live (2026-12-30)

## State

- **Solver:** `solver/lean` is released, threads kept in the native build, no checkpoints or resume. The old one stays in `solver/rust` (built as `solver-old`) until TODO.md says otherwise. [Principles and numbers](research/2026-12-29-lean-solver-rewrite.md); the worker's report, logs and answers are in `.scratch/lean-solver-20261229/` (local only).
- **Live site:** source `d2382b1` (Pages `d17e91c`), verified 2026-12-30. All-Round on the site engine, game closed: everything certified in Operations and Detonation. Warfare not rerun. [Score and limits](optimization/recoil_generator.md#sideways-8-kick-10-2026-12-30)
- **Live price Worker:** deployed 2026-12-28 21:32 UTC from `8ff2c9c`; the user keeps it. Refreshes took at most 9 ms of CPU in the first 3 hours (limit 10); the daily history save took up to 27, and asks 12 items a run in place of 45 since the redeploy of 2026-12-29 04:19 UTC.
- Local copies: `.scratch/rust/rel-6.exe` and `.wasm` are the released solver (`rel-5` is the way back, with the old score), the control for the next change. The `verify_rust` and `bench_wasm` baselines are `rel-6`'s.

## Next action

Open work is in [TODO.md](../TODO.md); tight Operations budgets (120,000 to 200,000 for attachments) are the slowest searches left, and the user chose to leave them.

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
