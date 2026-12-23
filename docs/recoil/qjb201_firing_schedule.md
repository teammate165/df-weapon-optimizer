# QJB201 recoil and firing schedule in DFTTK

Inspected 2026-11-23. Weapon ID `18040000004`. Modes are Operations (`sol`), Warfare (`mp`), and Detonation (`bd`). The findings below describe the served DFTTK implementation and the project's frozen solver. The source manifests identify the game build as `unknown`.

## Geometry and the firing clock

The Builder's 弹道图 passes the default and current **hip** `recoil.trajectory` arrays into `rn`. Each dot is a cumulative post-shot model point. The UI previews both layouts on a fixed 13.2-unit coordinate scale and reports how many shots fit. The attribute calculator defaults to 30 points. Its `f` walks the continuous recoil profile by shot index, switches to the loop when it exhausts the opening profile, and accumulates `x += horizontalValue × horizontalScale × GRecoil_H / 10` and `y -= verticalValue × verticalScale × GRecoil_V / 10`. The ADS array uses the same procedure and the ADS profile reference. The function receives no firing clock. The QJB201 hip and ADS continuous and loop arrays/scales match after normalizing upstream field names. Their first horizontal entries are -2.23, -2.88, -2.18 and -2.11 and their first vertical entries are 4.54, 6.8, 6.8 and 5.8, with scales 1 and 1.4.

The Shooting Lab uses the build's **ADS** array for per-shot impulses and the separate combat pack's resolved fire control for timers. It differences adjacent cumulative points, adds seeded jitter and records the current aim position before applying the new kick. Between shots it animates aim with smoothing. On each trigger press it resets the sequence index and starts after the greater of trigger delay and remaining cooldown, then schedules subsequent shots with browser timers and a 16 ms floor. These are modeled impact markers and timer requests. Actual browser callback timing can vary. Builder dots have no time axis. The lab reset is a site implementation detail.

- [DFTTK Builder](https://dfttk.com/battlefield/builder), [Builder UI bundle](https://dfttk.com/static/WeaponBuilderV3-D2Tw4qbx.js), [attribute calculator](https://dfttk.com/static/weaponBuilderV3AttributeCalculator-CiiKeeiU.js)
- [DFTTK Shooting Lab](https://dfttk.com/battlefield/builder/recoil), [lab bundle](https://dfttk.com/static/WeaponRecoilLab-BT3FNCxx.js), [combat resolver](https://dfttk.com/static/combatRuntimeV3-BzJw0ZGl.js)

## Schedule precedence and compatible builds

Stock Auto uses 76.4 ms per interval (785.340314 RPM) and a separate 50 ms initial trigger delay. Schedule selection starts with the weapon rule, filters mounted overrides by their mounted-item requirements and stably sorts them by ascending requirement count. Each eligible `replace` assigns the full rule list, `inherit` leaves it intact and `clear` empties it. With equal requirement counts the later applied writer wins. The lab's interval scale for destination shot `n` is indexed by `n-2`; the eight entries below cover intervals into shots 2–9, and the sustained scale starts on the interval into shot 10. Each interval is `60,000 / resolved RPM × scale`. The scales are unchanged by RPM modifiers. All actual reachable configurations here resolve to Auto.

| Item | Installed effect on the clock | Opening interval scales and sustained scale |
|---|---|---|
| `13020000529` Newtype Fang Short Barrel, slot 2 | `inherit`. An SDK `FireDelayTime` write removes the 50 ms startup delay. Base RPM unchanged with barrel alone. | No opening sequence by itself |
| `13120000380` HVK feed kit, slot 5 | `replace`. Blocks slot 2 and forces a host that exposes `72/47`. Zero modeled startup delay. | 1.233333267, 1.266666633, 1.3, 1.1875, 1.075, 0.9625, .85, .825 → .8 |
| `13390000006` Newtype High-Speed Gas Block | `replace` when the HVK kit is mounted. Separately scales base interval by .9 in sol/bd or .95 in mp. | 1.233333267, 1.266666633, 1.3, 1.20725, 1.1145, 1.02175, .929, .909 → .889 |
| `13390000007` Newtype Stable Gas Block | `replace` when the HVK kit is mounted. Separately scales base interval by 1.1 in sol/bd or 1.05 in mp. | 1.104, 1.117, 1.13, 1.025, .92, .815, .71, .69 → .67 |

Both inserts can also mount in the Fang barrel's `4/47`. In that context they still change the base RPM and apply their ordinary stat effects. The HVK prerequisite is absent, so the clock stays uniform. With the kit both inserts share `72/47` and replace the kit's schedule individually. Passing both IDs in either order directly to the resolver shows that the last equal-specificity writer wins, but that is an artificial resolver probe. A mount replay with barrel then kit evicts the barrel. Attachment names come from the local DFTTK Chinese locale. The kit itself is categorized as a magazine, and the upstream name is an internal placeholder.

For ordinary configurations the firing resolver uses the SDK interval and SDK delay. For these modeled replacements it switches to `legacySpecial`, with the schedule and the separate legacy trigger-delay field (zero here). The kit also has a raw `FireDelayTime=0` write. Do not infer that this SDK write is what the special-schedule branch reads. The combat runtime preserves precise legacy RPM in bd and rounds it for sol/mp. Its ordinary SDK path exposes exact cadence in all three modes. DFTTK's displayed RPM describes the base clock and does not capture the slow opening or Rust sustained intervals.

- [Live fire-control resolver](https://dfttk.com/static/weaponBuilderV3FireControl-BaoumsQ_.js), [destination-shot interval helper](https://dfttk.com/static/weaponBuilderV3Curves-DJCqgjhK.js), [live QJB201 combat pack](https://dfttk.com/data/releases/2b90898856fd025d-4b4db9668119/v3/packs/combat/weapons/18040000004.json)

## Detonation replay

Times below start at shot 1. Add the separately stated 50 ms to stock for trigger-relative offsets under a settled lab trigger. Clock figures are scheduled offsets in milliseconds. Endpoints are cumulative ADS model units, shot 20, no calibration or tactical effect enabled.

| Build | Base RPM | Shot 2 | Shot 9 | Shot 10 | Shot 20 | Shot 20 ADS (x, y) |
|---|---:|---:|---:|---:|---:|---|
| Stock | 785.340 | 76.400 | 611.200 | 687.600 | 1451.600 | (-5.28707, -12.92760) |
| Fang barrel | 785.340 | 76.400 | 611.200 | 687.600 | 1451.600 | (-4.73053, -11.56680) |
| HVK kit | 785.340 | 94.227 | 664.680 | 725.800 | 1337.000 | (-3.76284, -9.20065) |
| HVK + High-Speed | 872.600 | 84.804 | 617.568 | 678.696 | 1289.972 | (-3.76284, -9.20065) |
| HVK + Stable | 713.946 | 92.780 | 631.224 | 687.531 | 1250.599 | (-3.76284, -9.20065) |
| Fang + High-Speed | 872.600 | 68.760 | 550.080 | 618.840 | 1306.440 | (-4.73053, -11.56680) |
| Fang + Stable | 713.946 | 84.040 | 672.320 | 756.360 | 1596.760 | (-4.73053, -11.56680) |

Removing only schedule policies and rule arrays preserved every hip and ADS point for all seven valid cases per mode, with ordinary part effects retained. In sol/bd the inserts preserve their host's chart geometry. In Warfare High-Speed has an ordinary -8 Control modifier, and its HVK-hosted shot-20 endpoint shifts from (-3.76770, -9.21254) to (-4.59140, -11.22660). Stable has camera and kick effects among its ordinary effects, so equality of chart coordinates does not imply identical lab jitter or all recoil components.

## Frozen and local comparison

The live v3 manifest resolved release `2b90898856fd025d-4b4db9668119`; local and the Detonation proof sweep freeze use `09f820e0d3ada199-a77003c3f09d`. Both publish data version `20261108-an94-bd-shop.1`, with distinct manifest hashes. The four part records, treatment of their intervals and build replay outputs agree in the relevant tested paths. Local and frozen `timedRecoil` use precise RPM, agree with one another, and match the lab's Detonation timestamps relative to shot 1. In Operations and Warfare, DFTTK's special combat branch uses rounded RPM, so its timers can differ slightly from the local precise-RPM model. Local timing attaches timestamps to ADS chart points and uses the previous cumulative point as a pre-shot proxy. It starts at shot 1 without modeling lab timer smoothing, jitter or trigger resets. SQLite was read in read-only mode and has all 12 part/mode catalog rows and exact stock RPM in all modes. Its base-weapon rows do not encode these attachment-dependent replacements. Use the build and combat packs for the actual rules.

The pinned AVA-2568 revision `8b2ff857d8b6ce08715c8b4541d4b73253ec8318` corroborates the recoil profiles and four part IDs. The QJB201 table's Fang reference candidate includes High-Speed in `4/47` with displayed 873 RPM. Do not read that as evidence of the HVK opening sequence. The DFTTK combat pack and resolver establish the sequence. For a proof bound that depends on timed recoil, ordinary branches still need to account for insert-driven RPM changes even though their opening sequence stays empty. See [M250 and QJB 201 proof stalls](../archive/sweeps/m250_qjb201_proof_stalls.md) for the subsequent solver integration.

- [Live v3 manifest](https://dfttk.com/data/v3/manifest.json), [live shared core](https://dfttk.com/data/releases/2b90898856fd025d-4b4db9668119/v3/packs/build-shared/cores/18040000004.json)
- [Upstream weapon table](https://github.com/AVA-2568/delta-gun-tierlist/blob/8b2ff857d8b6ce08715c8b4541d4b73253ec8318/data/tables/weapons/18040000004.json), [upstream profiles](https://github.com/AVA-2568/delta-gun-tierlist/blob/8b2ff857d8b6ce08715c8b4541d4b73253ec8318/data/game/profiles.json)

## Game evidence and limits

The publisher describes a reduction in Fang trigger delay and separately lists a fix for abnormal sustained-fire spread with the High-Speed Gas Block. Those notes support treating trigger delay and spread as distinct mechanics. They do not give the opening scales, reveal mount precedence, or establish the chart as client recoil. DFTTK also records an October 10 mobile recoil change. The actual sequence, reset threshold, applicability across Global/Garena builds and platforms, and impact positions remain hypotheses. To verify them, capture continuous strings and controlled re-presses with the seven replay builds on a specified client build/mode, retain audio onsets and gameplay footage, and measure trigger-to-first-shot delay and shot-to-shot gaps separately.

- [Publisher balance notes](https://www.playdeltaforce.com/en/detail.html?content_id=5156e818a5073a493fa80d5a7df7fee7010d&father_content_id=5156e818a5073a493fa80d5a7df7fee7010d), [publisher spread fix](https://www.playdeltaforce.com/en/detail.html?content_id=785be08bae96aa4c0daa2b2a17eeced0b9e4&father_content_id=785be08bae96aa4c0daa2b2a17eeced0b9e4), [DFTTK balance history](https://dfttk.com/firefight/library?tab=updates)
