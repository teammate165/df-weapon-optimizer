# Experimental recoil generator

**Reading guide:** 6000 words, so list the sections with `grep -n '^## ' <this file>` and read only the one you need. `Perceived recoil score`, `Horizontal kick test` and `Kick score` hold the current scoring; sections marked superseded or historical are records only.

The Workshop searches with the **Rust solver** (WASM; the default) or **Coordinate passes** (described below; also the engine for requests that name no method): [problem definition](problem_definition.md), [category rules](category_rules.md). Production Generate no longer uses the historical top-5% gate or `generateSCIP` ([SCIP reference](../archive/scip_reference.md)). Legacy `passes` requests map to the configured search behavior.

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

**Max** maximizes the displayed recoil improvement score, breaking equivalent-recoil ties by Handling loss, then attachment cost. Public `score` is `100 - loss` (default `0`, higher better); internal `loss` is default `100` (lower better). **Min** minimizes cost while retaining at least **60% of the best-found improvement over stock** (`cheapestGate`; [category rules](category_rules.md)). **Balanced** selects a knee from the feasible cost/score frontier above the quality floor: normalizing extra cost as `x` and recovered performance as `y`, maximizing `y - x` (ties prefer smaller squared distance to `(0, 1)`, then lower cost). Categories must be physically distinct; missing alternatives are marked `unavailable` rather than duplicated.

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

## Sideways weight (2026-12-25)

For supported automatic 20-point ADS charts:

`pattern = V + 8 · H`

`H = max(abs(x))` from the pre-fire origin and `V = max(y) - min(y)`, over 20 post-shot points with [recovery between shots](#recovery-in-the-pattern-2026-12-24). The weight is `SIDEWAYS_WEIGHT` in [the presets](../../tools/optimizer_presets.mjs) and `chart.rs`.

It replaces the speed steps of 2026-11-16, which multiplied `H` by 1, 4, 6 or 10 above a sideways speed of 3, 4 and 5. Good parts bring most guns below 3, so sideways recoil then counted no more than vertical.

**Fit to the user's in-game grip tests** (Operations, by feel, one player, [details](../research/2026-12-25-community-recoil-research.md#foregrip-tests-in-game-2026-12-25)); only the foregrip differs. A has less vertical recoil, B less sideways.

| Gun | User | Score A / B, lower is better | Weight that agrees |
| --- | --- | --- | --- |
| CI-19 | B | 5.42 / 5.28 | about 8 or more |
| AK-12 | B | 17.41 / 15.26 | about 5 or more |
| K416 | about equal, B closer to annoying | 13.67 / 14.40 | about 10 or less |

- **Reference scale:** the stock AKM's pattern is 45.70 at this weight (was 28.31), so it still makes up 60 of its score.
- **Rejected:** scoring what is left after a simulated mouse pull. The assumed player decides the build (same details link).
- **Burst and single fire** use [4](#burst-and-single-fire-2026-12-25). The legacy fallback uses recoil multipliers.
- **Against kick** (stock AK-12, fire-rate parts banned, default sliders; user, 2026-12-25): Daybreak Vertical Flashlight Grip against Secret Order Bevel Foregrip, which has 17% less sideways recoil, 24% more kick and 10% more vertical. A "close win" for Daybreak: the gun bounces less, its sideways recoil is "on the edge of being annoying", and the other's kick made it annoying to control. Scores 17.32 / 21.19, so the order agrees but the gap felt smaller. Daybreak wins at any sideways weight from 6 to 40, and at any kick weight from 15 down to 6; at 4 it loses.

Validation: `node tests/horizontal_speed.mjs`, `node tests/rust_scoring.mjs`.

## Perceived recoil score (2026-12-21)

The user fired the [recoil isolation builds](../research/2026-12-20-recoil-isolation-builds.md#in-game-result-2026-12-21) on the AKM and ranked what makes the sight picture hard to hold: **pattern ≫ camera shake > kick**, with diminishing returns. Lowest Recoil now scores all three ([design](../superpowers/specs/2026-12-21-perceived-recoil-score-design.md), [code](../../tools/perceived_recoil.mjs)):

`S = w_p·(P/P_n)² + w_s·(Sh²/Sh_n²) + w_k·(K²/K_ref²)`, `loss = 100 × S(build) / S(stock)`

- **P:** the pattern measure below (20-point ADS chart, sideways weight, random multipliers).
- **Sh²:** the two ADS camera-shake amplitudes squared and summed. The amplitude follows the build's ADS recoil row: a part that swaps the row brings its shake (AKM Performance Barrel Combo halves it).
- **K²:** the [kick score](#kick-score-2026-12-07) × 0.2², kick in units squared, [sideways counted double](#horizontal-kick-test-2026-12-27): `(2·H)² + V²`.
- **Reference scale:** the stock AKM (Operations), frozen: `P_ref = 45.70036596159056`, `Sh_ref² = 0.7274450000000001`, `K_ref² = 4.0001` (1.6769 before sideways kick counted double). The weights are the terms' sizes on a stock AKM.
- **Own-stock scales:** trigger-pattern and legacy patterns (other scales) use `P_n = P(stock)`; weapons without ADS shake amplitude (SR9, .357, Desert Eagle) score shake by its multipliers against their own stock.
- **Default weights:** pattern 60, camera shake 25, kick 15 (stored as 0.6/0.25/0.15).
- **Custom:** the entry *Perceived recoil* (`perceivedRecoil`, lower only) is this loss at the default weights.
- **Highest Agility** was removed ([archived](../archive/agility_optimizer.md)); saves made with it load their build only.
- **Rust solver:** it bounds each squared term from its base's lower bound.

Saves were stamped `perceived-v1` (now `perceived-v6`); older Low Recoil saves load with a note. Validation: `node tests/perceived_recoil.mjs <export>/data`, `node tests/rust_scoring.mjs`.

### Burst and single fire (2026-12-25)

`P = V + 4·H` over one burst or one shot (`TRIGGER_SIDEWAYS_WEIGHT` in [the code](../../tools/timed_recoil.mjs) and `chart.rs`), relative to the weapon's own stock pattern. It was 1. A weapon without a usable trigger chart (Compound Bow) and the legacy fallback (AS Val) keep recoil multipliers. Same stamp, `perceived-v4`.

- **In-game test** (user, not blind; still target): M16A4, Operations, default sliders. **Common:** AR Carbon Fiber Barrel Combo, 416 Stable Stock, VMX Frameless Sight; shake, breathing sway and kick within 3%. **1** (more climb): Bastion Horizontal Compensator, Marksman D-2 Rear Grip, Secret Order Bevel Foregrip. **2** (more sideways): Titanium Contest Muzzle Brake, 416 Practical Rear Grip, Resonant MK III Grip. "1 is slightly more annoying but both are useable".

| Weight | 1 | 2 | 3 | 4 | 5 | 8 |
| --- | --- | --- | --- | --- | --- | --- |
| Score of build 1 against build 2 | +73% | +39% | +18% | +4% | −5% | −22% |

- **Why 4:** "slightly" fits 3 to 4. Over the 60 Operations entries with a trigger chart (357 of 360 solves certified), using 4 costs at most 3% if 3 is right, and using 3 at most 7% if 4 is right. Keeping 1 costs more than 1% on 13 entries, at most 22%.
- **Single shots** (user, 2026-12-26, not blind; client version, place and distance not recorded): SKS, Operations, default sliders; its shots have no random recoil. **Common:** VMX Frameless Sight, SKS Advanced Handguard; kick and shake within 4%, breathing sway equal. **A** (climb 0.27, sideways 0.19): Sandstorm Vertical Compensator, Resonant MK III Grip, stock barrel. **B** (0.52, 0.12): no muzzle, K1 Elite Bevel Foregrip, SKS Instant Ultra-Long Barrel. "B clearly better"; A's sideways "is noticeable but not the point of unusable". Left over: B has 32% more vertical and 16% less sideways camera shake, and aims 28 ms slower.

| Weight | 1 | 2 | 3 | 4 | 5 | 8 |
| --- | --- | --- | --- | --- | --- | --- |
| Score of B against A | +58% | +25% | +7% | −5% | −13% | −26% |

- **Kept at 4.** The SKS rules out 3 and below, the M16A4 5 and above. Best builds solved at 1, 2, 4 and 8 on 11 semi-auto and burst guns (Operations, all certified) differ on 10 of them. Among those builds, keeping 4 costs at most 1.6% if 5 is right and 7% if 6 is right (SKS); using 8 costs up to 13% if 4 is right.
- **Limits:** one player, one burst and one semi-auto gun.

### Camera shake test (2026-12-25)

M4A1 (Operations, default sliders, fire-rate parts banned), two builds alike within 3% in recoil, kick and breathing sway; the second has 39% more camera shake on both axes. The user was not told which:

- **Common:** AR Gabriel Long Barrel Combo, Cobweb Titanium Muzzle Brake, AR Heavy Tower Grip, VMX Frameless Sight.
- **1:** Cardinal Stable Stock, X25U Angled Combat Grip. **2:** 416 Light Stock, Tactical Angled Foregrip.
- **Result:** a clear difference, low shake better: the high-shake build "made me more prone to overcorrecting when target switching whilst maintaining automatic fire". Scores 40.4 / 58.4 (stock = 100), so shake earns a real weight. One player, one gun; this does not fix the weight at 25.

Second pair, equal by score (51.2 / 51.4), again not told which. **Common:** AR Raid Short Barrel Combo, FFC Double Port Muzzle Brake, VMX Frameless Sight, stock rear grip; kick and breathing sway within 3%.

- **1:** Practical Tactical Stock, Tactical Angled Foregrip (37% more shake). **2:** Cardinal Stable Stock, EC Universal Front Hand Stop (36% more recoil, both axes).
- **Result:** "both are equally horrible to use but build 2 was worse", on a still target specifically; "switching targets were equally as bad". So the weight of 25 matches target switching, and a still target hints at less (the score favors build 1 by 6% at 20 and 14% at 15).
- **The exact weight hardly matters.** Shake weights 15, 20 and 25 (pattern and kick kept at 4:1) give the same certified best build, sliders included, on all 12 entries of eight guns (Operations). With an ADS limit, 15 against 25 changes only the K416's sliders (≤ 320 ms), worth 0.2%; AK-12 (≤ 320 ms) and MP5 (≤ 260 ms) keep the same certified build. The weight stays 25.

### Tracking test (2026-12-25)

AK-12 (Operations, default sliders, 735 RPM both), two builds with equal scores (43.2), breathing sway and overall shake, total kick within 4%. Not blind: the part names give the difference away. **Common:** AK-12 Elite Bipod Long Barrel, AK Marksman Rear Grip, VMX Frameless Sight.

- **1, sideways** (V 4.5, H 2.0): Invasion Core Stock, Sandstorm Vertical Compensator, Resonant Ergonomic Grip. **2, vertical** (V 9.7, H 1.15): Practical Light Stock, Bastion Horizontal Compensator, Secret Order Bevel Foregrip.
- **Still target:** "both are equally horrible in different ways" (1 "too much lateral movement", 2 "vertical bounces"). A tie, as scored, which supports the sideways weight of 8.
- **Tracking a moving target:** "both are fine". No sign that climb matters less than sideways recoil there; recoil as a whole bothered the user less. The G3's different order while tracking came from builds that differ mainly in fire rate, and its cause stays open.

### Steeper kick above 0.5 (2026-12-24)

*Removed 2026-12-26 (`perceived-v5`, model schema 18) after two in-game pairs went against it, below. The kick term is squared at every size again.*

The user found that high-kick weapons were not punished enough and wanted kick below 0.5, with the weights unchanged. Up to `K = √(H² + V²) = 0.5` units the kick term is as before; above it the term is multiplied by `K/0.5`, a 3rd power ([code](../../tools/perceived_recoil.mjs) `kickTerm`). Stamp `perceived-v4`.

- **A higher exponent against the stock AKM does nothing:** best builds sit below its kick (1.29), where a higher power shrinks the term. Exponents 3, 4, 6 and 8 changed none of 42 builds.
- **Result** (42 stock full-auto weapons, Operations, fire-rate parts banned, all certified): kick falls on 13 and rises on none. Largest: M14 0.80 → 0.67 (pattern 19% → 26% of the stock AKM's), ASh-12 0.97 → 0.85 (24% → 36%), QBZ95-1 0.61 → 0.51 (15% → 20%), RM277 0.72 → 0.65 (16% → 23%).
- **A 4th power was tried first and rejected** (user, 2026-12-24): on the RM277 it gave up too much pattern (kick 0.50, pattern 33%).
- **0.5 is out of reach for 20 of them** even when only kick is scored: G18 1.29, ASh-12 0.85, MP5 0.81, UZI and Bizon 0.77, AKM 0.60. The same 24 of 42 best builds stay at 0.5 or more.
- **Solved again under today's score** (2026-12-26: sideways weight 8, kick fade; Operations, fire-rate parts banned, all certified): without the steeper kick, best builds still change on the ASh-12, and on the RM277 and M14 only with a free sight; with the VMX locked those two keep the same build. The RM277 pair can't test the rule any more: its low-kick build also has half the camera shake and 28% less breathing sway.
- **First pair, against the steeper kick** (user, 2026-12-26, not blind; client version, place and distance not recorded; ASh-12, Operations, default sliders; sideways, sway and fire rate alike). **Common:** ASh-12 Annihilator Precision Long Barrel, Ember Suppressor, ASh-12 Sniper Stock, VMX Frameless Sight. Only the foregrip differs:

| | A: CR Prism Hand Stop | B: Dawn Angled Flashlight Grip |
| --- | --- | --- |
| Kick | 1.01 | 1.15 (+14%) |
| Climb | 11.8 | 8.0 (-32%) |
| Camera shake | 0.124 | 0.139 (+12%) |
| ADS time | 375 ms | 427 ms |
| Score with the steeper kick | 15.9 | 18.6 (17% worse) |
| Score without it | 21.6 | 20.6 (5% better) |

  **Result:** B better, against today's score. The user first named the recoil "alternating left and right while dawn angled dampened that bounce", then clarified: "its more of an issue of vertical bounce, the sideways pattern just makes it feels much worse". That fits the data: Dawn cuts vertical recoil by 32%, and B bounced less although its vertical kick is 14% higher too, so here the bounce followed recoil, not kick.
- **Limit of that pair:** the ASh-12 has by far the largest random sideways recoil against its pattern (1.67 of a step, about 0.13 on a typical automatic), which made the vertical bounce feel worse. The score adds sideways and vertical recoil and has no such interaction. A gun with ordinary sideways recoil decides whether the rule goes.
- **Second pair, against it too** (user, 2026-12-26, not blind; client version, place and distance not recorded; M14, Operations, full auto, default sliders). **Common:** M14 Adv. Frame System, VMX Frameless Sight. Sideways recoil, total camera shake and breathing sway within 2%, random sideways recoil 0.18 of a step. Left over: B has 23% more sideways and 6% less vertical camera shake, and aims 30 ms slower.

| | A: FFC Double Port Muzzle Brake, Resonant MKII Foregrip | B: Sandstorm Vertical Compensator, X25U Angled Combat Grip |
| --- | --- | --- |
| Kick | 0.84 | 1.03 (+24%) |
| Climb | 13.6 | 9.5 (-30%) |
| Score with the steeper kick | 55.8 | 59.1 (6% worse) |
| Score without it | 61.1 | 56.8 (7% better) |

  **Result:** B "is better, less vertical bounce".
- **Effect of the removal** (41 stock full-auto weapons, Operations, fire-rate parts banned, all certified, identical replay): 14 best builds change, each to more kick and less pattern: AKM, ASh-12, Bizon, CI-19, G3, M14, MDR, MK47, MP5, PKM, PTR-32, RM277, UZI, VSS. Largest: RM277 kick 0.52 → 0.74 (pattern 39% → 30%), ASh-12 0.85 → 0.97 (34% → 26%), M14 0.70 → 0.80 (36% → 34%).
- **Earlier tests still agree:** the M4A1 shake pair keeps its order, the second M4A1 pair stays a tie, and the AK-12's "close win" for Daybreak is now 7% instead of 22%. The AK-12 tracking pair, a tie in game, moves from even to 6% apart.
- **Limits:** one player, both pairs at kick 0.84 to 1.15. The user judges by vertical bounce, which followed recoil, not the kick stat.

### Kick fade (2026-12-25)

The kick in the score is what is left of it when the next shot fires, relative to the weapon's stock fire rate: `K = kick · F`, `F ≈ exp(-5 · Δt / fade)`, with Δt the time per shot over stock ([code](../../tools/perceived_recoil.mjs) `kickFade`). It applies before the square and the knee. `fade` is the weapon's own kick return time: the client's curve lengths for its sideways and vertical, random and spring kick, weighted by their size (`kickFadeSeconds`). Builds at the stock fire rate score as before, and weapons without a kick of their own or a firing schedule have no fade. Same stamp, `perceived-v4`; model schema 17.

- **Why:** a [matched CI-19 pair](../research/2026-12-25-kick-fade-and-sway-tests.md) that tied without the fade; the slower build was clearly better in game.
- **The rate, 5, is a fit to a few comparisons.** It is the lowest of 3, 5, 7 and 10 that puts that pair's gap (8.3 on the scale where the stock AKM is 124) above the G3's small margin (6.1), and it keeps the AUG (0.4, no difference felt) and SR-3M (0.5) near a tie. dfttk decays at 3; the CI-19's single shots fall at about 10 between 80 and 130 ms.
- **Result** (42 full-auto weapons, Operations, fire-rate parts allowed, all certified, identical replay): 11 best builds change against the version without it (ASh-12, AKS-74, AKM, SG552, M4A1, AK-12, KC-17, AN-94, MP5, MDR, Bizon). M4A1 newly takes the Silent Suppressor. Slow builds give up some raw kick (0.01-0.06) for pattern, since their kick counts for less.
- **Limits:** the fade was measured on one gun, vertical only; parts that swap the firing animation keep the weapon's own fade; pile-up in a burst is not modelled. [Bound](pruning_proofs.md#rust-solver-kick-fade-2026-12-25)

### Recovery in the pattern (2026-12-24)

The scored chart pattern now includes the aim's [recovery between shots](../mechanics/game_client_weapon_mechanics.md#recoil), on both axes: before each shot the running offset is multiplied by what the weapon's recovery spring leaves of it (`recoveryFactor`, `recoveredPoints` in [the code](../../tools/timed_recoil.mjs)). It replaces the credit for slower fire below. Firing faster than the push time still raises the pattern term by that ratio (CI-19 with the Rapid Gas Block). Same stamp, `perceived-v4`; model schema 16.

- **Against the clips** (PTR-32, climb at shot 20): stock 209 px modeled, 221 recorded; with the Silent Suppressor 30 against 31 and 49 against 51. The 2 ms delay and the pixel scale were fitted on these clips and the SR-3M and AUG ones.
- **Result** (42 full-auto weapons, Operations, fire-rate parts allowed, all certified, identical replay): 9 best builds change against the push-time version: AKS-74, M4A1, G3, PTR-32, AR-57, AN-94, M250, QCQ171, QJB201. With the VMX locked, the RM277 build and the lower-kick PTR-32 build the user preferred stay.
- **In-game check** (G3, Operations, VMX, default calibration, 20-round magazine; user, 2026-12-25, not blind; client version, place and round count not recorded). Three builds with kick 0.56-0.59, shake 0.55-0.57 and a similar chart, at 533 / 463 / 410 RPM (scores 38.4 / 35.9 / 29.7):
  - Still target: 410 best, then 463, then 533, "by a small margin". The order is as scored, but the gap feels smaller than the scores suggest. 533 was "more likely to wobble": sideways range is the same (16-17 px), covered about 20% faster than at 410.
  - Moving target: 463 slightly ahead of 410; 533 "as easy to control without the muzzle flash". The score does not predict tracking. Likely reason (untested): tracking moves the mouse sideways, which removes climb. Muzzle flash is not scored.
  - No "too slow" fire rate seen on a still target down to 410 RPM. The 410 build also kicks 5% less and sways 28% less, which favours it; 533 and 463 sway the same.
- **No feel comparison needed** (2026-12-26). Against the push-time version under today's score (Operations, all certified), the M250 and PTR-32 keep the same best build with fire-rate parts banned or allowed. The AN-94 (VMX, fire-rate parts banned) changes two parts for 1% of score, too small to feel, and up to 7% with them allowed; the M250 with the HVK Monolith Magazine changes only with them allowed and the VMX locked, for 0.3%. The recovery itself was measured on the clips above.
- **Limits:** a still mouse is assumed; sideways mouse movement cancels most of the climb and stays out of the score (user decision). Horizontal recovery is checked on the PTR-32 only.

### Fire rate against the stock weapon (2026-12-24)

*The credit for slower fire was superseded the same day by the recovery above; the penalty for faster fire stands.*

The user found CI-19 flaky with a fire-rate increaser and a "laser" with a reducer, but the score rated the Rapid Gas Block the same as no gas block. The pattern ratio is now multiplied by the build's fire rate over the weapon's own stock fire rate, before squaring ([code](../../tools/perceived_recoil.mjs) `perceivedSum`). The rate comes from the time 20 shots take, so special schedules count. Trigger patterns have no schedule and keep a factor of 1. Same stamp, `perceived-v4`.

- **Not against the AKM's 600 RPM:** that version changed 14 of 42 best builds without any fire-rate part and sent the RM277 back to the kick/pattern balance the user had rejected.
- **Builds at the stock fire rate kept their pattern term**, until the push-time reference below.
- **Result** (42 full-auto weapons, Operations, fire-rate parts allowed, all certified): 14 best builds change. 8 newly take the Silent Suppressor (AUG, M4A1, SCAR-H, CAR-15, AR-57, P90, SR-3M, M250); no best build uses a fire-rate increaser, before or after.
- **Clip** (CI-19 with the Rapid Gas Block, Detonation, 3 uncontrolled bursts): fire rate as modeled (about 759 RPM), and the sideways drift reverses after about shot 10 as modeled. The reducer has no clip yet; it also cuts horizontal recoil and kick directly, so the feel is not fire rate alone.
- **In-game checks** (2026-12-24, user, not blind; Operations builds with the VMX; client version, place and round count not recorded). Each compares the best build without the factor (FFC Double Port Muzzle Brake) with the best build under it (Silent Suppressor):
  - AUG, 679 vs 590 RPM: no difference felt, "maybe FFC slightly better". Scores 13.47 vs 13.29 with the factor (suppressor 1% better); without it the FFC build is about 10% better.
  - SR-3M, 747 vs 650 RPM (rear grip differs too): suppressor "slightly better", not confident. Scores 8.21 vs 7.53 with the factor (suppressor 8% better); without it the FFC build is about 3% better.
  - Both fit the factor, weakly: recoil is already low on these builds, so differences are hard to feel. A gun with high recoil has not been tested.

**Push time as the reference (2026-12-24).** Aim [recovers between shots](../mechanics/game_client_weapon_mechanics.md#recoil) once a shot's push (`RecoilEaseTime`) is over. The factor therefore compares the build's 20-shot time with 19 push times of the weapon's own ADS recoil row, or with the stock 20-shot time where that is shorter. For most weapons the two are equal. At stock the factor is now 0.79 PTR-32, 0.82 M250, 0.88 AN-94, 0.92 RM277, QJB201 and KC-17, 0.93 QCQ171, 0.98 K437.

- **Result** (42 weapons as above, all certified, identical replay): 4 best builds change, each to lower kick and more pattern: PTR-32 (kick 0.53 to 0.47), M250 (0.67 to 0.63), QCQ171 and QJB201. With the VMX locked, only PTR-32 of PTR-32, M250, AN-94 and RM277 changes (0.55 to 0.49).
- **Accuracy:** an approximation, good for short recovery times only. Measured climb after 20 shots against the chart: 0.81 SR-3M, 0.83 AUG (factor 0.87 for both), about 0.80 stock PTR-32 (0.79), but 0.33 PTR-32 with the Silent Suppressor (0.61). The [recovery rule](../mechanics/game_client_weapon_mechanics.md#recoil) fits all of them.
- **In-game check** (PTR-32, user, 2026-12-24, not blind): the lower-kick build is "probably better? the kick isn't as annoying, both patterns are low enough that it doesn't matter".
- **Limit:** four parts swap in a recoil row with another push time (AR SpecOps Integrally Suppressed Combo, three HVK kits); the weapon's own is used.

## Horizontal kick test (2026-12-27)

**Sideways kick now counts double:** `(2·H)² + V²` (`KICK_SIDEWAYS_WEIGHT` in [the code](../../tools/kick_score.mjs); stamp `perceived-v6`). It was `H² + V²`. The coefficients carry it, so the Rust solver needed no change. The user compared two AKMs that differ only in the barrel (Operations; VMX Frameless Sight, Bastion Horizontal Compensator, Secret Order Bevel Foregrip, 416 Stable Stock, Scorpio Rear Grip, tuned; not blind, one player; client version, place and distance not recorded).

| | A: Practical Long Barrel Combo | B: Beaver Long Barrel Combo |
| --- | ---: | ---: |
| Horizontal / vertical kick, units | 0.30 / 0.98 | 0.53 / 0.74 |
| Horizontal random kick, units | 0.24 | 0.47 |
| Climb / sideways | 6.04 / 1.18 | 6.69 / 1.16 |
| Score, equal axes (lower is better) | 16.6 | 14.7 |

**A was easier**, with tighter grouping for the same effort; B "was more likely to spike out".

- **Against the score:** with `(m·H)² + V²`, A wins only above m = 1.47. This gives a lower limit, not a value.
- **Not the pattern:** the two sideways paths match within 0.02 at every shot, and neither row has random recoil. With no kick term the builds are level (8.5 / 8.6), so lowering the whole kick weight does not explain it either. B's 11% more climb is already in the score.
- **Effect on best builds** (all 69 weapons, Operations, Max, default weights, all certified; the stock AKM's kick term held constant): 2 times changes 13 weapons, 4 times 17, 8 times 21.
- **First pair inconclusive:** two AKMs scoring about 50 were "equally horrible to control".
- **Other guns:** ordinary parts move the horizontal to vertical ratio by at most 14%; the AKM long barrel and the ASh-12 Tomahawk barrel (which also changes fire rate) move it by more than half.

**Choosing the multiplier** (2026-12-27; the stock AKM's kick term held constant):

- **Final test** (user, 2026-12-27; outcome rule fixed before play: A easier means 2, anything else keeps equal axes). AKM, Operations; shake, breathing and movement sway equal, both suppressed. **A:** Practical Long Barrel Combo, Whisper Tactical Suppressor, CT Enhanced Stock, AK Heavy Tower Grip (kick 0.37 sideways, 1.05 vertical). **B:** Transcendent Long Barrel Combo, Practical Suppressor, Anchor Point Rail Stock, Scorpio Rear Grip (0.64, 0.78). Climb 6.47 / 6.92, sideways recoil 2.09 / 2.02. **Result:** A "was less likely to jolt out sideways". Scores with equal axes 28.6 / 26.6, at 2 times 23.7 / 25.9; level at 1.35.
- **Thompson, old best build against new** (user, 2026-12-27, not blind; Operations; the muzzle changes from Sandstorm Vertical Compensator to Titanium Contest Muzzle Brake): the new one "feels better". Sideways kick 0.38 to 0.34, sideways recoil 0.73 to 0.60, climb 2.97 to 4.58, ADS 418 to 458 ms. The user picked this gun because its pattern is almost a straight line up, which leaves little sideways recoil to confuse with kick; the 0.12 drop in sideways recoil is still a small confound, and the new build climbs more.
- **AKM, old best build against new** (user, 2026-12-27, not blind; Operations; both with VMX Frameless Sight for equal zoom): the new one "feels much better". Before: Performance Barrel Combo, FFC Double Port Muzzle Brake. After: Practical Long Barrel Combo, Bastion Horizontal Compensator, Secret Order Bevel Foregrip. Solved with a free sight: sideways kick 0.56 to 0.29, vertical 0.60 to 0.94, climb and sideways recoil within 6%, breathing sway 0.21 to 0.17, ADS 366 to 500 ms.
- **Limits:** one player, clean kick pairs on one gun only (few others can separate the axes), not blind. The tests set a lower limit near 1.5; 2 is a choice above it.
- **Check:** all 69 weapons certified (Operations, Max), equal to the experiment's builds at 2 times; 13 best builds change.
- **dfttk has none.** Its spread is `hypot(sd x, sd y)`, both axes equal, after projecting sideways kick at 1.8 and vertical at 2.5. It counts only shot-to-shot variation; steady kick goes into the path it assumes the player pulls down. That suggests a rival explanation, not tested: vertical kick is mostly a steady spring (0.51 of the long barrel's), sideways kick mostly random.
- **Earlier pairs rebuilt from their part names:** M16A4, SKS, ASh-12, M14 and both M4A1 pairs keep their order at every multiplier from 1 to 8. The AK-12 tracking pair, a tie on a still target, moves from 6% apart to 13% at 1.5, 16% at 2, 20% at 3, so it speaks against a large one. Not checked: the CI-19, AK-12 and K416 foregrip tests and the AK-12 Daybreak pair, whose full builds are not recorded here.
- **1.5, 2 or 3:** against equal axes, 6, 13 and 15 best builds change. 1.5 and 2 differ on 7; 2 and 3 on 3, worth at most 1.2%. Using 1.5 if 2 is right costs at most 3.1%; using 2 if 1.5 is right costs over 5% only on the AKM (11.7%).

- **Third AKM pair, not a fair test** (user, 2026-12-27; same setup as above): the long barrel build against Performance Barrel Combo, FFC Double Port Muzzle Brake, Cardinal Stable Stock (default sliders), Scorpio Rear Grip, no foregrip. The second was "horrible to use" because "so random". It also has more breathing sway (0.31 against 0.21) and movement sway (0.80 against 0.51), which the score leaves out, so this does not set the multiplier. Scores with equal axes 16.6 / 12.9, level at 1.74.
- **What the two disliked builds share** is random sideways kick: 0.47 and 0.49 units, against 0.24. Random vertical kick is the other way round (0.31 and 0.25 against 0.55), and both axes together are about level (0.56 and 0.55 against 0.60), so randomness alone, whatever its axis, does not explain the preference.

Scripts: `.scratch/horizontal-kick/` (`run.mjs`, `swap.mjs`, `verdict.mjs`, `pairs.mjs`, `fine.mjs`, `decide.mjs`, `final.mjs`, `confirm.mjs`, local only; all but the last were written for the score before the change).

## Sudden drops (2026-12-28)

The pattern measure adds `8 × D`. D sums, over the first 20 chart shots, how much the climb falls from one shot to the next beyond 1.5 times the pattern's average climb, times the vertical multiplier ([code](../../tools/timed_recoil.mjs) `suddenDrop`). The player pulls down steadily, so a climb that falls away makes the sight overshoot. A gentle dip costs nothing, even below zero (user: "the actual issue is that the pulldown is too aggressive"). Experiment branch `one-search` only; saves are stamped `perceived-v7`.

- **Why:** the AKM Performance Barrel Combo was "pull down then jolts up quickly" at an equal score ([pair](../research/2026-12-27-acceptable-recoil.md), 2026-12-27) and "off-putting" (2026-12-28).
- **The 1.5** (user, 2026-12-28: "to be safe"): largest drop over average climb is 1.88 on that barrel. Guns the user called good reach 1.22 (M249), 0.92 (MP5) and 0.89 (Vector). The limit lies anywhere between 1.22 and 1.88.
- **The 8** is the sideways weight reused, not a fit.
- **Reach:** of the 206 recoil profiles in the weapon packs, D is above 0 on that barrel's and the M16A4's. The M16A4 is scored on its burst, which does not use D. Every other score keeps its bits.
- **Result** (Operations, Holographic Sight, certified within 3%): All-Round's AKM leaves the barrel for the Practical Long Barrel Combo, at the 35% ceiling (282 ms ADS) and without one (41.0%, 209 ms). The build the user played rises from 35.0 to 36.1% felt recoil.
- **Limits:** one barrel, one player. The new 35% AKM build is "acceptable though the ads movement speed is on the lower end" (user, 2026-12-28); no build under the ceiling reaches 2.4 m/s (proven), at 38% it is 2.79. Sudden rises are not counted (the AN-94's 1.15 was fine).

## Kick score (2026-12-07)

*Its weights (kick only) were superseded on 2026-12-21 by the [perceived recoil score](#perceived-recoil-score-2026-12-21); its kick inputs are that score's K.*

In-game testing (AKM, APX Hybrid Sight, lowest-kick vs highest-kick builds) found that kick is what players feel as recoil. Two builds with the same kick feel the same at different fire rates. The pattern stops mattering once it is small. Gun Stability RMS gives slower fire credit for kick settling between shots, so it does not measure felt kick. The objective is now the [kick score](../../tools/kick_score.mjs). [Design](../superpowers/specs/2026-12-07-lowest-recoil-kick-design.md).

`kick = (2·H / L)² + (V / L)²`, `L = 0.2` (sideways doubled [since 2026-12-27](#horizontal-kick-test-2026-12-27))

- **H and V:** each axis's random plus spring kick, in model units (the registry's unit kicks).
- **Random kick = spread + drift** (2026-12-22, user): a random range `[min, max]` counts `(max − min) + |(min + max)/2|`, so a one-sided range's steady push adds to its wobble. Symmetric ranges (the AKM reference) are unchanged; about 50 rows with one-sided ranges score more kick (largest: Marlin pitch 0.5 → 3.25, Citori 725, M1014/S12K pitch, ASh-12). Stamps `felt-v2`, `perceived-v2`. **In-game check (2026-12-22, user):** CI-19 (Operations, default weights), certified Max under the new rule (random H 0.30) against the old rule's Max (0.45, better pattern): the new build "feels much better".
- **Single and burst fire** (2026-12-22): scoring version `perceived-v3`. Each shot of a trigger pull repeats the single/burst recoil value, and single/burst recoil bonuses count ([recordings](../mechanics/game_client_weapon_mechanics.md#m16a4-burst-check-2026-12-22)). Full-auto weapons score as before.
- **L:** the felt level. About 0.4 is far too noticeable, mid-0.2 to low-0.3 is tolerable, and 0.2 is desirable.
- **Weapons without a firing animation** (9, 2026-12-20): the client gives them no random or spring kick, so they use a gun-kick form. Each axis is its gun kick (`GGunKickH·GGunkickH`) over the stock value, random and spring modifiers count for nothing, and stock scores 5 (2 before sideways counted double). Before 2026-12-20, a relative form credited random/spring modifiers.
- **Parts that swap the firing animation** (9 parts on 10 weapons, [client data](../mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)): the build scores with the selected row's coefficients. On a gun-kick weapon the row does not count (user, 2026-12-23: .357 Sniper Rear Grip and Zephyr Stock, M700 Whirlwind Frame), because its stock kick is unmeasured and the part would lose by default. [Bound](pruning_proofs.md#firing-animation-rows-and-the-gun-kick-form-2026-12-20)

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
