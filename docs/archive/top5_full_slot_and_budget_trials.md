# Top-5% gate full-slot and full-budget trials (2026-11-16)

Historical trial records for the superseded per-pass top-5% attachment gate. Production search now uses Anytime, Coordinate passes, or Exact ordinary.

## Full-slot 20-point Detonation check (`attachment_gate_full_slots`)

Extended the five seeded weapons (P90, Vector, SR-25, M249, G18) to every recursively available attachment slot and every legal calibration position across all mounted parts (`docs/archive/attachment_gate_five_weapons.md` was the earlier single-slot trial).

- **20-point Detonation budget (completed Cartesian joint calibration, 107,706 rows per forward/reverse order):** Production top-5% matched the exact optimum on all 5/5 weapons (21 / 24 / 51 / 21 / 9 attachment configurations; 25,251 / 25,254 / 25,281 / 25,251 / 6,669 joint rows).
- **Original-cap 30 s / 100k-config attempts:** P90 (800, 38,712 visited, ~2.97e15 joint rows), Vector (2,000, 86,621 visited, ~7.05e13 rows), SR-25 (2,000, 93,775 visited), and M249 (800, 29,971 visited, ~5.53e10 rows) did not finish. G18 (200) completed all 582 legal attachment configurations (independent Cartesian check over 3,360 raw selections), matching default-tuned optimality (`4.17e12` joint tuning rows not enumerated).

## Full-budget optimality falsification & guarded G18 proof (`full_budget_optimality`)

Tested the same five weapons at full Detonation caps and Operations `5,000,000` budget against the frozen production **Lowest Recoil / 12 Standard passes** search.

- **Result: production optimality disproved in 8 of 10 cases** (P90, Vector, SR-25, M249 all had stronger feasible builds from an unrestricted multi-start challenger; G18 matched the guarded exact full-domain optimum in both modes).

| Weapon | Detonation production → witness (loss) | Operations production → witness (loss) |
| --- | ---: | ---: |
| P90 | 44.58779723 → 32.66052901 (720/800) | 44.58779723 → 32.66052901 (293,171) |
| Vector | 50.75083805 → 40.09679116 (860/2,000) | 50.75083805 → 45.00793681 (292,124) |
| SR-25 | 44.37156118 → 37.62995688 (920/2,000) | 44.37156118 → 37.62995688 (420,898) |
| M249 | 22.57144868 → 19.56325886 (780/800) | 22.57144868 → 18.44946173 (276,652) |
| G18 | 69.10201828 = exact optimum (200) | 64.82422828 = exact optimum (181,655) |

- **Guarded exact full-domain G18 check:** Verified monotone `Mult_A` tune affine slopes, neutral defaults, and simultaneous primary+Handling minima per control across all **582 Detonation** (`4,166,133,103,842` joint tuning rows) and **3,360 Operations** (`124,895,047,640,160` joint tuning rows) configurations; all 3,942 reduced optima and 78,840 random dominance samples passed.
- Persistent evidence: [`data/optimizer_validation/full_budget_20261116.json`](../../data/optimizer_validation/full_budget_20261116.json).
