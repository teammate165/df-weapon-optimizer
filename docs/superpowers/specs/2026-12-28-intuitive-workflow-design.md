# A site that opens on "Find a build"

Status: approved by the user (2026-12-28).

## Why

People using the site said: too much information, no clear place to start, buttons easy to miss, some clicks on attachments do nothing, nothing asks for a fire rate before the search, and cards hide changes to magazine size, range, fire rate and velocity. Most visitors come to **get a good build quickly** (user).

**Goals:** a first-time visitor gets a build from one panel, top to bottom, with one green button; a regular can press that button at once.
**Non-goals:** solver, scoring or saved-build changes; new stats; deployment; languages beyond English, Chinese and Vietnamese (the site is made ready for them).
**Would be a failure:** an extra screen or "Next" buttons, or a result without its *certified* or *Best found* label.

## Approaches

| | Trade-off | Verdict |
|---|---|---|
| A. One "Find a build" panel | Attachment slots stay in view | **Picked by the user** |
| B. Start screen with a gun grid | Clearest start, but one more screen on every visit | Not picked; its gun grid is reused |
| C. Today's page, tidied | Least change, still reads as a settings page | Not picked |

## Find a build (the first tab, open by default)

From top to bottom:

1. **Gun**: name and "Change gun", which opens a wide picture grid with search. The name stays on one line at every width. Changing the gun keeps the open tab (user).
2. **Game mode**: Detonation, Operations, Warfare. Moves here from the header.
3. **What matters most**: All-Round, Low Recoil, Custom. Custom shows its priority list below.
4. **Budget**: Operations only.
5. **Your must-haves**
   - **Fire rate**: only on guns with parts that change firing. One row per part: name without the gun's name, slot, "full auto" or "burst" if the firing mode changes, and the fire rate with that part alone. The heading shows the rate with all picks. Parts for different slots combine, parts for the same slot swap, and a part that needs another brings it along. "Stock parts" clears the picks.
   - **Magazine size**: Any, or a size. Hidden when the gun has one size.
   - **Sight**: "Any, or none", or a chosen sight, picked in a dialog without leaving the panel. On guns that take a riser, the dialog starts with "Mounted on": the gun, or one of its risers. The list then shows only the sights that fit there. A riser that takes another riser (the Multi-Purpose one, on 59 guns) opens a second row, "Nothing on top" or the riser to add. Everything is picked, kept and cleared together, because a riser alone is not a sight (user). The dialog keeps one size and place while its list changes, like the gun picker (user).
   - **Suppressor** (Any / Required) and **Laser** (Any / None): today's two switches. Each is hidden when the gun cannot take one.
6. **More options**, folded: Low Recoil weights, minimum stats, stat limits, kept and excluded parts, search method and time.
7. One line saying what the search will do ("Keeps 654 rpm. Any magazine. Any sight."), then **Find best build**.

The "Keep the fire rate" switch goes (user). The search never adds a fire-rate part by itself; it uses those the player picked.

**How picks work.** A fire-rate part or a sight equips the part and keeps its slot, so the panel shows the build's own state and nothing is stored twice. Un-picking restores the stock part and releases the slot.

**Magazines of one size.** 17 guns have several. A size means any magazine of that size: the search chooses between them (user). This needs a new search rule, "mount exactly one of these parts", beside the one behind Suppressed only. A size therefore equips nothing until the result is applied.

## Results

- The settings fold to the gun, the picks and "Change".
- Up to three builds in Detonation, as buttons with their price: Max, Balanced, Min.
- The proof label, with a short explanation. Mode names in words, not "BD".
- **Part checklist**: one line per part, in slot order, with its tuning values, to follow while building in the game. Folded except on phones: the tiles show the same parts (user, 2026-12-29).
- Apply build, Save build. Relative score and search figures move into "Search details".
- The four stat totals are the points Performance *displays*, each against the stock gun (user, 2026-12-29). The old card showed *effective* points, so one build read Control 69 and 73.

## Edit by hand (the second tab, today's Builder)

- The same gun button heads the panel.
- Cards show changes to damage, fire rate, magazine, velocity and range above the main stats, for every part.
- "Keep this slot" and "Exclude" sit directly under the selected part.
- Empty slots say "+ Add". Tile names drop the gun's name and are not cut; KEPT never covers the slot name.

**Lost clicks.** Pressing a card focuses it, focus repaints its stat text, and the browser drops the click because the pressed text is gone. It happened on every press on that text, and never elsewhere on the card. Fix: the card's contents stop receiving the pointer, so the press always lands on the card, which is not replaced. This also covers text that arrives during a press.

## Top bars

- **Site bar:** name, the two tabs as plain text with a lime underline under the open one, then the language menu, Import code, Saved builds and About as filled buttons without an outline, like Reset build: plain text did not look like a button (user).
- **Gun bar**, over the gun: five equal columns (damage, fire rate, velocity, magazine, range), the budget with a fill bar (red when over; the price in Operations; "No limit" in Warfare), Weapon / Recoil, and "Reset build". It is the same on both tabs and never changes height: the preview message and errors sit under the gun, not in the bar.

## Performance

Each card shows its total and two rows. "Show all stats" shows the rest, and the choice is remembered.

| Card | Always shown |
|---|---|
| Control | 20-shot recoil, random kick (older guns: recoil, kick scale) |
| Handling | Timing (ADS, sprint to fire), speed |
| Stability | Breath sway, ADS shake |
| Accuracy | The first two of hip spread, ADS spread and tactical aim that are not all zero |

## Look

- Blue-black and lime stay (user, 2026-12-22). The gun lies on a blue-black work mat with faint pale grid lines, lit behind the gun and fully faded into the panel before any edge ("Deep").
- Lime marks what is picked and what to press next. Better stats get their own blue-green.
- Choices in one group share a strip, Weapon / Recoil and the phone's pane buttons included. Idle slot tiles lose their outline and keep their fill.

## Languages

English, Simplified Chinese and Vietnamese now (user); another language later is two data files and one line in the menu, with no code change (user).

- **Menu** in the site bar: each language under its own name ("English", "Tiếng Việt", "简体中文"). The first visit follows the browser's language, else English. The choice is remembered, and changing it keeps the gun, the build and the tab.
- **Site text:** one file per language, keyed by the English text, with named gaps for numbers and names, so word order can differ. A missing text shows in English. Numbers and the page's `lang` follow the language.
- **Game text:** guns, parts, slots, stats and modes use the game client's own words in that language where it has them (user: part names in the chosen language). It has 1,104 of our 1,163 names in both; the other 59 are unnamed internal parts, shown in English. It ships 15 languages.
- **Search** finds a part by its name in the chosen language, with or without accents, and by its English name.
- **Logic never reads a translated name.** Rules that test English names today (such as finding risers) use part ids. Saved builds and build codes hold ids, so they work in every language.
- **Fonts:** the site's fonts have the Vietnamese letters but no Chinese characters, so Chinese uses the visitor's system font.
- Our own Vietnamese and Chinese texts are drafts until a speaker of each has read them.
- Right-to-left layout (Arabic) is not prepared.

## Changes to the 2026-12-22 decisions

- The Optimizer tab comes first, renamed "Find a build"; Builder becomes "Edit by hand". They are still two ways to make a build, not steps.
- "A full border means a control" becomes "a filled shape means a control".
- `--good` no longer equals `--accent`.
- Mode, cost and gun picker leave the header and the weapon panel.

`docs/builder/ui_standards.md` is updated with these.

## My calls, not yet discussed

- The site remembers the last gun and mode in the browser.
- On phones the first pane is called "Build" instead of "Parts".
- Reload time stays behind "Show all stats".

## Outside `builder/`

The magazine rule goes into the shared model and checks in `tools/` (asked 2026-12-28); the Rust solver only decides such a slot first. The page also needs each fire-rate part's slot, required parent, fire rate and firing mode. The cleanest source is a new field in the `evaluate` answer (`tools/builder_model.mjs`), also the coordinator's (asked). Both were approved and are built. The game names per language come from the client's own text files, through `tools/import_client_names.py` and the site export (approved and built).

## Checks

- Browser tests, written first: a press on a card's stat text selects the part; changing the gun on either tab stays there, and every gun's name fits on one line; fire-rate picks combine, swap and bring a required part (CI-19, QCQ171, M700, SVCH); a picked part is in the result; hidden rows on the Compound Bow; card changes for barrels and magazines; a chosen magazine size gives the same best build as trying each magazine of that size; the gun bar keeps its height with a preview; the checklist matches the result; one primary button at a time; every text the page shows has an entry in each language; switching language keeps the build; search finds a part by either name.
- Layout at 1920, 1440, 1366, 1024 and 390 px wide, in every language: nothing clipped, no sideways scroll.
- `python tools/run_tests.py --changed` and `--browser`.
- The user tries it in a local preview.

## Left to the builder

Exact spacing, small wording, and the order of work.
