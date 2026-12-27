# Does sprint-to-fire matter? (2026-12-27)

Part of the [acceptable recoil study](../superpowers/specs/2026-12-27-acceptable-recoil-design.md). Operations, no budget, stock fire rate, current export, solved under `perceived-v6`. Scripts: `.scratch/acceptable-recoil/`, results in its `v6/` folder.

**It is felt, and it goes into the study's measure, but it barely changes builds.** The user picked the build with 94 ms less, "obvious if we are deliberately looking for it"; counting it saves at most 16 ms.

## What moves it

Only Handling points, in Operations. Over every single part and slider change on 70 weapon entries, it moved the same way as ADS time in all 39,057 part changes that moved it. No slider moves it; 27,388 slider moves changed ADS time. A few parts cut ADS time directly and leave it alone. The client gives the M4A1 and AKM the same value after a normal and a super sprint (0.21 s). It holds no field that says whether the delay runs before ADS or during it.

## Does counting it change the builds?

Fastest build under a recoil cap, with and without sprint-to-fire. "With" counts ADS time plus sprint-to-fire in milliseconds as half, ADS movement speed as the other half. All certified, native replay identical. The search stops within 2% of the best measure, so small differences either way are noise.

- **At today's 2% cap:** nothing gained. Sprint-to-fire is within 2 ms on all eight guns; the only part changes are one added handguard panel on the AKM and the Vector.
- **At 2 times the steadiest build's felt recoil:**

| Gun | Sprint-to-fire without / with | ADS time without / with | ADS move speed without / with |
|---|---|---|---|
| M4A1 | 67 / 66 ms | 159 / 158 ms | 3.43 / 3.45 m/s |
| AKM | 63 / 63 | 138 / 141 | 3.76 / 3.71 |
| MP5 | 32 / 32 | 118 / 118 | 4.18 / 4.18 |
| Vector | 33 / 33 | 118 / 118 | 4.14 / 4.14 |
| SCAR-H | 66 / 50 | 142 / 150 | 3.33 / 3.38 |
| M249 | 75 / 75 | 117 / 117 | 3.19 / 3.19 |
| M14 | 68 / 68 | 146 / 144 | 3.33 / 3.33 |
| ASh-12 | 63 / 63 | 146 / 154 | 2.93 / 2.93 |

The most it saves is 16 ms.

## In-game test (2026-12-27)

**Result (user, feel only):** "Y gets me sooner, obvious if we are deliberately looking for it". Y has 94 ms less. One player, not blind to the parts, and told beforehand that the builds differ in sprint-to-fire. Client version, exact place and number of runs not recorded. So 94 ms can be felt when looked for; whether it is noticed in normal play, and the smallest gap that can be felt, are unknown.

**Not recorded on video:** whether the delay runs before ADS or during it. Adding the two in milliseconds assumes it runs before.

AKM, Operations, Holographic Sight, sight sliders at default, full auto. Found by random search (Best found as a match, not as a build).

| | X | Y |
|---|---|---|
| Barrel | AKM Beaver Long Barrel Combo: length -8.8, weight -13 | AKM Practical Standard Barrel Combo: length 0, weight +23 |
| Muzzle | FFC Double Port Muzzle Brake | FFC Double Port Muzzle Brake |
| Stock | Practical Tactical Stock: position -4, weight +48 | MRGS Skeleton Stock: both sliders 0 |
| Rear grip | RK-3 Rear Grip: thickness +9.2, weight -2 | AK Practical Rear Grip: thickness 0, weight +27 |
| Foregrip | Phantom Vertical Foregrip: thickness -6.4, position -2 | Secret Order Bevel Foregrip: thickness 0, weight +13.6 |
| **Sprint-to-fire** | **236 ms** | **142 ms** |
| ADS time | 290 ms | 291 ms |
| ADS movement speed | 1.84 m/s | 1.88 m/s |
| Recoil score (own stock = 100) | 40.6 | 39.5 |
| Kick (sideways doubled) / camera shake | 1.418 / 0.528 | 1.386 / 0.513 |
| Breathing / movement sway | 0.37° / 0.78 × | 0.35° / 0.80 × |

Left over: X has 20% more muzzle velocity (628 against 525 m/s), so test within 15 m.

1. **Feel, before any numbers.** Sprint around a corner, aim, shoot a target within 15 m; about ten times per build. "Which one gets you shooting sooner, or no difference?"
2. **Recording**, 60 FPS, five tries per build and case. Measured from the first frame the gun leaves its sprint pose to the first muzzle flash.

| Case | X | Y | Says |
|---|---|---|---|
| Sprint, then hold fire without aiming | about 236 ms | about 142 ms | the stat works in game |
| Sprint, then hold aim and fire together | see below | see below | whether the delay hides behind ADS |

For the second case, if both run at once the first fully aimed shot comes at about 290 ms on both builds. If the delay runs first, it comes at about 526 against 433 ms. A shot before the sight is up shows the delay alone and has to be read from the sight picture.

**What each answer changes.** 94 ms is almost six times the most the solver saved above. No difference felt: sprint-to-fire stays out of the measure. Y clearly sooner: it goes in, as ADS time plus sprint-to-fire (**this one**).
