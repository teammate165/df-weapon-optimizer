# GitHub Pages release log

Archived 2026-12-02: dated release entries moved out of [GitHub Pages deployment](../builder/github_pages.md), which keeps the current workflow.

## 2026-12-01 AWM stat feasibility fix

Published Pages commit `b07d2b1a623ee4ad0862fb9f4485f4415fc77ca3` on
2026-12-01. [Deployment](https://github.com/teammate165/df-weapon-optimizer/actions/runs/46492197506).
The shared Exact ordinary and Coordinate passes solvers now preserve the
resolver's legal attachment states for stat-constrained searches. Exact ordinary
includes selectable tactical attachments and permits empty risers; Coordinate
passes scores the resolved mount state without forcing optics onto those risers.
This is global behavior; AWM is the regression fixture.

The Handling-66 AWM witness passed all four major stat floors and all ten
detailed-stat limits through Exact ordinary. It also passed through Coordinate
passes with empty risers. The same checks passed against the generated static
modules. The local and public GitHub Pages browser regressions passed with no
JavaScript errors or backend requests.

## Exact ordinary releases

Released the regular Exact ordinary option and proof status in Pages commit `23b4f805104ff9af3c8cde608bf68eddfc897774`, release `b5c679980eef862f`. The status shows closed partitions, Max loss gap, mount-bound cuts and the scoring rate across workers. The hardware checkbox remains square and is two-thirds the two-line label's height. [Deployment](https://github.com/teammate165/df-weapon-optimizer/actions/runs/46384371806)

Published the preview and the exact solver's combo partition changes in Pages commit `01bf67194373de898f4bb94b7060dbae6c0cc3a4`, release `b2d11b1471cf753e`. Live Chrome checks passed for both normal presets, staged proof and Apply, hardware acceleration on NVIDIA, CPU fallback, and three partitions shared by two workers. The draft stat-limits page returned HTTP 404. [Deployment](https://github.com/teammate165/df-weapon-optimizer/actions/runs/46380465177) · [Live staged preview](https://teammate165.github.io/df-weapon-optimizer/?exact-ordinary=staged)

## Pending Gun Stability display update (2026-11-30)

The builder changes for Horizontal Recoil (20 shot), Vertical Recoil (20 shot), and horizontal/vertical Gun Stability RMS in DFTTK model units are implemented in the source checkout. Gun Stability comparison labels use `model units`, and static Exact ordinary defaults to 32 partitions. The public static export was regenerated at `.scratch/pages-live-release-20261130/` with:

```powershell
python tools/build_github_pages.py --public --output .scratch/pages-live-release-20261130
```

The export build completed for 69 weapons and contains 298 files. **It has not been published.** Building directly over the older Pages worktree `pages-live-release-20261130` produced 111 changed files, including unrelated pending source changes. Review the export diff against `origin/main` and isolate the intended builder changes before committing or pushing. The live deployment follows `main` on the generated Pages export, not pushes to `source`. Check the latest `origin/main` and the deployment workflow before publishing. The core implementation and validation are recorded in [source research](../recoil/absolute_kick_and_sway_sources.md#builder-display).

## Initial publication

Initial validation passed: four builder and five optimizer backend tests; local
static browser checks and live Pages browser checks. Live report:
`.scratch/browser-qa/static-live-report.json`. The external socket atlas also
loaded successfully from the live origin. The published repository contains 93
files, approximately 62 MB, and zero image files. Initial publication pushed only
the deployable export to `main`; project code and documentation are now tracked
separately on `source`. SQLite and scratch content remain local.

## Historical releases (2026-11-13 to 2026-11-19)

| Date | Release / Commit | Summary | Evidence |
| --- | --- | --- | --- |
| 2026-11-13 | `ac3f874` / `b1c56fe` | Initial static builder, presets, and workshop deployment | [Run 43461287120](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43461287120) |
| 2026-11-13 | `60d5cd3` / `f169e85` | Content-addressed dependency versioning and one-row major stat grid | [Run 43463327228](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43463327228) |
| 2026-11-15 | `72386b22693a6087` (`4eb0f76`) | Translation & calibration display (0.4 mm Eye Relief, slot-relative discrete stops) | [Run 43625335906](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43625335906) |
| 2026-11-15 | `00c8bd79fc0611e4` (`22e06d0`) | Historical horizontal-span penalty (subsequently superseded by speed tiers) | [Run 43630286922](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43630286922) |
| 2026-11-16 | `5893bf04f4180971` (`d55e427`) | 200 ms speed tiers, laser non-stacking, required optics, composed weapon art | [Run 43742053455](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43742053455) |
| 2026-11-16 | `e6e3c470b921ffef` (`e84a28b`) | Weighted 50/30/20 Highest Agility preset | [Run 43747655986](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43747655986) |
| 2026-11-16 | `4ff8cb158b5ce7d6` (`38b7f21`) | Shared top-5% attachment gate (superseded; see [archive](top5_attachment_search.md)) | [Run 43749585072](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43749585072) |
| 2026-11-16 | `6be8e9ba4f046b71` (`e81d22f`) | Multi-start attachment refinement (superseded; see [archive](multistart_optimizer.md)) | [Run 43824320832](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43824320832) |
| 2026-11-16 | `c6355afe3934f145` (`47fb9df`) | Full-weapon linear SCIP WASM optimizer (now [reference](scip_reference.md)) | [Run 43848538456](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43848538456) |
| 2026-11-17 | `cb0a6cf829d3634f` (`abaeee6`) | Anytime bounded top-K optimizer & 1/4/6/10 speed tiers ([Anytime guide](../optimization/anytime_optimizer.md)) | [Run 43928951241](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43928951241) |
| 2026-11-17 | `0a828ed25f230959` (`8ea7734`) | Equivalent sights, lasers, magwells & patch counts ([grouping](../optimization/equivalent_attachment_groups.md)) | [Run 43940285040](https://github.com/teammate165/df-weapon-optimizer/actions/runs/43940285040) |
| 2026-11-19 | `fee7ceeff9061201` (`8c97e17`) | Scoped `?exact-beta=1` M4A1 Detonation beta (proven Min 160 / Balanced 440 / Max 760 in 84.47 s) | [Run 44467568097](https://github.com/teammate165/df-weapon-optimizer/actions/runs/44467568097) |
