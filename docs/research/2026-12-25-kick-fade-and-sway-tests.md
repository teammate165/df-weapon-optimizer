# Kick, fire rate and sway: in-game tests (2026-12-24 and 25)

How low kick needs to be, and whether fire rate changes that. The user compared matched builds: Operations, VMX, default calibration and magazine; not blind unless noted; client version, place and round count not recorded. "Still" and "moving" are the target.

| Test | Builds | Result |
|---|---|---|
| G3, 533 / 463 / 410 RPM | kick 0.56-0.59, shake 0.55-0.57 | Still: slower better, by a small margin. Moving: 463 slightly ahead of 410; 533 level apart from its muzzle flash |
| CI-19, 759 / 579 RPM | kick 0.85 / 0.84, climb before recovery alike | 579 "significantly easier" |
| QCQ171, 763 RPM, kick 0.30 / 0.41 / 0.54 / 0.63 (kick hidden from the user) | climb, sideways pattern and shake within 2% | Still: 0.54, 0.63, 0.30, 0.41 (best first). Moving: 0.41, 0.63, 0.30, 0.54. All four tolerable |
| QCQ171, breathing sway 0.160 / 0.228 (labels hidden) | kick 0.42 / 0.43, same muzzle and pattern | Low sway better in both |
| **CI-19 matched, 759 / 579 RPM** | same sway, both suppressed, kick 0.94 / 0.89, climb after recovery 7.1 / 7.9, shake 0.41 / 0.46; a tie without the fade (36.5 / 36.4) | **579 clearly better in both** |

## Findings

- **Kick up to about 0.6 is tolerable** on a gun with little sideways kick (QCQ171, 763 RPM). Going lower showed no benefit there, but sway was not matched in that test. The CI-19's wobble is mostly sideways random kick (0.64, against 0.26 on the G3 and 0.19 or less on those QCQ171 builds), so the limit may be lower for such guns.
- **More time between shots lowers felt kick.** The matched CI-19 pair is the evidence; the rule for each outcome was written down before the test. It is now [in the score](../optimization/recoil_generator.md#kick-fade-2026-12-25).
- **Sway matters and is not in the score.** Breathing sway can be limited or prioritised in Custom. The first CI-19 pair and the G3's 410 RPM build also swayed less (14% and 28%), so those two results are partly sway.
- **Muzzle flash** may matter for tracking (both suppressed QCQ171 builds came first there). Seen after the fact, on four builds.

<a id="sway-ladder"></a>
## Sway ladder (2026-12-25)

QCQ171, Operations, four builds from an annealed match (Best found), letters shuffled; the user judged them before the key was opened. Same barrel, brake, VMX and 763 RPM. Spread across the four: 20-shot climb 6.54-6.61, sideways 0.960-0.971, ADS vertical shake 0.169-0.176, movement sway 0.625-0.627, ADS time 261-264 ms; each random and spring kick component within 0.0002. These are the planned values: C and D were [built differently](#sway-video); A's and B's Stability panels match the sheet. Still target at 40 m, moving at 20 m. Client version and place not recorded.

| Build | Breathing sway | Sway, as reported | Bounce while shooting (diagonal), as reported |
|---|---|---|---|
| A | 0.176° | barely any | bouncy |
| C | 0.250° planned, 0.301° as tested | slight, tolerable | more than A, less annoying than B |
| D | 0.340° | slightly more than C, unsure; tolerable: "not quite" | less than C |
| B | 0.450° | noticeable | slightly less than A, but annoying |

- **Sway order read correctly, blind, on all four** (1 in 24 by chance). The step from 0.25 to 0.34 was hard to tell.
- **Tolerable limit: 0.30°** (superseded: [0.36°](#sway-recheck)), the highest value rated tolerable (C as its [panel](#sway-video) shows it; the panel was read after the test, so this assumes the sliders had not moved since). 0.34° is "not quite" tolerable, 0.45° is noticeable and that build's annoyance is "possibly the sway". D and B were rated after the key was opened. A's and B's panels show the planned 0.18° and 0.45°. One gun, one tester.
- **Moving target:** sway is less bad; the user suspects that tracking movement hides it. Not rated per build.
- **Bounce is unexplained.** Every firing stat in the model matches, yet the user ranked C above A, A above B and C above D. The two low-sway builds are not the calmest. Hypotheses, untested: less sway makes the same kick easier to notice, the different stock, grip and foregrip models matter, or it is noise between tries.

<a id="sway-recheck"></a>
### Breathing sway recheck (2026-12-26)

QCQ171, one build: VMX Frameless Sight, Vanguard Newtype Grip, UR Spec Ops Tactical Stock, Dawn Angled Flashlight Grip; only the grip and stock weight sliders change. Aiming only. The user's Stability panels show the planned sway on all five; movement stability 0.74 × throughout. Letters shuffled, but the slider values hint at the order. Asked for a still target at 40 m; actual distance, place and client version not recorded.

| Setting | Grip / stock weight | Breathing sway | User's order (1 = most) | Rating |
|---|---|---|---|---|
| A | +30 / +30 | 0.40° | 1 | too much |
| E | +10 / +15 | 0.36° | 3 | good |
| C | -5 / 0 | 0.32° | 2 | tolerable |
| D | -20 / -20 | 0.28° | 5 | not given |
| B | -40 / -35 | 0.24° | 4 | not given |

- **0.30° was too strict:** 0.32° and 0.36° are both acceptable. The limit is 0.36°: 0.40° is too much.
- **Steps of 0.04° are at the edge of what is seen:** two neighbouring pairs came out swapped (B and D "hard to tell apart but not impossible").

<a id="movement-sway"></a>
### Movement sway on top of breathing (2026-12-26)

QCQ171, Operations. **Common:** VMX Frameless Sight, Newtype Vanguard Light Grip, Dawn Angled Flashlight Grip; planned breathing sway 0.355-0.364°, ADS movement speed 2.65-2.67 m/s. Letters shuffled. Asked to aim while strafing at 20 m, without firing. Panels, place and client version not recorded. Sliders: grip thickness, then the same weight on grip and stock.

| Build | Stock | Thickness / weights | Movement sway | User's order (1 = least wobble) | Rating |
|---|---|---|---|---|---|
| G | 416 Stable Stock | +10 / +15 | 0.68 × | 1 | not given |
| F | 416 Stable Stock | -10 / +15 | 0.80 × | 2 | borderline acceptable |
| H | Anchor Point Rail Stock | -10 / -10 | 0.93 × | 3 | not given |
| I | UR Spec Ops Tactical Stock | -10 / -30 | 1.08 × | 4 | not given |

- **The order is as planned on all four** (1 in 24 by chance).
- **Limit: 0.80 ×** with breathing at its own limit. Whether less breathing sway allows more is not tested.
- **Preview of the tiebreak** (8 guns, a coarse grid of limits, some solves open; `.scratch/move-sway/preview.mjs`): the fastest builds within 1 point of the best score stay at 0.27° and 0.68 × or less, so the limits act as a guard and rarely decide. The rule built from this uses 3% of felt recoil instead of a point ([Quick build](../optimization/category_rules.md#quick-build-2026-12-26)).

<a id="sway-video"></a>
### Builds C and D on video (2026-12-25)

Four 60 FPS clips, 1920x1080, firing range, aiming: about 20 s still, then magazines, and a strafing clip each. Prediction written before opening them. Tracked: two wall lamps (scene) and the sight housing. FOV and client version not recorded. Scripts and tracks: `.scratch/sway-ladder/`.

The last column is the prediction for the build sheet, and after correcting both builds' sliders (below).

| Measured | C | D | D/C | Predicted D/C, sheet → corrected |
|---|---|---|---|---|
| Breathing, scene, fitted size (horizontal / vertical) | 10.58 / 9.81 px | 12.00 / 11.17 px | 1.13 / 1.14 | 1.36 → 1.13 |
| Climb from 0.15 to 2.0 s, three pulls | 141.9 px (sd 2.6) | 150.8 px (sd 2.2) | 1.06 | 1.00 → 1.06 |
| Sight movement per video frame while firing, median | 6.12 px (sd 0.07) | 5.86 px (sd 0.19) | 0.96 | 1.00 → 1.05 (kick) |
| Fast sight movement while firing, sideways / vertical sd | 3.70 / 4.06 px | 3.60 / 4.42 px | 0.97 / 1.09 | 1.00 → 1.05 (kick) |
| Strafing speed of the scene, median | 78 px/s | 93 px/s | 1.19 | 1.13 → 1.22 |
| Sight sway while strafing, sideways / vertical sd | 8.82 / 2.46 px | 8.80 / 2.88 px | 1.00 / 1.17 | 1.00 → 1.27 |

- **The sway curve is confirmed.** `gunsway_Idle_11` on its 19 s cycle explains 99% of the scene's idle motion in both clips; its third axis is horizontal, its first vertical.
- **C was not built as listed.** Its Stability panel shows 0.3° sway and 0.49× movement stability, where the sheet gives 0.25° and 0.63×; D's 0.34° and 0.63× match. B's rear-grip sliders (weight 30, thickness 18.8; same grip) left on C give 0.301° and 0.495×. The user confirmed that C was miscalibrated; the exact slider values are inferred from the panel.
- **D was not built as listed either** (reported by the user): stock position 4, not 3, and barrel weight -36, not +36. In the model that gives kick 0.353 (sheet 0.336, C 0.336), ADS time 267 ms and ADS movement speed 3.03 m/s (sheet 2.82); sway, movement sway, shake and climb do not change. So kick was not matched between C and D: D has 5% more.
- **The sway stat is confirmed.** With that C, sway predicts 1.129 (measured 1.134 and 1.139) and climb 1.063 (measured 1.063). Scene sway per stat degree is the same in both clips: 35.1 and 35.3 px horizontally, 32.6 and 32.8 vertically.
- **C is not measurably bouncier than D.** The sight's movement while firing differs by 4% (C more) per frame and 3 to 9% in spread, against the clear difference reported by feel. Frame-to-frame tracking under muzzle flash is the weakest measurement here.
- **Climb:** breathing adds up to about 7 px to a pull, near the 9 px difference, on three pulls, so the close match is partly luck.
- **Strafing** is one clip each, with speed and direction not controlled. Vertical sway rose 1.17 against 1.27 predicted, sideways not at all: the movement stat is not confirmed.
- **The panel leaves out part shake factors.** *Sight Stability While Firing* reads 0.48× on A and C, which carry no shake part (model 0.475). It reads 0.65× on D (CR Prism Hand Stop) and 0.82× on B (hand stop and Cardinal Stable Stock), where the model says 0.494 and 0.477. Dividing by 0.76 per such part gives 0.65 and 0.825. The game does apply the vertical one when firing ([hand stop test](#hand-stop-video)).

<a id="hand-stop-video"></a>
### CR Prism Hand Stop on video (2026-12-25)

Build D as tested (barrel weight -36, stock position 4), with and without the hand stop; five full magazines each, 60 FPS, mouse still, prediction written first. Per pull, 0.15 to 1.9 s after the first shot. "Fast" is what is left after removing motion slower than about a quarter second. Client version not recorded.

| Off / on | Measured (95% range over pulls) | Predicted if applied | If not applied |
|---|---|---|---|
| Camera, vertical, fast | **1.22** (1.17-1.27) | up to 1.32 | about 1.04 |
| Camera, horizontal, fast | 1.07 (1.02-1.12) | up to 1.32 | about 1.04 |
| Climb | 1.02 (0.99-1.06) | 1.04 | 1.04 |
| Sight housing (kick), vertical, fast | 1.07 (1.02-1.14) | 1.14 | 1.00 |
| Sight housing (kick), horizontal, fast | 0.95 (0.85-1.06) | 1.14 | 1.00 |

- **The vertical shake factor works in game.** All five pulls without the part shake more than all five with it (p = 0.004), for every filter tried (ratio 1.16 to 1.22). The camera's fast motion also holds the climb's per-shot steps, which grow only 4%, so a ratio below 1.32 is expected. The score's shake factor stays; the Stability panel just does not show it.
- **Horizontal shake: undecided.** The fast horizontal motion mixes in the recoil pattern, and the ratio is close to what that alone gives.
- **Kick factor (0.88): not confirmed.** Vertical housing motion rose about half the predicted amount, horizontal not at all. Kick is random per shot, a frame is 17 ms, and muzzle flash covers the sight, so this method may be too coarse for 14%.

<a id="red-dot-kick"></a>
### The red dot follows the kick stat (2026-12-25, supersedes the two sections below)

The sections below tracked the sight **housing**. The **red dot**, what the player aims with, was tracked afterwards in full magazines, full auto, mouse still, 60 FPS, from 0.45 s after the first shot. QCQ171 pair as below (6 and 5 magazines). CI-19 pair: Silent Suppressor, 614 RPM, default sliders, climb and shake matched (5 magazines each). The CI-19 Stability panels were not supplied; weapon icons and camera climb fit. Predictions were fixed before recording. Scripts: `.scratch/sway-ladder/` (`dot.py`, `dotspray.py`, `formula.py`).

| High / low kick build | QCQ171 | CI-19 |
|---|---|---|
| **Predicted from the kick stat** | **1.32** | **1.45** |
| Dot wobble, vertical | 1.30 (1.26-1.35) | 1.48 (1.44-1.54) |
| Dot wobble, sideways | 1.27 (1.14-1.42) | 1.48 (1.34-1.64) |
| Dot steady push, vertical | 1.30 (1.26-1.35) | 1.33 (1.21-1.44) |
| Housing wobble, vertical | 1.14 (1.09-1.19) | 1.20 (1.09-1.30) |
| Housing wobble, sideways | 0.97 (0.91-1.03) | 1.06 (0.99-1.13) |

- **Part kick factors work in game at full size**, on both axes and two guns. The QCQ171 pair differs in kick by one part, so the Vanguard Newtype Grip's 0.76 is confirmed directly.
- **The fixed firing animation mostly shakes the housing.** That is why the housing follows the stat so weakly. Whether housing bounce bothers players is not tested.
- **The formula holds up fairly well across guns.** Total dot wobble (standard deviation) per unit of our kick (random width + drift + spring) is 3.8-3.9 px vertically and 2.7-3.1 px sideways, on all four builds. Spring alone, random alone and dfttk's weights fit worse (largest over smallest 5.9, 2.4 and 2.0, ours 1.45).
- **Possible refinement:** a unit of vertical kick moves the dot about 1.3 × as much as a sideways one; the score weighs them equally. Found after the fact, on two guns.
- **Not in the score:** the steady downward push of the dot in a spray (7.5 to 10 px on the QCQ171, 2.8 to 3.8 on the CI-19). It scales with kick too, so it matters between guns more than between builds.

<a id="kick-pair-video"></a>
### Rear grip kick pair on video (2026-12-25)

QCQ171, Operations, default sliders. A has the Vanguard Newtype Grip (kick 0.76), B the default rear grip and two KC Hound panels that match the camera shake. Predicted B/A 1.32. Single taps about a second apart, 60 FPS, no visible flash, both Stability panels fit the builds. A was recorded twice: the first clip's camera path (6.5 px up, none sideways) looks like the client's single-shot row, so the user repeated it in full auto. Scripts: `.scratch/sway-ladder/` (`kickpair.mjs`, `taps3.py`, `flips2.py`).

| Per tap, full auto | A (29 taps) | B (29 taps) | B/A (95% range) | Predicted |
|---|---|---|---|---|
| Camera rise | 16.7 px | 16.5 px | 0.99 (0.97-1.00) | 1.00 |
| Camera sideways | 10.2 px | 10.2 px | 1.00 (0.97-1.02) | 1.00 |
| Sight housing, peak drop, all taps | 23.1 px | 23.0 px | 1.00 (0.89-1.12) | 1.32 |
| Same, large taps (16 and 11) | 27.0 px | 29.7 px | 1.10 (1.05-1.15) | 1.32 |
| Same, small taps (13 and 18) | 18.3 px | 18.9 px | 1.03 (0.95-1.13) | 1.32 |

- **The visible drop does not follow the kick stat.** With large and small taps weighted equally it rises about 7%, not 32%. The camera matches, so the comparison is fair.
- **Main reason: a fixed firing animation**, which our kick ignores ([fit](#fixed-firing-animation)). No field that scales it with parts was found.
- **Each tap is large or small, and swings left or right**, in irregular order. Left or right comes from which fixed animation plays. Large or small is unexplained: the three animations share one vertical curve, and the large-small gap grows with the kick stat (1.23, 1.06-1.46, 0.12-0.23 s after the shot; 1.54 in the first 0.1 s; found after looking, depends on the window).
- **Fire mode does not visibly change kick:** A full auto over A single, peak drop 1.02 (0.91-1.15).

<a id="fixed-firing-animation"></a>
### Fixed firing animation against the kick formula (2026-12-25)

Client curves for the QCQ171 (`WeaponFiringAnimTable` row 51 `AdditiveAnim`, exported with `dfx`), fitted to the 79 taps above. Scripts: `.scratch/sway-ladder/` (`fixedfit.py`, `vfit.py`, `rowcheck.py`).

- **Time unit:** one curve unit is one shot interval (0.079 s) on this gun. Of eight units tried, 0.05 to 0.15 s, that one fits best.
- **Sideways:** the fixed yaw curve alone explains about 86% of the movement, at the same size on both builds (B/A 0.97). Tracks 1 and 3 swing one way, 2 the other.
- **Vertical:** the fixed pitch and backward curves, fitted freely, explain 83%. That is an upper limit, since kick has a similar shape.
- **Kick's share of the visible vertical drop on a tap: about 20%** (8-31%) on build A, if the grip's 0.76 applies in full (assumed, not measured).
- **Taps overstate the fixed part:** `OverrideScaleArray` runs 1.8, 1.6, 1.4, 1.3, 1.0 for this gun's pitch, read as per-shot scales (inferred). From the fifth shot of a burst the animation would be about half as large. Not measured.

How the [kick score](../optimization/recoil_generator.md#kick-score-2026-12-07) differs from this and from dfttk's motion model (`impact-model-6`, read 2026-12-25; its constants are dfttk's own fit, not client data):

| Part of the motion | Our kick | dfttk / client |
|---|---|---|
| Fixed animation | left out | in 66 firing rows, not in dfttk's model either |
| Random pitch, QCQ171 stock | full width: 0.20 | 2.5 × distance from centre: up to 0.25 |
| Vertical spring, QCQ171 stock | mean size: 0.35 | 0.7 × size at its peak: 0.25; about 6% left at the next shot |
| Kick translation (`GunKickTrans`), scaled by random kick | left out | in 47 of the 66 rows; up to about 0.43 here in sustained fire |
| Down spring (`SpringKickDown`) | left out | in all 66 rows; dfttk ignores it too, role unknown |

These differences did not matter for the red dot: [our formula fits its measured movement better than dfttk's weights](#red-dot-kick). The fixed share above is of the housing's movement only.

## How fast kick fades

CI-19 at 579 RPM, 12 single shots about a second apart and a 23-shot burst, 60 FPS, no mouse input. The drop of the sight's base on screen, median of the 7 cleanly tracked taps, as a share of its peak: 0.63 at 83 ms, 0.45 at 100, 0.29 at 133, 0.12 at 167, 0 at 184 (single taps reach 10% between 150 and 234 ms). Times start at the last still frame, so they can be up to 17 ms long. In the burst the sight is still about 70% down before each shot. Vertical only, one gun.

So kick has gone at about 325 RPM on the CI-19; no full-auto build tried reaches that.

The client gives each part of the kick a return curve with a length (`CurveBlendOut...LifeSpan` in `WeaponFiringAnimTable`): 0.2-2 s, on the CI-19 0.45 s sideways and 0.6 s vertical. The curves' shapes are not in our export. dfttk uses exp(-3t / length).
