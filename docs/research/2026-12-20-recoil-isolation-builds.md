# Recoil isolation builds for in-game testing (2026-12-20)

Which builds move **one** recoil element at a time, so a player can feel what each element does? This note answers it for
the AKM (`18010000006`) and M4A1 (`18010000001`) in Operations. Each element was pushed to its highest and lowest value
with the Accelerated solver's Custom objective, with and without a band that holds every other element near stock.
Grouping the stats that always move together (next section) makes four elements isolatable. The tables show exactly how
far every element moved, so a test can account for what leaks.

## Summary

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

## Which builds to test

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

## Grouped isolation (Operations, ±5% band)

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
