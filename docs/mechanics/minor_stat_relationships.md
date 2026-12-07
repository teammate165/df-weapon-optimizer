# Minor stat relationships

Studied 2026-12-07 in Operations mode, on all 69 weapons, with the local Workshop's DFTTK attribute calculator. This is source-model evidence: none of these relationships has been checked in the Global or Garena client. For what each main stat's curves target, see [main-stat effects](dfttk_stat_effects_source.md); this page measures how the displayed minor stats actually move together across the catalog.

## Summary

- **Two camps.** Handling and hip Accuracy rise together; Stability moves against both. Control leans weakly toward Stability. Effective range and velocity sit with Control and Stability. The link comes from how parts bundle effects (a long barrel adds Control, Stability and range and costs Handling and Accuracy), not from the stat curves.
- **Each family moves as a block.** Main-stat points move every minor stat of their family together. Hold breath and hit sway move in exactly the same changes, because nothing but Stability points targets them.
- **Nothing moves alone.** Of 21 representative stats, only hip spread (8% of its moves) and magazine size (5%) ever change without another representative stat changing.
- **The main trades:** recoil against ADS time (93% of shared changes), ADS move speed against movement sway (91%), magazine size against reload (95%), hip spread against range and velocity (over 99%).
- **Sixteen displayed stats are copies or constants.** They are listed under [Fixed and derived stats](#fixed-and-derived-stats).

## Method

`python tools/stat_relationships.py collect` then `analyze` ([script](../../tools/stat_relationships.py), [collector](../../tools/stat_relationships_collect.mjs)). It takes about 2 minutes and writes `.scratch/stat-relationships/summary.json`.

- **Single changes (134,908).** For each weapon: every option of every slot reachable from stock, plus the slots that part opens, each measured against the build it was added to; then every calibration slider of that part moved to each end. Two stats are *coupled* in a change when both move, and *move together* when both get better or both get worse.
- **Random builds (27,600).** 400 per weapon, seeded per weapon: each open slot gets a random legal part 75% of the time, each slider a random position 80% of the time. Correlations are Spearman per weapon, then the median over weapons. Random builds are not good builds, so these correlations describe the catalog, not the meta.
- **Direction.** "Better" follows the [stat registry](../../builder/stat-definitions.js): lower is better for recoil, kick, times, spread and sway; higher for hold breath, ADS move speed, walk speed, range, velocity and magazine. Fire rate and UI scaling are neutral.

## Stats by family

Range is the median, over weapons, of the lowest and highest random-build value relative to stock.

| Family | Stat | What moves it | Changes on | Range vs stock |
|---|---|---|---|---|
| Control | Vertical / horizontal recoil (20-shot span, auto and single ×) | Control points; Sandstorm/Bastion-type muzzles on one axis; weight and position sliders | 68 / 62 of 69 | 0.40–1.15× / 0.43–1.17× |
| Control | Random and spring kick intensity; Gun Stability × is their mean | Control points; some barrels and stocks directly; barrel-weight and stock-pad sliders | 68 | 0.57–1.15× |
| Control | Kick sizes (4) and Gun Stability RMS (H, V) | Kick intensity × gun-kick axis × the firing-kick profile; needs firing-kick data | 59–60 of 60 | 0.48–1.19× |
| Control | Gun-kick axes H / V | Only a few muzzles (0.88×), always with same-axis recoil and camera shake; never main points | 59 / 66 | 0.81–1× / 0.88–1× |
| Handling | ADS time | Handling points; direct stock and barrel effects; thickness, weight, position and length sliders | 69 | 0.56–1.97× |
| Handling | Sprint to fire | Handling points; a few direct overrides | 69 | 0.31–2.0× |
| Handling | ADS move speed | Handling points; Resonant-type stocks; thickness, barrel-weight and cheek-rest sliders | 69 | 0.50–1.59× |
| Handling | Tactical and empty reload | Magazines only; not Handling points | 60 | 1–1.15× |
| Handling | Walk speed | Movement-profile swaps on a few barrels | 9 | 1–1.15× |
| Stability | Breath sway | Stability points; grip-weight and cheek-rest sliders; bipod (tactical) | 69 | 0.25–1.45× |
| Stability | Hold breath, held recoil, hit sway | Stability points only | 69 | 0.74–2.5×, 0.8–1×, 0.3–2.07× |
| Stability | Movement sway | Stability points; the thickness slider (most of its moves) | 69 | 0.27–1.48× |
| Stability | Camera stability | Stability points; Bastion/Sandstorm-type muzzles on one axis | 69 | 0.10–1.23× |
| Accuracy | Hip spread | Accuracy points; a few barrels swap the spread profile | 69 | 0.51–1.43× |
| Weapon | Effective range, muzzle velocity | Barrels, some muzzles, the barrel-length slider (velocity) | 67, 69 | 1–1.54×, 0.91–1.66× |
| Weapon | Magazine, fire rate | Magazines; rare barrel and receiver swaps (fire rate is neutral) | 61, 58 | 1–2×, 0.87–1× |

## Fixed and derived stats

Exact relationships hold in every build of a weapon (stock plus all random builds).

| Stat | Equals | Weapons |
|---|---|---|
| Normal / held / unstable breath sway | Breath sway × 1 / × 0.15 / × 2 | 69 |
| Idle spread, moving spread | Hip spread × 1, × 1.25 | 69 |
| Maximum spread legend | Maximum hip spread × 1 | 69 |
| Maximum hip spread | Hip spread × a per-weapon ratio (about 2.5–3.2) | 61 |
| Spring kick intensity | Random kick intensity, except parts with unequal multipliers (e.g. G3 barrel `13020000512`) | 63 of 68 |
| Gun Stability × | Mean of random and spring intensity | 68 |
| Vertical spring kick size | Vertical random kick size × a per-weapon ratio | 54 of 60 |
| Empty reload | Tactical reload × a per-weapon ratio | 43 of 60 |
| 20-shot recoil span | Auto multiplier × the weapon's pattern size (proportional or affine) | 57 of 68 |
| Single recoil | Auto recoil, where no single/burst-specific effect exists | 18 of 68 |

Never change: sprint speed, source equip and holster times, UI scaling ([spread UI factor](dfttk_stat_effects_source.md)). Almost never: ADS spread (3 weapons), maximum ADS spread (1), walk speed (9 weapons, 9 of 134,908 changes).

## Correlated families

Main-stat points across random builds (Spearman, median over weapons):

| | Control | Handling | Stability | Accuracy |
|---|---|---|---|---|
| Control | | −0.26 | +0.16 | −0.19 |
| Handling | −0.26 | | −0.37 | +0.44 |
| Stability | +0.16 | −0.37 | | −0.36 |
| Accuracy | −0.19 | +0.44 | −0.36 | |

Effective range correlates +0.44 with Control, +0.32 with Stability, −0.37 with Handling and −0.43 with Accuracy; velocity is similar (+0.39, +0.28, −0.32, −0.39). Within a family the main score tracks its own minor stats at |ρ| 0.67 to 1.00. Control vs kick (−0.67 to −0.74) is weaker than Control vs recoil (−0.76 to −0.80) because kick also has direct effects.

## Strongest pairs from single changes

Shared = single changes that moved both. Percentages are of shared changes.

| Move together | Same way | Shared |
|---|---|---|
| Recoil ↔ kick intensity | 100% | 19,041 |
| Kick size ↔ camera stability | 72% | 14,899 |
| Sprint to fire ↔ hip spread | 83% | 12,690 |
| ADS time ↔ hip spread | 84% | 13,349 |
| ADS move speed ↔ hip spread | 83% | 12,697 |
| Kick ↔ hold breath, hit sway | 64% | 12,427 |
| Range / velocity ↔ horizontal Gun Stability RMS | 100% | 2,739 |

| Trade off | Opposite | Shared |
|---|---|---|
| Vertical recoil ↔ ADS time | 93% | 39,829 |
| Horizontal recoil ↔ ADS time | 92% | 37,644 |
| ADS move speed ↔ movement sway | 91% | 38,830 |
| Magazine ↔ reload | 95% | 97 |
| Hip spread ↔ range / velocity | over 99% | 2,077 |
| Kick ↔ ADS move speed | 87% | 12,233 |
| Kick ↔ ADS time / sprint to fire | 81% | 14,839 / 11,787 |
| Sprint to fire ↔ camera stability | 71% | 13,922 |

Within families every pair moves the same benefit way in 95–100% of shared changes. The most mixed cross-family pair is recoil with breath sway (about 50%): grip weight lowers recoil and raises breath sway, while Control and Stability points often rise together.

## Calibration sliders

Each slider type is a fixed trade. Better or worse means at the "+" end in at least 80% of the moves where the stat changes; the "−" end reverses each row.

| Slider | Moves | Better at "+" | Worse at "+" |
|---|---|---|---|
| Thickness | 28,560 | Movement sway | ADS move speed (sometimes ADS time) |
| Weight | 16,962 | Recoil (H and V) | ADS time; breath sway on grips; ADS move speed on barrels |
| Position | 11,896 | Recoil, in 86% | ADS time, in 82%; kick depends on the part |
| Length | 362 | Velocity | ADS time |
| Cheek rest | 278 | Breath sway | ADS move speed |
| Stock pad | 182 | Kick or ADS time, depending on the part | |

## Independence

Share of single changes moving a stat that leave every other family unchanged: sprint to fire 35%, ADS time and ADS move speed 20%, kick intensity 16%, kick size 15%, held recoil 9%, recoil 8%, hip spread 8%, hold breath and hit sway 8%, breath sway 7%, camera stability 6%, magazine 5%, movement sway 3%, reload 2%, gun-kick axes, range, velocity and fire rate 0%.
