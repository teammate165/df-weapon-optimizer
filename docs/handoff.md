# Handoff: All-Round proves every Operations gun (2026-12-28)

## State

- **Branch `one-search`** (worktree `df-weapon-optimizer-pairs`), local only. All-Round stays off `source`, which must stay a true exhaustive solver; merge, push or deploy only when the user asks.
- **The [design](superpowers/specs/2026-12-28-all-round-design.md) is approved** (user, 2026-12-28); do not reopen it.
- **Speed:** all 104 Operations cases prove the trade and the tie-break in WebAssembly, one thread, 30 s; the slowest is the K416 at 22 s ([what was wrong, and the checks](research/2026-12-27-one-search.md#every-step-started-over-2026-12-28-later)).

## Next action

Replace `covers` in `trade_search` by one tree whose closed branches remember the cap and goal they were closed for ([why](research/2026-12-27-one-search.md#near-misses-and-wasted-rounds-2026-12-28-evening)). Write the proof first. Fixes are global: no per-weapon case.

Stop when the M16A4 and SMG-45 prove in Detonation well within 30 s native, `bench_wasm.mjs --all-round` still proves 104 of 104, no gun loses a proof in Detonation or Warfare (a cap order that looked good in Operations lost the MDR there), and the checks in the `solver-experiment` skill's step 4 pass. After any change to `trade_search`, also run All-Round with `ACCEL_CHECK_CARRIED=1`: no line may say `CARRIED VIOLATION`.

## Open

- **Native, one thread, 30 s:** Detonation, the M16A4 and SMG-45, which take 31 and 28 s on a quiet machine. Not timed since: the CI-19 with a locked Holographic Sight. Not timed in WebAssembly: `bench_wasm` runs Operations only.
- `solve_at.mjs --all-round` drops the solver's stage lines (`trade:`, `steady:`); `.scratch/trend/run.mjs` keeps them (`MODE=bd` for Detonation).
- `bench_wasm --all-round` runs without a locked sight; `solve_at.mjs --all-round --sight` covers one.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [Research log](research/2026-12-27-one-search.md), [soundness arguments](optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28).
- Local only: `.scratch/rust/all-round-ef434d8.exe` and `.wasm` (before this change), `.scratch/rust/day2.exe` (after), `.scratch/all-round-bench.json` and `.scratch/trend/` (runs and logs).
