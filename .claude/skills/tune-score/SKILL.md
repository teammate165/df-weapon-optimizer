---
name: tune-score
description: Tune the recoil score or All-Round's limits from how builds feel in game. Use when the user reports that a gun or build feels bouncy, shaky, sluggish or fine against what the score says, asks "what about N%" or "why not average it over N shots", or asks what holds a gun back.
---

# Tune the score

A **verdict** is what the user felt on a certified build. Every change is a **variant**: a constant the score or limits already have, moved; propose a new term only when the user agrees no constant can do it. A build that feels wrong is fixed in the felt recoil score first, in All-Round's limits (`tools/all_round.mjs`) second.

## Loop

1. **Record the verdict** in `data/play_tests.json` before reasoning about it: `rated` (`ok`, `borderline`, `bad`) or a pair with `better`, with full config and tunes. Give it to the build the user played; when their words could mean two builds, say which you took. Done when `node tests/play_tests.mjs <export>/data` lists it.
2. **Find the cause.** For "what holds this gun back", relax one limit at a time with `tools/solve_at.mjs` (`--recoil 37,38,40`, `--limits`, `--budget`). For a verdict against the score, compare the builds' stats beside the rated builds nearest the line. Done when one constant is named, with the number that shows it.
3. **Measure variants on every gun**, neighbours included, in one command:
   ```powershell
   node tools/score_impact.mjs '36=tools/all_round.mjs::AKM: [0.35]::AKM: [0.36]' '37=tools/all_round.mjs::AKM: [0.35]::AKM: [0.37]'
   ```
   It prints play tests won and lost, builds gained and lost, and how each tier moved. About a minute per variant, one more for the current tree. Weights also live in `solver/lean/src/chart.rs` and `PERCEIVED_REFERENCE`: put every edit in the one variant (`&&`).
   A limit goes in the gap between the highest fine build and the gentlest bad one. State both numbers: a gap under 2% is a coin toss, and the user should hear so.
4. **Let the user play the difference.** Pick the gun whose build changes most between variants and solve it in each variant's folder with the user's sight (`solve_at.mjs --all-round --sight "Holographic Sight" --data --binary`). Paste the part tables of `show_build.mjs` whole: a filtered table once lost a cheek rest and spoiled a test. Say which answer leads to which value. When the variants give the same build, say so in place of asking.
5. Repeat until the user picks a value.

## Settle

Once, after the user picks:

1. Edit every place in ["Changing a score term"](../../reference/rust-solver.md) (limits: also the All-Round help text in three languages).
2. Rebuild the export, then run `python tools/run_tests.py --all` and `node tools/verify_rust.mjs --skip-build` in one turn, in the background; they queue for each other. Only `bench-certificates` may differ, and only when the score itself changed: then `--accept`.
3. Record in `docs/optimization/recoil_generator.md`: the user's words, the value, what it was fitted on, what it still gets wrong, builds gained and lost.

Commit and release only when asked ([push-source](../push-source/SKILL.md), [deploy-live](../deploy-live/SKILL.md)).

## Report

Lead with a recommendation and one table: value, felt recoil, ADS time, builds gained and lost. Name the weakest evidence.
