# Simulated test player (2027-01-02)

**Latest: [the tool](#tool), a second opinion that says which pairs still need a play test.** The sections are in the order things were found; later ones correct earlier ones.

**First verdict: not a better judge than today's score.** The best measure gets 9 to 12 of 38 firm pairs wrong, the score 5. But one measure, how far the hand has to move, hardly depends on the assumed player, which was the reason a simulated pull was [rejected on 2026-12-25](2026-12-25-community-recoil-research.md).

**Method.** Each build of `data/play_tests.json` fires 20 shots: recoil pattern with its random range and recovery, random and spring kick, camera shake. [ABCurves](https://github.com/optima-manent/ABCurves)' Continuous Planner (MIT, commit e197441) holds the sight on the target: its target is the opposite of the recoil, seen at 144 Hz. Nothing was fitted to the pairs. Both builds of a pair get the same random draws. Eight planner players: as trained; the recoil looking half or twice as large; 60 ms later; half or 90% of the climb pulled from memory; a target moving at 5 units/s, with and without memory. For contrast, a plain delayed controller (250 ms).

After a jump of 1 to 8° the planner starts to move in 75 to 145 ms (median of 20 draws). Its reaction comes from recorded people, so it is not a number we choose.

| Measure | Wrong of 38, the 8 players | Players preferring the same build, median of all pairs of players | Same player, other half of the draws |
|---|---|---|---|
| Today's score | 5 | | |
| Shots over 0.5 units off (32 draws) | 10 to 16 | 64% | 76 to 95% |
| Mean distance of the shots (32 draws) | 8 to 15 | 71% | 82 to 95% |
| Visible distance, shake included (24 draws) | 9 to 14 | 82% | 74 to 97% |
| Hand travel per second (24 draws) | 9 to 12 | 95% | 89 to 100% |

The player medians include the plain controllers (and only the first two rows its 150 and 350 ms versions), so the first two rows are not directly comparable with the last two.

- **Gate 1, the ranking holds across players:** yes for hand travel (the plain controller agrees with the base player on 97%). For shots on target it holds between planner players about as well as the noise allows, not for the plain controller (50 to 66%).
- **Gate 2, beats the score:** no, for every measure. Hand travel is right on 77 to 84% (mean over 18 guns), the score on 89%.
- **The comparison favours the score,** whose weights were chosen with many of these pairs. Only new play tests compare the two fairly.
- **Where hand travel fails:** averaged over the players, 10 wrong, 6 of them K437 pairs. It gets the AK-12 Daybreak pair right, which the score misses.
- **Four measures were tried on the same pairs;** the last two were chosen after the first two failed. Trying more would fit the 38 pairs, not the player.

**Assumed, not measured:** 1 chart unit is about 1° on screen; a shot's push is linear over its ease time; kick and shake fade as exp(-5t/fade), shake over 0.15 s with a random sign; shake moves the view and not the bullets; breathing sway and muzzle flash are left out.

## The user's own control, recorded (2027-01-02)

A local practice page (the game's FOV 103, the VMX's 1.25x, CS2-equal mouse speed) played the builds' bursts and recorded the mouse: 60 sprays at a still target, 18 at a moving one, 16 target jumps.

- **Down: from memory.** The pull starts about 60 ms after the first shot and cancels 97 to 102% of the average climb, 16 to 72 ms late. A straight line fits it (R² 0.99), slightly slower towards the end.
- **Left/right: 51 to 87%** of the average drift, on K416 and K437 with no lag, so partly from memory too.
- **Reaction:** 230 ms to a jump (median). Within a spray, 240 to 280 ms after an error the hand answers it at about 1 per second up/down (correlation 0.13 to 0.14), and hardly left/right (0.01 to 0.06).
- **Own spread** between sprays of the same build: about 0.19 units up, 0.10 sideways.

**This player judges worse than the score too:** 12 of 38 wrong by shots over 0.5 units off, 14 by mean distance (200 draws; varied shares, lags and corrections: 9 to 18, without the hand's own spread up to 26). Its pull is the average path smoothed over 150 ms, which halves the error against the recorded pull (0.07 units, 0.15 with steps). It is steadier than the user: 0.23 to 0.27 units where the recording has 0.23 to 0.35, worst on the K416 and K437 A. A replay beside the user's own sprays, 2x zoom and 40 m: `.scratch/sim-player/watch.html` (`node watch.mjs prepare`, `watch.py`, `node watch.mjs page`).

**Refitted to the user's 2x, 40 m run** (same day; 60 still sprays, the one such run saved; moving targets dropped, the user finds them unlike the game). The hand cancels 100% of the average climb 50 ms late and 75% of the average drift, smoothed over 200 and 400 ms, with its own random spread (0.14 units up, 0.11 sideways). No correction by reaction improves the fit, and leaving any one gun out picks the same spread. From the user's real starting points it misses by 0.26 units on average, as the user does (0.257), but it evens out the guns: K416 0.27 against 0.31, K437 0.26 against 0.22. The user starts about 0.14 units above the chest; at the user's request the player starts on its middle, and so misses by only 0.17. Its verdicts are no better: 15 of 38 wrong by shots over 0.5 units off, 14 by mean distance (12 to 21 with varied settings). Scripts: `fit3.py`, `fit4.py`, `start.py`.

**Closer shots need not mean the better build:** in the K437 pair "less wobble more shake/Balanced", the user hit closer with the build judged much worse in game (0.24 against 0.30 units, 8 sprays each, p = 0.08, so possibly chance).

The page has no gun model or muzzle flash, and its zoom scaling assumes the 1.33 setting is measured on the screen's height.

**After the AR-57's kick was corrected** (same day, [why](../mechanics/game_client_weapon_mechanics.md#shared-kick-row-70-2027-01-02)): the score gets 6 of 38 wrong, hand travel 9 to 12 (10 averaged over the planner players), the recorded player 15 and 14. "AR-57 old/new score" is now right by hand travel and wrong by the score.

**Next: two blind pairs, predicted 2027-01-02 before play.** Detonation, VMX, sliders at default, both builds unsuppressed, same fire rate. Every simulated player disagrees with the score on both:

| Pair | Score prefers | Hand travel prefers |
|---|---|---|
| AR-57, D-2 Rear Grip, Practical Tactical Stock, Dawn grip, Sandstorm compensator (1) against M7 Stable Rear Grip, Cardinal stock, CR Prism, FFC Double Port brake (2) | 2, by 4% | 1, by 39% (13 to 66%) |
| M4A1, Raid Short barrel, Sandstorm compensator, Resonant MK III (1) against Carbon Fiber barrel, Bastion compensator, VFG Knight, Heavy Tower Grip (2) | 2, by 3% | 1, by 28% (15 to 48%) |

Both won by hand travel: count climb more in the score and check it on all played pairs. Both won by the score: close the item. Split or "the same": two more pairs. Build 1 climbs less and kicks (AR-57) or drifts sideways (M4A1) more. The user gets the builds as X and Y; the key is in `.scratch/sim-player/blind-key.json`.

**Played 2027-01-02:** AR-57 the same: easy for the first 20 shots, then both sway widely sideways. M4A1: both hard to hold, mostly for muzzle flash, but build 2 (the score's pick) settles after a spray or two. So hand travel won neither, though it expected 39% and 28%. One tie, and flash clouds the other: two more pairs, by the rule above.

**Second blind round, predicted before play.** Same setup, and the same barrel and suppressor within each pair (`find_test_pair.mjs --same-flash`):

| Pair | Score prefers | Hand travel prefers |
|---|---|---|
| AK-12, Practical Tactical Stock, Resonant MK III (1) against Heavy Tower Grip, Secret Order Bevel (2) | 2, by 8% | 1, by 30% (17 to 39%) |
| M7, Heavy Tower Grip, Resonant Ergonomic (1) against 416 Practical Rear Grip, Cardinal stock, CR Prism (2) | 2, by 6% | 1, by 20% (13 to 28%) |

Hand travel must win both to stay open; otherwise close the item and keep the score. Key: `.scratch/sim-player/blind-key-2.json`.

**Played 2027-01-02, closed.** AK-12: 1, hand travel's pick. M7: 2, the score's. Over the four blind pairs hand travel won one and lost two, with one tie where it expected 39%; the score won two and lost one. By the rule above hand travel gets no place in the score. What stays is the AK-12: 36% less climb beat 40% less sideways recoil, against the score's 8%; the M4A1 trade went the other way, clouded by muzzle flash.

<a id="kick-shape"></a>**The kick here had the wrong shape (found by the user, 2027-01-02).** The same AK-12 and M7 pairs on the practice page (blind, each twice, 12 sprays a build, 2x, 40 m): AK-12 as in the game, 1 slightly then clearly; M7 the other way, 1 clearly both times, 2 in the game. The user hit closer with 1 on both (0.31 against 0.40 units, 0.29 against 0.42). The user saw why: our kicks jump at once.

- **Client:** `RandomKick` eases in (`KickEaseType` EaseOutQuad), then returns by `CurveBlendOut`. `SpringKick`'s curve starts at 0 and peaks about 0.12 s after the shot at a part of `AbsRange`: 0.14 on the AK-12 and M4A1, 0.40 on the M7. The simulation put the full size up at once, fading as exp(-5t/life).
- **Recordings** (single shots of today's M4A1, AR-57 and Thompson clips, 15 each, 25.5 px per unit): the dot dips by 0.08 to 0.09 units 50 to 150 ms after the shot. The old model has it 0.1 to 0.3 above rest. The curve fits in shape (correlation 0.75 to 0.91) and size (0.6 to 0.9 of it) once it points down. In the first 30 ms the flash may hide a faster jump. The dip is nearly the same on the three guns, so the fixed animation may cause part of it.
- **So every simulated result above used too much upward kick**, hand travel's verdicts included. The practice page now plays the curves; the simulation does not yet. Left out: the fixed path (`GunKickTrans`), the fixed animation, muzzle flash. The 30 ms ease-in is assumed.
- **Played again with the curves (same day, same design): the kick does not explain the M7.** M7: 1 again (slightly, clearly), against 2 in the game. AK-12: 1 clearly, then 2 clearly. Misses hardly changed (AK-12 0.29 against 0.38, M7 0.31 against 0.40) and are mostly up and down, so on the page the climb decides. Open: whether the page's climb costs more than the game's. One known difference: the page is at 2x, the game test used the VMX (1.25x); by the assumed sensitivity rule the same climb takes about 1.5 times the mouse movement at 2x. The game verdict on the M7 is a single one.

<a id="view-scale"></a>**The climb was drawn on the wrong screen scale (2027-01-02).** Clips: the user's M7 builds X and Y (the blind pair), Detonation, VMX (1.25x), 1080p60; each 10 single shots, 4 or 5 free sprays, 4 controlled ones, 16 shots a spray.

- **Method:** scene points (SIFT, 90 to 335 a frame) matched between the frame before shot 1 and after shots 5, 10 and 15 (on the December clips shot 5, 10 and the last but one), solved for pitch, yaw, roll, zoom and focal length. Fit error about 0.5 px.
- **One chart unit is one degree.** M7 after 15 shots: X 7.2 and 7.3 degrees, Y 9.6 and 10.0; the data gives 7.4 and 9.9. The recoil data is right.
- **The picture's scale is not fixed.** Focal length 1,205 px in these clips, about 1,445 px in three December ones, so 21 and 25 px per unit at the screen centre. The December 26.2 px per unit holds for that view only. `FPPViewRange` is 103 now; what it was in December, and the exact rule from it to the aimed view, are not known.
- **The practice page used 1.57 degrees per unit**, about 1.6 times the real climb and sideways drift, at 2x. Its comparisons of climb against kick or drift before this are not valid, nor is the user's control fitted on it (pull share and lag are ratios and times; the spread is in page units). The planner simulation (hand travel) already assumed 1 degree per unit: its scale was right, only its kick was wrong.
- **The dot in sprays** sits about 0.33 kick units above rest (climb excluded) on both builds. Single shots jump 0.3 to 0.4 up within 35 ms, then dip 0.09. Adding single shots up, or restarting at each shot, does not reproduce a spray (correlation 0.6 up, about 0.1 sideways), so the kick model is still incomplete.
- **The user's own control** (controlled minus free sprays): pulls down all of the climb, 70 to 80 ms late. Around each spray's own mean aim, X is steadier than Y (0.25 against 0.30 tracker units, 4 sprays each), though the user picked Y in the blind test.
- **Played on the replayed sprays (same day, M7, four comparisons, 48 sprays):** 1 slightly, four times out of four; mean miss 0.45 degrees against 0.60. Still 2 in the game's single verdict.
- **That replay had a false sideways jerk** (noticed by the user). The camera tilts 1 to 2 degrees back and forth after each shot; the tracker, fed by two areas above the centre, read the tilt as about 10 px right, then left. Solved apart, the first shot turns the camera 1 to 3 px right. Both builds had the jerk. The page now plays turn and tilt separately.
- **The dot's real jump** after a single shot: 6 px up in the first frame, 9 to 10 up and 3 to 5 right within 50 ms. In free sprays it sits 8 px up and 4 right on average (82 to 91% of the time up and right of rest).
- **Played with the true turn and tilt (two comparisons, 24 sprays):** the jolt "looks about right" (user). 1 slightly, both times; mean miss 0.47 degrees against 0.62 (p 0.001). So with the false jerk gone the page still says 1. Next: repeat the pair in the game, three rounds, before trusting its single verdict for 2.

<a id="m7-repeat"></a>**The M7 repeated in the game (2027-01-02): mostly 1.** Three rounds asked for (Detonation, VMX, still target at about 25 m, order X Y, Y X, X Y), builds known, so not blind. It replaces the single blind verdict for 2 in `data/play_tests.json` and agrees with the page. The score still prefers 2 by 6%, now a known miss. Clips of 3 and 4 sprays do not separate the builds: spread around each spray's own mean 0.27 and 0.26 degrees.

- **Blind pairs, recounted:** hand travel right on the AK-12 and M7, the score on the M4A1, AR-57 the same. The closing rule above (hand travel must win both of round two) would now keep it open, with the M7 no longer blind.
- **All 41 firm pairs, 16 draws, 6 players** (as trained, twice as large, 60 ms late, half and 90% from memory, plain controller): score 8 wrong; hand travel 11 (10 to 13 by player) with the client's kick curves, 11 (10 to 14) with the old kick; mean distance 10 (10 to 16) against 12 (10 to 16). So the kick's shape changes little, and hand travel still judges worse than the score overall. Six of its 11 misses are K437 pairs.
- **Lead:** on the AK-12 and M7 the user took 25 to 36% less climb over less kick or drift, against the score; on the M4A1, with much muzzle flash, the reverse. The score may count climb too little on such trades.

Local: `.scratch/sim-player/` (`extract.mjs <export>/data`, then `venv/Scripts/python simulate2.py 24`, about 80 s).

<a id="second-opinion"></a>
## Reliable enough to skip play tests? (2027-01-02)

**Not as a judge, usable as a second opinion.** The goal (user): cut play testing as far as possible; the user stays the final pass.

- **The player:** the user's in-game control on the M7 clips: cancels 100% of the mean climb 80 ms late (150 ms smoothing) and 70% of the sideways drift 120 ms late (the two builds fit 30 and 85%, the page 75 to 80%); own wobble 0.18 degrees up and 0.17 sideways per spray, 0.12 within it. Client kick curves. 300 sprays a build.
- **Aims like the user in ranking, not in size:** M7 miss 0.32 and 0.42 degrees, the user 0.47 and 0.62 on the corrected page: the same ratio (1.31 and 1.32), a third too small. In the game the spread was 0.27 and 0.26, simulated 0.21 and 0.23.
- **Alone it is worse than the score:** 14 of 41 firm pairs wrong by mean miss, the score 8. Hand travel 11.
- **As a second opinion,** on the 21 pairs the score has 2 to 10% apart: it agrees with the score on 10 (score wrong in 1) and disagrees on 11 (score wrong in 5).
- **Over 10% apart** the score is right on 7 of 7.
- **The rule:** skip the play test when the score's gap is under 2% (a tie), over 10%, or the simulated player agrees. On these pairs that leaves 11 tests of 41 and lets one real miss through (K437 "less wobble more shake").
- **Holds for other settings:** seven variants (drift share 0.3 and 0.9, pull 90 and 105%, 40 to 140 ms late, the page's fit) leave 7 to 12 tests, with 1 or 2 wrong among 9 to 14 skipped by agreement.
- **Weak points:** the split could be luck (chance 0.09, 0.01 to 0.37 by variant); miss was one of seven measures looked at; the score's weights were chosen with many of these pairs; the control comes from one gun. Muzzle flash, gun model and sway are not simulated.
- **To confirm:** settings frozen as above. Apply the rule to new pairs and have the user play a sample of the skipped ones too.

Scripts: `.scratch/sim-player/reliable.py`, `robust.py`, `control.py`.

<a id="tool"></a>
## Tilt and kick corrected, and a tool (2027-01-02)

`node tools/simulated_player.mjs` ([rule and limits in its header](../../tools/simulated_player.mjs)) replaces the scripts above. It needs neither ABCurves nor Python.

**The camera does not follow the shake stat.**

- **Tilt:** every gun measured rolls the view by 0.35 to 0.7 degrees (standard deviation within a spray; 16 December clips, 20 single M7 shots). Single M7 shots roll about -1, then +1.2 degrees within 70 ms and are over in 150 ms.
- **Same on both SR-3M builds:** shake stat x1.08 and x0.62 give the same tilt (0.36 to 0.39 degrees) and the same fast turning (0.044 and 0.044 degrees sideways, 0.044 and 0.041 up; 5 sprays each).
- **Nothing left over on the M7:** with the recoil data taken out of 9 free sprays, 0.03 to 0.05 degrees remain within a shot. The stat would be 0.09 to 0.23.
- **Slow shake is not ruled out:** between equal SR-3M sprays the path varies by 0.11 and 0.09 degrees (x1.08) against 0.08 and 0.08 (x0.62), from 2 free sprays each.
- **Two sets of shake data:** the client's recoil rows hold random amplitudes, which our packs and the score use, and a second set with curves (`RecoilShakePitchWithCurve`), switched on by `bUseManualCurveEffect` in 138 of 206 rows. The M7's curve set is about a third of the other in pitch. Which one the game plays is not proven, and the clips show neither clearly.
- **In the simulation:** shake is left out. It never moved the bullets there.

**The kick lacked a steady lift.** In M7 sprays the dot sits 0.33 and 0.34 kick units above rest; the client curves alone put it 0.25 and 0.21 below. The gap, 0.57, is the same on both builds. With the whole gap added the simulated player misses by more than the user does, so 0.3 is used, which gives 0.52 and 0.67 degrees against the user's 0.47 and 0.62. What causes the lift is not known; candidates are `GunKickTrans`, `AdditiveAnim` and `FixedOffset`.

**Results on the 41 pairs with a winner** (300 sprays a build):

| | Before | Now |
|---|---|---|
| Simulated player alone, wrong (score: 8) | 14 | 11 |
| Right on the score's 8 misses | 5 | 6 |
| Both agree, score 2 to 10% apart: skipped / score wrong | 10 / 1 | 12 / 1 |
| Left to play / score wrong | 11 / 5 | 9 / 5 |

Another 13 pairs are skipped as ties (score wrong in 2) and 7 as clear (none wrong).

**Score and player combined: promising, not proven.** log(score ratio) + w x log(miss ratio), w chosen on the other guns, gets 6 wrong instead of 8. But it depends on the player's settings: 5 to 6 wrong in five of eleven variants (lift 0.3 to 0.57, slower hand), 8 to 12 in the other six (lift 0 and 0.15, other shares, faster hand). The skip rule holds in all eleven: 8 to 11 pairs left to play, 0 to 2 wrong among those skipped by agreement.

**Lead on the score: shake counts too much.** Lowering its weight from 25% to 5% (pattern and kick scaled up) gives 6 wrong instead of 8: it fixes four pairs (K416 6x/7x, AR-57 old/new, two K437) and breaks two (K437 climb/sideways, MDR limit). At 0% it breaks "M4A1 shake" and a Vityaz pair, so some of what the stat stands for is felt. The user asked for less shake on 2026-12-30 (85/5/10). Not changed here.

**Weak points:** control and lift come from one gun, the lift was set on one of the 41 pairs, and kick units are counted as degrees.

Local: `.scratch/sim-player/` (`shakereal.py`, `shakefit.py`, `tiltclip.py`, `kicklift.py`, `combine.mjs`, `robust2.mjs`).
