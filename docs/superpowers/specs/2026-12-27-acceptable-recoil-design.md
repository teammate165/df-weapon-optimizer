# How much recoil is acceptable (design, 2026-12-27)

Status: approved by the user, 2026-12-27.

## Why

The [Quick build](../../optimization/category_rules.md#quick-build-2026-12-26) trades at most 2% felt recoil for faster aim, because 2% cannot be felt. This study asks how far that trade can go before recoil gets in the way.

**The test of "too much" (user, 2026-12-27):** "too much recoil just forces me to be more aware of my reticle movement instead of focusing on the enemy's movement".

## Goals

- One recoil level, on the absolute [perceived recoil score](../../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21) (100 × S, before dividing by the weapon's own stock), up to which the player can keep watching the enemy.
- What that level buys: ADS time, sprint-to-fire and ADS movement speed against today's Quick build.
- Whether that level holds across weapon archetypes.

**Not in this study:** changing the site, new recoil weights, and snappiness stats beyond the three below.
**It fails if** the level only describes one gun, or comes from firing at a wall.

## Approaches

| | Trade-off |
|---|---|
| **A. One fixed level (chosen by the user)** | Smooth guns get much faster; guns that cannot get under it keep the 2% rule |
| B. A larger percentage over each gun's steadiest build | Simplest, but wastes room on smooth guns and may push rough ones past the limit |
| C. An exchange rate of recoil for ADS speed | Never a poor trade, but can pass the point where the reticle is noticed |

## The guns

One stock full-auto gun per archetype, so the level is tested on different kinds of recoil and not only on different guns. RPM is from the [base recoil table](../../research/2026-12-24-weapon-base-perceived-recoil.md); the scores were solved again under `perceived-v6` ([sideways kick counts double](../../optimization/recoil_generator.md#horizontal-kick-test-2026-12-27)), Operations, all certified.

| Archetype | Gun | RPM | Largest part of its stock recoil | Steadiest score (stock AKM = 100) |
|---|---|---:|---|---:|
| Smooth assault rifle | M4A1 | 800 | pattern and shake about even | 2.1 |
| Slow and hard-hitting (assault and battle rifles) | AKM | 600 | pattern, then shake | 10.0 |
| Kick-heavy SMG | MP5 | 820 | kick, then shake | 6.9 |
| Very fast SMG | Vector | 1091 | kick and shake about even | 6.9 |
| Light machine gun | M249 | 858 | pattern | 4.4 |
| Full-auto marksman rifle | M14 | 727 | pattern, then shake | 11.3 |

SCAR-H and ASh-12 were separate at first and are merged into the AKM's archetype (user, 2026-12-27). SCAR-H was split off for its camera shake, which good parts remove: 0.4 points at its steadiest, against the AKM's 0.5. ASh-12 keeps one real difference, by far the largest [random sideways recoil](../../optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24), so it is a follow-up check if the AKM's level is in doubt.

## Step 1: what recoil buys (no game needed)

**Done 2026-12-27:** [tables](../../research/2026-12-27-acceptable-recoil.md).

- All six guns, Operations, their stock fire rate, no budget, the default sway limits.
- For recoil levels evenly spaced in felt recoil (square root of the score), from the steadiest build to the stock gun: the fastest build by the measure [below](#snappiness-ads-time-sprint-to-fire-and-ads-movement-speed). Each is labeled *certified* or *Best found*. The levels are the same absolute scores on every gun.
- Result: a table per gun of recoil against ADS time, sprint-to-fire and ADS movement speed, and where more recoil stops buying speed.
- It reuses the Quick search, which already takes a recoil cap (`recoil_max`).

## Step 2: the recoil ladder in game

- **First the M4A1:** five builds, evenly spaced in felt recoil. Same sight and fire rate; ADS time, sprint-to-fire, ADS movement speed and both sways as close as the parts allow. The mix of pattern, shake and kick stays as even as possible. Leftover differences are listed.
- **As built (2026-12-27):** felt levels 25, 32.5, 40, 47.5 and 53% of a stock AKM. Steadier was left out because it cannot match the others' ADS time and sway, looser because it buys almost no speed. All five carry the Holographic Sight, the PEQ-2 laser (user: it gives tactical aiming, which is meta) and the Advanced Multi-Caliber Suppressor (equal muzzle flash; a tall sight housing already hides most of it, user). ADS 329 to 331 ms, sprint-to-fire 211 to 218 ms, movement 1.99 to 2.01 m/s. Left over: the 53% build gets more than half of its score from camera shake (15.7 of 28.3) and sways slightly more (0.68 against 0.62 to 0.64); muzzle velocity 774 to 823 m/s. Files: `.scratch/acceptable-recoil/ladder/` (`key.json`: do not open before the ratings).
- **Then the other five guns:** two builds each, one just below and one just above the M4A1's level. A gun that cannot get below the level gets its steadiest build only. That is at most 10 more builds, and can be spread over several sessions.
- **As built, AKM and MP5 (2026-12-27):** two builds each, same sight, suppressor and laser as the M4A1's, 1.5x zoom. AKM 34.9% and 40.2% (its steadiest matching build is above the 32.5% wanted), ADS 415 / 417 ms; MP5 32.5% and 39.8%, ADS 280 / 279 ms. The AKM pair is only 5 points apart, so a tie there says little. Key: `.scratch/acceptable-recoil/ladder/key2.json`, not to be opened before the ratings.
- **Order:** shuffled letters, scores in a key opened after the ratings. Part names can still give a build away, so this is not fully blind.
- **Firing:** at a moving target, then switching between targets while firing. No still-target rating.
- **Question per build:** "Did you have to think about your reticle?" No / sometimes / yes.
- **Level:** the highest M4A1 build rated "no" with no steadier build rated worse. If the ratings are out of order, repeat the builds around the change before setting anything.
- **If archetypes disagree:** look for a measurable cause they share (fire rate, or the share of kick or shake) and let the level follow that. No level per gun or per class name.

## Snappiness: ADS time, sprint-to-fire and ADS movement speed

- **ADS time and ADS movement speed** do not trade against each other (user, 2026-12-27). The part data agrees: stats within a family move the same benefit way in 95 to 100% of the changes that move both ([evidence](../../mechanics/minor_stat_relationships.md#strongest-pairs-from-single-changes)).
- **Sprint-to-fire is counted** (user's [in-game test](../../research/2026-12-27-sprint-to-fire.md), 2026-12-27: 94 ms is obvious when looked for). In this study, half of the measure is ADS time plus sprint-to-fire in milliseconds, and the other half ADS movement speed. It saves nothing at today's 2% cap and at most 16 ms at twice the felt recoil, so the site's `aimPace` stays as it is.

## Limits known now

- **Semi-auto, burst and other guns scored on their own stock's scale** have no absolute score. They keep the 2% rule.
- One player, so the level is that player's.
- A later site change would raise the Quick build's recoil cap to the level where that is more than 2%. It needs its own approval and must still certify all 69 weapons within 30 s.

## Left to the builder

The exact levels, parts and sliders. The study script and results go in `docs/research/`; the ladder's key stays in `.scratch/` until the ratings are in.
