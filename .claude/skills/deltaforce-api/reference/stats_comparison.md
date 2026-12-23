# Comparing DeltaForceAPI stats with the client

Stats and rules come from the game client; use this to explain a difference, never to override the client.

**Simulation data (2026-12-17 check, Operations samples):** the API now carries everything needed to compute a build:
- `GetItemWeapon` `detailedStats`: ADS/hip recoil patterns (zeros kept), spring gun kick, camera shake, spread, firing schedule, handling, plus `damageProfile` (damage, hitbox rates, falloff bands, penetration, pellets), `randomGunKick`, `firingAnimKick` and `swayProfile`. `stats` carries both display (`control`) and main (`mainControl`) values.
- `mainAttributeCurves`: 18 per weapon (target substat, `mainAttrId` 2–6 = Range/Control/Accuracy/Handling/Stability, FloatCurve keys with tangents, `mappingType`, `scale`).
- `GetItemWeaponPart` `detailedStats` is no longer neutral (FFC ×0.84 kick and shake). `attributeRules` is the full effect list (target, operation, value, scope `ALWAYS`/active-only, `swappedDamageProfile`/`swappedRecoilProfile`) and equals dfttk's operations. Tunes carry `functions` (target, curve keys, operation).
- `simulationRules`: fold order Addend → Mult_A → Mult_C → Initial → Final; identical active effects deduplicate.
- Still missing: `ammo`/`boundAmmo` are empty, `variableFireRateCurves` is null (M250 Monolith ramp), and there is no data-version stamp.

**Full sweep vs our catalog (2026-12-17, 69 weapons + 584 parts × 3 modes, `.scratch/dfapi-sweep/`):**
- **The API predates the 12-10 mid-season balance:** RM277 accuracy 44 (now 50), Detonation damage for KC-17/CAR-15/AKS-74 (pre-patch), SVCH Extended Mag 20 (now 25), PSG-1 Precision Trigger −8 (now −4). Check a field against the latest patch notes before letting the API override dfttk on it.
- **Matches:** tune functions everywhere; main stats, fire rate, velocity and capacity except the patch items, burst-rate definitions (M16A4, 93R, MK4 barrel) and SVCH bd velocity (680 vs 600); part rules once swaps are compared by target (we store our own profile refs, the API raw ids); curves on 60 of 69 weapons.
- **Detonation curve differences on 9 weapons** (M4A1, QCQ171, QJB 201, MK47: Control curves; ASh-12, M7, K437, SR-3M, M14: Handling curves offset by 4 to 7). These are not in the patch notes, so the right side is unknown: check in game.
- **Bolt-action Detonation damage:** SV-98/R93/M700 API 60–61 vs ours 100.
- **Unresolved swaps:** bullet (`BulletFlyingId`), hip spread (`WaistShootSpreadId`, `AimingId.SpreadId`), movement, character state and firing animation swaps come as bare ids; only damage and recoil swaps carry profiles. Warfare bullet swaps are `BulletFlyingId` in the API, `BulletFlyingId_Breakthrough` in ours.
- **Kick:** the API's `randomGunKick` is only our `firstFireKeep` row. It has no `randomKick`/`springKicks` (WeaponFiringAnimTable), which the Lowest Recoil objective reads, so kick can't come from the API. 9 parts swap `WeaponAppearanceTable.FiringAnimId` (e.g. AR Special Ops integrated suppressor, AKM Practical Long Barrel Combo, ASh-12 Tomahawk barrel), which our catalog drops.
- **API-only rules:** fire-mode changes (`SuppportFireModes`, `DefaultFireMode`, `GFiremode`), `VariableFireRateCurveIndex`, plus animation, view and FX ids, which we don't need.

**Display vs main addends:** a part can add more to `DisplayAttrValues.N` (the panel) than to `WeaponMainAttribute.MainAttrValues.N` (what the curves read), e.g. FFC Control display +6 +4, main +6. The extra points are panel credit for the part's always-on direct modifiers, which are applied separately: Control extras go with `GRecoil_*`/`GGunkick*`/shake multipliers, Handling with `GMovement_ADSSpeed`/`GAiming_ADSTime`, and Range with damage or bullet profile swaps. A penalty gives negative credit. Active-only effects (bipods, scope `TacticalEffective`) get none. Across the catalog, 229 of 237 mismatching effect entries follow this. Never add the display extra to the curve input, or the modifier counts twice. The calculator (`kernel.u`) already keeps the two apart.
