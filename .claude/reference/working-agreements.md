# Working agreements

- **Exactness first.** Solver speed work is judged by time to close a certified proof, with identical certificates, native replay and the oracle passing. Time to find a better build doesn't count. Label every result *certified* or *Best found*.
- **Fixes are global.** Cover both search methods (Coordinate passes, Exact ordinary) and preflight, for all major and detailed stat limits. Add no per-weapon special cases.
- **Defaults:** Detonation, Compound Bow excluded, 32 partitions, 6 workers per case, 4 cases at once, hardware acceleration (WebGPU) on, Coordinate passes as the Workshop default. Keep worker counts unchanged when diagnosing speed.
- **When something regresses, first ask what changed since the last fast run** (`git diff` the solver files), after checking that run's certificate still holds (the `diagnose-slow-solve` skill). Check local fixtures before blaming missing data.
- **Test solver changes on the regression set** in `docs/optimization/solver_performance.md`, not full sweeps; run a sweep only when asked.
- **Finish what was asked.** "Push to live" or "push" means complete the release (see skills). Dirty unrelated files are reported, not a reason to stop.
- **Previews must actually load** in a browser before you share the link.
- **Reports:** lead with the verdict, give measured numbers in a table, link evidence files, separate verified from hypothesis and live from local. No ETAs for open proofs. Check status when asked: no polling watchers or pop-ups.
