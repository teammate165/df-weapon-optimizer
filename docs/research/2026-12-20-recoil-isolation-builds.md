# Recoil isolation builds for in-game testing (2026-12-20, rerun 2026-12-21)

Which builds move **one** recoil element at a time, so a player can feel what each element does? This note answers it for
the AKM (`18010000006`) and M4A1 (`18010000001`) in Operations, and since the 2026-12-21 rerun for the whole
Operations arsenal (next two sections). Each element was pushed to its highest and lowest value
with the Accelerated solver's Custom objective, with and without a band that holds every other element near stock.
Grouping the stats that always move together (next section) makes four elements isolatable. The tables show exactly how
far every element moved, so a test can account for what leaks.

## In-game result (2026-12-21)

User's in-game test of the isolation builds (Operations; the AKM test set). Ranked by how hard each element makes it to
hold the sight picture: **pattern ≫ camera shake > kick.** Shake and kick are close, but shake is clearly the more
annoying of the two. This reverses the 2026-12-07 conclusion, drawn from kick builds alone, that kick is what players
feel; Lowest Recoil now scores all three at 60/25/15 ([perceived recoil score](../optimization/recoil_generator.md#perceived-recoil-score-2026-12-21)). Not yet recorded: which
builds were fired, stance, distance and whether the pattern was compensated with the mouse.

**Re-scored shake (2026-12-21):** the cards below recorded camera shake from the stock ADS row. Shake follows the
build's recoil row, so a part that swaps the row moves it. Re-scored with the current registry (`.scratch/recoil-isolation/v2/rescore.mjs`):
every AKM *Pattern H vs V down* build with the Performance Barrel Combo cuts shake by about half (−48% to −49%,
recorded +2% to +4%), so those builds also test shake and do not isolate the pattern shape; the M16A4 *Pattern H vs V
up* build raises shake (+14% V, +22% H, recorded +4%). Every other AKM card is unchanged.

## Summary (2026-12-21 rerun: current model, whole Operations arsenal)

- **Rerun on the current model** (random recoil in the pattern, kick following firing-animation swaps, camera shake
  from the client). The coupling measurement is unchanged, so the four groups stand: pattern size, pattern shape
  (horizontal against vertical), kick and camera shake. Fire rate and gun kick still cannot be isolated.
- **Every group now has a test on 50 to 58 of the 60 Operations weapons with kick stats** (solved builds, ±5% band,
  10 s each; the AKM and M4A1 also got 60 s). The 9 skipped weapons have no kick stats in the model: SV-98, R93, M700,
  AWM, M870, QSZ-92G, .357 Revolver, Desert Eagle and Compound Bow.
- **Cheap A/B tests exist** (one to three parts on stock, no solver), but they move less: pattern up to +16%, kick
  up to +16% / −32%, shake up to +28% / −88%. Pattern shape (H against V) has no useful swap; use the solved builds.
- **Cleanest single test: SR9, PSG-1 Precision Trigger + Silent Suppressor:** kick −32%, every other stat 0%,
  because the trigger cancels the suppressor's fire-rate drop.
- AKM at 60 s: 6 of 8 certified (pattern H vs V down newly certified, 36 s). M4A1 at 60 s: kick down and shake up
  still find no build; other weapons cover those tests (below).

## Which tests to run (2026-12-21)

Compare against the stock weapon, same stance, distance and cadence; full-auto ADS for pattern, kick and shake
(semi-auto for the SR9 and other semi-only weapons). Bold cells are the element pushed; every other cell is leakage.

**Reading the sliders:** position-type sliders (discrete, with notches) are given as the game shows them: notches
from the centre, e.g. `position -5 of ±8`. Weight and thickness are the game's own values. The foregrip rail, and so
its notch count, follows the barrel. The 2026-12-20 sections further down still give raw model values (0–100, centre
50): subtract 50 and divide by the notch spacing.

### Part swaps on stock (no solver)

One part, or a part on its host, alone or with one slider at its end, or two of these on different slots, measured
against stock. Pairs were screened by adding their log effects, then the top 12 per weapon and test were re-scored
exactly (`objectiveValues`) and checked against the model's mount constraints. Kept when the pushed stat moves more
than 8% and every other stat stays within ±5%. Best three weapons per test (one entry per weapon):

| Test | Weapon | Parts (on stock) | Pattern V | Pattern H | Kick | Shake | Fire rate | Price |
|---|---|---|---|---|---|---|---|---|
| Pattern up | M249 Light Machine Gun | Practical Light Stock (weight -50) + Competition Hand Stop (weight -20) | +16% | +16% | 0% | 0% | 0% | 28,609 |
| Pattern up | AR-57 Assault Rifle | 416 Practical Rear Grip (weight -50) + Practical Light Stock (weight -50) | +12% | +12% | 0% | 0% | 0% | 7,072 |
| Pattern up | K416 Assault Rifle | Hurricane D-1 Rear Grip (weight -50) + Practical Light Stock (weight -50) | +12% | +12% | 0% | 0% | 0% | 17,741 |
| Pattern down | MP5 Submachine Gun | G3 Stable Stock (thickness -50) + MP5SD SpecOps Integrally Suppressed Barrel + Resonant MK III Grip (weight 20) | -48% | -10% | -5% | 0% | 0% | 109,741 |
| Pattern down | SR9 Marksman Rifle | G3 Enhanced Long Barrel Combo (weight -50) + Dawn Angled Flashlight Grip (weight 20) | -46% | -20% | -3% | 0% | 0% | 72,069 |
| Pattern down | AKS-74 Assault Rifle | AK Stable Rear Grip (weight 50) + AKS-74 Lower Rail Handguard + X25U Angled Combat Grip (position +2 of ±2) | -38% | -38% | -5% | +2% | 0% | 61,731 |
| Pattern V only up | SR9 Marksman Rifle | Folding Grip (position -5 of ±5) | +16% | +4% | 0% | 0% | 0% | 10,801 |
| Pattern V only up | M82 Sniper Rifle | M7 Stable Rear Grip (weight -50) + Competition Hand Stop (weight -20) | +10% | 0% | 0% | 0% | 0% | 28,626 |
| Pattern V only down | MP5 Submachine Gun | Practical Light Stock (position -3 of ±3) + MP5SD SpecOps Integrally Suppressed Barrel + Resonant MK III Grip (weight 20) | -43% | -1% | -1% | 0% | 0% | 96,200 |
| Pattern V only down | SR9 Marksman Rifle | G3 Guard Standard Barrel Combo (weight -50) + Resonant MK III Grip (weight 20) | -42% | +1% | 0% | 0% | 0% | 86,840 |
| Pattern V only down | M82 Sniper Rifle | AR Heavy Tower Grip (weight 50) + X25U Angled Combat Grip (position +2 of ±2) | -31% | 0% | -1% | +4% | 0% | 64,767 |
| Pattern H only down | SR9 Marksman Rifle | G3 Guard Standard Barrel Combo (weight -50) + Folding Grip (position +5 of ±5) | -3% | -13% | 0% | 0% | 0% | 46,207 |
| Pattern H only down | MP5 Submachine Gun | MP5SD SpecOps Integrally Suppressed Barrel + Folding Grip (position +2 of ±2) + Multi-Purpose Tactical Riser + Micro Sight Riser | -4% | -15% | +3% | -1% | 0% | 102,605 |
| Kick up | SR9 Marksman Rifle | Competition Hand Stop (weight 20) + Multi-Purpose Tactical Riser + Micro Sight Riser | +2% | +2% | +16% | 0% | 0% | 75,647 |
| Kick up | M82 Sniper Rifle | M7 Stable Rear Grip (weight 50) + Crocodile Barrel Combo (weight -50) | 0% | 0% | +12% | 0% | 0% | 32,395 |
| Kick up | AK-12 Assault Rifle | AK Polymer Stock (thickness -50) + Multi-Purpose Tactical Riser + Micro Sight Riser | -2% | -2% | +12% | -1% | 0% | 54,113 |
| Kick down | SR9 Marksman Rifle | PSG-1 Precision Trigger + Silent Suppressor | 0% | 0% | -32% | 0% | 0% | 169,678 |
| Kick down | QJB201 Light Machine Gun | Invasion Core Stock (weight -50) + Competition Hand Stop (weight -20) | -2% | -2% | -12% | 0% | 0% | 48,409 |
| Kick down | 93R | M9 Black Balanced Rear Grip + 93R Long Range Ultra-Long Barrel + Purifica Pistol Suppressor | 0% | 0% | -9% | 0% | 0% | 29,323 |
| Shake up | SVCH Marksman Rifle | Lightning Rail Stock (weight -50) + SVCH Precision Short Barrel + Resonant Sniper Rifle Suppressor | -2% | -2% | -3% | +28% | 0% | 176,298 |
| Shake up | SVD Sniper Rifle | SVD Grip Adapter + Lightning Rail Stock + Resonant Sniper Rifle Suppressor | 0% | 0% | 0% | +23% | 0% | 162,875 |
| Shake up | PSG-1 Marksman Rifle | Lightning Rail Stock + Resonant Sniper Rifle Suppressor | 0% | 0% | 0% | +23% | 0% | 154,960 |
| Shake down | Thompson Submachine Gun | Recon 1.5/5 Adjustable Scope + Thompson Adv. Frame System + Thompson Light Arc Stock | 0% | 0% | 0% | -88% | 0% | 205,429 |
| Shake down | SVCH Marksman Rifle | MRGS Skeleton Stock + SVCH Integral Handguard + EC Universal Front Hand Stop | 0% | 0% | 0% | -86% | 0% | 150,726 |
| Shake down | SVD Sniper Rifle | SVD Grip Adapter + 416 Stable Stock (position +3 of ±3) + SVD Rail Handguard + EC Universal Front Hand Stop | 0% | 0% | -4% | -88% | 0% | 117,611 |

Price is the Operations price of the parts added. Coverage: pattern up 42 weapons, pattern down 57, kick up 40,
kick down 41, shake up 54, shake down 56, pattern V only 2 to 3, pattern H only 2 (down)
and 0 (up). Script and full list: `.scratch/recoil-isolation/v2/arsenal2.mjs`, `arsenal2-sol.json` (local).

### Solved builds across the arsenal

Custom objective on the group's lead stat, the other groups banded to stock ±5% (as in the grouped section below),
10 s per solve. *Certified* means the solver proved the value; *best found* has a gap.

| Test | Weapons with a build | Certified | Largest (* = certified) |
|---|---|---|---|
| Pattern up | 58 | 55 | CAR-15 +78%, SR-25 +71%*, M4A1 +68%*, QCQ171 +54%*, AKM +51%*, SCAR-H +49%* |
| Pattern down | 57 | 54 | M4A1 -72%*, AKM -70%*, MK4 -67%*, PTR-32 -66%*, SMG-45 -66%*, PSG-1 -66%* |
| Pattern H vs V up | 54 | 18 | M16A4 +132%, SR-25 +69%, CAR-15 +58%, M4A1 +58%*, K416 +58%*, AKM +58%* |
| Pattern H vs V down | 56 | 15 | SVCH -63%, AKM -53%*, AS Val -17%*, M1014 Shotgun -16%*, QBZ95-1 -16%*, UZI -16%* |
| Kick up | 57 | 43 | SR-25 +52%, SMG-45 +47%*, Vityaz +47%*, PSG-1 +47%*, M4A1 +47%*, AKM +47%* |
| Kick down | 53 | 52 | QJB201 -59%*, QCQ171 -51%*, PSG-1 -49%*, SR-25 -49%*, SR9 -44%*, M249 -40%* |
| Shake up | 50 | 18 | QCQ171 +58%, AKM +41%, SCAR-H +41%, Vityaz +41%, PKM +41%, M250 +41% |
| Shake down | 51 | 28 | M4A1 -92%, K416 -92%, M7 -92%, SCAR-H -92%*, K437 -92%*, KC-17 -92%* |

Picked for variety (one weapon per test, certified where a near-best certified build exists):

**SR-25 Marksman Rifle: Pattern up** (certified, price 153,827)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **+71%** | **+55%** | -5% | 0% | 0% | +4% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight -50 |
| barrel | SR-25 Instant Short Barrel | weight -44 |
| muzzle | Silent Suppressor |  |
| stock | M4 Recoil Buffer Tube | thickness -50, weight -50 |
| handguard | SR-25 Dominator Handguard |  |
| foregrip | Folding Grip | position -2 of ±2 |

**MK4 Submachine Gun: Pattern down** (certified, price 240,523)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **-67%** | **-32%** | -4% | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Phantom Rear Grip | weight 50 |
| muzzle | Cobweb Titanium Muzzle Brake |  |
| stock | M16A4 Stable Stock | thickness -10, weight 50 |
| stock | Universal Cheek Pad | thickness -10, weight 50 |
| foregrip | Resonant MK III Grip | weight 20 |
| functional | Ranger Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**K416 Assault Rifle: Pattern H vs V up** (certified, price 186,151)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Hurricane D-1 Rear Grip | weight -50 |
| barrel | K416 SpecOps Short Barrel Combo | weight 36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | M4 Recoil Buffer Tube | thickness 50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |
| scope | Adv. Thermal Fusion Holographic Sight |  |

**AKM Assault Rifle: Pattern H vs V down** (certified, price 73,839; shake re-scored 2026-12-21, recorded +2%)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | **-53%** | +5% | -49% | -49% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| barrel | AKM Performance Barrel Combo | weight -10 |
| stock | AK Skeleton Stock | thickness -1, weight -44 |

**SMG-45 Submachine Gun: Kick up** (certified, price 153,961)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +5% | +5% | **+47%** | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight 41 |
| barrel | SMG-45 Fission Long Barrel | weight -50 |
| stock | SMG-45 End Cap | thickness -50, weight 50 |
| foregrip | Angled Hand Stop | weight 20 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**QJB201 Light Machine Gun: Kick down** (certified, price 260,813)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | **-59%** | -3% | -3% | -5% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Vanguard Newtype Grip | weight -24 |
| muzzle | Silent Suppressor |  |
| stock | Lightning Rail Stock | thickness 50, weight -50 |
| foregrip | Resonant MKII Foregrip | weight -20 |
| functional | QJB201 Newtype Rapid Gas Block |  |

**QCQ171 Submachine Gun: Shake up** (best found, price 233,078)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | -5% | **+58%** | **+58%** | -5% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| muzzle | Silent Suppressor |  |
| stock | Shadow Buffer Tube Stock | position -3 of ±3, weight -43 |
| foregrip | X25U Angled Combat Grip | position -2 of ±2 |
| functional | Hornet Handguard Panel |  |
| functional | Practical Weapon Light |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| functional | QCQ171 Newtype Rapid Bolt |  |

**SCAR-H Battle Rifle: Shake down** (certified, price 180,103)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +5% | +5% | -4% | **-92%** | **-92%** | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight 28 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | Cardinal Stable Stock | stockPadPosition -2 of ±2 |
| foregrip | EC Universal Front Hand Stop | weight 20 |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| scope | Recon 1.5/5 Adjustable Scope |  |

**M16A4 Assault Rifle: Pattern H vs V up** (best found, price 147,608; shake re-scored 2026-12-21, recorded +4%)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -4% | **+132%** | +5% | +14% | +22% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight -50 |
| barrel | AR SpecOps Integrally Suppressed Combo | weight -10 |
| stock | M4 Recoil Buffer Tube | thickness 11, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |
| functional | DD Python Handguard Panel |  |

**SVCH Marksman Rifle: Pattern H vs V down** (best found, price 240,467)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | **-63%** | -5% | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | SVCH Windshade Lightweight Grip | weight 10 |
| barrel | SVCH Carbon Fiber Long Barrel | weight -41 |
| muzzle | Titanium Contest Muzzle Brake |  |
| stock | Practical Light Stock | position -3 of ±3, weight 47 |
| handguard | SVCH Assault Short Handguard |  |
| foregrip | X25U Angled Combat Grip |  |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

### AKM test set with the VMX Frameless Sight (use this one)

Every build ends in the VMX Frameless Sight, alone or on top of a riser stack, so the sight picture is a red dot
throughout. The VMX alone changes no recoil stat, so fire the stock comparison with the VMX mounted. Each test was
solved (30 s) with the scope slot locked to each of six chains (the VMX alone; on the Micro, Multi-Purpose or MEO
Micro riser; on Multi-Purpose + Micro; on Multi-Purpose + MEO) and the chain with the largest move is kept. With the
VMX alone on every build the moves are: pattern +49% / −66%, shape +54% / −53%, kick +36% / −35%, shake +30% / −88%.
Script: `.scratch/recoil-isolation/v2/run5.mjs` (`FIXED`, `TAG`); picker `pick_vmx.mjs`.

**AKM Assault Rifle: Pattern up** (certified, price 295,360)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **+51%** | **+51%** | +4% | -3% | -3% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Skeleton Grip | weight -50 |
| barrel | AKM Practical Standard Barrel Combo | weight -10 |
| muzzle | DTK Muzzle Brake |  |
| stock | AK End Cap | thickness -10, weight -50 |
| foregrip | EC Universal Front Hand Stop | weight -20 |
| scope | Micro Sight Riser |  |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Pattern down** (certified, price 242,206)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **-70%** | **-35%** | -5% | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Stable Rear Grip | weight 50 |
| barrel | AKM Practical Long Barrel Combo | weight -41 |
| muzzle | Steel Muzzle Brake |  |
| stock | 416 Light Stock | position -4 of ±4, weight 50 |
| foregrip | Resonant MK III Grip | weight 20 |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Pattern H vs V up** (certified, price 277,972)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -2% | **+54%** | +5% | -2% | -2% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Skeleton Grip | weight -50 |
| barrel | AKM Practical Standard Barrel Combo | weight -1 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | AK End Cap | thickness 50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Pattern H vs V down** (certified, price 136,688; shake re-scored 2026-12-21, recorded +2%)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | **-53%** | +5% | -49% | -49% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| barrel | AKM Performance Barrel Combo | weight -10 |
| stock | AK Skeleton Stock | thickness -1, weight -44 |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Kick up** (certified, price 200,299)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +5% | +5% | **+47%** | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Marksman Rear Grip | weight 41 |
| barrel | AKM Transcendent Long Barrel Combo | weight -50 |
| stock | AK End Cap | thickness -50, weight 50 |
| foregrip | Angled Hand Stop | weight 20 |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Kick down** (certified, price 212,489)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | **-35%** | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -48 |
| barrel | AKM Practical Standard Barrel Combo | weight 50 |
| muzzle | DTK Muzzle Brake |  |
| stock | Lightning Rail Stock | thickness 50, weight -50 |
| foregrip | Resonant MKII Foregrip | weight -20 |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Shake up** (best found, price 243,181; the solver's build also had a Practical Weapon Light,
which has no stat effects in any mode and is dropped here: every stat is identical without it)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | +2% | **+41%** | **+41%** | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -50 |
| barrel | AKM Practical Standard Barrel Combo | weight -10 |
| muzzle | Practical Flash Hider |  |
| stock | Lightning Rail Stock | thickness -10, weight -50 |
| foregrip | Phantom Vertical Foregrip | position -3 of ±3 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| scope | VMX Frameless Sight |  |

**AKM Assault Rifle: Shake down** (certified, price 269,458)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -4% | -4% | -5% | **-91%** | **-91%** | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Heavy Tower Grip | weight -10 |
| rearGrip | Stable Grip Base |  |
| barrel | AKM Beaver Long Barrel Combo | weight -49 |
| muzzle | AK Bravefire Suppressor |  |
| stock | AK End Cap | thickness -50, weight -10 |
| foregrip | CR Prism Hand Stop | position -2 of ±2 |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | MEO Micro Sight Riser |  |
| scope | VMX Frameless Sight |  |

### AKM test set without a sight lock (superseded)

All eight tests on one gun, with whatever scope-slot part the solver picked. Same builds as the 2026-12-20 set except shake up, which changed
under the current model.

**AKM Assault Rifle: Pattern up** (certified, price 175,766)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **+51%** | **+51%** | +5% | -4% | -4% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Heavy Tower Grip | weight -50 |
| barrel | AKM Practical Standard Barrel Combo | weight -10 |
| muzzle | DTK Muzzle Brake |  |
| stock | AK End Cap | thickness 32, weight -50 |
| foregrip | Angled Hand Stop | weight -20 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**AKM Assault Rifle: Pattern down** (certified, price 179,357)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| **-70%** | **-35%** | -5% | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Stable Rear Grip | weight 50 |
| barrel | AKM Practical Long Barrel Combo | weight -41 |
| muzzle | Steel Muzzle Brake |  |
| stock | 416 Light Stock | position -4 of ±4, weight 50 |
| foregrip | Resonant MK III Grip | weight 20 |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**AKM Assault Rifle: Pattern H vs V up** (certified, price 179,198)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -50 |
| barrel | AKM Practical Standard Barrel Combo | weight 36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | AK End Cap | thickness 50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |
| scope | Adv. Thermal Fusion Holographic Sight |  |

**AKM Assault Rifle: Pattern H vs V down** (certified, price 73,839; shake re-scored 2026-12-21, recorded +2%)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | **-53%** | +5% | -49% | -49% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| barrel | AKM Performance Barrel Combo | weight -10 |
| stock | AK Skeleton Stock | thickness -1, weight -44 |

**AKM Assault Rifle: Kick up** (certified, price 137,450)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +5% | +5% | **+47%** | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Marksman Rear Grip | weight 41 |
| barrel | AKM Transcendent Long Barrel Combo | weight -50 |
| stock | AK End Cap | thickness -50, weight 50 |
| foregrip | Angled Hand Stop | weight 20 |
| functional | KC Hound Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**AKM Assault Rifle: Kick down** (certified, price 149,640)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | **-35%** | -1% | -1% | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -48 |
| barrel | AKM Practical Standard Barrel Combo | weight 50 |
| muzzle | DTK Muzzle Brake |  |
| stock | Lightning Rail Stock | thickness 50, weight -50 |
| foregrip | Resonant MKII Foregrip | weight -20 |

**AKM Assault Rifle: Shake up** (best found, price 244,593)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| -5% | -5% | +5% | **+41%** | **+41%** | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Skeleton Grip | weight -17 |
| barrel | AKM Beaver Barrel Combo | weight 31 |
| muzzle | Practical Flash Hider |  |
| stock | AK End Cap | thickness 50, weight -50 |
| foregrip | X25U Angled Combat Grip | position -2 of ±2 |
| functional | Hornet Handguard Panel |  |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |

**AKM Assault Rifle: Shake down** (best found, price 231,550)

| Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V |
|---|---|---|---|---|---|---|---|
| +5% | +5% | -5% | **-91%** | **-91%** | 0% | 0% | 0% |

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Heavy Tower Grip | weight -10 |
| rearGrip | Stable Grip Base |  |
| barrel | AKM Transcendent Long Barrel Combo | weight -50 |
| muzzle | Practical Suppressor |  |
| stock | AK End Cap | thickness -50, weight -10 |
| foregrip | CR Prism Hand Stop | position -5 of ±8 |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| functional | KC Hound Handguard Panel |  |
| scope | Recon 1.5/5 Adjustable Scope |  |

Script: `.scratch/recoil-isolation/v2/run4.mjs` (the grouped script below, new output folder); results in
`.scratch/recoil-isolation/v2/<weapon>-sol-grouped-0.05/` (local).

## Summary (2026-12-20, AKM and M4A1)

- **The 11 recoil stats reduce to four elements that can be isolated: pattern size, pattern shape (horizontal against
  vertical), kick and camera shake.** Measured over every part and slider extreme (below), the four kick stats always
  move together, and shake V and H nearly always do. Banding only the other elements, each of the four moves by itself
  with everything else within ±5% of stock: on the AKM pattern +51% / −70%, shape +58% / −53%, kick +47% / −35% and
  shake +41% / −91%. The M4A1 matches, except that no build lowers kick or raises shake within the band.
- **Fire rate and gun kick cannot be isolated.** Fire rate moves only with the Silent Suppressor, which also cuts kick
  32% and raises shake. Gun kick moves only with the compensators, which also cut that axis's pattern, kick and shake.
  Neither can go above stock. Test them as a package, the parts alone (below), not as separate elements.
- *Earlier per-stat runs (kept further down):* asking for each of the 11 stats separately with all the others held to
  ±5% mostly found nothing, because it asked to split stats that only move together.
- **Why kick is one element:** the kick inputs parts write (`GGunkickSpring`, `GGunkickRandom`) scale both axes, and
  only the gun-kick scale splits them by axis. 38 parts in the client data change only horizontal shake, which is why
  shake H is still banded on its own outside the shake group.
- **Fire rate and gun kick can only go down.** No part raises either on these weapons in Operations. Lowest fire rate is
  −13% (Silent Suppressor alone: AKM 600 → 522 RPM, M4A1 800 → 696 RPM). Lowest gun kick is −23% horizontal and −19%
  vertical.

## Elements

| Element | Registry stat (`builder/detailed-stats.mjs`) | What it is |
|---|---|---|
| Pattern V / H | `vertical`, `horizontal` | 20-shot ADS recoil span per axis: where the aim point goes |
| Kick | `springKickVertical`, `randomKickVertical`, `springKickHorizontal`, `randomKickHorizontal` | firing-animation kick of the sight picture (the tables show spring kick V; the other three moved by the same percentage) |
| Shake V / H | `adsCameraShakeVertical`, `adsCameraShakeHorizontal` | ADS camera shake per shot |
| Fire rate | `fireRate` (added 2026-12-20) | nominal RPM: 60 / (fire interval × `GRateOfFire`), times special-fire override factors |
| Gun kick H / V | `gunKickHorizontal`, `gunKickVertical` (added 2026-12-20) | ADS gun-model kick scale (`GGunKick` × `GGunkick` over the weapon's reference) |

Not isolated: **recoil recovery** (`GRecoilRecovery`) moves only with Control; **recoil-row swaps** (27 parts replace
the ADS pattern) change the pattern's shape, not its scale; **firing-animation, fire-shake and additive-animation swaps**
(29, 12 and 9 parts) are not in our kick model (TODO).

## How this was computed

One Custom solve per element and direction, Operations, 10 s each, the element's stat as the only priority entry
(lower or higher). The two kick entries of one axis were listed together. Two variants:

- **No limits:** the element's extreme, everything else free.
- **±5% band:** every other element limited to stock ±5%. The registry has no floors for recoil stats, so the research
  script adds a floor-direction twin of each stat to its scratch copy of the model (`.scratch/recoil-isolation/run2.mjs`).
  This band is research-only; the builder does not offer it.

Every build was re-scored in JavaScript (`objectiveValues`) and its band re-checked there. *Certified* means the solver
proved the value and the build (cheapest, then canonical, among exact ties). *Value optimal* means the build's value
equals the solver's proven bound, but the cheapest of the tied builds was not proven in 10 s. *Best found* has a gap.
Prices are Operations prices. The scripts and full results are in `.scratch/recoil-isolation/` (local).

Two solver fixes came out of this work (2026-12-20, [stall report](../sweeps/accelerated_profile_stalls.md#2026-12-20-custom-recoil-span-entries-tuned-unread-sliders-fixed)):
Custom 20-shot span entries no longer treat kick-only sliders as loss inputs, which took lowest vertical pattern from no
build in 120 s to certified in 12 ms.

## Which builds to test (2026-12-20, AKM and M4A1)

Compare each against the stock weapon (no attachments), same stance, distance and cadence; full-auto ADS for pattern,
kick and shake. Bold cells are the element being pushed; every other cell is leakage.

| Test | Weapon | What changes | Leakage |
|---|---|---|---|
| Pattern bigger / smaller | AKM or M4A1 | pattern V and H +51% / −70% (AKM) | all else within ±5% |
| Pattern shape | AKM or M4A1 | pattern H +58%, V +1% | all else within ±5% |
| Kick up / down | AKM (both), M4A1 (up) | kick +47% / −35% | all else within ±5% |
| Shake up / down | AKM (both), M4A1 (down) | shake +41% / −91% (AKM) | all else within ±5% |
| Fire rate down | either | Silent Suppressor alone: −13% RPM | kick −32%, shake +9% |
| Gun kick down | either | Bastion Horizontal or Sandstorm Vertical Compensator alone: −12% on its axis | that axis's pattern −24%, kick −12%, shake −24% |

## What moves together

`.scratch/recoil-isolation/coupling.mjs` measures each move on its own: one part on stock (a child part against its
host alone), or one slider of that part at its minimum or maximum. That is 402 moves on the AKM and 702 on the M4A1
(Operations). For each pair of stats it records how often a move that changes one by more than 1% also changes the
other, and how closely the two log changes correlate. Both weapons agree:

| Stats | Move together | Correlation | Treat as |
|---|---|---|---|
| Spring and random kick, V and H (4 stats) | 95–100% | 0.9–1.0 | one element: kick |
| Shake V and H | ~90% | 0.9 | one element: shake (banded separately, since some parts move only one) |
| Pattern V and H | 93–95% | 0.6 | same direction, different sizes: pattern size, plus pattern shape |
| Fire rate | 7 moves on the AKM, all the Silent Suppressor | | not separable: kick −32%, shake +9–57% |
| Gun kick H / V | compensators only (21 and 13 moves on the AKM) | | not separable: comes with that axis's pattern, kick and shake |

Moves that change one element only exist for pattern (94 on the AKM, such as rear-grip weight sliders at ±6%), shake
(19, such as the MRGS Skeleton Stock at −52%) and kick (60, such as the barrels' weight sliders at ±4%). Splitting
pattern V from H takes combinations, such as a barrel (the AKM Performance Barrel Combo cuts H 59% and V 16%).

## Grouped isolation (Operations, ±5% band, 2026-12-20 model)

The objective is one stat of the group. The band holds every stat outside the group within ±5% of stock: the pattern
V and H, kick (spring V), shake V and H, fire rate and both gun-kick scales. Stats inside the group are left free.
These are 10 s solves; the empty cases also got 30 s. Script: `.scratch/recoil-isolation/run3.mjs`.

### AKM

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 11.65 | 4.728 | 0.55 | 0.793 | 0.314 | 600 | 1 | 1 | 0 | |
| Pattern up | **+51%** | **+51%** | +5% | -4% | -4% | 0% | 0% | 0% | 175,766 | certified, 0.6 s |
| Pattern down | **-70%** | **-35%** | -5% | -1% | -1% | 0% | 0% | 0% | 179,357 | certified, 0.5 s |
| Pattern H vs V up | +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% | 179,198 | certified, 0.2 s |
| Pattern H vs V down | -5% | **-53%** | +5% | +2% | +2% | 0% | 0% | 0% | 73,839 | best found |
| Kick up | +5% | +5% | **+47%** | -1% | -1% | 0% | 0% | 0% | 137,450 | certified, 0.8 s |
| Kick down | -5% | -5% | **-35%** | -1% | -1% | 0% | 0% | 0% | 149,640 | certified, 5.4 s |
| Shake up | -5% | -5% | +3% | **+41%** | **+41%** | 0% | 0% | 0% | 264,467 | best found |
| Shake down | +5% | +5% | -5% | **-91%** | **-91%** | 0% | 0% | 0% | 231,550 | best found |

**Pattern up** (price 175,766)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Heavy Tower Grip | weight -50 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Practical Standard Barrel Combo | weight -10 |
| muzzle | DTK Muzzle Brake |  |
| stock | AK End Cap | thickness 32, weight -50 |
| foregrip | Angled Hand Stop | weight -20 |

**Pattern down** (price 179,357)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Stable Rear Grip | weight 50 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Practical Long Barrel Combo | weight -41 |
| muzzle | Steel Muzzle Brake |  |
| stock | 416 Light Stock | position 2, weight 50 |
| functional | KC Hound Handguard |  |
| foregrip | Resonant MK III Grip | weight 20 |

**Pattern H vs V up** (price 179,198)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -50 |
| scope | Adv. Thermal Fusion Holographic Sight |  |
| barrel | AKM Practical Standard Barrel Combo | weight 36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | AK End Cap | thickness 50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |

**Pattern H vs V down** (price 73,839)

| Slot | Part | Calibration |
|---|---|---|
| barrel | AKM Performance Barrel Combo | weight -10 |
| stock | AK Skeleton Stock | thickness -1, weight -44 |

**Kick up** (price 137,450)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Marksman Rear Grip | weight 41 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Transcendent Long Barrel Combo | weight -50 |
| stock | AK End Cap | thickness -50, weight 50 |
| functional | KC Hound Handguard |  |
| foregrip | Angled Hand Stop | weight 20 |

**Kick down** (price 149,640)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -48 |
| barrel | AKM Practical Standard Barrel Combo | weight 50 |
| muzzle | DTK Muzzle Brake |  |
| stock | Lightning Rail Stock | thickness 50, weight -50 |
| foregrip | Resonant MKII Foregrip | weight -20 |

**Shake up** (price 264,467)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Skeleton Foregrip | weight -50 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Beaver Barrel Combo | weight -21 |
| stock | Lightning Rail Stock | thickness -10, weight -48 |
| functional | Ranger Handguard |  |
| functional | DD Python Handguard |  |
| functional | DD Python Handguard |  |
| foregrip | Practical Vertical Foregrip | position 0 |
| functional | ZenitCo Charging Handle Cap |  |

**Shake down** (price 231,550)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Heavy Tower Grip | weight -10 |
| rearGrip | Stable Grip Base |  |
| scope | Recon 1.5/5 Adjustable Scope |  |
| barrel | AKM Transcendent Long Barrel Combo | weight -50 |
| muzzle | Practical Suppressor |  |
| stock | AK End Cap | thickness -50, weight -10 |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| foregrip | CR Prism Hand Stop | position 20 |

### M4A1

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 10.48 | 2.425 | 0.55 | 0.645 | 0.2685 | 800 | 1 | 1 | 0 | |
| Pattern up | **+68%** | **+51%** | -1% | +4% | +4% | 0% | 0% | 0% | 148,846 | certified, 1.7 s |
| Pattern down | **-72%** | **-42%** | -5% | -1% | -1% | 0% | 0% | 0% | 201,474 | certified, 0.5 s |
| Pattern H vs V up | +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% | 189,392 | certified, 2.2 s |
| Pattern H vs V down | -5% | **-14%** | -5% | 0% | 0% | 0% | 0% | 0% | 190,995 | best found |
| Kick up | +5% | +5% | **+47%** | -1% | -1% | 0% | 0% | 0% | 133,166 | certified, 6.4 s |
| Kick down |  |  |  |  |  |  |  |  | | no build |
| Shake up |  |  |  |  |  |  |  |  | | no build |
| Shake down | +5% | +5% | -4% | **-92%** | **-92%** | 0% | 0% | 0% | 251,252 | best found |

**Pattern up** (price 148,846)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight -50 |
| barrel | AR SpecOps Integrally Suppressed Combo | weight -10 |
| stock | M4 Recoil Buffer Tube | thickness -10, weight -50 |
| foregrip | EC Universal Front Hand Stop | weight -20 |
| magazine | AR 30-Round Polymer Mag |  |

**Pattern down** (price 201,474)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | M7 Stable Rear Grip | weight 50 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AR Raid Short Barrel Combo | weight -47 |
| muzzle | Steel Muzzle Brake |  |
| stock | M16A4 Stable Stock | thickness -50, weight 50 |
| stock | Universal Cheek Pad | thickness -50, weight 50 |
| functional | Modular Handguard Panel |  |
| foregrip | Resonant MK III Grip | weight 20 |

**Pattern H vs V up** (price 189,392)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | 416 Practical Rear Grip | weight -50 |
| scope | Adv. Thermal Fusion Holographic Sight |  |
| barrel | AR Raid Short Barrel Combo | weight 36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | M4 Recoil Buffer Tube | thickness 50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |

**Pattern H vs V down** (price 190,995)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | 416 Practical Rear Grip | weight -38 |
| scope | Adv. Thermal Fusion Holographic Sight |  |
| barrel | AR Raid Short Barrel Combo | weight -41 |
| muzzle | Practical Flash Hider |  |
| stock | M16A4 Stable Stock | thickness -50, weight -50 |
| stock | Universal Cheek Pad | thickness -50, weight -50 |
| functional | DD Python Handguard |  |
| functional | Ranger Handguard |  |
| foregrip | Folding Grip | position 2 |
| magazine | M4 45-Round Extended Mag |  |

**Kick up** (price 133,166)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | 416 Practical Rear Grip | weight 41 |
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AR Carbon Fiber Barrel Combo | weight -50 |
| stock | M4 Recoil Buffer Tube | thickness -50, weight 50 |
| functional | Ranger Handguard |  |
| foregrip | EC Universal Front Hand Stop | weight 20 |

**Shake down** (price 251,252)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | Marksman D-2 Rear Grip | weight 28 |
| scope | 3/7 Adjustable Scope |  |
| muzzle | Spiral Fire Flash Hider |  |
| stock | Cardinal Stable Stock | stockPadPosition 10 |
| functional | PEQ-2 Red Laser-Light Combo |  |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| foregrip | EC Universal Front Hand Stop | weight 20 |

## Per-stat runs (earlier)

The sections below ask for each of the 11 stats separately. They are kept for the numbers; the grouped builds above
are the ones to test.

### AKM, ±5% band

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 11.65 | 4.728 | 0.55 | 0.793 | 0.314 | 600 | 1 | 1 | 0 | |
| Pattern V max | **+18%** | +5% | +5% | +2% | +2% | 0% | 0% | 0% | 89,725 | best found |
| Pattern V min | **-47%** | -5% | -5% | +4% | +4% | 0% | 0% | 0% | 200,988 | best found |
| Pattern H max | +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% | 179,198 | certified, 2.1 s |
| Pattern H min | -5% | **-53%** | +5% | +2% | +2% | 0% | 0% | 0% | 73,839 | best found |
| Kick (V entries) max | +2% | +2% | **+5%** | +4% | +4% | 0% | 0% | 0% | 153,507 | best found |
| Kick (V entries) min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Kick (H entries) max | +2% | +2% | **+5%** | +4% | +4% | 0% | 0% | 0% | 164,721 | best found |
| Kick (H entries) min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Shake V max | -5% | -5% | +1% | **+4%** | +4% | 0% | 0% | 0% | 85,658 | best found |
| Shake V min | -5% | -5% | -5% | **0%** | 0% | 0% | 0% | 0% | 84,802 | best found |
| Shake H max | -5% | -5% | +1% | +4% | **+4%** | 0% | 0% | 0% | 85,658 | best found |
| Shake H min | -5% | -5% | 0% | 0% | **0%** | 0% | 0% | 0% | 89,672 | best found |
| Fire rate max | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0% | 0 | certified, 12.7 s |
| Fire rate min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Gun kick H max | -5% | -5% | -1% | +4% | +4% | 0% | **0%** | 0% | 60,999 | value optimal |
| Gun kick H min | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0 | certified, 12.8 s |
| Gun kick V max | 0% | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0 | value optimal |
| Gun kick V min | 0% | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0 | certified, 3.9 s |

**Pattern V min** (price 200,988)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | RK-3 Rear Grip | weight -39 |
| scope | Micro Sight Riser |  |
| barrel | AKM Practical Long Barrel Combo | weight -10 |
| muzzle | Steel Muzzle Brake |  |
| stock | Lightning Rail Stock | thickness -49, weight -50 |
| functional | PEQ-2 Red Laser-Light Combo |  |
| foregrip | Resonant MK III Grip | weight -19.6 |

**Pattern H max** (price 179,198)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Practical Rear Grip | weight -50 |
| scope | Adv. Thermal Fusion Holographic Sight |  |
| barrel | AKM Practical Standard Barrel Combo | weight +36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | AK End Cap | thickness +50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |

### AKM, no limits

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 11.65 | 4.728 | 0.55 | 0.793 | 0.314 | 600 | 1 | 1 | 0 | |
| Pattern V max | **+70%** | +70% | +30% | -18% | -18% | 0% | 0% | 0% | 70,756 | certified, 1.9 s |
| Pattern V min | **-84%** | -47% | -29% | -35% | +2% | 0% | 0% | -12% | 240,168 | certified, 1.9 s |
| Pattern H max | +70% | **+70%** | +30% | -18% | -18% | 0% | 0% | 0% | 70,756 | certified, 1.9 s |
| Pattern H min | -45% | **-80%** | -14% | +4% | -21% | 0% | -12% | 0% | 246,920 | certified, 1.9 s |
| Kick (V entries) max | +42% | -4% | **+52%** | +18% | -10% | 0% | -12% | 0% | 126,339 | value optimal |
| Kick (V entries) min | -31% | -31% | **-59%** | -39% | -39% | -13% | 0% | 0% | 203,393 | certified, 4.1 s |
| Kick (H entries) max | +27% | +27% | **+52%** | +28% | +28% | 0% | 0% | 0% | 97,738 | value optimal |
| Kick (H entries) min | -31% | -47% | **-53%** | -20% | -39% | -13% | -12% | 0% | 226,569 | certified, 2.6 s |
| Shake V max | -6% | -6% | +6% | **+41%** | +41% | 0% | 0% | 0% | 133,905 | certified, 7.2 s |
| Shake V min | -16% | -16% | -45% | **-95%** | -95% | 0% | 0% | 0% | 164,733 | certified, 4.3 s |
| Shake H max | -6% | -6% | +6% | +41% | **+41%** | 0% | 0% | 0% | 133,905 | certified, 7.5 s |
| Shake H min | -16% | -16% | -45% | -95% | **-95%** | 0% | 0% | 0% | 164,733 | certified, 2.3 s |
| Fire rate max | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0% | 0 | certified, 3.2 s |
| Fire rate min | 0% | 0% | -32% | +9% | +9% | **-13%** | 0% | 0% | 47,974 | certified, 3.5 s |
| Gun kick H max | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0 | certified, 1.9 s |
| Gun kick H min | -24% | -56% | -6% | -26% | -57% | 0% | **-23%** | 0% | 107,829 | certified, 3.3 s |
| Gun kick V max | 0% | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0 | certified, 3.7 s |
| Gun kick V min | -40% | 0% | -19% | -36% | 0% | 0% | 0% | **-19%** | 79,010 | certified, 3.6 s |

**Kick (V entries) max** (price 126,339)

| Slot | Part | Calibration |
|---|---|---|
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Practical Standard Barrel Combo | weight -50 |
| muzzle | Bastion Horizontal Compensator |  |
| stock | AK End Cap | thickness -50 |
| foregrip | Folding Grip |  |

**Shake V max** (price 133,905)

| Slot | Part | Calibration |
|---|---|---|
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AKM Practical Standard Barrel Combo |  |
| muzzle | AK Practical Compensator |  |
| stock | AK End Cap |  |
| foregrip | Phantom Vertical Foregrip |  |

**Shake V min** (price 164,733)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | AK Marksman Rear Grip |  |
| scope | Recon 1.5/5 Adjustable Scope |  |
| barrel | AKM Beaver Long Barrel Combo |  |
| muzzle | DTK Muzzle Brake |  |
| stock | Cardinal Stable Stock |  |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| foregrip | CR Prism Hand Stop |  |

**Fire rate min** (price 47,974)

| Slot | Part | Calibration |
|---|---|---|
| muzzle | Silent Suppressor |  |

**Gun kick V min** (price 79,010)

| Slot | Part | Calibration |
|---|---|---|
| muzzle | Sandstorm Vertical Compensator |  |
| foregrip | RK-0 Foregrip |  |

### M4A1, ±5% band

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 10.48 | 2.425 | 0.55 | 0.645 | 0.2685 | 800 | 1 | 1 | 0 | |
| Pattern V max | **+17%** | +5% | -3% | +4% | +4% | 0% | 0% | 0% | 169,744 | best found |
| Pattern V min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Pattern H max | +1% | **+58%** | +5% | -5% | -5% | 0% | 0% | 0% | 189,392 | certified, 4.0 s |
| Pattern H min | -5% | **-14%** | -5% | +4% | +4% | 0% | 0% | 0% | 175,127 | best found |
| Kick (V entries) max |  |  |  |  |  |  |  |  | | no build in 10 s |
| Kick (V entries) min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Kick (H entries) max |  |  |  |  |  |  |  |  | | no build in 10 s |
| Kick (H entries) min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Shake V max |  |  |  |  |  |  |  |  | | no build in 10 s |
| Shake V min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Shake H max |  |  |  |  |  |  |  |  | | no build in 10 s |
| Shake H min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Fire rate max | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0% | 0 | certified, 5.8 s |
| Fire rate min |  |  |  |  |  |  |  |  | | no build in 10 s |
| Gun kick H max | -5% | -5% | -3% | 0% | 0% | 0% | **0%** | 0% | 175,746 | value optimal |
| Gun kick H min | -5% | -5% | -4% | +2% | +2% | 0% | **0%** | 0% | 110,865 | value optimal |
| Gun kick V max | +5% | +5% | +5% | +4% | +4% | 0% | 0% | **0%** | 57,640 | value optimal |
| Gun kick V min | -4% | -4% | -3% | 0% | 0% | 0% | 0% | **0%** | 102,505 | value optimal |

**Pattern V max** (price 169,744)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | 416 Practical Rear Grip | weight +42 |
| scope | Holographic Sight |  |
| barrel | AR SpecOps Integrally Suppressed Combo | weight -10 |
| stock | M4 Recoil Buffer Tube | thickness -10, weight +50 |
| functional | KC Hound Handguard |  |
| functional | KC Hound Handguard |  |
| functional | Modular Handguard Panel |  |
| functional | Modular Handguard Panel |  |
| foregrip | EC Universal Front Hand Stop | weight +19.2 |
| magazine | AR 30-Round Polymer Mag |  |

**Pattern H max** (price 189,392)

| Slot | Part | Calibration |
|---|---|---|
| rearGrip | 416 Practical Rear Grip | weight -50 |
| scope | Adv. Thermal Fusion Holographic Sight |  |
| barrel | AR Raid Short Barrel Combo | weight +36 |
| muzzle | Spiral Fire Flash Hider |  |
| stock | M4 Recoil Buffer Tube | thickness +50, weight -50 |
| foregrip | Resonant MK III Grip | weight -20 |

### M4A1, no limits

| Build | Pattern V | Pattern H | Kick | Shake V | Shake H | Fire rate | Gun kick H | Gun kick V | Price | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock | 10.48 | 2.425 | 0.55 | 0.645 | 0.2685 | 800 | 1 | 1 | 0 | |
| Pattern V max | **+70%** | +54% | +30% | -9% | -9% | 0% | 0% | 0% | 19,980 | certified, 2.7 s |
| Pattern V min | **-90%** | -65% | -43% | -85% | -77% | 0% | 0% | -12% | 276,453 | certified, 2.4 s |
| Pattern H max | +12% | **+76%** | +30% | 0% | 0% | 0% | 0% | 0% | 60,613 | certified, 4.8 s |
| Pattern H min | -64% | **-86%** | -34% | -84% | -90% | 0% | -23% | 0% | 280,007 | best found |
| Kick (V entries) max | +27% | +27% | **+52%** | +20% | +20% | 0% | 0% | 0% | 166,312 | value optimal |
| Kick (V entries) min | -70% | -70% | **-66%** | -84% | -84% | 0% | 0% | 0% | 266,489 | certified, 2.6 s |
| Kick (H entries) max | +27% | +27% | **+52%** | +28% | +28% | 0% | 0% | 0% | 149,791 | value optimal |
| Kick (H entries) min | -70% | -70% | **-66%** | -84% | -84% | 0% | 0% | 0% | 266,489 | certified, 4.4 s |
| Shake V max | -47% | -47% | -11% | **+41%** | +41% | 0% | 0% | 0% | 158,685 | certified, 8.7 s |
| Shake V min | -35% | -14% | -36% | **-95%** | -93% | 0% | 0% | -12% | 169,462 | value optimal |
| Shake H max | -47% | -47% | -11% | +41% | **+41%** | 0% | 0% | 0% | 158,685 | certified, 8.4 s |
| Shake H min | -20% | -40% | -30% | -93% | **-95%** | 0% | -12% | 0% | 184,821 | value optimal |
| Fire rate max | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0% | 0 | certified, 2.6 s |
| Fire rate min | 0% | 0% | -32% | +9% | +9% | **-13%** | 0% | 0% | 47,974 | certified, 2.6 s |
| Gun kick H max | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0% | 0 | certified, 2.6 s |
| Gun kick H min | 0% | -48% | 0% | 0% | -42% | 0% | **-23%** | 0% | 94,713 | certified, 2.6 s |
| Gun kick V max | 0% | 0% | 0% | 0% | 0% | 0% | 0% | **0%** | 0 | certified, 2.9 s |
| Gun kick V min | -40% | 0% | -19% | -36% | 0% | 0% | 0% | **-19%** | 79,010 | certified, 2.6 s |

**Shake V max** (price 158,685)

| Slot | Part | Calibration |
|---|---|---|
| scope | Multi-Purpose Tactical Riser |  |
| scope | Micro Sight Riser |  |
| barrel | AR Raid Short Barrel Combo |  |
| muzzle | Steel Muzzle Brake |  |
| stock | 416 Light Stock |  |
| foregrip | X25U Angled Combat Grip |  |

**Fire rate min** (price 47,974)

| Slot | Part | Calibration |
|---|---|---|
| muzzle | Silent Suppressor |  |

**Gun kick H min** (price 94,713)

| Slot | Part | Calibration |
|---|---|---|
| muzzle | Bastion Horizontal Compensator |  |
| foregrip | Secret Order Bevel Foregrip |  |

## Open

- **Banded solves:** the grouped bands (8 two-sided limits) mostly solve; on the M4A1, kick down and shake up found no
  build in 30 s, and the per-stat bands (18 limits) mostly find nothing. Under stat limits each pinned tuning searches
  every limit at once, which is the next solver weak spot. The floor twins are a scratch workaround outside the registry.
- **Exact ties and tie-break entries (fixed 2026-12-20):** without the band, 29 of 36 builds now certify within 10 s, and
  an ADS-time tie-break no longer stalls. The fix and the cases still open, such as M4A1 lowest shake, kick max and Gun
  Stability, are in [the stall log](../sweeps/accelerated_profile_stalls.md#2026-12-20-custom-exact-ties-and-tie-break-entries-fixed-in-part).
- **Fire rate** is the nominal rate; variable fire-rate schedules (AN-94 opening) are not in it.
- These are source-model values; the in-game comparison is the [client validation item](../../TODO.md) for perceived
  recoil.
