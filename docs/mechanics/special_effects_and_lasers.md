# Special effects, required optics, and laser stacking

Audited 2026-11-15 against local catalog `20261108-an94-bd-shop.1`, runtime `09f820e0d3ada199` (matching live atlas runtime `2b90898856fd025d`). Game build equivalence is unknown; this is source-model validation, not Global/Garena verification.

## Findings and corrections

- **A riser always carries a sight (user, 2026-12-26).** Neither search method returns a riser (`13210000012`, `13210000013`, `13210000014`) without a sight above it, also when the riser is kept: the search adds one. No sight at all is allowed. The game permits a bare riser and its stats alone can help, so between 2026-12-03 and this rule both methods could return one. Tools: `riser_sight` (`scip_mount_model.mjs`), `completeRiserOptics` (`optimizer_mounts.mjs`).
- **Enabled laser effects: fixed.** Calculator calls now enable `TacticalEffective` (previously defaulted `false`). Five shared devices (`13160000005`, `13160000006`, `13160000009`, `13160000010`, `13160000014`) plus JAD `13160000020` qualify under the source kernel's tactical-device predicate.
  - LA-3C `13160000006` on M4A1 `18010000001`: off Handling `54`; on Handling `70` in `sol`/`bd`, `61` in `mp` (net `+12`/`+3` after `-4` ordinary penalty), and Accuracy `+12` in all three modes.
- **Deployed bipods: intentionally OFF.** Per user confirmation, deployed bipod bonuses (`TacticalEffective` on bipods) must **never** enter optimizer scoring, minimum-stat checks, or generated totals; selection-panel descriptions are informational only. Automatic attachment selection also excludes dedicated bipods (sockets `10`, `36`) and Collapsible Bipod Grip `13140000038` unless explicitly locked.
- **Attachment picker:** Cards and hover details expose positive conditional numeric effects (lasers: "When ON — Included in totals"; bipods: "When deployed — Not included in totals").

## Laser bonus stacking policy

Player reports support non-stacking of enabled laser benefits while ordinary Handling penalties still accumulate (`tests/laser_stacking.mjs`). DFTTK's unmodified kernel accumulates each mounted device's `TacticalEffective` operations:

| Mode | LA-3C enabled bonus, 1 device | 2 devices before | 2/3 devices after policy |
| --- | --- | --- | --- |
| Detonation / Operations | Handling +16, Accuracy +12 | Handling +32, Accuracy +24 | Handling +16, Accuracy +12 |
| Warfare | Handling +7, Accuracy +12 | Handling +14, Accuracy +24 | Handling +7, Accuracy +12 |

**Provisional project policy:** Keep the strongest enabled additive bonus for each target once across all mounted qualifying devices. Both optimizer presets reject additional unlocked lasers beyond one; explicitly locked multi-device setups remain legal without multiplying enabled bonuses. Implemented in [`tools/laser_effects.mjs`](../../tools/laser_effects.mjs) and applied by [`tools/prepare_project_runtime.py`](../../tools/prepare_project_runtime.py) (preserving `kernel.unmodified.mjs`). Mixed-device precedence remains open for Global/Garena verification.

## Complete catalog audit and remaining gaps

Checked **69 weapons**, **1,745 library attachment/mode records**, and **22,075 compatible weapon/part/mode effect contexts** with zero missing-operation contexts ([`data/special_effect_audit/audit.json`](../../data/special_effect_audit/audit.json), [`live-manifest.json`](../../data/special_effect_audit/live-manifest.json)).

Open calculator/modeling gaps:

| Area | Finding / affected IDs |
| --- | --- |
| Deployed bipods (required exclusion) | 10 conditional items: `13140000038`, `13170000004`, `13170000005`, `13170000008`, `13170000002`, `13050000325`, `13170000011`, `13170000003`, `13170000001`, `13170000013`. |
| Shotgun ADS spread | Fixed 2026-12-20: registry stat `adsSpread` applies `GSpread_ADS` (`13020000453`, `13130000189`, `13130000190`, `13020000448`, `13020000451`, `13040000135`, `13130000216`) to the ADS spread row ([client groups](game_client_weapon_mechanics.md#hit-sway-and-ads-spread-2026-12-20)). |
| Incoming-hit sway | Fixed 2026-12-20: `hitCameraSway` and `hitGunSway` read the client's two attributes, so `13540000003`, `13050000370` and `13050000334` count. |
| Unconsumed numeric targets | Supersprint-to-fire (`13020000355`), velocity-only range (`13020000572`), bow charge (`13470000002`), optic zoom (`13370000001`), crouch/prone breath factors. |
| Combat profile/shot behavior | Head multiplier (`13020000173`), attacker damage-profile replacements, projectile/ammo/hit-count changes (`13020000603`). |
| Weapon timing | The FS-12's pump mode is [its own entry](game_client_weapon_mechanics.md#fs-12-pump-mode) (2026-12-26). |
| Capability captions | Optical zoom/clarity, sound/flash suppression, laser visibility, tactical stance, and active flash/blinding are unmodeled and not shown in the picker. |

## Reproduce and validate

```powershell
python tools/prepare_project_runtime.py
python tools/audit_special_effects.py --live
python -m unittest discover -s tests -p test_special_effects.py -v
python -m unittest discover -s tests -p test_builder_server.py -v
node tests/laser_stacking.mjs --optimizer
node tests/special_effects.mjs
node tests/horizontal_speed.mjs
node tests/agility_optimizer.mjs
node tests/optimizer_selection.mjs
```
