# Auto budget, and minimum velocity and range on the panel (approved by the user, 2027-01-02)

**Goal (user):** both items add controls to **Find a build**, so they share one layout that keeps the panel uncluttered. Minimums ship first, Auto budget second.

## Layout (A, picked by the user)

```
Budget with gun   [ 500,000 ]  [x] Auto budget (i)
YOUR MUST-HAVES
Min. velocity [up to 965] m/s   Min. range [up to 61.6] m
Fire rate ...   Magazine size ...   Sight ...
Suppressor ...             Lasers ...
```

- "Includes the weapon" becomes part of the Budget label, so Auto budget adds no line. The minimums add one row, in every mode, first under the must-haves: below Sight they were out of view on guns with fire-rate parts (user, preview).
- On a phone, or where Vietnamese is too long, the checkbox goes under the number.

Not picked: B, both minimums folded on a "Bullet" line. No taller panel, but one more click and easy to miss.

## Part 1: minimums (page only)

- Two optional number fields. Empty means no limit. They fill `stat_limits.velocity` and `stat_limits.effectiveRange`, which the solvers already support.
- **+ Add limit** no longer offers these two. Custom goals still do.
- **Grey text in the empty box (user):** the highest value this gun can reach, "up to 965". The solver works it out (Custom, that stat, higher) from the kept parts, exclusions, must-haves, budget and the other minimum, so it changes with them. While it is being worked out the box says "None".
- **Too high:** the box turns red, the line under it says "This gun reaches 965 m/s at most with your picks", and the search waits. The typed number is never changed.
- Sliders were considered and not picked: they cannot be set wrong, but need more room and are less exact.
- Changing the gun empties both fields, like the other must-haves; changing the mode keeps them.
- On a gun without the stat the field is off and says why.
- `#search-says` and the folded summary name them. They do not count under More options.

### When no build fits

- **Highlight the clash (user):** when a search proves that nothing fits, find a smallest set of settings that cannot hold together: leave out one at a time, and keep it out if there is still no build. Mark each field left in red, open More options if one is there, and name them above the button: "Velocity 965 and ADS time 250 clash."
- **Say what would work:** for a number in the set, the best value the others allow: "With ADS time 250, velocity reaches 624 at most."
- Every setting counts: both minimums, sub stat limits, minimum stats, budget, kept slots, exclusions, size, sight, suppressor and laser. Changing any marked setting clears the marks.
- There can be more than one clash; one is shown at a time. A search that only ran out of time proves nothing, so nothing is marked.
- **All-Round** does not fail when its own limits cannot be met: it shows the Low Recoil build. If a setting of the user's caused that, the note names it.

Measured 2027-01-02 (native, one thread, Operations, no real budget cap): both tops proven on all 70 guns, 0.14 s median and 0.32 s at worst each. On 67 one build reaches both. On 12 guns, proving a clash took 0.05 to 0.35 s and the best allowed value 0.05 to 0.39 s. All-Round still fits at top velocity on 11 of the 12; the Desert Eagle falls back to Low Recoil. In the browser (M250): both tops in 0.2 to 0.4 s, a three-way clash with its best values in 1.8 s.

## Part 2: Auto budget (Operations only)

- **Checked:** the budget field is greyed out and keeps its number; there is no cap. Unchecked: as today.
- **On by default (user).** So it is what most Operations searches run, and the gate below decides whether it can ship that way.
- **Info button (user)** beside the checkbox, like the ones at Suppressor and Laser: no price cap; Min is the cheapest build that is good enough, Max the cheapest that is nearly the best, Balanced the best value between them; clear the box to set a budget yourself.
- **Results:** Min, Balanced and Max, cheapest first, in place of Max and two alternates. Balanced and Max each say what they cost and gain over the cheaper one.

| | Max | Min | Balanced |
|---|---|---|---|
| All-Round | cheapest build whose trade is within 3% of the best | cheapest that meets All-Round's limits and is no slower than stock | furthest better than the line between Min and Max |
| Low Recoil | cheapest whose felt recoil is within 3% of the lowest, under its sway limits | cheapest with 60% of Max's improvement | the same line |
| Custom | cheapest whose first priority is within 3% of the best | cheapest with 60% of Max's improvement | the same line |

- The user set the 3% for Max, and Detonation's rules for the rest. Reading it as felt recoil for Low Recoil and as the first priority for Custom is Claude's proposal. A Custom goal that cannot be scaled against stock shows Max only, as in Detonation.
- **All-Round's Max is no longer the steadiest within 3% but the cheapest.** The recoil, sway and climb limits still hold.
- Equal builds are shown once, and a missing one says why. Each is *certified* or *Best found*.
- **Without a budget:** the price bar becomes a plain price, the over-budget warning stays off, and the summary says "Auto budget". A gun without an Operations price can be searched; only attachment prices are shown. Saves hold neither budget nor limits, so they do not change.
- Coordinate passes cannot do this, so it is off while Auto budget is checked.

**Solver:** All-Round's price search (`tiers` in `solver/lean/src/trade.rs`) stops when prices are rounded, which its comment says never happens in Detonation. It needs a search that compares true prices, plus a new "cheapest within 3%" goal. Both need an argument in `pruning_proofs.md` and brute-force oracle fixtures.

**Gate:** a prototype first, on a few guns including the SVCH (today's slowest), one thread, no budget. If all three do not certify in 30 s, stop and bring the numbers to the user before any checkbox is built.

## Left out

Auto budget in Detonation, a slider for the 3%, remembering either setting between visits.

## Done when

- **Part 1:** both fields work in all modes and three languages, are offered once, show the true top, a clash marks the settings that cause it, and are checked in a browser at desktop and phone width.
- **Part 2:** the gate passed, the oracle agrees, the user approved a local preview, it is released on request, and the rule is in `category_rules.md`.
