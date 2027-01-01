# Handoff: simulated player, a second opinion on the recoil score (2027-01-02)

Goal (user): cut play testing as far as possible; the user is only the final pass. The user also wants it to help find where the score is flawed.

## State

- **Works, committed on local `source`, not pushed or deployed:** `tools/simulated_player.mjs`, its test, and `data/client_kick_curves.json` (written by `tools/import_client_firing_anim.py`). [What it does and how good it is](research/2027-01-02-simulated-test-player.md#tool).
- **How good:** on the 41 played pairs with a winner it leaves 9 to play and skips 32, 3 of them wrongly (2 ties by score, 1 where both agree). Alone it gets 11 wrong, the score 8.
- **The score is unchanged.** The user decides any change.
- **Live site:** still without commit `fbb3a04`, so build codes fail for guns whose built-in magazine the API refuses. Push and deploy only when the user asks.
- Solver, price Worker and the do-not-retry list: [handoff of 2026-12-30](archive/handoff_2026-12-30.md).

## Next action

Ask the user which one to do:

1. **Shake weight (recommended).** Run the `tune-score` skill on a camera shake weight of 5% and 10% in place of 25%, pattern and kick scaled up, and show how every gun's builds change. Stop when the user picks a value or keeps 25%. This is the TODO item "Shake counts too much".
2. **Trial of the skip rule.** Make 10 new pairs (`find_test_pair.mjs --same-flash --out`, then `simulated_player.mjs`), give the user the ones marked PLAY and a third of the skipped ones, with Garena codes. Stop by the rule in the TODO item "Simulated player as a second opinion".

## Open, unverified

- Score and simulated player combined get 6 wrong in place of 8 on guns the weight was not chosen on, but 5 to 12 depending on the player's settings. Not ready for the score.
- What lifts the aim in sprays by 0.57 kick units is not known. It was measured on the M7 only; the simulation uses 0.3 on every gun. Free sprays of two or three other guns would settle it, and the sideways share of the user's control.
- Which of the client's two sets of shake data the game plays is not proven (`bUseManualCurveEffect`).
- The score's kick term ignores the kick's curve (TODO).

## Evidence

- Local only: `.scratch/sim-player/` holds the solved clips (`clip/`), the analysis scripts named in the research note, the practice page (`page/`, its server is off) and `combine.mjs`, `robust2.mjs`. The blind keys there belong to rounds that are over.
- Leave the practice page and ABCurves off whenever the game runs.
