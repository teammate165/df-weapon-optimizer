---
name: generate-test-build
description: Generate one or more optimizer builds for in-game testing and give in-game build instructions. Use when the user asks to "generate a build/output for <weapon>" with locks or stat limits, "build me tier N weapons with X m/s ADS speed", "max vs min gun kick builds to test", or "show me the ingame build instructions" for a result.
---

# Generate a test build

For two builds to compare by feel, use `tools/find_test_pair.mjs` ([in-game-check](../in-game-check/SKILL.md), step 2) and give its table; the steps below are for optimized builds.

## Steps

1. **Pin the request.** Restate weapon, mode (default Detonation), locked parts, minimum stats, stat limits, preset/weights, search method and time limit in one line. Take the weapon entry from `node tools/sweep_cases.mjs --data <export>/data --modes <mode>` ([the list](../../../docs/research/2026-12-24-weapon-base-perceived-recoil.md)): a stock gun and each set of its own fire-rate parts are separate entries, and every other fire-rate part is banned, the Silent Suppressor included, unless the user asks for it (user, 2026-12-25). Merge the entry's `request` (its locks, bans and budget). Other constraints come only from what the user said or the export file they named. Read every field of that file, e.g. a Handling minimum of 60. "<weapon> in general" means no inherited locks. Resolve part names to IDs from `/api/catalog` (e.g. AN-94's 2x is the *Russian* Accuracy 2x, `13110000042`). Done when every constraint maps to a request field.
2. **Run through the local builder API**, the same path the UI uses. Start `python tools/builder_server.py` if it is not listening on 8766 (see [local-preview](../local-preview/SKILL.md)). Template, taken from a real UI request in `.scratch/exact-ordinary-tracking/*.jsonl`:
   ```json
   {"weapon_id":"18010000052","mode":"bd","config":[{"slotPath":"11","itemId":"13110000042"}],
    "tunes":{},"shot_count":20,"preset":"recoil","weights":{"pattern":0.4,"camera":0.2,"kick":0.4},
    "search_method":"coordinate_passes","time_limit_seconds":60,"hardware_acceleration":true,
    "minimum_stats":{"handling":60},"stat_limits":{"adsTime":300},
    "fixed":[{"slotPath":"11","itemId":"13110000042"}],"locked_slots":["11"]}
   ```
   POST to `http://127.0.0.1:8766/api/optimize` (add header `X-Progress-Stream: 1` for streamed progress, which is also recorded). For a certified answer use `"search_method":"exact_ordinary_staged"`. For several weapons, run them in parallel, at most 4 at once.
3. **Verify.** POST each returned build to `/api/evaluate` and confirm it meets every floor and limit. Save the request, result and evaluation to `.scratch/<task-name>/<weapon-id>.json`.
4. **Write the instructions** as a table per build variant (Max / Balanced / Min), parts in this order (user, 2026-12-30): barrel, muzzle, foregrip, rear grip, rear grip extras, stock, stock extras, other extras, sight, rail panels (how many of each and where), lasers. Sliders in the order the site and the game list them. `show_build.mjs` does both: keep its order, also in a side-by-side table. `node tools/show_build.mjs <solve_at --out json>` prints it, stats included, for builds from `tools/solve_at.mjs`:
   - Slot → part name (English)
   - Calibration slider values as the game shows them: a discrete slider (position, stock pad) in notches from its
     centre, e.g. "position −5 of ±8", as the builder's `tuningDisplay` does; never the raw 0–100 request value
     (centre 50). The notch count depends on the host the part sits on (an AKM foregrip rail follows the barrel).
   - Gunsmith points / cost used
   - Laser on/off where it matters

   Then add the key stats. Optic zoom and eye-relief sliders are irrelevant to recoil; leave them out.

## Report

Say whether each build is "Best found" or certified, and give the solve time. Link the saved JSON. If a constraint could not be met, say which one and how close the best build came.
