# Operations: one total budget, Max plus up to two alternates

Status: approved with changes by the user (2026-12-22): linked parts count as one, all three searched together, no 30 s target (research).

## Why

The player controls the build through the budget. In Operations, Balanced and Min only repeat what Max returns at a lower budget: in 10 of 10 certified checks (M4A1, CAR-15, K416, Vector, SR9), Max at Balanced's or Min's cost had the same score and cost. Those two results are better spent on other strong builds at the budget the player chose.

## What changes (Operations only)

- **Results:** Max, Alternate 1, Alternate 2. Balanced and Min are gone. Applies to Lowest Recoil and Custom, in WASM, Rust (local) and Coordinate passes.
- **Budget:** the field is named "Budget", defaults to 500,000 and includes the weapon price. Attachments get the budget minus the weapon price.
- **Weapon over budget** (AWM, 838,419): Run is refused with "The weapon alone costs 838,419". A weapon without a price is refused too, never treated as free.
- **Cost shown** on a result is the total, with weapon and attachments listed separately.

Unchanged: Detonation keeps Max, Balanced and Min (its mod cap is fixed). Warfare stays Max only.

## What makes an alternate different

Alternate 1 is the best build that differs from Max in at least 3 counted parts. Alternate 2 must differ in at least 3 from both. Ranking and ties are the same as Max's. If no such build exists, fewer results are shown, with the reason.

| Change | Counts? | Decided by |
|---|---|---|
| Barrel, muzzle, stock, foregrip, pistol grip and other main parts | Yes, even at an equal recoil score | user |
| Linked parts (a stock with its cheek pad, a pistol grip with its pieces) | Yes, but the whole group counts as 1 | user |
| Muzzle or foregrip on a changed barrel or handguard | Yes, separately from its host | user |
| Magazine with a different capacity | Yes | user |
| Magazine with the same capacity, including the default one | No | user |
| Patches: handguard panels on any rail, grip patches | No | user |
| Sights: optics, scopes, risers | No | user |
| Mag assists | No | user |
| Lasers and lights: swapped, moved, added or removed | No | user |
| Tuning only | No | user |
| The same part moved to another slot of the same kind | No | user |
| Parts with identical stats and price in the same slot | No (the solver already treats them as one) | user |

The rule is 3 everywhere, with no exception for weapons with few main parts (user). Their alternates may score clearly lower, so each alternate shows its score difference from Max.

Part kinds come from the client data already in the packs (socket and item type), never from name matching or per-weapon lists.

## Approaches

1. **One search for all three inside the Rust solver (chosen, user's idea).** A branch stays open while it could still beat Max, or beat Alternate 1 and differ enough from Max, or beat Alternate 2 and differ enough from both. Finding a better Max or Alternate 1 can change which builds are allowed, so a failing branch is parked, not dropped, and is tested again after such a change. The search ends when no open or parked branch passes any of the three tests, which proves all three. Speed is not measured yet.
2. **Re-solve from JavaScript with parts forbidden.** No Rust change, but proving "3 slots differ" needs many solves per alternate.
3. **One search per result, each from the root.** Simpler, but repeats the shared work. It is the fallback if parking uses too much memory.
4. **Pick alternates from builds Max happened to visit.** Nearly free, but they could never be certified.

## How it is built

- One shared JavaScript function gives each part its counted identity in a slot (or "not counted"). The model exporter passes these to Rust, and Coordinate passes and the native replay use the same function.
- Rust: Operations runs one phase for all three results. It keeps the best row per set of counted parts, so the three picks can be recomputed whenever a better build appears.
- If too many branches are parked, the search restarts from the root with the builds found so far, as the solver already does between phases.
- Rust: shortcuts that finish a branch early (pinned nodes, cheapest completion, patch packages) must respect the difference rule, or an alternate could be wrongly certified.
- The page subtracts the weapon price before it sends the request. The solver's budget stays attachments only, so command-line tools and earlier Max certificates keep their meaning.
- If time runs out, Max keeps its own label. An alternate is *certified* only if every earlier result is certified and no open branch could beat it; otherwise it is *Best found*.

## Checks

- Oracle: brute-force small Operations fixtures for both alternates, including a case with no valid alternate.
- Unit test of the difference rule: one case per table row.
- Native replay also recounts the differences.
- `verify_rust`: Detonation and Warfare certificates and every Operations Max unchanged. The Operations baseline is re-accepted only for the removed Balanced and Min rows.
- Browser: budget default and label, AWM refusal, result names, total cost, a WASM run.
- Time to certify all three results on the five weapons above, native and WASM, compared with today.

## Risks

- Slow proofs are accepted for now (user: this is research). WASM at 30 s may prove Max but not both alternates; measured and reported, not a gate.
- Weapon prices move daily on the live site, so the same budget can give a different build tomorrow.
- Not yet confirmed: which pack field gives magazine capacity. If a magazine has none, it is not counted.
