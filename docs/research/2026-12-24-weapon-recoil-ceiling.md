# Weapon recoil ceiling (2026-12-24)

> **Scored under `perceived-v3`.** `perceived-v4` (later on 2026-12-24) adds a [steeper kick above 0.5](../optimization/recoil_generator.md#steeper-kick-above-05-2026-12-24) (removed again in `perceived-v5`, 2026-12-26), a penalty for firing faster and [recovery between shots](../optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24), so scores and some best builds differ (the stock AKM scored 123.8 under v4, not 100). Rerun the script for current numbers.

The least perceived recoil each weapon can reach, for every entry in [weapon base perceived recoil](2026-12-24-weapon-base-perceived-recoil.md):
68 stock weapons (no Compound Bow) and their versions with parts that change fire rate, fire mode or firing schedule.
All 357 results are **certified** by the Rust solver and replay identically. The scores are model scores, not in-game measurements.

## Summary

- **Lowest full-auto ceiling in every mode:** QCQ171 with the Newtype Stable Bolt (Detonation 1.39, Operations 0.98, Warfare 2.16;
  a stock AKM is 100).
- **Next in Operations:** QCQ171 (1.53), QJB201 with the Newtype Stable Gas Block (1.56), M4A1 (1.70), QJB201 (1.76).
- **Base recoil does not predict the ceiling:** the MK47 has the highest full-auto base (326.4) and reaches 5.09. The SG552 has the
  lowest (15.0) and reaches 2.50, twelfth in Operations.
- **Pattern is mostly solved at the ceiling:** on many weapons the remaining recoil is kick.
- **Detonation's point limit costs little on most weapons.** Exceptions include the .357 Revolver (16.57 against 6.42), SKS (12.24
  against 5.88) and S12K (38.42 against 26.92).
- **Full-auto entries that stay high:** S12K with the Bump Stock (59.50 in Operations), G18 (19.74), M700 full-auto with the
  Integrally Suppressed Barrel (19.56).

## Method

- **Score:** the absolute score of the base doc (stock AKM = 100, lower is less recoil), default weights 60/25/15, calibration included.
- **Modes:** Detonation keeps each weapon's attachment point limit. Operations has no budget. Warfare has no prices.
- **Entries:** a version locks its timing parts. Every other part that changes fire rate is banned, so a stock weapon's ceiling keeps its
  stock fire rate. The Silent Suppressor is always banned, and the Resonant Sniper Rifle Suppressor in Warfare.
- **Fire mode:** a version that changes the fire mode is scored in that mode, as in the base doc. The app would keep the stock weapon's
  protocol, so its result for those locks differs. The same goes for the stock AS Val.
- **Parts left out:** seasonal parts gone from the game (except the kit a legacy entry locks) and, in Operations, parts with no market price.
- **Cost:** Operations parts only, without the weapon. "+ kit": the locked kit has no market price and is not in the sum.
- **Checks:** native replay of every build, every lock and ban checked on the returned build, and the brute-force fixtures passed on the same data.
- **Data:** game client 1.103.37119.20.

Ranks in brackets are per mode, within the full-auto table. † Kick is not measured, so the score is probably too low. § Shake is relative to the
weapon's own stock.

## Full-auto

| Weapon | Detonation | Operations | Warfare | Pattern / shake / kick (Operations) | Operations parts cost |
|---|---:|---:|---:|---:|---:|
| **QCQ171 Submachine Gun + QCQ171 Newtype Stable Bolt** | 1.39 (1) | 0.98 (1) | 2.16 (1) | 0.5 / 0.0 / 0.5 | 401,200 |
| QCQ171 Submachine Gun | 1.61 (3) | 1.53 (2) | 2.68 (8) | 0.8 / 0.1 / 0.6 | 347,197 |
| **QJB201 Light Machine Gun + QJB201 Newtype Stable Gas Block** | 1.56 (2) | 1.56 (3) | 2.64 (6) | 1.0 / 0.0 / 0.5 | 332,351 |
| M4A1 Assault Rifle | 1.70 (4) | 1.70 (4) | 3.23 (13) | 0.6 / 0.2 / 0.9 | 334,216 |
| QJB201 Light Machine Gun | 1.76 (5) | 1.76 (5) | 2.64 (5) | 1.3 / 0.0 / 0.4 | 295,862 |
| **QJB201 Light Machine Gun + QJB201 Newtype Rapid Gas Block** | 1.76 (6) | 1.76 (6) | 3.27 (14) | 1.3 / 0.0 / 0.4 | 370,120 |
| CAR-15 Assault Rifle | 3.24 (15) | 2.03 (7) | 2.67 (7) | 1.2 / 0.2 / 0.7 | 355,776 |
| SMG-45 Submachine Gun | 2.51 (9) | 2.12 (8) | 2.41 (4) | 0.4 / 0.0 / 1.7 | 395,474 |
| P90 Submachine Gun | 2.12 (7) | 2.12 (9) | 2.26 (2) | 0.8 / 0.1 / 1.2 | 293,171 |
| **QCQ171 Submachine Gun + QCQ171 Newtype Rapid Bolt** | 3.24 (17) | 2.17 (10) | 4.00 (21) | 0.8 / 0.0 / 1.3 | 430,697 |
| Thompson Submachine Gun | 2.30 (8) | 2.30 (11) | 2.35 (3) | 0.7 / 0.1 / 1.5 | 419,266 |
| SG552 Assault Rifle | 3.91 (22) | 2.50 (12) | 2.94 (10) | 0.4 / 0.0 / 2.0 | 350,600 |
| MCX LT Assault Rifle | 2.56 (10) | 2.56 (13) | 3.62 (18) | 1.0 / 0.1 / 1.4 | 296,343 |
| AR-57 Assault Rifle | 2.58 (11) | 2.58 (14) | 2.93 (9) | 1.1 / 0.2 / 1.3 | 282,907 |
| M249 Light Machine Gun | 3.46 (20) | 2.78 (15) | 3.31 (15) | 1.0 / 0.1 / 1.7 | 310,818 |
| MP7 Submachine Gun | 2.96 (12) | 2.96 (16) | 3.16 (12) | 0.6 / 0.1 / 2.3 | 311,642 |
| **MK4 Submachine Gun + MK4 Deep Space Chrome Barrel** | 3.20 (14) | 3.02 (17) | 3.03 (11) | 0.6 / 0.1 / 2.3 | 375,244 |
| SR-3M Compact Assault Rifle | 3.28 (18) | 3.04 (18) | 3.35 (16) | 1.0 / 0.1 / 1.9 | 347,634 |
| AUG Assault Rifle | 3.16 (13) | 3.16 (19) | 3.37 (17) | 1.1 / 0.1 / 1.9 | 373,474 |
| **CI-19 Assault Rifle + CI-19 Newtype Stable Gas Block** | 3.24 (16) | 3.24 (20) | 6.42 (36) | 1.7 / 0.1 / 1.4 | 345,706 |
| SCAR-H Battle Rifle | 3.36 (19) | 3.36 (21) | 4.67 (24) | 1.6 / 0.4 / 1.4 | 334,597 |
| **G3 Battle Rifle + G3 Platform Marksman Barrel Combo** | 4.66 (26) | 3.44 (22) | 4.00 (20) | 1.1 / 0.2 / 2.2 | 306,791 |
| K437 Assault Rifle | 3.50 (21) | 3.50 (23) | 3.78 (19) | 1.9 / 0.2 / 1.5 | 483,520 |
| G3 Battle Rifle | 5.03 (28) | 3.87 (24) | 4.31 (22) | 1.0 / 0.2 / 2.7 | 322,440 |
| K416 Assault Rifle | 4.01 (23) | 4.01 (25) | 4.93 (25) | 2.1 / 0.2 / 1.7 | 427,954 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 4.34 (24) | 4.29 (26) | 4.59 (23) | 3.6 / 0.0 / 0.6 | 633,472 |
| KC-17 Assault Rifle | 4.60 (25) | 4.60 (27) | 5.24 (26) | 2.3 / 0.2 / 2.1 | 342,502 |
| QBZ95-1 Assault Rifle | 5.78 (34) | 4.74 (28) | 5.27 (27) | 1.4 / 0.1 / 3.3 | 241,640 |
| **PTR-32 Assault Rifle + G3 Platform Marksman Barrel Combo** | 6.36 (38) | 4.77 (29) | 5.53 (30) | 1.2 / 0.1 / 3.4 | 310,344 |
| **MCX LT Assault Rifle + MCX LT Fierce Barrel + SUR Heat Shield** | 4.88 (27) | 4.88 (30) | 5.32 (28) | 1.5 / 0.1 / 3.3 | 308,845 |
| AK-12 Assault Rifle | 5.06 (29) | 5.06 (31) | 6.24 (34) | 2.4 / 0.0 / 2.6 | 361,343 |
| MK47 Assault Rifle | 5.09 (30) | 5.09 (32) | 5.34 (29) | 3.4 / 0.4 / 1.3 | 451,933 |
| CI-19 Assault Rifle | 5.32 (31) | 5.32 (33) | 6.69 (37) | 1.6 / 0.0 / 3.7 | 323,480 |
| **CI-19 Assault Rifle + CI-19 Newtype Rapid Gas Block** | 5.32 (32) | 5.32 (34) | 8.82 (47) | 1.6 / 0.0 / 3.7 | 373,566 |
| PTR-32 Assault Rifle | 6.89 (41) | 5.34 (35) | 6.11 (33) | 1.8 / 0.2 / 3.3 | 276,954 |
| AN-94 Assault Rifle | 5.57 (33) | 5.36 (36) | 6.02 (31) | 1.5 / 0.1 / 3.8 | 349,003 |
| Vector Submachine Gun | 5.80 (35) | 5.80 (37) | 6.38 (35) | 2.2 / 0.3 / 3.3 | 318,349 |
| Vityaz Submachine Gun | 7.32 (45) | 5.82 (38) | 6.81 (38) | 2.1 / 0.2 / 3.5 | 317,272 |
| MDR Assault Rifle | 5.91 (36) | 5.91 (39) | 6.04 (32) | 1.7 / 0.2 / 4.1 | 327,233 |
| M7 Battle Rifle | 6.04 (37) | 6.04 (40) | 7.03 (40) | 2.9 / 0.4 / 2.7 | 383,046 |
| RM277 Assault Rifle | 6.72 (40) | 6.29 (41) | 6.83 (39) | 1.5 / 0.1 / 4.7 | 419,902 |
| **ASh-12 Battle Rifle + ASh-12 Tomahawk Heavy Barrel** | 6.42 (39) | 6.42 (42) | 8.43 (46) | 2.3 / 0.2 / 3.9 | 243,599 |
| AKS-74 Assault Rifle | 7.87 (46) | 6.63 (43) | 7.53 (41) | 2.2 / 0.2 / 4.3 | 363,362 |
| AKM Assault Rifle | 6.90 (42) | 6.90 (44) | 8.27 (45) | 2.8 / 0.4 / 3.7 | 317,229 |
| UZI Submachine Gun | 7.16 (43) | 7.15 (45) | 7.65 (42) | 1.2 / 0.1 / 5.9 | 275,930 |
| PKM General Machine Gun | 7.21 (44) | 7.21 (46) | 8.22 (44) | 2.0 / 0.0 / 5.1 | 330,293 |
| **M700 Sniper Rifle + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 8.02 (48) | 7.90 (47) | 9.46 (49) | 7.1 / 0.1 / 0.7 | 665,610 |
| M14 Marksman Rifle | 7.95 (47) | 7.95 (48) | 8.89 (48) | 2.1 / 0.2 / 5.7 | 444,662 |
| MP5 Submachine Gun | 8.03 (49) | 7.99 (49) | 7.69 (43) | 1.3 / 0.1 / 6.6 | 233,185 |
| VSS Marksman Rifle | 8.17 (50) | 8.17 (50) | 10.70 (52) | 2.9 / 0.1 / 5.2 | 347,324 |
| AS Val Assault Rifle | 8.27 (51) | 8.27 (51) | 11.40 (54) | 2.7 / 0.1 / 5.4 | 367,830 |
| Bizon Submachine Gun | 9.62 (54) | 8.44 (52) | 9.81 (50) | 2.5 / 0.2 / 5.8 | 321,811 |
| **P90 Submachine Gun + P90 Longbow Stainless Steel Barrel** | 8.89 (52) | 8.89 (53) | 9.90 (51) | 7.1 / 0.2 / 1.5 | 237,036 |
| M250 General Machine Gun | 8.89 (53) | 8.89 (54) | 11.36 (53) | 4.8 / 0.0 / 4.0 | 376,730 |
| **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel + SVCH Chrome-Plated Burst Bolt** | 10.43 (55) | 10.43 (55) | 11.63 (55) | 3.8 / 0.1 / 6.5 | 333,807 |
| **M250 General Machine Gun + HVK Monolith Magazine** | 10.62 (56) | 10.62 (56) | 14.76 (57) | 4.6 / 0.0 / 6.0 | 370,827 |
| **SVCH Marksman Rifle + SVCH Carbon Fiber Long Barrel** | 10.89 (57) | 10.89 (57) | 12.16 (56) | 4.0 / 0.1 / 6.8 | 294,991 |
| ASh-12 Battle Rifle | 12.08 (58) | 12.08 (58) | 18.18 (58) | 3.5 / 0.2 / 8.4 | 227,392 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System + HVK Whirlwind Enhanced Gas Block** † | 19.56 (59) | 19.56 (59) | 20.18 (60) | 18.4 / 0.5 / 0.7 | 665,179 |
| G18 | 20.41 (60) | 19.74 (60) | 19.97 (59) | 2.3 / 2.5 / 15.0 | 108,571 |
| **S12K Shotgun + S12K Bump Stock** | 59.94 (61) | 59.50 (61) | 72.48 (62) | 16.7 / 1.3 / 41.5 | 212,931 |
| **S12K Shotgun + S12K Breakthrough Long Barrel Combo + S12K Bump Stock** | 67.96 (62) | 67.07 (62) | 65.84 (61) | 19.7 / 0.8 / 46.5 | 228,925 |

## Single-shot and burst

Do not rank these against full-auto. Their pattern is relative to each weapon's own stock pattern.

| Weapon | Detonation | Operations | Warfare | Pattern / shake / kick (Operations) | Operations parts cost |
|---|---:|---:|---:|---:|---:|
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo** § | 3.01 | 3.01 | 3.34 | 2.3 / 0.3 / 0.4 | 242,990 |
| **SR9 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** § | 10.79 | 3.26 | 5.90 | 2.3 / 0.5 / 0.4 | 364,728 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo** | 3.54 | 3.41 | 4.09 | 0.7 / 0.1 / 2.6 | 323,598 |
| **PSG-1 Marksman Rifle + G3 Platform Marksman Barrel Combo + PSG-1 Precision Trigger** | 5.27 | 3.52 | 4.39 | 0.7 / 0.2 / 2.6 | 445,336 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel** † | 3.88 | 3.88 | 4.31 | 3.2 / 0.0 / 0.6 | 287,472 |
| M700 Sniper Rifle † | 4.70 | 4.70 | 5.32 | 4.1 / 0.0 / 0.6 | 332,131 |
| MK4 Submachine Gun | 5.43 | 4.93 | 5.15 | 1.9 / 0.1 / 2.9 | 307,249 |
| PSG-1 Marksman Rifle | 5.76 | 5.76 | 6.78 | 2.5 / 0.1 / 3.1 | 304,976 |
| SKS Marksman Rifle | 12.24 | 5.88 | 7.23 | 3.1 / 0.2 / 2.6 | 504,432 |
| **PSG-1 Marksman Rifle + PSG-1 Precision Trigger** | 8.87 | 5.99 | 7.40 | 2.7 / 0.2 / 3.1 | 438,976 |
| M16A4 Assault Rifle | 8.48 | 6.04 | 6.93 | 2.9 / 0.1 / 3.0 | 321,214 |
| .357 Revolver † § | 16.57 | 6.42 | 6.83 | 5.5 / 0.3 / 0.6 | 178,248 |
| SR9 Marksman Rifle § | 7.00 | 7.00 | 7.61 | 6.2 / 0.3 / 0.5 | 224,368 |
| **M700 Sniper Rifle + M700 Stratosphere Long Barrel + HVK Whirlwind Frame System** † | 7.35 | 7.35 | 7.88 | 6.7 / 0.0 / 0.6 | 490,900 |
| SR-25 Marksman Rifle | 7.55 | 7.55 | 7.72 | 2.6 / 0.2 / 4.7 | 365,981 |
| **SR9 Marksman Rifle + PSG-1 Precision Trigger** § | 17.73 | 7.59 | 10.17 | 6.2 / 0.9 / 0.5 | 346,072 |
| **SR-25 Marksman Rifle + SR-25 Instant Short Barrel** | 8.23 | 8.23 | - | 2.9 / 0.2 / 5.1 | 332,398 |
| SVD Sniper Rifle | 9.32 | 9.14 | 9.98 | 3.8 / 0.1 / 5.3 | 369,469 |
| **M700 Sniper Rifle + HVK Whirlwind Frame System** † | 9.47 | 9.47 | 10.25 | 8.8 / 0.0 / 0.6 | 535,559 |
| SVCH Marksman Rifle | 10.49 | 10.49 | 11.70 | 3.6 / 0.1 / 6.8 | 288,559 |
| Mini-14 Marksman Rifle | 13.50 | 10.49 | 12.13 | 8.2 / 0.5 / 1.8 | 269,928 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel** † | 13.38 | 13.38 | 14.33 | 12.7 / 0.0 / 0.7 | 360,783 |
| M82 Sniper Rifle | 17.56 | 17.56 | 20.64 | 9.4 / 0.1 / 8.0 | 165,320 |
| **AS Val Assault Rifle + AS Val Assassin Premium Barrel** | 17.84 | 17.84 | 20.42 | 12.5 / 0.1 / 5.2 | 335,284 |
| **Lever-Action Rifle + LA Rifle Hummingbird Lever** | 19.75 | 17.85 | 18.09 | 6.2 / 0.4 / 11.3 | 288,367 |
| M870 Shotgun † | 18.19 | 18.19 | 19.11 | 14.9 / 2.6 / 0.7 | 186,115 |
| **R93 Sniper Rifle + R93 Fission Long Barrel** † | 21.75 | 21.75 | 23.32 | 21.0 / 0.1 / 0.6 | 169,529 |
| **SR-25 Marksman Rifle + HVK Binary Trigger Stock Kit** | 23.45 | 23.45 | 22.26 | 17.6 / 0.2 / 5.7 | 301,806 |
| Desert Eagle † § | 27.82 | 24.14 | 20.21 | 20.5 / 3.0 / 0.6 | 140,709 |
| **SV-98 Sniper Rifle + SV-98 Sublime Ultra-Long Barrel** † | 24.25 | 24.25 | 26.10 | 23.3 / 0.3 / 0.6 | 174,698 |
| **M700 Sniper Rifle + M700 Integrally Suppressed Barrel + HVK Whirlwind Frame System** † | 25.32 | 25.32 | 25.35 | 24.6 / 0.0 / 0.7 | 542,168 |
| M1014 Shotgun | 25.87 | 25.87 | 24.35 | 9.7 / 1.6 / 14.6 | 161,024 |
| **AWM Sniper Rifle + AWM Skyline Long Barrel** † | 25.88 | 25.88 | 33.91 | 24.9 / 0.2 / 0.7 | 278,533 |
| **SR-25 Marksman Rifle + SR-25 Instant Short Barrel + HVK Binary Trigger Stock Kit** | 26.40 | 26.40 | - | 20.1 / 0.2 / 6.1 | 233,952 |
| S12K Shotgun | 38.42 | 26.92 | 23.94 | 8.7 / 0.4 / 17.8 | 273,480 |
| M1911 | 30.13 | 30.13 | 30.13 | 22.2 / 0.7 / 7.3 | 67,472 |
| **M1911 + M1911 Nighthawk Tactical Hammer** | 36.38 | 30.23 | 30.23 | 22.2 / 0.8 / 7.3 | 76,431 |
| G17 | 32.64 | 30.86 | 36.33 | 22.0 / 2.5 / 6.4 | 89,409 |
| SV-98 Sniper Rifle † | 31.55 | 31.55 | 34.61 | 30.6 / 0.3 / 0.6 | 156,974 |
| AWM Sniper Rifle † | 34.09 | 34.09 | 44.59 | 32.8 / 0.6 / 0.7 | 102,346 |
| **M1911 + M1911 Nighthawk Tactical Trigger** | 41.91 | 34.40 | 34.40 | 26.0 / 0.7 / 7.8 | 76,431 |
| **M1911 + M1911 Nighthawk Tactical Hammer + M1911 Nighthawk Tactical Trigger** | 56.96 | 34.50 | 34.50 | 26.0 / 0.8 / 7.8 | 85,390 |
| 93R | 34.58 | 34.58 | 35.61 | 17.8 / 1.3 / 15.5 | 69,548 |
| **SV-98 Sniper Rifle + SV-98 Agile Short Barrel** † | 35.96 | 35.96 | 38.00 | 33.2 / 2.1 / 0.6 | 157,203 |
| R93 Sniper Rifle † | 36.41 | 36.41 | 37.99 | 34.7 / 1.1 / 0.6 | 97,075 |
| 725 Double-Barrel Shotgun | 36.88 | 36.88 | 96.89 | 8.5 / 0.1 / 28.3 | 228,070 |
| **R93 Sniper Rifle + R93 Lightweight Short Barrel** † | 37.99 | 37.99 | 40.25 | 34.7 / 2.7 / 0.6 | 130,265 |
| FS-12 Shotgun | 38.23 | 38.23 | 41.12 | 15.9 / 1.6 / 20.7 | 209,885 |
| **S12K Shotgun + S12K Breakthrough Long Barrel Combo** | 54.42 | 43.40 | 22.70 | 10.7 / 0.4 / 32.4 | 289,457 |
| QSZ-92G † | 48.09 | 48.09 | 35.05 | 33.9 / 13.6 / 0.6 | 61,028 |
| Lever-Action Rifle | 154.83 | 154.83 | 147.05 | 17.3 / 0.3 / 137.2 | 254,933 |
| **Lever-Action Rifle + LA Rifle Rhino Lever** | 164.31 | 154.83 | 147.05 | 17.3 / 0.3 / 137.2 | 278,854 |

## Legacy (full-auto)

These kits are [gone from the game](../mechanics/catalog_sync_and_prices.md#2026-12-15-legacy-attachments-local-overlay).

| Weapon | Detonation | Operations | Warfare | Pattern / shake / kick (Operations) | Operations parts cost |
|---|---:|---:|---:|---:|---:|
| **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Stable Gas Block** | 2.10 | 2.10 | 3.33 | 1.3 / 0.0 / 0.8 | 265,315 + kit |
| **QJB201 Light Machine Gun + HVK Windrage Feed Kit** | 2.41 | 2.41 | 3.33 | 1.6 / 0.0 / 0.8 | 228,826 + kit |
| **QJB201 Light Machine Gun + HVK Windrage Feed Kit + QJB201 Newtype Rapid Gas Block** | 2.41 | 2.41 | 4.02 | 1.6 / 0.0 / 0.8 | 303,084 + kit |
| **93R + HVK Weasel SMG Kit** | 21.22 | 6.78 | 7.11 | 2.0 / 0.3 / 4.5 | 291,014 |
| **M249 Light Machine Gun + HVK Chainsaw Kit** | - | 7.04 | 7.04 | 2.1 / 0.1 / 4.8 | 115,327 + kit |
| **ASh-12 Battle Rifle + HVK Binary Trigger Kit** | 37.45 | 37.45 | 40.24 | 8.7 / 1.3 / 27.5 | 113,408 + kit |

## Reproduction

```powershell
python tools/build_github_pages.py --output .scratch/lowest-ceiling/site
node docs/research/weapon_recoil_ceiling.mjs --out .scratch/lowest-ceiling/all --data .scratch/lowest-ceiling/site/data
```

The [script](weapon_recoil_ceiling.mjs) writes each build with its parts and calibration to `results.jsonl` and these tables to `report.md`
in the output folder. Certified solves already there are skipped.
