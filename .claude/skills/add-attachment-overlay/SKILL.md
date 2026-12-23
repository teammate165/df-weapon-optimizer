---
name: add-attachment-overlay
description: Add or change a locally cataloged attachment (one the game client's tables lack or hide) and its stats or prices. Use when the user says "add a magazine/attachment named X for <weapon>", gives a part's in-game stats, or gives its Detonation/Operations price.
---

# Add an attachment overlay

Look the part up in the client first ([client-data](../client-data/SKILL.md)). If the client has it, rerun the importers there: the part then enters the packs by itself, and the user's numbers only check it (the M250 HVK Monolith Magazine works this way). A price goes in `prices` in `data/pack_extras.json`, an English name in `translation/translations.json`. Only a part the client lacks needs an overlay: pack changes in `tools/client_packs.py` `build_pack`, name and slot in `tools/builder_server.py` `catalog()`.

## Checklist

An overlay is complete only when every item holds. A missing price makes Detonation and Operations optimization fail silently.

- [ ] **Identity:** a `local-<weapon>-<name>` item ID; English name in `names`; slot in `slots`; `display.objects` entry with `playerSelectable: True`.
- [ ] **Socket:** added to the right socket's `optionItemIds` for every mode it exists in (ask if unsure; "uses Operations stats" means same effects in Detonation). Model barrel/muzzle occupancy through `extraOccupancy` and `socketProviders`.
- [ ] **Effects per mode** (`sol`, `mp`, `bd`) as `StaticAttributeModify` addends on both `WeaponMainAttribute.MainAttrValues` and `DisplayAttrValues`. Fire-rate or schedule changes go through `combat.specialFire.itemOverrides`. Mark any inferred value (e.g. an RPM ramp) as provisional in a code comment and in TODO.md.
- [ ] **Prices for every priced mode:** `shop['partCosts'][id]` (Detonation units) and `prices[id]` (Operations market price), with the user-observed source in a comment.
- [ ] **Both search methods:** Coordinate passes and the Rust solver must be able to select it, including when it replaces or occupies another slot.
- [ ] **Static site:** the Pages export reads the same overlay. Build an export and confirm the part appears in `data/weapons/<id>.json` and `data/catalog.json`.
- [ ] **Tests:** `python -m unittest discover -s tests -p test_builder_server.py`. Then evaluate a build with the part through `/api/evaluate` and check the stat deltas against the user's numbers.

Restart `builder_server.py` after editing it: overlays load at import and are cached per weapon. Then follow up with the [local-preview](../local-preview/SKILL.md) skill.
