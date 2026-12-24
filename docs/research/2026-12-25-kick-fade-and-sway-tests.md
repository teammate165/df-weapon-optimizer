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

## How fast kick fades

CI-19 at 579 RPM, 12 single shots about a second apart and a 23-shot burst, 60 FPS, no mouse input. The drop of the sight's base on screen, median of the 7 cleanly tracked taps, as a share of its peak: 0.63 at 83 ms, 0.45 at 100, 0.29 at 133, 0.12 at 167, 0 at 184 (single taps reach 10% between 150 and 234 ms). Times start at the last still frame, so they can be up to 17 ms long. In the burst the sight is still about 70% down before each shot. Vertical only, one gun.

So kick has gone at about 325 RPM on the CI-19; no full-auto build tried reaches that.

The client gives each part of the kick a return curve with a length (`CurveBlendOut...LifeSpan` in `WeaponFiringAnimTable`): 0.2-2 s, on the CI-19 0.45 s sideways and 0.6 s vertical. The curves' shapes are not in our export. dfttk uses exp(-3t / length).
