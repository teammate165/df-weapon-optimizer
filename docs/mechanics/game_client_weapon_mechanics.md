# Weapon mechanics from the game client

**Reading guide:** 9000 words, so list the sections with `grep -n '^## ' <this file>` and read only the one you need. `One trigger pull, bare bones` explains firing and `How attachments change the numbers` explains parts. `TODO checks (2026-12-20)` is the long list of single facts (armory costs, round money, forced mounts, kick): grep it for the table or stat name.

What one trigger pull does, read straight from the game's own data tables, with the M4A1 (`18010000001`) as the worked example. Client build **1.103.37119.20**, read on 2026-12-19. These are source values, not measured in-game behavior.

## Source and how to reproduce

- **Tool:** `dfx`, a small reader built on [CUE4Parse](https://github.com/FabianFG/CUE4Parse) (the library inside FModel). It lives outside the repo in `C:\Users\son70\df-gamedata\exporter`. `dfx list <regex>`, `dfx json <regex> <outdir>` and `dfx raw <regex> <outdir>` mount all 382 client archives and resolve patch overrides. The full DataTable export (4,339 tables, 1.2 GB) is in `C:\Users\son70\df-gamedata\export\1.103.37119.20`.
- **Keys:** the archives need the UE version `GAME_DeltaForce`, which XORs the AES output with one mask byte, and the community key file from [HanKongXingYu/DeltaForce_Unpacking](https://github.com/HanKongXingYu/DeltaForce_Unpacking). To check a new key file: `python -I C:\Users\son70\df-gamedata\keytest.py <keys.json> "F:\Delta Force"`.
- **Regions:** `R13N/<region>/` folders override base tables. Every weapon-mechanics table is in `R13N/Common`, which all regions share. `R13N/GA` (Garena) and `R13N/Overseas` override only skins, shop and packaging. So recoil, spread and attachment numbers are the same on every server. `R13N/Common/PC` overrides `WeaponRecoilTable` for PC.
- **Modes:** parts carry a function per mode (`FunctionId`, `FunctionId_SOL`, `FunctionId_Breakthrough`, `FunctionId_BombDefusal`), and `RedirectDataTables/BP` and `/MP` override `WeaponAttributeTable` per mode.
- **Logic:** about 6,200 Lua scripts (`LuaSource/DFM`) ship as modified Lua 5.3 bytecode and cover UI only. None of them contains the stat-conversion formulas, which are compiled into the client.

## One trigger pull, bare bones

Each weapon has one hub row in `DataTables/WeaponBase/WeaponAttributeTable`, keyed by item ID. Everything else hangs off ID fields in that row.

| Step | Table (ID field in the hub row) | M4A1 values |
|---|---|---|
| 1. Fire timing | hub row | Auto and single fire; `FireInterval` 0.075 s (800 RPM); 30-round magazine; reload 2.3 s, 2.6 s when empty |
| 2. Hip or ADS | `WeaponAimingTable` (`AimingId`). Aiming swaps in its own `SpreadId` and `RecoilId` | hip uses spread/recoil 11010; ADS uses 11011. `AimingOnAnimTime` 0.28 s |
| 3. Recoil (moves your aim) | `R13N/Common/PC/.../WeaponRecoilTable` (`WaistShootRecoilId`, or the aiming row's `RecoilId`) | see [Recoil](#recoil) |
| 4. Recovery | hub row `CameraRecover` | spring with undamped frequency 2.6, damping ratio 0.8, both axes |
| 5. Spread (where the bullet goes inside the crosshair) | `WeaponSpreadTable` (`WaistShootSpreadId`, the aiming row's `SpreadId`), scaled by `WeaponCharacterStateTable` (`CharacterStateId`) | see [Spread](#spread) |
| 6. Visual kick and shake (gun model and camera, not the aim point) | `WeaponAppearanceTable` (same item ID) → `GunKickId`, `FireShakerID`, `FiringAnimId`, `GunSwayId` | gun kick 103, fire shake 8003, firing animation 1, sway 8007 |
| 7. Bullet flight | `WeaponBulletTable` (`BulletFlyingId` = `BulletId`) | 57,500 cm/s (575 m/s), gravity 9.8, no drop for the first 25 m, damage multipliers 0.85 and 0.7 tied to 70 m and 1,000 m |
| 8. Damage | `Damage/AttackerValueTable` (`AttackerValueId`) → a damage ID per mode | 110001, 210001 and 310001 (not traced further here) |

### Recoil

A `WeaponRecoilTable` row has three firing phases, each with a horizontal and a vertical list:

- `SingleOrBurstShootRecoil`: one value for single and burst shots.
- `ContinueShootRecoil`: the automatic-fire pattern, one entry per shot (29 on the M4A1).
- `ContinueShootRecoilLoop`: repeats once the pattern runs out (6 entries on the M4A1).

Each shot moves the aim by **list value × `HorizontalScale`/`VerticalScale` + a uniform random draw in `[MinValue, MaxValue]`**. The M4A1's scales are 1.3 and 1.4, and its random ranges are ±0.13 horizontal and ±0.35 vertical. Each shot is applied over `RecoilEaseTime` (0.075 s) with an EaseOutQuad curve, then the camera-recovery spring pulls the aim back.

**Recovery between shots, checked in game (SR-3M, AUG and PTR-32, 2026-12-24).** The spring acts only once a shot's `RecoilEaseTime` has passed, so firing slower than that lowers the climb. On the SR-3M the ease time (0.0803 s) equals the stock fire interval.

- **Setup:** Operations builds, VMX, standing, uncontrolled, 2 bursts of 34 shots each. Client version, place and calibrations as mounted were not recorded. A: FFC Double Port Muzzle Brake + Scorpio Rear Grip, 747 RPM. B: Silent Suppressor + AK Heavy Tower Grip + Stable Grip Base, 650 RPM.
- **Recorded, 20 / 34 shots:** A 95 / 154 px, B 90 / 143 px. The chart without recovery puts B 17% above A.
- **Predicted for B** with the pixel scale taken from A alone: 2.3 px RMS error over 34 shots with recovery, 22.5 px without.
- **Rule that fits the SR-3M:** undamped frequency 2.6 in Hz, damping ratio 0.8, spring velocity starting from 0 after each shot's ease. In rad/s, or with velocity carried over, it misses by 12 to 53 px.
- **AUG, predicted before recording** (same setup, 3 bursts per build; only the muzzle differs: FFC Double Port Muzzle Brake 679 RPM, Silent Suppressor 590 RPM; ease time 0.0884 s, the stock interval): suppressor climb over FFC climb after 10 / 20 / 30 shots.

  | | 10 | 20 | 30 |
  |---|---:|---:|---:|
  | Recorded | 0.98 | 0.91 | 0.89 |
  | Predicted with the SR-3M rule | 1.00 | 0.88 | 0.79 |
  | Predicted without recovery | 1.10 | 1.10 | 1.10 |

- **PTR-32 at stock** (default build with VMX, Operations, 4 bursts of 30, 630 RPM; ease 0.075 s, interval 0.0949 s): climb per chart unit falls through the burst, 24.1 / 22.8 / 21.1 / 20.0 px at shots 5 / 10 / 20 / 30. Best fit: each shot loses 1.3% of the climb (1.5 px RMS; 7.6 px without recovery), so 12% of the climb is gone after 20 shots and 17% after 30. The SR-3M rule predicted 28% and 39%: too much, as on the AUG. The pixel scale is fitted with it; at the AUG's scale the shares are higher (16% after 20) but the fit is worse (3.7 px).
- **PTR-32 with the Silent Suppressor** (Operations, VMX, no mouse input, 3 bursts each, 486 RPM, 48 ms of recovery): climb after 20 shots 31 px where the chart gives 92 (pattern build), and 51 px where it gives 153 (kick build). Sideways movement shrinks the same way: 15 and 17 px against 37 and 32.
- **Verdict:** one rule fits all seven recordings on the three guns, with one shared pixel scale (26.2 px per unit): 2.6% typical error of each clip's climb. After a shot's `RecoilEaseTime` plus about 2 ms, the `CameraRecover` spring runs from rest, in Hz, damping 0.8, on both axes, until the next shot. The 2 ms (about half a game frame) and the pixel scale are the only fitted numbers; without the 2 ms the error is 2.9% and each gun needs its own scale (26.3-27.9).
- **In the score** since 2026-12-24 ([recovery in the pattern](../optimization/recoil_generator.md#recovery-in-the-pattern-2026-12-24)). The displayed chart and the 20-shot recoil stats still leave recovery out.
- **Sideways mouse movement removes the climb** (user's hypothesis; default PTR-32 with VMX, Operations, 2026-12-24, 3 bursts each): sweeping sideways at about 400-670 px/s while firing, no deliberate pull-down, climb after 10 / 20 shots is 4-26 / 19-53 px, against 122-131 / 213-226 px with a still mouse. The first 1-3 shots still climb. In the third burst the scene stays level by eye too. The same sweeps without firing (from the hip) look level, so hand drift does not explain it. Not known: the rule, whether slow tracking does the same, and whether sideways recoil shrinks too. The recovery rule above holds for a still mouse. **Decision (user, 2026-12-24):** a game quirk, not part of the score or the solver.
- **Open:** K416 and K437 clips have almost no recovery time and a pixel scale 6-9% below the SR-3M's own; not rechecked against the shared scale. Whether Control's `GRecoilRecovery` target changes the spring is untested; the clips fit without it. `WeaponAssistedAimingTable` has a `VerticalRecoilReduceScaleCurve`, set on 3 of 86 rows; what uses it on PC is unknown.

The same row also holds:

- `RecoilShakePitch`/`RecoilShakeYaw` camera shake: weighted random amplitudes (`Percent`, `AmplitudeMin`/`Max`), damping, and an optional fire-count scale curve.
- `SideAimingRecoilFactor` for canted aiming.
- `SpringGunKick`. It is enabled only on the M4A1's ADS row: pitch 0.2–0.3, yaw 0 to −0.2.

**Hip and ADS recoil patterns are the same on the M4A1.** Rows 11010 and 11011 differ only in camera shake and `SpringGunKick`.

### Spread

- **Hip (11010):** an oval `AreaSize` of 2.2464 that grows per shot by `FireSpreadItems` (1.0 plus 0.75 extra), capped at `SpreadMax` 5.6, and recovers at 15 per second. Shot positions use `UniformDistribution` with a central-limit modifier at one sample. Movement multiplies spread: walk or run 1.25, crouch 0.9, prone 0.8, jump 1.3. These state multipliers change spread only. The crouch and prone recoil factors are 0 (off).
- **ADS (11011):** `AreaSize` 0 and no `FireSpreadItems`. **An aimed M4A1 bullet goes exactly where the sight points, with no bloom;** all aimed inaccuracy comes from recoil and sway.
- **Laser aim (offset optic key, no side sight; user recordings 2026-12-22, firing range):** no measurable spread. Setup: 30 single shots each from the hip and in laser aim, about 600 ms apart; M4A1 `18010000001`, laser the only attachment (user; the beam is blue, model not recorded), client 1.103.37119.20, mode not recorded. Distances of new impacts from the screen centre just before each shot, in units of the far wall's bolt spacing (corrects for zoom): hip RMS 0.24 (10 clear impacts, a rough figure), laser aim RMS 0.02, max 0.04 (19 clear impacts of 28 shots checked; the laser line hid the rest). 0.02 is about 2 video pixels, the measurement limit. The visible laser-aim group is wider because the aim point itself drifted (RMS 0.07). This fits an ADS-like spread of 0 and rules out a multiplier above about 0.1. An unset `TacticalSpreadId` (0) therefore behaves like the ADS row; the 725 check below confirms it on a gun whose ADS spread is not 0.
- **Laser aim, 725 and SV-98 (user recordings 2026-12-23, firing range):** laser fitted (725: plus the barrel that holds it); laser model, ammo, mode and client version not recorded.
  - **725 `18030000005`, unset tactical row:** laser aim matches ADS. Predicted from the client rows: hip 2.0, ADS 0.6. Width of the pellet group from two shots, read by eye off the reload frames (same zoom in all clips, 5 groups each, bolt spacings): hip 0.41, laser aim 0.23, ADS 0.20. The hip-to-ADS ratio (2.0) is below the table's 3.3; aim drift between the two shots, mark size and the laser's Hip Accuracy points all push it down.
  - **SV-98 `18060000007`, `TacticalSpreadId` 16114:** it uses its own tactical row, not ADS (0). Standing (7 shots), every mark is within about 4 video pixels of the aim point, near the measurement limit. Moving (11 shots in two clips, one of them a silent creep), the marks miss by RMS 36 px, max 54 px. Predicted for 0.2 × 15 (`SpreadScaleByWalkOrRun` of state 16111), scaled from the M4A1 hip clip: RMS about 30 px; for ADS: about 0. Creeping (the client's silent walk, `bSilentWalking`, confirmed by the user; RMS 40 px, 6 shots) is not measurably different from the other moving clip (31 px, 5 shots; taken to be a normal walk). This also rules out `TacticalSpreadId_MP` (spread 0) in the range session used.
  - **Silent walk and crouch-walk, SV-98 (user recordings 2026-12-23, same range; marks read by eye, shots with no readable mark left out, which biases the two walks low):** pooled with the clips above, silent walk misses by RMS 36 px (16 shots) and a normal walk 35 px (18), so silent walk takes the whole ×15. Crouch-walk misses by RMS 17 px, max 23 px (18 shots): about half, against ×0.4 (`SpreadScaleByCrouch`) in the table.
- **Workshop display (2026-12-23):** the Accuracy card's *Tactical aim* row (the in-game name for laser aim; user, 2026-12-23) and the Handling card's *Airborne ADS* are display only (`tools/builder_model.mjs` `addDisplayStats`), never limits or objectives. Laser aim is `laserAim` in `data/client_weapons.json` (tactical row × state 16111's scales), or, for a gun without a tactical row, the ADS spread × its own `CharacterStateId` scales. 59 of 69 guns have ADS spread 0, so 0 in every state; the ordinary scales on a nonzero ADS spread (mostly shotguns) are **inferred** (725 check below; the user accepted the prediction untested). Warfare uses `TacticalSpreadId_MP` (0; checked below). Airborne ADS is ADS time × the movement row's `JumpAimTimeFactor`: 1.6 on every weapon, 1.0 on one part's Detonation row (`13020000568`).
- **In-game checks of the display stats (user recordings 2026-12-23, firing range, 60 FPS; client version and calibration not recorded):**
  - **Airborne ADS, M4A1:** predicted ×1.6. The view's zoom from 10% to 90% took 9.90 frames standing (6 ADS) and 15.83 airborne (4 ADS): **×1.60**. ADS started after leaving the ground; an ADS held through a landing was not tested.
  - **Tactical aim in Warfare, SV-98, walking (mode as requested, not visible in the clip):** 7 shots; every hole that could be matched to its shot is within about 6 px of the aim point, against RMS 35 px and up to about 50 px on the same walk with row 16114. Fits spread 0; rules out ×15 of 0.2° in Warfare.
  - **Tactical aim while walking, M4A1:** 20 shots, every readable hole within about 4 px of the aim point: walking adds no spread to a zero-spread gun, as a pure multiplier predicts.
  - **Tactical aim while jumping, SV-98 (user recordings 2026-12-23; jumping straight up, not Warfare):** misses from the aim point, hole positions read by eye against older holes. About 75 to 115 ms after takeoff (one shot nearer takeoff): 4, 26, 70, 67, 30 and 46 px, RMS 47 (6 of 7 shots). About 290 to 415 ms after takeoff: 21, 14, 7, 44, 20, 38 and 23 px, RMS 27 (7 shots).
    - `SpreadScaleByJump` 1.5 alone (0.3°, about 5 px) is ruled out. The early misses reach the row's cap (`SpreadMax` 4°, about 72 px at the 18 px per degree implied by the walking clips).
    - State 16111's jump entry in `SpreadRecoverByPose` has the curve `AK_Jump`: 0 at takeoff, 39.6 at 0.11 s, 1 at 0.6 s. Read as a plain multiplier of 0.2° it would still be at the cap at 0.33 s, which the later shots do not fit. How the curve is applied is **unknown**, so the Workshop's *Airborne* value is the worst moment of the jump: 0.2° × the curve's peak, held to 4°. Only the five bolt-action snipers have the curve; every other gun shows its ADS spread × `SpreadScaleByJump` (0 for 54 guns), **inferred** from the M4A1 walking check.
  - **Tactical aim while walking, 725:** pellet-group RMS radius 10.0 px standing (8 shots), 11.6 px walking (10 shots): ×1.15, bootstrap 95% 1.02 to 1.32, impacts read by eye. Fits the hip row's ×1.25 (`SpreadScaleByWalkOrRun`) and does not firmly rule out no penalty.

### Visual kick and sway

These layers move the gun model and the camera, not the bullet's path.

- **Gun kick (`WeaponGunKickTable`):** rotation curves triggered on `EveryFire` or `FirstFireLoop`, with amplitude, blend-in and blend-out.
- **Fire shake (`WeaponFireShakeTable`):** per-axis pitch, yaw, roll and X/Y/Z shake.
- **Firing animation (`WeaponFiringAnimTable`):** the random and spring kick that the repo's kick score models (`data/client_firing_anim.json`).
- **Gun sway (`WeaponGunSwayTable`):** idle aiming sway, breathing (hold-breath scale 0.2 on the M4A1), movement, and hit reactions.

## How attachments change the numbers

Changes happen in two layers.

**1. Parts move the five display stats.** `R13N/Common/Base/.../PartsDataTable` maps a part `ItemId` to a `FunctionId`. `PartsFunctionDataTable` (20,066 rows) lists that function's effects as `Param1` = target, `Param2` = modifier type, `Param3` = amount. Of the 18,943 modify effects, 17,489 target `DisplayAttrValues.N` and `WeaponMainAttribute.MainAttrValues.N` with `Addend`, `Mult_A` or `Mult_C`. The rest hit internal keys directly: `GReload_Time`, `GRecoil_HShake`/`VShake`, `GGunkickRandom`/`Spring`, `GRateOfFire`, `ShotDistance`, `GRecoil_V`/`H`, `GMovement_ADSSpeed`, hold-breath factors and others.

The other 1,090 effects are `StaticAttributeReplace` swaps. Most change capacity or reload times, but some swap whole rows: `AimingId.RecoilId` (27 effects) and `WaistShootRecoilId` (27) replace the recoil pattern; `AimingId.SpreadId` and `WaistShootSpreadId` replace spread; `BulletFlyingId` (33) replaces bullet flight; `WeaponAppearanceTable.FiringAnimId` (29) replaces the firing kick.

**2. Display stats drive internal keys through curves.** `WeaponMainAttributeTable` defines each stat's targets. Rows with `RecId` 0 are the defaults; rows with a weapon ID override them for that weapon.

| Key | Stat | Internal targets | Curve mapping |
|---|---|---|---|
| 0 | 后座力 (legacy recoil) | `GRecoil_V`, hip vertical lists, `GRecoil_H` | items only |
| 1 | 射速 Fire rate | `GRateOfFire` | items only |
| 2 | 射程 Range | `GBullet_Velocity`, `GBullet_Range`, `GSpread_ADS` | range: absolute, then scaled |
| 3 | 后坐控制 Control | `GRecoil_V`, `GGunkick_ADSRecoilH`, `GRecoilRecovery` | `GRecoil_H`/`V`, `GGunkickSpring`/`Random`: delta, then scaled |
| 4 | 腰射精准度 Hip accuracy | `GRecoil_Hip`, `GSpread_Hip`, `GSpread_Hip_Continuous` | hip spread: delta, then scaled |
| 5 | 操控 Handling | `GAiming_ADSTime`, `GSprintToFireTime`, `GMovement_ADSSpeed` | ADS time: absolute; sprint-to-fire: delta, then scaled; ADS and silent-walk speed: delta |
| 6 | 稳定 Stability | none | breath scale/time/recoil, hit sway, aim-move sway, `GRecoil_HShake`/`VShake`: delta, then scaled |

"Delta" means the curve input is the built stat minus the weapon's `BaseMainAttributeValues`. The curves are `CurveFloat` assets in `DataTables/WeaponBase/MainAttributeCurve`. Per-weapon families exist for the M4A1, MK47, QCQ171 and QJB201 (Control) and the MK4 (Hip accuracy); the `MP/` subfolder holds mode-specific curves. The `FunctionItems` X/Y pairs have no formula in the shipped data or Lua; dfttk's resolver is the only reconstruction we have.

## What this confirms or changes in our model

- **Confirmed: Control curves.** The M4A1 Control curve is a cubic Hermite segment with user tangents. Evaluated directly, it gives 0.6824, 0.6159 and 0.4155 at Control 56, 60 and 75, which matches [the dfttk response export](weapon_stat_response_curves.md) to four decimals. The random/spring kick curve matches exactly at every sampled point.
- **Confirmed: recoil patterns.** The game's per-shot lists × the phase scales × 0.1 reproduce the cumulative path in `data/horizontal_recoil.json` to four decimals (M4A1 shot 4: horizontal 0.5369, vertical −2.261).
- **The precomputed-build table is out of date for recoil.** `WeaponOffline/WeaponDataModifierRuleSummaryFastTable` (373 rows) stores, for a weapon plus an attachment-set hash, the resolved stats and final field values. Checked field by field on 2026-12-19 (`C:\Users\son70\df-gamedata\fieldcheck.py` and `fielddiscover.py`):
  - **ADS time matches the current client.** 283 of 288 rows equal `ADSTimeMainAttributeCurveType1(Handling)`, and the other 5 are exactly ×0.92, which is one real `Mult_A −0.08` ADS-time part.
  - **Valid distance matches the range curve** (275 of 371 rows; the rest are not yet checked against per-weapon bases).
  - **Recoil and shake were built with a mapping the current client no longer uses.** Both recoil axes follow `RecoilControlHMainAttributeCurveType2` (floor 0.4), vertical recoil carries an extra ×1.25, and every shake field follows Control through `ViewkickScaleMainAttributeCurveType2`, not Stability. No current table, part or mapping references either curve. The current mapping (Control curves per axis, shake from Stability) is the one dfttk and our model follow, and it matches dfttk exactly.
  - **The hash is solved (2027-01-02):** 275 rows have their parts named, and the table is a snapshot of an older balance patch ([evidence](../research/2027-01-02-function-id-hash.md)).
  - So the table checks ADS and range, but not recoil, and it can't serve as ground truth for the current patch's recoil. It must never seed a solve.
- **New: the missing firing-animation rows.** `WeaponFiringAnimTable` has all 67 rows, including the five that dfttk and DeltaForceAPI lack: 60 `AKM_上跳版`, 65 `M4A1腰射枪管`, 21 `M249腰射套件`, 47 `ColtPythonStock`, 63 `Marlin快速`. See the TODO kick item.
- **Modes differ.** Parts carry separate functions per mode. dfttk's `mp` series for the M4A1 Control curve bottoms out at 0.4 instead of 0.3; the client curve behind it isn't located yet.

## M250 HVK Monolith Magazine

The client supplies this magazine like any other part (dfttk had no pack data for it):

- **Item and mount:** `PartsDataTable` item `13120000400`, socket 5 (magazine; `PartsRuleTable`). `ExtraOccupySockets` and `HiddenOccupySockets` are `[2]`, so it takes the barrel's place, and the packs give it the stock barrel's muzzle socket (`socketHosts` in `data/pack_extras.json`). The Detonation shop lists it at 200 points.
- **Effects** (`PartsFunctionDataTable`), added to both `DisplayAttrValues` and `WeaponMainAttribute.MainAttrValues`:

  | Mode | Function | Stats 3 / 4 / 5 / 6 | `GMagCapacity` |
  |---|---|---|---|
  | Operations | 150400 | +8 / −16 / +8 / +4 | 75 |
  | Warfare | 1150400 | +6 / −12 / +2 / +4 | 150 |
  | Detonation | 2150400 | +8 / −16 / +8 / +4 | unchanged (125) |

  Every mode also sets `FireDelayTime` 0 (our M250 models no trigger delay, so this changes nothing) and a no-op `DisplayAttrValues.2` Mult_A 0. These matched the earlier hand-entered values, and DeltaForceAPI agrees on capacity.
- **Fire rate:** each function sets `bEnableVariableFireRate`, which turns on the M250 row's curve `MainAttributeCurve/QJB201/M250Devotion`, on axis `ContinueFireCount`. The curve multiplies the 0.109 s interval by 1.222, 1.222, 1.15, 1.15, 1.075, 1.075, 1.0, 1.0, 0.925, 0.925 at counts 0–9, and by 0.88 from count 10. That is 450 RPM stepping in pairs to 626 RPM. The overlay used a linear 450→626 ramp to shot 10. The interval into shot n reads the curve at n − 1 shots fired, which is how dfttk's QJB 201 schedules read the client's QJB 201 curves (`QJB201changgui`: keys 1.2, 1.3, 0.85, 0.8 at 0, 3, 7, 9; dfttk's intervals are its values at 1–8, then 9 sustained). The client's firing code is native; the indexing is [confirmed by a recording](#fire-rate-recordings-2026-12-22).

## TODO checks (2026-12-20)

TODO items checked against the 1.103.37119.20 export. "Inferred" marks what the data cannot show because the deciding code is native.

**Weapons without a firing-kick profile.** dfttk has no `WeaponFiringAnimTable` row for 9 weapons, and the client has none either:
- QSZ-92G, .357 Revolver, Desert Eagle and Compound Bow have `FiringAnimId` 0: no firing animation.
- M870 (row 34), SV-98 (39), R93 (41), M700 (21) and AWM (20) are `FiringAnimMode` Single. They read `WeaponFiringAnimSingleTable` (7 rows), which holds only a fixed ADS additive animation (`AdditiveAnim_ADS` position and rotation curves; AWM amplitudes 4 and 1) and `EndFireSpring`. It has no random or spring kick.

So these weapons have only gun kick (`GunKickId` 103, 104, 201 or 202) in the tables; the Desert Eagle, .357 and M700 visibly kick more than that in game ([recordings](#kick-without-a-row-2026-12-26)). Since 2026-12-20, their kick score uses gun kick alone ([kick score](../optimization/recoil_generator.md#kick-score-2026-12-07)).

<a id="kick-without-a-row-2026-12-26"></a>**Kick without a kick-table row (user recordings, 2026-12-26; firing range, client 1.103.37119.28, 60 FPS; Operations, no calibration and otherwise default parts as asked).** Single aimed shots, no mouse input, VMX on every build. The red dot's distance from the screen centre is the gun's own movement; the wall gives the camera's. The dot is read from 45 ms after the shot, because the muzzle flash hides it before: an earlier, larger peak would be missed on every build.

| Build | Shots | Peak dot movement (SD) | RMS, 45–300 ms | Sideways peak, + right (SD) | Highest camera climb |
|---|---:|---:|---:|---:|---:|
| .357, Zephyr Rear Grip `13030000174` | 12 | 16.9 px (1.3) | 8.0 px | +14.8 (1.4), right on all 12 | 67 px |
| Same with Zephyr Stock `13040000178` (kick row 47) | 12 | 13.5 px (3.8) | 5.5 px | −0.4 (5.1), right on 7 | 54 px |
| M700 | 10 | 50.2 px (6.2) | 30.1 px | +10.7 (28.0), right on 6 | 45 px |
| M700 with HVK Whirlwind Frame `13050000425` (kick row 71) | 10 | 24.2 px (12.6) | 9.5 px | +13.7 (19.2), right on 7 | 43 px |

- **.357: stock 0 is wrong.** Without the stock the gun moves 1.25 times as far as with it. Limits set before recording: under half, count the part's row; equal or more, kick stays *Not measured*. So it stays, for the Zephyr Stock and (same row and animation set, not recorded) the Sniper Rear Grip.
- **Two kinds of kick:** without the stock every shot follows the same path (sideways SD 0.55 px along it), as a baked clip would; with the stock the direction changes, as row 47's random range would.
- **M700:** the frame about halves the stock gun's movement. The score gives it no credit for that. The stock gun's direction varies, which fits `WeaponFiringAnimSingleTable` row 21 picking one of its three tracks per shot (inferred).
- **No common scale yet:** rows 47 and 71 predict 0.85 and 1.15 model units of vertical kick but show 13.1 and 10.9 px, so pixels cannot be turned into the score's units from these clips.

<a id="scope-shadow-2027-01-02"></a>**Scope shadow on a shot: no blackout on the AWM with the 8x or the Prism 2x (2027-01-02, client 1.103.37119.29).** `ScoFunctionTable` turns on a moving scope shadow (`bEnableScopeShadow`) for 42 of 169 optics, with its own movement scale while firing (`SoftShadowMoveOffsetScale_Firing`): 0.7 on the Optical Sniper 8x and M3 10x, 0.4 on the 3/7 scopes, 0.5 on the ACOG 6x and Recon 1.5/5. What moves it is native code: the gun's movement against the camera is the guess (inferred).

- **How far builds differ** (Operations, default sway limits, all certified): with no recoil cap, the fastest build has 72% (SV-98), 93% (R93), 91% (M700) and 106% (AWM) of its own stock felt recoil; the lowest possible is 68, 73, 27 and 70%. So only the M700 can reach the 55% of the burst and single-fire guns.
- **Test pair:** AWM, Optical Sniper 8x, fastest against least recoil: vertical recoil 66 against 44.4 (stock 60), with the same gun kick, camera shake and sway.
- **Outcomes, written before the recording:** no blackout on either: none of these builds needs a cap. Both alike: the gun's fixed firing clip does it, and a recoil cap cannot help. More or longer on the fast build: vertical recoil does it, and the cap goes between the two, then is checked on the M700.
- **Recorded (user, 2027-01-02; firing range, 60 FPS, 5 shots a build; parts seen in the clips: laser on the fast build, suppressor on the steady one; panel values not recorded):** "no blackouts". Two shots a build read frame by frame: on both builds the shadow swings in from the edges for a few frames and the centre stays visible. No clear difference between the builds (by eye, not measured).
- **Prism Universal 2x:** the user remembers it blacking out on the Desert Eagle after a shot (not recorded). It fits: firing scale 1.0 and `HardShadowRadiusScale` 2.0, the highest of the optics, and the Desert Eagle's gun swings far on a [fixed clip](../recoil/random_recoil.md#desert-eagle-recordings-2026-12-26). SV-98, R93, M700 and AWM can mount it. Same AWM pair and outcomes as above, with this sight: no blackout on either build (user's report, 2027-01-02; no clip, panel values not recorded). So bolt actions get no recoil cap. Not tried: the other three guns.

<a id="shared-kick-row-70-2027-01-02"></a>**AR-57 and Thompson share the Thompson's kick row (user recordings, 2027-01-02; firing range, client 1.103.37119.29, 60 FPS).** Two `WeaponFiringAnimTable` rows have `FiringAnimId` 70: `AR57` (15th in the table) and `汤姆逊` (Thompson, 65th). Asked for: Operations, default parts and sliders, the same red dot, no mouse input; 15 single aimed shots a gun, about 1 s apart. The mounted parts were not read back. The M4A1 is the reference: its row (id 1) has the same random and spring ranges as the `AR57` row. Measured as in the recordings above, from the dot.

| | `AR57` row | Thompson row | M4A1 | AR-57 | Thompson |
|---|---:|---:|---:|---:|---:|
| Random yaw range | −0.12 to 0.3 | −0.24 to 0 | | | |
| Shots that first move left (50 to 117 ms) | 29% expected | all expected | 3 of 15 | 15 of 15 | 15 of 15 |
| Length of the sideways path against the M4A1's (yaw fade 0.4 s, 0.3 s) | 1.00 | 0.75 | 1 | 0.75 (95%: 0.71 to 0.80) | 0.74 (0.68 to 0.77) |

- **One row:** the mean paths of the AR-57 and the Thompson correlate at 0.99 sideways and vertically, though the two rows differ in nearly every field.
- **It is the Thompson's:** direction and length both fit it and rule out the `AR57` row. Our AR-57 kick was too high (springs 0.5 to 0.6, now 0.3 to 0.4); the importer takes the last row since the same day.
- **Not measured:** the size of the vertical springs. The muzzle flash hides the dot for the first 2 to 3 frames, and the later vertical path is about the same on all three guns.
- **Effect on the AR-57** (default requests, all certified; no other pack changes): best builds change in Detonation (Max, Balanced, Min) and Operations (Alternate 2); All-Round's Max changes in all three modes, its felt recoil from 30.6 to 26.4% (Detonation), 31.5 to 28.0% (Operations) and 33.4 to 28.4% (Warfare) of the stock AKM's. Of its four play tests, `AR-57 440p` now agrees and `AR-57 old/new score` no longer does (26.7 against 27.0%; was 32.1 against 30.8%). The score was not fitted again.
- **Other repeated kick ids** (every weapon table searched): 65 in the base table (the ASh-12's high-damage barrel row, and the later `M4A1腰射枪管`, which `13020000569` uses); 71 (`M700全自动` for the M700's Whirlwind Frame; SVCH) and 72 (`MG3`; RM277), each once in the base table and once in the operator table. Within one table the last row counts (70 and 65, both recorded); which table wins for 71 and 72 is open. The M700 clip of 2026-12-26 does not decide it: the shared wobble hides the random part. Repeats in the gun kick, fire shake, appearance and main-stat tables are one row per trigger, skin or stat.
- **Recorded 2027-01-02** (single aimed shots, red dot, 60 FPS; 15 each, SVCH 8): only id 65 changed. Path length against the M4A1's: AR-57 0.78, Thompson 0.80 (expected 0.75), M4A1 against itself 0.98. Same-row test: RMS between two median vertical paths, 150 to 500 ms: AR-57 against Thompson 0.05 px, M700 against its December clip 0.34 px.
  - **65, settled: the last row, `M4A1腰射枪管`** (third ASh-12 clip, 16 shots; the spray's 150 ms per shot, 400 RPM, shows the heavy barrel is fitted). Fitting each shot's deviation from the clip's mean with the row's own return curve gives the yaw life and size. Life: M4A1 0.44 s (row 0.4), AR-57 0.32 and Thompson 0.34 (0.3), ASh-12 0.60 (95% 0.52 to 0.65): 0.5 in the last row, 0.3 in the first row and the gun's own. Size (SD, at about 25 px per unit as on the M4A1 and Thompson): 5.5 px, last row 5.9, first 1.5, own 4.4. At a life of 0.3 it would be 9.2 px. The shots go right though the row is centred: the [fixed path](#fixed-kick-path-2027-01-02). The clips before this one (barrel not confirmed) look the same.
  - **"Advanced Recoil System"** (effect text 100115) is on two parts only, this barrel and the AKM Practical Long Barrel Combo `13020000357`. What sets the recoil of both is the same: they swap the hip and aimed recoil rows and the firing kick row, all in the model. No further rule carries the name (inferred from the client's rules, not tested alone).
  - **Effect on the ASh-12** (all certified; no other pack changes): best builds keep their parts in Detonation and Operations and change two in Warfare's Max.
  - **71, points to two different rows, as we have it; not proven** (the [fixed path](#fixed-kick-path-2027-01-02) agrees)**:** the SVCH and M700 paths differ by 1.4 px, and sideways the M700 swings 22 px where the SVCH moves under 1. The frame also sets `AdditiveAnimId` 5552, which could cause that swing alone, and from about 280 ms the two vertical paths nearly match.
  - **72, very likely the RM277's own row, as we have it:** by the [fixed path](#fixed-kick-path-2027-01-02), 3 of its 15 shots are outside what `MG3` allows and none outside its own. Against it: the path's length (0.90, 95% 0.82 to 1.19) and shape fit `MG3`'s 0.4 s life better than its own 0.3 s.
  - **Does not work:** fitting the wobble curves to the mean path. With free time and size the curves of other guns fit as well.

<a id="fixed-kick-path-2027-01-02"></a>**A fixed sideways path adds to the random kick (2027-01-02)**

- **Cause of "always right":** `RandomKick.GunKickTrans.KickTransItems` names a path curve and a size. Read at its start, as for an isolated shot, it moves the sight by a fixed amount: start value times size. In row units, right positive: RM277 0.25, `MG3` 0.03, ASh-12 barrel (last row) 0.26, first row 0.10, ASh-12 own 0.60, SVCH 0.18; M4A1, Thompson and M700 0.
- **Test** (the clips above; size of the row's return curve in each shot, 25.5 px per unit, start 30 ms; predicted is the middle of the random range plus the path):

| Clip | Measured mean | Predicted, row used | Predicted, other rows | Shots outside the range, row used / other rows |
|---|---|---|---|---|
| M4A1 | 0.16 ± 0.07 | 0.09 | | 0 of 15 |
| AR-57 | -0.13 ± 0.04 | -0.12 (Thompson) | 0.09 | 0 / 4 of 15 |
| Thompson | -0.17 ± 0.04 | -0.12 | | 0 of 15 |
| RM277 | 0.21 ± 0.03 | 0.25 | 0.03 (`MG3`) | 0 / 3 of 15 |
| ASh-12, three clips | 0.18 to 0.20 | 0.26 (last row) | 0.10 (first), 1.10 (own) | 0 / 19 and 47 of 47 |
| SVCH | 0.00 ± 0.05 | 0.05 | -0.10 (M700) | 0 / 1 of 8 |
| M700 with the frame | -0.15 ± 0.07 | -0.10 | 0.05 (SVCH) | 4 / 0 of 15: its 22 px swing blurs single shots |

- **Spread between shots** (SD, 25.5 px per unit): right on the M4A1, AR-57 and Thompson. The RM277's is smaller than its row's, 0.05 against 0.12 (1.3 against 2.9 px, 15 shots), not explained. The ASh-12's depends on the fit: 0.10 to 0.15 here, 0.17 to 0.21 with the timing jitter removed, against 0.23, so it may not differ.
- **Not scored:** the kick score leaves the path out ([kick fade tests](../research/2026-12-25-kick-fade-and-sway-tests.md)). How it moves in a spray was not measured here.
- **Gun kick 202** (five of our shotguns): two rows with the same trigger, two curves, 0.7 and 0.9. Whether the game adds them or picks one is unknown. Nothing of ours reads the id, and no part swaps it, so no result depends on it.
- **Fire shake 8009:** two rows, used by no weapon and no part. The AWM-type rifles use 8012 and 8014.

**Part rules that swap firing animation or shake** (`PartsFunctionDataTable`, all modes unless noted):

| Part | Swap |
|---|---|
| `13020000173` | `FiringAnimId` → 2 |
| `13020000357` | → 60 |
| `13020000569` | → 65 |
| `13020000590` | → 21, `AdditiveAnimId` 5551 |
| `13030000060`, `13040000178` | → 47 |
| `13050000425` | → 71, `AdditiveAnimId` 5552 |
| `13050000427` | → 48 (not Detonation); `AdditiveAnimId` 8322, `FireShakerID` 8003 |
| `13520000002` | → 63, `FireShakerID` 8003 |
| `13560000002` | `FireShakerID` 8003 |
| `18030000006` | → 66, `FireShakerID` 8012 (TacticalEffective) |

Every target row is in the client's `WeaponFiringAnimTable`. Rows 21, 47, 60, 63 and 65 are missing from dfttk. Since 2026-12-20, the kick score follows these swaps:
- `tools/import_client_firing_anim.py` writes `data/client_firing_anim.json`, covering the always-on rules only.
- It also writes each weapon's own kick (`weapons`) and kick intensities from the client since 2026-12-22; all 60 profiles and 69 intensity sets equal the dfttk values they replaced. A weapon in the CombinationTables reads its row there first (AN-94, RM277, SVCH); AR-57 and Thompson share id 70, and both take the later row, the Thompson's ([recorded](#shared-kick-row-70-2027-01-02), 2027-01-02). The first reading is inferred.
- Two base rows reuse an id: 65 (ASh-12 high-damage barrel, M4A1 hip-fire barrel) and 71 (`M700全自动`, the SVCH combination row). For 65 the last row counts ([recorded](#shared-kick-row-70-2027-01-02)). For 71 the base row is used, reading the combination rows as scoped to their own weapon (inferred).
- The detailed random/spring kick stats follow the swaps too. On a weapon with no kick of its own (M700, .357) the swap is not scored or shown: kick is *Not measured* there (user, 2026-12-23). Gun Stability RMS was retired (2026-12-20).
- Not modeled: the `FireShakerID` swaps. `WeaponFireShakeTable` rows ("ROLL抖动") jitter the gun model by roll and translation; 8003's pitch and yaw values are 0. No stat or score reads them.

**Detonation curves on 9 weapons.** `WeaponMainAttributeTable` has default rows and 12 per-weapon rows, and each curve entry has two variants, `FloatCurve` and `FloatCurve_MP`. They differ on exactly 9 weapons:
- Control (Recoil H/V, and kick except on MK47): M4A1, QJB 201, MK47, QCQ171.
- Handling (sprint-to-fire, ADS move and silent-walk speed curves offset by 4 to 7): K437, M14, ASh-12, M7, SR-3M.

The Detonation redirect (`RedirectDataTables/BP`) does not override this table. Ours and the API agree that Operations reads `FloatCurve` and Warfare reads `FloatCurve_MP`. For Detonation, ours (dfttk) reads `FloatCurve` and DeltaForceAPI reads `FloatCurve_MP`. So all nine differences come down to one native rule. The curve input is the main stat gained over the weapon's base, not the stat itself: on the M4A1 (base Control 41) `FloatCurve` reaches its floor 0.3 at +45 (Control 86) and `FloatCurve_MP` its floor 0.4 at +55 (96), and they differ from the first point gained.

<a id="gunsmith-panel-check-2026-12-22"></a>**Gunsmith panel check (user, 2026-12-22; client version not recorded).** The detail panels print the resolved multipliers, so these need no firing.
- **Detonation reads `FloatCurve`.** M4A1 with the UR Spec Ops Tactical Stock `13040000110`, AR Modular Rear Grip, AR Heavy Grip Piece and Dawn Angled Flashlight Grip, the same readings in Detonation and Operations:

  | | Panel | `FloatCurve` | `FloatCurve_MP` |
  |---|---|---|---|
  | Control shown | 67 | 67 | 67 |
  | Vertical recoil | 0.43 | 0.4297 | 0.4869 |
  | Horizontal recoil | 0.63 | 0.6319 | 0.7160 |

  The user confirmed the stock; the AR SpecOps barrel combo also shows 67 but would give 0.35 and 0.51. The panel is the Gunsmith's; the other eight weapons and in-match values are not checked.
- **Displayed and effective Control are separate.** The Dawn grip's +8 is `DisplayAttrValues` only: the curve reads 59 (+18) while the panel shows 67. Its `GRecoil_V` −0.32 multiplies the curve (0.6319 × 0.68), it does not add to it.
- **The Stability panel's hit row ("hit flinch") is `GunSwayBeHitScale`.** Stock M4A1 plus the Marksman D-2 Rear Grip `13030000114` (Stability +4 only) keeps it at 0.8; `CameraSwayBeHitScale` would show 0.60. The other rows match the model: Stability 59, breath hold 25.74 s, held recoil 0.9 (0.9025), movement 0.74, sight stability 0.65.
- **Main stats above 100 keep counting; 100 is a display limit.** The user reported the uncapped column for both builds (Operations, default calibration):

  | Build | Reading | Uncapped (seen) | Capped at 100 |
  |---|---|---|---|
  | M4A1 at Accuracy 115 | hip spread | 0.93° | 1.13° |
  | PSG-1 at Control 105 | vertical, horizontal recoil | 0.49 | 0.52 |
  | PSG-1 at Control 105 | random kick | 0.57 | 0.70 |

  M4A1 parts: `13020000351`, `13130000229`, `13040000225`, `13140000043`, `13030000166`, `13330000002`, `13320000015`. PSG-1 parts: `13030000194`, `13020000486`, `13130000160`, `13040000110`, `13140000039`, `13320000001` twice. ADS time and the Stability curves end at or before 100 on every weapon.
- **Calibration bonuses add to the part bonuses (one `Mult_A` sum).** The M4A1 of the first check with the three weight sliders at maximum (rear grip +50, stock +50, Dawn grip +20) shows vertical recoil 0.33: 0.6319 × (1 − 0.32 − 0.16). Multiplying each bonus would give 0.36. Slider step rounding is below the panel's two decimals and stays unchecked.

**Row swaps.** Our packs carry every client `StaticAttributeReplace` on recoil, spread, bullet and movement rows (counts per target: ADS recoil 9 parts, hip recoil 9, hip spread 11, ADS spread 6 of 7, bullet 14 of 16, movement 7). The models resolve them through the calculator's references. Only one is missing (the FS-12's pump-mode swaps have [their own entry](#fs-12-pump-mode)):
- the HVK Whirlwind Gas Block `13560000002` Warfare bullet swap. The client writes it as `BulletFlyingId` inside the Warfare function, which our import renames `BulletFlyingId_Breakthrough` on other parts.

**Fire-mode conversions.** SVCH Carbon Fiber Long Barrel `13020000599` sets Auto as the only mode (`SuppportFireModes` = 0, `FireRateMode` 0). The M700 HVK Whirlwind Gas Block `13560000002` adds Auto (`DefaultFireMode` 0), takes 0.30715 s off `FireInterval` and `FireCD`, swaps damage and ADS/hip recoil rows, and sets shake 8003. Our rules match on fire rate and the swaps. The fire-mode fields are dropped, and the M700 conversion sets no `FireRateMode`. M700 Auto does fire at the shortened interval (0.45 − 0.30715 = 0.14285 s, 420 RPM).

<a id="fire-rate-recordings-2026-12-22"></a>**Fire-rate recordings (user, 2026-12-22; firing range, client version and other attachments not recorded).** Shot times come from the audio (matched filter, 0.5 ms grid), checked against the 60 FPS ammo counter.
- **M700 Whirlwind:** 20 shots in one magazine, mean interval 142.8 ms (420 RPM). Single intervals vary by up to 8 ms.
- **M250 Monolith (75 rounds):** the interval into shot n reads the curve at n − 1 shots fired, as modeled. Reading it at n − 2 would repeat 133.2.

  | Interval (ms) | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | from 10 |
  |---|---|---|---|---|---|---|---|---|---|---|
  | Recorded | 135 | 125.5 | 125 | 117.5 | 117 | 109 | 109 | 101 | 100.5 | 96 |
  | Model | 133.2 | 125.4 | 125.4 | 117.2 | 117.2 | 109 | 109 | 100.8 | 100.8 | 95.9 |

**AN-94 timing.** `WeaponAttributeTable_AN94`: `FireInterval` 0.1 s, curve `AN94_firerate` on the continuous-fire count (×1/3 for counts 0–2, ×1 from 3), `ComboResetInterval` 0.18 s and `ComboDecayRateMultiplier` −1. That gives three shots at 1,800 RPM, then 600 RPM, with 100 ms from shot 3 to 4. The opening restarts 280 ms after the last shot: the 180 ms starts once the 100 ms interval has run out ([recordings](../recoil/an94_automatic_timing.md#reset-recordings-2026-12-22)). [AN-94 timing](../recoil/an94_automatic_timing.md)

**Part effects per mode (adopted 2026-12-20).** `tools/import_client_part_effects.py` writes the client's numeric part and weapon ops (`data/client_part_effects.json`, 709 items). `apply_client_part_effects` puts them in place of dfttk's on every target the pack models. `tools/audit_client_part_effects.py` compares the two: 3,376 item-modes identical and 101 different. Only 6 differences moved a modeled value:
- SR-25 HVK Binary Trigger Stock Kit `13040000252`, all modes: `GRateOfFire` −0.12 against dfttk's −0.0534, so 414 RPM instead of about 385.
- ASh-12 `18010000012` Detonation: own `DisplayAttrValues.2` 30 (dfttk 35).
- `18010000023`: own `DisplayAttrValues.2` = 30 in Detonation, not Warfare.

The rest are ops the pack does not model: animation, IK, view and reload rules; fire-mode rules, carried as special-fire overrides; and row swaps with no row profiles yet. The missing swaps are damage on `13120000381`, sway on `13020000556`, and the `FiringAnimMode` switch on `13050000425`. That switch confirms the base-table reading of row 71. 12 item-modes (4 parts) are not in the client.

**Recoil, spread, aiming and bullet rows (adopted 2026-12-20).** `tools/import_client_rows.py` finds the client row behind each pack profile and converts it to pack form (`data/client_rows.json`); `apply_client_rows` replaces dfttk's contents. It reads:
- the weapon's attribute row, per mode: `RedirectDataTables/MP` is Warfare, `RedirectDataTables/BP` is Detonation, the plain table is Operations;
- the part's unscoped row-swap op.

Tables merge across `WeaponBase`, the `RecDataSet` folders (AN-94, RM277) and the operator `CombinationTables` (SVCH has rows only there). No id is defined twice with different contents.

Of 728 weapon and part profiles, 723 were identical:
- **Recoil 188/192:** the 4 differences are two malformed tokens. Row 11430 (`18010000043`, both hip and ADS) has `3`.7` at shot 38, and row 11190 (`18010000044`) has `1.3-` at shot 11. dfttk read both as 0; we read them as C `atof` does, giving 3 and 1.3. This is inferred and listed with the in-game checks.
- **Spread 179/180:** RM277 `18010000049` hip spread is 2.35/5.9 in both client tables; dfttk had 2.7/6.8.
- **Aiming:** 69/69 identical.
- **Bullet:** 239/239 identical. Row 31703 has one falloff distance and no rate; we read it as no falloff, as dfttk does.

**Ammo rows (adopted 2026-12-20).** An ammo profile `authoring:ammo:<itemId>:<kind>` reads the ammo's `WeaponPart/AmmoDataTable` row (keyed by `ItemId`): `AimShootSpreadId` for ADS spread, `WaistShootSpreadId` for hip spread, `WeaponBulletId` for bullet rows. All 21 spread and 3 bullet profiles are identical to dfttk.

**Damage rows (adopted 2026-12-20).** A weapon's `AttackerValueId` points to `Damage/AttackerValueTable`, whose per-mode id points to a `Damage/DamagePointValue` row (keyed by `AttackerValueId`). Matched against dfttk: `DefaultDamageId` is Operations, `DamageIdGameMode01` Warfare, `DamageIdGameMode02` Detonation. Parts swap either that per-mode id (`AttackerValueId.DamageIdGameMode02`) or the whole attacker row (`AttackerValueId`); a few parts write a damage row id into `AttackerValueId` directly. `damageByMode` flesh and armor damage now come from the weapon's row too; the pellet count stays dfttk's. 255 of 257 profiles are identical. The 2 differences are hitbox multipliers, with one client row for each id and no operator combination row:
- FS-12 `18030000006` Detonation (row 330006): client lower chest 1.0 and limbs 0.6; dfttk 0.9 and 0.4.
- Compound Bow `18150000001` Warfare (row 215001): client thigh 0.7; dfttk 0.9.

`13020000173` overrides only `DamagePointId.HeadDamageRate` (a numeric op, not a row swap).

**Weapon attributes and fire control (adopted 2026-12-20).** `tools/import_client_weapons.py` converts each weapon's Operations `WeaponAttributeTable` row into the pack's `weapon` fields (`data/client_weapons.json`); `apply_client_weapons` writes them over dfttk's. That covers fire modes and timing, ammo type, magazine and carried ammo (Detonation from `MaxCarriedAmmoCount_BombDefusal`, Warfare from its redirect row), projectiles per shot, reload, equip and sprint-to-fire times, shot distance, hit-sway scales and the base main stats. 2066 of 2070 fields were identical. The 4 differences, now the client's:
- AN-94 `18010000052` fire modes: client Single, Burst and Auto; dfttk Auto only. Certificates did not change.
- FS-12 `18030000006` fire modes: client adds `SinglePump`.
- Compound Bow `18150000001` carried ammo: client 16 in Operations (dfttk 30); Detonation 30 in both.

`WeaponClipCapacityTable` `BaseClipCapacity` equals the magazine size of all 69 weapons. Magazine parts set `GMagCapacity` through the client part effects; the M250 Monolith overlay holds the client's own values (functions 150400, 1150400). Pellets per shot are `ProjectileNumPerShot` per mode (`ammunition.projectileCountByMode`, used for `damageByMode.pellets`); all 207 weapon-mode pairs equal dfttk's.

**Breath sway base (adopted 2026-12-20).** `sway.baseBreathRangeDegrees` = 0.4 × the `StandBreathFactor` of the weapon's `WeaponAppearanceTable.HoldBreathId` row in `WeaponHoldBreathTable`.
- **Inferred:** the 0.4. The weapon detail screen (`LuaSource/.../SubSecondWeaponDetailGunStability.lua`) shows `BreathRange` from native `GetHoldBreathTableAttrByWeaponDesc`, rounded by `GetPreciseDecimal`. dfttk's values are 0.4 × the factor rounded to 2 decimals on all 68 other weapons, so packs now carry it unrounded (0.4525 for 0.45).
- **dfttk error fixed:** RM277 `18010000052` had 0.95625, its raw factor; the client gives 0.3825.
- The calculator's breath target is `WeaponAppearanceTable.HoldBreathId.StandBreathFactor`, so part ops scale the same factor.

<a id="raw-breath-sway-2026-12-25"></a>**Raw breath sway (client 1.103.37119.20, read 2026-12-25).** The client has the motion itself, not a value in degrees that confirms the 0.4.
- **Source:** `WeaponAppearanceTable.GunSwayId` → `WeaponGunSwayTable.GSCamera`: rotation curve `gunsway_Idle_11` × `RotationAmplitude` 0.1, `ZoomScale` 2. `GSAimingIdle` plays the same curve (procedure animation 8008) at `Intensity` 0.008.
- **Curve:** 2.7 s of keys, `AnimDuration` 19 s. Its first axis runs -0.212 to 0.425, its third -0.650 to 0.458, the second is absent. Times 0.1 that spans 0.064 and 0.111.
- **Confirmed on video (2026-12-25):** the curve repeats every 19 s; its first axis is vertical, its third horizontal ([clips](../research/2026-12-25-kick-fade-and-sway-tests.md#sway-video)). Its size follows our breath stat: D/C 1.13 measured, 1.13 predicted.
- **Not settled:** the unit, and how native code applies `ZoomScale` and the factor. No product of these fields tried gives 0.4 (0.111 × 2 = 0.22), so the shown degrees stay inferred: use them to compare builds, not as measured sight travel.
- **Guns differ only in size.** All 69 use the same curve, amplitude and `ZoomScale`; `StandBreathFactor` is the only standing difference found. It runs from 0.5775 (0.231°: SVD, SVCH, SV-98, AWM) to 1.2 (0.48°: CI-19, AR-57, MDR), median 1.0 (0.4°). The 66 weapons with rows in the Warfare and Detonation copies have the same factor there.
- **Stance:** crouched is 0.5 to 0.57 × standing, prone 0.25 to 0.29 ×.
- **Holding breath:** `HoldBreathScale` is 0.2, but 0.05 on the SV-98, AWM, R93, M700 and Compound Bow (`GunSwayId` 8013). The detail screen uses 0.15 for every gun (`LuaDisplayBreathFactor`), so our held value may be wrong for both groups (inferred, not checked in game).
- **After holding:** `gunsway_UnholdBreath` peaks at 2.6 × after 0.2 s and is back to 1 × at 7 s; the detail screen shows 2 ×.

<a id="fs-12-pump-mode"></a>**FS-12 pump mode (scored since 2026-12-26).** The Workshop lists it as its own weapon, "FS-12 Shotgun (Pump)", id `18030000006-pump`.
- **Source:** the FS-12's `TacticalEffective` ops are its `SinglePump` fire mode (the detail screen's `_bSinglePumpFireMode`). In the client only the FS-12 has such row swaps. The importers keep them under the entry's id; `tools/client_packs.py` `pump_pack` puts them in place of the semi-auto rows. Any later weapon with a pump mode gets an entry the same way.
- **What changes:**

  | | Semi-auto | Pump |
  |---|---:|---:|
  | Fire rate | 300 rpm | 71 rpm |
  | Damage per pellet, Operations / Warfare / Detonation | 14 / 18 / 15 | 18 / 25 / 18 |
  | Largest hip spread (Warfare) | 3.8° (6.0°) | 2.0° (2.5°) |
  | Largest ADS spread | 1.0° | 0.4° |
  | Firing animation row (kick) | 67 | 66 |

  Warfare also swaps the bullet's range falloff. The recoil rows are the same, so the pattern per shot is too.
- **Fire rate:** 60 / 0.85 s. The 0.45 s `ChamberTime` counts as part of that interval, as on the M870 (user decision 2026-12-26; not measured in game).
- **Inferred:** the client swaps the Warfare hip spread twice (13062, then 13065); the last one is used.
- **Not modeled:** the fire shake id 8012, as on every weapon.
- **Build codes** open the normal FS-12: the code does not hold the fire mode.
- **Result:** stock to best build certified in all three modes. Operations and Detonation pick the same parts as semi-auto; Warfare takes the UR Spec Ops Tactical Stock instead of the 416 Stable Stock.

**Packs from the client alone (adopted 2026-12-22).** `tools/client_packs.py` builds all 69 packs from `data/client_*.json` and `data/pack_extras.json`; the dfttk snapshot frames nothing any more.
- **Check:** with list order matched, 197 of 207 solver models equal the old packs'. The other 10: the M250 gains zero ops on the Monolith, the Compound Bow's retired magazine `13120000381` gains a damage swap dfttk left out, the M870 loses two unreachable parts (`13110000027`, `13120000228`) and an empty socket, and the MDR `18010000051` lists its two fire modes in another order. Evaluated stats of these builds are identical.
- **Parts:** every option reachable through `PartsRuleTable` sockets and `VoidPartsTable` mounts. `playerSelectable` = not `GameItem.IsModelOnly` and not `PartsDataTable.IsHiddenInGunsmith`; three exceptions are in the extras.
- **Tunings:** `PartsDataTable.TuneIds` → `TunePartFunctionTable`. **Main-stat rules:** `WeaponMainAttributeTable`, where a weapon's own row replaces the `RecId` 0 default.
- **Playable weapons:** `CompetitiveArmoryTable` lists exactly our 69. `bRelease` does not tell them apart (40 unreleased weapons carry it).
- **Rail positions** (`tools/import_client_rails.py`): each notch is a mesh socket, e.g. `StoCase_point_18` on the M4A1's buffer tube (`WeaponExtraModelTable`) or `For_point_25` on a handguard. Only meshes in the tuning's `FindSocketsItemIds` count, else the host part. The fine-tuning script uses only the number of notches; the slider steps floor(100 / (n − 1)) around 50 (inferred). All 2,742 mounts match the positions kept before.
- **Firing schedules:** `VariableFireRateCurves` scale the interval into shot n + 1 at n shots fired; `bEnableVariableFireRate` and `VariableFireRateCurveIndex` ops switch them on and choose one. `SuppportFireModes` and `GFiremode` ops switch fire modes (`GFiremode` removals read as bits, inferred). All ten special weapons match.
- **Bound ammo:** `BoundAmmoDataId` → `AmmoDataTable` multipliers. The burn and detonation effects on hit are not carried: nothing reads them.
- **Kept by hand** (`data/pack_extras.json`): hidden parts left out, three selectable overrides, and a few category, image and price exceptions.

**Attachment compatibility and the Detonation shop (adopted 2026-12-20).** `tools/import_client_gunsmith.py` writes `data/client_gunsmith.json`. `tools/client_packs.py` `assembly` and `builder_server.catalog` read it.
- **Socket options:** an item's `PartsDataTable.RuleId` selects its `PartsRuleTable` rows, one per (socket, option item). `PartsRuleGroupTable` groups arrive already expanded, and no mode has its own table.
  - **Totals:** 2,932 of 2,946 sockets were identical; after the import 2,942 are.
  - **Changes:**
    - The M870 no longer offers AT4 ammo and an AT4 sight (neither player-selectable).
    - The AN-94 default handguard's foregrip socket takes the client's 14 grips, not dfttk's 22. In every mode that equals the published Detonation list plus the Phase Combat Foregrip and a hidden grip. The `MODE_RESTRICTIONS` overlay still narrows Detonation to the published list.
    - The AN-94's default barrel `13020000619` and magazine `13120000390` now provide their client sockets: 29 muzzles, and the Badger Small Mag Assist in socket 44. Its certified "limited" benchmark changed.
    - The White Phosphor scope on the AN-94 is in the client's list, so it left `COMPATIBILITY_ADDITIONS`.
  - **Left out:** five hidden client options (`excluded` in `data/pack_extras.json`): `13600000001`, `13020000626` (M250 Focus Barrel Void), `13020000627` (HVK Variable Pressure Barrel Kit), `13050000435`, `13120000401`.
  - **Kept:** the Monolith's muzzle socket.
  - `IsHiddenInGunsmith` does not remove an option: dfttk lists those items too.
- **Extra occupancy:** `PartsDataTable.ExtraOccupySockets`, 269 of 269 identical.
- **Detonation shop:** identical to dfttk except for 5 parts no player can mount.
  - Tier `ArmGroup` and `GunsmithLimit` come from `CompetitiveArmoryTable`. The weapon price is the weapon's own `PartsDataTable.BlastingGunsmithCost`; `BombDefusalItemTable.ItemPrice` is a different, higher number.
  - 69 of 69 weapons and 2,537 of 2,542 part costs match. Four parts the client lacks keep a listed cost (`partCosts` in the extras; none is player-selectable); Dragon's Breath `13550000001` is 0 in the client, 200 in dfttk.
  - `IsHiddenInGunsmith_BombDefusal` matches dfttk's 3 hidden items.
  - **Round money** (client 1.103.37119.20): `BombDefusalScoreRuleTable` pays 800 at the start, 3,300 for a win, 2,400 / 3,100 / 3,800 for one / two / three losses in a row, 1,000 for a passive loss, 300 for a plant and 6,000 at the start of overtime. A kill pays 200; with a Standard / Elite / Special gun 500 / 200 / 100 (the killer's gun counts; rule and amounts confirmed by the user 2026-12-27). `BombDefusalLevelRuleTable`: 7 wins, 115 s rounds.
  - Armour (helmet and vest 1,000, vest alone 600; both confirmed by the user 2026-12-27) and abilities (150 to 300) come from `BombDefusalItemTable`, which lacks some newer guns. The live server sends its own prices.
  - Confirmed by the user 2026-12-27: win 3,300 and first loss 2,400; one part point costs one unit of round money (full M4A1 2,400); unspent money carries over between rounds. Loss streaks, passive loss, plant and overtime amounts are from the client files only.
- **Default and forced mounts (`assembly.coupling`):** from `VoidPartsTable` (every variant, including `WeaponDataSet/RecDataSet/AN94`). Each row is (weapon `RecId`, socket, filler item): the void part shown in the socket when nothing else is there.
  - A row without a condition is a stock part (`always`, `default`).
  - A row with condition `ItemIds` applies while one of those parts is mounted. It is `default` when that part owns the target socket: its own stock sub-part, e.g. a HAMR scope's mini sight in socket 40. It is `forced` when the socket is a sibling: a barrel's handguard, or a kit's parts. That split matches all 291 of dfttk's conditional rules.
  - **Stock builds:** the always rules equal each weapon's stock preset (`RecFunctionTable.DefaultPreset` → `GunDescTable`) on 68 of 69 weapons. Warfare's clear preset and Detonation's preset are the same tree. `MPDefaultPreset` is a Warfare starter loadout, not the stock build.
  - **Totals:** 571 of 578 rules were identical; after the import 574 are.
  - **AN-94 changes** (its own void table):
    - Its void muzzle `13130000238` is stock, so the stock preset `10010003903` matches.
    - Handguard `13050000424` is forced by the void barrel, not always mounted. Barrels 628/629 force their own handguards.
    - The HAMR mini sight default applies as on other weapons.
    - Certificates did not change.
  - **Left out:** three rules whose parts no pack carries:
    - The Monolith forces the void barrel `13020000626` into socket 72. That void barrel has no stats and the stock barrel's 24 muzzles, which the Monolith's own muzzle socket already reproduces.
    - The hidden PSG-1 HVK barrel kit `13020000627` forces two parts.
  - **Portraits:** a filler mount the client has no model for (the AN-94 void muzzle) shows its host's picture (`builder/weapon-layers.js`).

<a id="hit-sway-and-ads-spread-2026-12-20"></a>
**Hit sway and ADS spread (2026-12-20).** `WeaponDisplay/PartsFunctionGroupDataTable` lists the attributes each rule key modifies.
- `BehitGunSway`, the Stability curve's target, modifies only `CameraSwayBeHitScale`.
  - Part ops on `CameraSwayBeHitScale` therefore fold into the `BehitGunSway` target (`CLIENT_TARGET_ALIASES`), and the kernel sums their Mult_A with the curve's.
  - Registry stat `hitCameraSway` = weapon `cameraSwayBeHitScale` × that bucket.
  - `GunSwayBeHitscale` is a separate attribute that only part ops move: `hitGunSway` = weapon `gunSwayBeHitScale` × its bucket.
  - dfttk's single "hit sway" scaled the gun base by the camera curve. The Stability card now shows camera and gun.
  - Examples: the SR-25 handguard `13050000370` (−80%) gives 0.16 for both. The AR grip patch on an M4A1 gives gun 1.2 and camera 0.904.
- `GSpread_ADS` modifies the ADS spread row: `AreaSize` and the three `AreaShootSpreadLongDelta*` growth terms. Packs do not carry the growth terms.
  - Registry stat `adsSpread` = the row's `baseSpreadDegrees.horizontal` × the `GSpread_ADS` bucket. The calculator's `waist.aimSpreadDeg` stays unscaled; maximum ADS spread (`SpreadMax`) is not in the group.
  - Only shotgun rows have an area (rifles are 0). Example: the M1014 with barrel `13020000453` and muzzle `13130000189` goes from 0.45° to 0.405°.
- **Checked (direct targets):** `WeaponMainAttributeTable` gives each direct rule key factors X and Y (`GSpread_ADS` 0.67/10, velocity 1.5/10), but the game does not scale by them. A direct target takes the main stat's relative change unchanged. See [X/Y factors](#functionitems-xy-2026-12-20).

**Main-stat curves and calibration (audited 2026-12-20).** Both are already client-identical, so nothing is imported:
- `tools/audit_client_curves.py`: all 3,726 weapon × main stat × rule target × mode curves match `WeaponMainAttributeTable` (the weapon's own row, else the default) and its `FloatCurve` assets, mapping types included. Detonation reads `FloatCurve`, as dfttk does ([confirmed on the M4A1 panel](#gunsmith-panel-check-2026-12-22)).
- `tools/audit_client_tunes.py`: all 691 part tunes match `TunePartFunctionTable` through each part's `TuneIds`: slider type, range, rule targets, modifiers and `PartTuneCurve` curves.
- `MinDisplayValue`/`MaxDisplayValue` (0–100; 0–200 and 0–500 for main stats 1 and 2) are display limits: stats beyond them still act ([confirmed](#gunsmith-panel-check-2026-12-22)).

Run both after a game update.

**Movement rows (adopted 2026-12-20).** The weapon attribute row has one movement id per mode: `MovementSpeedID` (Operations), `BattlefieldMovementSpeedID` (Warfare), `BombDefusalMovementSpeedID` (Detonation). Each points to a raw `Character/MovementSpeedConfig` row (keyed by `SpeedID`), not a formula: walk is `StandRunSpeed`, sprint `StandSprintSpeed`, silent move `StandSilentWalkSpeed`, ADS factor `StandAimSpeedFactor`, firing factor `StandFireSpeedFactor`. Parts swap `MovementSpeedId` in Operations and Detonation and `BattlefieldMovementSpeedId` in Warfare. All 228 profiles are identical to dfttk. Row 30301 is defined twice with different silent-walk speeds (190 and 290); no profile uses it.

Nearly every recoil row also has a per-shot random range; the packs carry it and the solver does not model it ([random recoil](../recoil/random_recoil.md)).

<a id="malformed-recoil-tokens-2026-12-22"></a>**Malformed recoil tokens (2026-12-22).** Entries in `WeaponRecoilTable` horizontal lists that are not plain numbers. We read them as C `atof` (inferred: the parser is native).

| Weapon | Rows | Shot | Token | Read as | Probably meant |
|---|---|---|---|---|---|
| MK47 | 11430, 11431 | 38 | ``3`.7`` | 3 | 3.7 |
| MCX-LT | 11190, 11191 | 11 | `1.3-` | 1.3 | 1.3 |
| SR-25 | 15070, 15071 | 5 | `-` | 0 | −1 |
| Marlin | 15320, 15321 | 5 | `-` | 0 | −1 |
| PSG-1 | 15310, 15311 | 7, then every 6th to 67 | `--2` | 0 | −2 |

The last three were missed before because dfttk also reads 0. On the PSG-1, 0 drops a left kick every sixth shot, so the modeled spray drifts right. Its Lowest Recoil score uses one shot (`single-trigger-chart-v1`): solving stock Operations and Detonation with 0 and with −2 gives the same certified builds and scores. The 20-shot chart, and horizontal recoil goals or limits that read it, do depend on the reading.

**Attribute limit table (does not clamp recoil, checked in a match 2026-12-22).** `WeaponBase/WeaponAttributeLimitTable` has 14 weapon rows. AKM's row has `VerticalRecoil` −0.6 and `HorizontalRecoil` −0.4, QBZ95-1 −0.5 and −0.5, the other 12 −0.5 and −0.4. All 14 also have `RecoilReroundScale` 0.5, `KeepFireStability` 0.6, `WaistBaseSpreadReduction` −0.6 and `KeepFireAccuracy` 0.6. `DataTableAssetInfo` gives it `UseScene` 152. Reading the bits from the mode folders (inferred): 8 is Operations, 16 Warfare and 128 Detonation in a match, and 4 the lobby and Gunsmith. So the table loads in matches only, like throwable damage. If these are limits on total part reduction, they bind: our AKM Detonation pattern-only Max build has `GRecoil_V` −0.82 and `GRecoil_H` −0.47 against stock. We do not model the table. **Why it does not apply (inferred from the tables):** `WeaponDisplay/WeaponAttributeDetailTable` rows 301/302 define these limits as `MULT_A_Min` (default −0.7) on `...ShootRecoil.Vertical`/`.Horizontal`, while `GRecoil_V`/`GRecoil_H` modify `.VerticalScale`/`.HorizontalScale` (`PartsFunctionGroupDataTable`). The 14 weapons include the discontinued SKS, so the table looks like a leftover. The clamp code is native.

<a id="akm-limit-check-2026-12-22"></a>**In-match AKM check (user, 2026-12-22; Operations raid on Easy, client version not recorded).** Two full 30-round magazines each, stock and modded, same wall and spot, no mouse input. The modded AKM predicts vertical recoil ×0.18 and horizontal ×0.54: Scorpio Rear Grip `13030000170` (weight +50), Beaver Long Barrel Combo `13020000491`, Sandstorm Vertical Compensator `13130000168`, UR Spec Ops Tactical Stock `13040000110` (weight +50), Dawn Angled Flashlight Grip `13140000042` (weight +20).

| Climb, aim point to highest hole (1920 px screenshots) | Spray 1 | Spray 2 | Mean |
|---|---|---|---|
| Stock | 240 px | 223 px | 231 px |
| Modded | 38 px | 35 px | 36.5 px |

The ratio is 16% (15–17% across pairs). The model gives 18%; a −0.6 clamp on the total gives 40% (about 93 px), one on part and slider bonuses alone 26% (about 60 px). So the AKM row does not clamp in-match recoil. The other 13 rows and the −0.7 default are taken to behave the same; they were not fired.

<a id="m14-first-shot-check-2026-12-28"></a>**Full-auto first shot, M14 (user recordings, 2026-12-28; Garena, Operations firing range, 60 FPS, a VMX sight on an otherwise stock gun as asked; client version not recorded).** Question: does shot 1 of full auto read `SingleOrBurstShootRecoil` (vertical 1.0) or the first `ContinueShootRecoil` entry (17.0)? moligod.com's trajectory uses the single value for shot 1. Climb held after each shot (`tools/recoil_climb.py`, crops `560:480:640:30,360:520:1250:130`), three magazines:

| | Shot 1 | Shot 2 | Shot 3 | Shot 1 / shot 3 |
|---|---|---|---|---|
| Measured | 39.6, 36.5, 41.6 px | 73.0, 68.6, 77.1 px | 105.9, 100.7, 116.4 px | 0.37, 0.36, 0.36 |
| Full-auto pattern from shot 1 (ours) | | | | 0.34 |
| Single value, then the pattern | | | | 0.03 |

So full auto reads the continuous pattern from shot 1; no change to the score or charts. Control: the first five single-fire shots each peaked at 4 to 9 px and settled within 4 px of the start. Random draws and spring recovery are not separated out.

<a id="m16a4-burst-check-2026-12-22"></a>**M16A4 burst recoil (user recording, 2026-12-22; firing range, iron sights, client version not recorded, stock build as asked).** Four 3-round bursts and two single shots. Vertical camera climb, mean of two wall areas either side of the sight (this cancels camera roll), as a share of the burst's total:

| | After shot 1 | After shot 2 | Total |
|---|---|---|---|
| Measured, 4 bursts | 0.35, 0.38, 0.23, 0.30 (mean 0.32) | 0.63, 0.71, 0.58, 0.61 (mean 0.63) | 35.8, 38.4, 35.7, 35.3 px |
| Continuous pattern (our score until 2026-12-22) | 0.13 | 0.41 | 1 |
| Single value, then the loop section (dfttk's current calculator) | 0.49 | 0.75 | 1 |
| Single value repeated for every shot | 0.33 | 0.67 | 1 |

So a burst reads `SingleOrBurstShootRecoil`, and a one-entry pattern repeats: neither our old score nor dfttk was right; dfttk was closer. One single shot climbed about 12 px, a third of a burst; the other fits less well (mouse movement). Shot spacing fits the client's 67 ms `BurstFireInterval`. Inferred: a list with several entries (MK4 `18020000012`) is read shot by shot. Not tested: what follows when a longer list runs out.

**93R (second recording, same day; red dot mounted, other parts not recorded).** The rival rules differ in kind here: the client's single value is 2.0 and its continuous and loop sections are 0. Climb after shots 1 and 2 as a share of the total, from the trough before the next shot: 0.29/0.57, 0.32/0.65, 0.35/0.61, 0.35/0.61 (mean 0.33/0.61; total about 16 px). Repeating the single value gives 0.33/0.67, dfttk 1/1, the continuous pattern no climb at all. This confirms the rule.

**In the score** (2026-12-22): `createTriggerPattern` (`tools/timed_recoil.mjs`) and Rust's `trigger_trajectory` read the single/burst section alone, last value repeated, and multiply by the recoil multipliers with the `GRecoil_H/V_singleorburst` bonuses added, as `PartsFunctionGroupDataTable` maps them. The builder's recoil charts, the 20-shot recoil numbers and their limits follow the same rule for every build without full auto (`tools/recoil_span.mjs`).

**Camera-shake units.** `WeaponRecoilTable` names `RecoilShakePitch`/`Yaw` amplitudes without a unit. Degrees is only the engine's rotation convention, so this is still unconfirmed.

## Integral stocks and bow sights cannot be calibrated (2026-12-28)

Reported and checked in game by the user (client 1.103.37119.28): Restricted Zone `13030000115` and Resonant 2 `13030000178` Integral Stocks and the Compound Bow's sights cannot be calibrated; Vector Resonant `13040000123` and the RM277 and MDR recoil pads can.

- **Tables:** `PartsDataTable.TuneIds` still lists two sliders for each, the same in client .20 and .28, so the tables alone do not show it.
- **Slot:** the two locked stocks mount in slot 38 (`StoKit_point`), the Vector's in slot 3 (`Sto_point`). The calibration screen's slot list, `GunsmithFineCavasPointConfig.lua`, has `Sto_point` and not `StoKit_point`. That a slot missing there cannot be calibrated is inferred from the names. The bow sights (slot 58, `BowScope_point`) are missing and locked too. The recoil pads (slot 28, `StockP_point`) have no entry by that name yet do calibrate; the list's `Connector_point`, which no slot in `PartSocketsTable` is called, may be theirs.
- **Model:** follows the tables, so the stocks are calibrated (user, 2026-12-31). The calibration screen still refuses them, but a build code carries the values and the game applies them: M4A1 codes with both sliders at an end showed the predicted ADS times, 325 and 352 ms for Restricted Zone (339 at 0), 238 and 269 for Resonant 2 (253 at 0). From 2026-12-28 to 12-31 both were held at 0. The bow sights' sliders change only zoom and eye relief.
- **When and why:** unknown. No official Steam announcement up to 2026-12-23 mentions it, and the list is the same in the oldest export, client .20.
- **Unchecked:** the 93R Weasel kit (handguard slot 4) can no longer be selected in game; it is already a legacy item, left out of searches.

## Open questions

- <a id="functionitems-xy-2026-12-20"></a>**Resolved 2026-12-20: `FunctionItems` X/Y are not applied to direct targets.** No Lua reads `FunctionItems`. The AVA engine (`delta-gun-tierlist/src/engine/weapon_state.py`, verification anchors) matches official M4A1 muzzle velocities bit-for-bit: Range `Mult_A 0.30` takes 575 to 747.5 and `0.18` to 678.5, the relative change with no X/Y factor. Our kernel gives 748 and 678 (displayed rounded). The stacking rule: absolute value = curve(stat) × product of scales + sum of addends, `Mult_A` = 1 + v, `Mult_C` = v; ADS time confirms it.
- The units of `AreaSize`/`SpreadMax` (probably degrees), and where the 0.1 recoil factor is applied in the engine.
- Whether our models apply the row swaps above (`AimingId.RecoilId`, `WaistShootRecoilId`, spread and bullet rows), or only the firing-kick swap already in TODO.
- Which mode each `RedirectDataTables` folder covers (`BP`, `MP`), and how the `MP/` curves are selected.
