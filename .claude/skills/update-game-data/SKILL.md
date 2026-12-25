---
name: update-game-data
description: Check for and import a Delta Force game update from the installed game client. Use when the user links patch notes, names a client version, asks to pull or grab game data, or says "game update arrived", "update our database", or "refresh the catalog".
---

# Update game data

Game data comes from the installed client only ([client-data](../client-data/SKILL.md)). Never run `fetch_dfttk.py` or sync a dfttk release (user decision 2026-12-22): dfttk is consulted for game mechanics only (step 5), and `data/dfttk/` is a frozen snapshot that no pack reads. The official patch notes are the checklist. Record everything in `docs/mechanics/catalog_sync_and_prices.md` (the 2026-12-10 mid-season section is the model write-up).

## Steps

1. **Read the patch notes.** playdeltaforce.com news pages render by JavaScript; fetch the body from the CMS API:
   `curl -s -X POST https://content.levelinfinite.com/api/gpts.information_feeds_svr.InformationFeedsSvr/GetContentInfoById -H 'Content-Type: application/json' -H 'x-gameid: 30029' -H 'x-areaid: global' -H 'x-language: en' -H 'x-source: pc_web' -d '{"father_content_id":"<id from the URL>"}'` (`data.content` is HTML). Keep weapon, attachment, ammo and Detonation price items; list the dropped sections (events, store, operators, maps) in one line. Done when every kept item has a weapon or part ID. Skip this step when there are no notes (a hotfix).
2. **Export the client.** The hotfix version is `GameResVersionStr` in `F:\Delta Force\DeltaForce\Saved\Config\WindowsClient\GameResVersion.ini`; the launcher's version tab uses its own label (2026-12-22: launcher `103.37119.20.6`, hotfix `1.103.37119.26`). The launcher must have finished downloading. Export into a new staging folder outside `export/`, because `client_table.py` picks the newest folder there. About 25 s in Git Bash:
   ```bash
   D=~/df-gamedata/exporter/bin/Release/net10.0/dfx.exe; O="C:/Users/son70/df-gamedata/staging-<version>"; C='^DeltaForce/Content/DataTables/'
   mkdir "$O" && { "$D" json "${C}WeaponAppearance/.*\.uasset\$" "$O" & "$D" json "${C}[A-H].*\.uasset\$" "$O" &
   "$D" json "${C}(?!WeaponAppearance/)[^A-H].*\.uasset\$" "$O" & "$D" json '^(?!DeltaForce/Content/DataTables/).*DataTables/.*\.uasset$' "$O" &
   "$D" json 'Content/Models/Weapons/(Parts|Guns)/(?!Pendant|Bullet|SkinTilling).*_(1P|UI|Skeleton)\.uasset$' "$O" & "$D" raw '\.lua$|Localization/(DataTables_HD|GameItem|R13NCommon_PC|R13NGlobal_Base)/en/.*\.locres$' "$O" & wait; }
   python -X utf8 tools/diff_client_export.py ~/df-gamedata/export/<old> "$O"   # about 15 s: rows added, removed and changed per table
   ```
   Each part must report `0 not mounted` and `failed 0`. Archives not mounted need newly published keys: stop and tell the user. No differences: delete the staging folder, report that nothing changed, and stop. Otherwise move it to `~/df-gamedata/export/<version>`. Then, if no changed row belongs to a weapon, part, ammo, price, mode or stat table and no weapon model changed, report the rows and stop: there is nothing to import (hotfix 1.103.37119.28 added one storage box). Model folders found only in the new export usually mean the old one used a narrower pattern: run `build()` of `tools/import_client_rails.py` on both, and stop only if the results match.
3. **Import.** Run every `tools/import_client_*.py` with the new `--content` and `--version` ([order and flags](../client-data/SKILL.md#importing-into-the-repo); `import_client_names.py` takes no version). Done when each kept patch item appears in `git diff data/client_*.json`, or is reported as not importable. New weapons and parts arrive on their own.
4. **Find changes the patch notes don't mention.** Read the same `git diff` and the step 2 list of changed weapon tables; `python tools/compare_client_release.py --ref <old commit>` groups the changed stats (about 30 min; `--stock-only` for a first look). Done when every changed value is a patch item or written up with its weapon, part and size of change.
5. **Check the stat formulas.** Our stats come from a saved copy of dfttk's calculator; the client export holds numbers, not formulas, so a formula change gives wrong stats without an error.
   - Patch notes: list every item that changes how a stat works (a new stat, a new kind of attachment effect, stacking, damage or fire-mode rules).
   - `python tools/check_calculator.py` (under a minute) runs dfttk's current calculator and our copy on the same builds. It never changes our copy. A new field alone is not a formula change.
   - For each item or difference, look for the rule in the client first ([source order](../client-data/SKILL.md#source-order)), else propose an [in-game check](../in-game-check/SKILL.md). Change the calculator and the Rust solver together, only after the user agrees.

   Done when every item and every differing stat is explained, or listed in TODO.md with its weapons. Known since 2026-12-22: recoil patterns of six weapons without full auto (TODO.md).
6. **Re-check certificates where recoil moved.** For each weapon with a recoil change, build the new export (`python tools/build_github_pages.py --output .scratch/<new>-export`) and run `node tools/prove_weapon.mjs --weapon <id> --mode <m> --data <export>/data --out <json>` on the old and the new export, then `node tools/compare_proofs.mjs <old.json> <new.json>`. Done when every affected weapon × mode says identical, or the changed certificates are listed.
7. **Regenerate derived data.** `python tools/calculate_horizontal_recoil.py`, `python tools/document_calibration.py`, `python tools/audit_spread_ratios.py`, `python tools/audit_detailed_stat_targets.py`, `python tools/generate_stat_curves.py (needs matplotlib)`. The recoil report rewrites `docs/recoil/horizontal_recoil_first_10.md` and `horizontal_recoil_speed.md` and drops their "Superseded 2026-12-02" notes: restore them from `git show HEAD:<file>`. Then rebuild the build-code and price map: `python tools/build_deltaforceapi_map.py` (needs `DF_API_KEY`), then `python tools/audit_slot_legality.py`; done when `tests/test_deltaforceapi_map.py` passes and the audit reports 0 extra. The Worker reads the map from the live site, so new items get prices only after deploy-live.
8. **Verify.** `python tools/run_tests.py --data .scratch/<new>-export/data` and `node tools/verify_rust.mjs --data .scratch/<new>-export/data`. Done when both pass.
9. **Write up and report.** Add a dated section to `catalog_sync_and_prices.md` and update its "Completed" line. Report the patch-item table, the model changes from step 4, the formula check, the certificate results, and that the live site still serves old data until [deploy-live](../deploy-live/SKILL.md).
