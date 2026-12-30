---
name: in-game-check
description: Check a model value or rule against the live game with the user. Use when the user offers in-game stats, screenshots or a recording to compare with the model, or a TODO item needs an in-game check. For making the builds to test, see generate-test-build.
---

# In-game check

1. **Pin the setup before the test**, asked in one message: mode, place (firing range or match), zoom, weapon, every attachment, calibration sliders. Never ask for the game version (user, 2026-12-30): read `GameResVersionStr` in `F:\Delta Force\DeltaForce\Saved\Config\WindowsClient\GameResVersion.ini`. Resolve each part name to its ID and repeat the ID's English name back: "SpecOps" once named both a barrel and a stock. Done when every field has a value or the user has said it is unknown.
2. **Predict first.** Compute the value under each rival rule and write the numbers down. Choose a build where the rivals differ by more than the panel's rounding or the recording's error; if none exists, tell the user the check can't decide it.
   **Scoring rules and weights:** first solve the affected entries of `node tools/sweep_cases.mjs` under each rival value and compare the best builds. Ask the user to play only when builds change, and say how many do. (2026-12-25: a second camera-shake test was played before a solve showed weights 15 to 25 pick the same builds.)
   **Feel comparisons** (which build is easier to control): take the pair from `node tools/find_test_pair.mjs --weapon <name> --more <measure>` (add `--less`, or `--hold score` for a trade the score calls even), preferring fewer changed parts. Also show the user a table of both builds' kick, climb, sideways pattern, camera shake, breathing sway, movement sway, fire rate and muzzle flash (suppressed or not), and write down what each possible answer will change. Done when only the tested value differs, or every remaining mismatch is named beside the prediction. (2026-12-25: a CI-19 pair and a G3 build that also swayed less left fire rate undecided.)
   Test at the highest zoom the user would use on that weapon first: less zoom hides differences (2026-12-27: two recoil levels felt the same at 1.5x, and the ladder was played again at 2x and 3x).
   Lock the same sight on both builds (Holographic Sight `13110000040` unless the user names one), and send certified builds or say which are not. (2026-12-26: a scope against an empty riser spoiled a comparison.)
3. **Give the user one short list**: what to mount (parts and sliders in the order of `tools/show_build.mjs`), what to do, what to read or record. Recordings: 60 FPS, ammo counter visible, game sound on.
4. **Measure.** Screenshots: read the panel values. Recordings: `python tools/shot_times.py <video> --sheet .scratch/<name>`; open the sheet, cut to the burst with `--from/--to`, and use the mean gap. Recoil climb: `python tools/recoil_climb.py <video> --pull START:END --shots a,b,c`, on a frame area with no gun or HUD, over at least three pulls.
5. **Record** under the rule's section in `docs/mechanics/`: date, the step 1 setup (write "not recorded" for gaps), recorded against predicted values, error, and what stays inferred. Then update the TODO item.

Report the verdict first: which rule fits, which are ruled out, and whether solver results change.
