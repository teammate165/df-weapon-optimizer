---
name: add-attachment-overlay
description: Add or change a locally cataloged attachment (one missing from the DFTTK snapshot) and its stats or prices. Use when the user says "add a magazine/attachment named X for <weapon>", gives a part's in-game stats, or gives its Detonation/Operations price.
---

# Add an attachment overlay

Look the part up in the client first ([client-data](../client-data/SKILL.md)): if the client has it, its ID, effects per mode and rules come from there, and the user's numbers only check them (the M250 Monolith overlay was moved to client data on 2026-12-20). Parts missing from the pinned DFTTK data are added as overlays: pack changes in `tools/sync_dfttk_database.py` `apply_local_overlays` (used by `builder_server.py` `pack(weapon_id)` and the report scripts), names and prices in `tools/builder_server.py` `catalog()`. The reference implementation is the M250 HVK Monolith Magazine (`add_m250_monolith`, commits `79e0c63`, `e5fc08a`, `fa00331`).

## Checklist

An overlay is complete only when every item holds. A missing price makes Detonation and Operations optimization fail silently.

- [ ] **Identity:** a `local-<weapon>-<name>` item ID; English name in `names`; slot in `slots`; `display.objects` entry with `playerSelectable: True`.
- [ ] **Socket:** added to the right socket's `optionItemIds` for every mode it exists in (ask if unsure; "uses Operations stats" means same effects in Detonation). Model barrel/muzzle occupancy through `extraOccupancy` and `socketProviders`.
- [ ] **Effects per mode** (`sol`, `mp`, `bd`) as `StaticAttributeModify` addends on both `WeaponMainAttribute.MainAttrValues` and `DisplayAttrValues`. Fire-rate or schedule changes go through `combat.specialFire.itemOverrides`. Mark any inferred value (e.g. an RPM ramp) as provisional in a code comment and in TODO.md.
- [ ] **Prices for every priced mode:** `shop['partCosts'][id]` (Detonation units) and `prices[id]` (Operations market price), with the user-observed source in a comment.
- [ ] **Both search methods:** Coordinate passes and Exact ordinary must be able to select it, including when it replaces or occupies another slot.
- [ ] **Static site:** the Pages export reads the same overlay. Build an export and confirm the part appears in `data/weapons/<id>.json` and `data/catalog.json`.
- [ ] **Tests:** `python -m unittest discover -s tests -p test_builder_server.py`. Then evaluate a build with the part through `/api/evaluate` and check the stat deltas against the user's numbers.

Restart `builder_server.py` after editing it: overlays load at import and are cached per weapon. Then follow up with the [local-preview](../local-preview/SKILL.md) skill.
