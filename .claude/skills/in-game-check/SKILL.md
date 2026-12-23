---
name: in-game-check
description: Check a model value or rule against the live game with the user. Use when the user offers in-game stats, screenshots or a recording to compare with the model, or a TODO item needs an in-game check. For making the builds to test, see generate-test-build.
---

# In-game check

1. **Pin the setup before the test**, asked in one message: game client version, mode, place (firing range or match), weapon, every attachment, calibration sliders. Resolve each part name to its ID and repeat the ID's English name back: "SpecOps" once named both a barrel and a stock. Done when every field has a value or the user has said it is unknown.
2. **Predict first.** Compute the value under each rival rule and write the numbers down. Choose a build where the rivals differ by more than the panel's rounding or the recording's error; if none exists, tell the user the check can't decide it.
3. **Give the user one short list**: what to mount, what to do, what to read or record. Recordings: 60 FPS, ammo counter visible, game sound on.
4. **Measure.** Screenshots: read the panel values. Recordings: `python tools/shot_times.py <video> --sheet .scratch/<name>`; open the sheet, cut to the burst with `--from/--to`, and use the mean gap. Recoil climb: `python tools/recoil_climb.py <video> --pull START:END --shots a,b,c`, on a frame area with no gun or HUD, over at least three pulls.
5. **Record** under the rule's section in `docs/mechanics/`: date, the step 1 setup (write "not recorded" for gaps), recorded against predicted values, error, and what stays inferred. Then update the TODO item.

Report the verdict first: which rule fits, which are ruled out, and whether solver results change.
