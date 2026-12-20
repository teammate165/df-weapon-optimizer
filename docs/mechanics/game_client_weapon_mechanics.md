# Weapon mechanics from the game client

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

The same row also holds:

- `RecoilShakePitch`/`RecoilShakeYaw` camera shake: weighted random amplitudes (`Percent`, `AmplitudeMin`/`Max`), damping, and an optional fire-count scale curve.
- `SideAimingRecoilFactor` for canted aiming.
- `SpringGunKick`. It is enabled only on the M4A1's ADS row: pitch 0.2–0.3, yaw 0 to −0.2.

**Hip and ADS recoil patterns are the same on the M4A1.** Rows 11010 and 11011 differ only in camera shake and `SpringGunKick`.

### Spread

- **Hip (11010):** an oval `AreaSize` of 2.2464 that grows per shot by `FireSpreadItems` (1.0 plus 0.75 extra), capped at `SpreadMax` 5.6, and recovers at 15 per second. Shot positions use `UniformDistribution` with a central-limit modifier at one sample. Movement multiplies spread: walk or run 1.25, crouch 0.9, prone 0.8, jump 1.3. These state multipliers change spread only. The crouch and prone recoil factors are 0 (off).
- **ADS (11011):** `AreaSize` 0 and no `FireSpreadItems`. **An aimed M4A1 bullet goes exactly where the sight points, with no bloom;** all aimed inaccuracy comes from recoil and sway.

### Visual kick and sway

These layers move the gun model and the camera, not the bullet's path.

- **Gun kick (`WeaponGunKickTable`):** rotation curves triggered on `EveryFire` or `FirstFireLoop`, with amplitude, blend-in and blend-out.
- **Fire shake (`WeaponFireShakeTable`):** per-axis pitch, yaw, roll and X/Y/Z shake.
- **Firing animation (`WeaponFiringAnimTable`):** the random and spring kick that the repo's kick score models (`data/dfttk_firing_kick_profiles.json`).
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
  - So the table checks ADS and range, but not recoil, and it can't serve as ground truth for the current patch's recoil. It must never seed a solve.
- **New: the missing firing-animation rows.** `WeaponFiringAnimTable` has all 67 rows, including the five that dfttk and DeltaForceAPI lack: 60 `AKM_上跳版`, 65 `M4A1腰射枪管`, 21 `M249腰射套件`, 47 `ColtPythonStock`, 63 `Marlin快速`. See the TODO kick item.
- **Modes differ.** Parts carry separate functions per mode. dfttk's `mp` series for the M4A1 Control curve bottoms out at 0.4 instead of 0.3; the client curve behind it isn't located yet.

## Open questions

- The exact `FunctionItems` X/Y arithmetic. The stacking is reconstructed upstream (delta-gun-tierlist `src/engine/`): absolute value = curve(stat) × product of scales + sum of addends, `Mult_A` = 1 + v, `Mult_C` = v. ADS time confirms that rule; the precomputed table is too old to confirm recoil.
- The units of `AreaSize`/`SpreadMax` (probably degrees), and where the 0.1 recoil factor is applied in the engine.
- Whether our models apply the row swaps above (`AimingId.RecoilId`, `WaistShootRecoilId`, spread and bullet rows), or only the firing-kick swap already in TODO.
- Which mode each `RedirectDataTables` folder covers (`BP`, `MP`), and how the `MP/` curves are selected.
