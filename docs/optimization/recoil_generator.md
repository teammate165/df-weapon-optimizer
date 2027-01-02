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

1. Minimize the ADS-only perceived recoil loss (pattern, camera shake and kick, 60/25/15 by default, [again since 2027-01-02](#back-to-60-25-15-2027-01-02); see [Perceived recoil score](#perceived-recoil-score-2026-12-21)).
2. Among equal recoil results (within `1e-12` relative tolerance), minimize `50 * (ADS_seconds / default_ADS_seconds + sprint_to_fire_seconds / default_sprint_to_fire_seconds)`.
3. Among equal objective vectors, prefer lower cost.

Reproduction: `node tests/optimizer_selection.mjs`.

## Sideways weight (2026-12-25)

For supported automatic 20-point ADS charts:

`pattern = V + 8 · H` (6 for part of 2026-12-30, [8 again since](#sideways-8-kick-10-2026-12-30))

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
- **K²:** the [kick score](#kick-score-2026-12-07) × 0.2², kick in units squared, [sideways counted double](#horizontal-kick-test-2026-12-27): `(2·H)² + V²`, for a chart pattern without the steady upward kick.
- **Reference scale:** the stock AKM (Operations), frozen: `P_ref = 56.150365961590566` (47.4534064242343 at sideways weight 6), `Sh_ref² = 0.7274450000000001`, `K_ref² = 3.2576` since the [steady upward kick counts as climb](#steady-kick-as-climb-2026-12-30) (45.70036596159056 and 4.0001 before). The weights are the terms' sizes on a stock AKM.
- **Own-stock scales:** trigger-pattern and legacy patterns (other scales) use `P_n = P(stock)`; weapons without ADS shake amplitude (SR9, .357, Desert Eagle) score shake by its multipliers against their own stock.
- **Default weights:** pattern 60, camera shake 25, kick 15 (stored as 0.6/0.25/0.15).
- **Custom:** the entry *Perceived recoil* (`perceivedRecoil`, lower only) is this loss at the default weights.
- **Highest Agility** was removed ([archived](../archive/agility_optimizer.md)); saves made with it load their build only.
- **Rust solver:** it bounds each squared term from its base's lower bound.

Saves were stamped `perceived-v1` (now `perceived-v9`); older Low Recoil saves load with a note. Validation: `node tests/perceived_recoil.mjs <export>/data`, `node tests/rust_scoring.mjs`.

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

## Steady kick as climb (2026-12-30)

**The steady upward kick now counts as climb, not as kick.** Both lift the sight on every shot, so judging them apart let a gun be middling on both and still score well: the bouncy K437, SCAR-H and AN-94 builds ([the tests](#upward-jump-per-shot-2026-12-30)). The change is in the felt recoil score, so every preset gets it (user: recoil changes start upstream, not in All-Round).

For a full-auto chart pattern:

`P = climb·m_v + 6·sideways·m_h + 6·sudden drop·m_v + 19·(vertical spring kick)`, `K² = (2·H)² + V_random²`

- **19:** the shots after the first of the 20 scored. The kick is not faded here; fading it changes no pair.
- **Sideways weight 6** (was 8): with the kick moved, 5.5 to 6.5 fits the play tests; 5 and 7 lose pairs.
- **The fast-fire penalty is gone** ([was](#fire-rate-against-the-stock-weapon-2026-12-24)): without it 2 of 235 builds changed and no play test broke.
- **Kept:** the kick fade (without it 70 of 151 All-Round builds change and the matched CI-19 test breaks) and the sudden drop (without it the AKM goes back to the disliked barrel).
- **Unchanged:** burst, single fire and patterns without a chart. They have no play test of this.
- **Reference** (stock AKM, Operations): `P_ref = 47.4534064242343`, `K_ref² = 3.2576` (4.0001 for the other patterns).
- **All-Round's limit: 35% → 39%.** The scale moved, not the strictness: the bouncy builds now read 39.5% (SCAR-H), 39.9% (AN-94) and 41.0% (K437). Steadiness counts down to 32% (was 28%).
- **Play tests** (`data/play_tests.json`, `node tests/play_tests.mjs`): 30 pairs and 40 rated builds, rerun with every score change. Two pairs still go the wrong way (AK-12 Daybreak against Secret Order, 1.9%; K416 C against D, 0.4%), and five builds the user called fine lie just above the limit: PTR-32 41.0%, CAR-15 41.0%, AR-57 41.3%, Vector 39.6%, VSS 39.7%. The weight and the limit were chosen on these same tests, so new pairs are the real check.
- **To play** (Detonation, Holographic Sight, 1.103.37119.29; both certified): AR-57 Max at 960 points (old 35.2%, new 32.2% on the new scale; sideways recoil 0.60 to 1.03) and M250 Max at 1,060 (44.2% to 38.9%; 0.75 to 1.25). Both bounce about 30% less and drift about 70% more, so if the old build feels better the sideways weight is too low. **Result** (user, 2026-12-30, not blind): the new build is better on both, but "the wobble kicks in strongly" after about 30 bullets.
- **Decided: the score keeps reading 20 shots** (user, 2026-12-30: late sideways wobble looks like a deliberate penalty on long sprays; no client rule read that says so). Attachments scale a gun's whole sideways pattern alike, so its sideways weight already covers the late part in proportion, unless a part swaps the pattern. From shot 20 to 40 the new AR-57's sideways reach grows from 1.03 to 2.31 (its loop pushes five shots one way, five the other), the M250's from 1.25 to 2.78. The old builds grow by the same factor from a lower start (0.60 to 1.35, 0.75 to 1.67). On paper, at 25 to 50 shots the new build still scores better on both, and no other pair changes sides for that reason. But a longer window puts fine builds above the bouncy ones (VSS 55% and CI-19 44% at 30 shots), so one longer window for every gun does not fit the tests.
- **Still bounces under the 39% limit** (user, 2026-12-30): the new K437 Balanced (640 points, 38.1%) is "annoying", as the earlier trial build was (38.2%). Upward push per shot (climb plus steady upward kick, share of a stock AKM's): fine builds 47 to 69%, bad ones 70 to 77%, except the M4A1 C (64%, refused by the total). No reweighting of the present terms separates them without breaking a tie or cutting the sideways weight. So All-Round got its [upward limit](#upward-limit-2026-12-30).
- **AN-94 33.9** (user, 2026-12-30): bouncy, less than the K437 (70.2% against 71%), and "drifts sideway toward the end".

## Sideways 8, kick 10 (2026-12-30)

**Sideways recoil counts 8 times vertical again, the kick weight falls from 15 to 10 and the pattern takes the 5 points (65/25/10).** Same terms as [before](#steady-kick-as-climb-2026-12-30), no new one. `P_ref = 56.150365961590566`; stamp `perceived-v9`. The weights in the sections above this one are older.

- **Why** (user, 2026-12-30, not blind; Detonation, Holographic Sight, each pair at one price, fire rate and nearly one ADS time): the build with less sideways recoil and more kick won on three guns, against the score. PTR-32 (sideways 1.72 to 1.32, spring kick 0.32 to 0.37) "better"; AR-57 (1.01 to 0.52, 0.34 to 0.47) "clear win"; M7 (0.85 to 0.61, 0.25 to 0.30) "close win", noticed only in a 30-round spray at longer range. It also "fixes the late wobble".
- **Sideways weight 8 alone does not do it:** 23 of 32 firm pairs, against 27 at 6/15 and 29 at 8/10, the most of 9,000 combinations of the present constants. The PTR-32 and AR-57 pairs are won by about 0.3% only, and all of this was fitted on the same tests.
- **Still wrong:** M7 (2.1%), AK-12 Daybreak against Secret Order (2.7%), K416 6x against 7x (0.3%).
- **The limits.** Total: 39% to 38% (37% at first), steadiness down to 30% (was 32%); rated builds read about 7% lower. Upward push per shot: 0.83 to 0.81 at 600 RPM, because the first AK-12 Max at 8/10 (0.779, 98% of the old limit) is "bouncy" (user). No weights tried refuse it and keep the AR-57 and PTR-32 pairs. The cost: the K437 Min at 440 points (0.784), called fine, is refused.
- **Push limit read over 20 shots, not 12** (user, 2026-12-30): at most 0.78 at 600 RPM, scaled by (600 / RPM)^0.1. The M14 (FFC Double Port or Sandstorm, 880 points, Holographic Sight) "kicks up really quickly but slows down after the 6th shot and becomes relatively smooth", "isn't that bad", "both feel the same": 0.89 a shot over shots 1 to 6, 0.58 over 13 to 20, against a steady 0.78 on the bouncy AK-12. Over 12 shots it was refused by 0.5%. On the rated builds the bouncy AK-12 reads 0.791 and the K416 Min 0.801, the highest fine one under the line 0.767 (VSS); the K437 Min (0.791) ties the AK-12 and stays refused, and the AR-57 at 440 points is refused by the total too. Weak spot: a hard opening counts less, and the K416 Min is only 2.6% over the line. Solved for every weapon: only the M14 changes status, it gets its All-Round Max.
- **Played after the change** (user, 2026-12-30): AK-12 Max with the 0.81 limit "that's it", vertical movement like the old build's; the Bizon Max (600 points) "isn't that bad because it fires slow", though a near twin was called bad earlier that day. The AK-12 was solved at a total limit of 36.3%; at 37% it changed the rear grip and magazine, recoil within 2%.
- **Total limit 38%, not 37%** (user, 2026-12-30): at 37% the M14 needs 531 ms to aim (Holographic Sight), at 38% 364 ms for the same pattern: "totally usable". QBZ95-1 Max, 600 points: 38% build "good", 39% build (38.8%, camera shake 0.18 to 0.26, 39 ms faster) "usable". From 39% up the Balanced and Min builds mostly get cheaper and rougher, not faster: at 40% Min reads +2.7 points and sideways +8.5% (medians of the changed builds, against 37%).
- **Solved** (70 weapons, All-Round and Low Recoil Max, Detonation and Operations, sight free, stock fire rate): all certified, replay identical. Against the release before, the Bizon gains Max, Balanced and Min, the Vityaz and VSS Balanced, the RM277 Min and the ASh-12 Max (both modes); the AKM loses Balanced.

## Back to 60/25/15 (2027-01-02)

**The scoring of 2026-12-29 is the default again** (user: it was tested far more and was a good stopping point; the newer one lets sideways wobble creep back in and needs more work). Pattern 60, shake 25, kick 15; `P_ref = 45.70036596159056`, `K_ref² = 4.0001`; the steady upward kick is kick again, fast fire has its penalty again, and All-Round allows 35% of a stock AKM's felt recoil, steadiness down to 28%, with no upward limit. Stamp `perceived-v7`. On 670 builds the score equals the 2026-12-29 code's bit for bit.

- **Why the newer one lets wobble in:** the sideways weight is 8 in both, but counting the steady kick as climb raised `P_ref` from 45.7 to 56.2. At 65 against 60 points a unit of sideways recoil weighs 15% less (`√0.65·8/56.15` against `√0.6·8/45.70`), and All-Round's limit went from 35% to 38%.
- **Solved side by side** (12 guns, All-Round, Operations with Auto budget and Detonation, all certified): 39 of 70 builds have less sideways recoil with the old scoring, 20 more. AK-12 Detonation Max 1.20 to 0.79, CAR-15 1.53 to 0.94, PTR-32 1.77 to 1.57. 21% fewer nodes.
- **What comes back:** more climb on the guns the newer scoring was made for. Upward push per shot, K437 Detonation Balanced 0.71 to 0.90, AN-94 0.77 to 0.88, SCAR-H 0.72 to 0.81.
- **The newer scoring** (`perceived-v9`, the sections above and [the upward limit](#upward-limit-2026-12-30)) stays on branch `score-v9-climb`. The solver still reads `v.climb`, which no preset sends.

## Upward limit (2026-12-30)

Not in use since [2027-01-02](#back-to-60-25-15-2027-01-02).

**All-Round refuses a full-auto build that climbs faster than the player can react:** each of the first 20 shots may push the aim up by at most 0.78 units at 600 RPM ([why 20](#sideways-8-kick-10-2026-12-30); `upwardJump`: the 20-shot climb / 20 plus the steady upward kick; stock AKM 1.17), scaled by (600 / the gun's RPM)^0.1 ([code](../../tools/all_round.mjs) `jumpLimit`): 0.80 at 480, 0.76 at 780, 0.75 at 880. The numbers below are from the first limit: 0.83 over 12 shots, power 0.2. One total cannot catch bounce: the K437 Balanced at 38.1% felt recoil is "annoying" because little sideways recoil and shake pull its total down. The felt recoil score, which every preset uses, only ranks; All-Round is the one preset that decides what is good enough (user approved the exception, 2026-12-30).

- **Why the opening and the fire rate** (user, 2026-12-30; Detonation, Holographic Sight, client 1.103.37119.29): the first version, 0.80 over 20 shots at any fire rate, allowed the K416 Min at 440 points (880 RPM). It is "clearly climbing too fast": the "initial climb is overwhelming for my reaction time, then i can comfortable control it". The VSS Balanced reads almost the same over 20 shots (0.789 against 0.793), fires at 480 RPM and feels good.
- **Evidence:** at 600 RPM the 10 bouncy builds read 0.85 or more, the borderline M249 0.82 and every fine one 0.81 or less: 5.0% of room, against 1.1% at best over 20 shots and an overlap without the fire rate. 11 to 14 shots with a power of 0.1 to 0.25 do about as well. The shots, power and line were all picked on these builds, so a new build near the line is the real test. The M4A1 C and the Bizon are refused by their total instead.
- **Fire rate in full does not work:** climb per second puts the fine Vector and AR-57 above most bouncy builds.
- **Not inside the score** (672 variants on paper): replacing the score's climb with the opening climb and dropping this limit gets at best 5 play tests wrong against 9 without a limit today, and only with the sideways weight at 4, against the K416 sideways test. The kick fade cannot go either: the matched CI-19 pair breaks.
- **Fire-rate parts:** the limit takes the fire rate with the locked parts on. The page's search never adds a fire-rate part that the user has not picked, and a picked one is locked (`builder/generate-run.mjs`).
- **Played** (same setup): the K437 Balanced under the first version is "good", at the ADS time and movement of the annoying one. Played at 620 points, without the solved build's 20-point rail panel (left out of the list by mistake).
- **This version played, not used for tuning** (user, 2026-12-30, same setup): the new K416 Min (460 points, 0.70 of 0.77) fixes the climb, and the K437 Min (440 points, 0.784 of 0.788) "is fine now". So the limit is not too high for the K437.
- **First version played, not used for tuning** (user, 2026-12-30; Detonation, Holographic Sight, client 1.103.37119.29): the new Balanced of the AK-12, K416, Vector, CAR-15, AR-57 and VSS and the new Max of the PTR-32 all "feel good". They were solved under the first version and pass this one.
- **Solved** (every weapon, sight free, Detonation and Operations, all certified): against the first version no build is lost or gained and 43 of 142 change, median ADS and felt recoil level. Against today, Detonation loses the Bizon's Max (it shows Low Recoil's build) and the PKM's, M250's and VSS's Balanced.
- **A higher limit, tried and dropped:** at 42% for all, 100 of 142 builds change, typically 2.4 points rougher for 2% quicker ADS. At 41% only for a weapon that cannot reach 39%, just the Bizon gains a build (Detonation, 600 points, 40.4% with the Holographic Sight), and the user calls it bad (2026-12-30). It does not bounce (0.63); its sideways kick, 0.71, is the highest of all rated builds. No Bizon gets under 40.0% with that sight in Detonation.

<a id="climb-weight-2027-01-02"></a>
## Climb weight (2027-01-02, no change)

**Question:** the user preferred the build with 35% less climb on the AK-12 and 26% less on the M7, the score the other one, by 8 and 6% ([tests](../research/2027-01-02-simulated-test-player.md#m7-repeat)). Does climb count too little?

**Tried:** every firm pair (41) and rated build scored again with other weights, no solves, each rebased to the stock AKM. Sideways 3 to 8 with pattern 55 to 90%, shake to kick kept at 25:10; then sideways 6 to 9 with shake 5 to 25% and kick 0 to 15%.

- **Sideways counted less** (4 or below) fixes the AK-12 and breaks the PTR-32, AR-57 and M4A1 sideways pairs and the K416 C/D.
- **Kick at 4** fixes the M7 by 0.2% and breaks the matched CI-19 pair by 2.8%. No setting of kick or shake alone fixes the AK-12.
- **Best of the grid:** 5 wrong against 8 today (sideways 7, shake 5, kick 15). It fixes neither of the two pairs. Picked without the gun it is judged on, the grid's best gets 9.2 wrong, so the gain is fitting, not finding.
- **Rated builds:** 3 wrong today and at best.
- **Kept:** sideways 8, pattern 65, shake 25, kick 10. All four builds of the two pairs are over All-Round's upward limit, so All-Round offers none of them; Low Recoil has no such limit.

## Upward jump per shot (2026-12-30)

The tests that led to [the steady kick counting as climb](#steady-kick-as-climb-2026-12-30). Percentages here are on the old scale; the jump limit and the jump term were not shipped.

**The score undercounts how far one shot throws the sight up.** Climb and kick are squared apart, but both lift the sight on the same shot, so a gun that is middling on both scores well. No score change yet.

- **Report** (user, 2026-12-30): the K437's All-Round Balanced build (Detonation, Holographic Sight, 560 points, 33.2% of a stock AKM's felt recoil) is bouncy.
- **Not the 35% limit:** six builds the user called fine or manageable score 33.6 to 35.0% (AR-57, CI-19, CAR-15, PTR-32, Vector, MP5).
- **Jump** = average climb per chart shot + vertical spring kick, both in model units. Rated builds up to 35%: the three bad ones have 0.82 (SCAR-H), 0.86 (K437), 0.89 (AN-94); all fine ones 0.77 or less. It does not explain the borderline ones (AKM, M249, M4A1 at 420 points: 0.71 to 0.73). The measure was chosen after seeing the ratings; the CAR-15, AR-57 and M4A1 (420 and 500 points) builds are solved again, not the exact ones played.
- **Test pair** (user, not blind; installed client 1.103.37119.29; place, distance and zoom not recorded). K437, Detonation, default sliders. **Common:** Holographic Sight, Lightning Rail Stock, M7 Stable Rear Grip. The outcome rule was written before play.

| | A: K1 Elite Bevel Foregrip | B: Resonant MK III Grip |
| --- | ---: | ---: |
| Climb / sideways | 10.97 / 1.18 | 7.46 / 1.63 |
| Vertical / sideways kick | 0.74 / 0.45 | 0.74 / 0.49 |
| Camera shake | 0.61 | 0.58 |
| Breathing / movement sway | 0.43 / 0.89 | 0.40 / 0.81 |
| Score (own stock = 100) | 93.1 | 91.6 |

  **Result:** "b clearly better". The score has them level. B's slightly lower shake and sway help it a little.

**Rules tried on paper** (B's score over A's; pairs rebuilt from part names at default sliders; no solves):

| Pair (user's pick) | Today | Sideways weight 6 | Jump term 10 | Jump term 20 |
| --- | ---: | ---: | ---: | ---: |
| K437 (B clearly) | 0.98 | 0.94 | 0.91 | 0.87 |
| ASh-12 (B) | 0.96 | 0.91 | 0.90 | 0.86 |
| M14 (B) | 0.95 | 0.92 | 0.91 | 0.89 |
| AK-12 sideways against vertical (tie) | 0.84 | 0.93 | 1.06 | 1.23 |
| AK-12 Daybreak against Secret Order (A, close) | 0.92 | 0.94 | 0.97 | 1.00 |
| M4A1 shake against recoil (near tie, B worse) | 1.00 | 1.02 | 1.05 | 1.10 |
| CI-19 grips (B), base assumed | 0.95 | 0.99 | 1.02 | 1.08 |
| AK-12 grips (B), base assumed | 0.88 | 0.93 | 0.97 | 1.03 |
| K416 grips (tie), base assumed | 1.12 | 1.17 | 1.19 | 1.24 |
| Fine builds scoring at or above the lowest bad one | 6 | 5 | 0 | 0 |

- **Jump term:** `w * (jump / stock AKM jump)^2` added to the sum. About 10 fits best; 20 flips the AK-12 grips. The CI-19 and K416 grips speak against it slightly.
- **A lower sideways weight is not enough:** even at 4, three fine builds score at or above the K437.
- **Existing measures on their own** (user's question, same comparisons; the last number is fine builds scoring at or above the lowest bad one): pattern or kick weight x1.5 5 and 6, vertical spring kick 5 or 10 more 9, vertical kick 10 more 6, climb 10 more 1 (but it flips the AK-12 grips), climb 5 and spring kick 5 as separate terms 1 (level, 38.7% each). Climb and spring kick are both needed; adding them before squaring is only slightly better than two separate terms, too little to tell apart on these tests.
- **No new measure is needed for the sum:** the climb the score already has (over 20 shots, with recovery) in place of the chart's average gives the same order in every pair, 0 overlaps and a slightly wider gap (38.5% against 38.7%).
- **Second round** (user, 2026-12-30, not blind; installed client 1.103.37119.29; place, distance and zoom not recorded; Detonation, Holographic Sight). Each pair is All-Round's Balanced build (A) against the best one found with the jump term at the same price (B):

| | K437 A / B | AK-12 A / B |
| --- | ---: | ---: |
| Felt recoil today | 33.2 / 32.8% | 34.9 / 34.9% |
| Climb | 7.23 / 5.17 | 7.84 / 6.96 |
| Vertical spring kick | 0.48 / 0.50 | 0.44 / 0.35 |
| Sideways recoil | 0.93 / 1.07 | 0.77 / 1.14 |
| Sideways kick | 0.43 / 0.45 | 0.52 / 0.47 |
| Camera shake | 0.12 / 0.12 | 0.14 / 0.09 |
| Breathing sway | 0.22 / 0.25 | 0.35 / 0.29 |
| ADS time | 262 / 287 ms | 262 / 281 ms |

  **Result:** K437 B "noticeably better to control" (B is not suppressed, A is); AK-12 B "much better (much less side lurches)". The second reason was not predicted: B has 48% **more** sideways recoil. Its sideways kick, shake and sway are lower, so those may be the cause, not the jump.
- **Without a new term** (user: no new variables in the solver). 720 combinations of sideways weight 3 to 8, sideways kick 1 to 2 and the three term weights, against 12 firm pairs, 3 ties and the rated builds: none separates fine from bad builds. Sideways weight 6 alone keeps every firm pair and both grip tests that had a pick, and leaves 5 fine builds at or above the lowest bad one (today 6); at 4 it is 3, but both grip tests flip. A jump term of 5 leaves 1, of 10 none.
- **Sideways weight 6, solved** (2026-12-30; branch `teammate165/sideways-6`, live since 2026-12-30; reference pattern 37.0034064242343; every weapon, All-Round and Low Recoil Max, Detonation and Operations, sight free, no alternates): all 803 results certified, replay identical, JavaScript and Rust scores bit-identical.
  - All-Round changes parts in 28 of 41 Max, 29 of 34 Balanced and 34 of 35 Min builds (Detonation; full-auto pattern), Low Recoil in 11 of 41. Where climb or sideways recoil moved over 3%, the median All-Round build climbs 8% less, has 4% less sideways recoil and aims 4% slower; the median Low Recoil build climbs 24% less with 31% more sideways recoil and aims 9% slower.
  - Detonation builds with a jump of 0.82 or more, among those both weights return: Max 5 to 1, Balanced 7 to 3, Min 7 to 6. The K437's Balanced only goes from 0.87 to 0.84.
  - With the limit still at 35%, the RM277 (Detonation and Operations), QBZ95-1, Bizon and MK47 lose their All-Round build and fall back to Low Recoil, the PTR-32 and VSS lose Balanced, and the AKM one alternate: the same build reads about 1 point higher.
  - To play: SCAR-H Balanced (climb 9.36 to 5.80, sideways 0.41 to 0.48) and K416 Balanced (7.66 to 3.10, 0.82 to 0.99, sideways kick 0.40 to 0.53), the second to see whether 6 goes too far.
- **Third round** (user, 2026-12-30, not blind; installed client 1.103.37119.29; place, distance and zoom not recorded; Detonation Balanced, weight 8 against 6, stock barrels): SCAR-H at 6 "mildly better" (foregrip only, it also sways less); K416 at 6 "more usable but the sideway wobble is getting annoying" (sideways recoil 21%, sideways kick 33% and sway 23 to 26% higher). So 6 is about as low as it can go.
- **6, 7 and 8 compared** (All-Round, full-auto pattern, Detonation and Operations, sight free, all certified except one build of the 36% run). Lost: against today's 146 builds.

| Weight, limit | Lost | Jump 0.82 or more: Max / Balanced / Min (Detonation) |
| --- | ---: | ---: |
| 8, 35% | | 4 / 7 / 7 |
| 7, 35% | 5 | 2 / 5 / 8 |
| 6, 35% | 7 | 1 / 3 / 6 |
| 6, 36% | 1 | 2 / 6 / 7 |

  At 7 the K416's Balanced lies between (climb 5.44, sideways kick 0.43) and the MCX LT's keeps the gain (jump 0.96 to 0.80), but the SCAR-H's is almost today's build. Raising the limit to 36% gives back most lost builds and most jumpy ones too.
- **Fourth round** (user, 2026-12-30, same client, not blind): K416 at 7 better than the K416 at 6. Weight 7 itself scores the two level.
- **Lurch, kick plus recoil step per shot, on paper** (user's idea; 15 firm pairs, scores recomputed, nothing solved):
  - Sideways, the step does not explain the picks, the kick does: AK-12 B has the larger step (0.068 against 0.046) and the smaller kick (0.47 against 0.52), and was the one with fewer lurches; K416 7 against 6 is step 0.086 against 0.091, kick 0.43 against 0.53. Counting the sideways step flips the AK-12 pair in most settings.
  - Upwards, adding the step to the steady part of the kick at today's kick weight 15 flips the K416 6/7 pair. With kick 30, pattern 45 and sideways kick 1.5 it orders all 15, and 2 fine builds score at or above the lowest bad one (today 6).
  - Constants alone come close: sideways 6, kick 20, pattern 55 (sideways kick 2 as today) orders all 15, K437 pair 5% and AK-12 pair 6% apart (today 3% and level), 5 fine builds at or above the lowest bad one. Kick 20 with sideways 7 or 8 gets the K416 8/6 pair wrong. Fine and bad overlap by 3.5 points against 1.8 today, so it orders builds of one gun better but does not make the 35% limit a cleaner line. 10 of 100 constant sets order all 15: this is a fit to few pairs, not proof.
- **Sideways 6, kick 20, pattern 55, solved** (2026-12-30, every weapon, limit still 35%, all certified): jump 0.82 or more in 0 Max, 0 Balanced and 2 Min Detonation builds (weight 8: 4 / 7 / 7), but 13 of 146 All-Round builds are lost (AK-12, AKM and PTR-32 Balanced among them; weight 7: 5, weight 6: 7), so part of the gain is the limit biting harder. K437 Balanced 0.87 to 0.80 with the Lancer Long Barrel. K416 Balanced goes back to climb 7.41 (weight 8: 7.66, weight 7: 5.44, which the user preferred). M7 Balanced aims in 425 ms against 294. Not played.
- **Fifth round** (user, 2026-12-30, same client, not blind, against remembered builds): K437 Balanced at sideways 6 kick 20 "slightly less [bouncy] and still annoying" (climb per 20 shots 7.23 to 7.48, kick 0.43/0.65 to 0.37/0.56, spring 0.48 to 0.41). K416 at 6/20 (D: climb 7.41, sideways 0.79, kick 0.40/0.63, shake 0.15, ADS 198 ms) "much preferred" over the one at 7 (C: 5.44, 0.94, 0.43/0.69, 0.13, 223 ms).
  - No candidate score puts D ahead of C by even 1%: 8, 7, 6, 6/20 and 7/20 call it level to 3% worse, throw 3 to 5% worse. D came from All-Round trading recoil for speed, so its win does not support kick 20.
  - D's recoil is close to A's (climb 7.66, sideways 0.82, kick 0.40/0.64, shake 0.10, ADS 215 ms), yet the picks run D over C over B over A. Either speed or handling was judged too, or the K416 picks are within noise. A against D settles which; until then no K416 pick should set a weight.
- **Upward jump as a limit, not a score term** (2026-12-30, on paper; `.scratch/k437-bouncy/cap.mjs`). The user on K416 D: it "climbs just slow enough its not annoying". Climb per second does not explain it (D 5.69 units/s, the annoying K437 5.09, fine Vector 6.17); climb plus steady upward kick per shot does. Up to 0.77: K416 A 0.73, B 0.54, C 0.64, D 0.71, AK-12 B 0.72, SCAR-H B 0.67, the K437 called noticeably better 0.77, and all 18 rated fine builds at or under 35%. From 0.80: K437 kick 20 0.80 (still annoying), SCAR-H A 0.81, SCAR-H 33.6 0.82, K437 and AK-12 A 0.86, AN-94 0.89.
  - Under the limit sideways recoil, kick and speed decide, which fits the K416 picks: a score term keeps rewarding less climb there, a limit does not.
  - At 0.77 with today's score, 41 of 146 All-Round builds would have to change, and the ASh-12, M250 and VSS do not reach it even with Low Recoil in Detonation. The gap between 0.77 and 0.80 is thin and rests on few builds. Not solved.
- **The jump limit, solved** (2026-12-30, live since 2026-12-30; score unchanged; every weapon, All-Round, sight free). It is a detailed stat, `upwardJump` = 20-shot vertical span / 19 + vertical spring kick, limited like sway; no Rust change. It reads about 0.02 above the paper measure, so the same line is **0.80** (K437 noticeably better 0.785, K437 still annoying 0.819).
  - At 0.80, 37 of 146 full-auto All-Round builds were over; 34 get another build under the limit and 3 are lost, all Detonation Balanced: AK-12, M250, VSS. Replays all identical; one row ran out of its 25 s uncertified. Median solve time as before (1.3 s, other load on the PC).
  - Balanced builds that change cost 3% more and aim 4% slower (medians), Min 10% more. Large ones: MCX LT Balanced 0.99 to 0.78 (640 for 500 points), G3 Balanced 254 to 310 ms, M250 Operations 415 to 609 ms.
  - **Counterexample at 0.80** (user, 2026-12-30): VSS All-Round Max at 600 points (Tsunami Long Barrel, Mini Hand Stop, Elite Integral Stock, 30-Round Mag; 33.5%, 480 RPM) is "totally tolerable" and reads 0.808. The user suspects its slow fire. Not separable yet: a flat line between 0.808 and 0.819 still sorts every build, and the disliked SCAR-H at 585 RPM reads 0.836. Multiplying by fire rate does worse (fine Vector and AR-57 come out above every bad build).
- **Sixth round, the limit played** (user, 2026-12-30, same client, not blind, Holographic Sight on both, Detonation): MDR Max with the limit (jump 0.75) "better (less bouncy)" than without (0.82), though today's score slightly prefers the other (31.1 against 31.4%); it also shakes and sways less. K437 Balanced with the limit (0.79) "noticeably better" than without (0.88). **Chosen: a plain limit of 0.80, full auto, no fallback:** every gun still gets its All-Round Max, and the AK-12, M250 and VSS get no Detonation Balanced.
- **The 3% steadiness tie-break against the jump limit** (2026-12-30; user on AK-12 B: "I would gladly use it"). B passes the limit (0.74) and All-Round can miss it because of the tie-break, the least felt recoil found within 3% of the best trade, which depends on the run: AK-12 Balanced with the limit (Holographic Sight, 720 points) came out at 289, 300 or 323 ms and 31.5 to 34.4% over 6 runs at 1 and 4 threads. Without the tie-break all 6 give about B: 34.7%, 282 ms, jump 0.74 (B: 34.9%, 281 ms). Max still varies between runs either way. Every weapon at 0.80 without it (single run, sight free): median ADS 4 to 5% quicker and felt recoil 2 to 4% higher in Max and Balanced, Min level; 40 of 142 builds aim 15 ms or more sooner, 2 later; the PKM also loses Detonation Balanced. Not played. With a sight locked the AK-12 keeps its Balanced; only the sight-free search loses it.
- **Which score rules the play tests support** (2026-12-30, on paper, 20 firm pairs, jump limit on; `.scratch/k437-bouncy/ablate.mjs`; user asked to tidy the rules before optimizing). With today's score 19 agree (K416 C/D misses by 0.5%). Leaving out climb, shake, kick or the double sideways kick costs 1 to 4 more pairs, so they stay. Leaving out the fire-rate push, the kick fade and the sudden drop changes nothing in any pair or rating. They hardly act on these builds, so that is no evidence against them: their own tests (2026-12-24, 2026-12-25, 2026-12-28) are not in this set. Next: solve without each and count the builds that change.
- **Throw per shot, solved and dropped** (2026-12-30, branch `teammate165/throw-score` 395a934, 17 guns): as fast as today's score, but the median build has 29 to 51% more sideways recoil and 15 or 16 of about 60 drift steadily sideways, which none does today.
- **Throw per shot, a replacement for the whole sum** (2026-12-30, on paper only, nothing solved; `.scratch/k437-bouncy/throw.mjs`). How far one shot moves the aim, in model units, over the first 20 shots:

  `throw² = mean((climb step + vertical spring kick)² + (w·sideways step)²) + (random vertical kick² + (w·sideways kick)²)/3 + shake²/2`

  Steady parts add up, random ones average out (a third is the mean square of an even spread; a half that of a sine wave). No weights except `w`, the sideways multiple; no fire rate, pattern distance or drop. Assumes steps, kick and shake share a unit, which is not confirmed.

| Score | Firm pairs right, of 15 | Fine builds at or above the lowest bad one, of 18 (3 bad, all at or under 35%) |
| --- | ---: | ---: |
| Today | 15 (two level) | 6 |
| Throw, w = 1.5 | 14 (K416 6/7 off by 3%) | 0 |
| Throw, w = 2 | 15 | 3 |
| Throw, w = 1 or 2.5 | 14, 12 | 0, 4 |

  Shake at 0 or 1 in place of a half moves only the M4A1 shake pair. Multiplying by fire rate, or counting random kick in full, separates fine from bad worse. At w = 1.5 one gun over the 35% limit still breaks the line: M4A1 C, bad, 0.91 to 0.92, against PTR-32, fine, 0.94. About 40 variants were tried on few ratings, so it needs a solve and new pairs. Risk: nothing in it limits a pattern that drifts steadily sideways.
- **The gap between fine and bad is thin** at 10: 38.7% (PTR-32) against 38.8% (SCAR-H), so All-Round's limit would have to be set again.
- **Order unchanged** under every rule tried: the AKM (3), MP5, SCAR-H, AN-94 and M4A1 shake pairs.
- **Reach** (39 full-auto guns, All-Round in Detonation, all certified): 18 of 108 builds have a jump of 0.82 or more, among them the M250, PKM, MCX LT, G3 and AK-12.
- **Limit of the test:** it varied climb, not spring kick, so whether spring kick belongs in the sum rests on the ratings, mostly the K437's.

Scripts: `.scratch/k437-bouncy/` (`rated.mjs`, `rules.mjs`, `exposure.mjs`; local only).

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
