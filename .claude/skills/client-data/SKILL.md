---
name: client-data
description: Look up or import Delta Force game-client data (the first source of truth) from the local table export. Use when a task needs a weapon, part, curve, tune, recoil, kick, fire-rate, price-table or mode rule value; when a value is missing, guessed or inferred; when dfttk and the client disagree; or when the user says "check the client", "game data", "FModel", "export the table".
---

# Client data

## Source order

1. **Game client** (this export): every value it holds wins.
2. **dfttk, then the AVA delta-gun-tierlist repo** (`~/df-gamedata/delta-gun-tierlist`): only for what the client lacks, chiefly native-code arithmetic (stacking, curve evaluation, recoil charts). Say which one a value came from.
3. **DeltaForceAPI**: live server only: market prices, build-code decode and import. Never for stats or rules.

A rule is **inferred** only after all three sources come back empty; name each one searched in the write-up:
1. **Tables:** `client_table.py fields` / `find`.
2. **UI scripts:** `client_table.py lua <regex>`. `LuaSource/DFM/Business/Module/ItemDetailModule` shows how the detail screen computes and rounds stats.
3. **AVA's verification anchors:** official in-game values, e.g. muzzle velocities (`grep -rn 核验锚点 ~/df-gamedata/delta-gun-tierlist/src`).

Mark an inferred rule in code, docs and TODO, and list it for an in-game check. Never read or decompile `DeltaForceClient.exe` or extract keys.

## Query cheaply

Client rows are 1–5k characters each and the tables run to megabytes: an unplanned lookup costs thousands of tokens. Rules:

- **CLI first.** Answer a lookup with one `tools/client_table.py` command, not a Python heredoc. Of one session's 166 client-data calls, 123 were heredocs that rebuilt paths and dumped whole rows; the CLI covers those jobs.
- **Ask for fields, not rows.** Use `--fields` with a regex (`--fields 'Recoil|Spread'`) once `schema` or `fields` has given the names. Output already drops empty values; add `--full` only when a 0 or None is the point.
- **Distributions, not dumps.** To see what values a field takes, use `--count F`, not a loop over the rows.
- **Scripts:** analysis beyond one command (joins, audits) goes into a scratchpad file that you rerun and extend, instead of new heredocs each time. It loads tables with `table()`. Print counts and the few rows that differ, never whole tables.

The export root is `DF_CLIENT_EXPORT`, else the newest `~/df-gamedata/export/<version>/DeltaForce/Content`.

```
python tools/client_table.py tables Recoil                       # which tables, row counts
python tools/client_table.py fields 'BeHit|Sway'                 # which tables have a field (one mode's copies)
python tools/client_table.py schema PartsFunctionGroupDataTable  # each field: type, distinct count, samples
python tools/client_table.py rows WeaponAttributeTable --where RecId=18010000001 --fields 'BeHit|Sway'
python tools/client_table.py rows VoidPartsTable --merged --where 'RecId=18030000001|18030000002' --where 'SocketId~4'
python tools/client_table.py rows VoidPartsTable --merged --count SocketId
python tools/client_table.py find 13540000003 --in WeaponPart    # table, row key and field of every hit
python tools/client_table.py refs 18010000001 --mode bd          # row ids behind a weapon's (or part's) profiles
python tools/client_table.py name 18010000001 13540000003        # English names (client localization)
python tools/client_table.py lua BreathRange --in ItemDetailModule  # strings around each hit in the UI scripts
```

In scripts:

```python
sys.path.insert(0, 'tools'); from client_table import table, compact
rows = table('VoidPartsTable', merged=True)  # {row key: row}; variants keyed '<table>:<key>'
```

Flags:
- `--mode mp|bd` reads the Warfare or Detonation redirect copy.
- `--merged` adds the RecDataSet and operator CombinationTables variants (AN-94, RM277 and SVCH rows live only there).
- `--where F=V` matches the field's string form, and `V1|V2` matches either. `F~V` matches a substring.
- A `--where` field the table lacks stops with the table's field list.

One matching row prints whole; several print one line each, cut short.

Print only the fields you need. Assets that are not in the JSON export (curves, blueprints): `~/df-gamedata/exporter/bin/Release/net10.0/dfx.exe list <regex>` then `dfx json <regex> <outdir>` (curves are already in `~/df-gamedata/monolith/curves`). English names: `.locres` files need `dfx raw` (see `tools/import_client_names.py`); the version 1.103.37119.20 copies are in the export's `Content/Localization`.

## Where things are

Keys as `client_table.py` names them: under `DataTables/`, or the `R13N/Common/{Base,PC}/` and `RedirectDataTables/` folders.

| Data | Table |
|---|---|
| Weapon base stats, fire control | `WeaponBase/WeaponAttributeTable` (+ per-weapon `_AN94`-style subtables) |
| Main-stat curves, display clamps | `WeaponBase/WeaponMainAttributeTable` (`FloatCurve` Operations, `FloatCurve_MP` Warfare), `WeaponBase/MainAttributeCurve` |
| Per-weapon limits (meaning inferred) | `WeaponBase/WeaponAttributeLimitTable` |
| Part effects per mode | `R13N/Common/Base/WeaponPart/PartsDataTable` (`FunctionId_SOL`/`_Breakthrough`/`_BombDefusal`) → `WeaponPart/PartsFunctionDataTable` (Param1 target, Param2 modifier, Param3 value, `PartFunctionDynamicType`) |
| Calibration sliders | `WeaponPart/TunePartFunctionTable`, `WeaponPart/PartTuneCurve` |
| Kick, firing animation, shake | `WeaponAppearance/WeaponAppearanceTable` → `WeaponFiringAnimTable`, `WeaponGunKickTable`, `WeaponFireShakeTable` |
| Recoil, spread, bullet | `R13N/Common/PC/WeaponBase/WeaponRecoilTable`, `WeaponBase/WeaponSpreadTable`, `WeaponBase/WeaponBulletTable` |
| Base prices | `ItemPriceTable` (not market prices) |
| Mode overrides | `RedirectDataTables/BP` (Detonation), `/MP` (Warfare) |
| Which attributes a rule key modifies | `WeaponDisplay/PartsFunctionGroupDataTable` (e.g. `BehitGunSway` → `CameraSwayBeHitScale`) |
| Stock, default and forced mounts | `WeaponPart/VoidPartsTable` (+ RecDataSet variants), `RecFunctionTable.DefaultPreset` |
| Socket options, Detonation shop | `PartsDataTable.RuleId` → `WeaponPart/PartsRuleTable`; `CompetitiveArmoryTable` |
| Breath sway | `WeaponAppearanceTable.HoldBreathId` → `WeaponAppearance/WeaponHoldBreathTable` |
| How a stat is displayed | `LuaSource/DFM/Business/Module/ItemDetailModule` (`client_table.py lua`) |
| Which scenes load a table | `DataTableConfig/DataTableAssetInfo` `UseScene` bits: 4 lobby/Gunsmith, 8 Operations match, 16 Warfare match, 128 Detonation match (inferred from folder names) |

Mode keys in our data: `sol` Operations, `mp` Warfare, `bd` Detonation.

## Importing into the repo

- One importer per data family: `tools/import_client_<family>.py <Content> --version <client version>` writes `data/client_<family>.json` with the version, and `tools/sync_dfttk_database.py` `apply_local_overlays` applies it over the dfttk pack. Model: `tools/import_client_firing_anim.py` (rows checked against dfttk where both have them; stops if too few overlap).
- Where client and dfttk overlap, the importer compares them and prints the count that match. A mismatch is a finding: report it, keep the client value.
- Importers so far, applied in this order by `apply_local_overlays`:
  - `import_client_part_effects.py`: numeric part and weapon ops; `audit_client_part_effects.py` compares every op.
  - `import_client_rows.py`: recoil, spread, aiming and bullet profiles. `--audit-only` compares them without writing; add a family to its `FAMILIES` table.
  - `import_client_firing_anim.py`: firing-animation rows.
  - `import_client_gunsmith.py`: socket options, default and forced mounts, extra occupancy and the Detonation shop. `--audit-only` compares them with the export and dfttk.
- After an import: rebuild the export (`python tools/build_github_pages.py --output .scratch/github-pages-site`), run `python tools/run_tests.py --changed`, and `node tools/verify_accelerated.mjs --data .scratch/github-pages-site/data` when solver inputs moved. Record the finding in `docs/mechanics/game_client_weapon_mechanics.md`.

Done when every value used names its source (client table and row, or the fallback and why), and inferred rules are marked and listed in TODO.md's in-game checks item.
