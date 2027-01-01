# Simulated test player (2027-01-02)

**Verdict: not a better judge than today's score.** The best measure gets 9 to 12 of 38 firm pairs wrong, the score 5. But one measure, how far the hand has to move, hardly depends on the assumed player, which was the reason a simulated pull was [rejected on 2026-12-25](2026-12-25-community-recoil-research.md).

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

**This player judges worse than the score too:** 11 of 38 wrong by shots over 0.5 units off, 14 by mean distance (200 draws; varied shares, lags and corrections: 11 to 17, without the hand's own spread up to 26). It predicts 0.23 to 0.29 units where the recording has 0.23 to 0.35.

**Closer shots need not mean the better build:** in the K437 pair "less wobble more shake/Balanced", the user hit closer with the build judged much worse in game (0.24 against 0.30 units, 8 sprays each, p = 0.08, so possibly chance).

The page has no gun model or muzzle flash, and its zoom scaling assumes the 1.33 setting is measured on the screen's height.

**Next:** before each new play test, write down hand travel's pick beside the score's. It earns a place only if it wins where the two disagree.

Local: `.scratch/sim-player/` (`extract.mjs <export>/data`, then `venv/Scripts/python simulate2.py 24`, about 80 s).
