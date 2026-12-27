# Recoil against speed tables: plan (2026-12-27)

**Spec:** [acceptable recoil design](../specs/2026-12-27-acceptable-recoil-design.md), step 1. Run in one session, no product code changes. The user approved planning and running together.

**Goal:** for six guns, the fastest build at each of a set of absolute recoil levels.

**Constraints**
- M4A1, AKM, MP5, Vector, M249, M14; Operations, stock fire rate, no budget, Holographic Sight locked on every build.
- Levels: felt recoil 0.15 to 1.00 of a stock AKM in steps of 0.05 (score = 100 × level²), those between the gun's steadiest build and its stock score.
- Measure: half ADS time plus sprint-to-fire, half ADS movement speed, against stock; set in memory only, the site's `aimPace` is untouched. Precision 2%, as in Quick.
- Sway limits as in Quick (breathing 0.36°, movement 0.80 ×, raised to the steadiest build's own).
- No seeding from known builds. Each row labeled *certified* or *Best found*.

**Task 1: `docs/research/acceptable_recoil_tables.mjs <weapon name>`**
- [x] Solve the steadiest build, then each level through the solver's `recoil_max` and `quick`; replay every row natively.
- [x] Fail if: a replay differs, a score is above its level, a sway limit is broken, or a looser level is more than 2% slower than a tighter one.
- [x] Run the six guns in parallel within the machine's 24 threads; save JSON to `.scratch/acceptable-recoil/frontier/`.

**Task 2: `docs/research/2026-12-27-acceptable-recoil.md`**
- [x] One table per gun (score, ADS time, sprint-to-fire, ADS movement speed, sways, laser parts) and where more recoil stops buying speed.
- [x] Link it from the design and `TODO.md`.

**Next plan:** the M4A1 ladder, its builds chosen from these tables.
