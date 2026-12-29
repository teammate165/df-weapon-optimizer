# Attachment-aware weapon portraits

Topic sections: [Pictures from the game client](#pictures-from-the-game-client) · [Portrait loading and browser caching](#portrait-loading-and-browser-caching) · [Builder portrait audit](#builder-portrait-audit)

The Workshop draws the build it shows, part by part: equipped builds, attachment previews and optimizer results share one renderer, [`builder/weapon-layers.js`](../../builder/weapon-layers.js). Calibration sliders do not move the parts. Since 2026-12-29 the pictures are our own renders of the game client's 3D models, served from our site; before, they came from dfttk.com, part by part and per gun.

## Pictures from the game client

`tools/import_client_pictures.py` ([client-data skill](../../.claude/skills/client-data/SKILL.md)) writes `builder/assets/weapon-pictures/`. The model renderer it calls, `~/df-gamedata/meshexporter`, stays outside the repo like the table exporter.

- **One picture per part and angle**, shared by every gun: a side view, muzzle left, 24 pixels per centimetre. 1,415 parts take 1,841 pictures and 28.2 MB; dfttk needed 34,807, because it drew each part again for each gun.
- **Depth.** Each `.webp` holds two images back to back: the colours, and how far each pixel is from the viewer. The browser compares depths pixel by pixel, so a rail covers the barrel behind it and not the part in front of it, without a drawing order made by hand.
- **`catalog.json`** says where parts attach. Sources: `CommonItemAssets_Weapon` (models), `PartSocketsTable` (slot to socket), `PartsDataTable.SocketOffsets`, `WeaponExtraModelTable` (sight bases, buffer tubes) and the sockets in the models themselves.
- **Look.** One long soft light from above and a dim fill from the front, with no glow on the edges and no lifted blacks: the page's lit backdrop already sets the gun apart (user, 2026-12-29). Judge a change of light on the page, not on black. Metal, polymer and glass react differently. Where one part sits on another, the browser adds a contact shadow.

Rules worked out from the results, not read from the client (**inferred**):
- A part with two possible seats (a stock on a buffer tube or an adapter) takes the one nearest its host. This agrees with dfttk's table made by hand, except for two stocks one millimetre apart.
- An extra model that a part brings is shown on a weapon only when its row sets `bEnableInWepaon`; a weapon's own always. This agrees with dfttk on 47 of 47 rows.
- The M250's Monolith Magazine shows its hidden barrel `13020000626` at the gun's slot 72 (`VoidPartsTable`).

## When a picture does not load

Each file is asked for up to three times, 8 s at most each. A part whose picture never comes is left out without a note and asked for again at the next change. Without the gun's own picture, the stock photo is shown and labeled; click, Enter or Space tries again. While loading, only the loading indicator shows. A newer preview is never replaced by an older one that finishes late.

Attachment cards use the client's own item pictures (`UI/UIIcon/ItemIcon_RTI`, named by `ItemIconPath` in `CommonItemAssets_Weapon`), written by the same importer as `icon-<part>.webp`. The table names no picture for 8 selectable parts (2026-12-29); `RuntimeIconTool.lua` suggests the game draws those live. Six of them, and weapon cards, use the photos on Tencent's playerhub, a different set of images; the two ammo types it lacks (`unavailable-portraits.json`) are drawn from their models.

## Checks

`node tests/weapon_layers.mjs <export>/data` builds every gun stock and with each part swapped in (6,899 builds), and fails when a part has no picture or a file is missing. Browser: "the gun picture survives lost images" in [`tests/find_build_browser.cjs`](../../tests/find_build_browser.cjs).

<a id="image-loading"></a>
<a id="image-loading--portrait-loading-and-browser-caching"></a>
## Portrait loading and browser caching

Portraits remain external assets. The open attachment list and equipped portraits load eagerly in parallel; the weapon gallery remains lazy. This is multiple overlapping requests, not one bundled download, and does not eagerly download the entire catalog.

Portrait cutouts and the weapon image show an animated loading indicator until load/error settles. Failed portraits retain the existing socket fallback. Reduced-motion preferences disable the animation.

`builder/image-cache-sw.js` caches only image requests to `playerhub.df.qq.com`. It stores up to 160 readable image responses for seven days, deduplicates simultaneous requests, and bypasses non-images, HTML, scripts, API and model data. The worker requests CORS-readable images; sources without CORS fall back to ordinary image loading without persistent storage. Failed responses are not cached. Storage failures do not prevent normal image loading. This cache lives on the visitor's browser, can be cleared or evicted, and is separate for localhost and the deployed Pages origin. It improves repeat visits; it does not reduce source latency for an uncached image.

Registration uses a relative scope so repository-subpath hosting works. The Pages exporter copies the worker and loader as ordinary JS files, and versions their references with the release token. No hosting configuration, image upload or backend is required. Local preview assets retain `no-store`; the service worker intercepts only external images.

Compatibility evidence: [GitHub Pages supports HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https), and [service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers) provide browser-side request handling and Cache Storage over secure contexts. Thus browser-side image caching works with Pages static hosting. Source headers checked on 2026-11-15 for portrait `13110000099`: `Access-Control-Allow-Origin: *`, `Content-Length: 324159`, `Cache-Control: max-age=3600`.

Validation: `.scratch/browser-qa/image-loading-check.cjs` mocks delayed image responses and checks overlapping requests, loading indicators, persistent entries and offline cache hits. It uses a fresh browser context so normal HTTP cache cannot disguise the initial behavior. The generated export is additionally checked under a repository-style subpath.

<a id="portrait-audit"></a>
<a id="portrait-audit--builder-portrait-audit"></a>
## Builder portrait audit

The weapon workbench now uses an [attachment-aware layer compositor](weapon_composition.md). The static portraits audited below remain the picker art and labeled failure fallback.

Checked 2026-11-13 at `2026-11-13T02:24:52.243Z`, against preserved dfttk snapshot `20261108-an94-bd-shop.1`.

The inventory covers all 69 weapons and 583 selectable attachment/ammo entries across Operations, Warfare and Detonation. Sources come from all preserved build-pack display objects plus the mode libraries, matched by ID. Source-relative URLs resolve against `https://dfttk.com/`. Four entries have no declared portrait; their existing legacy CDN fallback URLs were also checked.

Each URL was fetched, decoded in Chrome, and checked for nonzero image dimensions and visible pixels using a downsampled canvas. This checks availability and image content, not whether the art depicts the correct item or an exact equipped build.

| Inventory | Valid portraits | Missing |
| --- | ---: | ---: |
| Weapons | 69 | 0 |
| Attachments / special ammo | 581 | 2 |
| Total | 650 | 2 |

The two missing images are `.300 BLK TIV` (`13550000003`) and `5.56×45mm CINDER` (`13550000004`). Neither has a declared source portrait; their legacy CDN image URLs return HTTP 404. The interface now deliberately uses the matching ammo socket icon for both instead of requesting a missing image. These are fallback glyphs, not replacement item portraits. The exception list is [unavailable-portraits.json](../../builder/assets/unavailable-portraits.json).

The AN94 source portrait loads successfully. The weapon picker now shares the complete canonical [portrait map](../../builder/assets/portraits.js) with the current build so a portrait is available before selecting the weapon, too. The AN-94's came from dfttk.com until 2026-12-29; the portrait host has it now. Browser checks confirmed that the picker loads the image and the CINDER entry displays an ammo glyph without making its broken image request.

Reproduction:

```powershell
python tools/prepare_portrait_audit.py
node .scratch/portrait-audit/check.cjs
```

The audit requires the scratch Playwright installation and Chrome. Detailed results (no longer kept) retain per-item URL, status, content hash, decoded dimensions and visible-pixel samples; inventory (no longer kept) records source versus fallback paths. Re-running the audit can identify whether an unavailable source has recovered; update the explicit exception list only after verifying the image, then regenerate the portrait map.
