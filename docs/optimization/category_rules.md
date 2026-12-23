# Category rules

How Max, Min, Balanced and the alternates are chosen. The studies behind these rules are [archived](../archive/category_rule_studies.md).

## Current rules

Loss is 100 for the stock build; a build's improvement is 100 minus its loss. All prices are attachment prices.

**Detonation** returns three builds:
- **Max:** the largest improvement within the budget. Exact ties go to the better Handling, then the lower price.
- **Min:** the cheapest build that reaches 60% of Max's improvement; at that price, the strongest one.
- **Balanced:** priced strictly between Min and Max, improving strictly on Min, and rising furthest above the straight line between them. There may be none.

**Operations** returns [Max and up to two alternates](#operations-max-and-alternates-2026-12-22). **Warfare** has no prices and returns Max only.

Builds that still tie exactly are settled by the smallest canonical key (sorted slot and attachment identities, then tuning positions), so thread count and timing never change a certificate ([proof](pruning_proofs.md#exact-ties)).

Coordinate passes applies the same 60% rule to the best improvement it found, and picks Balanced by the same line among its own candidates.

## Operations: Max and alternates (2026-12-22)

Operations no longer returns Balanced and Min: the player sets the price through the budget. It returns **Max** and up to two **alternates**, each the best build that differs from every better result in at least 3 main parts. Detonation keeps Max, Balanced and Min; Warfare keeps Max only.

- **Budget** on the page is the total, weapon included (default 500,000). The solvers and tools still take the attachment budget: the page subtracts the weapon's price.
- **Counts as a difference:** barrel, handguard, stock, pistol grip, muzzle, foregrip, bipod, magazine capacity, and any other socket not listed below, even at an equal score. Linked parts count as one (stock and cheek pad; grip and its pieces).
- **Never counts:** patches and handguard panels, sights and risers, lasers and lights, rail parts, mag assists, magazines of the same size, charms, tuning, the same part in another slot of its kind, and parts with identical stats and price.
- Fewer than two alternates: the result says why. The rules are `tools/build_difference.mjs`; the [proof](pruning_proofs.md#operations-alternates-2026-12-22).
