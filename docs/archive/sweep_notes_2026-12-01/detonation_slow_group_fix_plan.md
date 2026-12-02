> Archived 2026-12-02: verbatim from `origin/source` (2026-12-01). Condensed into [sweeps/history.md](../../sweeps/history.md).

# Detonation slow proof experiments

Use the certified sweep to select shards, then establish a baseline on the code being changed. The current solver already has incremental Boolean feasibility, a Balanced price ceiling, and precomputed bound-signature data. Measure any replacement against those paths. The recorded final witnesses isolate the proof from the time it took to find the incumbents. [Shard evidence](../../detonation_slow_certified_cases.md) · [Current traversal](../../../tools/mount_search.mjs) · [Phase rules](../../../tools/exact_ordinary_phase.mjs) · [Signature preparation](../../development_handoff.md).

## PTR-32, SVD, and G3

1. Instrument Max on PTR-32 shard 21, SVD shard 0, and G3 shards 22 and 23. At branches with a small fixed suffix, pair the mount floor with the layout-root floor for the legal descendants. Count differences by pattern, camera, and kick. For PTR-32, count how many root rejections descend from barrel `13020000512` and how often its 0.92 random and 0.88 spring factors trigger the finite-kick fallback. For G3, use both hot stocks to test whether the same fallback applies.
2. Test the asymmetric random/spring bound on PTR-32 Max shard 21 alone before trying it on G3. Retain the shared stability inputs and conservative tune ranges, and keep the fallback for operation sets the bound cannot enclose. The older shard-26 trial sharply reduced layout visits while taking longer per 100,000 visited nodes. Compare closure of the same shard or fixed subtree to measure the net effect. [Prototype and oracle](../../../.scratch/detonation-solve-followup/ptr-paired-oracle.mjs) · [Earlier trial](../../development_handoff.md#dynamic-mount-bound-cache-and-ptr-32-kick-probe).
3. For SVD, compare existing order against deferred order first, then compare deferred order with and without the first-rejection group certificate. Use shard 0 in Max and Balanced separately. Require identical native loss programs over the suffix, including tune domains, fire profile and operation order. A Balanced rejection at the first observed price only applies to the whole group if it also holds at every eligible completion price. A conservative cheapest eligible price gives an upper merit bound when the slope is nonnegative. Preserve equality for handling and cost tie-breaks. Audit every legal layout in the reduced groups before skipping any group. [Prior SVD audit](../../../.scratch/detonation-global-sweep/svd-investigation/certificate-audit.json) · [Probe entry point](../../../.scratch/detonation-global-sweep/svd-investigation/certificate-probe.mjs).
4. Test an early layout-root rejection cache independently on PTR-32 Balanced shard 21 and G3 Balanced shard 22. Start with an audit-only key derived from the native-ordered loss program, including fixed tuning and every remaining tune position. Validate each hit against full layout preparation before enabling skips. Reuse only the proven lower loss and apply the current phase rule at the candidate's actual price. For Max, a cached strict rejection is also sufficient if the incumbent loss has only decreased. Keep layout legality and handling tie-breaks in the normal path.

## Mount traversal

| First fixture | Isolated experiment | Follow-up fixture |
| --- | --- | --- |
| M4A1 Max 20 and 21 | Split each stock/optic group by one compatible attachment path. Compare total makespan with six workers and account for cache warming. | Same shards in Balanced |
| AKM Max 17 and 24 | Replace only key encoding. Preserve the equivalence classes of the existing ordered effect codes, reference bits, feature bits, and paid context. Verify old and new key equality in both directions during the audit. | CAR-15 Balanced 2 and 6, then SR-25 Max 8 |
| AK-12 Balanced 21 | Change cache capacity alone under the same per-worker memory ceiling, or test locality as a second variant. Measure hit rate, evictions, key bytes, and elapsed time. | AK-12 Max 30 |
| SR-25 Balanced 2 and SVCH Balanced 7 | Compare feasibility-first with cheap cost-cut-first, leaving mount-bound order unchanged. Then trial reducing dirty-set bookkeeping alone. Count Boolean instructions and constraints separately. | SCAR-H Balanced 28, SMG-45 Balanced 8, AKM Balanced 11, SVCH Max 31 |
| K416 Max 6 | Split the existing optic group by one independent choice. | K416 Balanced 6 |

Min uses different eligibility rules. Keep K416 Min 4 and 5, SCAR-H Min 8 and 12, and SMG-45 Min 14 and 10 as separate fixtures for early root rejection or partition splits. Use the certified Max to derive Min's score floor and the certified Min cost to initialize the price ceiling. Check that a proposed leaf fast path still searches equal-price and equal-loss candidates when their handling can win.

## M16A4 Balanced

Begin on shard 2 with 600 points and stock `13040000104` plus its original path `11` restriction. The certified Max, Min, and Balanced costs are 600, 240, and 480, with losses 41.75133444464519, 64.92760974633637, and 46.284518896396484 respectively. The earlier barrel/muzzle experiment used Max and a different incumbent. Profile baseline exclusive time in cost checks, feasibility, bound keys, and bound evaluation before comparing two independent variants. [Certified result](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/18010000014-bd-1.json) · [Earlier joint-bound implementation](../../../.scratch/detonation-global-sweep/m16a4-investigation/closure-joint.mjs).

1. Try moving only the existing suffix-cost rejection before feasibility. If the profile favors feasibility bookkeeping, compare a cheaper dirty-set implementation separately on the same subtree.
2. Condition only the mount bound on jointly feasible barrel and muzzle choices. Audit the Burst timeline, kick intervals, joint compatibility and price coverage. Compare the minimum of conservative cell bounds against every legal completion. Preserve unsupported-cell fallback, the open Min/Max price interval, and merit equality. Advance the variant only if it reduces closure time after accounting for the extra cell evaluations.

## Replay

Use the [sweep report links](../../detonation_slow_certified_cases.md) for weapon IDs. The following PowerShell command runs a 12-second fixed-witness baseline from the repository root against the frozen fixture. Change the last three arguments to select weapon, phase, and partition. Use `0` as a fourth argument to measure closure. Output is JSON on stdout. The inline module loads catalog and native modules from the sweep snapshot and reconstructs `score` from the archived loss because the witness report omits it.

```powershell
@'
import {readFileSync} from 'node:fs';
import * as curves from './.scratch/detonation-fixed-layout-sweep-20261129-034222/source/.scratch/calibration-check/curves.mjs';
import * as kernel from './.scratch/detonation-fixed-layout-sweep-20261129-034222/source/.scratch/calibration-check/kernel.mjs';
import {t as calculate} from './.scratch/detonation-fixed-layout-sweep-20261129-034222/source/.scratch/calibration-check/attributes.mjs';
const [id, kind, index, seconds = '12'] = process.argv.slice(2);
const sweep = './.scratch/detonation-fixed-layout-sweep-20261129-034222';
const source = sweep + '/source';
const data = source + '/.scratch/pages-catalog-exact/data';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const {planExactOrdinaryPartitions, solveExactOrdinary} = await import(source + '/tools/exact_ordinary.mjs');
const {nodeNormRuntime, v8NormFloorFor} = await import(source + '/docs/optimization/v8-norm-floor.mjs');
const report = read(sweep + '/' + id + '-bd-1.json').at(-1).full_budget_catalog.cases[0];
const witness = label => {
  const row = report.witnesses.find(row => row.label === label && row.proof === 'Proven optimal');
  if (!row) throw Error('Missing certified ' + label);
  return {...row, score: 100 - row.loss};
};
const maximum = witness('Max'), minimum = witness('Min');
const incumbent = {maximum, minimum, balanced: witness('Balanced')}[kind];
if (!incumbent) throw Error('Unknown phase ' + kind);
const input = {...read(data + '/catalog.json'), pack: read(data + '/weapons/' + id + '.json'),
  request: {...report.request, time_limit_seconds: Number(seconds)}};
const modules = {curves, kernel, calculate};
const partition = planExactOrdinaryPartitions(input, modules, {workers: 6, jobs: 32, staged: true})
  .find(row => row.id === Number(index));
if (!partition) throw Error('Unknown shard ' + index);
const runtime = nodeNormRuntime(process);
const variableNormLower = v8NormFloorFor(runtime);
const result = solveExactOrdinary(input, modules, {
  partition, phase: {kind, maximum, minimum, incumbent}, collectArchive: true, variableNormLower,
});
console.log(JSON.stringify({partition, runtime, auditedNorm: Boolean(variableNormLower), result}, null, 2));
'@ | node --input-type=module - 18010000014 balanced 2
```

For current-code or variant replays, point the solver import at that revision and keep the frozen native inputs. Compare the emitted partition restrictions with the frozen shard before timing. If partition planning changes, pass the saved frozen descriptor to both solvers. Keep runtime and norm-floor support identical in the A/B. For a separate comparison using the audited norm floor, save the module to a root-level `.mjs` file and launch Node with `--jitless` as the sole Node flag and with `NODE_OPTIONS` unset. Confirm `auditedNorm` in the resulting JSON. [Runtime gate](../../optimization/v8-norm-floor.mjs).

Use the short run to select instrumentation. Use closure of the same complete restriction set for performance comparisons because a stronger cut reaches different branches at a fixed node budget. Record elapsed and CPU time, peak memory, mount nodes, feasibility and bound calls, cache hits and evictions, layouts, and full scores. For splits, verify pairwise disjointness and reconcile the union against the original legal subtree. Use reduced exhaustive native oracles for each affected phase, replay all three certified witnesses, and compare category scores, costs, handling, and certificate status. Then time a complete representative six-worker solve. A one-second M16A4 Balanced smoke replay verified fixture loading and the shard 2 restrictions. Variant timing and correctness are pending.


## First prototype results

- **Repeated layout rejection:** The frozen SVD Max shard-0 audit replay checked 6,355 reused keys against both the prepared loss program and a strict native root rejection, with zero mismatches. A separate six-second enabled run skipped 9,419 redundant preparations and visited 197,393 nodes versus 140,377 in baseline. Both ran one full score and stayed open. The reduced staged oracle passed in audit and reuse modes. The key is scoped to SVD Detonation Max without a pattern cap. This does not establish a Balanced or cross-weapon proof. [Audit and timing](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-validated-probes.json) ? [Reduced oracle](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-svd-reuse-oracle.json)
- **Mount-heavy group:** Split M4A1 Max shard 20 by the complete set of explicit barrel choices plus its default, retaining the original stock and optic restrictions. The reduced coverage fixture verified that the two halves covered exactly the original six legal layouts without overlap (four and two layouts). The full-budget six-second prefixes were uneven and both stayed open. Compare completion of both halves against the intact shard, including their summed CPU work. [Coverage fixture](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/m4a1-third-path-coverage.mjs) ? [Bounded probes](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-variant-probes.json)
- **M16A4 Balanced:** Moving only the existing suffix-price rejection before Boolean feasibility produced three early cuts in the six-second repeat and visited 178,458 nodes versus 189,415 in baseline. Both runs stayed open. Set this variant aside and test the jointly feasible barrel/muzzle price-and-loss bound, or reduce Boolean feasibility bookkeeping as a separate change. [A/B counters](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-validated-probes.json)

The SVD baseline/reuse and M4A1 intact/split closure comparisons are running concurrently at their certified cutoffs. Report the sum and maximum elapsed time for the M4A1 child processes. No M16A4 production change or new full run was made. [Closure status](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-time-to-close/status.json)


## Closure trial results

Both unlimited SVD Max partition-0 trials completed. Baseline took 165.46 s and early rejection reuse took 124.18 s, a 24.95% reduction. Both had 2,151,230 nodes, 132,243 resolved layouts and one full evaluation, with identical archives. This is one paired partition measurement.

The intact M4A1 partition and its two barrel splits were cancelled at the user's request while open. Their last logged node counts were 1,552,858, 1,848,958 and 1,442,355. These represent different prefixes and do not establish time to close. AS Val remained stopped, and the local test servers and sweep monitors were shut down. [Final results and cancellation records](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/slow-group-time-to-close/status.json)


## Rerun readiness

The second unlimited SVD Max pair held the certified cutoff on partition 11. Baseline closed in 204.64 s and reuse in 160.50 s (21.6% less wall time). Archives, 1,518,885 nodes, 76,304 layouts, and zero full evaluations matched. The reuse variant skipped 68,587 repeated bound preparations. Together with the prior 25.0% reduction on partition 0, this supports a targeted SVD rerun using the scratch cache only for uncapped Detonation Max. Balanced and other weapons still use the existing solver. [Partition-11 results](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/status.json)

M16A4 Balanced partition 2 closed in both variants with identical archives, 2,390,617 nodes and 2,714 layouts. Computing only the relevant interval endpoint for one-sided feasibility comparisons took 215.12 s versus 216.81 s, a 0.8% difference in one pair. The reduced catalog oracle passed, but the timing does not justify adopting the variant. M4A1's intact partition and both splits were relaunched. The first split closed in 275.24 s. The intact and second split timings were still pending at the readiness decision. [Closure status](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/status.json)

A targeted rerun is supported for SVD with scoped Max rejection reuse, PSG-1 with the audited signature table, and AS Val on the guarded runtime described in its stall report. Each should use its own frozen candidate source to avoid combining changes that have not passed shared validation. Revalidate candidate costs and scores through native replay. Keep M250 and QJB 201 out of an unattended full-arsenal rerun until their schedule-bound prototype has closure evidence. Keep the M16A4 feasibility variant out. M4A1 split adoption depends on both halves closing and their merged archive matching the intact partition. [PSG-1 closure](../../psg1_detonation_proof.md#completed-time-to-close-experiment) ? [AS Val readiness](../../sweeps/asval_detonation_stall.md#bounded-rerun-validation)


### Completed M4A1 split comparison

All three full-budget Max partition-20 runs closed at the same certified cutoff. The intact partition took 510.84 s. The barrel halves took 346.76 and 275.24 s in concurrent processes. The slower half finished 32.1% sooner than the intact partition. The sum of the two elapsed times was 622.00 s, 21.8% above baseline. These are elapsed times, not measured CPU times. The children covered the same 122 reached layouts and used zero full evaluations, with matching merged archives. Their total node count was 4,503,111 versus 4,503,089 intact. This supports a trial of selective splitting when spare workers are available, while a six-worker whole-solve A/B is still needed to measure scheduling and contention. [Raw closure reports](../../../.scratch/detonation-fixed-layout-sweep-20261129-034222/rerun-readiness/status.json)
