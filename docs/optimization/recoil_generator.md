# Experimental recoil generator

Current interactive search: [Anytime bounded top-K search](anytime_optimizer.md), **Coordinate passes** (described below), and **Exact ordinary** ([problem definition](problem_definition.md), [category rules](category_rules.md)). Production Generate no longer uses the historical top-5% gate or `generateSCIP` ([SCIP reference](../archive/scip_reference.md)). Legacy `passes` requests map to the configured search behavior.

Run from the repository root with Python 3 and Node.js:

```powershell
python tools/generate_builds.py .scratch/recoil-generator/request.json --output .scratch/recoil-generator/result.json
```

Request example:

```json
{"weapon_id":"18010000001","mode":"detonation","firing":"auto","fixed":[{"slotPath":"1","itemId":"13030000109"}],"passes":4}
```

Canonical names and persistent aliases are in [GLOSSARY.md](../../GLOSSARY.md). The source identifiers remain `bd` for Detonation, `sol` for Operations, and `mp` for Warfare. Operations accepts one maximum attachment budget (e.g. `"budget":300000`) in its own market currency; Detonation uses the full fixed weapon cap; Warfare returns Max and marks Balanced/Min unavailable. Weapon purchase cost is excluded.

Example with constraints:

```json
{"weapon_id":"18010000001","mode":"detonation","preset":"recoil","minimum_stats":{"control":40,"handling":60,"stability":50,"accuracy":45},"passes":8}
```

**Max** maximizes the displayed recoil improvement score, breaking equivalent-recoil ties by Handling loss, then attachment cost. Public `score` is `100 - loss` (default `0`, higher better); internal `loss` is default `100` (lower better). **Min** minimizes cost while retaining at least **50% of the best-found improvement over default** (note: staged Exact ordinary uses 60% in its category rules where specified; check [category rules](category_rules.md)). **Balanced** selects a knee from the feasible cost/score frontier above the quality floor: normalizing extra cost as `x` and recovered performance as `y`, maximizing `y - x` (ties prefer smaller squared distance to `(0, 1)`, then lower cost). Categories must be physically distinct; missing alternatives are marked `unavailable` rather than duplicated.

`minimum_stats` permits Control, Handling, Stability, and Accuracy with finite nonnegative effective points (plus optional `detailed_limits` in builder/API searches). Results expose `stats`, `baseline_stats`, and `effective_stats`. For compatibility, `"effectiveness_targets":[60,85,95]` still returns custom targets (`selection:"custom_targets"`).

## Data and classification finding

SQLite stores tier/cap data inside `dfttk_raw_files.record_json` for `path='catalog/bd-shop.json'` (local `data/dfttk/catalog/bd-shop.json`, snapshot `20261108-an94-bd-shop.1`). Its 69 weapons have `tier`, `price`, and `gunsmithLimit` (recorded caps: tier 1 = 200; tier 2 = 600; tier 3 = 800; tier 4 = 2,000). The generator reads each weapon's value directly. Fixed Detonation item costs come from `partCosts` (hidden items excluded); Operations quotes come from SQLite `prices` with `price_sources` provenance (dated 2026-11-11).

Cost is the sum of explicitly equipped attachments per mounted occurrence, including user-fixed selections; source defaults/forced components are bundled. Missing quotes exclude candidates from priced results (`null` is never zero).

## Objective, implementation, and limitations

Generator JSON includes [timed ADS paths, climb diagnostics, and comparison plots](../recoil/timed_recoil_paths.md) (`shot_count`, default 20). The [perceived-recoil definition v0.2](../recoil/perceived_recoil_score.md) remains an unvalidated draft; this generator uses the experimental three-component within-weapon proxy below. Do not compare these normalized scores across weapons.

Implementation: [shared engine](../../tools/optimizer_engine.mjs), [policy](../../tools/optimizer_policy.mjs), [presets](../../tools/optimizer_presets.mjs), [selection](../../tools/optimizer_selection.mjs), and CLI wrapper [recoil_generator.mjs](../../tools/recoil_generator.mjs). Runtime modules live in `.scratch/calibration-check/` (prepare with `python tools/verify_calibration_reference.py`).

Validation: `python -m unittest discover -s tests -p test_recoil_generator.py`.

## Strict Lowest Recoil priorities

Lowest Recoil uses the shared lexicographic comparator ([Highest Agility](agility_optimizer.md) uses a single 50/30/20 weighted loss):

1. Minimize the ADS-only pattern/camera/kick proxy (**40/20/40** by default).
2. Among equal recoil results (within `1e-12` relative tolerance), minimize `50 * (ADS_seconds / default_ADS_seconds + sprint_to_fire_seconds / default_sprint_to_fire_seconds)`.
3. Among equal objective vectors, prefer lower cost.

Reproduction: `node tests/agility_optimizer.mjs`, `node tests/optimizer_selection.mjs`.

## Current horizontal-speed tiers (2026-11-16)

For eligible Lowest Recoil runs (supported automatic 20-point ADS charts; supersedes the historical span-hinge metric in [horizontal recoil history](../recoil/horizontal_recoil.md#historical-decisions-and-optimizer-trials-obsolete-span-metric)):

`pattern = V + multiplier(speed) * H`

where `H = max(abs(x))` from the pre-fire origin, `V = max(y) - min(y)` over 20 post-shot ADS points, and `speed` is the candidate build's fastest complete 200 ms net-displacement window (`max_t(abs(x(t + 200ms) - x(t)) / 0.2 s)`):

| Candidate speed (model units/s) | Horizontal multiplier |
| --- | ---: |
| Up to and including 3.0 | 1 |
| Above 3.0, up to and including 4.0 | 4 |
| Above 4.0, up to and including 5.0 | 6 |
| Above 5.0 | 10 |

Apply the multiplier to the whole H term, not just excess over a threshold. Tiers are discrete, so crossing a threshold produces a step in pattern loss. Candidate attachments/calibration and firing-rate effects can change the tier. Normalize against the default pattern computed with the same formula; preserve the component weighting formula, Handling ties, costs, locks, stat floors and legacy fallback eligibility. Highest Agility keeps its legacy recoil proxy as its 20% component. Source timing starts at the first post-shot point; the first impulse has no assigned duration. Short candidate magazines remain abstract 20-point profile comparisons for eligible base weapons. Returned diagnostics include speed, multiplier, distance, span, vertical excursion and peak-window timestamps.

- For **Burst** and **Single** base firing protocols, one-trigger paths measure `H` and `V` over a single burst or single shot without speed tiers (falling back to vertical/recoil multipliers when the trace is flat).
- Legacy multiplier-norm fallback applies to unsupported protocols.

Implementation: [`tools/horizontal_speed.mjs`](../../tools/horizontal_speed.mjs), [`tools/optimizer_presets.mjs`](../../tools/optimizer_presets.mjs). Validation: `node tests/horizontal_speed.mjs`.

## ADS recoil weights (2026-11-16)

Default Recoil Pattern, Camera Stability, and Gun Stability weights are **40/20/40**:

`loss = 100 * (0.4 * pattern/default_pattern + 0.2 * camera/default_camera + 0.4 * kick/default_kick)`

This shared default also applies to Highest Agility's 20% recoil component. Explicit request `weights` overrides remain supported (and un-capped weights preserve their ratios).

## Coordinate passes

Implemented in [`tools/pass_optimizer.mjs`](../../tools/pass_optimizer.mjs) (restoring the coordinate engine with builder Quick/Standard/Thorough limits of 6/12/20 passes):

1. Start with locked attachments and calibrate the seed. Visit each accessible unlocked slot, compare removal and compatible replacements (probing endpoints, quartiles, and default tuning), sweep all legal positions on the incumbent, and repeat until a pass makes no improvement or reaches the pass limit.
2. For a priced, single-budget search with a feasible Max candidate, visit the 50%, 60%, 70%, 80%, and 90% improvement targets, searching from Max to reduce cost and from the locked setup to add affordable parts.
3. Select Max, Balanced, and Min from feasible candidates found across directions.

Builder API requests use `search_method: "coordinate_passes"` and integer `passes` in `1..20` (default 12). Run [`tests/preset_weights_browser.cjs`](../../tests/preset_weights_browser.cjs) with `PRESET_WEIGHTS_COORDINATE=1` to validate local and static Coordinate passes.

### Builder validation fixture (M4A1 Detonation, 6 passes, slot `1` locked `13030000109`, Handling >= 25, 800-point cap)

| Preset and edited weights | Max points / score | Balanced points / score | Min points / score |
| --- | ---: | ---: | ---: |
| Lowest Recoil, 0/75/0 (5% pattern cap) | 660 / 92.3392 | 240 / 88.0000 | 100 / 61.2500 |
| Highest Agility, 0/55/0 | 780 / 93.8595 | 540 / 93.2169 | 280 / 84.4195 |

## Solver upgrade assessment (PySCIPOpt) — historical

Archived 2026-12-02: superseded by staged Exact ordinary certificates; the SCIP solver was retired 2026-11-16 and the PySCIPOpt backlog item is closed. Kept for reference only.

For global provable MINLP verification in Python (open backlog in [TODO](../../TODO.md)): **SCIP / PySCIPOpt** seeded with Coordinate/Anytime feasible builds is the recommended MINLP candidate over direct integer CP-SAT for nonlinear floating-point stacking/curves, provided every selection, mounting dependency, legal calibration grid, curve lookup, and objective is encoded faithfully and replayed against the source calculator.
