# Per-shot random recoil (client data, 2026-12-20)

Every client recoil row (`WeaponRecoilTable`) adds a random range per shot on top of the fixed pattern, per section (`SingleOrBurstShootRecoil`, `ContinueShootRecoil`, `ContinueShootRecoilLoop`) and axis (`HorizontalRandomRecoil`, `VerticalRandomRecoil`, `MinValue`/`MaxValue`). A few rows give per-shot lists instead (`*RandomRecoils.RandomValuesStr_Min/_Max`). dfttk drops all of it. The packs now carry it (`horizontalRandom`, `verticalRandom`, `*RandomPerShot` in each recoil section, `tools/import_client_rows.py`); the solver does not use it.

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
- **Scope:** the JS scorer (`tools/timed_recoil.mjs`, `tools/recoil_span.mjs`), the model export (`tools/accelerated_model.mjs`) and the Rust pattern scoring and bounds, with a proof in `pruning_proofs.md`.

Earlier recommendation: option 2, with only its mean part first (it changes only ASh-12, M16A4, QJB 201 and QCQ171 builds). Add the spread weight after an in-game check shows how the control stats scale the random part.
