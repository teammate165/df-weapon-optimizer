# Weapon base perceived recoil (2026-12-24)

> **Scored under `perceived-v3`.** `perceived-v4` (later on 2026-12-24) adds a [steeper kick above 0.5](../optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24) (removed again in `perceived-v5`, 2026-12-26), a penalty for firing faster and [recovery between shots](../optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24), so scores and ranks differ (the stock AKM scored 123.8 under v4, not 100). Rerun the script for current numbers.

How much recoil each weapon has before any tuning, by the Lowest Recoil [perceived recoil score](../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21).
Covers 68 stock weapons (the Compound Bow is left out) and versions with weapon-specific parts that change fire rate, fire mode or
firing schedule, in all three modes. These are model scores: the 60/25/15 weights and component scales still need client validation
([TODO](../../TODO.md)). The best build of each entry is in the [recoil ceiling](2026-12-24-weapon-recoil-ceiling.md).

## Summary

- **Lowest full-auto stock weapons:** SG552 (15.0), SMG-45 (16.0), AUG (21.3). **Highest:** MK47 (326.4), M250 (230.4), M249 (175.8).
- **Lowest full-auto entry overall:** SG552 in Operations and Detonation; MK4 with the Deep Space Chrome Barrel in Warfare (14.5).
- **Largest rise, full-auto:** QJB201 with only the Rapid Gas Block (144.7 to 304.8 in Operations, 145.3 to 424.4 in Warfare): it
  crosses the horizontal-speed tier from 6x to 10x.
- **Warfare:** stock scores equal Operations, except the QJB201 (145.3). Parts often help less there: the QCQ171 Stable Bolt scores
  42.8 (Operations 23.8) and the CI-19 Stable Gas Block 54.2 (24.8).
- **Legacy kits are listed apart:** the HVK Weasel, Chainsaw, Windrage Feed and Binary Trigger kits are
  [gone from the game](../mechanics/catalog_sync_and_prices.md#2026-12-15-legacy-attachments-local-overlay).

## Method

- **Score:** 100 x S, before the app divides by the weapon's own stock value (which makes every stock weapon 100 there).
  The stock AKM is 100; lower is less recoil. Pattern, shake and kick are the weighted terms and add up to the score.
- **Settings:** default weights (pattern 60, camera shake 25, kick 15), no calibration.
- **Data:** game client 1.103.37119.20, code at commit `0d95342`.
- **Entries with parts (bold):** every compatible set of timing parts, and the parts' other stat effects count. The Silent
  Suppressor (50 weapons) is excluded, and in Warfare the Resonant Sniper Rifle Suppressor (12 weapons), which changes fire rate only
  there. Two parts are shared within a family: the G3 Platform Marksman Barrel Combo (G3, PTR-32, SR9, PSG-1) and the PSG-1 Precision
  Trigger (SR9, PSG-1).
- **Fire mode:** each entry is scored in its own fire mode, so a part that adds full-auto moves the weapon to the full-auto table.
  The app instead keeps the stock weapon's protocol for the whole search.

## Reading the tables

- **Full-auto** entries are comparable with each other: all use the 20-shot pattern on the stock AKM's scale.
- **Single-shot and burst:** do not rank these against full-auto, or by pattern against each other. The model has no common pattern scale
  here, so every stock weapon's pattern is 60 and a version's pattern is relative to its stock weapon. The AS Val burst entry has no
  burst stock weapon to compare with, so its pattern is also 60. Fire rate itself does not affect these scores.

## Operations

### Full-auto

| # | Weapon | RPM | Score | Pattern | Shake | Kick |
|---:|---|---:|---:|---:|---:|---:|
| 1 | SG552 Assault Rifle | 906 | 15.0 | 2.6 | 3.3 | 9.1 |
| 2 | SMG-45 Submachine Gun | 605 | 16.0 | 9.6 | 3.0 | 3.4 |
| 3 | **G3 Battle Rifle + G3 Platform Marksman Barrel Combo** | 463 | 19.0 | 7.7 | 5.6 | 5.6 |
| 4 | **MK4 Submachine Gun + MK4 Deep Space Chrome Barrel** | 872 | 19.5 | 5.4 | 7.6 | 6.5 |
| 5 | **PTR-32 Assault Rifle + G3 Platform Marksman Barrel Combo** | 550 | 20.4 | 8.0 | 3.8 | 8.7 |
| 6 | AUG Assault Rifle | 679 | 21.3 | 6.4 | 9.6 | 5.2 |
| 7 | **QCQ171 Submachine Gun + QCQ171 Newtype Stable Bolt** | 694 | 23.8 | 19.6 | 1.8 | 2.4 |
| 8 | **CI-19 Assault Rifle + CI-19 Newtype Stable Gas Block** | 660 | 24.8 | 10.8 | 4.4 | 9.5 |
| 9 | **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 365 | 24.9 | 23.7 | 0.5 | 0.7 |
| 10 | **P90 Submachine Gun + P90 Longbow Stainless Steel Barrel** | 785 | 26.2 | 17.2 | 5.9 | 3.1 |
| 11 | CAR-15 Assault Rifle | 632 | 27.1 | 8.6 | 13.7 | 4.9 |
| 12 | MP7 Submachine Gun | 950 | 28.5 | 8.1 | 13.9 | 6.4 |
| 13 | P90 Submachine Gun | 898 | 30.0 | 12.6 | 13.9 | 3.5 |
| 14 | K437 Assault Rifle | 780 | 30.5 | 12.5 | 10.7 | 7.3 |
| 15 | **MCX LT Assault Rifle + MCX LT Fierce Barrel + SUR Heat Shield** | 870 | 31.2 | 10.5 | 14.8 | 6.0 |
| 16 | SR-3M Compact Assault Rifle | 747 | 32.6 | 8.3 | 17.2 | 7.1 |
| 17 | AN-94 Assault Rifle | 600 | 35.0 | 13.3 | 9.6 | 12.0 |
| 18 | **ASh-12 Battle Rifle + ASh-12 Tomahawk Heavy Barrel** | 400 | 36.7 | 10.8 | 15.1 | 10.8 |
| 19 | MCX LT Assault Rifle | 840 | 37.0 | 16.2 | 13.7 | 7.1 |
| 20 | MP5 Submachine Gun | 820 | 37.3 | 3.5 | 13.9 | 19.9 |
| 21 | K416 Assault Rifle | 880 | 37.6 | 14.4 | 13.7 | 9.6 |
| 22 | UZI Submachine Gun | 780 | 39.3 | 3.7 | 15.7 | 19.9 |
| 23 | VSS Marksman Rifle | 480 | 42.2 | 24.5 | 7.5 | 10.1 |
| 24 | Vityaz Submachine Gun | 700 | 42.8 | 13.1 | 15.7 | 14.0 |
| 25 | G3 Battle Rifle | 533 | 43.4 | 10.6 | 25.0 | 7.8 |
| 26 | Bizon Submachine Gun | 659 | 43.6 | 10.2 | 15.7 | 17.8 |
| 27 | G18 | 1172 | 43.8 | 11.9 | 9.3 | 22.6 |
| 28 | Vector Submachine Gun | 1091 | 43.9 | 17.7 | 13.9 | 12.3 |
| 29 | M4A1 Assault Rifle | 800 | 46.3 | 22.4 | 16.8 | 7.1 |
| 30 | SCAR-H Battle Rifle | 585 | 46.8 | 11.9 | 25.0 | 9.9 |
| 31 | AKS-74 Assault Rifle | 533 | 47.2 | 11.3 | 25.0 | 11.0 |
| 32 | QCQ171 Submachine Gun | 763 | 47.3 | 36.9 | 6.2 | 4.1 |
| 33 | AR-57 Assault Rifle | 900 | 48.7 | 28.2 | 13.9 | 6.6 |
| 34 | AK-12 Assault Rifle | 735 | 51.7 | 36.9 | 3.0 | 11.8 |
| 35 | Thompson Submachine Gun | 900 | 53.6 | 34.5 | 15.7 | 3.4 |
| 36 | PTR-32 Assault Rifle | 632 | 54.2 | 25.4 | 16.8 | 12.0 |
| 37 | M7 Battle Rifle | 649 | 58.1 | 19.4 | 25.0 | 13.6 |
| 38 | CI-19 Assault Rifle | 706 | 60.2 | 34.0 | 8.7 | 17.6 |
| 39 | **CI-19 Assault Rifle + CI-19 Newtype Rapid Gas Block** | 759 | 60.2 | 34.0 | 8.7 | 17.6 |
| 40 | **M700 Sniper Rifle + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 420 | 60.3 | 57.9 | 1.7 | 0.7 |
| 41 | KC-17 Assault Rifle | 740 | 61.9 | 40.7 | 10.7 | 10.5 |
| 42 | **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 494 | 62.7 | 57.9 | 4.1 | 0.7 |
| 43 | MDR Assault Rifle | 650 | 65.1 | 28.7 | 25.0 | 11.4 |
| 44 | PKM General Machine Gun | 669 | 69.1 | 50.0 | 3.0 | 16.1 |
| 45 | **QCQ171 Submachine Gun + QCQ171 Newtype Rapid Bolt** | 848 | 94.4 | 78.7 | 8.3 | 7.4 |
| 46 | ASh-12 Battle Rifle | 500 | 97.7 | 29.4 | 35.7 | 32.6 |
| 47 | AKM Assault Rifle | 600 | 100.0 | 60.0 | 25.0 | 15.0 |
| 48 | QBZ95-1 Assault Rifle | 679 | 101.7 | 86.5 | 8.7 | 6.4 |
| 49 | M14 Marksman Rifle | 727 | 109.6 | 73.1 | 25.0 | 11.4 |
| 50 | AS Val Assault Rifle | 972 | 113.7 | 90.2 | 13.7 | 9.9 |
| 51 | RM277 Assault Rifle | 550 | 114.2 | 93.8 | 9.6 | 10.8 |
| 52 | **S12K Shotgun + S12K Breakthrough Long Barrel Combo + S12K Bump Stock** | 261 | 138.8 | 47.4 | 7.9 | 83.4 |
| 53 | **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel + SVCH Chrome-Plated Burst Bolt** | 600 * | 140.5 | 121.4 | 6.0 | 13.2 |
| 54 | **QJB201 Light Machine Gun + QJB201 Newtype Stable Gas Block** | 714 | 142.0 | 135.6 | 2.7 | 3.6 |
| 55 | QJB201 Light Machine Gun | 785 | 144.7 | 135.6 | 3.9 | 5.1 |
| 56 | **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel** | 600 | 150.9 | 131.3 | 6.0 | 13.6 |
| 57 | **M250 General Machine Gun + HVK Monolith Magazine** | 550 * | 168.8 | 153.3 | 1.2 | 14.3 |
| 58 | M249 Light Machine Gun | 858 | 175.8 | 147.3 | 13.7 | 14.8 |
| 59 | **S12K Shotgun + S12K Bump Stock** | 300 | 180.1 | 61.9 | 25.0 | 93.3 |
| 60 | M250 General Machine Gun | 550 | 230.4 | 211.2 | 3.0 | 16.2 |
| 61 | **QJB201 Light Machine Gun + QJB201 Newtype Rapid Gas Block** | 873 | 304.8 | 295.8 | 3.9 | 5.1 |
| 62 | MK47 Assault Rifle | 625 | 326.4 | 289.1 | 25.0 | 12.3 |

### Single-shot and burst

| Weapon | RPM | Score | Pattern | Shake | Kick |
|---|---:|---:|---:|---:|---:|
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo** § | 227 | 36.9 | 30.7 | 5.6 | 0.6 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo** | 261 | 39.2 | 30.7 | 3.2 | 5.3 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel** † | 42 | 43.2 | 41.9 | 0.6 | 0.7 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** | 300 | 45.6 | 30.7 | 9.6 | 5.3 |
| **R93 Sniper Rifle + R93 Fission Long Barrel** † | 48 | 46.3 | 41.9 | 3.6 | 0.7 |
| **AWM Sniper Rifle + AWM Skyline Long Barrel** † | 31 | 46.3 | 41.9 | 3.6 | 0.7 |
| **SV-98 Sniper Rifle + SV-98 Sublime Ultra-Long Barrel** † | 39 | 46.3 | 41.9 | 3.6 | 0.7 |
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** § | 261 | 48.3 | 30.7 | 17.0 | 0.6 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System** † | 116 | 49.7 | 48.9 | 0.1 | 0.7 |
| M700 Sniper Rifle † | 48 | 62.1 | 60.0 | 1.4 | 0.7 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel** † | 56 | 62.2 | 60.0 | 1.5 | 0.7 |
| SV-98 Sniper Rifle † | 44 | 69.3 | 60.0 | 8.6 | 0.7 |
| R93 Sniper Rifle † | 56 | 69.3 | 60.0 | 8.6 | 0.7 |
| AWM Sniper Rifle † | 35 | 69.3 | 60.0 | 8.6 | 0.7 |
| **SV-98 Sniper Rifle + SV-98 Agile Short Barrel** † | 52 | 70.3 | 60.0 | 9.6 | 0.7 |
| **R93 Sniper Rifle + R93 Lightweight Short Barrel** † | 65 | 70.3 | 60.0 | 9.6 | 0.7 |
| **AS Val Assault Rifle + AS Val Assassin Premium Barrel** (burst) | 600 | 71.3 | 60.0 | 3.1 | 8.2 |
| M1911 | 373 | 71.6 | 60.0 | 1.1 | 10.5 |
| **M1911 + M1911 Nighthawk Tactical Hammer** | 392 | 71.7 | 60.0 | 1.3 | 10.5 |
| M870 Shotgun † | 74 | 77.9 | 60.0 | 17.2 | 0.7 |
| QSZ-92G † | 375 | 77.9 | 60.0 | 17.2 | 0.7 |
| **M700 Sniper Rifle + HVK Whirlwind Frame System** † | 133 | 78.4 | 77.1 | 0.6 | 0.7 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System** † | 157 | 78.9 | 77.1 | 1.1 | 0.7 |
| G17 | 462 | 79.7 | 60.0 | 9.3 | 10.5 |
| M16A4 Assault Rifle (burst) | 600 | 80.7 | 60.0 | 13.7 | 7.0 |
| Mini-14 Marksman Rifle | 590 | 80.8 | 60.0 | 17.2 | 3.6 |
| MK4 Submachine Gun (burst) | 872 | 81.1 | 60.0 | 13.9 | 7.1 |
| PSG-1 Marksman Rifle | 300 | 81.4 | 60.0 | 14.1 | 7.3 |
| **PSG-1 Marksman Rifle + PSG-1 Precision Trigger** | 353 | 83.6 | 60.0 | 16.3 | 7.3 |
| M82 Sniper Rifle | 100 | 83.7 | 60.0 | 12.4 | 11.3 |
| SKS Marksman Rifle | 510 | 84.1 | 60.0 | 17.2 | 6.9 |
| .357 Revolver † § | 182 | 85.7 | 60.0 | 25.0 | 0.7 |
| Desert Eagle † § | 207 | 85.7 | 60.0 | 25.0 | 0.7 |
| SR9 Marksman Rifle § | 261 | 85.8 | 60.0 | 25.0 | 0.8 |
| SVD Sniper Rifle | 300 | 86.9 | 60.0 | 14.1 | 12.8 |
| SVCH Marksman Rifle | 600 | 88.6 | 60.0 | 14.1 | 14.5 |
| **SR9 Marksman Rifle + PSG-1 Precision Trigger** § | 307 | 89.7 | 60.0 | 28.9 | 0.8 |
| 93R (burst) | 375 | 91.9 | 60.0 | 9.3 | 22.6 |
| **M1911 + M1911 Nighthawk Tactical Trigger** | 392 | 92.0 | 77.1 | 1.1 | 13.8 |
| **M1911 + M1911 Nighthawk Tactical Hammer + M1911 Nighthawk Tactical Trigger** | 414 | 92.2 | 77.1 | 1.3 | 13.8 |
| SR-25 Marksman Rifle | 364 | 96.3 | 60.0 | 25.0 | 11.3 |
| **SR-25 Marksman Rifle + SR-25 Instant Short Barrel** | 448 | 96.3 | 60.0 | 25.0 | 11.3 |
| **Lever-Action Rifle + LA Rifle Hummingbird Lever** | 200 | 105.6 | 60.0 | 25.0 | 20.6 |
| FS-12 Shotgun | 300 | 127.2 | 60.0 | 25.0 | 42.2 |
| **S12K Shotgun + S12K Breakthrough Long Barrel Combo** | 261 | 142.1 | 45.2 | 7.9 | 89.0 |
| M1014 Shotgun | 261 | 176.7 | 60.0 | 25.0 | 91.7 |
| S12K Shotgun | 300 | 184.1 | 60.0 | 25.0 | 99.1 |
| **SR-25 Marksman Rifle + HVK Binary Trigger Stock Kit** | 414 | 206.8 | 183.3 | 13.6 | 10.0 |
| **SR-25 Marksman Rifle + SR-25 Instant Short Barrel + HVK Binary Trigger Stock Kit** | 526 | 206.8 | 183.3 | 13.6 | 10.0 |
| 725 Double-Barrel Shotgun | 375 | 285.7 | 60.0 | 17.2 | 208.5 |
| Lever-Action Rifle | 100 | 410.2 | 60.0 | 25.0 | 325.2 |
| **Lever-Action Rifle + LA Rifle Rhino Lever** | 75 | 410.2 | 60.0 | 25.0 | 325.2 |

### Legacy (full-auto)

| # | Weapon | RPM | Score | Pattern | Shake | Kick |
|---:|---|---:|---:|---:|---:|---:|
| 1 | **93R + HVK Weasel SMG Kit** | 671 | 9.4 | 3.0 | 1.6 | 4.8 |
| 2 | **M249 Light Machine Gun + HVK Chainsaw Kit** | 944 | 21.2 | 5.2 | 1.2 | 14.8 |
| 3 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit** | 785 * | 44.1 | 39.9 | 1.6 | 2.6 |
| 4 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Rapid Gas Block** | 873 * | 44.1 | 39.9 | 1.6 | 2.6 |
| 5 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Stable Gas Block** | 714 * | 71.7 | 68.7 | 1.2 | 1.8 |
| 6 | **ASh-12 Battle Rifle + HVK Binary Trigger Kit** | 400 | 85.9 | 21.3 | 35.7 | 28.8 |

## Detonation

Same as Operations, except (score in Detonation, Operations in brackets):

| Entry | Score |
|---|---:|
| PSG-1 + PSG-1 Precision Trigger | 86.0 (83.6) |
| PSG-1 + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger | 51.2 (45.6) |
| SR9 + PSG-1 Precision Trigger | 93.9 (89.7) |
| SR9 + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger | 58.2 (48.3) |
| 93R + HVK Weasel SMG Kit (legacy) | 21.6 (9.4) |
| M249 + HVK Chainsaw Kit (legacy) | not available |

## Warfare

### Full-auto

| # | Weapon | RPM | Score | Pattern | Shake | Kick |
|---:|---|---:|---:|---:|---:|---:|
| 1 | **MK4 Submachine Gun + MK4 Deep Space Chrome Barrel** | 872 | 14.5 | 5.0 | 3.1 | 6.3 |
| 2 | SG552 Assault Rifle | 906 | 15.0 | 2.6 | 3.3 | 9.1 |
| 3 | SMG-45 Submachine Gun | 605 | 16.0 | 9.6 | 3.0 | 3.4 |
| 4 | **G3 Battle Rifle + G3 Platform Marksman Barrel Combo** | 463 | 20.0 | 8.3 | 5.6 | 6.0 |
| 5 | AUG Assault Rifle | 679 | 21.3 | 6.4 | 9.6 | 5.2 |
| 6 | **PTR-32 Assault Rifle + G3 Platform Marksman Barrel Combo** | 550 | 21.6 | 8.6 | 3.8 | 9.2 |
| 7 | CAR-15 Assault Rifle | 632 | 27.1 | 8.6 | 13.7 | 4.9 |
| 8 | MP7 Submachine Gun | 950 | 28.5 | 8.1 | 13.9 | 6.4 |
| 9 | **P90 Submachine Gun + P90 Longbow Stainless Steel Barrel** | 785 | 29.8 | 17.2 | 9.5 | 3.1 |
| 10 | P90 Submachine Gun | 898 | 30.0 | 12.6 | 13.9 | 3.5 |
| 11 | K437 Assault Rifle | 780 | 30.5 | 12.5 | 10.7 | 7.3 |
| 12 | **MCX LT Assault Rifle + MCX LT Fierce Barrel + SUR Heat Shield** | 870 | 31.2 | 10.5 | 14.8 | 6.0 |
| 13 | SR-3M Compact Assault Rifle | 747 | 32.6 | 8.3 | 17.2 | 7.1 |
| 14 | **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 365 | 34.4 | 33.4 | 0.3 | 0.7 |
| 15 | AN-94 Assault Rifle | 600 | 35.0 | 13.3 | 9.6 | 12.0 |
| 16 | MCX LT Assault Rifle | 840 | 37.0 | 16.2 | 13.7 | 7.1 |
| 17 | MP5 Submachine Gun | 820 | 37.3 | 3.5 | 13.9 | 19.9 |
| 18 | K416 Assault Rifle | 880 | 37.6 | 14.4 | 13.7 | 9.6 |
| 19 | **ASh-12 Battle Rifle + ASh-12 Tomahawk Heavy Barrel** | 400 | 37.9 | 11.6 | 15.1 | 11.2 |
| 20 | UZI Submachine Gun | 780 | 39.3 | 3.7 | 15.7 | 19.9 |
| 21 | VSS Marksman Rifle | 480 | 42.2 | 24.5 | 7.5 | 10.1 |
| 22 | Vityaz Submachine Gun | 700 | 42.8 | 13.1 | 15.7 | 14.0 |
| 23 | **QCQ171 Submachine Gun + QCQ171 Newtype Stable Bolt** | 727 | 42.8 | 36.9 | 3.0 | 2.9 |
| 24 | G3 Battle Rifle | 533 | 43.4 | 10.6 | 25.0 | 7.8 |
| 25 | Bizon Submachine Gun | 659 | 43.6 | 10.2 | 15.7 | 17.8 |
| 26 | G18 | 1172 | 43.8 | 11.9 | 9.3 | 22.6 |
| 27 | Vector Submachine Gun | 1091 | 43.9 | 17.7 | 13.9 | 12.3 |
| 28 | M4A1 Assault Rifle | 800 | 46.3 | 22.4 | 16.8 | 7.1 |
| 29 | SCAR-H Battle Rifle | 585 | 46.8 | 11.9 | 25.0 | 9.9 |
| 30 | AKS-74 Assault Rifle | 533 | 47.2 | 11.3 | 25.0 | 11.0 |
| 31 | QCQ171 Submachine Gun | 763 | 47.3 | 36.9 | 6.2 | 4.1 |
| 32 | AR-57 Assault Rifle | 900 | 48.7 | 28.2 | 13.9 | 6.6 |
| 33 | AK-12 Assault Rifle | 735 | 51.7 | 36.9 | 3.0 | 11.8 |
| 34 | Thompson Submachine Gun | 900 | 53.6 | 34.5 | 15.7 | 3.4 |
| 35 | PTR-32 Assault Rifle | 632 | 54.2 | 25.4 | 16.8 | 12.0 |
| 36 | **CI-19 Assault Rifle + CI-19 Newtype Stable Gas Block** | 660 | 54.2 | 31.2 | 5.9 | 17.0 |
| 37 | M7 Battle Rifle | 649 | 58.1 | 19.4 | 25.0 | 13.6 |
| 38 | CI-19 Assault Rifle | 706 | 60.2 | 34.0 | 8.7 | 17.6 |
| 39 | **M700 Sniper Rifle + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 420 | 60.3 | 57.9 | 1.7 | 0.7 |
| 40 | KC-17 Assault Rifle | 740 | 61.9 | 40.7 | 10.7 | 10.5 |
| 41 | **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 494 | 62.7 | 57.9 | 4.1 | 0.7 |
| 42 | MDR Assault Rifle | 650 | 65.1 | 28.7 | 25.0 | 11.4 |
| 43 | PKM General Machine Gun | 669 | 69.1 | 50.0 | 3.0 | 16.1 |
| 44 | **CI-19 Assault Rifle + CI-19 Newtype Rapid Gas Block** | 759 | 73.2 | 34.0 | 14.0 | 25.3 |
| 45 | **QCQ171 Submachine Gun + QCQ171 Newtype Rapid Bolt** | 804 | 94.4 | 78.7 | 8.3 | 7.4 |
| 46 | ASh-12 Battle Rifle | 500 | 97.7 | 29.4 | 35.7 | 32.6 |
| 47 | AKM Assault Rifle | 600 | 100.0 | 60.0 | 25.0 | 15.0 |
| 48 | QBZ95-1 Assault Rifle | 679 | 101.7 | 86.5 | 8.7 | 6.4 |
| 49 | M14 Marksman Rifle | 727 | 109.6 | 73.1 | 25.0 | 11.4 |
| 50 | AS Val Assault Rifle | 972 | 113.7 | 90.2 | 13.7 | 9.9 |
| 51 | RM277 Assault Rifle | 550 | 114.2 | 93.8 | 9.6 | 10.8 |
| 52 | **S12K Shotgun + S12K Breakthrough Long Barrel Combo + S12K Bump Stock** | 261 | 145.1 | 51.0 | 7.9 | 86.2 |
| 53 | QJB201 Light Machine Gun | 785 | 145.3 | 135.6 | 4.5 | 5.1 |
| 54 | **QJB201 Light Machine Gun + QJB201 Newtype Stable Gas Block** | 748 | 145.3 | 135.6 | 4.5 | 5.1 |
| 55 | **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel + SVCH Chrome-Plated Burst Bolt** | 600 * | 145.6 | 126.2 | 6.0 | 13.4 |
| 56 | **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel** | 600 | 156.6 | 136.8 | 6.0 | 13.9 |
| 57 | M249 Light Machine Gun | 858 | 175.8 | 147.3 | 13.7 | 14.8 |
| 58 | **M250 General Machine Gun + HVK Monolith Magazine** | 550 * | 181.5 | 165.5 | 1.2 | 14.8 |
| 59 | M250 General Machine Gun | 550 | 230.4 | 211.2 | 3.0 | 16.2 |
| 60 | **S12K Shotgun + S12K Bump Stock** | 300 | 278.8 | 105.1 | 25.0 | 148.7 |
| 61 | MK47 Assault Rifle | 625 | 326.4 | 289.1 | 25.0 | 12.3 |
| 62 | **QJB201 Light Machine Gun + QJB201 Newtype Rapid Gas Block** | 827 | 424.4 | 414.8 | 4.5 | 5.1 |

### Single-shot and burst

| Weapon | RPM | Score | Pattern | Shake | Kick |
|---|---:|---:|---:|---:|---:|
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo** § | 227 | 39.4 | 33.2 | 5.6 | 0.6 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo** | 261 | 42.0 | 33.2 | 3.2 | 5.7 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel** † | 42 | 46.2 | 45.2 | 0.3 | 0.7 |
| **AWM Sniper Rifle + AWM Skyline Long Barrel** † | 31 | 47.9 | 45.2 | 1.9 | 0.7 |
| **SV-98 Sniper Rifle + SV-98 Sublime Ultra-Long Barrel** † | 39 | 47.9 | 45.2 | 1.9 | 0.7 |
| **R93 Sniper Rifle + R93 Fission Long Barrel** † | 48 | 47.9 | 45.2 | 1.9 | 0.7 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System** † | 116 | 53.8 | 53.0 | 0.1 | 0.7 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** | 300 | 54.0 | 33.2 | 15.2 | 5.7 |
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** § | 261 | 60.7 | 33.2 | 26.9 | 0.6 |
| M700 Sniper Rifle † | 48 | 62.1 | 60.0 | 1.4 | 0.7 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel** † | 56 | 62.2 | 60.0 | 1.5 | 0.7 |
| SV-98 Sniper Rifle † | 44 | 69.3 | 60.0 | 8.6 | 0.7 |
| R93 Sniper Rifle † | 56 | 69.3 | 60.0 | 8.6 | 0.7 |
| AWM Sniper Rifle † | 35 | 69.3 | 60.0 | 8.6 | 0.7 |
| **SV-98 Sniper Rifle + SV-98 Agile Short Barrel** † | 52 | 70.3 | 60.0 | 9.6 | 0.7 |
| **R93 Sniper Rifle + R93 Lightweight Short Barrel** † | 65 | 70.3 | 60.0 | 9.6 | 0.7 |
| M1911 | 373 | 71.6 | 60.0 | 1.1 | 10.5 |
| **M1911 + M1911 Nighthawk Tactical Hammer** | 392 | 71.7 | 60.0 | 1.3 | 10.5 |
| **AS Val Assault Rifle + AS Val Assassin Premium Barrel** (burst) | 600 | 74.5 | 60.0 | 5.8 | 8.7 |
| M870 Shotgun † | 74 | 77.9 | 60.0 | 17.2 | 0.7 |
| QSZ-92G † | 375 | 77.9 | 60.0 | 17.2 | 0.7 |
| **M700 Sniper Rifle + HVK Whirlwind Frame System** † | 133 | 78.4 | 77.1 | 0.6 | 0.7 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System** † | 157 | 78.9 | 77.1 | 1.1 | 0.7 |
| G17 | 462 | 79.7 | 60.0 | 9.3 | 10.5 |
| M16A4 Assault Rifle (burst) | 600 | 80.7 | 60.0 | 13.7 | 7.0 |
| Mini-14 Marksman Rifle | 590 | 80.8 | 60.0 | 17.2 | 3.6 |
| MK4 Submachine Gun (burst) | 872 | 81.1 | 60.0 | 13.9 | 7.1 |
| PSG-1 Marksman Rifle | 300 | 81.4 | 60.0 | 14.1 | 7.3 |
| M82 Sniper Rifle | 100 | 83.7 | 60.0 | 12.4 | 11.3 |
| SKS Marksman Rifle | 510 | 84.1 | 60.0 | 17.2 | 6.9 |
| .357 Revolver † § | 182 | 85.7 | 60.0 | 25.0 | 0.7 |
| Desert Eagle † § | 207 | 85.7 | 60.0 | 25.0 | 0.7 |
| SR9 Marksman Rifle § | 261 | 85.8 | 60.0 | 25.0 | 0.8 |
| **PSG-1 Marksman Rifle + PSG-1 Precision Trigger** | 353 | 86.0 | 60.0 | 18.6 | 7.3 |
| SVD Sniper Rifle | 300 | 86.9 | 60.0 | 14.1 | 12.8 |
| SVCH Marksman Rifle | 600 | 88.6 | 60.0 | 14.1 | 14.5 |
| 93R (burst) | 375 | 91.9 | 60.0 | 9.3 | 22.6 |
| **M1911 + M1911 Nighthawk Tactical Trigger** | 392 | 92.0 | 77.1 | 1.1 | 13.8 |
| **M1911 + M1911 Nighthawk Tactical Hammer + M1911 Nighthawk Tactical Trigger** | 414 | 92.2 | 77.1 | 1.3 | 13.8 |
| **SR9 Marksman Rifle + PSG-1 Precision Trigger** § | 307 | 93.9 | 60.0 | 33.1 | 0.8 |
| SR-25 Marksman Rifle | 364 | 96.3 | 60.0 | 25.0 | 11.3 |
| **Lever-Action Rifle + LA Rifle Hummingbird Lever** | 200 | 105.6 | 60.0 | 25.0 | 20.6 |
| **S12K Shotgun + S12K Breakthrough Long Barrel Combo** | 261 | 119.9 | 33.9 | 7.9 | 78.1 |
| FS-12 Shotgun | 300 | 127.2 | 60.0 | 25.0 | 42.2 |
| M1014 Shotgun | 261 | 176.7 | 60.0 | 25.0 | 91.7 |
| S12K Shotgun | 300 | 184.1 | 60.0 | 25.0 | 99.1 |
| **SR-25 Marksman Rifle + HVK Binary Trigger Stock Kit** | 414 | 217.5 | 190.4 | 17.0 | 10.1 |
| 725 Double-Barrel Shotgun | 375 | 285.7 | 60.0 | 17.2 | 208.5 |
| Lever-Action Rifle | 100 | 410.2 | 60.0 | 25.0 | 325.2 |
| **Lever-Action Rifle + LA Rifle Rhino Lever** | 75 | 410.2 | 60.0 | 25.0 | 325.2 |

### Legacy (full-auto)

| # | Weapon | RPM | Score | Pattern | Shake | Kick |
|---:|---|---:|---:|---:|---:|---:|
| 1 | **93R + HVK Weasel SMG Kit** | 671 | 9.6 | 3.1 | 1.6 | 4.9 |
| 2 | **M249 Light Machine Gun + HVK Chainsaw Kit** | 944 | 29.3 | 5.2 | 9.3 | 14.8 |
| 3 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit** | 785 * | 46.6 | 40.0 | 3.9 | 2.8 |
| 4 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Stable Gas Block** | 748 * | 75.6 | 68.9 | 3.9 | 2.8 |
| 5 | **ASh-12 Battle Rifle + HVK Binary Trigger Kit** | 400 | 88.5 | 23.0 | 35.7 | 29.8 |
| 6 | **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Rapid Gas Block** | 827 * | 109.9 | 102.3 | 3.9 | 3.8 |

## Notes

- **\*** Base RPM; the actual rate changes during the spray.
- **†** Kick is not measured for this weapon. 0.7 is the stock placeholder, so the score is probably too low.
- **§** The client data has no ADS shake amplitude for this weapon. Shake is relative to its own stock, set at 25.
- **AS Val:** the app's formula gives 83.6 (a multiplier-only pattern) because one of its barrels removes full-auto. Here the stock
  weapon is scored as an ordinary full-auto.
- **MCX LT:** the SUR Heat Shield only fits the handguard the Fierce Barrel brings. That barrel alone scores 30.2.
- **FS-12:** pump mode is not scored ([limitation](../mechanics/game_client_weapon_mechanics.md#fs-12-pump-mode)).

## Reproduction

```powershell
python tools/build_github_pages.py --output .scratch/stock-scores
node docs/research/weapon_base_perceived_recoil.mjs --data .scratch/stock-scores/data
```

The [script](weapon_base_perceived_recoil.mjs) prints the Operations tables and checks that the stock AKM scores 100; `--mode bd` or `--mode mp` prints the other modes.
