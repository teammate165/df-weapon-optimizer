# Experimental recoil generator

Current interactive search: **Coordinate passes** (described below; also the engine for requests that name no method) and **Exact ordinary** ([problem definition](problem_definition.md), [category rules](category_rules.md)). Production Generate no longer uses the historical top-5% gate or `generateSCIP` ([SCIP reference](../archive/scip_reference.md)). Legacy `passes` requests map to the configured search behavior.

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

Lowest Recoil uses the shared lexicographic comparator:

1. Minimize the ADS-only perceived recoil loss (pattern, camera shake and kick, 60/25/15 by default since 2026-12-21; see [Perceived recoil score](#perceived-recoil-score-2026-12-21)).
2. Among equal recoil results (within `1e-12` relative tolerance), minimize `50 * (ADS_seconds / default_ADS_seconds + sprint_to_fire_seconds / default_sprint_to_fire_seconds)`.
3. Among equal objective vectors, prefer lower cost.

Reproduction: `node tests/optimizer_selection.mjs`.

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

## Perceived recoil score (2026-12-21)

The user fired the [recoil isolation builds](../research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21) on the AKM and ranked what makes the sight picture hard to hold: **pattern ≫ camera shake > kick**, with diminishing returns. Lowest Recoil now scores all three ([design](../superpowers/specs/2026-12-21-perceived-recoil-score-design.md), [code](../../tools/perceived_recoil.mjs)):

`S = w_p·(P/P_n)² + w_s·(Sh²/Sh_n²) + w_k·(K²/K_ref²)`, `loss = 100 × S(build) / S(stock)`

- **P:** the pattern measure below (20-point ADS chart, speed tier, random multipliers).
- **Sh²:** the two ADS camera-shake amplitudes squared and summed. The amplitude follows the build's ADS recoil row: a part that swaps the row brings its shake (AKM Performance Barrel Combo halves it).
- **K²:** the [kick score](#kick-score-2026-12-07) × 0.2², kick in units squared.
- **Reference scale:** the stock AKM (Operations), frozen: `P_ref = 28.30644688687803`, `Sh_ref² = 0.7274450000000001`, `K_ref² = 1.6769`. The weights are each term's share of the score on a stock AKM.
- **Own-stock scales:** trigger-pattern and legacy patterns (other scales) use `P_n = P(stock)`; weapons without ADS shake amplitude (SR9, .357, Desert Eagle) score shake by its multipliers against their own stock.
- **Default weights:** pattern 60, camera shake 25, kick 15 (stored as 0.6/0.25/0.15).
- **Custom:** the entry *Perceived recoil* (`perceivedRecoil`, lower only) is this loss at the default weights.
- **Highest Agility** was removed ([archived](../archive/agility_optimizer.md)); saves made with it load their build only.
- **Node Exact ordinary** has no branch bound for this score (it is being retired); the Rust solver bounds each squared term from its base's lower bound.

Saves are stamped `perceived-v1`; older Lowest Recoil saves load with a note. Validation: `node tests/perceived_recoil.mjs <export>/data`, `node tests/rust_scoring.mjs`.

## Kick score (2026-12-07)

*Its weights (kick only) were superseded on 2026-12-21 by the [perceived recoil score](#perceived-recoil-score-2026-12-21); its kick inputs are that score's K.*

In-game testing (AKM, APX Hybrid Sight, lowest-kick vs highest-kick builds) found that kick is what players feel as recoil. Two builds with the same kick feel the same at different fire rates. The pattern stops mattering once it is small. Gun Stability RMS gives slower fire credit for kick settling between shots, so it does not measure felt kick. The objective is now the [kick score](../../tools/kick_score.mjs). [Design](../superpowers/specs/2026-12-07-lowest-recoil-kick-design.md).

`kick = (H / L)² + (V / L)²`, `L = 0.2`

- **H and V:** each axis's random plus spring kick, in model units (the registry's unit kicks).
- **Random kick = spread + drift** (2026-12-22, user): a random range `[min, max]` counts `(max − min) + |(min + max)/2|`, so a one-sided range's steady push adds to its wobble. Symmetric ranges (the AKM reference) are unchanged; about 50 rows with one-sided ranges score more kick (largest: Marlin pitch 0.5 → 3.25, Citori 725, M1014/S12K pitch, ASh-12). Stamps `felt-v2`, `perceived-v2`. **In-game check (2026-12-22, user):** CI-19 (Operations, default weights), certified Max under the new rule (random H 0.30) against the old rule's Max (0.45, better pattern): the new build "feels much better".
- **Single and burst fire** (2026-12-22): scoring version `perceived-v3`. Each shot of a trigger pull repeats the single/burst recoil value, and single/burst recoil bonuses count ([recordings](../mechanics/game_client_weapon_mechanics.md#m16a4-burst-check-2026-12-22)). Full-auto weapons score as before.
- **L:** the felt level. About 0.4 is far too noticeable, mid-0.2 to low-0.3 is tolerable, and 0.2 is desirable.
- **Weapons without a firing animation** (9, 2026-12-20): the client gives them no random or spring kick, so they use a gun-kick form. Each axis is its gun kick (`GGunKickH·GGunkickH`) over the stock value, random and spring modifiers count for nothing, and stock scores 2. Before 2026-12-20, a relative form credited random/spring modifiers.
- **Parts that swap the firing animation** (9 parts on 10 weapons, [client data](../mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)): the build scores with the selected row's coefficients. On a gun-kick weapon, the row's felt kick adds to its gun-kick term (.357 Sniper Rear Grip and Zephyr Stock, M700 Whirlwind Frame). [Bound](pruning_proofs.md#firing-animation-rows-and-the-gun-kick-form-2026-12-20)

`loss = 100 × S(build) / S(stock)`, with `S = w_kick·kick + w_pattern·pattern/pattern₀ + w_camera·camera/camera₀`.

- **Absolute kick:** kick is not divided by stock, so L keeps its meaning. Stock still scores 100.
- **Default weights:** kick 1, pattern 0, camera 0. Pattern and camera stay settable.
- **Pattern caps:** the 20-shot horizontal and vertical limits stay opt-in.
- **Highest Agility** kept the earlier recoil term (40/20/40, multiplier kick) until it was removed on 2026-12-21.

Results certified under the earlier objective are stale for Lowest Recoil. Validation: `node tests/kick_score.mjs <export>/data`, `node tests/kick_preset.mjs <export>/data`.

## ADS recoil weights (2026-11-16, superseded 2026-12-07)

Lowest Recoil and Highest Agility both used Recoil Pattern / Camera Stability / Gun Stability weights 40/20/40: `loss = 100 * (0.4 * pattern/default_pattern + 0.2 * camera/default_camera + 0.4 * kick/default_kick)`.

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

For global provable MINLP verification in Python (open backlog in [TODO](../../TODO.md)): **SCIP / PySCIPOpt** seeded with Coordinate passes feasible builds is the recommended MINLP candidate over direct integer CP-SAT for nonlinear floating-point stacking/curves, provided every selection, mounting dependency, legal calibration grid, curve lookup, and objective is encoded faithfully and replayed against the source calculator.
