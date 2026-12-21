# Working agreements

- **Exactness first.** Solver speed work is judged by time to close a certified proof, with identical certificates, native replay and the oracle passing. Time to find a better build doesn't count. Label every result *certified* or *Best found*.
- **Fixes are global.** Cover both search methods (Coordinate passes, the exact Rust solver native and WebAssembly) and preflight, for all major and detailed stat limits. Add no per-weapon special cases.
- **Defaults:** Coordinate passes is the Workshop default. Sweep defaults (modes, workers, cases at once) live in the `arsenal-sweep` skill. Keep worker and thread counts unchanged when diagnosing speed.
- **When something regresses, first ask what changed since the last fast run** (`git diff` the solver files), after checking that run's certificate still holds (the `diagnose-accelerated-stall` skill). Check local fixtures before blaming missing data.
- **The Accelerated solver is the source of truth for certification** (user, 2026-12-07). Check solver updates against the oracle's brute-force fixtures and earlier Accelerated certificates, never Node (Exact ordinary) proofs or old Node sweeps. Verification should be fast: `node tools/verify_accelerated.mjs --data <export>/data` runs every check in parallel in about 2 min and gates each benchmark certificate against the standing baseline (`.scratch/accelerated/bench-baseline.json`); add `--accept` to make a passing run the new baseline. `node tools/diff_accelerated.mjs --control <old exe>` compares two builds over weapons × modes × weight sets.
- **Test solver changes on the regression set** in `docs/optimization/solver_performance.md`, not full sweeps; run a sweep only when asked.
- **Finish what was asked.** "Push to live" or "push" means complete the release (see skills). Dirty unrelated files are reported, not a reason to stop.
- **Previews must actually load** in a browser before you share the link.
- **Reports:** lead with the verdict, give measured numbers in a table, link evidence files, separate verified from hypothesis and live from local. No ETAs for open proofs. Check status when asked: no polling watchers or pop-ups.
