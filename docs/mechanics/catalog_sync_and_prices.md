# DFTTK database sync, Operations prices, and data sources

## DFTTK database synchronization

Completed 2026-11-12 against dfttk data version `20261108-an94-bd-shop.1`, runtime `09f820e0d3ada199`, snapshot `09f820e0d3ada199-abdb2e6ebdd3` (`gameBuildVersion: unknown`). Per user instruction, dfttk takes precedence over conflicting imported catalog fields; this does not establish Garena/Global client parity.

- **69 weapons × 3 modes = 207 weapon/mode rows** (`sol` Operations, `mp` Warfare, `bd` Detonation). Always validate the mode key; never silently fall back to `sol`.
- **1,745 library attachment/mode rows:** `581 sol`, `583 mp`, `581 bd` (mode availability differences preserved).
- **201 downloaded source files:** SHA-256 checked, stored in SQLite (`dfttk_raw_files`) and cached under `data/dfttk/`.
- Compatibility tables retained: 88 weapon profiles, 1,162 parts, 1,186 normalized profiles, and 102 mechanism curves.

### SQLite tables and views

| Table/view | Purpose |
| --- | --- |
| `weapon_mode_stats` | Explicit `(weapon_id, mode)` key, queryable base combat/panel columns, normalized input `record_json`, and `library_json`. |
| `weapon_library_stats` | Convenience view for library ADS/sprint-to-fire ms, reload seconds, movement m/s, spread and sway degrees. |
| `part_mode_stats` | Full mode-specific library entry (`(item_id, mode)` shared across compatible weapons). |
| `dfttk_part_effects` | Raw effects keyed by `(weapon_id, item_id, mode)`, keeping missing (`null`) and empty (`[]`) distinct. |
| `dfttk_raw_files` | Complete source JSON, URL, SHA-256, and snapshot ID (cores, shards, combat packs, libraries, shop). |
| `dfttk_snapshots` | Manifest, source provenance, version, and import timestamp (`metadata.dfttk_snapshot_id`). |
| `dfttk_conflicts` | Field-level before/after values (`20261112T100726099520Z` resolved 8 conflicts to dfttk, including AN-94 `sdk_timing` & `fireScheduleRules`, QJB201 `13120000380` variants, and `13040000252` `GRateOfFire`). |

Logs: [`data/dfttk_sync_logs/20261112T100726099520Z.summary.json`](../../data/dfttk_sync_logs/20261112T100726099520Z.summary.json).

### Sync reproduction and validation

```powershell
uv run --no-project tools/fetch_dfttk.py
uv run --no-project tools/sync_dfttk_database.py
uv run --no-project python -m unittest discover -s tests -v
```

Compatibility normalizers are vendored from upstream `AVA-2568/delta-gun-tierlist` commit `c8f3d254e914df1a3509c2be9660c854796f274b` under `tools/vendor/delta_gun_tierlist/` (MIT license).

## Operations price units and refresh

- `万` means `10,000` currency units (`1.25万` becomes `12,500`). Prices are stored in whole currency units; never rescale existing integer quotes.
- Run `python tools/update_operation_prices.py` to refresh the local SQLite catalog from Orzice equipment pages (matches exact official object IDs, preserves unavailable/unmatched records, archives pages/backup/log under `data/operation_prices/<UTC timestamp>/`).
- Supports comma-separated numbers, `NumQfw` templates, and decimal `万` values; unrecognized and zero values remain unavailable (`null`).
- Validation: `python -m unittest discover -s tests -p test_operation_prices.py`.

## Garena / client data-fetching assessment

Checked 2026-11-12 against upstream [repo map](../delta_gun_tierlist_repo_map.md) (`c8f3d254` and `67abdb7a`). Upstream `src/collectors/game_data_sync.py` and `http.py` strictly download public JSON from `https://dfttk.com/data/v3/` and do **not** read or extract an installed Global/Garena game client.

Before claiming Garena-client extraction in any future tool, verify the installed client's layout/format directly, record client region, version, patch, extraction date, and SHA-256 hashes, preserve original catalog data separately, and keep public DFTTK sync outputs labeled unverified against Garena.
