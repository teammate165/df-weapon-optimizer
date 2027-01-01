# DFTTK database sync, Operations prices, and data sources

## DFTTK database synchronization

Completed 2026-12-12 against dfttk data version `20261210-midseason-balance.1`, runtime `a5c66ac9dddd8a94`, snapshot `a5c66ac9dddd8a94-9897bdaf0de6` (`gameBuildVersion: unknown`; calculator contracts unchanged at 10), sync run `20261211T173154641769Z`. Previous: `20261108-an94-bd-shop.1` (2026-11-12). Per user instruction, dfttk takes precedence over conflicting imported catalog fields; this does not establish Garena/Global client parity.

### 2026-12-10 mid-season balance update

Source: official patch notes "Cozy Winter Is Coming & Mid-Season Balance Adjustments" (Global, update of 12/10). In scope are weapon, attachment, ammo and Detonation price changes. Events, store, operators, helmets, maps and collectibles are out of scope. Every item below is in the dfttk release, and the sync's 338 field changes contain nothing else (the rest are `snapshot_id` stamps).

| Change | Modes | IDs | In data |
| --- | --- | --- | --- |
| RM277 hip-fire accuracy 44 → 50 | all | `18010000049` main attr 4 | yes |
| SVCH Extended Mag capacity 20 → 25 | all | `13120000378` | yes |
| PSG-1 Precision Trigger stability −8 → −4 | sol | `13250000005` | yes |
| M14 falloff 27/40 m 0.8/0.7 → 0.85/0.75 | mp | `18050000005` | yes |
| CINDER burn 1 dmg/1 s → 1 dmg/1.5 s; max stacks 5 → 4 | mp | `13550000004` | yes |
| AN-94 head ×2.5 → ×1.9; falloff 25/40 m 0.9/0.8 → 0.8/0.7 | bd | `18010000052` | yes |
| Damage: KC-17 31 → 29, CAR-15 27 → 32, AKS-74 34 → 38, MK4 Deep Space Chrome Barrel 34 → 33 | bd | `18010000042`, `18010000031`, `18010000010`, `13020000564` | yes |
| Weapon price: M82 5,000 → 4,500, Thompson 2,700 → 2,900 | bd | `18060000033`, `18020000046` | yes (`bd-shop.json`) |
| CINDER recoil-penalty bug fix (client) | all | — | no data change; a client fix |

Detonation attachment costs, gunsmith limits and hidden items are unchanged. No weapons or attachments were added or removed.

The release also adds recoil data beyond the patch. Existing recoil profile entries are unchanged; dfttk added `singleShot` openings to 45 weapon profiles and `continuousFire` to 24, plus five part profiles. Checked through the Workshop's `evaluate` path, old cache vs new: all 207 stock weapon/mode evaluations have identical recoil (trajectories, spans, kick sizes, Gun Stability RMS); only RM277's hip accuracy differs. With every root-socket option mounted alone (4,633 weapon/part pairs × 3 modes, 13,899 evaluations per side), recoil changes for four parts, all of which now select one of the new openings. ADS 20-shot span, H/V, bd and sol (mp is similar):

| Weapon + part | Old | New |
| --- | --- | --- |
| AS Val + Assassin Premium Barrel `13020000561` (gained a single-shot opening) | 1.964 / 4.810 | 1.858 / 4.667 |
| SVCH + Carbon Fiber Long Barrel `13020000599` (converts to Auto) | 1.448 / 18.738 | 1.133 / 37.213 |
| S12K + Bump Stock `13040000135` (converts to Auto) | 3.683 / 18.416 | 3.683 / 18.877 |
| SR-25 + HVK Binary Trigger Stock Kit `13040000252` | 0.511 / 32.794 | 0.511 / 32.539 |

Other differences are the patch items (RM277 accuracy with every part, PSG-1 trigger, SVCH mag). Evidence (local): `.scratch/midseason-asval/`.

Certificates: Rust Lowest Recoil (default request) on AS Val, SVCH, S12K and SR-25, in bd, sol and mp, computed with the same code on an old-data and a new-data export, are identical in all 12 cases (`tools/compare_proofs.mjs`). The current objective therefore does not change for these weapons, and no recorded certificate needs re-proving. The changed spans show in the Workshop's recoil chart and in limits on ADS span.

Firing-kick profiles are now in every weapon pack (`handling.firingKickProfiles`). The 60 continuous profiles we shipped in `data/dfttk_firing_kick_profiles.json` were identical to the release (since 2026-12-22 they come from the client: `data/client_firing_anim.json`). Of the nine weapons without one, five (M870, SV98, R93, M700, AWM) now have `single`-mode profiles with only `endFireSpring` and intensities, which the kick model cannot use. The three pistols and the Compound Bow are `noFiringAnim`.

- **69 weapons × 3 modes = 207 weapon/mode rows** (`sol` Operations, `mp` Warfare, `bd` Detonation). Always validate the mode key; never silently fall back to `sol`.
- **1,745 library attachment/mode rows:** `581 sol`, `583 mp`, `581 bd` (mode availability differences preserved).
- **201 downloaded source files:** SHA-256 checked, stored in SQLite (`dfttk_raw_files`) and cached under `data/dfttk/`.
- Compatibility tables retained: 88 weapon profiles, 1,162 parts, 1,186 normalized profiles, and 102 mechanism curves.

### 2026-12-15 legacy attachments (local overlay)

Seasonal parts gone from the game (user-checked in game 2026-12-15) that DFTTK still lists: the six HVK kits (`13020000595`, `13020000590`, `13020000603`, `13120000381`, `13120000380`, `13050000427`) and the SVCH seasonal magazine `13120000379`. `client_packs.py` `LEGACY_ITEMS` lists them in each pack's `legacyItemIds`; requests leave them out (`without_legacy`, mirrored in `builder/static-worker.js`) unless `allow_legacy` is set, which the builder's **Legacy** toggle sets. Affected weapons: ASh-12, MP7, M249, QJB 201, SVCH, 93R, Compound Bow. Certificates for those weapons can change with the toggle off and were not re-proven.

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

Logs (local, gitignored): [`data/dfttk_sync_logs/20261211T173154641769Z.summary.json`](../../data/dfttk_sync_logs/20261211T173154641769Z.summary.json); earlier `20261112T100726099520Z`.

### Sync reproduction and validation

Historical: since 2026-12-22 packs come from the game client ([packs](game_client_weapon_mechanics.md)); do not fetch or sync dfttk releases.

```powershell
python tools/fetch_dfttk.py
python tools/sync_dfttk_database.py
python -m unittest discover -s tests -v
```

Compatibility normalizers are vendored from upstream `AVA-2568/delta-gun-tierlist` commit `c8f3d254e914df1a3509c2be9660c854796f274b` under `tools/vendor/delta_gun_tierlist/` (MIT license).

## Operations price units and refresh

- `万` means `10,000` currency units (`1.25万` becomes `12,500`). Prices are stored in whole currency units; never rescale existing integer quotes.
- Run `python tools/update_operation_prices.py` to refresh the local SQLite catalog from Orzice equipment pages (matches exact official object IDs, preserves unavailable/unmatched records, archives pages/backup/log under `data/operation_prices/<UTC timestamp>/`).
- Supports comma-separated numbers, `NumQfw` templates, and decimal `万` values; unrecognized and zero values remain unavailable (`null`).
- Validation: `python -m unittest discover -s tests -p test_operation_prices.py`.
- **Live Garena prices (site only, 2026-12-15; trade prices since 2026-12-29):** the Worker (`cloudflare/dfapi-worker.js`, deployed by `cloudflare/deploy.mjs`) asks DeltaForceAPI `StreamItemAuctionPrices` for the latest trade of a seventh of the map's `priced` items every 2 minutes, in turn (1 call of up to 100 items), and every 15 minutes publishes the average of each item's last 5 trades, an hour. The free plan's limits set this shape ([CPU time](#price-worker-cpu-time-2026-12-29), [methods compared](#price-fetching-compared-2027-01-02)). It also saves each finished UTC day's low, average, high and reference price for a year (`GET /history/<YYYY-MM-DD>.json`, gzipped in KV, about 10 KB a day); `builder/static-worker.js` lays them over these prices. Not auctionable (AWM M-Lok Kit, Warfare ammo, Compound Bow) and `NOT_PRICED` items keep the SQLite price. Local solver runs and sweeps still use SQLite.
- **Why the last hour's trades** (all 642 items, 12 days of hourly rows, 2026-12-29): against the next hour's average trade, a 9-part build priced by the last hour is 2.3% off (median; 90th percentile 6.4%), by the last 24 hours 4.6%, by the game's reference price 7.5% (17.5%). With the reference price, 53% of builds cost over 5% more than shown; with the last hour, 9%. Six samples, one every 10 minutes (12 since later that day), come within 0 to 1.4% of the average of an hour's 870 trades (8 items).

### Price Worker CPU time (2026-12-29)

The free plan allows 10 ms of CPU a run. Cloudflare's logs, 2026-12-25 to 12-28 (every run ended `ok`, no `exceededCpu`):

| Run | CPU, ms |
| --- | --- |
| Refresh, all 642 items (7 streams) | 20, 11 |
| Refresh, half of them (4 streams) | 14, 10, 17, 17, 12, 14 |
| Daily map read, no streams | 3 |
| Older batches of 45 calls, prices or history | 3 to 15, mostly 6 to 9 |
| Nothing due | 0 to 1 |

Cold runs in Cloudflare's own runtime (`workerd` 1.20261223.1 on this PC, a fresh isolate each, medians, recorded API answers fed from memory):

| Run | Before | Now |
| --- | --- | --- |
| Refresh | 4.3 ms | 1.7 ms |
| Publish | in the refresh | 0.9 ms |
| Daily map read | 2.8 ms | 2.8 ms |

- **Measured:** no single step is the cause. Of the half refresh, streams took about 1.8 ms, reading and writing the KV state 1.4 ms and the averages most of the rest. The last two covered all 642 items even with half asked. A stream sends all its items in one 14 KB message in about 13 pieces, so the repeated buffer joins cost almost nothing (0.02 ms in Node).
- **Not measured:** the live refresh costs far more than the local one, while the map read costs the same in both (3 and 2.8 ms). The difference is therefore probably the real network streams, which the local test replaces.
- **Fix:** smaller runs. Each reads, asks and writes one group of about 107 items (`group:<n>` in KV, `id % 6`), with 2 streams instead of 4, and another run joins the groups' ready price texts. One KV write per refresh, not two, pays for this: about 720 + 120 + 60 a day of the 1,000 allowed (20 before the smaller history batches).
- **Live, first 3 hours** (2026-12-28 21:32 to 2026-12-29 00:45 UTC): refreshes 9 ms or less, every run `ok`. Two groups missed one turn (23:04, 23:22) because both streams passed the 20 s limit; they kept their older prices and all 642 stayed published.
- **History save:** its batches of 45 calls, all between 00:01 and 00:41, took 9 to 27 ms, as much at the start as at the end, so the calls are most of the cost. Since 2026-12-29 04:30 UTC a run makes 12 calls, which scales the worst one to about 7 ms (estimate, not yet measured live). A night's save now takes about 2.5 hours in place of 45 minutes, and a day about 900 of the 1,000 KV writes, or 950 if every item fails twice.
- **KV use, measured:** 543 writes and 2,690 reads by 14:54 UTC on 2026-12-29 (`node cloudflare/logs.mjs --kv`), about 35 writes an hour. Cloudflare's 50% warning mail therefore comes every day; page visits only read. The user keeps the 12-minute refresh (2026-12-29); 18 minutes would write about 620 a day.
- **Update and rollback** (old and new code replayed on one KV store): the new Worker takes the older one's trades from `run` within 12 minutes and loses no price. The older Worker reads the new `run` and `prices`. Rolled back the same UTC day it mixes in its own older trades for up to an hour; on a later day it starts without trades, so for its first 5 minutes only half of the items have a live price. Do not deploy between 23:45 and 00:15 UTC: groups not yet taken over when the day changes would start without trades.

### Price fetching compared (2027-01-02)

**The API has no better price method than today's stream. Used better, it needs 32% fewer calls a day.** Live since 2027-01-01 17:36 UTC.

Candidates, live API, Garena, 2027-01-01 17:20 to 17:50 UTC. "Calls a day" is for all 642 items every 12 minutes:

| Method | Items a call | Answer | Time | Calls a day | Hourly average in one call |
| --- | --- | --- | --- | --- | --- |
| `StreamItemAuctionPrices` | 1 to 100 (101 and an empty list are refused) | 14 KB for 100, 3 KB with gzip | 3 to 18 s | 840 | no: the latest trade |
| `GetItemAuctionPrice` | 1 | 150 bytes | 0.3 s | 77,040 | no |
| `GetItemAuctionPrices` | 1 | 14 KB: 100 trades, about 13 minutes | 0.3 s | 77,040 or more | no |
| `GetItemAuctionPriceSeries`, 1 hour | 1 | 14 KB: 59 one-minute rows | 0.35 s | 77,040 | yes, after averaging |
| `GetWeaponBuild`, new `effectivePrice` | 1 build | 1.1 KB for a bare gun | 0.6 s | no price per part | no: equal to the gun's latest trade |

Daily history has one method, the series, for one item a call. Windows of 4 and 7 days return daily rows (1.0 and 1.8 KB); 3 days return 72 hourly ones (18 KB). No 429 in about 250 calls.

- **Lost rounds, the main finding:** every stream gets its first message at the API's next tick, the same moment for all, 3 to 18 s after opening in 16 tries. The Worker gave up after 20 s. In the day to 2027-01-01 17:26 UTC, 67 of 719 refreshes (9%) got nothing, all logged as that timeout. The limit is now 50 s. Not proven yet: in the first 42 minutes live none was lost, but no answer took over about 12 s either, and the losses came mostly from 00:00 to 08:00 UTC.
- **Two streams where one does:** six groups hold 104 to 110 items, just over the 100 a stream takes. Seven hold 84 to 101. Each is asked every 15 minutes, not 12 (user, 2027-01-02), and prices are published at 14, 29, 44 and 59 past the hour.
- **Accuracy is the same** (24 items, 7 hours of one-minute rows, 912 prices): six samples every 12 minutes are 0.3% off the past hour's average (median; 90th percentile 1.6%), five every 15 minutes 0.3% (1.8%), six every 15 minutes 0.4% (2.2%), so five are kept. Against the next hour: 1.5% for all three (8.7%, 9.1%, 9.5%). The live `/prices.json` was 0.5% off the past hour (1.6%) for the same items, none missing.

| A day | Six groups (before) | Seven groups (live) |
| --- | --- | --- |
| Price calls | about 1,430 | about 760 |
| History calls | 642, 1.1 MB | 642, 0.65 MB |
| Price bytes | 10.9 MB | 8.7 MB |
| KV writes | 902 (measured) | about 830 |
| CPU of a refresh, `workerd` | 1.62 ms | 1.46 ms (1.56 for the group of 101) |
| CPU of publishing | 0.91 ms | 0.91 ms |
| CPU of the daily map read | 2.47 ms | 2.48 ms |
| CPU of 12 history calls | 1.89 ms | 1.74 ms |

CPU was measured as on 2026-12-29 (same `workerd`, a fresh isolate each, 19 runs, medians). Per run it hardly changes.

- **Live CPU, 2026-12-31 17:26 to 2027-01-01 17:26 UTC:** refreshes 3 ms (median; 95th percentile 6), publishing 2 (at most 5), history 1 to 10. Three runs reached 10 ms or more: the midnight map read (13) and two history batches (10). All ended `ok`.
- **First 42 minutes live** (to 18:19 UTC): 42 runs, all `ok`, at most 6 ms of CPU, no refresh lost, all 642 items priced throughout. The midnight map read and history save have not run yet.
- **Update and rollback** (both versions replayed on one KV store, 642 items): the new groups live under `group7:<n>` and take their first trades from `group:<n>`, which stay for a rollback. No price was lost in an update at midday or at 23:52 UTC, over midnight, or in a rollback. For up to 30 minutes after an update, prices keep their older time. A rollback mixes in the older trades for up to an hour; on a later day it first publishes them unmixed for about 12 minutes.
- **Not done:** saving history every third day would cut its calls to 214 a day, but yesterday's prices would come up to 2 days late. Gzip saves bytes, which no limit counts, and costs unpacking.

**New in the API's spec** since the copy of 2026-12-21. Its 53 methods are the same. Our refresh script had matched nothing since the site changed its format, without saying so, so "unchanged" on 2027-01-02 was wrong:

| New | Use for us |
| --- | --- |
| `GetWeaponBuild` `region` | already sent |
| `started_at` filter and order in `ListPlayer{Detonation,Operation,Warfare}Matches`, `startedAt` in their players | none |
| `WeaponDetailedStats.firingAnimProfile`: random, spring, sine and end-of-fire kick | could check our kick data, which the API lacked |
| `WeaponPartAttributeRule.swapped*Profile`: bullet, spread, movement speed, character state, gun sway, fire shake, firing animation | could check what a part's table swaps do |
| `WeaponRandomGunKick.rotationCurveVector`, 3 axes | could check our kick curves |
| `WeaponSpreadProfile` `spreadMaxY`, `spreadMaxFinalY`, `spreadId`, `limitSpreadRecoverSpeed` | could check hip spread |
| `WeaponAmmo.ammoDeltaForceId` | links ammunition to the client's ids |
| Fixed value lists in place of free text (fire mode, reload mode, trigger and axis types) | none |

The docs site has no changelog page and links no SDK or proto package.

## Garena / client data-fetching assessment

Checked 2026-11-12 against upstream [repo map](../delta_gun_tierlist_repo_map.md) (`c8f3d254` and `67abdb7a`). Upstream `src/collectors/game_data_sync.py` and `http.py` strictly download public JSON from `https://dfttk.com/data/v3/` and do **not** read or extract an installed Global/Garena game client.

Before claiming Garena-client extraction in any future tool, verify the installed client's layout/format directly, record client region, version, patch, extraction date, and SHA-256 hashes, preserve original catalog data separately, and keep public DFTTK sync outputs labeled unverified against Garena.
