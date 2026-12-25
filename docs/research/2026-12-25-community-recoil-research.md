# What the Chinese community knows about kick (2026-12-25)

Searched for kick (开火时武器稳定性), camera shake and recoil mechanics. No published in-game measurement of kick against part factors was found. The user supplied the Bilibili and Tieba posts as PDFs; Zhihu blocked reading and videos were not watched, so this is not exhaustive.

| Source | Kind | What it adds |
|---|---|---|
| [dfttk](https://dfttk.com/battlefield/builder) builder code (`impact-model-6`) | model, validation not published | Bullet impact = recoil path + reticle offset (random kick, spring, translation, breath). Camera shake is not in it |
| [KimRasak/delta-force-weapon-analytics](https://github.com/KimRasak/delta-force-weapon-analytics) | data-mined | Same part factors as ours: CR Prism Hand Stop and Cardinal Stable Stock shake × 0.76, kick × 0.88; blames random kick, spring and shake for guns that "jump" |
| [Stat guide](https://www.vgover.com/news/140602) (2024-12-30) | opinion | Kick strongly affects where bullets land, camera shake mostly the view. Order: kick > sideways recoil > stability ≈ handling > vertical recoil |
| [Stability test, 格子的心脏](https://www.bilibili.com/opus/1008478790929612801) (2024-12-08) | CAR-15, four builds judged by eye against a fixed crosshair, no numbers | Kick parts lowered the sight's rise and tightened the bullet pattern; sideways kick and shake parts gave the least sideways shake. Guess: kick causes most of the random spread, camera shake a small part. Single-axis parts do not change the panel's kick number |
| [Control test, 非xiao](https://tieba.baidu.com/p/9274402159) (2024-11-18) | panel readings, M7, checked on MP5 and AKM | Recoil against added Control: about 2 points per Control up to +20, about 1 after. About kick: nothing |

## dfttk's build score

It scores what is left after the player controls recoil, over the shots of a burst:
- **Vertical and horizontal:** root mean square of the mean impact path after a simulated mouse pull with limited speed and reaction time.
- **Spread:** mean over shots of `hypot(sd x, sd y)` of the impacts, from random kick and breath.
- **"Recoil" preset weights:** vertical 4, horizontal 5, spread 5, breath 2, ADS 1. "Balanced": 3, 3, 3, breath 1, ADS 3.

Ours scores the uncontrolled pattern, camera shake and kick (60/25/15). The [red dot test](2026-12-25-kick-fade-and-sway-tests.md#red-dot-kick) supports the kick inputs both use.

## Our score against dfttk's (2026-12-25)

Eight guns in Operations, sliders at their defaults, no budget or minimum stats. Best found, not certified: part-by-part search from 24 starting builds per gun and score. dfttk's score here is its "recoil" preset without the ADS term (weight 1), run with its own simulation and stock reference values. "Improvement kept": how much of the best possible improvement over stock, by dfttk's score, our best build gets.

| Gun | Improvement kept | dfttk's build, sideways drift | dfttk's build, vertical drift |
|---|---|---|---|
| M4A1 | 96% | −24% | +8% |
| AKM | 91% | −21% | −23% |
| K416 | 97% | −19% | +14% |
| M7 | 98% | −19% | +16% |
| AK-12 | 99% | −24% | +39% |
| CI-19 | 86% | −62% | +31% |
| MP5 | 96% | −8% | −7% |
| QCQ171 | 92% | −40% | +25% |

- **The disagreement is sideways against vertical, not kick.** The foregrip differs on all eight guns: ours is the Dawn Angled Flashlight Grip on six, dfttk's mostly the Secret Order Bevel Foregrip or X25U Angled Combat Grip. Barrel, stock and sight mostly match.
- **Vertical kick at 1.3 ×:** four guns keep the same build and M7 ties. K416, AK-12 and MP5 change, by at most 0.5 points on our score (stock = 100). Not worth a new weight.
- **One-part test, CI-19:** Dawn Angled Flashlight Grip to Secret Order Bevel Foregrip changes vertical drift 0.210 → 0.308 (+47%), sideways 0.277 → 0.188 (−32%) and spread 0.069 → 0.065, in dfttk's simulation.

dfttk's [v3.27.0 notes](https://dfttk.com/battlefield/builder) (2026-11-27) say the model uses the game's kick, translation and breath values; they describe no in-game test.

## Foregrip tests in game (2026-12-25)

The user fired all three pairs in Operations; only the foregrip differs. A: Dawn Angled Flashlight Grip (less vertical). B: Secret Order Bevel Foregrip (less sideways). By feel, three guns, one player.

| Gun | User's pick | Our score (before) | dfttk's score | Flat sideways weight our score needs to pick B |
|---|---|---|---|---|
| CI-19 | B | A | B | 8.0 |
| AK-12 | B ("more comfortable to control") | A | B | 4.75 |
| K416 | about equal: A more active sideways "but not annoying", B vertical and "almost reaches the point of annoying" | A | B, by 0.1% | over 10 |

- **Cause:** our sideways multiplier was 1 below a sideways speed of 3, and good parts bring both guns below it (1.72 and 1.76), so sideways recoil counted no more than vertical.
- **A flat weight of 8 fits all three** and is [now the score](../optimization/recoil_generator.md#sideways-weight-2026-12-25). CI-19 needs about 8 or more, K416 about 10 or less (with the stock AKM reference moved to the same weight; the last column keeps the old reference).
- **Simulated pull rejected for the score:** the sideways weight AK-12 needs runs from 3.3 to 12.7 depending on the assumed reaction time (0.1 to 0.35 s) and how much pulls vary (0 to 30%). The player we assume would decide the build.
- B also has less kick on both guns (11 to 15% on our kick score), so sideways recoil may not be the whole reason.
