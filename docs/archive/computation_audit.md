# Computation audit of the solver engines (2026-12-03)

*Historical: it measures the Node solver, Exact ordinary, retired on 2026-12-21. The files it names are in git history.*

A measured, read-only audit of the work the solver does per mount node, per layout, per tuning split and per scored build. No solver code was changed. Prototypes live in `.scratch/computation-audit/proto/` (a copy of the working tree, each change behind an `AUDIT_*` environment flag), and the unmodified baseline copy is in `.scratch/computation-audit/base/`. Standards and earlier fixes are in [solver_performance.md](../optimization/solver_performance.md); nothing recorded there as done is repeated here.

## Verdict

**The proof-time cost is in the mount-level score bound, and its cache *misses* matter more than the earlier profiles showed.** `tools/profile_exact_partition.mjs` starts Max cold: no stored starts and no incumbent. Real proofs replay `data/solver_starts/` first. Run again with the certified Max loss as incumbent, the slow Max partitions reach almost no layouts. 55% of CPU is then `lowerComponents` self, with only a 47–55% cache hit rate and the cache full at 32,768 entries.

Two exact, low-effort changes to that path were prototyped:
- O(1) LRU eviction;
- no per-miss `[lo,hi]` tuple allocation.

They cut CI-19 partition 24 (realistic incumbent, closes) from 3.42 s to 2.81 s, with identical counters.

With all five performance-only prototypes on, 66 of 66 partitions that closed in both runs have identical counters, cache statistics included. Those closing runs show:
- M4A1 partition 23: 32.6 s → 25.2 s (−23%);
- MP5's 28 closing partitions: −7% in total.

The kick-tree prototype gives 13× mount nodes on cold M4A1 partitions. Its effect on real proofs is smaller, because strong incumbents leave few layouts to score.

Outside Exact, Coordinate passes (the Workshop default) spends 61% of its time re-resolving tuning controls. That is a likely ~2× that was not prototyped.

Every result here is a single-partition probe (one thread). No whole-weapon proof or sweep was run, so whole-proof gains are not measured.

## Ranked opportunities

Items #1–#9 except #10 were ported into `tools/` on 2026-12-03 (#1, #2, #5 first; #3, #4, #6–#9 in parallel worktrees, each with identical counters or outputs). Before/after numbers are in [solver_performance.md](node_solver_performance.md#changes-and-measured-effect); worker reports are in `.scratch/parallel-work/`. #10 needs a proof first. #11 (found after #3) was implemented by the #3 worker and merged: −8 to −12% on Coordinate passes, identical outputs, 2.8M key checks with 0 mismatches.

Ranked by expected effect on certified proof time under realistic incumbents. Line numbers are for the working tree on 2026-12-03. It matched the profiled `base/` snapshot for every file cited, except that another session added 11 lines to `tools/exact_ordinary_bounds.mjs` at line 302 during the audit. Its lines below are the current ones; profile line ticks in the evidence files are 11 lower past line 302. *Cold* means Max with no incumbent (the profiling tool's default). *Inc* means Max with the certified Max row as incumbent, which approximates the stored-starts replay.

| # | Opportunity | file:line | Kind | Evidence (profile share, counters) | Gain (prototyped unless marked *est.*) | Risk | Effort |
|---|---|---|---|---|---|---|---|
| 1 | **Ported 2026-12-03** ([changes](node_solver_performance.md#changes-and-measured-effect)). **Mount-bound miss path, part 1.** (a) Evict the LRU entry through one persistent live `Map` iterator instead of `cache.keys().next()` per eviction. The iterator returns the same key, because Map iteration is insertion-ordered and skips deleted entries. (b) Replace `Array.from(act, code => [lo,hi])` on every miss with three shared frozen tuples in a reused array. | `tools/branch_score_bounds.mjs:1009`, `:732` | performance-only | Inc profiles: `lowerComponents` 55% self (M4A1 p25, CI-19 p24), 34% (QJB 201 p24). Within it, line 732 is 13–17% and line 1009 is 14%. M4A1 p25: 978k evaluations in 20 s, 459k hits (47%), 481k evictions, `entries_peak` 32,768 | **CI-19 p24 (inc, closes): 3.42 → 2.81 s (−18%)**, nodes, cuts, evaluations and cache hits identical. M4A1 p25 (inc): +18–21% mount nodes per 20 s. 264,938 evictions checked against `cache.keys().next()`: 0 mismatches | Low | S |
| 2 | **Ported 2026-12-03** (P1 and P1b). **Large kick tree** (`nodes > 16384`). (P1) An allocation-free singleton evaluation replaces `orderedAxisRange(box)[0]`. The integer mixed-radix prefix key replaces `box.slice().map().join()`. Each prefix keeps its per-position values so the terminal select reuses them. (P1b) The prefix loop forms the sum before the last control's term once, then adds the later terms in the same order for each position. | `tools/exact_ordinary_bounds.mjs:426–466`; `docs/optimization/ordered-axis-intervals.mjs:145–165` | performance-only (same binary64 operation sequence) | Cold M4A1 p23: `orderedAxisRange` 56% self, `select` + `exactKick` 25%. 2.4M prefix selects in 10 s, 72% misses, ~101 positions per miss. Only M4A1 uses this path in the regression set (p22, p23, p25); 0 calls on CI-19, QJB 201, MP5, SR-25 | **Cold M4A1 p23: 13× mount nodes, 4.1× loss cuts per 20 s.** 221M values compared with `Object.is` (p22, p23, p25): 0 mismatches. Inc M4A1 p23 (closes) with all flags: 32.6 → 25.2 s, identical counters. Real-proof share unknown | Low | S |
| 3 | **Ported 2026-12-03** ([changes](node_solver_performance.md#changes-and-measured-effect)). **Coordinate passes: cache control resolution.** `cleanTunes`, the `effectiveTunes` loop and `tune()` read `{control, positions}` cached per (item, slot, socket, host, source, tune) instead of calling `curves.c` and `curves.n` on every evaluation. | `tools/pass_optimizer.mjs` (`controlsOf`, `positionsOf`) | performance-only (full output identical) | Before: M4A1 Detonation, 14.3 s, 73,112 evaluations, `cleanTunes` 61% inclusive, `curves.C` 59%. After: `controlsOf` + `cleanTunes` 7.5% self, `evaluateSingle` 25.7% self | **2.3–2.7×** on M4A1, SR-25, CI-19, QJB 201, MP5 (12 passes, identical outputs and evaluations). **4.2×** on AN-94 with vertical RMS + ADS limits | Low | S |
| 4 | **Ported 2026-12-03** ([changes](node_solver_performance.md#changes-and-measured-effect)). **Mount-bound semantic key built incrementally.** Per-owner JSON fragments (groups, reference targets, features) are rebuilt only when a row they read changed since the previous call. Sorted group codes are kept by binary insertion, and the plain key string is reused while unchanged. It extends the previous call's key rather than threading state through the walk. | `tools/branch_score_bounds.mjs` (`semanticKeyBase`) | performance-only (key byte-identical) | Before: the key lines were ~26% of `lowerComponents` self (48.6% of the total) on inc M4A1 p25. After: `semanticKeyBase` is 5.3% of the total | **M4A1 p23 (inc, closes) −14 to −16%, CI-19 p24 (inc, closes) −10%**, identical counters. Nodes per 20 s: M4A1 p25 inc +10–12%, CI-19 p27 +6–8%, SR-25 p20 +7–8%, M4A1 p12 +4%. 5.78M keys checked against the old `JSON.stringify` key: 0 mismatches | Medium | L |
| 5 | **Ported 2026-12-03.** **Activation by variable index.** Resolve `relevant` names to variable indices once, and read `low`/`high` through `activationAt(i)` instead of `index.get(name)` on every row of every call. | `tools/mount_search.mjs:86`; `tools/branch_score_bounds.mjs:670`, `:683` | performance-only | `activation` 8–17% self (cold M4A1 p12, SR-25 p20; inc M4A1 p25) | Cold: +2–8% mount nodes (SR-25 p20, M4A1 p12). On top of #1: M4A1 p25 +18–21% → +29–30% | Low | S |
| 6 | **Ported 2026-12-03.** **Exact kick-tree memo key.** `inputKey()` encodes the tables as raw binary64 bits after a small JSON header (P5). Each table's bits are cached by table identity, so a layout that reuses cached tables pays only for the header. | `docs/optimization/ordered-axis-intervals.mjs` (`inputKey`, `encodeTable`) | performance-only (one-to-one with the JSON key: all values finite; binary64 bits keep −0 apart as the replacer did) | Cold self share: SR-25 p0 12%, QJB 201 p24 6.5%, MP5 p10 6.4%. Inc QJB 201 3.3% | SR-25 p0 (cold): +14.4/+14.6% nodes. QJB 201 p24 cold +6.5–8%, inc +1.6–1.9% nodes. 88,311 keys checked one-to-one against the old keys plus 300 synthetic ±0 programs: 0 mismatches | Low | S |
| 7 | **Ported 2026-12-03** ([changes](node_solver_performance.md#changes-and-measured-effect); AN-94 limited cold p13 −61 to −67%, identical counters). **One fixed native state per layout.** `kernel.u(build, {tunes: {}})` runs separately in `prepareOrdinaryStatBound`, `reduceOrdinaryStatControls` and `prepareOrdinaryBound` with identical inputs. | `tools/exact_ordinary_bounds.mjs:78`, `:382`, `:555` | performance-only (callers must not mutate the state) | AN-94 limited, cold p9: 15,068 calls each at :78 and :382 in 10 s (1 per layout each). `kernel.u` 22% inclusive for 3 calls per layout | *est.* ~7% on stat-limited requests, 0 without limits. Not prototyped | Low | S |
| 8 | **Ported 2026-12-03** ([changes](node_solver_performance.md#changes-and-measured-effect); AN-94 limited cold p13 −61 to −67%, identical counters). **Stat checks on tuning splits.** `range()` allocates `writerIndices.map(...)` on every call. `classify()` re-runs every check after one control's range changes. The RMS memo walks 5 nested float-keyed Maps and allocates an `endpoints` array on hits. Track a per-control version and skip unchanged checks, compare ranges without allocating, and key RMS by integer box positions. | `tools/exact_ordinary_bounds.mjs:99–103`, `:112–126`, `:185–205`, `:225–232`; `tools/gun_stability.mjs:152–155` | performance-only | AN-94 limited, cold p13 (closes in 18.9 s): `classify` 66.6% inclusive, `range` 24%, check closures 20% self. `verticalRmsLowerBound` 17% self, 70% of it on the hit-path lookup (line 154). 11.0M loss cuts and 4.66M stat cuts | *est.* 20–30% on limited-request partitions (hypothesis). Not prototyped | Medium | M |
| 9 | **Ported 2026-12-03.** **Flatten legality constraints in `possible()`.** Terms are stored as `Int32Array`/`Float64Array` pairs, and `bounds(i)` is called only when its early return would not fire. | `tools/mount_search.mjs` (`possible`) | performance-only (same arithmetic and order, same counters) | `possible` 22% self + `bounds` 10.5% on AN-94 Balanced p9 | AN-94 limited Balanced p9: −7.5 to −8.2% wall, identical counters (3 runs); `possible`+`bounds` self −11%. AN-94 cold Max p9 +2–4% nodes. Smaller than the 5–15% estimate | Low | S–M |
| 10 | **Mount-level Gun Stability RMS bound.** `statFeasibilityFor` returns `null` whenever an RMS limit is set, so RMS-limited requests get no mount-level stat pruning. | `tools/exact_ordinary_mount_bounds.mjs:71` | pruning (needs a proof in `pruning_proofs.md`, the oracle and native replay) | AN-94 limited, cold p9: 0 mount cuts. 43k layouts in 20 s, every one rejected at layout level after ~3 `kernel.u` + ~4 `collect` calls. Of 10,915 layout stat cuts in 5 s, 8,161 (75%) are RMS and 2,754 are ADS | Hypothesis: large on RMS-limited requests | High | L |
| 11 | **Coordinate passes: per-evaluation key in `evaluateSingle`** (follow-up found after #3). Each evaluation builds its memo key with `JSON.stringify` and runs `mounted.filter` checks and a signature. Build the key from integer slot and item indices, or extend it incrementally per pass move. | `tools/pass_optimizer.mjs` (`evaluateSingle`) | performance-only (outputs and evaluation counts must stay identical) | After #3, new-code M4A1 profile (`.scratch/parallel-work/audit3-coordinate/evidence/prof-m4a1-new/`): `evaluateSingle` 25.7% self, `kernel.mjs` 33% total, `controlsOf` + `cleanTunes` 7.5% self, `structuredClone` in `tune()` 3.4% | *est.* up to ~20% on Coordinate passes (hypothesis). Not prototyped | Low | S–M |

Not ranked: the cache size of #1. It is unknown whether the 47–55% hit rate comes from capacity (32,768 entries) or from genuinely distinct keys. Counting distinct keys per partition would settle it (hypothesis). A larger cache is still performance-only, but it costs memory per worker.

## Prototype results (before → after)

All runs are one thread, alternating base and prototype, two rounds each, on an otherwise idle machine (24 logical CPUs). The export is `.scratch/score-speed-export/data`, with Detonation (`bd`) defaults. Prototype numbers include one `process.env` read per `lowerComponents` call that the prototype adds (4.6% of that function's self time), so they understate the gains.

**Open partitions, work done in 20 s:**

| Case | Flags | Base (round 1 / 2) | Prototype (round 1 / 2) | Change |
|---|---|---|---|---|
| M4A1 p25, inc | P8 (#1) | 969,601 / 989,377 nodes | 1,168,577 / 1,171,841 | +18–21% |
| M4A1 p25, inc | P2 + P8 (#5, #1) | 986,049 / 996,417 | 1,281,153 / 1,288,641 | +29–30% |
| QJB 201 p24, inc | P2 + P5 + P8 | 846,334 / 870,495 nodes; 20,419 / 22,433 layouts | 922,359 / 931,950; 27,274 / 28,243 | +7–10% nodes, +26–34% layouts |
| M4A1 p23, cold | P1 + P1b (#2) | 11,634 / 11,454 nodes; 2.36M / 2.34M loss cuts | 150,757 / 150,703; 9.70M / 9.69M | 13× nodes, 4.1× loss cuts |
| SR-25 p0, cold | P5 (#6) | 902,979 / 939,654 nodes | 998,597 / 972,999 | +4–10% |
| QJB 201 p24, cold | P5 | 517,061 / 496,103 | 512,673 / 507,732 | noise (−1% to +2%) |
| SR-25 p20, cold | P2 | 1,633,770 / 1,636,534 | 1,764,870 / 1,704,874 | +4–8% |
| M4A1 p12, cold | P2 | 1,408,575 / 1,425,143 | 1,458,014 / 1,450,078 | +2–3.5% |
| AN-94 limited p9, cold | P4 (pruning, rejected) | 923,649 / 931,137 | 851,009 / 847,041 | −8%, 0 mount cuts |

**Partitions that close: identical counters, wall time.** All performance-only flags were on (P1, P1b, P2, P5, P8). `compare_identical.py` compares every field of the solver output except `*_ms` timings: nodes, layouts, evaluations, every pruning counter, mount-bound cache hits, evictions and memo counters.

| Set | Closed in both | Identical | Base wall | Prototype wall |
|---|---:|---:|---:|---:|
| MP5 `18020000001`, all 32 partitions (cold) | 28 | 28 | 95.1 s | 88.4 s (−7%) |
| AN-94 limited, Min phase, 32 partitions | 32 | 32 | 0.88 s | 0.90 s |
| AN-94 limited p13 (cold Max) | 1 | 1 | 18.9 s | 18.9 s |
| AN-94 limited Balanced p9 | 1 | 1 | 4.02 s | 3.87 s |
| M4A1 p0 (cold) | 1 | 1 | 4.12 s | 3.83 s |
| M4A1 p22, p23 (inc) | 2 | 2 | 35.1 s | 27.4 s (−22%) |
| CI-19 p24 (inc) | 1 | 1 | 3.40 s | 2.85 s (−16%) |
| **Total** | **66** | **66** | | |

Value-level checks (`AUDIT_VERIFY=1`), all 0 mismatches:
- 221M kick values (P1b sweep vs `exactKick`);
- 93,021 terminal reuses;
- 264,938 evictions (P8 iterator vs `cache.keys().next()`);
- 35,762 kick-tree keys (P5 one-to-one with the JSON key).

## Not worth it

- **Memoizing the semantic key by the raw activation vector (P3).** On SR-25 p20 the memo hit 6,854 times in 917k calls. The activation vector rarely repeats, while the semantic key (which merges equivalent rows) hits 98%. This confirms the FNV-hash rejection recorded in solver_performance.md. Make the key incremental (#4) instead.
- **Mount-level ADS-only stat bound when an RMS limit is present (P4).** On AN-94 p9 it ran 684 evaluations with 0 cuts and lost 8% of nodes. The `depth <= 8 && remaining >= 3` gate keeps it from where the ADS failures are, and 75% of the layout stat cuts are RMS. The lever is #10.
- **The calibration evaluator's string memo key** (`tools/shared_stats.mjs:336`, float concatenation). `shared_stats.mjs` is at most 0.3% self in every profile. It breaks hot-path rule 2 but costs nothing measurable.
- **The RMS bound arithmetic** (`gun_stability.mjs:166–180`). The time is in the cache-hit lookup (line 154), not in the coefficient loop. It belongs to #8.
- **GPU offload.** No profiled hot spot is a large independent batch. The biggest batch found is one kick prefix sweep of ~101 positions, which costs microseconds on the CPU after #2, against millisecond dispatch latency. The mount walk is sequential, and its bound has a 47–55% hit-rate cache. The start-ranking step already spends its time on CPU sampling, not on the GPU. The GPU still may not certify or prune.
- **Cross-worker setup duplication.** Partitions with almost no search, setup included, take 35–60 ms (M4A1 39–52 ms; the 32-partition AN-94 Min phase took 0.9 s in total). That is about 5 s of CPU per weapon over 96 phase-partition setups, against proofs of 10–100 minutes. Setup of large partitions (mount-bound `prepare`) was not timed separately (hypothesis).

## Verified vs hypothesis

- **Verified (measured here):**
  - the profile shares and counters in the table;
  - every prototype gain in the results tables;
  - identical counters on 66 closing partitions;
  - the value-level equality checks;
  - the realistic-incumbent shift (cold vs inc on M4A1 p12, p22, p23, p25; SR-25 p0; CI-19 p24; QJB 201 p24);
  - the share of AN-94 cuts that are RMS.
- **Hypothesis:**
  - all *est.* gains (#3, #4, #7, #8, #9, #10);
  - how much #1 and #2 shorten whole proofs (no whole-weapon run);
  - whether the mount-bound misses come from capacity;
  - the setup cost of large partitions.
- **Approximate inputs:**
  - Min/Balanced runs and the "inc" Max runs use witnesses from earlier sweeps as incumbents (`.scratch/computation-audit/certs/`, from `.scratch/detonation-patches-20261203-114711/` and `.scratch/detonation-proof-sweep/`).
  - The AN-94 limited-request phases use the *unlimited* AN-94 certificate (no limited certificate is stored), so their cutoffs do not match a real limited proof.
- **ID note:** the brief listed AN-94 as `18010000017`. In the catalog that id is SG552; AN-94 is `18010000052`, which is what solver_performance.md uses and what was profiled here (vertical RMS ≤ 0.2, ADS ≤ 300 ms, scope `13110000042` locked in slot 11).

## Recommendations for the profiling workflow

- Profile Max with a realistic incumbent as well as cold. The scratch probe adds `--certificate` in Max mode to do this. Cold Max profiles over-weight layout scoring and the kick tree.
- Count native calls per layout by caller. The scratch probe's `AUDIT_COUNT=1` wraps `kernel.u`, `collect`, `calculate` and `curves.o` while keeping every runtime contract intact.

## Measurement commands

All from the repo root (Git Bash).

```sh
D=.scratch/score-speed-export/data; A=.scratch/computation-audit
AN='{"stat_limits":{"gunStabilityVerticalRms":0.2,"adsTime":300},"config":[{"slotPath":"11","itemId":"13110000042"}],"fixed":[{"slotPath":"11","itemId":"13110000042"}],"locked_slots":["11"]}'

# Scans (pick slow partitions): base tree, cold Max, 3-5 s per partition
node tools/profile_exact_partition.mjs --data $D --weapon 18010000001 --scan --seconds 5
node $A/probe.mjs --data $D --weapon 18010000052 --scan --seconds 3 --request "$AN"
node $A/probe.mjs --data $D --weapon 18010000052 --scan --seconds 2 --request "$AN" --phase balanced --certificate $A/certs/18010000052.json

# CPU profiles (20 s, one partition, one at a time); add --certificate for a realistic Max incumbent
node --cpu-prof --cpu-prof-dir=$A/prof/inc-m4a1-p25 $A/probe.mjs --data $D --weapon 18010000001 --partition 25 --seconds 20 --certificate $A/certs/18010000001.json --dump $A/dump-inc-m4a1-p%p.json
node tools/summarize_cpu_profile.mjs $A/prof/inc-m4a1-p25 --top 30 --lines lowerComponents

# Native calls per layout by caller
AUDIT_COUNT=1 node $A/probe.mjs --data $D --weapon 18010000052 --partition 9 --seconds 10 --request "$AN"

# Value-level equality of a prototype (prints mismatch counters on exit)
AUDIT_TOOLS=./proto/tools AUDIT_P1=1 AUDIT_P1B=1 AUDIT_KICK=1 AUDIT_VERIFY=1 node $A/probe.mjs --data $D --weapon 18010000001 --partition 23 --seconds 10
AUDIT_TOOLS=./proto/tools AUDIT_P8=1 AUDIT_VERIFY=1 node $A/probe.mjs --data $D --weapon 18010000001 --partition 25 --seconds 10 --certificate $A/certs/18010000001.json

# Throughput A/B (alternating base/proto, 2 rounds): ab.sh <label> <weapon> <partition> <seconds> "<flags>" [request] [phase] [certificate]
$A/ab.sh p28-inc-m4a1-p25 18010000001 25 20 "AUDIT_P2=1 AUDIT_P8=1" '{}' maximum $A/certs/18010000001.json

# Identical counters on closing partitions, then compare (timings excluded)
$A/identical.sh && python $A/compare_identical.py

# Coordinate passes (one in-process run)
node --cpu-prof --cpu-prof-dir=$A/prof/passes-m4a1 $A/passes_probe.mjs $D 18010000001
```

Evidence files, all under `.scratch/computation-audit/`:
- `scan/*.jsonl`: per-partition scans;
- `prof/*/`: CPU profiles;
- `dump-*.json`: full solver counters;
- `ab-p2.jsonl`, `ab-main.jsonl`, `ab-inc.jsonl`: A/B runs;
- `identical/{base,proto}/`: equality runs.

`probe.mjs` is `tools/profile_exact_partition.mjs` plus four additions:
- `--dump`;
- `--certificate` in Max mode;
- `AUDIT_TOOLS`, which chooses the code tree;
- the `AUDIT_COUNT`, `AUDIT_KICK` and `AUDIT_STAT` counters.
