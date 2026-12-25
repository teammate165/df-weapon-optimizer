# Per-shot random recoil (client data, 2026-12-20)

Every client recoil row (`WeaponRecoilTable`) adds a random range per shot on top of the fixed pattern, per section (`SingleOrBurstShootRecoil`, `ContinueShootRecoil`, `ContinueShootRecoilLoop`) and axis (`HorizontalRandomRecoil`, `VerticalRandomRecoil`, `MinValue`/`MaxValue`). A few rows give per-shot lists instead (`*RandomRecoils.RandomValuesStr_Min/_Max`). dfttk drops all of it. The packs carry it (`horizontalRandom`, `verticalRandom`, `*RandomPerShot` in each recoil section, `tools/import_client_rows.py`). Since 2026-12-20 the score models it ([built](#built-2026-12-20)).

Measurement script and table: `.scratch/random-recoil/measure.py`, `measure.json` (local). Client 1.103.37119.20.

## Size against the pattern

ADS continuous-fire section of each weapon's own row. The step is the mean |pattern value| × section scale; the random figure is the range half-width × section scale. Whether the section scale applies to the random part is inferred (see below).

| | horizontal random / step | vertical random / step |
|---|---:|---:|
| Typical automatic weapon (median) | about 0.13 | about 0.09 |
| ASh-12 | 1.67 (±2.5 against a mean step of 2.1) | 0.15, one-sided [0, 2] |
| Mini-14 | 2.5 (tiny H pattern) | 0.17 |
| M16A4 | 0.56, one-sided [0, 1] | 0.13, one-sided [0, 1] |

For most weapons the random part is a tenth of a pattern step: small noise. ASh-12's horizontal random outweighs its pattern.

## Does it change between builds?

- **60 of 69 weapons:** no part swaps the ADS recoil row, so the random range is fixed per weapon. Whether it still differs between builds depends on whether the control stats scale it (unknown, below).
- **9 weapons** have part row swaps; on 8 the swapped row has a different range:
  - AR SpecOps Integrally Suppressed Combo (M4A1, M16A4, CAR-15): ±0.1 H / ±0.2 V at scale 1.0, against base rows of ±0.12–0.13 H / ±0.35–0.4 V at scales 1.15–1.5. On M16A4 it also replaces the base's one-sided [0, 1] drift with a centred range.
  - AKM Performance Barrel Combo: ±0.2/±0.4 at 1.15/1.3 → ±0.1/±0.2 at 1.0.
  - ASh-12 Tomahawk Heavy Barrel: H ±2.5 at 1.4 → ±1.5 at 1.0 (V unchanged, [0, 2]).
  - AS Val Assassin Premium Barrel: a row with no continuous pattern and no random part.
  - M249, M700, 93R, SR-25: swaps exist; ranges are listed in `measure.json`.

  These swaps already change the pattern (the solver models that); the random part moves the same way and makes the swap slightly better.
- **One-sided ranges** (mean not zero) add a systematic drift, not noise: ASh-12 V [0, 2] (+1 per shot), M16A4 base H and V [0, 1], QJB 201 H [−0.2, 0.4], QCQ171 V [0, 0.4]. Many `[0, 1]` ranges sit in sections the weapon never fires (continuous fire on semi-automatic rifles and pistols) and look like placeholders.

## What the data cannot show (inferred, native code)

- Whether the random part is multiplied by the section scale (`HorizontalScale`/`VerticalScale`) and by the build's recoil control stats, like the pattern.
- The distribution: uniform within [min, max] is assumed.
- Whether per-shot lists replace or add to the single range.

These belong with the in-game checks in TODO.md.

## Model options

1. **Ignore it.** Exact for the score as defined today. It misses ASh-12's horizontal noise, the one-sided drifts, and the small extra gain of the swaps above.
2. **Expected drift plus a spread term.** Add the range's mean (min+max)/2 to each shot's pattern value (fixes the one-sided drifts), and add the variance (max−min)²/12 to the score as an expected-spread term with its own weight. If the control stats scale it like the pattern, it enters the same bounds as the pattern terms.
3. **Worst-case envelope.** Score the pattern at max (or min) per shot. Simple, but it overstates noise as a fixed direction.

## Decision (2026-12-20)

The user chose: **mean drift plus a multiplier**, built later. The default Lowest Recoil score is kick only, and random recoil lives in the aim pattern, so it would change only pattern-weighted requests, the 20-shot pattern limits and Custom pattern objectives.

When it is built:
- **Mean drift:** add each range's mean (min+max)/2 to that shot's pattern value, scaled like the pattern.
- **Multiplier, from the data (no tuning constant):** per axis, `m = sqrt(1 + σ² / mean(p²))`, where p is the scaled per-shot pattern value and σ² = (max−min)²/12 is the variance of a uniform range around its mean. It says how much larger the root-mean-square shot is with the random part. The pattern term is multiplied by it, relative to stock. It depends only on the selected recoil row, so bounds take the smallest m among the rows a box can still reach.
- **Scope:** the JS scorer (`tools/timed_recoil.mjs`, `tools/recoil_span.mjs`), the model export (`tools/rust_model.mjs`) and the Rust pattern scoring and bounds, with a proof in `pruning_proofs.md`.

Earlier recommendation: option 2, with only its mean part first (it changes only ASh-12, M16A4, QJB 201 and QCQ171 builds). Add the spread weight after an in-game check shows how the control stats scale the random part.

## Built (2026-12-20)

- **Mean drift:** `tools/client_packs.py` `fold_random_drift` adds each section's mean to its pattern values when packs are assembled. So the chart, the 20-shot span limits, Custom pattern objectives, the bounds and the builder's chart all include the drift. The section scale applies to the drift as it does to the pattern (inferred).
- **Multiplier:** `tools/timed_recoil.mjs` `randomMultipliers(profile, shots, single)` gives [m_h, m_v] per ADS recoil profile. σ² is the width² / 12 of the shot's section range times the section scale. The chart pattern (20 shots) and the trigger pattern (its shots) multiply their horizontal and vertical terms by m. Rust reads the numbers from the model (`random`, schema 8).
  - Examples: ASh-12 m_h 1.39 (Tomahawk barrel 1.17) and m_v 1.003.
  - The span limits and the legacy multiplier pattern take no multiplier.
- **Soundness:** m ≥ 1, so the existing pattern bounds still hold ([proof](../optimization/pruning_proofs.md#rust-solver-random-recoil-in-the-pattern-2026-12-20)).
- **Left out:** the per-shot lists (`*RandomPerShot`, 2 sections) and drift in sections with no pattern values.
- **`[0, 1]` ranges count** like any other: an in-game check showed QSZ-92G's is real ([check](#placeholder-ranges)).

## Placeholder ranges

The data made `[0, 1]` look like older rows' fill value:
- it sits on almost every axis of every section of the rows that have it, including sections those weapons never fire;
- newer rows with the same horizontal design use `[0, 0]`.

For a while, packs treated it as `[0, 0]`.

**In-game check (2026-12-20, user)** refuted that. Setup: firing range, ADS, no attachments, pairs of fast shots without touching the mouse, about 10 pairs per gun.

| | Horizontal | Vertical |
|---|---|---|
| QSZ-92G (`[0, 1]` on both axes; pattern 1 right, 3 up) | always right, **amount varies** | **varies** |
| Desert Eagle (horizontal `[-1, 1]` on a 0 pattern; vertical `[0, 0]`) | always left, **same amount every time** | steady |

- **QSZ-92G:** its vertical kick varied while the Desert Eagle's stayed steady, so the variation is not spread. QSZ-92G's `[0, 1]` range is real on both axes, and the rule was removed. `[0, 1]` ranges count as data like every other range.
- **Open, Desert Eagle:** a fixed leftward push, and no visible ±1 noise. Its recoil row (17041, the same in every mode) has no horizontal pattern, so the push comes from outside the row, probably gun kick. Explained 2026-12-26: [gun model animation](#desert-eagle-recordings-2026-12-26).
- **ASh-12 (2026-12-20, user):** with horizontal ±2.5 on a pattern step of about 2.1, the sideways path differs from burst to burst in short bursts. Symmetric ranges do act in game, so the multiplier stays. The Desert Eagle's noise is probably too small to see ([2026-12-26](#desert-eagle-recordings-2026-12-26)).

## Confounded by camera shake (2026-12-20)

The QSZ-92G and ASh-12 checks above do not isolate the recoil range. Both rows also have **random camera shake**, which the score counts as a separate term:
- **QSZ-92G** (row 17021, `bUseManualCurveEffect` true): three yaw curves picked with odds 0.3/0.4/0.3, amplitude ranges `[0.18, 0.27]` and `[-0.27, -0.18]`, and a pitch curve with amplitude `[0.35, 0.55]`.
- **ASh-12** (11121): random yaw curves and shake bands of both signs.

Every automatic weapon has random camera shake. Only two weapons have a recoil random range with no shake at all (amplitudes 0, curves off): **Desert Eagle** (17041, H `[-1, 1]` on a 0 pattern) and **.357 Revolver** (H `[0, 1]` on a −2.5 pattern, V `[0, 1]`).

So the Desert Eagle was the only clean check. It showed a fixed leftward offset of the same size every time, and no variation. That points away from a fresh uniform draw per shot.

Candidates for the leftward push:
1. **A seeded draw.** The draw comes from a generator that restarts each trigger pull, so the first shot always gets the same value. Inferred; the deciding code is native.
2. **Gun kick 103** (`gunkick_single`, a vector curve of roll, pitch and yaw): yaw dips to −0.026 and recovers, times `RotationAmplitude` 0.4. That is leftward but about 100× smaller than a recoil unit.

**Data exhausted:** `BP_CameraModifier_WeaponRecoil` is an empty Blueprint over the native `GPCameraModifier_WeaponRecoil`, and no Lua script reads the ranges or seeds recoil.

**The .357 and the Desert Eagle share every other shot input:** gun kick 103, gun sway 8007, no firing animation, no fire shaker, no additive animations and no camera shake. They differ only in the recoil row.

**Next check (.357 Revolver):**
- If its pairs vary sideways by up to a unit (−2.5 to −1.5), or vertically, the range is a fresh draw, and the Desert Eagle's offset needs another explanation.
- If every pair is the same, the range is a fixed draw per shot. The mean drift then stays the best estimate of an unknown fixed value, and the multiplier should go: there is no noise to multiply.

**.357 result (2026-12-20, user):** its paired shots varied both sideways and vertically. With every other shot input shared with the Desert Eagle, the recoil range is a fresh draw on each shot.
- **The model stands:** mean drift plus the multiplier, and `[0, 1]` ranges count.
- **Desert Eagle, explained 2026-12-26:** the fixed leftward offset is the gun model's firing animation, not recoil ([recordings](#desert-eagle-recordings-2026-12-26)).

### Desert Eagle recordings (2026-12-26)

**Setup (user recordings):** firing range, ADS, single shots about 2 to 4 s apart, 60 FPS, 1920x1080. One clip with iron sights, one with VMX, 7 shots each. Operations, client 1.103.37119.28 (hotfix version read from the install afterwards), no other attachments, no calibration. The wall was tracked in five patches (sideways, vertical, roll and zoom fitted together); the gun by the VMX dot.

| | Measured | Reading |
|---|---|---|
| VMX dot against the screen centre | always up and left: about 39 px left and 140 px up when it reappears (about 0.15 s), 14 to 17 px left near 0.25 s, back to 0 px by about 0.47 s; same path on the 6 shots tracked to the end (the user left ADS after the 7th) | the gun model swings left and returns |
| Camera during the shot | the view dips 28 to 35 px and rolls 1.93 to 2.05 degrees on all 14 shots | a fixed animation, not a random draw |
| Camera about 0.43 s after the shot | sideways 0.8 px left on average (SD 2.5; 9 left, 5 right); vertical 0.4 px up (SD 2.7) | no fixed sideways turn: within 1.3 standard errors of 0 |
| Camera with no shot, same time span | 5.3 px sideways, 3.8 px vertical RMS | sway hides anything smaller |

- **Ruled out:** a fixed or seeded sideways draw as the cause of the visible offset.
- **Not decided:** whether the row's ±1 is drawn. Even the 3-unit climb does not stand out from sway 0.43 s after the shot, so a ±1 draw would not either. That also explains why no variation was seen (inferred).
- **Likely source (2026-12-26):** a baked first-person clip, `Models/Weapons/Guns/PT/Deagle/1P/PT_M_Deagle_1P_AimFire` (0.58 s, played by `PT_M_Deagle_AimFire_Montage`), outside the kick tables. Inferred from its name and length: it is ACL-compressed, and our exporter cannot read its motion. `FiringAnimId` 0 therefore means no row in the kick table, not a still gun. Gun kick 103 (yaw −0.026 times 0.4) is far too small for this movement.
- **Score:** unchanged.

## Per-shot ranges

`*RandomRecoils` holds per-shot ranges in two layouts: `RandomValues` (`{MinValue, MaxValue}`) and `RandomValuesStr_Min/_Max`. They agree in the 6 sections where both are filled.
- Every list has exactly one entry. It equals the section range in 1,069 axis-sections and differs in 37, narrower or wider: ±0.1 against ±0.2 on automatic rows, and ±2 or ±6 on single-fire marksman rows.
- **Rule (inferred, 2026-12-20, user's choice):** a per-shot entry replaces the section range for its shot. That is what a per-shot override field filled by the editor with a copy of the default looks like. If entries were added on top, the copies would double the noise on almost every weapon.
- `tools/import_client_rows.py` stores a list (`*RandomPerShot`, `[lows, highs]`) only where it differs from the range. `fold_random_drift` and `randomMultipliers` read shot i's range from it.
- **Effect:**
  - automatic rows: the multiplier moves by 0.2% or less (one shot of 20);
  - single-fire marksman rows: up to +150% on the horizontal multiplier (one-shot scoring, and the entry is that shot);
  - the drift follows the list's mean (SVD shot 1: centred ±2 instead of `[-1, 0]`).
