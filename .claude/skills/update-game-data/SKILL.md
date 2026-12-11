---
name: update-game-data
description: Update the database after a Delta Force game update or a new dfttk release. Use when the user links patch notes, says "game update arrived", "update our database", "sync dfttk", or "refresh the catalog".
---

# Update game data

Game patches reach the project through dfttk releases (`https://dfttk.com/data/v3/manifest.json`, `dataVersion`). The official patch notes are the checklist; dfttk is the data. Record everything in `docs/mechanics/catalog_sync_and_prices.md` (the 2026-12-10 mid-season section is the model write-up).

## Steps

1. **Read the patch notes.** playdeltaforce.com news pages render by JavaScript; fetch the body from the CMS API:
   `curl -s -X POST https://content.levelinfinite.com/api/gpts.information_feeds_svr.InformationFeedsSvr/GetContentInfoById -H 'Content-Type: application/json' -H 'x-gameid: 30029' -H 'x-areaid: global' -H 'x-language: en' -H 'x-source: pc_web' -d '{"father_content_id":"<id from the URL>"}'` (`data.content` is HTML). Keep weapon, attachment, ammo and Detonation price items; list the dropped sections (events, store, operators, maps) in one line. Done when every kept item has a weapon or part ID.
2. **Check the release is out.** Compare dfttk's live `dataVersion` with `data/dfttk/manifest.json`. If dfttk has not published the patch yet, stop and tell the user. Also check `calculatorContractVersion` and `calculatorContracts`: a change means the pinned runtime in `.scratch/calibration-check` may no longer match, so stop and report it.
3. **Fetch and sync.** `python tools/fetch_dfttk.py`, then `python tools/sync_dfttk_database.py` (backs up the SQLite first; writes `data/dfttk_sync_logs/<run>.jsonl` with every changed field). Done when each kept patch item appears in the log or in `git diff data/dfttk/catalog` (weapon prices live in `catalog/bd-shop.json`), and every non-`snapshot_id` change in the log is explained by a patch item or listed as unexplained.
4. **Find model changes the patch notes don't mention.** dfttk can add data that changes what its calculator computes (the 2026-12-10 release added recoil openings that moved four attachments' recoil charts). Run `python tools/compare_dfttk_release.py --old-export .scratch/<old>-export` (about 30 min; `--stock-only` for a first look). Done when every printed group is either a patch item or written up with its weapon, part and size of change.
5. **Re-check certificates where recoil moved.** For each weapon with a recoil change, build the new export (`python tools/build_github_pages.py --public --output .scratch/<new>-export`) and run `node tools/prove_weapon.mjs --weapon <id> --mode <m> --solver accelerated --data <export>/data --out <json>` on the old and the new export, then `node tools/compare_proofs.mjs <old.json> <new.json>`. Done when every affected weapon × mode says identical, or the changed certificates are listed.
6. **Regenerate derived data.** `python tools/calculate_horizontal_recoil.py`, `python tools/document_calibration.py`, `python tools/audit_spread_ratios.py`, `python tools/audit_detailed_stat_targets.py`, `uv run --no-project --with matplotlib tools/generate_stat_curves.py`. The recoil report rewrites `docs/recoil/horizontal_recoil_first_10.md` and `horizontal_recoil_speed.md` and drops their "Superseded 2026-12-02" notes: restore them from `git show HEAD:<file>`.
7. **Verify.** `python tools/run_tests.py --data .scratch/<new>-export/data` and `node tools/verify_accelerated.mjs --data .scratch/<new>-export/data`. Done when both pass.
8. **Write up and report.** Add a dated section to `catalog_sync_and_prices.md` and update its "Completed" line. Report the patch-item table, the model changes from step 4, the certificate results, and that the live site still serves old data until [deploy-live](../deploy-live/SKILL.md).
