# Handoff: All-Round proves every gun in every mode (2026-12-28)

## State

- **Branch `one-search`** (worktree `df-weapon-optimizer-pairs`), local only. All-Round stays off `source`, which must stay a true exhaustive solver; merge, push or deploy only when the user asks.
- **The [design](superpowers/specs/2026-12-28-all-round-design.md) is approved** (user, 2026-12-28); do not reopen it.
- **Speed:** all 306 cases in the three modes prove the trade and the tie-break natively (one thread, 30 s); in WebAssembly all 104 Operations cases do, the slowest the K416 at 15.6 s ([the single tree](research/2026-12-27-one-search.md#one-tree-2026-12-28-night)).

## Next action

Ask the user whether the branch is ready to merge. If more speed is wanted, time Detonation in WebAssembly first: the M16A4 takes 28.7 s native there, so on the site it will likely stay open at 30 s.

After any change to `trade_search`, run All-Round with `ACCEL_CHECK_TREE=1`: no line may say `TREE VIOLATION`. Fixes are global: no per-weapon case.

## Open

- **Holographic Sight locked, native, 30 s:** Warfare, the SCAR-H (tie-break) and the .357 Revolver (no build in time). `SIGHT=13110000040 MODE=mp node .scratch/trend/run.mjs <binary> 30 <tag> 1 18010000021` repeats one.
- Detonation and Warfare are not timed in WebAssembly: `bench_wasm` runs Operations only.
- `solve_at.mjs --all-round` drops the solver's stage lines (`trade:`, `steady:`); `.scratch/trend/run.mjs` keeps them (`MODE=bd` for Detonation).
- `bench_wasm --all-round` runs without a locked sight; `solve_at.mjs --all-round --sight` covers one.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [Research log](research/2026-12-27-one-search.md), [soundness arguments](optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28).
- Local only: `.scratch/rust/all-round-ef434d8.exe` and `.wasm` (before this change), `.scratch/rust/tree5.exe` and `.wasm` (now), `.scratch/all-round-bench.json` and `.scratch/trend/` (runs and logs).
