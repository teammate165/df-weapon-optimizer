# What recoil buys: speed at each recoil level (2026-12-27)

Step 1 of the [acceptable recoil study](../superpowers/specs/2026-12-27-acceptable-recoil-design.md). Script: [acceptable_recoil_tables.mjs](acceptable_recoil_tables.mjs) `<weapon> <out.json>`. All 66 solves certified, native replay identical.

**Most of the speed comes early, then more recoil buys almost nothing.** The working limit at 1.5x is [35% felt recoil](#akm-again-smooth-barrel), checked at that level on the AKM only; at 3x it is about 25% ([M4A1](#zoom-check-2026-12-27)).

- **Setup:** Operations, stock fire rate, no budget, Holographic Sight on every build, `perceived-v6`, Quick's sway limits.
- **Level:** felt recoil as a share of a stock AKM's; the score is 100 × level².
- **Speed:** half ADS time plus sprint-to-fire, half ADS movement speed. Each build is within 2% of the fastest possible, so small reversals between rows are noise.
- **Corrected 2026-12-27:** the first tables were solved without sprint-to-fire: the script exported the model before adding it, so only the reported speed had it. Fixed and all solves repeated. The 30% builds, the AKM at 36.5% and the M14 at 37.8% played in game are certified for the site's measure (ADS time and movement only); their recoil and the ratings are unaffected.

## Share of the possible speed gain

0% is the gun's steadiest build, 100% its fastest build in the tables below. "–": below the gun's steadiest build or above its stock recoil.

| Felt level (score) | M4A1 | AKM | MP5 | Vector | M249 | M14 |
|---|---:|---:|---:|---:|---:|---:|
| 0.15 (2.2) | 42% | – | – | – | – | – |
| 0.20 (4.0) | 76% | – | – | – | – | – |
| 0.25 (6.2) | 90% | – | – | – | 84% | – |
| 0.30 (9.0) | 96% | – | 73% | 54% | 94% | – |
| 0.35 (12.2) | 98% | 33% | 89% | 80% | 97% | 54% |
| 0.40 (16.0) | 100% | 76% | 97% | 90% | 98% | 80% |
| 0.45 (20.2) | 99% | 86% | 98% | 97% | 99% | 90% |
| 0.50 (25.0) | 99% | 91% | 100% | 99% | 100% | 95% |
| 0.55 (30.3) | 100% | 92% | 100% | 100% | 100% | 97% |
| 0.60 (36.0) | 100% | 95% | – | 100% | 100% | 98% |

## M4A1 ladder in game (2026-12-27)

Five builds alike in ADS time, sprint-to-fire, movement speed and nearly in sway ([setup](../superpowers/specs/2026-12-27-acceptable-recoil-design.md#step-2-the-recoil-ladder-in-game)), played in shuffled order A to E without the scores. "Did you have to think about your reticle?"

| Felt level (score) | Build | Pattern / shake / kick | Answer (user) |
|---|---|---|---|
| 25% (6.3) | A | 2.0 / 1.4 / 2.9 | "barely" |
| 32.5% (10.5) | E | 4.4 / 2.4 / 3.8 | "barely" |
| 40% (16.0) | C | 7.6 / 3.5 / 4.9 | "yes but less than D, vertical jitter was starting to be annoying" |
| 47.5% (22.6) | D | 9.0 / 8.6 / 5.0 | "yes, combination of camera shake and gun kick was messing me up" |
| 53% (28.3) | B | 7.7 / 15.7 / 4.9 | "yes and more than D, the camera shake probably was annoying, gun kick was quite obvious and throwing me off target" |

- **The answers follow the score's order**, with the two steadiest tied.
- **The limit is between 32.5% and 40%** (score 10.5 to 16), if "barely" is acceptable. No build was a plain "no".
- **Limits:** one player, one gun, one round; part names were visible. Client version and place not recorded. The two loosest builds are also the ones with the most camera shake, so they do not separate shake from the total.

### Zoom check (2026-12-27)

**Result (user, 3x):** "had to pay attention to E, A was acceptable". Zoom lowers the limit, but by less than its size: at 3x it lies between 25% and 32.5%, against 32.5% to 40% at 1.5x. If the limit falls as a power of zoom, that power is below about 0.7; full on-screen scaling (power 1) would have made A a clear "yes". One round, not blind; client version, place and distance not recorded.

The user thinks A and E tied because the sight was at 1.5x, and chose 3x to make the effect hard to miss. Test: A and E again with the Viewpoint 3x Scope (default sliders). Recoil, sway, sprint-to-fire and movement speed stay within 1% in the model; ADS time is 12 to 13 ms longer on both. The housing also changes, equally on both. Written before play:

- **If on-screen movement is what counts,** 3x doubles it against 1.5x. A (25%) then looks like 50% did, between D and B; E (32.5%) looks like 65%, worse than any build played. Both "yes", E clearly worse. The limit would be a felt level times zoom: about 16 to 20% at 3x.
- **If both stay "barely",** zoom does not matter much and the level holds for every sight.
- **In between** (worse, but less than D and B were): zoom counts for less than its full size, and a 2x round would show how much.

## AKM and MP5 (2026-12-27)

Played at **2x**, not the 1.5x asked for, so the answers do not compare one to one with the M4A1's. Shuffled, scores not shown. Dummies at 40 m (named for the MP5); client version not recorded.

| Build | Felt level (score) | Pattern / shake / kick | Sideways / vertical kick, units | Answer (user) |
|---|---|---|---|---|
| AKM G | 34.9% (12.2) | 6.0 / 1.2 / 5.0 | 0.30 / 0.98 | "yes" |
| AKM F | 40.2% (16.2) | 8.0 / 2.0 / 6.2 | 0.53 / 0.73 | "sometimes, (though there is a weird pulldown at the start)" |
| MP5 I | 32.5% (10.5) | 1.6 / 0.7 / 8.2 | 0.57 / 0.94 | attention needed, but "miles better, at least the jitter doesnt exceed a dummy body hitbox at 40m" |
| MP5 H | 39.8% (15.9) | 1.6 / 2.0 / 12.3 | 0.70 / 1.15 | attention needed, "bouncing laterally wildly (+ fire rate making the effect worse)" |

- **One absolute score does not carry over yet.** The MP5 pair follows the score; the AKM pair is reversed.
- **At 2x, the AKM pair spoke against counting sideways kick double.** G has the same barrel type and kick as the build preferred in the [horizontal kick test](../optimization/recoil_generator.md#horizontal-kick-test-2026-12-27), and lost here. No sideways weight from 1 to 2 puts F ahead: at 1 the two are near level (17.3 / 16.6), at 2 they are 16.2 / 12.2. Zoom, sight and drill differ from that test.
- **Repeat at 1.5x (user, same day): G wins.** "i can see F is slightly bouncier, i would prefer G as it requires less attention from me though the kick animation is abit weird"; "the annoying thing is sideway jumps". This agrees with the score and the [horizontal kick test](../optimization/recoil_generator.md#horizontal-kick-test-2026-12-27), so sideways kick stays doubled. The flip at 2x is not explained (zoom or play order).
- **Plain kick (both axes equal) orders this round:** F 0.90, G 1.03, I 1.10, H 1.35. Seen after the fact, on four builds.
- **Fire rate between guns is not in the score:** kick fades relative to the gun's own stock fire rate, so an 820 RPM gun and a 600 RPM gun with the same kick score the same.
- **The pulldown on F:** the model has no downward shot. Both patterns climb most on shots 1 to 4 (F 0.49 to 0.74 per shot, then about 0.3), F about 19% more than G. That may be the early pull the user felt; not confirmed.
- **Lead, not tested:** a cap on kick beside the total. The MP5's steadiest build has a kick term of 5.4, already above M4A1 C's 4.9 ("yes") and E's 3.8 ("barely").

## 30% on three guns

Proposed by the user. The certified 30% builds of the [tables below](#per-gun), Holographic Sight at 1.5x; the AKM and M14 cannot get that low. Written before play: if sideways kick sets the limit on fast guns, the M249 (0.41 units, near M4A1 E's 0.43) is "barely" or better, and the Vector (0.51) and MP5 (0.54) are "sometimes" or "yes" (M4A1 C: 0.49, "yes"). If all three are fine, one 30% level works for every gun that can reach it. These builds also aim about twice as fast as the ladder's and sway more.

Played 2026-12-27 (client version not recorded). The prediction was wrong on all three guns:

| Gun | Rating | Sideways / vertical kick | Spring part of vertical kick | Climb per shot: average / spread | First two steps | Fire rate |
|---|---|---:|---:|---:|---:|---:|
| MP5 | "acceptable, slightly better than Vector" | 0.54 / 0.77 | 0.28 | 0.24 / 0.09 | 0.32, 0.47 | 820 |
| Vector | "comfortable taking my eyes off" the reticle | 0.51 / 0.42 | 0.25 | 0.32 / 0.14 | 0.45, 0.54 | 1091 |
| M249 | "jiggles up and down too much, annoying and stands out" | 0.41 / 0.53 | 0.42 | 0.34 / 0.15 | 0.73, 0.73 | 858 |

- A sideways-kick limit is ruled out at 1.5x: the two guns with the most sideways kick passed and the one with the least failed.
- Neither does total vertical kick explain it: the MP5 has the most and rated best.
- Two explanations are left for the M249, both unproven. **Climb:** its first two steps are the largest of the ten builds compared, about twice its later ones. **Spring kick:** 0.42 against 0.25 to 0.28 on the two that passed; but M4A1 A has 0.43 and was "barely", so spring kick alone does not explain it.
- One 30% level therefore does not fit every gun.
- Asked which part of the burst jiggles, the user said "just the start", which fits the climb explanation.

### Would a lower limit dampen it? (open)

Proposed by the user. The first two steps against the average of the rest, over the certified builds up to 40%: M249 2.3 to 2.4 times, M14 1.8 to 1.9, MP5 1.75, Vector 1.6, AKM 1.3 to 1.7, M4A1 1.0. The ratio barely moves with the build on five of the six guns, so a lower limit shrinks the jump without removing it.

| M249 build | First two steps | ADS time |
|---|---:|---:|
| 30% (failed) | 0.73 | 166 ms |
| 25% | 0.60 | 230 ms |
| steadiest (20.9%) | 0.54 | 415 ms |

The Vector passed with 0.47 and 0.54. The MP5 (26.8%), Vector (27.2%), AKM (32.7%) and M14 (33.8%) cannot reach 25%, so a 25% limit needs a fallback. Candidate rule: 25%, or 12% above the gun's steadiest build if that is higher (MP5 30.0%, Vector 30.5%, AKM 36.6%, M14 37.9%). The 12% is chosen to keep the two builds that passed, not measured. Next: the M249's 25% build in game. Written before play: it is borderline, because its jump is still above the Vector's.

Second look by the user, before any 25% result was reported: "the m249 is not as bad now that i know the initial bullets are annoying". Taken as the 30% build (the build was not named). The rating softened once the jump was expected, so it is a mild objection, not a clear fail. Working rule now: 30%, or 12% above the steadiest build if that is higher; 25% stays the choice for 3x sights (M4A1 only). No opening-jump term in the score on this evidence.

### The fallback on the AKM and M14 (open)

Certified builds 12% above each gun's steadiest (`acceptable_recoil_tables.mjs`, levels 0.3662 and 0.3781), Holographic Sight at 1.5x.

| Gun | Felt recoil | ADS time (steadiest) | Sprint-to-fire | ADS movement | Sideways / vertical kick | First two steps, then average |
|---|---:|---:|---:|---:|---:|---:|
| AKM | 36.5% | 266 ms (331) | 150 ms | 2.78 m/s | 0.62 / 0.67 | 0.50, 0.52, then 0.39 |
| M14 | 37.8% | 319 ms (621) | 164 ms | 2.26 m/s | 0.55 / 0.55 | 0.79, 0.74, then 0.41 |

Written before play: the AKM's complaint, if any, is sideways jumps (more sideways kick than any 30% build); the M14's is the start of the burst (a larger opening jump than the M249's 0.73). Both "sometimes" or better keeps the rule; a "yes" means the allowance is too generous for that gun.

Played 2026-12-27: **both required attention on the reticle**, so the 12% allowance fails. AKM: "does a weird pulldown without my input, the sideway jolts are too obvious". M14 (with a 30-round mag, same score and pattern in the model): "jumps up quickly at the start and calms down towards the end", only vertical movement is the issue. Both complaints were the predicted ones.

### Does the score have a gap? (open)

- **Pass or fail at 1.5x held.** Of the builds given an absolute rating, everything up to 32.4% was "barely" or better (the M249 at 29.7% only on second look) and everything from 36.5% up needed attention. What failed is the fallback rule.
- **The order of the shots is invisible.** The pattern term uses only the total climb and the widest sideways point over 20 shots, not how much one shot differs from the one before.
- **The AKM shows it.** The Performance Barrel Combo swaps in its own recoil pattern: 0.71 up on its largest step, then down on three later steps (-0.09, -0.07, -0.09), sideways steps of about 0.2 that switch side. The model therefore does contain the pulldown the user felt. AKM F has another barrel and no downward shot, so its pulldown stays unexplained.

| Build | Rating | Felt recoil | Pattern term | Change from shot to shot (RMS) |
|---|---|---:|---:|---:|
| M4A1 A | barely | 25.1% | 2.0 | 0.066 |
| M249 | annoying start, then less so | 29.7% | 4.6 | 0.184 |
| Vector | comfortable | 29.9% | 3.1 | 0.191 |
| MP5 | acceptable | 30.0% | 1.9 | 0.142 |
| M4A1 E | barely | 32.4% | 4.4 | 0.082 |
| AKM G | preferred to F, no absolute rating at 1.5x | 34.9% | 6.0 | 0.099 |
| AKM, Performance barrel | attention | 36.5% | 5.2 | 0.246 |
| M14 | attention | 37.8% | 7.4 | 0.157 |
| M4A1 C | yes | 40.0% | 7.6 | 0.107 |

- The Performance barrel is the most uneven of all and still gets a smaller pattern term than G. But unevenness alone does not order the ratings (the Vector is second and was comfortable), so this is a lead, not a new term.
- Deciding test: two AKM builds at the same score and kick, one with the Performance barrel and one with G's Practical Long barrel.

### Uneven-pattern pair, AKM J and K (open)

G's barrel could not match the Performance barrel's sideways kick (about 0.3 against 0.55 or more), so J uses the Beaver Long barrel, which keeps the AKM's smooth stock pattern. Matched by search, not optimal builds. Same suppressor, Holographic Sight at 1.5x, no laser on either.

| | J (Beaver Long) | K (Performance) |
|---|---:|---:|
| Felt recoil (score) | 42.1% (17.8) | 41.9% (17.6) |
| Pattern / shake / kick terms | 8.2 / 1.5 / 8.1 | 8.2 / 0.8 / 8.6 |
| Sideways / vertical kick | 0.60 / 0.84 | 0.64 / 0.79 |
| First two steps | 0.59, 0.81 | 0.73, 0.75 |
| **Change from shot to shot (RMS)** | **0.124** | **0.337** |
| Largest change | 0.30 | 0.88 |
| ADS time, movement | 390 ms, 2.00 m/s | 391 ms, 1.99 m/s |
| Breathing / movement sway | 0.25 / 0.54 | 0.26 / 0.55 |

Not matched: K has 7% more sideways kick, J more camera shake and 6% more vertical kick, bullet speed 771 against 675 m/s. Written before play: K is clearly worse if unevenness matters. K clearly worse means the score needs a term for it; the same means the formula stays; J worse rules the idea out.

**Result (user):** "K worse, pull down then jolts up quickly"; "those jolts are most definitely undesirable". The score rates the pair as equal, so it does miss this. The user did not say how much worse.

### Is the AKM the odd one out? (2026-12-27)

**Yes, one barrel is.** All 50 full-auto recoil patterns the model can trace (Operations; 42 weapons' own and 8 that a part brings), 50 shots, stock sliders:

- **AKM Performance Barrel Combo** is the only pattern that repeatedly moves down: 3 of the first 19 steps and 16 of 49, down to -0.92 times its average climb, then up again.
- The AKM's stock pattern and the Practical Long barrel's have no downward step.
- **AN-94:** its only downward step (-0.02) is too small to matter. Its second shot climbs little (0.14 times average) and the third 1.57 times: one jump at the start, from its fast first two shots.
- Without a dip, the largest jumps between steps are the Vector's (0.9 times its average climb in 20 shots, 1.4 in 50; rated comfortable), the UZI's (1.0) and the SR-3M's (0.9).
- Not covered: weapons without a full-auto trace (single fire, burst, the FS-12), and the other two modes.

**Low Recoil already avoids the barrel** in its default search: Max and Quick for the AKM pick the Practical Long barrel (certified, 9.95 and 10.32), and banning the Performance barrel changes nothing. With the Holographic Sight locked the steadiest build does use it (10.7 against 11.0 without it), which is how it entered this study.

**Decision proposed:** no new term in the score. It would act on one barrel, and its size is unknown.

### AKM again, smooth barrel

The certified 35% build of the [corrected table](#akm): Practical Long barrel, felt 34.9%, ADS 282 ms, sprint-to-fire 134 ms, Holographic Sight at 1.5x. Written before play: better than the Performance build (36.5%), "barely" or "sometimes". "Barely" or better puts the limit at 1.5x at about 35% and gives the AKM a usable build; "yes" leaves the AKM without one, since its steadiest is 32.7%.

**Result (user):** "bounces up and down mostly, acceptable". The up-and-down complaint was expected from its vertical kick (0.97, the most of the builds compared). **Working limit at 1.5x: 35%**, with 36.5% (uneven barrel) and 37.8% (M14) the lowest levels that failed; 25% at 3x (M4A1 only). Not tested at 35%: every gun but the AKM. One player, one round per build, 40 m dummies.

## The rule (user, 2026-12-27)

"just use 30% for everything and allow up to 35% as a buffer". The M249's opening jump is accepted as "part of the weapon identity": no rule for such quirks. Wanted as its own preset for versatile weapons; Low Recoil stays for mid to long range (40 m+).

Reach, steadiest certified builds in Operations (stock fire rate, no budget, any sight), 41 of 70 catalog entries with a full-auto pattern on the common scale:

- **30% or less:** 32.
- **30 to 35%:** VSS 30.1, PKM 30.4, M250 30.9, RM277 31.1, AKM 31.5, Bizon 32.7, M14 33.7.
- **Above 35%:** ASh-12 36.4, G18 47.8.
- **No level:** 29 catalog entries (25 single fire, 3 burst, AS Val); their patterns are on other scales, so a share of a stock AKM means nothing for them.

**Preset "All-Round" (name chosen by the user):** fastest build at 30%; 35% if the gun cannot reach 30%; the best Low Recoil build if it cannot reach 35%.

**Trial of the rule** on the same 41 guns with today's solver and no Rust change (`recoil_max` and `quick`; ADS time, sprint-to-fire and movement; no alternates): all certified, ASh-12 and G18 fall back. Two solves per gun, the steadiest build and then the fast one. Native, four guns at once, 6 threads each: 35 of 39 second solves took under 10 s; the slowest were SCAR-H 38 s, RM277 and SMG-45 18 s, Thompson 11 s. The browser build was not timed. The site's 30 s limit is therefore the open risk.

**Open:** single-fire and burst weapons. Their pattern term covers one trigger pull and is relative to the gun's own stock, so they need their own in-game check.

### One search instead of two (2026-12-27)

The steadiest build is not needed first: the search can start at the 30% cap with no pace limit. On 5 guns that reach 30% the direct search certified, with felt recoil within 0.2 points of the two-step build. On 6 that do not, it proved "no build" in under 0.6 s (native, 6 threads); only then come the 35% cap and, last, the Low Recoil build.

**Browser build** (`solver.wasm`, one thread, 30 s, 8 guns at once, each gun started at the cap it needs, no alternates): 34 of 39 certified. Best found: SCAR-H, RM277, SMG-45, Thompson, K416. Close to the limit: MCX LT 30.6 s, CAR-15 26.5, SG552 26.2. Not timed there: the failed 30% attempt and the fallback. Natively the time goes to the last proof that nothing 2% faster fits (SCAR-H: 7 of 8 s, 24 threads); finding the build took 1 s there, 2 s on the Thompson and 7 s on the SMG-45.

### Burst and single fire in game (open)

Bolt actions are left out (user: other priorities and use). Six certified builds, Holographic Sight at 1.5x, Operations. "Own" is felt recoil as a share of the same gun's stock build, not of a stock AKM.

| Gun | Own level | ADS time | Sprint-to-fire | ADS movement | Sideways / vertical kick |
|---|---:|---:|---:|---:|---:|
| M16A4 steady | 34.9% | 354 ms | 227 ms | 2.07 m/s | 0.40 / 0.37 |
| M16A4 fast | 54.7% | 181 ms | 71 ms | 3.84 m/s | 0.82 / 0.88 |
| SR-25 steady | 35.0% | 294 ms | 192 ms | 2.30 m/s | 0.26 / 0.75 |
| SR-25 fast | 54.3% | 164 ms | 75 ms | 3.28 m/s | 0.34 / 0.91 |
| M1014 steady | 49.9% | 369 ms | 189 ms | 2.36 m/s | 1.15 / 0.92 |
| M1014 fast | 74.7% | 197 ms | 61 ms | 3.36 m/s | 2.06 / 1.65 |

Written before play: SR-25 both fine; M16A4 steady fine, fast "sometimes" for its kick; M1014 fast "yes", unless its sight settles between shots. Not matched: the fast M16A4 is suppressed, the steady one has a brake (flash and sound differ).

**Result (user, 2026-12-27):** "m16a4 is acceptable", "sr25 good", "m1014 fast initial kick is too strong, breaking target acquisition". Read as both M16A4 and both SR-25 builds; the steady M1014 was not named. The M16A4 did better than predicted, the other two as predicted.

**Candidate rule for guns without a full-auto pattern: 55% of the gun's own stock recoil**, else its best Low Recoil build. Trial in Operations without the four bolt-action rifles and the bow, any sight, one thread, 20 s: 17 of 24 catalog entries reach 55% (14 fast builds certified; MK4, S12K and SVD Best found). Below their reach: both FS-12 entries, Lever-Action, QSZ-92G, 93R, G17, M1911. Open: the M1014 at 55%, whose sideways kick (1.4 to 1.5) lies between the two builds played (1.15 and 2.06).

**Later the same day (user):** "the 55% m1014 build is good", but "the ads times are so fast already that i would prefer 40 or 45%, m16a4 jolts unexpected once every couple of burst". **Rule now: 45% of own stock recoil, up to 55% if 45% is out of reach,** else the best Low Recoil build. Same trial: 15 of 24 reach 45% (11 certified in 20 s; M16A4, MK4, SR-25 and SVCH Best found), the M870 and Desert Eagle use 55%, the same 7 fall back.

| Gun | ADS time at 55% | at 45% |
|---|---:|---:|
| M16A4 | 181 ms | 208 ms |
| SR-25 | 150 ms | 194 ms |
| SKS | 151 ms | 181 ms |
| S12K | 224 ms | 293 ms |
| M1014 | 281 ms | 372 ms |

**The M16A4 jolt** fits its random kick, drawn anew for each shot (inferred, not measured). In the played fast build it reaches 0.73 sideways and 0.37 vertical, against 0.37 and 0.06 in the steady one; the AR SpecOps barrel brings the vertical part. The 45% build with the Holographic Sight drops that barrel: 0.50 and 0.09.

**Final (user, after seeing the cost at 45%):** "lets go back to 55%". Single-fire and burst guns use 55% of own stock recoil, else the best Low Recoil build; no 45% step.

## Proof of concept (2026-12-27)

The builder's objective menu has **All-Round** (`tools/all_round.mjs`; merged into `source` 2026-12-28, now live). It follows the rule above in one search per limit, starting at 30% (55% of own stock for burst and single fire), and returns the Low Recoil result when no limit can be met. The user accepted a 3% margin on speed, so a finished result reads "Certified: within 3% of the fastest". Speed is `snapPace`: half ADS time plus sprint-to-fire, half ADS movement speed. Breathing sway stays within 0.36° and movement sway within 0.8 ×. Bolt actions and the bow are refused.

- **Native solver, all 69 weapons, site settings, 3 threads each, seven at a time:** every weapon certified within 24 s except the four bolt actions and the bow, which are refused. Ten entries fall back to Low Recoil: ASh-12, both FS-12, M14, Lever-Action, QSZ-92G, G18, G17, 93R and M1911.
- **The budget matters:** within the site's budget the M14 falls back and the MK47 needs the 35% limit. Without one they reach 35% and 30%.
- **Browser (WASM, 30 s), Chrome:** MP5 certified; the SR-25 and M4A1 ran out of time and read Best found. An earlier run outside the builder certified 38 of 39 full-auto guns, M4A1 in 16 s; the difference is not explained yet. Use Rust (local) for testing.
- **Low Recoil:** the extra solver steps made its searches 15% slower in total (303 to 350 s, no certificate lost), so only All-Round's request turns them on (`quick.pairs`). With them off: 69 of 69 certified, time ×1.00 against the old solver.
- **Checks passed:** `verify_rust` 28 of 28, the changed-code tests, `tests/all_round.mjs`.
- **Missing:** alternates, a saved All-Round build loads as Low Recoil, Detonation and Warfare not tried.

## Per gun

### M4A1

Stock: score 41.3, ADS 302 ms, sprint-to-fire 209 ms, ADS movement 1.91 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 2.1 | 500 ms | 348 ms | 1.21 m/s | 0.16° / 0.38 × | none |
| 0.15 | 2.2 | 386 ms | 236 ms | 1.84 m/s | 0.18° / 0.43 × | PEQ-2 Red Laser-Light Combo |
| 0.20 | 4.0 | 245 ms | 134 ms | 2.63 m/s | 0.26° / 0.62 × | PEQ-2 Red Laser-Light Combo |
| 0.25 | 6.2 | 195 ms | 89 ms | 3.23 m/s | 0.25° / 0.67 × | PEQ-2 Red Laser-Light Combo |
| 0.30 | 8.9 | 162 ms | 67 ms | 3.43 m/s | 0.27° / 0.72 × | PEQ-2 Red Laser-Light Combo |
| 0.35 | 11.7 | 147 ms | 63 ms | 3.47 m/s | 0.25° / 0.67 × | PEQ-2 Red Laser-Light Combo |
| 0.40 | 15.5 | 131 ms | 63 ms | 3.48 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 15.4 | 133 ms | 63 ms | 3.48 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.50 | 15.4 | 133 ms | 63 ms | 3.48 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.55 | 17.3 | 130 ms | 63 ms | 3.48 m/s | 0.27° / 0.72 × | PEQ-2 Red Laser-Light Combo |
| 0.60 | 20.6 | 125 ms | 63 ms | 3.47 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |

### AKM

Stock: score 100.0, ADS 327 ms, sprint-to-fire 209 ms, ADS movement 1.83 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 10.7 | 331 ms | 211 ms | 2.01 m/s | 0.25° / 0.59 × | none |
| 0.35 | 12.2 | 282 ms | 134 ms | 2.26 m/s | 0.23° / 0.61 × | PEQ-2 Red Laser-Light Combo |
| 0.40 | 16.0 | 216 ms | 82 ms | 3.09 m/s | 0.28° / 0.67 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 18.5 | 204 ms | 79 ms | 3.58 m/s | 0.34° / 0.68 × | none |
| 0.50 | 22.6 | 195 ms | 69 ms | 3.69 m/s | 0.36° / 0.80 × | none |
| 0.55 | 27.4 | 165 ms | 63 ms | 3.30 m/s | 0.31° / 0.72 × | PEQ-2 Red Laser-Light Combo |
| 0.60 | 33.6 | 161 ms | 63 ms | 3.44 m/s | 0.33° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.65 | 40.6 | 147 ms | 63 ms | 3.44 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.70 | 43.3 | 141 ms | 65 ms | 3.42 m/s | 0.30° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.75 | 45.2 | 141 ms | 64 ms | 3.43 m/s | 0.33° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.80 | 47.2 | 131 ms | 63 ms | 3.30 m/s | 0.36° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.85 | 61.9 | 122 ms | 63 ms | 3.30 m/s | 0.34° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.90 | 47.6 | 130 ms | 63 ms | 3.30 m/s | 0.36° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.95 | 61.4 | 123 ms | 63 ms | 3.30 m/s | 0.34° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 1.00 | 61.4 | 123 ms | 63 ms | 3.30 m/s | 0.34° / 0.78 × | PEQ-2 Red Laser-Light Combo |

### MP5

Stock: score 33.9, ADS 250 ms, sprint-to-fire 109 ms, ADS movement 2.53 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 7.2 | 352 ms | 132 ms | 2.26 m/s | 0.22° / 0.51 × | none |
| 0.30 | 9.0 | 207 ms | 54 ms | 3.52 m/s | 0.24° / 0.63 × | PEQ-2 Red Laser-Light Combo |
| 0.35 | 12.1 | 160 ms | 36 ms | 3.69 m/s | 0.27° / 0.63 × | PEQ-2 Red Laser-Light Combo |
| 0.40 | 15.8 | 142 ms | 34 ms | 4.03 m/s | 0.21° / 0.51 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 20.1 | 127 ms | 32 ms | 3.92 m/s | 0.27° / 0.63 × | PEQ-2 Red Laser-Light Combo |
| 0.50 | 21.2 | 127 ms | 32 ms | 4.05 m/s | 0.27° / 0.63 × | PEQ-2 Red Laser-Light Combo |
| 0.55 | 21.2 | 127 ms | 32 ms | 4.05 m/s | 0.27° / 0.63 × | PEQ-2 Red Laser-Light Combo |

### Vector

Stock: score 37.1, ADS 233 ms, sprint-to-fire 109 ms, ADS movement 2.60 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 7.4 | 314 ms | 129 ms | 2.35 m/s | 0.16° / 0.38 × | PEQ-2 Red Laser-Light Combo |
| 0.30 | 9.0 | 205 ms | 66 ms | 2.91 m/s | 0.27° / 0.70 × | PEQ-2 Red Laser-Light Combo |
| 0.35 | 12.2 | 176 ms | 46 ms | 3.70 m/s | 0.24° / 0.65 × | PEQ-2 Red Laser-Light Combo |
| 0.40 | 15.1 | 148 ms | 36 ms | 3.84 m/s | 0.28° / 0.56 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 18.6 | 131 ms | 34 ms | 4.08 m/s | 0.28° / 0.65 × | PEQ-2 Red Laser-Light Combo |
| 0.50 | 23.6 | 122 ms | 33 ms | 4.06 m/s | 0.34° / 0.76 × | PEQ-2 Red Laser-Light Combo |
| 0.55 | 26.9 | 121 ms | 32 ms | 4.09 m/s | 0.31° / 0.70 × | PEQ-2 Red Laser-Light Combo |
| 0.60 | 25.1 | 121 ms | 32 ms | 4.08 m/s | 0.36° / 0.80 × | PEQ-2 Red Laser-Light Combo |

### M249

Stock: score 69.5, ADS 367 ms, sprint-to-fire 250 ms, ADS movement 1.71 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 4.4 | 415 ms | 259 ms | 1.57 m/s | 0.17° / 0.41 × | none |
| 0.25 | 6.2 | 222 ms | 82 ms | 3.00 m/s | 0.27° / 0.71 × | PEQ-2 Red Laser-Light Combo |
| 0.30 | 8.9 | 168 ms | 75 ms | 3.19 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.35 | 11.9 | 145 ms | 75 ms | 3.19 m/s | 0.26° / 0.76 × | PEQ-2 Red Laser-Light Combo |
| 0.40 | 15.0 | 134 ms | 75 ms | 3.19 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 17.5 | 139 ms | 75 ms | 3.32 m/s | 0.32° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.50 | 22.8 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.55 | 22.8 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.60 | 22.9 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.65 | 22.8 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.70 | 22.8 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.75 | 22.8 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.80 | 22.9 | 132 ms | 75 ms | 3.32 m/s | 0.29° / 0.80 × | PEQ-2 Red Laser-Light Combo |

### M14

Stock: score 73.3, ADS 339 ms, sprint-to-fire 230 ms, ADS movement 1.93 m/s.

| Level | Score used | ADS time | Sprint-to-fire | ADS movement | Breathing / movement sway | Laser or light |
|---|---:|---:|---:|---:|---:|---|
| steadiest | 11.4 | 621 ms | 405 ms | 1.26 m/s | 0.15° / 0.39 × | Dawn Angled Flashlight Grip |
| 0.35 | 12.2 | 396 ms | 241 ms | 2.08 m/s | 0.19° / 0.58 × | Dawn Angled Flashlight Grip, PEQ-2 Red Laser-Light Combo |
| 0.40 | 15.9 | 293 ms | 132 ms | 2.74 m/s | 0.23° / 0.67 × | PEQ-2 Red Laser-Light Combo |
| 0.45 | 19.8 | 232 ms | 90 ms | 3.05 m/s | 0.26° / 0.67 × | PEQ-2 Red Laser-Light Combo |
| 0.50 | 24.0 | 207 ms | 72 ms | 3.26 m/s | 0.29° / 0.72 × | PEQ-2 Red Laser-Light Combo |
| 0.55 | 28.7 | 185 ms | 70 ms | 3.32 m/s | 0.29° / 0.72 × | PEQ-2 Red Laser-Light Combo |
| 0.60 | 34.1 | 169 ms | 68 ms | 3.28 m/s | 0.34° / 0.80 × | PEQ-2 Red Laser-Light Combo |
| 0.65 | 37.3 | 161 ms | 69 ms | 3.32 m/s | 0.31° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.70 | 48.1 | 150 ms | 68 ms | 3.33 m/s | 0.31° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.75 | 48.1 | 150 ms | 68 ms | 3.33 m/s | 0.31° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.80 | 48.1 | 150 ms | 68 ms | 3.33 m/s | 0.31° / 0.78 × | PEQ-2 Red Laser-Light Combo |
| 0.85 | 48.1 | 150 ms | 68 ms | 3.33 m/s | 0.31° / 0.78 × | PEQ-2 Red Laser-Light Combo |
