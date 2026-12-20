# Handoff (2026-12-20): client data adoption, next families

Read first: `.claude/skills/client-data/SKILL.md` (source order, cheap queries, importer pattern) and the TODO.md item "Adopt client data as the primary source". The project is in a **research phase**: the live site is frozen, so don't deploy. Research solves use Operations (`sol`) and the Rust Accelerated solver.

## State

- **Pushed to `source`:**
  - `21c51e5`: kick follows part firing-animation rows; Gun Stability RMS retired (model schema 7); client-first source order.
  - `51935bc`: client part effects and recoil, spread, aiming and bullet rows adopted.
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

Add the three families to `tools/import_client_rows.py`, one at a time. Each one is done when `python tools/import_client_rows.py --audit-only` reports every profile in the family as identical, or every difference is explained in `docs/mechanics/game_client_weapon_mechanics.md` (section "Recoil, spread, aiming and bullet rows"). Then:
1. Import with `python tools/import_client_rows.py --version 1.103.37119.20` and add the family to `CLIENT_ROW_TABLES` in `sync_dfttk_database.py`.
2. Rebuild with `python tools/build_github_pages.py --output .scratch/github-pages-site`.
3. Run `python tools/run_tests.py --data .scratch/github-pages-site/data` and `node tools/verify_accelerated.mjs --data .scratch/github-pages-site/data`. Both must pass with certificates unchanged.

Family leads, all unverified:
- **Ammo:** start with `WeaponPart/AmmoDataTable`, keyed by `ItemId`. Its fields include `AttackGroupId`, `BulletInitSpeedRate`, `DamageRate`, `ArmorDamageRate`, `PenetrateLevel` and `SpecRecIds`. The ammo's own spread and bullet rows are probably reached through `SpecRecIds` or a function id. Search with `python tools/client_table.py find <ammo itemId>`. Our pack spread for `authoring:ammo:37160400002:adsSpread` is base 1.2 and max 1.2.
- **Start every family with `python tools/client_table.py refs <weaponId|itemId> --mode <m>`**: it lists the row ids behind a weapon's profiles and every `*Id` field of its attribute row, or a part's row swaps.
- **Movement:** the weapon attribute row has no `MovementSpeedId` (`refs 18010000001` lists its fields; `CharacterStateId` is a candidate). Parts swap `MovementSpeedId`, which dfttk calls `BattlefieldMovementSpeedId` for Warfare. It points to `R13N/Common/Base/Character/MovementSpeedConfig`, keyed by `SpeedID`, with fields such as `StandRunSpeed`, `StandSilentWalkSpeed`, `StandSprintSpeed` and `StandAimSpeedFactor`. Pack values like walk 341.59 cm/s on the M4A1 are not raw rows. Find dfttk's formula (likely a base speed times a weight factor) before converting, and record it as inferred if it is not in the data.
- **Damage:** the attribute field is `AttackerValueId` (plus `DamageIdGameMode01/02` swaps per mode). It points to `Damage/AttackerValueTable`, then `Damage/DamagePointValue`. Operator `CombinationTables` exist for both.

## Evidence

- Mechanics doc sections "Part effects per mode" and "Recoil, spread, aiming and bullet rows" in `docs/mechanics/game_client_weapon_mechanics.md` hold the counts and every difference.
- Audit dumps (local only): `.scratch/client-adopt/part-effects.json`.
- Verify logs (local only): `.scratch/verify-accelerated/20261220-075140`.

## Open questions (all unverified)

- Per-shot random recoil (`HorizontalRandomRecoil` and `VerticalRandomRecoil` on nearly every recoil row) is not modeled. It likely matters for perceived recoil. This needs a model decision with the user before any solver work.
- We read malformed recoil tokens (`3`.7`, `1.3-`) as C `atof` does. This is listed with the in-game checks in TODO.md.
- The 6 row swaps the packs lack depend on row importers: the FS-12 TacticalEffective swaps, damage on `13120000381`, sway on `13020000556`, and `FiringAnimMode` on `13050000425`. The damage one comes with the damage family.
