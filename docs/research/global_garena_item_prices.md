# Research: Global and Garena item prices

TODO item: "Research: query Global/Garena item prices". Researched 2026-12-05 from public pages, published terms and the repo's own cached data. No login was used. No game client or server traffic was captured, and no undocumented endpoint was called. The only automated page fetches were the files and pages listed below, each fetched once by hand.

## Answer

**No public source publishes Global or Garena market prices.** Every English-language "live auction" tracker found reports the **China (Tencent) server** market. On 2026-12-04/05 the AWM Sniper Rifle (`18060000011`) read:

| Source | Value | Stated time |
| --- | --- | --- |
| Orzice (China server, icons from `playerhub.df.qq.com`) | 830,999; 3-day 845,839 | fetched 2026-12-05 |
| deltaforcetools.gg wiki | 830,999; high 845,839 | "2026-12-04 18:30 (GMT+8)" |
| deltaforce.arenyze.com | "831K Koen" | "2026-12-04 18:32 UTC" |

The three values are identical to the unit, including the high. Two independent markets would not agree that closely, so these sites share one feed, and the one site that names its server is Chinese. The English sites never state a region, and arenyze labels the number in Koen, the Global currency name. Treat their numbers as China-server data. *This is an inference from matching values; none of the sites states its upstream source.*

**Detonation** costs have no public machine-readable source for Global or Garena either. DFTTK's `bd-shop.json` is a China-server dataset. Global calls the Detonation currency **Alloy**. The mode launched on Global as "Detonation (Beta)" on 2026-09-27 ([allthings.how](https://allthings.how/delta-force-5v5-detonation-mode-explained-saeed-and-the-alloy-economy/)).

**Recommendation:** No source is fit for Global or Garena prices. Keep the existing China-server data (DFTTK, Orzice) labelled `region=CN`. Get Global and Garena prices from user-gathered in-game observations with full provenance. Details and fields are under [Recommendation](#recommendation).

## Sources

### Official: Level Infinite (Global) and Garena

| Source | Channel | Prices? | Access and terms |
| --- | --- | --- | --- |
| [playdeltaforce.com HQ gun-code exports](https://www.playdeltaforce.com/gun-codes/op_sol_en.js) (`op_sol_en.js` LI, `op_sol_ga_en.js` GA, plus the two Warfare files) | LI and GA, chosen by file name | **No.** Fetched 2026-12-05 (37,394 and 37,973 bytes). Records hold weapon panel stats, scheme metadata and the component tree, but no price field. | Static public JavaScript, no auth. [robots.txt](https://www.playdeltaforce.com/robots.txt) allows `/` for all agents. |
| HQ catalog API `ListGunCodeSchemes` (see [archived research](../archive/weapon_import_codes.md#official-apis-inspected)) | LI and GA | The frontend passes a **price filter** to it, so some build-price notion exists server-side. Not established. | Requests are signed by the site (`GetSign`), and the API is undocumented. **Not called, per this task's limits.** |
| Delta Force EULA, Proxima Beta, last updated 2026-03-17 ([Steam copy](https://store.steampowered.com/eula/2507950_eula_0)) | Global | — | §7(b) bans third-party programs that "intercept, emulate, or redirect any communication between the Services and us". §7(c) bans "bots (or any other automated control) … that interact with the Services". §7(g) bans "datamine … decompile". §7(k) bans accessing "non-public areas of the Services". §7(f) and §9(b) ban real-money "secondary markets" for virtual goods. **Client or server price capture is therefore out of bounds**, and real-money (RMT) price sites are excluded. The site's own [Terms of Use](https://www.playdeltaforce.com/terms-of-use.html?lang=English-gl) render only through JavaScript and were not readable here. |
| [deltaforce.garena.com](https://deltaforce.garena.com) | Garena (SEA, LATAM and others) | **No** price pages or exports found. | [robots.txt](https://deltaforce.garena.com/robots.txt) allows `/`. The [Code of Conduct](https://deltaforce.garena.com/en/news/all/F27QZN) (2024-12-12) bans "unauthorized plugins" and "real-money trading" and refers to a "user agreement" that it does not link. No Garena terms document was found online. Steam players moved to Garena under a 2025 [transfer service](https://deltaforce.garena.com/en/news/all/2PYFQX) (2025-04-04 to 2025-06-30), so the Garena and Global economies are separate. |

No official public price API exists for either channel. Searches for a Level Infinite or Garena developer API found none.

### Community trackers

| Source | Region (evidence) | Freshness | Coverage | Auth / API | Terms on automated access |
| --- | --- | --- | --- | --- | --- |
| **Orzice / 三角洲小涛查** ([orzice.com/v/zhanbei](https://orzice.com/v/zhanbei)): source of `tools/update_operation_prices.py` | **China.** Links to df.qq.com, QQ login, Chinese ICP filing, item icons from `playerhub.df.qq.com` | Current, 3, 7 and 30-day prices. No per-page timestamp | Helmets, armour, firearms, rigs, backpacks, **attachments**. Keyed by official object ID | Pages are public. The site states "我们数据提供API调用和商业授权" (API and commercial licensing through [orzice.com/work/](https://orzice.com/work/)). Says its data is "来源于《三角洲行动》官方公开内容" | No ToS page found. [robots.txt](https://orzice.com/robots.txt) disallows only `/api/`. Reposts must credit "三角洲小涛查" |
| [deltaforcetools.gg](https://deltaforcetools.gg/auction-house) | Unstated. **Matches Orzice exactly**, so China | Item pages show "Data update time … (GMT+8)". Listing claims daily updates | 52 pages: firearms, ammo, gear, keys, consumables, collectibles. Attachments are not a listed tab | None | [Terms](https://deltaforcetools.gg/terms) (2025-08-30) forbid trying "to … scrape at scale, bypass rate limits", and forbid any automated system that "sends more request messages" than a person would. No copying or republishing. Personal, non-commercial use only. **Scraping forbidden.** |
| [deltaforce.arenyze.com](https://deltaforce.arenyze.com/exchange) | Unstated, but values are labelled "Koen". **Matches Orzice exactly**, so China feed | Hourly ("Prices as of 18:32 UTC") | 1,889 items in its database, including 1,087 attachments. Prices cover about 1,230 to 1,320 items | Alerts need a sign-in. Discord bot. No public API | No ToS linked. "Prices come from the in-game auction house through the Delta Force data feed", which feed is not named. Disclaims affiliation with TiMi/Tencent |
| [dfwiki.net/market](https://www.dfwiki.net/market) | Header reads "orziceS10", so **Orzice (China)** | Snapshot 2026-11-22, stale on 2026-12-05 | 2,195 items, including 577 attachments | None | [Terms](https://www.dfwiki.net/terms) (2026-09-15) ban "使用自动化工具（如爬虫、机器人）大量抓取本站内容" and commercial reuse. **Scraping forbidden.** |
| [dfassists.com/auction](https://dfassists.com/auction) | Unstated | "Live feed", no timestamp shown | 1,304 assets, including weapon parts | Discord bot | [ToS](https://dfassists.com/tos) (2026-04-18) §4: no "automated systems to … scrape"; §7: no reuse without written permission. **Scraping forbidden.** |
| [rnkd.gg auction](https://rnkd.gg/deltaforce/auction/?category=attachments) | Unstated | "updated within 7 days" | Attachments category exists. No rows rendered when fetched | Login and premium tiers | No terms found |
| [deltaforceitems.com](https://deltaforceitems.com/items/) and [df-ops-companion](https://df-ops-companion.pages.dev/items) | Explicitly **"CN Value"** reference, not Global | "Last updated June 5, 2026" | 1,008 items, including 433 attachments | None | None found |
| [guns.yufantechs.com](https://guns.yufantechs.com/en/prices/) | Unstated. Chinese-language gun-code site | Unstated | Claims gun, armour, attachment and ammo price trends | None | None found |
| [dftracker.vercel.app](https://dftracker.vercel.app/) | Unstated | Unstated | "Market" page | Unstated | `/terms` exists, not reviewed |
| GitHub [Yz333zY/delta-market](https://github.com/Yz333zY/delta-market) | Chinese source "三角洲数据帝实时交易行" | Unstated | `prices.json`, `prices_real.json` | No licence | — |
| PlayerAuctions, MmoGah, gamemarket.gg, itemku | — | — | Tekniq Alloy or account RMT, not in-game item prices | — | RMT breaks EULA §7(f) and §9(b). **Excluded.** |

No Garena-specific price tracker was found, including searches in Indonesian and Vietnamese.

### Datasets already in the repo

| Dataset | Region | Prices |
| --- | --- | --- |
| DFTTK (`data/dfttk/manifest.json`: `defaultLocale` and `supportedLocales` are `zh-CN` only, `gameBuildVersion: unknown`) | **China.** `bd-shop.json` `source.officialBalancePatches` cite `gametalk.qq.com`, `df.qq.com`, bilibili and a "正式服预更新包" | Detonation shop: per-weapon `tier`, `price`, `gunsmithLimit`, plus 2,542 `partCosts` (package `@lza11111/df-gamedata-sdk` 0.2.2, data version `20261010-045133`). No Operations market prices |
| SQLite `prices` (Orzice, fetched `20261115T081124Z`) | **China** | Operations quotes. 69/69 weapons and 644/1,162 parts have a non-null price |

Detonation cross-check (inconclusive): allthings.how lists Global launch-day preset totals, for example "MP7 3,300" and "AWM Instant Kill 5,500". DFTTK gives MP7 2,500 + gunsmith limit 800 = 3,300, and AWM 5,000 + attachments. These are consistent with a shared cost table, but the article prices preset builds whose attachments are not itemised, and it predates the China 2026-10-15 Detonation balance patch. Global Detonation costs remain **unverified**.

## Recommendation

1. **Automate no Global or Garena price source.** None exists publicly. The official ones are absent or reachable only through signed, undocumented APIs or the client, which EULA §7 forbids. The English trackers carry China data. Three of them (deltaforcetools.gg, dfwiki.net, dfassists.com) forbid scraping outright.
2. **Keep the China-server data, but label it.** Mark DFTTK `bd-shop` costs and Orzice quotes `region=CN` in the price snapshot and the UI, and never present them as Global or Garena. For ongoing Orzice refreshes, the documented route is its **API and commercial licence** ([orzice.com/work/](https://orzice.com/work/), with "三角洲小涛查" attribution). The current HTML-page updater uses paths that robots.txt allows, but Orzice publishes no terms that permit it. Deciding between the two is the user's call.
3. **Get Global and Garena prices by in-game observation.** Use user-gathered screenshots of the auction house (Operations, Koen) and the Detonation buy menu and Gunsmith (Alloy), entered through the existing overlay path (`add-attachment-overlay` skill). This matches the TODO item "Verify stats and prices against the Global version". Until an item has been observed, mark its price unverified.
4. **Re-run this check only if** Level Infinite or Garena publishes a price export or API, or a tracker states a Global or Garena feed and its terms permit reuse. Test any such tracker by comparing a high-value item (for example AWM) with Orzice at the same timestamp. Identical values mean China data.

### Provenance fields for a price snapshot

Per snapshot:

- `region`: `CN` | `GLOBAL` (Level Infinite, `LI`) | `GARENA` (`GA`), plus a Garena sub-region (for example SEA, TH, ID, LATAM) if known
- `mode`: `sol` (Operations) | `bd` (Detonation)
- `market`: `auction_house` | `detonation_shop` | `fixed_vendor`, and `currency`: `Koen` / `哈夫币` / `Alloy`
- `source_name`, `source_url`, `upstream_source` (for example "Orzice ← playerhub.df.qq.com"), `access_method` (`manual_screenshot` | `licensed_api` | `public_page`), `terms_ref` with its access date
- `observed_at_utc`; also `source_reported_at` with source time zone when the source gives one (deltaforcetools uses GMT+8)
- `patch` / `season` (for example S10) and client version, if observed
- archive SHA-256 of the raw page, response or screenshot

Per price:

- `item_id`, plus the ID match method (`exact_object_id` | `name_match`)
- `raw_value` exactly as shown, and `value` in whole currency units
- `statistic`: `current` | `lowest_listing` | `3d` / `7d` / `30d` | `shop_cost`
- for Detonation, whether the cost is a base weapon, a single part, or a preset-build total
- `verified`: false until confirmed in game on the stated region and patch
