# Handoff: simulated player closed, build codes fixed (2027-01-02)

Goal (user): cut play testing as far as possible; the user is only the final pass. The user also wants to find where the score is flawed.

## State

- **Archived** (user, 2027-01-02, to reuse later; committed earlier in `5e40ee7`, the move is not): `tools/archive/simulated_player.mjs`, its curves beside it, and `tests/archive/simulated_player.mjs`. [What it does and how good it is](research/2027-01-02-simulated-test-player.md#tool).
- **How good:** on the 41 played pairs with a winner it leaves 9 to play and skips 32, 3 of them wrongly. Alone it gets 11 wrong, the score 8.
- **Rated on five other guns:** it picks the build the user aims better with on 5 of 5, but the practice page's verdicts are the reverse of the game's on the M4A1 and K437. [Numbers](research/2027-01-02-simulated-test-player.md#five-guns). One page run done of two asked.
- **AKM clips:** AKM 1 follows our data. AKM 2 did not, because its build code had each part's sliders swapped; from a fixed code its panel matches ([solved](research/2027-01-02-simulated-test-player.md#swapped-sliders)).
- **Pattern shape is right:** dfttk's and ours both fit the clips to about 0.1 degrees; only the size is off. [Comparison](research/2027-01-02-simulated-test-player.md#dfttk-pattern).
- **No code, data or score change this session.** Uncommitted, all from this work: this file, `TODO.md`, `docs/research/2027-01-02-simulated-test-player.md`.
- **Live site:** still without commit `fbb3a04`, so build codes fail for guns whose built-in magazine the API refuses. Push and deploy only when the user asks.
- Solver, price Worker and the do-not-retry list: [handoff of 2026-12-30](archive/handoff_2026-12-30.md).

## Next action

**Build codes swapped a part's two sliders: found, confirmed by the user's panel, fixed in `builder/build-code.js` and `builder/saved-builds.js`, not committed or released; the user tells the agent who releases** ([evidence](research/2027-01-02-simulated-test-player.md#swapped-sliders)). The live site still hands out swapped codes. Codes made before the fix must not be used for tests.

Range clips of the stock AKM at stock weight -50 and +50 (gun previewed) agree with the data: climb ratio 1.118 ± 0.008, data 1.128. Sliders work in preview; nothing open here.

**Kick curves (user's idea) are tested and dropped** ([evidence](research/2027-01-02-simulated-test-player.md#bounce)): today's kick size describes the recorded bounce better. The climb limit stays.

Both options offered here are closed; next work comes from `TODO.md`:

1. **Shake weight: dropped** (user, 2027-01-02), camera shake stays at 25%: no fair pair is far enough apart for a blind test of two rounds a build ([numbers](research/2027-01-02-simulated-test-player.md#shake-weight-test)).
2. **Simulated player: closed** (2027-01-02, by the rule saved before play): the user's blind ratings do not repeat, and the aim is equal on all three builds ([result](research/2027-01-02-simulated-test-player.md#blind-repeat)). Near-equal builds count as ties. The tool is in `tools/archive/`.

Retro done 2027-01-02, fixes applied and not committed: `tools/make_build_codes.mjs`, `tools/edit_hook.py`, `tools/run_tests.py`, `.claude/settings.json` (each Bash call starts in the repo root), the in-game-check and generate-test-build skills, `research.md`.

## Open, unverified

- Score and simulated player combined get 6 wrong in place of 8 on guns the weight was not chosen on, but 5 to 12 depending on the player's settings. Not ready for the score.
- The simulation lifts the aim by 0.3 kick units on every gun, but the dot sits below rest on both AKMs.
- Which of the client's two sets of shake data the game plays (`bUseManualCurveEffect`).
- How the client combines the kicks of overlapping shots: the curves, summed, give a third to two thirds of the recorded wobble, so the simulated player's dot is too steady.

## Evidence

- Local only: `.scratch/sim-player/` holds the solved clips (`clip/`), the analysis scripts, and the practice page (`page/`; its server on port 8791 is off). For the AKM: `anysolve.py` solves a spray, `akmpm.py` compares the clips, `shape.py` compares the patterns, `rules.mjs` and `removal.mjs` make the predictions.
- Recordings: `E:\Radeon ReLive\Delta Force\`, 2027.01.02, 11.23 to 11.57.
- Leave the practice page and ABCurves off whenever the game runs.
