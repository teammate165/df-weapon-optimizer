# Workshop UI overhaul before launch

Status: approved and built locally (2026-12-22).

## Why

The user's complaints, in order: the calibration menu, an unclear workflow, and buttons that do not stand out at a glance. Also asked for: stat menus that follow the substat families, and attachment effects that are not clipped.

**Goals:** adjust a part without covering the page; always one obvious next action; controls recognisable at a glance; no clipped effects.
**Non-goals:** solver, scoring, request, export-data or saved-build format changes; new stats; deployment (separate request).
**Would be a failure:** calibration harder to find than today, or the Optimizer losing its own space.

## Approaches

| | Trade-off | Verdict |
|---|---|---|
| A. Calibrate as a third tab | Nothing covered | Rejected by the user: more hidden, breaks up the Optimizer's space, and the optimizer already calibrates |
| B. Sliders with the selected part | Needs room in the parts panel | **Picked**, using the space of the weapon facts block, which moves to Performance |
| C. Guided steps | Clearest for newcomers, slower for regulars, largest rebuild | Not picked |

## Calibration (Builder)

- Remove the Calibrate button and `#calibration-dialog`. A Calibration section sits under the parts list and shows the equipped part of the selected slot: its sliders, value, response-curve button, and a Reset for that part.
- Under the sliders: the stats this part's tuning changes, compared with the same build with this part at default tuning. Reuse `statChanges`, so the colours mean better or worse. Main stats first, then sub stats; the list wraps. At default tuning it says so.
- No tunable part in the slot: the section is hidden. While previewing another part: "Equip to calibrate".
- Dragging keeps today's live update, including ignoring stale answers and keeping slider nodes in place.
- Slot tiles show the part's tuning (`Tune 50 / -20`; the slider names are in the tile's tooltip, as they do not fit). In the Optimizer they show the previewed result's tuning, read-only.
- Damage, fire rate, velocity, magazine and range sit beside the weapon name, large, in both the Weapon and Recoil views (user, 2026-12-22: the Performance heading was too obscure). The weapon picker is that panel's title. The header and tab bar are one bar, status messages sit under the weapon name, Operations shows when prices update, and Search details shows the elapsed time (user, 2026-12-22).
- Phone: the section is in the Parts pane; the changed-stats list gives the feedback there, since Performance is another pane.

## Workflow

- Tabs read Builder and Optimizer, without 01/02: they are two ways to make a build, not steps.
- One solid green button at a time. Builder: Equip, only while a different part is previewed. Optimizer: Generate; once results exist, Apply build, and Generate becomes a quieter "Search again".
- Node count and model hash move into a collapsed "Search details". *Certified* / *Best found* stays visible.
- Apply build still opens the Builder.

## Controls and readouts

- Controls get a lighter raised fill, a visible border, and hover and pressed states. Plain information (stat cards, option groups, result figures) loses its box and uses spacing and dividers.
- Keep (blue), exclude (red) and part rarity colours stay. Keyboard focus rings stay.
- Rewrite `builder/style.css` by component instead of by layered override, and update `docs/builder/ui_standards.md`.

## Attachment effects

- Part rows grow to fit: the fixed 76px height and the two-line cut on effects and part names in the list go. 76px becomes the minimum. A stat name and its value never split across lines.

## Stat menus

- Custom's "Add stat" and "Add limit" use `<optgroup>`: Control, Handling, Stability, Accuracy, Range (velocity, ADS spread, as in the client) and Weapon (fire rate). Perceived recoil sits above the groups.
- One family table in `builder/detailed-stats.mjs` serves both menus and `familyConflict`. Hit gun sway is listed under Stability, as in the game's panel, but stays out of the conflict rule because Stability points do not move it.
- In Custom, a new stat starts in the direction that agrees with its family's entries already in the list. Flipping one afterwards can still conflict; the existing message covers that.
- Limits keep their fixed directions, so they need no conflict rule.

## Checks

- Browser tests: sliders appear for a tuned part and update stats; changed-stats colours match better/worse; no clipped effects in the parts list; one primary button before and after a search; grouped menus; added stat follows its family. Update the existing tests that open the calibration dialog.
- Layout at 1920, 1440, 1366, 1024 and 390 px wide: no clipped controls, no page-level horizontal scroll.
- Existing suites: portable, data and browser. Solver files are not touched, so no solver benchmarks beyond those suites.

## Left to the builder

Exact colours, spacing and type sizes within the rules above; wording of small helper texts.
