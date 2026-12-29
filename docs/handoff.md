# Handoff: faster solver and site cleanup are live (2026-12-29)

## State

- **Live site:** source `dd08edd` (Pages `43ff1e9`), verified. The solver's cheaper memory takes the same search node for node; on the site engine All-Round in Detonation takes 261 instead of 533 s over 120 cases, worst gun 25.7 to 16.2 s, everything certified. The stock part's row is named and `builder/app.js` is split.
- **Live price Worker:** deployed 2026-12-28 21:32 UTC from `8ff2c9c`; the user keeps it. Refreshes took at most 9 ms of CPU in the first 3 hours (limit 10); the daily history save took up to 27, and asks 12 items a run in place of 45 since the redeploy of 2026-12-29 04:19 UTC.
- Local copies: `.scratch/rust/rel-2.exe` and `.wasm` are the released solver, the control for the next change; the standing benchmark baseline is its.

## Next action

All-Round's three Operations builds, found in one solver call, are merged into `source` but not released: releasing needs the user's approval. After 03:00 UTC on 2026-12-30, check the price Worker's smaller history batches against its TODO item.

The merged code passed `verify_rust`, the suites and `bench_wasm --all-round`. At release, take the new standing baselines (`bench_wasm --accept`, also with `--all-round`).

## Then

- **Meta page:** updated 2026-12-29 from `.scratch/meta-20261229/` (local only; keep it). Its builds use Low Recoil, not All-Round.
- **Price Worker:** if `prices-missed` lines become common, look at the API's answer time first (two groups missed a turn in the first night).
- **Solver:** every idea of the last handoff has a verdict. Do not retry: joining two halves of the gun, learning from dead ends by testing which choices matter, starting a bound from its neighbours' mixes, stopping it once a mix breaks no limit, approximate exp and ln, the next slot chosen by prices, more or fewer cuts per node.

## Open, unverified

- The priced bound is still most of a hard solve. A dead end's cause read from the bound's own prices would be nearly free, for at most 28% of its time, but needs its own proof.
- Warfare with a Holographic Sight locked: the SCAR-H's tie-break stayed open at 30 s on 2026-12-28; not rerun with the new solver. The same for the M700 with a Whirlwind kit locked in WebAssembly.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.
- After any change to `trade_search`, run All-Round with `ACCEL_CHECK_TREE=1`: no line may say `TREE VIOLATION`.

## Evidence

- [CPU speed notes](optimization/rust_cpu_speed.md#cheap-memory-2026-12-29), [soundness arguments](optimization/pruning_proofs.md), [prices](mechanics/catalog_sync_and_prices.md#price-worker-cpu-time-2026-12-29).
- Local only: `.scratch/solver-rebuild/research/24-two-halves.md`, `25-memory-and-warm-mixes.md`, `26-dead-ends.md`; site times per gun in `.scratch/bench-20261229/` (`fast/` is the new solver).
