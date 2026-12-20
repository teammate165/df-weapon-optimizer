# Handoff (2026-12-20): random recoil, then the remaining client row families

Read first: `.claude/skills/client-data/SKILL.md` (source order, cheap queries, importer pattern) and the TODO.md item "Adopt client data as the primary source". The project is in a **research phase**: the live site is frozen, so don't deploy. Research solves use Operations (`sol`) and the Rust Accelerated solver.

## State

- **Pushed to `source`:**
  - `21c51e5`: kick follows part firing-animation rows; Gun Stability RMS retired (model schema 7); client-first source order.
  - `51935bc`: client part effects and recoil, spread, aiming and bullet rows adopted.
  - `38dabe6`: `client_table.py refs`, `--mode`, `--merged`.
- **Live site:** unchanged.
- **Uncommitted files:** none from this work. These belong to the user; leave them uncommitted:
  - `.claude/skills/deltaforce-api/{SKILL.md,reference/api.yaml,scripts/dfapi.py}`
  - `dfapi.json`
  - `docs/superpowers/plans/2026-12-07-lowest-recoil-kick.md`
- **Pipeline:** `tools/sync_dfttk_database.py` `apply_local_overlays` applies these in order:
  1. `apply_client_part_effects`: `data/client_part_effects.json` from `tools/import_client_part_effects.py`.
  2. `apply_client_rows`: `data/client_rows.json` from `tools/import_client_rows.py`.
  3. The firing-animation swaps.
- **How `tools/import_client_rows.py` works:**
  - It maps each pack profile id (`authoring:weapon:<id>[:<mode>]:<kind>`, `authoring:part:<item>:<mode>:<kind>`) to a client row. Weapon profiles go through `WeaponAttributeTable` for that mode: plain table = Operations, `RedirectDataTables/MP` = Warfare, `RedirectDataTables/BP` = Detonation. Part profiles go through their unscoped row-swap op.
  - It converts the row to pack form. Families live in `FAMILIES`, and profile kinds in `KINDS`.
  - `merged()` joins `WeaponBase`, `RecDataSet` and `CombinationTables`.
  - `--audit-only` prints match counts per family without writing.
- **Unresolved by the importer:**
  - **Ammo:** 21 spread and 3 bullet profiles (`authoring:ammo:<itemId>:<kind>`). `row_id` returns None for them.
  - **Movement:** 207 weapon and 27 part profiles. Pack fields are `walkSpeedCmPerSecond`, `sprintSpeedCmPerSecond`, `silentMoveSpeedCmPerSecond`, `adsMovementModifier` and `firingMovementModifier`.
  - **Damage:** 207 weapon and 50 part profiles. Pack fields are `baseDamage`, `baseArmorDamage`, `basePenetrationLevel` and `hitboxMultipliers`.

## Next action

### 1. Random recoil: measure it, then bring the user a model decision

Every client recoil row has a random range for each section on top of the fixed pattern. The sections are `SingleOrBurstShootRecoil`, `ContinueShootRecoil` and `ContinueShootRecoilLoop`, and each has `HorizontalRandomRecoil` and `VerticalRandomRecoil` (`MinValue`/`MaxValue`). The M4A1 continuous section is ±0.2 H and ±0.4 V. Ranges are non-zero in about 185 of 206 rows. A few rows instead give a per-shot list (`HorizontalRandomRecoils.RandomValuesStr_Min/_Max`). dfttk drops all of it, and the solver models none of it. It is the one open client gap that bears on the recoil objective, which is why it comes first.

1. **Carry the ranges in the data, with no solver change.** Extend `recoil_profile` in `tools/import_client_rows.py` to add `horizontalRandom: [min, max]` and `verticalRandom: [min, max]` per section, plus the per-shot lists where present. Check that no pack consumer breaks on the extra keys: run the data suite, then `verify_accelerated` (certificates unchanged).
2. **Measure.** For each weapon's base ADS row, compare the random range with the pattern's per-shot step size, and find which parts swap in rows with different ranges. The question is whether random recoil can change which build is best, or only adds the same noise to every build.
3. **Write it up** in `docs/recoil/` with the numbers, what the data cannot show, and model options:
   - ignore it, if it is constant per weapon;
   - an expected-spread term added to the pattern score;
   - a worst-case envelope.

   The data can't show whether the random part scales with `HorizontalScale`/`VerticalScale` and the control stats, or whether it is sampled uniformly. That is native code, so mark it inferred.

**Stop at the write-up:** ask the user which model to use (AskUserQuestion) before touching the solver.

### 2. Ammo, damage and movement rows, in that order

Add the three families to `tools/import_client_rows.py`, one at a time. Each one is done when `python tools/import_client_rows.py --audit-only` reports every profile in the family as identical, or every difference is explained in `docs/mechanics/game_client_weapon_mechanics.md` (section "Recoil, spread, aiming and bullet rows"). Then:
1. Import with `python tools/import_client_rows.py --version 1.103.37119.20` and add the family to `CLIENT_ROW_TABLES` in `sync_dfttk_database.py`.
2. Rebuild with `python tools/build_github_pages.py --output .scratch/github-pages-site`.
3. Run `python tools/run_tests.py --data .scratch/github-pages-site/data` and `node tools/verify_accelerated.mjs --data .scratch/github-pages-site/data`. Both must pass with certificates unchanged.

Family leads, all unverified:
- **Start every family with `python tools/client_table.py refs <weaponId|itemId> --mode <m>`**: it lists the row ids behind a weapon's profiles and every `*Id` field of its attribute row, or a part's row swaps.
- **Ammo:** start with `WeaponPart/AmmoDataTable`, keyed by `ItemId`. Its fields include `AttackGroupId`, `BulletInitSpeedRate`, `DamageRate`, `ArmorDamageRate`, `PenetrateLevel` and `SpecRecIds`. The ammo's own spread and bullet rows are probably reached through `SpecRecIds` or a function id. Search with `python tools/client_table.py find <ammo itemId>`. Our pack spread for `authoring:ammo:37160400002:adsSpread` is base 1.2 and max 1.2.
- **Damage:** the attribute field is `AttackerValueId` (plus `DamageIdGameMode01/02` swaps per mode). It points to `Damage/AttackerValueTable`, then `Damage/DamagePointValue`. Operator `CombinationTables` exist for both.
- **Movement** (character walk, sprint and ADS move speed with the gun equipped; it feeds only the ADS move speed stat and Handling, not recoil): the weapon attribute row has no `MovementSpeedId` (`refs 18010000001` lists its fields; `CharacterStateId` is a candidate). Parts swap `MovementSpeedId`, which dfttk calls `BattlefieldMovementSpeedId` for Warfare. It points to `R13N/Common/Base/Character/MovementSpeedConfig`, keyed by `SpeedID`, with fields such as `StandRunSpeed`, `StandSilentWalkSpeed`, `StandSprintSpeed` and `StandAimSpeedFactor`. Pack values like walk 341.59 cm/s on the M4A1 are not raw rows. Find dfttk's formula (likely a base speed times a weight factor) before converting, and record it as inferred if it is not in the data.

## Evidence

- Mechanics doc sections "Part effects per mode" and "Recoil, spread, aiming and bullet rows" in `docs/mechanics/game_client_weapon_mechanics.md` hold the counts and every difference.
- Audit dumps (local only): `.scratch/client-adopt/part-effects.json`.
- Verify logs (local only): `.scratch/verify-accelerated/20261220-075140`.

## Open questions (all unverified)

- We read malformed recoil tokens (`3`.7`, `1.3-`) as C `atof` does. This is listed with the in-game checks in TODO.md.
- The 6 row swaps the packs lack depend on row importers: the FS-12 TacticalEffective swaps, damage on `13120000381`, sway on `13020000556`, and `FiringAnimMode` on `13050000425`. The damage one comes with the damage family.
