# All-Round preset (design, 2026-12-28)

Status: **approved by the user, 2026-12-28.** Built, tested and merged into `source` (2026-12-28); not deployed.

## Why

Low Recoil finds the steadiest build and gives up speed for recoil the player cannot feel. All-Round answers a different question: which build trades recoil for speed best, while recoil stays low enough to watch the enemy and not the reticle?

## What it does

The user settled these by playing the builds ([log](../../research/2026-12-27-one-search.md)):

1. **Goal:** least felt recoil × speed. Speed is 45% ADS time, 45% ADS movement and 10% sprint to fire, each against stock.
2. **Limits:** felt recoil at most 35% of a stock AKM. Burst and single-fire guns compare only with themselves: 55% of their own stock. Low sway. At least 2.15 m/s while aiming if any build can.
3. **Tie-break:** of the builds within 3% of the best trade, the steadiest, but no further down than 28% of a stock AKM (44% of own stock; assumed, not played).

If no build gets under the recoil limit, the page says so and shows the Low Recoil result. The bow is left out. Bolt actions were too until 2027-01-02; since then they use the same search with no recoil limit ([why](../../mechanics/game_client_weapon_mechanics.md#scope-shadow-2027-01-02)).

## What the label means

- **Certified: within 3% of the best trade.** Proven: no build within the limits trades over 3% better. The best trade itself is proven to 1%; the build shown is the steadiest of those that trade nearly as well ([what the 3% means](../../optimization/category_rules.md#all-round-in-operations-2026-12-29)).
- **Best found.** Time ran out before that proof.
- `all_round.steadiest` in the result says whether the tie-break is proven too: no build over 1% steadier qualifies, bar those that miss the 3% line by under 0.2%.

## Speed

One WebAssembly thread, the site's 30 s limit. All 12 test guns prove both parts, slowest 20 s. Over every weapon in Operations, the AS Val, K416 and S12K stay Best found and one SVCH kit leaves the tie-break open; Detonation leaves four guns open and Warfare one ([table](../../research/2026-12-27-one-search.md#fast-enough-for-the-site-2026-12-28)).

## Decided (user, 2026-12-28)

- The design is approved as built.
- Merged into `source` on 2026-12-28 (user). The other presets there stay exhaustive. Deploying waits for the user.
- Operations also shows up to two alternates, three builds in total (user, 2026-12-29; [rules](../../optimization/category_rules.md#all-round-in-operations-2026-12-29)).
- Detonation also shows Min and Balanced, with the existing category rules on the trade ([rules](../../optimization/category_rules.md#all-round-in-detonation-2026-12-28)). Min is never slower than the stock weapon (user). Built 2026-12-28, not deployed.
