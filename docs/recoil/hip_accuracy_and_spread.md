# Hip accuracy, airborne ADS and spread ratios

Audited against the preserved DFTTK source model and upstream `AVA-2568/delta-gun-tierlist` revision `1dbd155b864257edb1c261a7d547a8ae521a0ce3`, not measured Global/Garena mechanics. Data version `20261108-an94-bd-shop.1`, runtime `09f820e0d3ada199`.

## Source audit: hip spread and airborne ADS

Inspected 2026-11-13 after consulting the [upstream repository map](../delta_gun_tierlist_repo_map.md). The inspected upstream model has static hip-spread endpoints and separate multipliers for ordinary hip spread and continuous-fire hip spread. It does not provide a temporal hip-bloom/recovery simulation or an airborne ADS formula in the relevant resolver, weapon profiles and engagement calculator. The distinction matters: a maximum spread value does not specify how many shots reach it, whether it changes instantly when moving/jumping, or how quickly it recovers.

- [Weapon state resolver, lines 549–553](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/src/engine/weapon_state.py#L549): ADS time is the resolved absolute `GAiming_ADSTime`, otherwise `aiming.ads_on_s`. No airborne argument or airborne multiplier appears in that calculation. Ordinary ADS therefore ranks airborne ADS only under an explicitly assumed shared scaling rule; the repository does not establish that rule.
- [Resolver, lines 691–724](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/src/engine/weapon_state.py#L691): it resolves `GSpread_ADS`, `GSpread_Hip`, and `GSpread_Hip_Continuous` and retains hip/ADS profiles. This code does not advance spread shot by shot or over elapsed time.
- [Profiles](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/data/game/profiles.json): all 198 records with `kind: spread` have only `profile_id`, `kind`, `base_degrees`, `max_degrees`, and `runtime_scale`. There is no shot increment, bloom rate, recovery delay/rate, airborne field, or distribution in those records.
- [Ballistics](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/src/engine/ballistics.py) and [engagement](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/src/engine/engagement.py) do not consume spread profiles as a temporal hip-fire simulation.

### DFTTK calculator cross-check

The preserved [attribute calculator](https://dfttk.com/static/weaponBuilderV3AttributeCalculator-DsSa40Fx.js), SHA-256 `a4ef0082b4b18ab9deb0039699f6ffc228f52a8abb1d035e12d323dc18be2b69`, exposes:

```text
idle = resolved GSpread_Hip(profile.baseSpreadDegrees.horizontal)
maximum = resolved GSpread_Hip_Continuous(profile.maximumSpreadDegrees.horizontal)
moving = idle * profile.runtimeScaleFactor
```

Its `waist.legend` contains `idle`, `moving`, and `max`. These are static outputs; `max` is a separate endpoint, not an animation or a per-shot rule. The ordinary output rounds idle/max to two decimals before computing its displayed moving legend; `preservePrecision` avoids this output rounding. Independent jump spread and airborne ADS time are absent from this output contract. See the [four-stat source audit](../mechanics/dfttk_stat_effects_source.md) for source hashes, mappings and limitations.

### Reproducible M4A1 example

Weapon ID `18010000001`, base profile. The [weapon table, lines 110–149](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/data/tables/weapons/18010000001.json#L110) gives ADS on/off `0.28 s`; hip base horizontal/vertical `2.2464°`; hip maximum horizontal/vertical `5.6°`; runtime scale `1.25`. Default panel hip accuracy is 55. Using the website's static legend convention at the unmodified endpoint:

| Endpoint | Preserved-precision value |
|---|---:|
| Idle hip | 2.2464° |
| Moving hip | 2.808° |
| Maximum hip | 5.6° |

The same source table stores ADS base spread `0°` and maximum `180°`. These are raw profile values; they do not prove actual ADS shots bloom to a 180° cone.

[M4A1 Accuracy mappings](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/data/tables/weapons/18010000001.json#L1807) send both hip targets through the same `DeltaMappingThenScale` curve family. The [mechanism table](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/data/game/mechanism.json) gives the Detonation curve's delta/control points `(-40,1.5), (0,1), (10,0.83), (32,0.6), (100,0.3)`, with cubic tangents.

### Modification, calibration and proportionality

Scanning all 69 assembled local weapon packs from `20261108-an94-bd-shop.1` shows:

- Every default Accuracy rule pair uses the same mapping type and per-mode curve IDs for `GSpread_Hip` and `GSpread_Hip_Continuous`. With the spread profile fixed, both endpoints receive the same Accuracy factor: `idle = baseIdle × f(Accuracy)`, `max = baseMax × f(Accuracy)`. Thus `max/idle` remains constant for a fixed profile.
- No direct numeric attachment effects targeting `GSpread_Hip_Continuous` were found. No calibration functions targeting `GSpread_Hip`, `GSpread_Hip_Continuous`, or effective Accuracy `WeaponMainAttribute.MainAttrValues.4` were found. Calibration therefore does not change these endpoints in this preserved model.
- Attachments that increase effective Accuracy can reduce maximum spread through that shared factor.
- Profile replacement is an exception to a universal idle/max ratio. Part `13020000173` replaces `WaistShootSpreadId`; the local resolved hip profile has base `0.35°` and max `5°`, versus M4A1 base `2.2464°` and max `5.6°`. Its replacement is also present in the [pinned upstream barrel table](https://github.com/AVA-2568/delta-gun-tierlist/blob/1dbd155b864257edb1c261a7d547a8ae521a0ce3/data/tables/parts/barrel.json#L369).

## Standing/moving spread ratios by weapon class

Reproduce with `python tools/audit_spread_ratios.py`; complete numeric output: [JSON](../../data/spread_ratio_audit.json).

All 69 weapons across Operations (`sol`), Warfare (`mp`) and Detonation (`bd`) were resolved at their default loadout through the preserved source kernel (207 evaluations). All have positive idle spread. Every default profile has `runtimeScaleFactor = 1.25`; moving spread is calculated as idle spread times that source scale. No class or mode exception was found. Classes come from the SQLite catalog; blank shotgun class entries were identified by their original shotgun names and kept separate.

| Class | Weapons | Modes per weapon | Moving / idle |
|---|---:|---:|---:|
| AR | 25 | 3 | 1.25× |
| SMG | 12 | 3 | 1.25× |
| LMG | 4 | 3 | 1.25× |
| MR | 10 | 3 | 1.25× |
| SR | 5 | 3 | 1.25× |
| Special | 1 | 3 | 1.25× |
| Pistol | 7 | 3 | 1.25× |
| Shotgun | 5 | 3 | 1.25× |

Representative Detonation values, degrees, unrounded source kernel:

| Class | Weapon | ID | Idle | Moving | Ratio |
|---|---|---|---:|---:|---:|
| AR | M4A1 Assault Rifle | `18010000001` | 2.2464 | 2.808 | 1.25× |
| AR | AKM Assault Rifle | `18010000006` | 2.3296 | 2.912 | 1.25× |
| AR | QBZ95-1 Assault Rifle | `18010000008` | 2.288 | 2.86 | 1.25× |
| SMG | MP5 Submachine Gun | `18020000001` | 1.6224 | 2.028 | 1.25× |
| SMG | P90 Submachine Gun | `18020000002` | 1.7472 | 2.184 | 1.25× |
| SMG | Vector Submachine Gun | `18020000003` | 2 | 2.5 | 1.25× |
| LMG | PKM General Machine Gun | `18040000001` | 2.7456 | 3.432 | 1.25× |
| LMG | M249 Light Machine Gun | `18040000002` | 2.5792 | 3.224 | 1.25× |
| LMG | M250 General Machine Gun | `18040000003` | 2.7455 | 3.43187 | 1.25× |
| MR | Mini-14 Marksman Rifle | `18050000002` | 3.3 | 4.125 | 1.25× |
| MR | VSS Marksman Rifle | `18050000003` | 3.25 | 4.0625 | 1.25× |
| MR | SVD Sniper Rifle | `18050000004` | 3.5 | 4.375 | 1.25× |
| SR | SV-98 Sniper Rifle | `18060000007` | 4.2 | 5.25 | 1.25× |
| SR | R93 Sniper Rifle | `18060000008` | 4 | 5 | 1.25× |
| SR | M700 Sniper Rifle | `18060000009` | 4.1 | 5.125 | 1.25× |
| Special | Compound Bow | `18150000001` | 1.2 | 1.5 | 1.25× |

The audit also follows default hip references and every `WaistShootSpreadId` attachment effect into stored hip-spread profiles: 99 weapon/profile contexts, including mode-specific replacements. Every inspected context has the same 1.25 movement scale. There is **no independent jumping-spread value** in this contract.

## Consequences for the experimental agility objective

Because moving spread is proportional to idle (`1.25×`), the earlier three-state score (`0.6 × moving + 0.3 × jumping + 0.1 × idle = 1.225 × idle`) ranked builds identically to idle spread alone after default normalization. Per user decision, [Highest Agility](../archive/agility_optimizer.md) (removed 2026-12-21) now uses idle hip spread directly (excluding maximum spread) alongside handling and ADS recoil.

The moving-as-jumping approximation does not become validated by this audit. Range-aware hit probability additionally requires target size/shape, aim distribution, the angular convention (half-angle versus full width), spread distribution, shot cadence/window, and movement state. A useful next experiment records patch/client/mode, same build, distance, stance/movement/jump phase, frame timing and enough shots: compare idle first shots, sustained bursts, and delayed shots after release; separately time ADS while grounded and airborne.
