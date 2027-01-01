# Weapon data

Look up client values and run importers through the [client-data skill](../skills/client-data/SKILL.md#importing-into-the-repo), which owns their order. Source priority is in [research.md](research.md).

## How a pack is built

- `tools/builder_server.py` `pack(weapon_id)` calls `tools/client_packs.py` `build_pack`, which reads the game client data (`data/client_*.json`) plus `data/pack_extras.json` for what the client tables lack (its 40,000 Operations prices for five retired HVK parts are the user's placeholder, 2026-12-25).
- `catalog()` adds SQLite names and prices, translations, and the client's own names for items the database lacks.
- Scripts that model the Workshop's weapons call `build_pack`. `sync_dfttk_database.py` `assemble` reads only the frozen dfttk snapshot, for the old audits.
- The Pages export writes the same packs to `data/weapons/<id>.json` and `data/catalog.json`, so check an overlay in the export too.

## Where each value lives

| Value | Source |
| --- | --- |
| Fire control, ammo, timings, base stats | `data/client_weapons.json` (`tools/import_client_weapons.py`) |
| Camera shake | `cameraShake` in `data/client_rows.json`: the random amplitudes. The client's second set (`RecoilShake…WithCurve`, on by `bUseManualCurveEffect` in 138 of 206 rows) is not imported; which one plays is [unproven](../../docs/research/2027-01-02-simulated-test-player.md#tool) |
| Socket options, extra occupancy, Detonation shop (tiers, gunsmith limits, prices, part costs), default and forced mounts (`assembly.coupling`) | `data/client_gunsmith.json` (`tools/import_client_gunsmith.py`) |
| Profiles a part swaps in | `swaps` in `data/client_rows.json` |
| Base damage and pellets per mode | the pack's `damageByMode` |

## Gotchas

- **Newly modelled target:** numeric ops are kept only for `MODELED_TARGETS` in `client_packs.py`. Add the target there, or its effects silently vanish from the pack.
- **Swapped profiles:** parts replace whole profiles with `StaticAttributeReplace` ops (`AttackerValueId.DefaultDamageId`, `BulletFlyingId`, `WaistShootRecoilId`).
- **Damage:** `calculate(...).current` reports none. It resolves swapped profiles into `references.*ProfileId`, and `addWeaponDamage` in `tools/builder_model.mjs` turns those into damage stats.
- **Mode keys:** `bd` Detonation, `sol` Operations, `mp` Warfare (unpriced, Max only).
