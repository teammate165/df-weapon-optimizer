---
name: deltaforce-api
description: Query DeltaForceAPI (api.deltaforceapi.com) for live-server data only: market prices and weapon build codes (stats and rules come from the game client, see client-data). Use when the user mentions DeltaForceAPI or deltaforceapi.com, wants to decode a weapon build sharing code, or needs item, attachment-slot, auction price, player, match, map or season data from it.
---

# DeltaForceAPI

Every call goes through `scripts/dfapi.py`; it sends the browser User-Agent the site's Cloudflare rules require and reads the key from `DF_API_KEY`.

```
python .claude/skills/deltaforce-api/scripts/dfapi.py <Method> '<json body>' [--all] [--pick a.b,c] [--out FILE] [--full]
```

- **Read responses cheaply:** output is one-line JSON without `createdAt`/`updatedAt`. Pass `--pick` with the dotted paths you need (lists are mapped over), e.g. `GetItemWeaponPart '{"id":"<uuid>","gameMode":"GAME_MODE_OPERATIONS"}' --pick item.name,tunes.name`. When you may need more fields later, add `--out <scratchpad file>` and pick from the saved file instead of calling again. `--full` prints the raw indented response, for showing the user. Unpicked output over 5 KB is withheld: the script prints a warning and each top-level field's size, so pick from that (a weapon is ~29 KB, mostly `mainAttributeCurves` and `conflicts`). When reading a saved file in Python, print the values you need, never whole subtrees; for many items, a script that saves the raw responses and prints only counts and failures.
- **Run it from Bash**: PowerShell strips the quotes inside a JSON argument.
- **Decoding a build:** `GetWeaponBuild` returns a tree of item and slot UUIDs plus tune values; resolve names with one `GetItemWeaponPart ... --pick item.name,tunes.id,tunes.name` per part. Tune values are raw settings in the tune's own range. Barrels now return their own tunes (since 2026-12-17). The optimizer catalog (`tools/builder_server.py` `pack(weapon_id)['tunes']`) matches parts by English name (punctuation can differ: "Quick-Release" vs "Quick Release"), and API slots map one-to-one onto catalog socket numbers.

- **Key:** `DF_API_KEY` user environment variable, set by the user; the script also reads it from the Windows user environment when the terminal predates it. When the script reports it unset, stop and ask the user to set it. Keep the key and its id out of the repo and out of output.
- **Look up a method's request and response** in `reference/api.yaml`: grep `/<Method>:` for the path, then `<Method>Request:` and `<Method>Response:` under `components`. Filter and orderBy fields each method supports are listed in its request schema's `filter`/`orderBy` descriptions. Done when every field you send appears in the request schema.
- **List methods** take `filter` ([AIP-160](https://google.aip.dev/160), e.g. `type = "ITEM_TYPE_WEAPON" AND quality >= 3`), `orderBy`, `pageSize` (1–100), `pageToken`. `--all` follows `nextPageToken` and concatenates the list field.
- **Language:** most requests take `"language": "LANGUAGE_EN"` (also `LANGUAGE_ZH_HANS`, `LANGUAGE_JA`, ...); English is the default.
- **Stream\*** methods are Connect server-streams; the script handles unary calls only.
- **Errors** are Connect JSON (`code`, `message`, `details[].debug.fieldViolations`): 400 bad field, 401 missing key, 403 bad or expired key, 429 rate limit.

## Methods

| Group | Methods |
| --- | --- |
| Items | `GetItem` (metadata only since 2026-12-16), `GetItemWeapon` / `GetItemWeaponPart` (one `gameMode` per call, required: stats, `detailedStats`, tunes, sockets; weapons also conflicts, `mainAttributeCurves`, `ammo`, `simulationRules`; parts also `attributeRules`, `boundAmmo`), `ListItems` (filter `socket_host_id` / `socket_guest_id` finds which parts fit which slot), `ListItemCompatibleParts` (parts that fit a host, optionally one `socketId`; optional `weaponItemId` for weapon-scoped legality, broken as of 2026-12-17: items come back with empty `socketGuests`, and 740 child hosts return nothing where our game data lists parts) |
| Weapon builds | `GetWeaponBuild` (one of `id`, `sharingCode`, `weaponBuildConfig`: decodes or encodes in-game sharing codes) |
| Item auction | `GetItemAuctionPrice`, `GetItemAuctionPrices`, `GetItemAuctionPriceSeries`, `GetItemAuctionFees` |
| Players | `GetPlayer`, `ListPlayers`, `RefreshPlayer`; stats `GetPlayer{Operation,Detonation,Warfare}Stats` and `...HistoricalStats`, `GetPlayerOperation{,Historical}StashValue`; matches `GetPlayer*Match`, `ListPlayer*Matches` |
| Matches | `Get/List{Detonation,Operation,Warfare}Match(es)` |
| World | `GetHero`, `ListHeroes`, `GetMap`, `ListMaps`, `GetMapGameMode`, `ListMapGameModes`, `GetSeason`, `GetSeasonCurrent`, `ListSeasons`, `GetWarfareMedal`, `ListWarfareMedals` |

## API UUID ↔ catalog ID

The API has no game item IDs; link its UUIDs to our catalog IDs (`18010000052`, `13020000629`, ...) in this order:

1. **Verified:** table `deltaforceapi_ids` (`item_id`, `api_id`, `source`, `verified_at`) in `delta_force_weapons.sqlite`. A row is verified by the user in game or by a decoded build: the part matched by name within its own catalog socket, and its UUID agreed with the map. Add rows the same way from every build you decode (`INSERT OR REPLACE`, `source` = the sharing codes).
2. **Map:** `reference/item_map.json` (`{"weapon"|"part": {catalog_id: {name, match, api: [{id, name}], note?}}}`), built 2026-12-15 from `ListItems --all`, covering 69 weapons and 584 player-selectable parts, one `api` id each. `match` says how: `exact` / `punctuation` (English name), `stats` (per-mode stat fingerprint unique among the closest names), `stats+name` (stat tie broken by name), `renamed` (MK47, M82). `(review)` marks the 9 weapon duplicates resolved to their one `auctionable` entry; CI-19 Leviathan → Newtype Hadal was confirmed in game. A `note` flags a trap, such as a same-named API entry that is not the part.

API socket ids are global slot types (one "Barrel" id for every weapon), so matching by slot can't tell parts apart. `ListItemCompatibleParts` is type-level too: it lists every part whose slot type matches, including ones the game refuses on that host (in-game checks 2026-12-15: 5 of 6 listed parts the catalog lacked do not fit, e.g. handguard panels on rails, a PEQ-2 on a muzzle, OLIGHT lights on rails). Trust it only to rule parts out; a part it lists that our catalog lacks needs an in-game check (`tools/audit_slot_legality.py`). Match by stats instead: `GetItemWeaponPart` `stats` (`control`, `accuracy`, `handling`, `stability`, `rangeMultiplier` per `gameMode`) equals our `part_mode_stats` `DisplayAttrValues.3/.4/.5/.6` **summed over all effect entries** (a part can carry several, e.g. FFC control 6 + 4 = 10), `.2` `Addend` = `rangeDelta` and `.2` `Mult_A` = `rangeMultiplier`, with modes DETONATION=`bd`, OPERATIONS=`sol`, WARFARE=`mp`.

The map is 100 KB: load it in Python and print only the entries you need. It goes stale after a game update.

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

## Site integration

- `tools/build_camera_shake_profiles.py` writes `data/deltaforceapi_camera_shake.json` (`GetItemWeapon` camera shake, all weapons and modes); packs carry it as `cameraShakeProfile`, the builder's camera-shake rows read it. Rerun after a game update.
- Panel stats: weapon `stats.control` etc. are display values and `stats.mainControl` etc. are main values (what the stat math uses); our packs carry both, and SQLite `weapon_mode_stats` holds the main values (they differ on SV-98, R93 handling and 725 range).

- `tools/build_deltaforceapi_map.py` builds `data/deltaforceapi_map.json` (API item, slot and tune ids -> catalog) from `item_map.json` and the packs; `tests/test_deltaforceapi_map.py` fails when it no longer matches the catalog.
- `tools/audit_slot_legality.py` compares catalog slot options with `ListItemCompatibleParts` (cached in `.scratch/slot-legality/`).
- The site never holds the key: the `dfwo-api` Cloudflare Worker (`cloudflare/dfapi-worker.js`, deployed by `cloudflare/deploy.mjs`) decodes codes at `POST /build` and serves the daily Garena prices at `GET /prices.json`. Check a price run or failed imports with `GET /status.json` (last finished run, failed items with reasons) and `node cloudflare/logs.mjs [--minutes N]`.

## Data and keys

- **Semi-trust the API** (user decision 2026-12-17; it replaced the 12-16 "API is the source of truth"): when it disagrees with the dfttk catalog that feeds the optimizer, the API value wins, except where the latest patch notes changed the value. There the current-patch value overrides the API (the API predates the 12-10 balance; patch items are listed in `docs/mechanics/catalog_sync_and_prices.md`). Report every conflict you apply (dfttk is synced by the update-game-data skill).
- **Spec changes:** `python .claude/skills/deltaforce-api/scripts/dfapi.py --refresh-spec` rewrites `reference/api.yaml` and `reference/auth.yaml` from the docs site. Run it when a method or field in use is missing from `reference/api.yaml`.
- **Key management** (`AuthService`: `CreateApiKey`, `ListApiKeys`, `DeleteApiKey`; see `reference/auth.yaml`) needs the account's username and a current TOTP code from the user's secret. Ask the user before creating or revoking a key.
