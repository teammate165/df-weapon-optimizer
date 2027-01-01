# Comparing DeltaForceAPI stats with the client

Stats and rules come from the game client; use this to explain a difference, never to override the client.

**Full sweep, 2027-01-02** (69 weapons and 587 parts × 3 modes, 1,965 calls, no errors, no 429 at 4 calls at a time and about 8 a second; compared with the sweep of 2026-12-17 and with our client import). The API now carries nearly all it lacked, but its weapon values still predate the 12-10 balance. The client stays the source for stats.

New fields:

| Field | Content | Against the client |
| --- | --- | --- |
| `GetItemWeapon` `ammo` | every weapon's ammo: caliber, penetration, damage, armor, limb and speed multipliers, pellets; `ammoDeltaForceId` is the **game's own item ID**, which no other item in the API has | with `boundAmmo`, 123 of 123 match `AmmoDataTable` (pellets not compared) |
| `GetItemWeaponPart` `boundAmmo` | filled on all four bound-ammo parts, `13550000001` to `13550000004` | in the 123 above |
| `detailedStats.variableFireRateCurves` | AN-94, M250, QJB201, SVCH; the last three are switched on by a part | keys agree with our `specialFire` rules |
| `detailedStats.firingAnimProfile` | the spring kick: `springKicks`, random yaw and pitch, step ranges, fades, end-of-fire springs, `curveKeys`; 183 of 207 weapon × mode files | match on every weapon we import except the Thompson and the SR-25, below |
| `swapped*Profile` on part rules | spread, bullet, movement, character state, firing animation, fire shake and gun sway swaps, all bare ids before | spread 38 of 38, bullet 32 of 32, character state 18 of 18; movement, shake and gun sway not compared |
| `randomGunKick.rotationCurve`, `rotationCurveVector` | the kick's curve keys | not compared |

- **Changed format:** most enums are long names now (`Auto` → `WEAPON_FIRE_MODE_AUTO`, `StaticAttributeModify` → `WEAPON_PART_FUNCTION_TYPE_STATIC_ATTRIBUTE_MODIFY`), and `mainAttributeCurves` changed order, so match curves by `mainAttrId` and target. Parts without a fire-mode override leave out `overrideDefaultFireMode`. Fifteen parts show an unresolved name (`[Term#18070000033_Name] Receiver ...`, was `M1911 ...`): match by API id, not by name.
- **Caught up:** all 3,726 main-stat curves (key points) equal the client's, which settles the nine weapons whose Detonation curves differed on 2026-12-17 in the client's favour. Recoil patterns, capacity, reload, fire interval and ADS time match on every weapon; part rules on 1,730 of 1,743 part files.
- **Still before the 12-10 balance:** RM277 accuracy 44 (client 50); AN-94 Detonation head ×2.5 and falloff 0.9/0.8 (×1.9, 0.8/0.7); M14 Warfare falloff 0.8/0.7 (0.85/0.75); Detonation damage of KC-17 31 (29), CAR-15 27 (32), AKS-74 34 (38) and the MK4 Deep Space Chrome Barrel 34 (33); SVCH Extended Mag 20 (25); PSG-1 Precision Trigger −8 (−4).
- **Other differences from the client:** SV-98, R93 and M700 Detonation damage 60 to 61 (100); SVCH Detonation velocity 680 and range 65 m (600, 30 m); M4A1 Warfare range and falloff are the Operations ones (right on 2026-12-17, while its Detonation ones were fixed since); falloff or range also differs on the S12K, M700, M249, .357 Revolver and Desert Eagle; HVK Binary Trigger fire rate −11.8% (−12%).
- **Firing kick differs on two:** the client has two rows each for `FiringAnimId` 70 (AR-57, Thompson) and 71 (M700 full auto, SVCH). The API gives the Thompson the AR-57's row and the M700's HVK Whirlwind Frame the SVCH's. For id 70 the game gives both guns the Thompson's row ([recordings, 2027-01-02](../../../../docs/mechanics/game_client_weapon_mechanics.md#shared-kick-row-70-2027-01-02)), so the API is wrong on both; our importer was wrong on the AR-57 until that day. Id 71 is still open. The SR-25 lost its firing kick and hit sway since 2026-12-17 (no `firingAnimProfile`). The R93 and M700 have a single-shot profile we leave out on purpose.
- **Still missing:** a data version (`updatedAt` is no substitute: nearly every item says 2026-07-19, though the values changed since), and a profile for the `DamagePointId.HeadDamageRate` swap.
- **For us:** nothing in it that our client export lacks, apart from the link between API ids and game ids for ammo.

**Simulation data (2026-12-17 check, Operations samples):** the API now carries everything needed to compute a build:
- `GetItemWeapon` `detailedStats`: ADS/hip recoil patterns (zeros kept), spring gun kick, camera shake, spread, firing schedule, handling, plus `damageProfile` (damage, hitbox rates, falloff bands, penetration, pellets), `randomGunKick`, `firingAnimKick` and `swayProfile`. `stats` carries both display (`control`) and main (`mainControl`) values.
- `mainAttributeCurves`: 18 per weapon (target substat, `mainAttrId` 2–6 = Range/Control/Accuracy/Handling/Stability, FloatCurve keys with tangents, `mappingType`, `scale`).
- `GetItemWeaponPart` `detailedStats` is no longer neutral (FFC ×0.84 kick and shake). `attributeRules` is the full effect list (target, operation, value, scope `ALWAYS`/active-only, `swappedDamageProfile`/`swappedRecoilProfile`) and equals dfttk's operations. Tunes carry `functions` (target, curve keys, operation).
- `simulationRules`: fold order Addend → Mult_A → Mult_C → Initial → Final; identical active effects deduplicate.
- Missing then, most of it added since (see 2027-01-02): `ammo`/`boundAmmo` are empty, `variableFireRateCurves` is null (M250 Monolith ramp), and there is no data-version stamp.

**Full sweep vs our catalog (2026-12-17, 69 weapons + 584 parts × 3 modes, `.scratch/dfapi-sweep/`):**
- **The API predates the 12-10 mid-season balance:** RM277 accuracy 44 (now 50), Detonation damage for KC-17/CAR-15/AKS-74 (pre-patch), SVCH Extended Mag 20 (now 25), PSG-1 Precision Trigger −8 (now −4). Check a field against the latest patch notes before letting the API override dfttk on it.
- **Matches:** tune functions everywhere; main stats, fire rate, velocity and capacity except the patch items, burst-rate definitions (M16A4, 93R, MK4 barrel) and SVCH bd velocity (680 vs 600); part rules once swaps are compared by target (we store our own profile refs, the API raw ids); curves on 60 of 69 weapons.
- **Detonation curve differences on 9 weapons** (M4A1, QCQ171, QJB 201, MK47: Control curves; ASh-12, M7, K437, SR-3M, M14: Handling curves offset by 4 to 7). These are not in the patch notes, so the right side was unknown; by 2027-01-02 the API had changed to the client's values.
- **Bolt-action Detonation damage:** SV-98/R93/M700 API 60–61 vs ours 100.
- **Unresolved swaps (resolved by 2027-01-02):** bullet (`BulletFlyingId`), hip spread (`WaistShootSpreadId`, `AimingId.SpreadId`), movement, character state and firing animation swaps come as bare ids; only damage and recoil swaps carry profiles. Warfare bullet swaps are `BulletFlyingId` in the API, `BulletFlyingId_Breakthrough` in ours.
- **Kick:** the API's `randomGunKick` is only our `firstFireKeep` row. It has no `randomKick`/`springKicks` (WeaponFiringAnimTable), which the Low Recoil goal reads, so kick can't come from the API (added by 2027-01-02). 9 parts swap `WeaponAppearanceTable.FiringAnimId` (e.g. AR Special Ops integrated suppressor, AKM Practical Long Barrel Combo, ASh-12 Tomahawk barrel), which our catalog drops.
- **API-only rules:** fire-mode changes (`SuppportFireModes`, `DefaultFireMode`, `GFiremode`), `VariableFireRateCurveIndex`, plus animation, view and FX ids, which we don't need.

**Display vs main addends:** a part can add more to `DisplayAttrValues.N` (the panel) than to `WeaponMainAttribute.MainAttrValues.N` (what the curves read), e.g. FFC Control display +6 +4, main +6. The extra points are panel credit for the part's always-on direct modifiers, which are applied separately: Control extras go with `GRecoil_*`/`GGunkick*`/shake multipliers, Handling with `GMovement_ADSSpeed`/`GAiming_ADSTime`, and Range with damage or bullet profile swaps. A penalty gives negative credit. Active-only effects (bipods, scope `TacticalEffective`) get none. Across the catalog, 229 of 237 mismatching effect entries follow this. Never add the display extra to the curve input, or the modifier counts twice. The calculator (`kernel.u`) already keeps the two apart.
