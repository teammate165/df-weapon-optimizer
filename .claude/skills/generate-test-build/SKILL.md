---
name: generate-test-build
description: Generate one or more optimizer builds for in-game testing and give in-game build instructions. Use when the user asks to "generate a build/output for <weapon>" with locks or stat limits, "build me tier N weapons with X m/s ADS speed", "max vs min gun kick builds to test", or "show me the ingame build instructions" for a result.
---

# Generate a test build

For two builds to compare by feel, use `tools/find_test_pair.mjs` ([in-game-check](../in-game-check/SKILL.md), step 2) and give its table; the steps below are for optimized builds.

## Steps

1. **Pin the request.** Restate weapon, mode (default Detonation), locked parts, minimum stats, stat limits, preset/weights, search method and time limit in one line. Take the weapon entry from `node tools/sweep_cases.mjs --data <export>/data --modes <mode>` ([the list](../../../docs/research/2026-12-24-weapon-base-perceived-recoil.md)): a stock gun and each set of its own fire-rate parts are separate entries, and every other fire-rate part is banned, the Silent Suppressor included, unless the user asks for it (user, 2026-12-25). Merge the entry's `request` (its locks, bans and budget). Other constraints come only from what the user said or the export file they named. Read every field of that file, e.g. a Handling minimum of 60. "<weapon> in general" means no inherited locks. Resolve part names to IDs from `/api/catalog` (e.g. AN-94's 2x is the *Russian* Accuracy 2x, `13110000042`). Done when every constraint maps to a request field.
2. **Solve** with `node tools/solve_at.mjs --all-round --weapon <name> --mode bd --sight "Holographic Sight" --out .scratch/<task-name>/<weapon>.json` (`--recoil`, `--limits`, `--budget` for other levels). It has no part locks: for those, POST the page's request to the builder server ([local-preview](../local-preview/SKILL.md)), `/api/optimize` on port 8766, with `"search_method":"rust"` and `fixed`/`locked_slots`.
3. **Verify.** Every build is `certified` (or reported as Best found) and meets each floor and limit asked for.
4. **Write the instructions** as a table per build variant (Max / Balanced / Min), parts in this order (user, 2026-12-30): barrel, muzzle, foregrip, rear grip, rear grip extras, stock, stock extras, other extras, sight, rail panels (how many of each and where), lasers. Sliders in the order the site and the game list them. `show_build.mjs` does both: keep its order, also in a side-by-side table. `node tools/show_build.mjs <solve_at --out json>` prints it, stats included, for builds from `tools/solve_at.mjs`:
   - Slot → part name (English)
   - Calibration slider values as the game shows them: a discrete slider (position, stock pad) in notches from its
     centre, e.g. "position −5 of ±8", as the builder's `tuningDisplay` does; never the raw 0–100 request value
     (centre 50). The notch count depends on the host the part sits on (an AKM foregrip rail follows the barrel).
   - Gunsmith points / cost used
   - Laser on/off where it matters

   Put each build's Garena code beside its table: `node tools/make_build_codes.mjs <solve_at --out json>`.

   Then add the key stats. Optic zoom and eye-relief sliders are irrelevant to recoil; leave them out.

## Report

Say whether each build is "Best found" or certified, and give the solve time. Link the saved JSON. If a constraint could not be met, say which one and how close the best build came.
