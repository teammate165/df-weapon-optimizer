# Handoff: All-Round approved, close the open guns (2026-12-28)

## State

- **Branch `one-search`** (worktree `df-weapon-optimizer-pairs`). Everything is committed, local only. All-Round stays off `source`, which must stay a true exhaustive solver; merge, push or deploy only when the user asks.
- **The [design](superpowers/specs/2026-12-28-all-round-design.md) is approved** (user, 2026-12-28); do not reopen it. The user wants optimizing to continue here.
- **Speed:** the 12 test guns prove the trade and the tie-break in WebAssembly, one thread, 30 s, with and without a locked sight ([times](research/2026-12-27-one-search.md#fast-enough-for-the-site-2026-12-28)). Over all 104 Operations cases, 99 prove both.
- **All-Round now has standing checks:** `verify_rust` asks the brute-force fixtures for the trade and samples the M1014; `bench_wasm.mjs --all-round` fails when a gun loses a proof; `tests/random_trades.mjs` compares with an older solver. `run_tests.py --changed` names them.

## Next action

Find why the K416 stays open in Operations, with the `diagnose-rust-stall` skill, then try the fix on the other open guns. The control is already built: `.scratch/rust/all-round-ef434d8.exe` and `.wasm`.

`node tools/bench_wasm.mjs --all-round --jobs 1 --weapons 18010000013,18030000002,18050000033+13020000599+13420000005`

Stop when `bench_wasm.mjs --all-round` proves more than 99 cases and loses none, and every check in the `solver-experiment` skill's step 4 that applies passes. Fixes are global: no per-weapon case.

## Open

- **Operations, WebAssembly, one thread:** trade open on the K416, the S12K and both AS Vals; tie-break open on the SVCH with its long barrel and burst bolt. Not diagnosed.
- **Detonation** (native, 30-60 s): trade open on the M4A1, M16A4, SMG-45 and AS Val. **Warfare:** the M4A1's tie-break. Not timed in WebAssembly: `bench_wasm` runs Operations only.
- `bench_wasm --all-round` runs without a locked sight; `solve_at.mjs --all-round --sight` covers one gun at a time.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [Research log](research/2026-12-27-one-search.md), [soundness arguments](optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28).
- Local only: `.scratch/rust/all-round-baseline.json`, `.scratch/all-round-bench.json` (each gun's build and time), `.scratch/rust/control-3c9ab84.exe` (the solver from before the trade search).
