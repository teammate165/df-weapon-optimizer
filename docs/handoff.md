# Handoff: All-Round proves every gun in every mode (2026-12-28)

## State

- **Merged into `source`** (user, 2026-12-28) from `one-search`. The other presets keep their exhaustive search: no certificate changed or was lost. It is the page's default goal (user, 2026-12-28); bolt actions and the bow get the Low Recoil result. Deploy only when the user asks.
- **The [design](superpowers/specs/2026-12-28-all-round-design.md) is approved** (user, 2026-12-28); do not reopen it.
- **Speed:** all 306 cases in the three modes prove the trade and the tie-break natively (one thread, 30 s), counted by status. In WebAssembly all 104 Operations cases do, the slowest at 13.9 s, and so does every gun it covers in Detonation (slowest the M16A4, 20.4 s) and Warfare (10.5 s, with the game running) ([latest round](research/2026-12-27-one-search.md#half-the-time-went-to-the-local-search-2026-12-28-evening)).

## Next action

If more speed is wanted, look for fewer nodes: the priced bound takes 80 to 95% of a slow gun's time, and making each call cheaper is used up (five ideas, all within 5%). `node tools/solver_outliers.mjs` ranks the guns.

After any change to `trade_search`, run All-Round with `ACCEL_CHECK_TREE=1`: no line may say `TREE VIOLATION`. Fixes are global: no per-weapon case.

## Open

- **Holographic Sight locked, native, 30 s:** Warfare, the SCAR-H (tie-break). `SIGHT=13110000040 MODE=mp node .scratch/trend/run.mjs <binary> 30 <tag> 1 18010000021` repeats one.
- WebAssembly: the M700 with a Whirlwind kit locked (Low Recoil, not All-Round) ends *Best found* at 30 s in every mode. `bench_wasm --mode bd|mp` times the other modes.
- `solve_at.mjs --all-round` drops the solver's stage lines (`trade:`, `steady:`); `.scratch/trend/run.mjs` keeps them (`MODE=bd` for Detonation).
- `bench_wasm --all-round` runs without a locked sight; `solve_at.mjs --all-round --sight` covers one.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [Research log](research/2026-12-27-one-search.md), [soundness arguments](optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28).
- Local only: `.scratch/rust/all-round-ef434d8.exe` and `.wasm` (before this change), `.scratch/rust/lean2.exe` and `.wasm` (now), `.scratch/all-round-bench.json` and `.scratch/trend/` (runs and logs).
