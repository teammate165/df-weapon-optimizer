# Category rules

How Max, Min, Balanced and the alternates are chosen. The studies behind these rules are [archived](../archive/category_rule_studies.md).

## Current rules

Loss is 100 for the stock build; a build's improvement is 100 minus its loss. All prices are attachment prices.

**Detonation** returns three builds:
- **Max:** the largest improvement within the budget. Exact ties go to the better Handling, then the lower price.
- **Min:** the cheapest build that reaches 60% of Max's improvement; at that price, the strongest one.
- **Balanced:** priced strictly between Min and Max, improving strictly on Min, and rising furthest above the straight line between them. There may be none.

**Operations** returns [Min, Balanced and Max without a price cap](#auto-budget-2027-01-02) by default, and [Max and up to two alternates](#operations-max-and-alternates-2026-12-22) under a typed budget. **Warfare** has no prices and returns Max only.

**Low Recoil** on the page (called Lowest Recoil until 2026-12-26) shows the [Quick](#quick-build-2026-12-26) build as its **Max**, in every mode, in place of the lowest-recoil build, which is Custom with Perceived recoil (user, 2026-12-26). Tools keep the names Quick and Max.

Builds that still tie exactly are settled by the smallest canonical key (sorted slot and attachment identities, then tuning positions), so thread count and timing never change a certificate ([proof](pruning_proofs.md#exact-ties)).

Coordinate passes applies the same 60% rule to the best improvement it found, and picks Balanced by the same line among its own candidates.

## Quick build (2026-12-26)

The build that aims fastest while its recoil feels about the same as Max's. Max only breaks exact ties by Handling, and those are rare.

- **Fastest:** the least `aimPace`, ADS time and ADS movement speed each against the stock weapon, counted equally (user). Sprint-to-fire does not count.
- **About the same recoil:** at most 2% more felt recoil than Max. Felt recoil goes with the square root of the loss, so the cap is Max's loss × 1.02². A fixed number of points was dropped (user): one point is 9.5% of felt recoil on M4A1 (loss 5.0) and 2.3% on MP5 (21.4). **In game** (user, 2026-12-26; not blind, Operations, Holographic Sight on both, client version and place not recorded), Max against Quick at a 3% cap: M4A1 2.8% apart "feels the same"; MP5 2.9% apart "feels quite good" but the gap "should be a bit closer" (climb 3.83 against 4.07). So 2%; not replayed at 2%. A fixed gap against the stock AKM (about 0.006, so 4% on the smooth M4A1) was tested and rejected (user, same setup): M4A1 3.8% apart "feels different", with the sight housing swinging and kicks showing (kick 0.31 against 0.34, movement sway 0.38 × against 0.43 ×; climb, sideways and shake equal). The user puts the borderline near 3%, as on MP5, so the share holds on both guns and 2% stays below it.
- **Sway:** breathing at most [0.36°](../research/2026-12-25-kick-fade-and-sway-tests.md#sway-recheck) and movement at most [0.80 ×](../research/2026-12-25-kick-fade-and-sway-tests.md#movement-sway), or Max's own where that is more. A sway limit the user sets replaces the default.
- **Certified** means: Max is certified, and no build that fits aims more than 2% faster (8 ms of a 400 ms ADS time). Among builds this fast it takes the least recoil it finds, always within the 2% ([proof](pruning_proofs.md#quick-build-2026-12-26)).
- **Alternates (Operations; user, 2026-12-26):** each is the quick build among the builds that differ in at least 3 main parts from the quick build and from the alternate before it. Its recoil cap is 2% over the least felt recoil of any such build, and its sway limits rise to that build's own. Certified needs every better result certified too. The earlier ones, chosen by recoil alone against the lowest-recoil build, aimed slower than Quick in 10 of 12 cases and 3 of 12 differed from it in only 2 parts. Custom and tools without `quick` keep [those](#operations-max-and-alternates-2026-12-22).
- **Time:** it uses what is left of the search time; in Operations the alternates get at least a quarter of that. On the site (one thread, 30 s, Operations, 2026-12-26) all 69 weapons certify every result ([numbers](../sweeps/rust_profile_stalls.md#2026-12-26-the-sites-30-seconds)). The riser rule made the hard guns slower to prove; forbidding an empty sight slot in the bound tables, a sight block in the decision order and separate symmetry for Max did not help enough to keep.
- Code: `tools/quick_build.mjs`. Tools and sweeps leave it out unless asked (`quick` in `solveRust`, `quick_build` in a page request).

## All-Round in Detonation (2026-12-28)

All-Round returns Max, Balanced and Min too (user, 2026-12-28). They follow the rules above with two changes, because All-Round scores a trade (felt recoil × speed) and has limits of its own:

- **Min:** the cheapest build that still meets every All-Round limit (recoil, sway, 2.15 m/s if Max meets it) and whose speed score (`snapPace`) is no slower than the stock weapon's (user, 2026-12-28: slower ones were 76 of 81). A share of Max's improvement would ignore those limits.
- **Balanced:** the same straight-line rule on the trade, and only a build better than the line counts. There may be none, and there is none without a Min. Balanced and Max may be slower than stock.
- **The build at each price** is the one All-Round itself picks for that money, tie-break included.
- **Certified:** Min has the lowest price, and its trade is within 3% of the best there. Balanced: no price between does better, even with a trade 3% worse than its own ([proof](pruning_proofs.md#rust-solver-all-round-trades-2026-12-28)).
- Weapons that fall back to Low Recoil keep its Min and Balanced.

## All-Round for bolt actions (2027-01-02)

SV-98, R93, M700 and AWM use the same search as every other gun (least felt recoil × speed, sway limits, 2.15 m/s if a build can, steadiest within 3%), with no recoil limit: no scope blacked out on the AWM ([recordings](../mechanics/game_client_weapon_mechanics.md#scope-shadow-2027-01-02)). No scope or laser is preset (user: special treatment). Every Max build takes a laser or the OLIGHT multi-function light by itself.

Native, no locks, every result certified with its tie-break. "Fastest" is the same question on speed alone (`snapPace`). Felt recoil is the share of the gun's own stock.

| Gun | Mode | All-Round: ADS time, felt recoil | Fastest: ADS time, felt recoil |
|---|---|---:|---:|
| SV-98 | Operations | 287 ms, 72% | 287 ms, 72% |
| R93 | Operations | 256 ms, 93% | 256 ms, 93% |
| M700 | Operations | 212 ms, 31% | 150 ms, 95% |
| AWM | Operations | 270 ms, 103% | 263 ms, 106% |
| SV-98 | Detonation | 293 ms, 71% | 287 ms, 72% |
| R93 | Detonation | 256 ms, 93% | 256 ms, 93% |
| M700 | Detonation | 227 ms, 32% | 156 ms, 100% |
| AWM | Detonation | 327 ms, 72% | 263 ms, 106% |
| SV-98 | Warfare | 344 ms, 73% | 329 ms, 89% |
| R93 | Warfare | 314 ms, 94% | 314 ms, 94% |
| M700 | Warfare | 249 ms, 34% | 189 ms, 89% |
| AWM | Warfare | 344 ms, 84% | 308 ms, 106% |

**Player feedback (relayed by the user, 2027-01-02):** the fastest build is overkill; both M700 test builds (movement sway 0.58 and 0.62) have a wobbly reticle while moving; players want suppressors. The goal becomes steadiness for holding a corner against quickness. Certified, Operations, 3/7 locked, budget 400,000, speed alone (`snapPace`) under a movement sway limit, ADS time:

| Gun | ≤ 0.8 | ≤ 0.5 | ≤ 0.45 | ≤ 0.4 | ≤ 0.35 |
|---|---:|---:|---:|---:|---:|
| SV-98 | 299 ms | 311 | 317 | 344 | 356 |
| R93 | 305 ms | 305 | 311 | 317 | 334 |
| M700 | 160 ms | 177 | 183 | 190 | 192 |
| AWM | 327 ms | 327 | 327 | 333 | 339 |

These runs allowed fire-rate barrels, which the site leaves out unless locked. **Under the site's default part rules** (any sight, default budget): SV-98 287 ms at ≤ 0.8 and 305 at ≤ 0.45; M700 150 and 167; AWM 263 and 277; R93 256 ms at ≤ 0.8, 277 at ≤ 0.7, 367 at ≤ 0.65, 399 at ≤ 0.5 and **no build at ≤ 0.45** (lowest 0.499; the Fission Long Barrel takes it to 0.344).

**Decided (user, 2027-01-02):** keep All-Round's own 0.8 ("so we can reuse existing code, its not that bad"), after ".45 seems usable" turned out to leave the R93 without a build. So the search above stands, recoil trade included, and nothing was added. If wobble comes up again: speed alone (`quick` on `snapPace`, 1% precision) under 0.45 proves the M700's Max in 2.1 s on one WebAssembly thread; the same goal as a Custom list takes 19 s and leaves its Operations alternates open at 30 s.

**Known oddity:** in Detonation the R93's Balanced costs more than Min and aims slower (390 against 339 ms), because it buys less recoil. A speed-only goal would avoid that, but Min, Balanced and the alternates exist only for the trade (`solver/lean/src/trade.rs`).

## All-Round in Operations (2026-12-29)

All-Round returns up to three builds in total: Max and two alternates (user, 2026-12-22 and 2026-12-29).

- **Alternate 1 and 2:** what All-Round itself picks, tie-break included, among the builds that meet Max's limits (recoil, sway, 2.15 m/s if Max meets it, the user's own limits and budget) and differ in at least 3 main parts from every better result shown. The counting rules are [below](#operations-max-and-alternates-2026-12-22).
- The limits are never loosened to fill a place: with fewer than two alternates the result says why.
- **Certified:** no build that differs enough trades over 3% better, and every better result is certified too ([proof](pruning_proofs.md#all-round-alternates-2026-12-29)). Max's search ends first, so an alternate never costs Max its certificate.
- Weapons that fall back to Low Recoil keep its alternates.
- **Numbers** (site engine, 30 s, one thread, 121 cases, four at once): every result certified; total 328 s, worst 20.2 s (SVCH with a barrel kit), against 129 s and 7.3 s for Max alone and 432 s and 25.3 s with one solver call per result. Of the 86 cases with an All-Round build, 71 show three builds, 5 two and 10 one.

**What the 3% means** (user, 2026-12-29): the best trade is proven to 1%. The build shown is within 3% of it: the steadiest of those that trade within 2% of the best one found, down to 28% of a stock AKM's felt recoil (44% of own stock). The page says this under the certificate, and says "found so far" when the tie-break is open.

## Standard for new presets (user, 2026-12-29)

How a preset finds its three results, so that a new one starts from the fastest method known. Both presets that score a trade follow it.

| | Operations | Detonation |
|---|---|---|
| Results | Max, Alternate 1, Alternate 2 | Max, Balanced, Min |
| Solver calls | one (`quick.apart`, `trade_alternates`) | one (`quick.tiers`, `trade_tiers`) |
| Handed on | proven floors (`foot`, `none`), builds seen, and the tables and tree from Alternate 1 to 2 (`Carry`) | Max's proof (`known`), and one tree over all prices |

- **Max first,** searched as if alone, and printed as finished (`held`). A stop or the time limit then never costs it its certificate.
- **Prepare once.** Tables and dominance took up to a third of the time of separate calls.
- **Hand on only what is proven for the smaller set,** and add the argument to the [proofs](pruning_proofs.md#all-round-alternates-2026-12-29).
- **A score that is one plain number** (Custom) uses `Stage::Top` instead: one walk that keeps all three results.
- **Low Recoil** keeps its own method (`quick_alternates_search`). Its time is proof: given each least recoil in advance, its searches were no faster (36 guns, native: 8.3 s without, 11.3 s with).

## Auto budget (2027-01-02)

Operations, **Auto budget** checked (the default; user): no price cap, and three builds, shown cheapest first. Unchecked, the typed budget and the alternates below apply.

| | Max | Min | Balanced |
|---|---|---|---|
| All-Round | cheapest build that trades within 3% of the best | cheapest within All-Round's limits and no slower than stock | furthest better than the line between Min and Max |
| Low Recoil | cheapest whose felt recoil is at most 3% above the least possible, under the [Quick](#quick-build-2026-12-26) build's sway limits | cheapest with 60% of Max's improvement | the same line |
| Custom | cheapest whose first stat is within 3% of the best | cheapest with 60% of Max's improvement | the same line |

- **All-Round's Max is the cheapest, not the steadiest,** of those within 3%. Its recoil, sway and climb limits hold. What is proven: it is within 3%, and no cheaper build is within 1.7%; the rest is how finely the best trade (1%) and the price search (0.2%) compare. Min and Balanced follow [Detonation's rules](#all-round-in-detonation-2026-12-28), steadiness included.
- **A Custom goal with a stock value of 0 or less** has no scale, so it returns Max only, the best build at any price. A missing Min or Balanced says why.
- The 3% is the user's; felt recoil and the first stat as its measure are our reading, approved with the design.
- Code: `solveAllRound` and `solveNearly` in `tools/rust_core.mjs`; [proof](pruning_proofs.md#auto-budget-2027-01-02); [design](../superpowers/specs/2027-01-02-auto-budget-and-minimums-design.md).

## Operations: Max and alternates (2026-12-22)

With a typed budget Operations returns no Balanced or Min: the player sets the price. It returns **Max** and up to two **alternates**, each the best build that differs from every better result in at least 3 main parts. Detonation keeps Max, Balanced and Min; Warfare keeps Max only.

- **Budget** on the page is the total, weapon included (default 500,000). The solvers and tools still take the attachment budget: the page subtracts the weapon's price.
- **Counts as a difference:** barrel, handguard, stock, pistol grip, muzzle, foregrip, bipod, magazine capacity, and any other socket not listed below, even at an equal score. Linked parts count as one (stock and cheek pad; grip and its pieces).
- **Never counts:** patches and handguard panels, sights and risers, lasers and lights, rail parts, mag assists, magazines of the same size, charms, tuning, the same part in another slot of its kind, and parts with identical stats and price.
- Fewer than two alternates: the result says why. The rules are `tools/build_difference.mjs`; the [proof](pruning_proofs.md#operations-alternates-2026-12-22).
