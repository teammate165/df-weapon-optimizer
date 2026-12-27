# All-Round preset (design, 2026-12-28)

Status: **waiting for the user's approval.** Built and tested on branch `one-search`; not merged, not deployed.

## Why

Low Recoil finds the steadiest build and gives up speed for recoil the player cannot feel. All-Round answers a different question: which build trades recoil for speed best, while recoil stays low enough to watch the enemy and not the reticle?

## What it does

The user settled these by playing the builds ([log](../../research/2026-12-27-one-search.md)):

1. **Goal:** least felt recoil × speed. Speed is 45% ADS time, 45% ADS movement and 10% sprint to fire, each against stock.
2. **Limits:** felt recoil at most 35% of a stock AKM. Burst and single-fire guns compare only with themselves: 55% of their own stock. Low sway. At least 2.15 m/s while aiming if any build can.
3. **Tie-break:** of the builds within 3% of the best trade, the steadiest, but no further down than 28% of a stock AKM (44% of own stock; assumed, not played).

If no build gets under the recoil limit, the page says so and shows the Low Recoil result. Bolt actions and the bow are left out.

## What the label means

- **Certified: within 3% of the best trade.** Proven: no build within the limits trades over 3% better.
- **Best found.** Time ran out before that proof.
- `all_round.steadiest` in the result says whether the tie-break is proven too: no build over 1% steadier qualifies, bar those that miss the 3% line by under 0.2%.

## Speed

One WebAssembly thread, the site's 30 s limit. All 12 test guns prove both parts, slowest 20 s. Over every weapon, the AS Val stays Best found in Operations; Detonation leaves four guns open and Warfare one ([table](../../research/2026-12-27-one-search.md#fast-enough-for-the-site-2026-12-28)).

## For the user to decide

1. **Approve the design as built?**
2. **Accept Best found on the few guns above?** Recommended: yes. The label is honest and the builds are good; closing them is open-ended work.
3. **Merge?** All-Round was kept off `source` so that solver stays exhaustive. The trade code runs only for All-Round, and all 207 plain cases are identical to before. Merging and deploying wait for an explicit request.
