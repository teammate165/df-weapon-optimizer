---
name: deltaforce-api
description: Query DeltaForceAPI (api.deltaforceapi.com) for live-server data only: market prices, price history and weapon build codes (stats and rules come from the game client, see client-data). Use when the user mentions DeltaForceAPI or deltaforceapi.com, wants to decode a weapon build sharing code, or needs item, attachment-slot, auction price, price trend, player, match, map or season data from it.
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
- **Many calls from Python:** import `call` from `scripts/dfapi.py`; it already sends the right headers.
- **Price history:** our Worker keeps a year of daily trades (`GET /history/<YYYY-MM-DD>.json`, from 2026-12-14): use it first. `GetItemAuctionPriceSeries` (`itemId`, `region`, `startTime`, `endTime` no later than now) holds about 14 days. Windows of 4 days or more return one point per UTC day; 3 days hourly, 1 day 15-minute, 2 to 6 hours 5-minute and 1 hour 1-minute rows. For many items at once, `StreamItemAuctionPrices` gives the latest trade of 1 to 100 per call (`latestTrades` in the Worker); its first message comes at the API's next tick, 3 to 18 s away or more, so wait 50 s. `priceReference` is the game's own price and moves about weekly; trades (`priceLow`, `priceAvg`, `priceHigh`) move daily, and guns rise at weekends.
- **Stream\*** methods are Connect server-streams; the script handles unary calls only.
- **Errors** are Connect JSON (`code`, `message`, `details[].debug.fieldViolations`): 400 bad field, 401 missing key, 403 bad or expired key, 429 rate limit.

## Methods

| Group | Methods |
| --- | --- |
| Items | `GetItem` (metadata only since 2026-12-16), `GetItemWeapon` / `GetItemWeaponPart` (one `gameMode` per call, required: stats, `detailedStats`, tunes, sockets; weapons also conflicts, `mainAttributeCurves`, `ammo`, `simulationRules`; parts also `attributeRules`, `boundAmmo`), `ListItems` (filter `socket_host_id` / `socket_guest_id` finds which parts fit which slot), `ListItemCompatibleParts` (parts that fit a host, optionally one `socketId`; optional `weaponItemId` for weapon-scoped legality, broken as of 2026-12-17: items come back with empty `socketGuests`, and 740 child hosts return nothing where our game data lists parts) |
| Weapon builds | `GetWeaponBuild` (one of `id`, `sharingCode`, `weaponBuildConfig`: decodes or encodes in-game sharing codes; `region`, `REGION_GARENA` or `REGION_GLOBAL`, is required since 2026-12-31, and a code decodes only on its own server; `effectivePrice` is the build's market value: a bare gun gave its latest trade) |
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

**Comparing API stats or part rules with the client:** read `reference/stats_comparison.md` (what the API carries, its known differences, display vs main addends).

## Site integration

- `tools/build_camera_shake_profiles.py` writes `data/deltaforceapi_camera_shake.json` (`GetItemWeapon` camera shake, all weapons and modes); packs carry it as `cameraShakeProfile`, the builder's camera-shake rows read it. Rerun after a game update.
- Panel stats: weapon `stats.control` etc. are display values and `stats.mainControl` etc. are main values (what the stat math uses); our packs carry both, and SQLite `weapon_mode_stats` holds the main values (they differ on SV-98, R93 handling and 725 range).

- `tools/build_deltaforceapi_map.py` builds `data/deltaforceapi_map.json` (API item, slot and tune ids -> catalog) from `item_map.json` and the packs; `tests/test_deltaforceapi_map.py` fails when it no longer matches the catalog. It takes about 2 minutes: `ListItems` and `ListItemCompatibleParts` no longer return sockets or tunes (seen 2026-12-22), so it asks for each item. Handguards a barrel combo brings along count as `internal` (matched on the client's Chinese names); an import error "cannot place: attachment <id>" names an item in neither `items` nor `internal` whose slot is not in `builtInSockets` (slots with only built-in parts), or a slot the map lacks.
- `tools/audit_slot_legality.py` compares catalog slot options with `ListItemCompatibleParts` (cached in `.scratch/slot-legality/`; it needs the `guests.json` the map builder writes there).
- The site never holds the key: the `dfwo-api` Cloudflare Worker (`cloudflare/dfapi-worker.js`, deployed by `cloudflare/deploy.mjs` once committed and checked against the live API by `tools/check_price_worker.mjs`; deploy only when the user asks) decodes and makes codes at `POST /build` and serves the Garena prices (average of the last hour's trades, each item every 15 minutes) at `GET /prices.json` and each past day's trades at `GET /history/<YYYY-MM-DD>.json`. Check a price run or failed imports with `GET /status.json` (last run, failed items with reasons, last history save) and `node cloudflare/logs.mjs [--minutes N]`.

## Data and keys

- **Never a source for stats or rules** (user decision 2026-12-20; replaced the 12-17 "semi-trust" rule): those come from the game client ([client-data](../client-data/SKILL.md)). Use the API for live prices and build codes only; report a stat that disagrees with the client, keep the client value.
- **Spec changes:** `python .claude/skills/deltaforce-api/scripts/dfapi.py --refresh-spec` rewrites `reference/api.yaml` and `reference/auth.yaml` from the docs site, and stops with a message when the site's format has changed again. Done when it prints two `wrote` lines, each followed by the methods and fields that are new or gone; then `git diff` shows what is new ([2027-01-02](../../../docs/mechanics/catalog_sync_and_prices.md#price-fetching-compared-2027-01-02)). Run it when a method or field in use is missing from `reference/api.yaml`.
- **Key management** (`AuthService`: `CreateApiKey`, `ListApiKeys`, `DeleteApiKey`; see `reference/auth.yaml`) needs the account's username and a current TOTP code from the user's secret. Ask the user before creating or revoking a key.
