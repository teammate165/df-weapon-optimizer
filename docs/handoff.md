# Handoff: All-Round approved, optimizing continues (2026-12-28)

## State

- **Branch `one-search`** (worktree `df-weapon-optimizer-pairs`). Everything is committed, local only: nothing pushed, merged or deployed. `source` must stay a true exhaustive solver; merge or deploy only when the user asks.
- **Speed target met:** all 12 test guns prove the trade and the tie-break in WebAssembly, one thread, 30 s, with and without a locked sight ([times](research/2026-12-27-one-search.md#fast-enough-for-the-site-2026-12-28)).
- **Checks passed:** `verify_rust` 28/28, `diff_rust` on every weapon in three modes (207 identical) and `--quick` (no difference), `bench_wasm` 69/69, `run_tests.py --all`, `native_oracle.mjs --trade`, `rust_bounds` 69/69, and All-Round by hand on the builder page.
- **The benchmark baseline was accepted again:** AKM Operations ADS limited changed because sideways kick now counts double. Its old build scores 11.99 under that rule, the new one 11.51.

## Next action

Keep optimizing on this branch, starting with the guns under Open. The [design](superpowers/specs/2026-12-28-all-round-design.md) is approved (user, 2026-12-28); do not reopen it.

## Open

- AS Val (every mode but Warfare), and in Detonation the M4A1, M16A4 and SMG-45, stay Best found at 30 s. The Warfare M4A1 leaves the tie-break open. Not diagnosed.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [Research log](research/2026-12-27-one-search.md), [soundness arguments](optimization/pruning_proofs.md#rust-solver-all-round-trades-2026-12-28).
- Local only: `.scratch/all-round-speed/` (`bench.mjs` times the 12 guns, `random_check.mjs` compares with the solver of 3c9ab84).
