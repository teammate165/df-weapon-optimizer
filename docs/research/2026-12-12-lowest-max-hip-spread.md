# Lowest maximum hip spread for every weapon (2026-12-12)

How low can each weapon's **maximum hip-fire spread** go with ordinary attachments and tuning? This note answers it for all
69 weapons in Detonation and Operations, using the Accelerated (local) solver's Custom objective.

## Summary

- **Every weapon improves a lot.** The median weapon's maximum hip spread drops by 62% in both modes (range 20–76%).
  QSZ-92G improves least (5.000° → 4.004°); MK4 improves most in Detonation (6.00° → 1.46°).
- **Lowest overall:** Compound Bow 0.853° and Lever-Action Rifle 1.099° (both modes), then S12K (1.245° Detonation, 1.200°
  Operations).
- **137 of 138 results are certified** (proven lowest). **SR-25 Operations is Best found**: 2.666°, at most 0.27° above
  the true lowest (600 s limit).
- **The same few parts show up everywhere:** PEQ-2 Red Laser-Light Combo (62 of 69 builds in each mode), Hornet Handguard
  panels (51 Detonation, 50 Operations), EC Universal Front Hand Stop, AR Heavy Tower Grip with Balanced Grip Base. They
  all add Accuracy, which lowers maximum hip spread. Weapons with a part that swaps the hip-spread profile itself (such
  as M4A1's AR SpecOps Integrally Suppressed Combo) use it.
- **Operations vs Detonation:** Operations is lower for 23 weapons, the same for 41, and higher for 5 (MK4, Thompson,
  QJB 201, M14, SR-25). Operations runs under the 300,000 default budget; whether the budget or Operations' part list
  causes the 5 was not checked.

## How this was computed

Request: Custom preset, priority list `[{"stat":"hipMaxSpread","direction":"lower"}]` (Maximum hip spread, lower is
better), run by `node tools/custom_objective_sweep.mjs --objective '[{"stat":"hipMaxSpread","direction":"lower"}]'
--modes bd,sol --seconds 600 --out .scratch/hip-min-custom` (138 solves, 67 min). Maximum hip spread is the registry stat
`hipMaxSpread` (`builder/detailed-stats.mjs`): the waist spread profile's horizontal maximum through the
`GSpread_Hip_Continuous` Accuracy curve. Each solve searches every legal attachment layout and tuning position
exhaustively; *certified* means the solver proved no build is lower, and each build was replayed through the JS
calculator bit for bit. Operations uses the 300,000 default budget; Detonation has no budget. Ties on the exact value go
to the cheaper build, then to a fixed canonical order. M4A1 matches the earlier independent check (Accuracy-floor
bisection with and without the profile-swap part): 1.881° Detonation, 1.866° Operations.

"Better by" is the drop from the stock build. "Cost" is the build's price (Detonation points; Operations price). No
lowest build needs a tuning change: the solver omits controls that do not change the result, and every row came back
with none, so no tunes are listed.

## Detonation

69 weapons solved.

| # | Weapon | Class | Stock | Lowest | Better by | Label | Cost (points) | Build |
|---|---|---|---|---|---|---|---|---|
| 1 | Compound Bow | Special | 1.500° | 0.853° | 43.2% | certified | 240 | Compound Bow Enhanced Grip Piece; Compound Bow Competition Stabilizer |
| 2 | Lever-Action Rifle | Marksman rifle | 3.500° | 1.099° | 68.6% | certified | 540 | LA Rifle Bullpup Rear Grip; LA Rifle Pioneer Barrel; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 3 | S12K Shotgun | Shotgun | 3.600° | 1.245° | 65.4% | certified | 560 | S12K Practical Long Barrel Combo; Shotgun Practical Choke; AK Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AK Heavy Tower Grip; Balanced Grip Base |
| 4 | 725 Double Barrel Shotgun | Shotgun | 2.500° | 1.275° | 49.0% | certified | 560 | 725 Double-Barrel Shotgun Falcon Long Barrel; 725 Double-Barrel Shotgun Governor Short Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 5 | M870 Shotgun | Shotgun | 3.000° | 1.306° | 56.5% | certified | 540 | M870 Rail Handguard; M870 Extended Barrel; Shotgun Practical Choke; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 6 | M1014 Shotgun | Shotgun | 3.200° | 1.393° | 56.5% | certified | 560 | M1014 Rail Handguard; QR High-Performance Stock; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2; Shotgun Vortex Choke |
| 7 | MK4 Submachine Gun | SMG | 6.000° | 1.458° | 75.7% | certified | 740 | M4 Recoil Buffer Tube; EC Universal Front Hand Stop; MK4 Deep Space Chrome Barrel; Cobweb Titanium Muzzle Break; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip |
| 8 | Thompson Submachine Gun | SMG | 4.250° | 1.530° | 64.0% | certified | 940 | Thompson Adv. Frame System; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; Thompson Wooden Anti-Slip Rear Grip |
| 9 | SR-3M Compact Assault Rifle | SMG | 3.950° | 1.557° | 60.6% | certified | 760 | SR-3M Cast Steel Tactical Barrel; DTK Muzzle Brake; SR-3M Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AK Heavy Tower Grip |
| 10 | MP5 Submachine Gun | SMG | 4.000° | 1.576° | 60.6% | certified | 600 | MP5 Stealth Short Barrel Combo; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 11 | AR-57 Assault Rifle | Assault rifle | 4.500° | 1.620° | 64.0% | certified | 780 | QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 12 | SMG-45 Submachine Gun | SMG | 3.950° | 1.635° | 58.6% | certified | 520 | SMG-45 Fission Long Barrel; SMG-45 Bolt Cover; ZFSG Tactical Grip; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AR Heavy Tower Grip; Balanced Grip Base |
| 13 | FS-12 Shotgun | Shotgun | 3.800° | 1.654° | 56.5% | certified | 640 | QR High-Performance Stock; Multi-Purpose Tactical Riser; FS-12 Ergo Handguard; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Shotgun Vortex Choke; Balanced Grip Base |
| 14 | K416 Assault Rifle | Assault rifle | 5.500° | 1.833° | 66.7% | certified | 820 | Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 15 | AK-12 Assault Rifle | Assault rifle | 5.700° | 1.840° | 67.7% | certified | 800 | AK-12 Frontline Long Barrel; DTK Muzzle Brake; AK Bolt Cover; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 16 | UZI Submachine Gun | SMG | 4.250° | 1.850° | 56.5% | certified | 520 | UZI Assault Standard Barrel; Cobweb Titanium Muzzle Break; UZI Bolt Cover; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 17 | MK47 Battle Rifle | Assault rifle | 5.600° | 1.866° | 66.7% | certified | 800 | DTK Muzzle Brake; QR High-Performance Stock; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 18 | M4A1 Assault Rifle | Assault rifle | 5.600° | 1.881° | 66.4% | certified | 780 | AR SpecOps Integrally Suppressed Combo; M4 Recoil Buffer Tube; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 19 | MCX LT Assault Rifle | Assault rifle | 5.500° | 1.902° | 65.4% | certified | 820 | QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 20 | AKM Assault Rifle | Assault rifle | 5.750° | 1.916° | 66.7% | certified | 780 | AKM Beaver Barrel Combo; DTK Muzzle Brake; AK Bolt Cover; EC Universal Front Hand Stop; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 21 | CI-19 Assault Rifle | Assault rifle | 5.450° | 1.962° | 64.0% | certified | 760 | CI-19 Leopard Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 22 | Vector Submachine Gun | SMG | 5.000° | 1.971° | 60.6% | certified | 740 | Vector Rail Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 23 | Vityaz Submachine Gun | SMG | 5.000° | 1.971° | 60.6% | certified | 540 | Vityaz Tactical Barrel; Russian SMG Precision Suppressor; AK Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2; AK Heavy Tower Grip |
| 24 | M16A4 Assault Rifle | Assault rifle | 5.700° | 1.971° | 65.4% | certified | 580 | AR Standard Barrel Combo; Cobweb Titanium Muzzle Break; M4 Recoil Buffer Tube; ZFSG Tactical Grip; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip |
| 25 | CAR-15 Assault Rifle | Assault rifle | 5.900° | 2.040° | 65.4% | certified | 580 | AR Standard Barrel Combo; Cobweb Titanium Muzzle Break; M4 Recoil Buffer Tube; ZFSG Tactical Grip; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip |
| 26 | MP7 Submachine Gun | SMG | 6.000° | 2.069° | 65.5% | certified | 920 | MP7 Lunar Chrome Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; MP7 Balanced Rear Grip |
| 27 | QJB 201 Light Machine Gun | LMG | 6.625° | 2.081° | 68.6% | certified | 940 | QJB201 Newtype Fang Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; QJB201 Newtype Rapid Gas Block |
| 28 | AN-94 Assault Rifle | Assault rifle | 5.800° | 2.088° | 64.0% | certified | 760 | AN-94 Assault Rifle Quick Release Short Barrel; DTK Muzzle Brake; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 29 | K437 Assault Rifle | Assault rifle | 5.800° | 2.088° | 64.0% | certified | 800 | QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 30 | P90 Submachine Gun | SMG | 4.200° | 2.143° | 49.0% | certified | 520 | P90 Cheatah Heavy Barrel; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 31 | M249 Light Machine Gun | LMG | 6.250° | 2.161° | 65.4% | certified | 740 | M249 Military Rail Handguard; M249 Gulf Short Barrel; Cobweb Titanium Muzzle Break; M249 Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6 |
| 32 | SG 552 Assault Rifle | Assault rifle | 5.800° | 2.182° | 62.4% | certified | 580 | SG552 Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; AR Heavy Tower Grip; SG552 Knight Heavy Barrel; Balanced Grip Base |
| 33 | PKM General Machine Gun | LMG | 6.850° | 2.211° | 67.7% | certified | 880 | HVK Bullpup Kit; DTK Muzzle Brake; EC Universal Front Hand Stop; Hornet Handguard ×5; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 34 | M14 Marksman Rifle | Marksman rifle | 6.400° | 2.213° | 65.4% | certified | 940 | M14 Adv. Frame System; M14 Whisper Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 35 | AS Val Assault Rifle | Assault rifle | 4.850° | 2.224° | 54.1% | certified | 560 | QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 36 | AKS-74 Assault Rifle | Assault rifle | 6.000° | 2.257° | 62.4% | certified | 600 | AKS-74 Lower Rail Handguard; AKS-74 Upper Rail Handguard; AK Bolt Cover; EC Universal Front Hand Stop; DTK Muzzle Brake; PEQ-2 Red Laser-Light Combo |
| 37 | M7 Battle Rifle | Assault rifle | 7.000° | 2.259° | 67.7% | certified | 920 | M7 Lizard Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base; Hornet Handguard ×2 |
| 38 | Bizon Submachine Gun | SMG | 4.675° | 2.261° | 51.6% | certified | 520 | Bizon Paratrooper Short Barrel; Russian SMG Precision Suppressor; AK Bolt Cover; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 39 | KC17 Assault Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 780 | QR High-Performance Stock; EC Universal Front Hand Stop; DTK Muzzle Brake; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 40 | SCAR-H Battle Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 800 | SCARH Type-0 Short Barrel; Cobweb Titanium Muzzle Break; SCAR-H Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3; AR Heavy Tower Grip; Balanced Grip Base |
| 41 | MDR Assault Rifle | Assault rifle | 6.400° | 2.407° | 62.4% | certified | 720 | Cobweb Titanium Muzzle Break; MDR.308 Cheek Pad; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base; Hornet Handguard ×2 |
| 42 | QCQ171 Submachine Gun | SMG | 6.250° | 2.463° | 60.6% | certified | 640 | Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 43 | M250 General Machine Gun | LMG | 6.850° | 2.466° | 64.0% | certified | 900 | M250 Sentinel Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Hornet Handguard; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 44 | ASh-12 Battle Rifle | Assault rifle | 7.000° | 2.520° | 64.0% | certified | 800 | ASh-12 CQB Short Barrel; Titan Compensator; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×3; ASh-12 Skeleton Stock; PEQ-2 Red Laser-Light Combo |
| 45 | RM277 Assault Rifle | Assault rifle | 6.800° | 2.558° | 62.4% | certified | 680 | EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; RM277 Heavy Integral Barrel; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 46 | G3 Battle Rifle | Assault rifle | 6.850° | 2.577° | 62.4% | certified | 540 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; MP5 Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 47 | PTR-32 Assault Rifle | Assault rifle | 6.850° | 2.577° | 62.4% | certified | 540 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; MP5 Bolt Cover; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 48 | SR-25 Marksman Rifle | Marksman rifle | 8.000° | 2.582° | 67.7% | certified | 960 | QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; AR Heavy Tower Grip; SR-25 Zephyr Long Barrel; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 49 | PSG-1 Marksman Rifle | Marksman rifle | 8.000° | 2.766° | 65.4% | certified | 780 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 50 | SVCH Marksman Rifle | Marksman rifle | 8.000° | 3.009° | 62.4% | certified | 860 | SVCH Assault Short Handguard; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; Cobweb Titanium Muzzle Break |
| 51 | AUG Assault Rifle | Assault rifle | 5.750° | 3.096° | 46.1% | certified | 440 | Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard; PEQ-2 Red Laser-Light Combo |
| 52 | SVD Sniper Rifle | Marksman rifle | 8.000° | 3.153° | 60.6% | certified | 740 | SVD Rail Handguard; SVD Grip Adapter; QR High-Performance Stock; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AK Heavy Tower Grip; Balanced Grip Base |
| 53 | QBZ95-1 Assault Rifle | Assault rifle | 5.700° | 3.240° | 43.2% | certified | 560 | 95 Longbow Platform Kit; QBZ95-1 Practical Short Barrel; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 54 | 93R | Pistol | 4.800° | 3.385° | 29.5% | certified | 160 | JAD Underbarrel Laser; 93R Practical Light Barrel |
| 55 | G17 | Pistol | 5.000° | 3.527° | 29.5% | certified | 140 | JAD Underbarrel Laser; G17 Light Barrel |
| 56 | G18 | Pistol | 4.500° | 3.603° | 19.9% | certified | 80 | JAD Underbarrel Laser |
| 57 | Mini-14 Marksman Rifle | Marksman rifle | 8.000° | 3.669° | 54.1% | certified | 580 | Mini-14 Adv. Frame System; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×2; PEQ-2 Red Laser-Light Combo |
| 58 | SKS Marksman Rifle | Marksman rifle | 8.750° | 3.809° | 56.5% | certified | 600 | SKS Advanced Handguard; QR High-Performance Stock; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3; AK Heavy Tower Grip |
| 59 | SR9 Marksman Rifle | Marksman rifle | 8.750° | 3.809° | 56.5% | certified | 500 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 60 | Desert Eagle | Pistol | 6.250° | 4.000° | 36.0% | certified | 160 | Deagle Skeleton Competition Kit |
| 61 | QSZ-92G | Pistol | 5.000° | 4.004° | 19.9% | certified | 80 | JAD Underbarrel Laser |
| 62 | .357 Revolver | Pistol | 7.500° | 4.039° | 46.1% | certified | 200 | .357 Revolver Zephyr Barrel; ZFSG Tactical Grip; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 63 | M1911 | Pistol | 5.275° | 4.224° | 19.9% | certified | 80 | JAD Underbarrel Laser |
| 64 | Barrett M82 Sniper Rifle | Sniper rifle | 10.000° | 4.354° | 56.5% | certified | 760 | EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard; AR Heavy Tower Grip; Crocodile Barrel Combo; AMR-HT Hollow Stock; Balanced Grip Base |
| 65 | M700 Sniper Rifle | Sniper rifle | 10.000° | 4.586° | 54.1% | certified | 640 | M700 Adv. Frame System; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 66 | VSS Marksman Rifle | Marksman rifle | 7.500° | 4.745° | 36.7% | certified | 240 | EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 67 | SV-98 Sniper Rifle | Sniper rifle | 10.000° | 6.671° | 33.3% | certified | 220 | Hornet Handguard; PEQ-2 Red Laser-Light Combo; SV-98 Agile Short Barrel |
| 68 | AWM Sniper Rifle | Sniper rifle | 10.000° | 7.053° | 29.5% | certified | 280 | AWM M-Lok Kit; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 69 | R93 Sniper Rifle | Sniper rifle | 10.000° | 7.053° | 29.5% | certified | 220 | Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; R93 Lightweight Short Barrel |

## Operations

69 weapons solved.

| # | Weapon | Class | Stock | Lowest | Better by | Label | Cost (price) | Build |
|---|---|---|---|---|---|---|---|---|
| 1 | Compound Bow | Special | 1.500° | 0.853° | 43.2% | certified | 33481 | Compound Bow Enhanced Grip Piece; Compound Bow Competition Stabilizer |
| 2 | Lever-Action Rifle | Marksman rifle | 3.500° | 1.099° | 68.6% | certified | 204566 | LA Rifle Bullpup Rear Grip; LA Rifle Pioneer Barrel; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 3 | S12K Shotgun | Shotgun | 3.600° | 1.200° | 66.7% | certified | 251741 | S12K Practical Long Barrel Combo; Shotgun Practical Choke; AK Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AK Heavy Tower Grip; Balanced Grip Base |
| 4 | M870 Shotgun | Shotgun | 3.000° | 1.242° | 58.6% | certified | 207538 | M870 Rail Handguard; M870 Extended Barrel; Shotgun Vortex Choke; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 5 | 725 Double Barrel Shotgun | Shotgun | 2.500° | 1.275° | 49.0% | certified | 154077 | 725 Double-Barrel Shotgun Falcon Long Barrel; 725 Double-Barrel Shotgun Governor Short Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 6 | M1014 Shotgun | Shotgun | 3.200° | 1.324° | 58.6% | certified | 245017 | M1014 Rail Handguard; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2; Shotgun Vortex Choke |
| 7 | SMG-45 Submachine Gun | SMG | 3.950° | 1.486° | 62.4% | certified | 292534 | SMG-45 Fission Long Barrel; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AR Heavy Tower Grip; Balanced Grip Base |
| 8 | SR-3M Compact Assault Rifle | SMG | 3.950° | 1.486° | 62.4% | certified | 292099 | SR-3M Cast Steel Tactical Barrel; DTK Muzzle Brake; SR-3M Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AK Heavy Tower Grip; Balanced Grip Base |
| 9 | MK4 Submachine Gun | SMG | 6.000° | 1.500° | 75.0% | certified | 254084 | QR High-Performance Stock; EC Universal Front Hand Stop; Hornet Handguard; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 10 | MP5 Submachine Gun | SMG | 4.000° | 1.576° | 60.6% | certified | 224898 | MP5 Stealth Short Barrel Combo; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 11 | AR-57 Assault Rifle | Assault rifle | 4.500° | 1.620° | 64.0% | certified | 265362 | QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 12 | FS-12 Shotgun | Shotgun | 3.800° | 1.654° | 56.5% | certified | 253041 | QR High-Performance Stock; Multi-Purpose Tactical Riser; FS-12 Ergo Handguard; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Shotgun Vortex Choke; Balanced Grip Base |
| 13 | Thompson Submachine Gun | SMG | 4.250° | 1.675° | 60.6% | certified | 225086 | Thompson Extended Handguard; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; Thompson Wooden Anti-Slip Rear Grip |
| 14 | UZI Submachine Gun | SMG | 4.250° | 1.759° | 58.6% | certified | 215966 | UZI Assault Standard Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 15 | M16A4 Assault Rifle | Assault rifle | 5.700° | 1.791° | 68.6% | certified | 282849 | AR Standard Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 16 | Vityaz Submachine Gun | SMG | 5.000° | 1.800° | 64.0% | certified | 293328 | Vityaz Tactical Barrel; Russian SMG Precision Suppressor; AK Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2; AK Heavy Tower Grip; Balanced Grip Base |
| 17 | K416 Assault Rifle | Assault rifle | 5.500° | 1.833° | 66.7% | certified | 276640 | Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 18 | AKM Assault Rifle | Assault rifle | 5.750° | 1.834° | 68.1% | certified | 299138 | AKM Performance Barrel Combo; DTK Muzzle Brake; QR High-Performance Stock; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 19 | AK-12 Assault Rifle | Assault rifle | 5.700° | 1.840° | 67.7% | certified | 257346 | AK-12 Frontline Long Barrel; DTK Muzzle Brake; AK Bolt Cover; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 20 | CAR-15 Assault Rifle | Assault rifle | 5.900° | 1.853° | 68.6% | certified | 282849 | AR Standard Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 21 | M4A1 Assault Rifle | Assault rifle | 5.600° | 1.866° | 66.7% | certified | 276640 | Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 22 | MK47 Battle Rifle | Assault rifle | 5.600° | 1.866° | 66.7% | certified | 251761 | DTK Muzzle Brake; QR High-Performance Stock; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 23 | MCX LT Assault Rifle | Assault rifle | 5.500° | 1.902° | 65.4% | certified | 296286 | QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 24 | SG 552 Assault Rifle | Assault rifle | 5.800° | 1.933° | 66.7% | certified | 291098 | SG552 Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; AR Heavy Tower Grip; SG552 Knight Heavy Barrel; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 25 | CI-19 Assault Rifle | Assault rifle | 5.450° | 1.962° | 64.0% | certified | 254428 | CI-19 Leopard Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 26 | Vector Submachine Gun | SMG | 5.000° | 1.971° | 60.6% | certified | 237822 | Vector Rail Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 27 | AKS-74 Assault Rifle | Assault rifle | 6.000° | 2.000° | 66.7% | certified | 293382 | AKS-74 Lower Rail Handguard; AKS-74 Upper Rail Handguard; QR High-Performance Stock; EC Universal Front Hand Stop; DTK Muzzle Brake; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 28 | AN-94 Assault Rifle | Assault rifle | 5.800° | 2.005° | 65.4% | certified | 272357 | AN-94 Assault Rifle Quick Release Short Barrel; DTK Muzzle Brake; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2; AK Heavy Tower Grip |
| 29 | MP7 Submachine Gun | SMG | 6.000° | 2.069° | 65.5% | certified | 287636 | MP7 Lunar Chrome Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; MP7 Balanced Rear Grip |
| 30 | M249 Light Machine Gun | LMG | 6.250° | 2.083° | 66.7% | certified | 262048 | M249 Military Rail Handguard; M249 Gulf Short Barrel; Cobweb Titanium Muzzle Break; M249 Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6 |
| 31 | K437 Assault Rifle | Assault rifle | 5.800° | 2.088° | 64.0% | certified | 290647 | QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 32 | P90 Submachine Gun | SMG | 4.200° | 2.143° | 49.0% | certified | 193351 | P90 Cheatah Heavy Barrel; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 33 | Bizon Submachine Gun | SMG | 4.675° | 2.144° | 54.1% | certified | 266354 | Bizon Paratrooper Short Barrel; Russian SMG Precision Suppressor; QR High-Performance Stock; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 34 | QJB 201 Light Machine Gun | LMG | 6.625° | 2.208° | 66.7% | certified | 284487 | QJB201 Newtype Fang Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5 |
| 35 | PKM General Machine Gun | LMG | 6.850° | 2.211° | 67.7% | certified | 287636 | HVK Bullpup Kit; DTK Muzzle Brake; EC Universal Front Hand Stop; Hornet Handguard ×5; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 36 | AS Val Assault Rifle | Assault rifle | 4.850° | 2.224° | 54.1% | certified | 231945 | QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AK Heavy Tower Grip; Balanced Grip Base |
| 37 | M7 Battle Rifle | Assault rifle | 7.000° | 2.259° | 67.7% | certified | 288231 | M7 Lizard Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base; Hornet Handguard ×2 |
| 38 | G3 Battle Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 253624 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 39 | KC17 Assault Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 246122 | QR High-Performance Stock; EC Universal Front Hand Stop; DTK Muzzle Brake; Hornet Handguard ×3; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 40 | PTR-32 Assault Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 253624 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 41 | SCAR-H Battle Rifle | Assault rifle | 6.850° | 2.368° | 65.4% | certified | 274334 | SCARH Type-0 Short Barrel; Cobweb Titanium Muzzle Break; SCAR-H Bolt Cover; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3; AR Heavy Tower Grip; Balanced Grip Base |
| 42 | MDR Assault Rifle | Assault rifle | 6.400° | 2.407° | 62.4% | certified | 234019 | Cobweb Titanium Muzzle Break; MDR.308 Cheek Pad; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base; Hornet Handguard ×2 |
| 43 | QCQ171 Submachine Gun | SMG | 6.250° | 2.463° | 60.6% | certified | 226604 | Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×3 |
| 44 | M250 General Machine Gun | LMG | 6.850° | 2.466° | 64.0% | certified | 284347 | M250 Sentinel Short Barrel; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Hornet Handguard; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 45 | ASh-12 Battle Rifle | Assault rifle | 7.000° | 2.520° | 64.0% | certified | 296621 | ASh-12 CQB Short Barrel; Titan Compensator; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×3; ASh-12 Skeleton Stock; PEQ-2 Red Laser-Light Combo |
| 46 | RM277 Assault Rifle | Assault rifle | 6.800° | 2.558° | 62.4% | certified | 274923 | EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; RM277 Heavy Integral Barrel; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×5; AR Heavy Tower Grip; Balanced Grip Base |
| 47 | M14 Marksman Rifle | Marksman rifle | 6.400° | 2.649° | 58.6% | certified | 259505 | M14 Adv. Frame System; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 48 | SR-25 Marksman Rifle | Marksman rifle | 8.000° | 2.666° | 66.7% | Best found (gap 0.266°) | 286375 | QR High-Performance Stock; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; AR Heavy Tower Grip; SR-25 Instant Short Barrel; Cobweb Titanium Muzzle Break; Balanced Grip Base |
| 49 | PSG-1 Marksman Rifle | Marksman rifle | 8.000° | 2.766° | 65.4% | certified | 253624 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 50 | SVCH Marksman Rifle | Marksman rifle | 8.000° | 3.009° | 62.4% | certified | 278079 | SVCH Assault Short Handguard; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×6; Cobweb Titanium Muzzle Break |
| 51 | AUG Assault Rifle | Assault rifle | 5.750° | 3.096° | 46.1% | certified | 156256 | Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard; PEQ-2 Red Laser-Light Combo |
| 52 | SVD Sniper Rifle | Marksman rifle | 8.000° | 3.153° | 60.6% | certified | 273124 | SVD Rail Handguard; SVD Grip Adapter; QR High-Performance Stock; ZFSG Tactical Grip; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4; AK Heavy Tower Grip; Balanced Grip Base |
| 53 | Desert Eagle | Pistol | 6.250° | 3.203° | 48.8% | certified | 44584 | JAD Underbarrel Laser; Deagle Skeleton Competition Kit |
| 54 | QBZ95-1 Assault Rifle | Assault rifle | 5.700° | 3.240° | 43.2% | certified | 159893 | 95 Longbow Platform Kit; QBZ95-1 Practical Short Barrel; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 55 | SKS Marksman Rifle | Marksman rifle | 8.750° | 3.291° | 62.4% | certified | 282685 | SKS Advanced Handguard; SKS Cutoff Standard Barrel; DTK Muzzle Brake; QR High-Performance Stock; ZFSG Tactical Grip; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 56 | Mini-14 Marksman Rifle | Marksman rifle | 8.000° | 3.311° | 58.6% | certified | 261650 | Mini-14 Adv. Frame System; QR High-Performance Stock; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; Hornet Handguard ×2; PEQ-2 Red Laser-Light Combo; Cobweb Titanium Muzzle Break |
| 57 | 93R | Pistol | 4.800° | 3.385° | 29.5% | certified | 42191 | JAD Underbarrel Laser; 93R Practical Light Barrel |
| 58 | .357 Revolver | Pistol | 7.500° | 3.439° | 54.1% | certified | 126540 | .357 Revolver Zephyr Barrel; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo |
| 59 | G17 | Pistol | 5.000° | 3.527° | 29.5% | certified | 46152 | JAD Underbarrel Laser; G17 Light Barrel |
| 60 | G18 | Pistol | 4.500° | 3.603° | 19.9% | certified | 39320 | JAD Underbarrel Laser |
| 61 | SR9 Marksman Rifle | Marksman rifle | 8.750° | 3.621° | 58.6% | certified | 194554 | G3 Hurricane Short Barrel Combo; Cobweb Titanium Muzzle Break; EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×4 |
| 62 | QSZ-92G | Pistol | 5.000° | 4.004° | 19.9% | certified | 39320 | JAD Underbarrel Laser |
| 63 | M1911 | Pistol | 5.275° | 4.224° | 19.9% | certified | 39320 | JAD Underbarrel Laser |
| 64 | Barrett M82 Sniper Rifle | Sniper rifle | 10.000° | 4.354° | 56.5% | certified | 267028 | EC Universal Front Hand Stop; Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; Hornet Handguard; AR Heavy Tower Grip; Crocodile Barrel Combo; AMR-HT Hollow Stock; Balanced Grip Base |
| 65 | M700 Sniper Rifle | Sniper rifle | 10.000° | 4.586° | 54.1% | certified | 188852 | M700 Adv. Frame System; EC Universal Front Hand Stop; Hornet Handguard ×4; PEQ-2 Red Laser-Light Combo; AR Heavy Tower Grip; Balanced Grip Base |
| 66 | VSS Marksman Rifle | Marksman rifle | 7.500° | 4.745° | 36.7% | certified | 83055 | EC Universal Front Hand Stop; PEQ-2 Red Laser-Light Combo |
| 67 | SV-98 Sniper Rifle | Sniper rifle | 10.000° | 6.671° | 33.3% | certified | 65747 | Hornet Handguard; PEQ-2 Red Laser-Light Combo; SV-98 Agile Short Barrel |
| 68 | AWM Sniper Rifle | Sniper rifle | 10.000° | 7.053° | 29.5% | certified | 91611 | AWM M-Lok Kit; PEQ-2 Red Laser-Light Combo; Hornet Handguard ×2 |
| 69 | R93 Sniper Rifle | Sniper rifle | 10.000° | 7.053° | 29.5% | certified | 90096 | Multi-Purpose Tactical Riser; PEQ-2 Red Laser-Light Combo; R93 Lightweight Short Barrel |


## Open

- SR-25 Operations: Best found (gap 0.27°). The solver keeps about 8.3 million nodes open whose bound is below the
  incumbent; pinning fails on undecided items and open slots that read Accuracy. Not fixed; a longer run may certify it.
- The 5 weapons that are worse in Operations than in Detonation are not explained (budget or part list).
- Results come from the local Accelerated solver; the live site cannot run Custom yet (TODO.md).
