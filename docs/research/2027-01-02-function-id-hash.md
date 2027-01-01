# The FunctionIdListHash is solved (2027-01-02)

`WeaponOffline/WeaponDataModifierRuleSummaryFastTable` holds 373 builds the game's makers computed in advance: resolved stats and final field values, under a key `<weaponId>_<FunctionIdListHash>`. The hash can now be computed and, for most rows, undone: **275 of 373 rows have their parts named**, 265 of them confirmed. No GPU search is needed.

**What it is good for:** the hash holds no formula. It is a label that says which parts a row was computed for. The rows are the game's own outputs, so parts plus outputs test a formula. **But the table is an old snapshot** (below), so it cannot correct today's numbers.

## The hash

Text: every function id in the list, then the weapon id, each followed by a comma. Ids are sorted ascending, and entries without a function are written as 0. Example, the stock MP5 (`18020000001_630912549`):

`0,0,0,0,0,0,0,110426,130148,140274,150276,18020000001,`

Hash: Unreal Engine 4's `FCrc::Strihash_DEPRECATED` (the old string `GetTypeHash`) over the UTF-16 bytes, start value 0, stored as a signed 32-bit number. A function id is `PartsDataTable.FunctionId` of the part. The ids are the shared ones, not the Warfare or Detonation ones.

`python tools/function_id_hash.py` (about 30 s) names the rows; `--out <file>` writes them. The result is in [2027-01-02-function-id-hash.csv](2027-01-02-function-id-hash.csv).

## Evidence

- **One fixed scheme.** It was found on weapons without parts. It then matched 145 rows from bare weapons and the client's own preset builds (`GunDescTable`), which were not used to find it.
- **The other 130 named rows** are the old AKS-74 factory build or differ by one part from a named build. A row is confirmed when its new id is used by that weapon's presets or by another named row: 120 are, 10 are not.
- **Chance matches, measured:** with all 373 hashes replaced by random numbers (two runs), the tool named 1 row per run, unconfirmed both times, and no confirmed row.
- **The stats agree independently.** If the parts are right, each of the five main stats must be the gun's base plus one fixed value per part. Over the confirmed rows with main stats (193 to 198 per stat) that leaves 51 equations to spare, and 0 rows are off. With the stats shuffled between rows, 92 to 96 are off.

**Not named: 98 rows**, clustered by gun: 35 of 67 guns are fully named, while the SCAR-H has 0 of 11. The AKS-74 shows one cause: factory parts that have changed since. None of its presets has the old pair 120138 (AK Solid Wood Rear Grip Void, today on the AKM and SVD) and 150244 (AKS-74 30-Round Polymer Mag Void, today on the AK-12), yet that pair explained five rows at once. Added to the tool as a starting build, it names 11 more rows, one of them that bare factory build.

- The same cause on other guns is a hypothesis. The same search for a recurring pair found none on the SCAR-H, SV-98, `18010000031` and `18010000023`; they may have three or more changed parts, or ids the client no longer has.
- A blind search over all parts of a gun cannot work on any hardware: up to 3e13 builds per gun against 4.3e9 hash values gives thousands of chance matches per row. Only ids that recur across a gun's rows separate a real match from chance: on random hashes no pair recurred.

## What the rows say about the formulas

- **It is an old balance patch.** None of the 96 preset rows compared has the main stats that today's base and part values give. The file is byte-identical in client versions .20, .28 and .29.
- **Main stats add up:** base plus one value per part, no exceptions (the 51-equation check).
- **Each field checked follows one main stat.** Rows of the same gun with the same stat have the same value:

| Field | Main stat | Rows that agree |
|---|---|---|
| Sprint-to-fire, peek speed, silent walk speed | Handling | 96 of 96 |
| Hip spread | Hip accuracy | 199 of 199 |
| Random kick | Stability (today: Control) | 127 of 127 |
| ADS move speed | Handling, plus the part's own bonus | 90 of 96 |

- **Curves, old against today's** (guns with at least four different stat values, each gun's old base left free):

| Field | Today's curve | Older curve |
|---|---|---|
| ADS time | 229 of 234 rows | same curve |
| Range | 103 of 103 | same curve |
| Hip spread | 51 of 57 | same curve |
| Sprint-to-fire | 78 of 234 | 225 of 234: straight lines, ×2 at −30 Handling, ×1 at 0, ×1/3 at +30 |
| Horizontal recoil | 74 of 230 | 198 of 230: `RecoilControlHMainAttributeCurveType2` |

- **The ADS time exceptions have a name.** The three named rows at ×0.92 share one part that no row with a normal ADS time has: function 270006, item 13160000006.

**For our model:** ADS time, range and hip spread are confirmed by the game's own outputs. No row shows an error in our model. Where the table disagrees (recoil, shake, kick, sprint-to-fire, ADS move speed) it follows curves or mappings that today's client tables no longer use, so it must not be used to correct them. Today's recoil still needs in-game checks.

## Prior art

None found, 2027-01-02. This covers indexed pages only; the Chinese hosts were searched through a web search engine, not their own search boxes.

- **GitHub code search:** `FunctionIdListHash`, `WeaponDataModifierRuleSummaryFastTable`, `WeaponDataModifierRuleSummaryFastRow`, `WeaponDataModifierRuleSummary`, `WeaponDataAttributeRuleSummary`, `WeaponDataAppearanceRuleSummary`, `PartsFunctionDataTable`, `PartFunctionDynamicType`, `TunePartFunctionTable`, `GPGameplay PartFunction`, `FunctionIdList weapon hash DeltaForce`: 0 hits. `FunctionId_Breakthrough`: one repository of map data, not opened.
- **GitHub repositories:** `delta force weapon`, `三角洲行动 改枪`, `三角洲 改枪码`, `DeltaForce SDK dump`, `三角洲 数据 解包`: build-code collections and tier lists by their descriptions; none mentions the hash.
- **Web:** the two table names; `三角洲行动 解包 数据表 FunctionIdListHash 配件 哈希 算法`; and `三角洲行动 枪械 配件 PartsFunctionDataTable 解包 数据` limited to Gitee, GitCode, CSDN, Zhihu, 52pojie, NGA, Kanxue and cnblogs: nothing relevant.

Everything here comes from exported tables. The game client was not read, attached to or disassembled.
