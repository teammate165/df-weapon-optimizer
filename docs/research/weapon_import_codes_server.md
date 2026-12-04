# Weapon import codes via the game's servers

Research for the TODO.md item "Research: generate and parse weapon import codes via the game's servers". Done 2026-12-05. Research only: no implementation, and the 2026-11-13 removal of code support still stands.

Builds on [archived import-code research](../archive/weapon_import_codes.md) (2026-11-13). That doc already covers the official HQ gun-code exports, LI/GA channels, `scheme_id` lookups, the 21-character base32hex token and missing calibration. This doc does not repeat those details. It adds the server side, the terms of service and the account risk.

**Method and limits.** Only public pages, published legal text, and HQ HTML/JS that the site serves to any visitor were used. No login, no traffic capture or replay, no calls to any `/api/` route, no client inspection. Statements about server behaviour that come only from minified website code or a community README are labelled as **inferred** or **unverified**.

## Answer in brief

- **A code is a server-side pointer, not an encoded build.** The game client creates it when a player uses *Share Loadout* in the Gunsmith. When another player imports it, the client fetches the build from the game servers. The 21-character suffix has no room for attachments or calibration.
- **No official interface turns an arbitrary code into a build, or a build into a code.** The official website has a read-only catalog of curated schemes. Its API routes are undocumented website internals, and none of them takes a raw code or accepts a new build.
- **No community tool generates codes.** The only public decoder works offline and extracts only metadata (a timestamp and an account-related field). Community sites copy codes that players made in the game.
- **The terms bar the automated routes.** The Global EULA prohibits bots or automation that interact with the Services "in any way", programs that intercept or emulate client–server communication, and use of non-public areas. The Garena rules ban automation scripts (Python is named) and unofficial clients.
- **Verdict:** no ToS-compliant automated route exists for either direction. The only compliant paths are manual: the user makes the code in the game, or the app reads the officially published static exports (curated schemes, attachments only).

## How codes are created and resolved

### Creation happens in the game client

The game's Gunsmith creates codes. Guides describe the flow as Loadout screen, then *Import*, then *Share Loadout* to copy the code. Importing means pasting into *Import Loadout* and applying it. Codes are tied to a mode, and importing in the wrong mode or for the wrong weapon fails ([Sportskeeda](https://sportskeeda.com/esports/how-import-export-loadout-codes-delta-force), [Delta Force Tools](https://deltaforcetools.gg/blog/how-to-copy-use-delta-force-gun-codes-season-10)). These are third-party guides; no first-party help page describing the flow was found.

The code text has the form `<weapon name>-<mode>-<21-char suffix>` (see the archived doc). The suffix is the only machine-relevant part.

### Resolution requires the game server

The decoder README at [Overraingit/DeltaForce_Guncode_decoder](https://github.com/Overraingit/DeltaForce_Guncode_decoder) (MIT, offline, "纯本地解析，不联网", meaning local parsing only, no network) says:

- The suffix is 13 bytes: a 4-byte Unix timestamp (last modification), a zero byte, and 8 bytes that it reads as `29999999999999999999 − account ID`.
- "码里没有配装内容" (the code contains no build content). The game client uses the code to fetch the build from a server.

The archived arithmetic on 30 official codes matched this layout: zero middle byte, plausible 2026 dates, and an opaque 64-bit low field. The meaning of the low field and the server lookup itself are still **unverified** by first-party evidence. The conclusion that matters here holds either way: 21 base32hex characters cannot carry a recursive attachment tree plus calibration values. So:

- **Parsing** a code into attachments needs a server lookup keyed by (account, timestamp) or similar. Only the game backend can do that.
- **Generating** a code for an arbitrary build means the build must first be saved to a game account on the backend. No offline encoder can exist, because the code identifies a stored record and does not describe one.

**Privacy note.** If the low field really is derived from an account ID, then every code a player shares reveals an account identifier. A tool that decodes and shows it would be handling other players' identifiers, which runs into EULA §7(p) (see below). Do not display decoded account fields.

### Global vs Garena

- **Global (Level Infinite / Proxima Beta)** covers Steam, Epic, consoles and the standalone launcher. Its HQ site channel is `LI`.
- **Garena** publishes the game in selected markets (for example SEA and Brazil). Its HQ channel is `GA`.
- **One HQ site serves both channels.** The currently served `main-BkQGP7X_.js` chooses `channel: … isLogin && <garena check> ? "GA" : "LI"` when listing schemes. The site keeps separate static exports per channel (`op_*_en.js` vs `op_*_ga_en.js`). `wand-P9vBIOpK.js` has an `is_ga()` switch that swaps playdeltaforce.com links for deltaforce.garena.com.
- **Garena's own site** (deltaforce.garena.com) links to a redeem centre and support, but shows no gun-code or HQ tool.
- **Cross-channel import was not tested.** Whether a code made on one channel imports on the other is unverified. Treat codes as channel-scoped.
- **The Chinese version** (三角洲行动, Tencent) is a separate service with its own codes and community tools (some built on QQ OAuth, for example [coolxitech/deltaforce](https://deepwiki.com/coolxitech/deltaforce/4-api-endpoints)). It is outside the scope of Global/Garena and is not an interoperable source.

## The official website and its public requests

The [HQ page](https://www.playdeltaforce.com/events/hq/en/) was re-downloaded on 2026-12-05. It still loads the same asset files as on 2026-11-13 (`main-BkQGP7X_.js`, `wand-P9vBIOpK.js`) and the same four static exports under `/gun-codes/`.

What a visitor can do there: browse recommended builds by mode, weapon and price, see each build's stats, copy a build's code, and like it after logging in. There is no publish, submit-build or paste-a-code feature. The page shows "More weapon customization options coming soon."

Every `DfTools/*` route string in the served JS was enumerated. The gun-code routes are:

| Route (as written in `wand-P9vBIOpK.js`) | Input | Login |
| --- | --- | --- |
| `/api/proxy_direct/logicial/DfTools/ListGunCodeSchemes` | mode, channel, gun_category, gun_id, price range, sort, page | `needLogin:false`; `/api/proxy/...` variant when logged in |
| `.../DfTools/GetGunCodeSchemeDetail` | `scheme_id` (catalog id, not the code) | same |
| `.../DfTools/GetGunCodeSchemeStats` | scheme ids (copy and like counters) | same |
| `/api/proxy_direct/logicial/DfTools/IncrGunCodeSchemeCopy` | `scheme_id` | `needLogin:true` |
| `/api/proxy/logicial/DfTools/SetGunCodeSchemeLike` | `scheme_id` | `needLogin:true` |

The other `DfTools` routes cover match history, reports, collections, Blastpacks, crafting and feedback. **None takes a raw gun code, and none creates or saves a build.** So the website cannot resolve or mint codes. It serves a curated catalog that is keyed by its own `scheme_id`, and the code string is just one field in each record.

**Auth and signing (inferred from served JS).** An axios request interceptor passes calls marked `needLogin:false` through `GetSign`, and refuses other calls unless an `openid`/`token` from the Level Infinite account SDK (`common-web.intlgame.com/.../account-api`) is present. Login uses LI PASS; the page notes "Steam users, please select LI PASS". Even the "public" routes are therefore signed website-internal calls. They are not documented for third parties.

**Static exports.** `https://www.playdeltaforce.com/gun-codes/op_{sol,mp}{,_ga}_en.js` are plain files served to every visitor. They are the only first-party source that maps a code to an attachment tree without calling an API. They cover only the curated Operations and Warfare schemes, with no calibration (see the archived doc).

**No documented API.** Searches found no official developer API, SDK or partner programme for Delta Force (Global or Garena). The EULA text contains no API or developer-access clause.

## Terms, EULA and anti-cheat

### Global: Delta Force EULA (Proxima Beta Pte. Limited, last updated 2026-03-17)

Source: [Steam EULA, app 2507950](https://store.steampowered.com/eula/2507950_eula_0).

**§2 defines "Services" to include "any websites, software or other services we provide with or in support of the Game".** The HQ site and its API routes are therefore Services. Relevant prohibitions in §7:

- **(b)** "use, or provide, any unauthorized third-party programs that intercept, emulate, or redirect any communication between the Services and us or that collect information about the Game". This covers a tool that speaks the client's import protocol or replays HQ API calls.
- **(c)** prohibits "mirroring our servers", "emulation, communication redirects, mods, hacks, cheats, bots (or any other automated control), trainers and automation programs that interact with the Services in any way". It also prohibits ancillary offerings "not offered within the Services by us".
- **(e)** prohibits copying, distributing, mirroring or framing the Services or their materials without authorization. This bears on redistributing the static exports wholesale.
- **(g)** prohibits reverse engineering (except where local law permits), datamining and decompiling.
- **(h)** prohibits circumventing technological protection measures. Reimplementing `GetSign` would plausibly count.
- **(j)** prohibits probing or breaching security or authentication measures.
- **(k)** prohibits accessing or using non-public areas of the Services. An undocumented signed internal API is arguably non-public.
- **(p)** prohibits collecting identifying information about other users without permission.
- **§6(a)** limits use to "personal entertainment purposes leveraging only the functionality of the Game and Services".

**Penalties.** §8 says cheating can terminate the EULA and access to the Services, and cheating in one game can end the licence to all of the company's games. §21 allows suspension or termination for breach. §5(d) mentions technological barriers, IP mapping and contacting the user's ISP.

The [Level Infinite site ToS](https://www.levelinfinite.com/terms/) (Proxima Beta, 2021-10-29) adds the same "intercept, emulate, or redirect" ban for the publisher's websites. It also bans using the site in ways not expressly authorized, including to "copy, reproduce, distribute, display, mirror, frame". The playdeltaforce.com Terms of Use page renders client-side and could not be read as text. The EULA is the governing document cited here.

**Anti-cheat (Global).** The [anti-cheat page](https://www.playdeltaforce.com/en/m/anti-cheat.html) names Anti-Cheat Expert (ACE) and the "G.T.I. Security" team. It bans "cheats, injectors, emulator scripts, illegal plugins, cracked versions, and exploits" and accounts "controlled by farming bots". Penalties go up to a 10-year account or leaderboard ban, plus IP bans and "record sharing in other games". [ACE's Security Brief Vol. 1](https://intl.anticheatexpert.com/resource-center/content-102.html) (2025-11-28) reports more than 170,000 bans, behavioural analysis, and TPM/Secure Boot hardening.

### Garena

- **Code of Conduct** ([2024-12-12](https://deltaforce.garena.com/en/news/all/F27QZN)): bans "unauthorized software including but not limited to cheats, mods, emulator scripts, unauthorized plugins", "using unofficial game clients" and "bypassing security measures". It requires the official Windows client. Penalties escalate from 1 hour to 10 years, plus device bans. Violations are handled "in accordance with our user agreement and policies".
- **Prohibited software list** ([2024-12-12](https://deltaforce.garena.com/en/news/all/RD6289)): bans "Automated scripts capable of simulating keystrokes, such as Autohotkey, Python, etc.", debuggers and VMs. Remote-control, streaming and frame-capture tools are listed as not recommended. Detected tools can trigger account suspension or bans.
- **Garena's user agreement** for Delta Force could not be found as public text. It is presumably shown in the client at sign-up. No API or third-party-tool permission was found on any Garena page.

### What the terms leave open

- **Reading openly served static files** (the `gun-codes/*.js` exports) the way any browser does is ordinary website use. Redistributing their content is limited by §7(e) and §8 (content ownership).
- **A user typing or pasting codes into the game themselves** is normal use of the game's own feature.
- **Nothing found grants permission** to call `/api/proxy*` routes from a third-party app, to automate the client's Gunsmith, or to emulate its import/share traffic.

## Possible routes, assessed

| Route | Generate | Parse | ToS status | Account risk |
| --- | --- | --- | --- | --- |
| Offline codec | No: the code points to stored data | Metadata only (timestamp, account-like field) | Local arithmetic is fine; showing account ids raises a §7(p) privacy issue | None from the game, but useless for builds |
| Read official static exports | No | Only curated Operations/Warfare schemes, attachments only, no calibration | Openly served; light, attributed use only | None (no account involved) |
| Call HQ `DfTools` routes from the app | No route exists | No route takes a code | Undocumented signed internals; conflicts with §7(c), (h), (k) | IP blocking; with login tokens, account sanctions |
| Emulate client import/share traffic | Possible only with a game account | Possible only with a game account | Clear breach of §7(b), (c), (g); Garena bans unofficial clients | High: ACE/G.T.I. bans up to 10 years, device bans, cross-game record sharing |
| Automate the game UI (macro clicks through Gunsmith, then Share) | Yes in principle | Yes in principle | Breach of §7(c) "automation programs"; Garena names AutoHotkey and Python | High: ACE detects scripts and macros |
| **User does it manually in the game** | Yes: the app shows build instructions, the user builds it and copies *Share Loadout* | Yes: the user imports the code in game and reads the parts | Compliant | None |
| Official partnership or written permission | Depends on what the publisher offers | Same | Compliant if granted | None |

## Verdict

**There is no ToS-compliant automated route to generate or parse arbitrary weapon import codes, on Global or Garena.**

- **Generating** a code needs a build stored on a game account through the game client. The only interfaces that do that are the client itself and its private backend. Driving either from a tool breaches EULA §7(b), §7(c) and §7(k) on Global, and the Code of Conduct and prohibited-software list on Garena.
- **Parsing** a code needs a server lookup that only the client performs. The official website offers no lookup by code. Its catalog routes are undocumented, signed and internal.

**What a compliant route would need:**

1. A documented public API, or written permission from Proxima Beta (Global) and separately from Garena. No such programme was found.
2. Without that, a manual workflow: the app produces in-game build instructions, the user builds and shares in the game, and the app may store the pasted code as provenance only. A stored code must never be described as an export of an edited or optimized build.

The static exports can still back a limited **known-code** lookup. That lookup must label results as attachments only with calibration unknown, preserve the channel, and attribute the source. Restoring it still needs a new scope decision.

**Account risk.** Any automated server or client route ties actions to a game account. Penalties include bans of up to 10 years, device and IP bans, and loss of access to all of the publisher's games (§8). Under the Global terms the user's own account carries this risk; on Garena the risk is the same or greater. Manual use and reading static files carry no account risk.

## Sources

- Archived research: [docs/archive/weapon_import_codes.md](../archive/weapon_import_codes.md)
- Official HQ page and assets (fetched 2026-12-05): [HQ](https://www.playdeltaforce.com/events/hq/en/), [main-BkQGP7X_.js](https://www.playdeltaforce.com/events/hq/assets/main-BkQGP7X_.js), [wand-P9vBIOpK.js](https://www.playdeltaforce.com/events/hq/assets/wand-P9vBIOpK.js)
- [Delta Force EULA (Steam, Proxima Beta, 2026-03-17)](https://store.steampowered.com/eula/2507950_eula_0)
- [Level Infinite site Terms of Service](https://www.levelinfinite.com/terms/)
- [Delta Force anti-cheat page](https://www.playdeltaforce.com/en/m/anti-cheat.html), [ACE Security Brief Vol. 1](https://intl.anticheatexpert.com/resource-center/content-102.html)
- Garena: [Code of Conduct](https://deltaforce.garena.com/en/news/all/F27QZN), [Prohibited/Not Recommended Software & Hardware](https://deltaforce.garena.com/en/news/all/RD6289), [Steam to Garena transfer policy](https://deltaforce.garena.com/en/news/all/RWD8J3), [deltaforce.garena.com](https://deltaforce.garena.com/)
- Community: [Overraingit/DeltaForce_Guncode_decoder](https://github.com/Overraingit/DeltaForce_Guncode_decoder) (MIT), [Delta Force Tools guide](https://deltaforcetools.gg/blog/how-to-copy-use-delta-force-gun-codes-season-10), [Sportskeeda guide](https://sportskeeda.com/esports/how-import-export-loadout-codes-delta-force), [coolxitech/deltaforce (CN, QQ OAuth)](https://deepwiki.com/coolxitech/deltaforce/4-api-endpoints)
