# Simulated test player (2027-01-02)

**Latest: [closed after a blind repeat](#blind-repeat): the ratings it had to match do not repeat.** Before that: [the tool](#tool), a second opinion on which pairs need a play test. The sections are in the order things were found; later ones correct earlier ones.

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

`node tools/archive/simulated_player.mjs` (archived 2027-01-02, [rule and limits in its header](../../tools/archive/simulated_player.mjs)) replaces the scripts above. It needs neither ABCurves nor Python.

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

<a id="five-guns"></a>
## Rated on five other guns (2027-01-02)

The practice page now plays the tool's own recoil, kick curves and lift, plus the measured tilt. The user played five pairs once (order and letters shuffled, 6 sprays of 20 shots a build, 1.25x, 25 m). Predictions were saved first.

| Pair | User's miss A / B | Chance | Player's miss A / B | Page verdict | Game verdict |
|---|---|---|---|---|---|
| M4A1 blind climb/sideways | 0.44 / 0.53 | 0.38 | 0.80 / 0.94 | A slightly | B |
| K416 6x/7x | 0.25 / 0.42 | 0.005 | 0.63 / 0.75 | the same | B |
| K437 less wobble more shake | 0.42 / 0.34 | 0.008 | 0.66 / 0.64 | B slightly | A |
| AKM uneven barrel | 0.44 / 0.80 | 0.001 | 0.59 / 0.68 | A clearly | A |
| CI-19 matched | 0.52 / 0.48 | 0.44 | 0.77 / 0.64 | B clearly | B |

- **It predicts the user on the page:** the same build as the user's aim on 5 of 5 (3 of them beyond chance) and as all 4 verdicts that were not "the same".
- **Not the size:** the user misses by 0.25 to 0.53 where it misses by 0.6 to 0.94. Only the AKM's uneven barrel is the other way (0.80 against 0.68): its hand knows the jump beforehand, the user's does not.
- **The page is not the game:** the M4A1 and K437 verdicts are the reverse of the game's, the K416 a tie. So the misses against the game come from what the simulation leaves out, more than from its model of the hand.

**CI-19 checked against clips** (user: its sway is "much more violent" than in the game). 25 December, 21.26.36 and 21.29.20: two builds (`.scratch/sway-ladder/ci19pair-13130000169.json`, A and B), 614 RPM, mouse still, 4 usable sprays each.

- **Camera right:** climb 1.00 and drift 0.90 to 0.95 of the page's size, rest 0.06 to 0.07 degrees. Focal length 1,205 px fits here too (0.44 px). Tilt 0.43 and 0.49 degrees, page 0.50.
- **Dot wrong:** sideways wobble 1.5 times too large on the page (0.040 against 0.027 and 0.059 against 0.038 degrees), vertical wobble about a quarter of the game's, steady height 0.30 against 0.14 and 0.18. So the lift of 0.3 from the M7 does not hold on the CI-19.
- **Small in the rating:** sideways kick x0.67 leaves 11 of 41 wrong, lift 0.15 gives 13. The tool is unchanged.
- **AKM (Performance Barrel Combo), [checked since](#akm-clips): the jump is real.** The data has it climb 1.0 degree a shot over shots 5 to 7, then drop at shot 10; on the page the aim rose 1.4 to 2.1 degrees over the target in 6 of 6 sprays. The user remembers fewer jumps in the game, but called that barrel "pull down then jolts up quickly" in December.

Local: `five.mjs`, `five-rate.mjs`, `five-look.mjs`, `ci19solve.py`, `ci19compare.py`, `ci19tilt.py`, `five-variant.mjs` in `.scratch/sim-player/`.

<a id="akm-clips"></a>
## AKM clips, 30 shots (2027-01-02)

The user sprays all 30 bullets and judges how often control is lost, mostly in the last 10. Clips 11.23.44, 11.26.50 and 11.27.26 (VMX, 60 FPS, builds from Garena codes with sliders; `.scratch/sim-player/blind-builds-akm.json`). AKM 1, Performance Barrel Combo: 6 free, 4 controlled sprays. AKM 2, Beaver Long Barrel Combo: 5 free, 6 controlled.

- **AKM 1's jump is real:** the camera follows the data, climb x1.02, drift x1.08.
- **AKM 2 recoils more than the data says:** climb x1.24, drift x1.48 (spread between sprays 0.2 degrees on 14). With every slider at default the model gives x1.19 and x1.44, the closest of the changes tried; AKM 1 cannot tell (x1.04 and x1.05 without sliders). The sliders were set (user, read in the game: rear grip 50 and 1.2, stock 50 and -2 notches, foregrip +20 and -20, barrel +25 and -0.8). Sliders do work on the Gunsmith panel and in a raid ([M4A1 panel, AKM](../mechanics/game_client_weapon_mechanics.md#akm-limit-check-2026-12-22)); these clips are from the firing range. Every earlier range clip with a known build has default sliders or is a controlled spray.
- **Same build, sliders at default (clip 11.41.57, 5 free sprays): less recoil, not more.** Climb 0.900 (± 0.009) and drift 0.82 (± 0.06) of the clip with sliders; the data says 1.19 and 1.44. Same operator, ammunition icon, sight and place; no held breath during the sprays. The client's slider curves agree with our data (grip and stock weight +50: -6% each, foregrip +20: -4%).
- **No simple explanation fits** both clips and AKM 1 with one picture scale (misfit, a good fit is about 5): sliders as shown 195, range ignores sliders 30, sliders reversed 21, the two clips swapped 25. Odd mixes of single sliders fit, but so many were tried that this says nothing. **Open**, see below.
- **Grip and stock weight +50 against -50 (clips 11.49.03 and 11.49.51; 4 and 5 free sprays): no difference.** The data expects 1.27 times the climb at -50.

| Clip | Data V / H | Panel V / H | Measured V / H |
|---|---|---|---|
| all sliders set (11.26) | 0.65 / 0.28 | not recorded | 0.822 / 0.412 |
| default (11.41) | 0.78 / 0.40 | not recorded | 0.740 / 0.336 |
| +50 (11.49.03) | 0.68 / 0.31 | 0.73 / 0.36 | 0.734 / 0.338 |
| -50 (11.49.51) | 0.87 / 0.50 | 0.73 / 0.36 | 0.743 / 0.346 |

  Measured values have standard errors of 0.002 to 0.008 (V) and 0.016 to 0.024 (H), and assume our recoil path and picture scale.
- **The range and the panel agree; the slider screen does not match either.** In the -50 clip the stock screen opened at +50 and was dragged to -50, but the panel afterwards still read 0.73 / 0.36. The grip's screen was not opened in either clip. Control 70 (+31) matches our data.
- **Panel only, one weight at a time (clip 11.57.59, previewed gun, Operations, client 1.103.37119.29): the panel never moves.** The slider screens were read in the clip:

| Stock weight | Grip weight | Data V / H | Panel V / H |
|---|---|---|---|
| default | default | 0.78 / 0.40 | 0.73 / 0.36 |
| +50 | default | 0.73 / 0.36 | 0.73 / 0.36 |
| -50 | default | 0.82 / 0.45 | 0.73 / 0.36 |
| default | +50 | 0.73 / 0.36 | 0.73 / 0.36 |
| default | -50 | 0.82 / 0.45 | 0.73 / 0.36 |

- **Two separate faults.** (1) The sliders moved here do not reach the panel, nor the range (+50 against -50 above). (2) The build reads 0.73 / 0.36 even at default.
- **What fits (2):** our data plus one extra -0.06 in the `Mult_A` sum of both axes, the size of one weight slider at +50. It is the only fit among whole Control points and a few extra bonuses, with the two -24% parts summed, multiplied or counted once.
- **Ruled out for (2):** a client patch (part, slider, curve and recoil tables are the same in 1.103.37119.20, .28 and .29), another mode's curve (Warfare 0.90 / 0.50), and a wrong import (dfttk's frozen data has the same recoil and Control effects for all six parts).
- **Hypotheses, not proven:** a slider value left from an earlier build stays on the gun (seen before: [rear-grip sliders of one QCQ171 build left on another](2026-12-25-kick-fade-and-sway-tests.md)), or one of these parts always carries the -6%. Neither explains the 11.26 clip (0.82 / 0.41).
- **On guns that were not previewed, the same sliders work** (user, 2027-01-02: the QCQ171 guns of 25 and 26 December were not previews). On one build, five settings of the grip and stock weights gave five Stability panels, all as predicted: breathing sway 0.24, 0.28, 0.32, 0.36 and 0.40 degrees ([table](2026-12-25-kick-fade-and-sway-tests.md#sway-recheck)). This supports the user's hypothesis that preview mode drops slider changes. Not proven: the two differ in gun and panel tab too, and the AKM came from a build code. Test: AKM 2 as a real gun, other sliders at default, Control panel at stock weight default, +50 and -50; the data says 0.78 / 0.40, 0.73 / 0.36 and 0.82 / 0.45.
- **Next test, panel only, all sliders at default:** take one part off at a time.

| Taken off | Panel if that part carries the -6% | Panel if it does not |
|---|---|---|
| Skeleton Sniper Stock | 0.73 / 0.38 | 0.68 / 0.33 |
| Scorpio Rear Grip | 0.90 / 0.47 | 0.85 / 0.42 |
| Secret Order Bevel Foregrip | 0.78 / 0.59 | 0.73 / 0.54 |
| Advanced Multi-Caliber Suppressor | 0.78 / 0.59 | 0.73 / 0.54 |
| Beaver Long Barrel Combo | 0.92 / 0.70 | 0.87 / 0.64 |

  Then the same gun owned and assembled, not previewed, with the stock weight at +50 and -50.

<a id="dfttk-pattern"></a>**dfttk's recoil pattern against ours (user's question).** dfttk adds up each shot's push; it has no push time and no recovery between shots ([source](../mechanics/dfttk_builder_capabilities.md)). Its shooting lab adds made-up random jitter on top. Ours adds the client's push time and recovery. On the four AKM 2 sets of free sprays, each axis with its own free size, the error over 30 shots is:

| | Up, degrees | Sideways, degrees |
|---|---|---|
| dfttk, stepped sum | 0.11 to 0.17 | 0.06 to 0.09 |
| ours | 0.06 to 0.15 | 0.05 to 0.07 |

  So both have the right shape here, and the pattern is not the fault; only its size is. At this fire rate the push fills the whole gap between shots, so recovery does nothing and the AKM cannot tell the two apart on it. On slower-firing builds recovery matters: SR-3M 2.3 px error with it, 22.5 px without ([check](../mechanics/game_client_weapon_mechanics.md)).
- **The dot sits 0.7 degrees below rest** on both builds while firing, against 0.14 to 0.33 above on the CI-19 and M7. So the simulation's lift of 0.3 has the wrong sign here.
- **The user's hand:** cancels 93 to 99% of the climb and 105% of the drift, about 160 ms late, smoothed over 300 to 700 ms: slower than on the M7 (80 ms, 150 ms). The jump of AKM 1 gets through by 1.1 to 1.7 degrees over shots 7 to 9, and the hand pulls too far when the climb stops (0.9 to 1.7 degrees under by shots 24 to 26).
- **The user adapts within a clip:** share of time over 1 degree from the spray's own centre, in order: AKM 1 20, 31, 21, 15%; AKM 2 10, 6, 0, 2, 0, 0%. Measured from where the spray began there is no such trend: the later AKM 2 sprays are steady but sit about 1 degree high.
- **Simulated with 30 shots and this hand:** mean distance from the centre 0.74 and 0.39 degrees (user 0.70 and 0.44), time over 1 degree 25 and 4% (user 23 and 3%). The hand was fitted on these clips.
- **It does not judge better:** on the 41 pairs, wrong by mean miss 15, distance from the centre 15, time over 1 degree 17, sprays lost 18; the score 8, the tool as it is 11. The tool is unchanged.

Local: `akmsolve.py`, `akmcompare.py`, `akmhand.py`, `akm2why.mjs`, `make30.py`, `rate30.mjs`.

<a id="owned-akm"></a>
## Sliders work on an owned gun (2027-01-02)

The user bought the gun. Stock AKM with only the Skeleton Sniper Stock, stock weight moved, Gunsmith panel (user's readings):

| Stock weight | Data: recoil V and H / firing stability | Panel V / H / firing stability |
|---|---|---|
| default | 1.133 / 1.150 | 1.13 / 1.13 / 1.15 |
| +50 | 1.065 / 1.150 | 1.06 / 1.07 / 1.15 |
| -50 | 1.201 / 1.150 | 1.20 / 1.20 / 1.15 |

- **Our data is right here**, sliders included. This stock does not carry the extra -6% of [AKM 2](#akm-clips).
- **It supports "preview mode drops slider changes".** Not proven for the whole AKM 2: its 0.73 / 0.36 at default was read on a previewed gun. One reading settles it: the same build owned, sliders at default, should say 0.78 / 0.40.
- V 1.06 beside H 1.07 at +50: the data has both at 1.0653. Not explained, under 0.01.

<a id="bounce"></a>
## Do the kick curves explain bounce? No (2027-01-02)

**Question (user):** can the kick curves replace All-Round's climb limit? **Answer: no. Today's uncurved kick size describes the recorded bounce better than the curves, and no curve measure tried judges the play tests convincingly better.**

- **On paper the curves cancel out.** Most last 0.3 to 0.9 s and dip below zero, and a shot comes every 55 to 125 ms. Summed, a K437 spray keeps 0.005 units (RMS) of movement that repeats each shot.
- **In recordings they do not.** Dot wobble up and down, free sprays, shots 5 to 14, mean per spray:

| Build | Sprays | Measured, degrees | Curves predict | Spring + random size, units | Measured / size |
|---|---|---|---|---|---|
| AKM 1 | 5 | 0.163 | 0.100 | 0.79 | 0.21 |
| AKM 2 (four slider settings) | 19 | 0.162 | 0.107 | 0.84 | 0.19 |
| M7 X | 4 | 0.102 | 0.035 | 0.54 | 0.19 |
| M7 Y | 5 | 0.084 | 0.029 | 0.46 | 0.18 |
| CI-19 L | 4 | 0.066 | 0.038 | 0.37 | 0.18 |
| CI-19 H | 4 | 0.098 | 0.057 | 0.54 | 0.18 |

- **Size wins:** measured over predicted varies 1.16 times across the six builds, against 1.93 for the curves. About three quarters or more of the wobble repeats with every shot. Sideways neither fits well (2.16 and 1.88).
- **Play tests, curves in the score:** in place of the steady kick, at today's weights, they get 12 to 13 of 41 pairs wrong against 8 (single-shot peak, restart at each shot, summed ripple, opening swing).
- **Play tests, curves in the limit:** climb plus a kick measure, line refitted, 44 firm ratings. Spring size (today's) 2 wrong, the curve measures 4 to 7. Refitted without the gun being judged: spring size 9, climb plus random jitter 6, climb plus combined bob 7, the other curve measures 14 to 15. Jitter is the only lead, and it was the best of about a dozen tries.
- **Wobble alone is not what feels bad:** spring + random in the limit gets 5 wrong. The MP5 (0.91 and 0.77) feels fine, several K437 builds (0.55 to 0.65) do not. Climb matters as well.
- **What changes the kick:** parts scale its size (spring, random, each axis). The curve is fixed per gun unless a part swaps the firing row (`swaps` in `data/client_firing_anim.json`); the fire rate changes the overlap. So within one gun a curve term mostly repeats the size.
- **Not modelled:** the fixed firing animation (`AdditiveAnim`) has a list of sizes, on most guns falling from about 2 to 1 over 5 to 10 entries, read as per shot (inferred). No part effect that scales it was found. It may roughen the opening of every build of a gun, so it would not help choose between builds.
- **Limits:** three guns, all near 600 to 650 RPM; one picture scale. How the client combines overlapping shots is still unknown. The simulated player uses the curves, so its vertical wobble is too small.

Local: `skeleton.mjs`, `bounce.mjs`, `bounce2.mjs`, `bouncefit.mjs`, `wobblepred.mjs`, `wobble.py`, `offsets.py` in `.scratch/sim-player/`.

<a id="last-trial"></a>
## Last trial with the recorded kick: not a replacement for play tests (2027-01-02)

**Question (user):** can the simulated player settle close cases, or end human testing? Pass mark set before running: under 8 of the 41 played pairs wrong alone (the score's number), and clearly above chance on close pairs.

**Failed:** with the recorded dot wobble ([measured](#bounce)) in place of the curves and the lift, it gets 10 wrong (11 before).

| Pairs with a winner | Score wrong | Simulated player wrong |
|---|---|---|
| All 41 | 8 | 10 |
| Under 10% apart by score (34) | 8 | 8 |
| Under 5% apart (24) | 6 | 5 |

- **2 to 10% apart:** where both agree, 1 of 12 is wrong. Where they disagree, the score is wrong in 5 of 9 and the player in 4: a coin toss. The same counts as with the curves.
- **Kick hardly matters to it:** without any kick, 12 wrong. Better kick modelling will not fix it.
- **The assumed hand matters more:** a sideways share of 0.3, a 90% pull or a 160 ms delay give 13 to 14 wrong.
- **Its gap sizes mean little:** on the 4 pairs the user called the same it sees 5 to 29%.
- **The score's weights were chosen with many of these pairs,** so its 8 is flattering. The user's verdicts have errors too: the M7 pair's first one was reversed on repeating.

The tool is unchanged. Local: `.scratch/sim-player/settle.mjs`.

<a id="eyes"></a>
## What the simulated player was missing (2027-01-02)

The user doubted the setup, rightly. Three faults; the tool is not changed yet.

1. **It cannot see shake or kick.** It scores only where the shots land. On M4A1 shake, MP5 I/H and Vityaz heavy shake the recoil is nearly equal (2 to 6% apart to it), the score sees 19 to 21%, and it picks wrong.
2. **It calls tiny gaps.** 8 of its 11 misses are gaps of 6% or less.
3. **Its input may be wrong.** 27 of the 41 pairs had sliders set. If those guns were previews, they may have been played at default sliders ([why](#owned-akm)).

| Wrong of 41 | Sliders as recorded | Sliders at default |
|---|---|---|
| Score | 8 | 10 |
| Player as it is | 11 | 8 |
| Player + visible shake, one weight, guns left out | 9 | 11 |
| Player + visible shake and kick, two weights, guns left out | 9 | 7 |

- **Measure:** sqrt(miss² + (c x shake stat)² + (k x kick size)²), c and k picked without the gun being judged (c 0.25 to 1, k 0.3 to 0.5 in the last row).
- **The slider effect rests on one build:** the three pairs that turn right at default sliders all share the K437 Balanced. On the 14 pairs without sliders the player gets 2 wrong, the score 3.
- **Not proof:** the differences are 1 to 4 pairs, and several measures have been tried on the same pairs. The score's weights were chosen with the sliders as recorded.
- **30 shots in place of 20** is worse (13 and 10 wrong).
- **The recordings do not settle it:** the five clips of 30 December show controlled K437 sprays and no panel; the user's messages do not say whether the guns were previews.

**The user's answer (2027-01-02, "honestly i dont remember"):** Detonation guns were owned, Operations guns probably previews. So the Detonation pairs stand as recorded, the K437 ones included, and the "all at default" column above does not apply. In doubt are five Operations pairs: AKM G/F, AKM J/K, MP5 I/H, SCAR-H, AN-94. Nothing depends on them:

| Wrong | As recorded (41) | Those five at default (41) | Those five left out (36) |
|---|---|---|---|
| Score | 8 | 9 | 8 |
| Player as it is | 11 | 11 | 10 |
| Player + shake and kick, guns left out | 9 | 9 | 9 |

- **Sight helps a little, not enough.** Where the player with sight is sure (3% or more) and goes against the score, the score is wrong in 3 of 5, in all three versions; with shake alone in 4 of 8. So it still cannot overrule the score, and adding two fitted weights to the tool buys nothing. Not adopted.
- **Its misses cluster:** 4 of the 9 share one build, the K437 Balanced; then PTR-32, K416 (two), M4A1 blind and Vityaz.
- **Limits, Operations builds rated alone:** at default sliders every build called bad is still refused, but three called fine would be refused too (AN-94 27.5, CI-19 34.4, PTR-32 34.6). If they were previews, All-Round's limits could be slightly strict, not too loose.
- `data/play_tests.json` keeps the sliders as recorded, since the previews are only probable.

Local: `audit.mjs`, `eyes.mjs`, `eyes2.mjs`, `ratedsol.mjs`, `panelpred.mjs` (panel numbers of every such build, set and default) in `.scratch/sim-player/`.

<a id="swapped-sliders"></a>
## Solved: our codes swapped a part's two sliders (2027-01-02)

AKM 2 came from build codes made through DeltaForceAPI. If the game applies each part's two slider values in swapped order, the data gives what the clips and panels show, with nothing fitted:

| AKM 2, V / H | Data | Data, swapped | Panel | Measured |
|---|---|---|---|---|
| default | 0.778 / 0.405 | 0.731 / 0.358 | 0.73 / 0.36 | 0.740 / 0.336 |
| weights +50 | 0.685 / 0.311 | 0.731 / 0.358 | 0.73 / 0.36 | 0.734 / 0.338 |
| weights -50 | 0.871 / 0.498 | 0.731 / 0.358 | 0.73 / 0.36 | 0.743 / 0.346 |
| all set (11.26) | 0.654 / 0.280 | 0.808 / 0.435 | not recorded | 0.822 / 0.412 |

- **Why default differs:** the Skeleton Sniper Stock's cheek rest rests at 50, not 0. Swapped, its weight gets that 50: the unexplained -6%. At +50 and -50 the same 50 lands on the weight both times.
- **Order:** the client lists cheek rest, then weight; the API and our map list weight, then cheek rest. The API answers in its own order whichever order is sent, so only the game can show whether a code keeps the order.
- **Not explained:** dragging the sliders of that imported, previewed gun did not move the panel (clip 11.57.59), and the slider screen showed the values on the right sliders.
- **Test, panel only:** stock AKM, VMX, Skeleton Sniper Stock, weight -50, from two codes that differ in the order sent. Swapped reads 1.07 (1.065), right reads 1.20 (1.201). As now: `6ME5IUK07BHLI2AD0JD35`. Client order: `6ME5IV407BHMGNPNJ4V4C`.
- **If confirmed:** every code from the site's **Get code** button gives wrong calibration on parts with two sliders, unless the order fixes it. Codes at default sliders are affected too where a slider rests at 50: of the blind pairs, M7 Y, AR-57 X and Y, M4A1 Y and AK-12 X change by 0.03 to 0.05 in recoil. Pairs before 31 December were not made from our codes.

Local: `swapped.mjs`, `order.mjs`, `defaultcodes.mjs`, `expect.mjs` in `.scratch/sim-player/`.

**Confirmed by the user the same day:** the first test code reads 1.07, the one in the client's order 1.2. The game gives the values to the sliders by place, and a code keeps the order it was sent in. A code copied from the game (`tests/fixtures/an94_build_code.json`) lists them in the client's order too.

- **Fixed in `toApiConfig`** (`builder/build-code.js`): sliders go out in the client's order. In the API's order 302 of 345 parts with two or more sliders came out wrong. Codes kept with saved builds are dropped, and the button offers a new one. Not released.
- **Blind pairs of 2 January as really played** (codes with swapped sliders), score's pick: AR-57 B by 4% becomes A by 1% (user: the same), M4A1 B by 3% becomes 2%, AK-12 B by 8% becomes 6%, M7 B by 6% becomes 4%. No winner changes side. The simulated player still picks A on all four, by 21 to 34%.
- **Fix confirmed in game (user, same day):** AKM 2 from a code made after the fix, `6ME5JNG07BHH4A9QMOCGL`, reads 0.78 / 0.41 full auto, 0.78 / 0.4x single, stability 0.9x; the data says 0.778 / 0.405 and 0.903.
- **Range, confirmed from recordings (same day, gun previewed, not owned):** stock AKM, VMX, Skeleton Sniper Stock, corrected codes, mouse still, full magazines. The user's panel matched both. Sliders change the real recoil by what the data says, in preview too:

| Stock weight | Sprays | Panel | Climb, recorded | Sideways, recorded |
|---|---|---|---|---|
| +50 `6ME5J0407BHK51MQ13VS9` | 4 | 1.065 | 1.087 ± 0.007 | 1.012 ± 0.022 |
| -50 `6ME5IV407BHMGNPNJ4V4C` | 5 | 1.201 | 1.216 ± 0.005 | 1.142 ± 0.021 |
| -50 over +50 | | 1.128 | 1.118 ± 0.008 | 1.129 ± 0.033 |

  Swapped sliders would give 0.887, no effect 1. Size comes from fitting the data's path to the camera turn; its absolute level is within 2% up and 5% sideways.

<a id="wrong-question"></a>
## Why it stays stuck: it predicts the aim, the user judges something else (2027-01-02)

**The user's own aim does not show what they felt.** K437 clips of 30 December (19.50.16 Max, 19.50.42 Balanced, 19.54.17 Min; 3 controlled sprays each, shots 1 to 20). The user called Balanced's bounce "slightly annoying", "hard to stay on target", and both others better.

| Build | User's distance from own centre, camera + dot | Camera only | Simulated miss |
|---|---|---|---|
| Max | 0.37 | 0.32 | 0.638 |
| Min | 0.35 | 0.31 | 0.639 |
| Balanced | 0.36 | 0.30 | 0.641 |

- **The player is right about the aim here, and that is no help:** it calls the three equal, and so does the recording. A better hand cannot fix that.
- **Weak points:** 3 sprays a build, so a difference under about 25% can't be ruled out; the verdict was not blind; the dot was found in 13 to 82% of frames (the camera alone says the same). One gun. On the M7 aim and verdict did agree.
- **41 verdicts cannot steer small changes:** a judge truly right on 90% instead of 80% (fixes 15%, breaks 5%) would be proven by 41 pairs 18% of the time, by 160 pairs 79%. Score 8 wrong against player 11 is p = 0.6.
- **Other uses of ABCurves:** most are aimbots. Useful: [aim-like-me](https://github.com/mandeel99/aim-like-me) trains on one person and measures against that person's own spread on held-out moves; [Motion Bench](https://github.com/etherealrl/motionbench) alternates A, B, A, B, counts a recording as one sample and first runs a control (one condition split in two). All of them judge movement; none predicts how a gun feels.
- **Proposed, now played ([result](#blind-repeat)):** the same three builds, blind, each twice in mixed order, 4 recorded sprays a round, and a 1 to 5 rating of how hard it was to keep on target. Ratings that do not repeat: close the item. Ratings that repeat: use ratings instead of winners, and look for what the view does, not the miss.

- **Correction:** the camera + dot column is unreliable. The red-spot finder follows a laser beam where a build has one ([found later](#blind-repeat)). The camera-only column stands.

Local: `gate.py`, `gate2.py`, `gate.mjs` in `.scratch/sim-player/`.

<a id="blind-repeat"></a>
## Blind repeat: the ratings do not repeat, simulated player closed (2027-01-02)

Three K437 builds, each twice in mixed order, fixed build codes, range, 4 sprays a round (clips 16.36.10 to 16.41.58). The user rated 1 (easy) to 5 (hard to keep on target). Order, predictions and the rule were saved before play; Min's faster fire rate in rounds 3 and 6 confirms the order.

| Build | Ratings (rounds) | Distance from own centre, degrees | Ring's fast up-down bounce, degrees | Score |
|---|---|---|---|---|
| Max | 1, 3 (1, 5) | 0.247, 0.253 | 0.096, 0.099 | 29.9 |
| Balanced | 5, 2 (2, 4) | 0.237, 0.283 | 0.108, 0.111 | 36.3 |
| Min | 4, 3 (3, 6) | 0.263, 0.232 | 0.123, 0.124 | 37.7 |

- **The rule fails on both parts:** it asked for repeats within 1 point and Balanced worst in both halves. Max moved 2 points and Balanced 3; Balanced was hardest in rounds 1 to 3 and easiest in 4 to 6. The gaps add up to 6, the largest these six ratings allow (shuffled at random: 5.2).
- **Rounds 1 to 3 alone repeat the verdict of 30 December** (Max, Min, Balanced), so one round can look like confirmation.
- **The aim is equal** on all three builds, as the simulated player predicted. A round's error is 0.023, about 9%.
- **Decision, by the rule:** the simulated player is closed; near-equal builds count as ties. Where the line for a tie lies is not measured.
- **One thing does repeat:** the ring's bounce, within 0.003 a build, in the order of the score. One gun, and one of seven measures looked at afterwards: a lead, not a result.
- **Limits:** one gun, one person, two ratings a build. It does not show that large differences cannot be felt. The laser beam could give a build away, which would help ratings repeat, not hinder them.
- **Tracking error caught:** the red-spot finder (`dots` in `tools/kick_rows.py`) followed the laser beam and made Balanced's aim look 2 to 3 times looser. `ring.py` matches the sight's ring (found in 95 to 100% of spray frames).

Local: `ring.py`, `repeat_ring.py`, `dotcheck_ring.py`, `onsets.py` in `.scratch/sim-player/`.

<a id="shake-weight-test"></a>
## Can a blind test settle the shake weight? Not with two rounds a build (2027-01-02)

**Question:** is camera shake worth 25% of the score, or 5 to 10% (the other terms scaled up)? Solved on every weapon, Detonation and Operations, sight free, all certified; nothing played.

- **Low Recoil hardly cares:** the picks of 25% and 5% are 0% apart in the median of 82 cases; only the AKS-74 and MK47 (one mode each) differ by over 2% under both weights.
- **All-Round changes most builds**, but its limit stayed at 38%, and a lower shake weight moves the whole scale, so part of that is a stricter limit: 18 builds lost at 5%, 15 at 10%, none gained. No case has its two picks more than 7% apart under both weights (G3 Min, Detonation).
- **Pairs made for the test** (Detonation, default sliders, same fire rate, score under 45 on both weights, random search, budget ignored): up to 21% apart each way (P90). With barrel and muzzle equal and breathing sway within 10%, 15% on the QCQ171, 11% on the SR-3M, 6 to 10% on 14 other guns.
- **What two rounds a build can show:** the [blind repeat](#blind-repeat) gives a spread of 1.5 points between rounds of one build, and 1.5 points between the builds 26% apart (Max and Min). Carried over in a straight line, the better build of a 15% pair comes out ahead 71% of the time, of a 10% pair 65%; a coin gives 50%. For 95% the 15% pair needs about 18 rounds a build. Rough: it rests on six ratings of one gun.
- **Decision (user, 2027-01-02):** the test is dropped and the weight stays 25%.
- **Not ruled out:** that shake counts too much. 5% still gets 6 played pairs wrong in place of 8, from mostly single verdicts.

Local: `gaps.mjs`, `maxgap.mjs`, `fairgap.mjs` in `.scratch/score-impact/`.
