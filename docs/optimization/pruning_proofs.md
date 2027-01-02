# Pruning and certificates

**Reading guide:** 31000 words, so list the sections with `grep -n '^## ' <this file>` and read only the one you need. The table and checklist at the top cover every rule; sections named `Rust solver:` are about today's solver, the earlier ones mostly about the retired Node solver.

For each partial state n let C(n) be its legal complete descendants. Include every legal mount and slider outcome, or use a proven covering overapproximation. For each descendant, require K ≥ L(n) and P ≤ H(n). Bounds may be weak. Use an unrestrictive bound for unsupported operations. The following rules concern the [three-output contract](problem_definition.md).

| Rule | Condition and proof | Disable when | Correctness test |
| --- | --- | --- | --- |
| Structural infeasibility | Reject only if no source-legal continuation exists. Missing a required provider after all its choices are fixed is one example. The subtree then contributes no candidate. | Parent/provider, default replacement or forced mount remains undecided. | Enumerate tiny source domains; compare identities under defaults, locks, coupled/forced mounts and exclusions. |
| Cost lower bound | Sum minima of unconditional independent cost groups, or use a relaxed model whose feasible set contains every actual continuation. Fixed cost must be irrevocable. Dropping nonnegative charges can lower the bound; double counting can raise it. | Costs can be refunded, repriced or shared and the relaxation omits that behavior. | Check against every tiny descendant including default displacement and budget equality. |
| Score upper bound | Propagate reachable intervals through native-order effects and widen for floating operations. Include alternative references, laser selectors, panel interpolation extrema, absolute values, thresholds and all reachable calibration. For the prototype P = 1000 − d², the largest score on an interval comes from its point closest to zero. | Unsupported effects or numerical uncertainty can fall outside the enclosure; return an unrestrictive bound for that portion. | Compare every tiny subtree bound to exhaustive maxima. Include zeros, tier edges, mixed signs, alias ordering and calibration reversals. Existing default-only source tests cover their declared domain. |
| Attachment or partial-state dominance | A may replace B when every legal suffix of B maps to a legal suffix of A with K no higher and P no lower. Prove continuation inclusion for compatibility, calibration, effects and hard floors. For equal transitions and stats, cheaper irrevocable cost alone works for these three scalar values. Composition with each query is monotone. | Different hosts, reference replacements, future slider choices, crossing response curves or identity/rank requirements lack a proof. | Enumerate successor pairs and compare all three optima with pruning off/on; test a modern top-percentile cohort separately. |
| Exact memoization | Merge states with identical future transitions and sufficient numeric state, cost and context. Induction over remaining decisions yields identical results. Preserve sorted identity/multiplicity where the caller ranks individual paths. | Displayed stats agree but hidden buckets, native event order or remaining controls differ. Approximate rounding changes equivalence. | Compare complete native/DAG manifests, include signed zero, floating aliases and forced cache eviction. |
| Calibration reduction | A slider setting may replace another under the same full continuation dominance test. Independent optimization requires a separable score and product domain with uncoupled feasibility, or a complete value envelope that preserves cost and constraints. Exact attainable vectors can merge if future evaluator state agrees. | Cross terms, shared limits, context-specific costs or mixed signs allow trade-offs. Endpoint-only optimization needs monotonicity throughout the legal domain. | Enumerate all legal slider tuples on fixed small layouts and check the exact value/feasible set against any reduced representation. |
| Simultaneous incumbent pruning | For max and balanced, use bounds H and H − λL, with an empty branch for L > B. For cheapest, maximize −K with bound −L, with an empty branch for H < Pmin. Discard only when all bounds are no better than feasible incumbents or the corresponding query is impossible. | Additional tie-breaks are required on equality without tie bounds; use strict comparisons or encode the tie order. | Compare against independent enumeration, replay all witnesses, interrupt at multiple node counts and check bounds against the oracle. |

Terminal values must come from the reference evaluator. Widen bound operations outward or prove exact integer representation, including the arithmetic used to compare U. A MILP numerical gap concerns its mathematical model and solver tolerances. Native replay validates a witness; a global native certificate additionally requires complete representation or a proved one-sided relaxation. A small sample of admissible bounds is regression evidence, and the proof still needs to cover the claimed domain.

At interruption, each query's optimistic bound is the maximum of its incumbent and every still-live node bound, including leased/in-flight work. A finite incumbent-to-bound interval certifies a numerical gap in that query's units. If the two endpoints meet, it proves optimality. Exhausted or ruled-out search without a feasible witness proves infeasibility. Otherwise an absent witness is unresolved. If no useful bound exists, label the witness best found. Keep a live parent until its child coverage is registered so cancellation cannot improve a bound by losing work.

The current percentile screen can only guarantee downstream optimality if it retains a representative of each needed optimum. That requires a completion-aware discard proof or exhaustive retention. Default rank alone fails even on a two-by-two domain. In the prototype a core with d=0 beats d=4 before tuning. Mandatory suffix choices −4 and −3 give the kept core best score 991 and the discarded core score 1000. If default must be legal, a corresponding reversal follows with a provisional d=1 core, d=4 competitor and suffix choices 0 and −4. Rank guarantees for the current default DAG do not extend through calibration.

## Checklist for a new bound, pin or pruning rule

Answer each question in the change's section below, with the code line that makes it true. Each one comes from a bug or a near miss.
1. **Inputs read.** List every input the rule treats as fixed or known, such as the firing schedule, a mapped main attribute, an open slot's writes or the ADS profile. Every open choice that can change one of them must be decided, or covered by the rule's range. (The firing schedule was required even with the pattern unread, 2026-12-07; the ADS profile was assumed single, 2026-12-06.)
2. **Zero weights and caps.** At each weight set to 0, the rule neither reads nor waits on that term, and a cap or stat limit still reads it. Check `{1,0,0}`, `{0,1,0}` and `{0,0,1}` (`tools/diff_rust.mjs --weights pattern,camera,kick`). (Pattern weight 0 stalled forever, 2026-12-07.)
3. **Cache keys.** A cached value (pinned loss, tuning, table) is keyed on everything it depends on: the representative's decided core, plus any value the rule assumed, such as flat-mapping constants. Two nodes that share a key must have bit-identical inputs.
4. **The representative.** If the rule scores one layout for a whole node, say what happens when that layout is unscorable or infeasible while a completion is not. The node must keep its plain bound, never be dropped.
5. **Ties.** Losses compare exactly, with no tolerance. An outward-rounded interval bound cannot show a tie, so only a pinned node can prune on the Handling tiebreak. A rule that weakens pinning turns ties into searches.
6. **Rounding.** Interval operations round outward. A shortcut that claims bit equality must show that the same float operations run on the same values (integer sums are exact).
7. **Scope.** Name the condition that switches the rule off (stat limits, floors, RMS limits, Warfare, trigger patterns). A refusal must test the items that can actually mount, not every item in the model (ASh-12, 2026-12-07).

Evidence for each answer: `tools/verify_rust.mjs` passes, and `tools/diff_rust.mjs` against the control build shows no `different` or `lost` cases.

## Ordered native chart interval proof

The opt-in `createNativeChartInterval` bound covers the pinned automatic chart calculation when the profile and shot times are fixed and the incoming horizontal and vertical scales already have valid interval enclosures. It replays the chart's operations in their native order, including per-shot profile lookup, signed accumulation, the native five-decimal rounding operation, and 200 ms piecewise-linear interpolation.

For finite binary64 inputs, rounding to binary64 is monotone. Addition uses the two lower and two upper endpoints. Subtraction crosses the endpoints. Multiplication by a fixed coefficient uses the two endpoint products in sign order. Division uses the fixed positive denominator. Applying these rules in native order proves by induction that each rounded chart coordinate encloses the corresponding native output. The five-decimal expression `Math.round((x + 2**-52) * 1e5) / 1e5` is also monotone. Unsupported or nonfinite chart arithmetic declines the bound.

For horizontal displacement, take the greatest minimum absolute coordinate value. For vertical excursion, subtract the smallest upper coordinate endpoint from the greatest lower endpoint and clamp below at zero. For each native candidate window, use interval subtraction and interpolation at its two fixed times. The minimum possible absolute displacement divided by 0.2 seconds bounds that window from below. The greatest window lower bound bounds the native maximum speed. The tier multipliers are nonnegative and monotone, so the lower tier and lower displacement can be used together with the vertical lower bound. Ignoring correlation between intervals can weaken the bound but preserves enclosure.

The pinned-trajectory regression checks exact singleton agreement on **640 charts** and **144,000** interval comparisons. It exercises signed axes, opening/loop profile fallback, fixed and burst-like timelines, and points at or near all three speed thresholds. This is a proof of the geometry stage under its stated inputs. The upstream stat-bucket regrouping, panel-curve enclosures, discovery of all reachable timelines, and final norm/score rounding still require their own end-to-end guarantees.

## Ordered recoil-axis fold for resolved layouts

For the guarded M4A1 fixture, the native collector supplies the full operation order for a resolved layout. Every active slider position is collected in its actual mount context. The replay accepts one unconditional additive-multiplier write per recoil axis per slider, plus the fixture's known non-scoring targets. This makes the operation order independent of slider values. It also ensures the active controls do not write main-stat inputs or change the recoil reference or shot schedule. Static native operations and direct aliases keep their original positions in the replay.

The replay walks each axis bucket in order. Initial replacement, additive accumulation and multiplicative accumulation follow the same native operations. When the source applies the single fixed DeltaMappingThenScale mapping, its coefficient comes from the already resolved native state. Its placement after the raw fold matches the kernel. The final axis expression uses the same left-associated addition and multiplication as the native getter.

For an unresolved slider interval, substitute the minimum and maximum native operation values at its legal positions. Exact native binary64 operations are monotone on their relevant finite domains. Taking the minimum and maximum of all endpoint products encloses multiplication with either sign. Induction over the original operation order encloses the final axis without a summed-multiplier rounding allowance. On a singleton, the operations produce the native result exactly.

These axis intervals feed the ordered chart enclosure. The resolved-layout camera and kick norms are fixed values from the native scorer. Substituting a lower pattern value into the same nonnegative weighted native score expression bounds loss from below. Subtraction from the fixed stock loss gives the gain upper bound without a separate score-rounding pad. This proof has no need to bound a changing Math.hypot result inside the resolved fixture.

This argument covers guarded resolved layouts. It does not cover the partially ordered operation streams when mounts are still undecided, calibration that can change main-stat curve inputs, or variable camera/kick intervals. The opt-in mounted-subtree gain bound still uses its upstream bucket regrouping allowances.

## Order-independent stat buckets and native stat curves

For unresolved mounts, a path can contribute one of several native operation sequences. The opt-in bound records the raw operands, including direct aliases and contextual slider extrema. Each path contributes the hull over the possible item sequences, including the empty sequence when applicable. Choices across paths can be combined independently in the bound because this admits a superset of legal completions.

- **Sums.** The real-valued operand sum is order-independent. Widening each interval operation to its adjacent representable endpoints encloses that real sum. Let S be the upper bound on the sum of absolute operand values and N the maximum number of native additions. For a finite ceiling just above 2S, its upward ULP bounds an addition's rounding error below that ceiling. When N times this ULP is at most S/2, induction bounds each exact intermediate addition by S plus the accumulated error, below the ceiling. Widen the real sum by that proven error. Safe integer operands use exact accumulation when their absolute sum is a safe integer.
- **Products.** Outward interval operations enclose the order-independent real product. Products of `min(1, |operand|)` and `max(1, |operand|)` enclose every prefix magnitude. The guard uses these and an interval for all rounding factors to stay well inside the normal finite binary64 range. Each native product is then its real product times factors enclosed by `1 ± Number.EPSILON`. The implementation includes enough factors for the maximum path length. Zero-crossing or unsafe products decline pruning.
- **Initial writes.** A hull includes every possible initial writer and the no-writer fallback. Thus any native last-writer order stays inside it.
- **Stat curves.** The range code intersects the main-stat interval with each native curve segment and endpoint clamp. It evaluates the native linear or cubic expression in its original binary64 order using monotone endpoint operations. Adjacent subdivisions of cubic segments reduce dependency loss while covering the entire interval. For a singleton, the bound calls the native curve evaluator. The branch option supports the declared delta mappings; unsupported mapping types decline pruning.

The stat evaluator applies those mappings in source order. The existing ordered chart enclosure consumes the resulting axis intervals. This removes the earlier per-bucket regrouping and real-arithmetic curve allowances for the guarded branch mode. Coverage of profile and scheduling alternatives and the final `Math.hypot`/score allowance are separate obligations. The proof assumes the path alternatives enclose all source operations for the fixture; it does not certify arbitrary future modifiers or contextual source behavior.

## Native profile and timing coverage for the guarded mount domain

The pinned source initializes the ADS profile from the weapon aiming data. With ammo overrides outside the admitted domain, the only mounted writer for that reference is a native AimingId.RecoilId replacement. The manifest starts with the weapon profile and includes every replacement emitted by a possible mounted occurrence. The bound includes every possible last writer. It may drop the weapon profile when a writer is forced, because a forced unconditional replacement leaves no completion with the unchanged reference. Conditional context writes decline this mode.

For timing, the guarded SDK source reads FireInterval, GRateOfFire, FireRateMode, FireCD, FireDelayTime and ChamberTime, along with fixed weapon timing data and special-fire policy. The guard checks each operation through the native one-operation fold so direct aliases are included. It declines timing-related curve mappings, admitted item special-fire overrides, conditional context writers, and more than one possible timing writer or occurrence. The active slider operations are already guarded to exclude these inputs and profile replacements.

With zero or one timing occurrence, all other parts leave the source timing inputs and selection rules unchanged. The proof therefore reduces all timing event orders to weapon-only and weapon-plus-writer. Each schedule comes from the full native timed scorer on that context, so the representative uses the same rate conversions as ordinary scoring. The bound retains both schedules when writer activity is unresolved. The profile/schedule cross product is a superset of the reachable pairs. Enclosing extra pairs can weaken pruning and remains safe.

The manifest for the largest fixture contains the weapon profile and the 13020000173 barrel profile. Magazine 13130000169 is the only timing writer. Its two native schedules finish the 20-shot chart at 1,425 and 1,638.75 ms. The independent native audit compared every shot time and profile on 3,982 resolved layouts with default tuning and a simultaneous legal slider endpoint. This validates representative construction alongside the source dependency argument. It does not generalize to tune-driven timing, interacting timing writers, or different source contracts.

## Conservative final score without a norm tolerance

ECMAScript describes Math.hypot as implementation-approximated and gives no numerical error radius. For fixed arguments, the guarded branch mode calls the same native routine. For varying finite arguments it uses zero as the lower bound of the nonnegative norm, without relying on an error radius or on monotonicity of the approximation. The score uses the native expression over nonnegative components, fixed nonnegative weights and positive normalizers. Each operation is monotone where used, so substituting the chart, camera and kick lower bounds yields a loss lower bound without a final rounding allowance. Resolved tuning boxes instead use the exact fixed native camera and kick values and the ordered-axis proof. [ECMAScript Math.hypot](https://tc39.es/ecma262/multipage/numbers-and-dates.html#sec-math.hypot).

The guarded profile, schedule, stat, chart and score arguments apply together only to the declared fixture and pinned source model. The zero norm floor can be too weak to prune many feasible attachment branches. A stronger portable bound would require a versioned norm with known numerical behavior, or a separate proof for each supported runtime's native implementation.

## Tighter native norm bound on audited V8 builds

The reviewed two-argument V8 builtin takes absolute values, computes their maximum (m), divides each by (m), squares and adds the ratios, and returns the square root times (m). For nonzero finite (m), the larger ratio is exactly one. Let (a_L,b_L) be lower bounds on the two absolute inputs and (m_U) an upper bound on their maximum. Then (m_L=max(a_L,b_L)) and (r_L=min(a_L,b_L)/m_U), with native division, are lower bounds on the multiplier and the smaller ratio. The native expression `sqrt(1 + rL*rL) * mL) is monotone for these nonnegative values, so it encloses the builtin result from below without a rounding tolerance. It uses the same native square-root operation. When (m_L=0), zero is valid and avoids division by a possibly zero magnitude.

The harness enables this bound for the source-reviewed Windows x64 Node 24.22.0 and Chrome 157.0.8103.79 builds with JavaScript JIT disabled. Node checks its executable and V8 versions plus the launch flag. Chrome is launched by the harness and the DevTools session verifies exact browser revision, V8 version and command-line flag before passing the runtime identity to the Worker. A generic web page lacks that attestation. The research bound remains scoped to the reviewed builds, and the scorer still uses native Math.hypot. [Node V8 builtin](https://raw.githubusercontent.com/nodejs/node/v24.22.0/deps/v8/src/builtins/math.tq), [Chromium V8 dependency](https://raw.githubusercontent.com/chromium/chromium/6dc9bc3bdaea5c35ed6d41fceab2f7a3a2227c4f/DEPS), [Chrome V8 builtin at the pinned revision](https://raw.githubusercontent.com/v8/v8/307108153d1e35e6e74528ee55f97b0cd59bf182/src/builtins/math.tq).

Both audited x64 instruction selectors map Float64Sqrt to the same scalar square-root operation used by the two builtins. [Node x64 lowering](https://raw.githubusercontent.com/nodejs/node/v24.22.0/deps/v8/src/compiler/backend/x64/instruction-selector-x64.cc), [Chrome x64 lowering](https://raw.githubusercontent.com/v8/v8/307108153d1e35e6e74528ee55f97b0cd59bf182/src/compiler/backend/x64/instruction-selector-x64.cc).

## Versioned deterministic norm and interval bound

The research objective version `binary64-normalized-hypot-v1` defines its own two-argument norm. It takes the larger absolute input as the scale, divides the smaller by that scale with binary64 arithmetic, and computes the binary64 sum (s=1+r^2). The final product is the correctly rounded binary64 square root of (s) times the scale, rounded in that multiplication. This specifies the individual operations and intermediate rounding points. It is a versioned normalized norm, with no promise that an implementation-approximated Math.hypot elsewhere gives the same bits. [ECMAScript Number arithmetic](https://tc39.es/ecma262/multipage/ecmascript-data-types-and-values.html#sec-ecmascript-language-types-number-type).

Since (1 \le s \le 2), (s \times 2^{52}) is an exactly representable integer and the square root lies on the binary64 grid of spacing (2^{-52}) when rounded. With integer (N=(s \times 2^{52}) \times 2^{52}), find (k=\lfloor\sqrt{N}\rfloor). The exact integer comparison (4N>(2k+1)^2) determines whether to round up. Equality is impossible because the right side is odd. A native Math.sqrt estimate is accepted only after integer comparisons verify the floor root, with integer Newton iteration as fallback. Thus the host estimate cannot affect the returned bits.

For each pair of axis intervals, bound the smaller absolute component from below, the larger absolute component from below and from above, and divide the smaller lower by the larger upper. Division is monotone for nonnegative numerator and positive denominator. The deterministic square root, binary64 addition and multiplication, and final nonnegative weighted score are monotone on these inputs. The resulting norm lower bound uses the same versioned arithmetic as the scorer, including both normalization constants and the final product. If the lower scale is zero, the norm lower bound is zero. This proof is independent of runtime Math.hypot and does not need a V8 version or launch flag.

The deterministic norm applies only when the research driver explicitly selects it. Native-score screening adapters stay on their existing objective. All other mount, context and calibration guards still apply to this certificate.

## Separating gun-kick and chart calibration

The guarded active-control classifier reads the actual mounted occurrence and its native tune context. A score-affecting control must write exactly one additive multiplier to each axis of either the chart pair or the gun-kick pair. Other emitted targets must be among the already audited non-objective targets. The mount bound includes the native extrema from every admitted score-affecting dial, including optional mounts. A missing manifest or unsupported active control stops the guarded fixture instead of freezing a potentially relevant dial.

For a fixed legal layout, the two groups have disjoint score dependencies. Chart controls do not write kick inputs, and kick controls do not write chart inputs, references, timing, camera inputs or main-stat curve inputs. Terms such as movement speed remain outside this scalar objective. Neither group changes mounting legality or cost under the fixture contract. Consequently a native kick minimum can be paired with every chart tuple. That minimizes recoil loss for each such tuple because the weight on kick is nonnegative and the native score arithmetic is monotone in the kick term.

The kick subproblem uses the same ordered native bucket fold and deterministic norm bound as the other guarded subproblems. It evaluates legal singleton settings exactly and rejects a kick box only when its norm lower bound cannot improve the best feasible kick value. The winning legal kick settings attach to every scored chart witness. A layout with no active chart controls has a single empty chart tuple, and a layout with no kick controls keeps its fixed native kick value. The argument allows two active kick controls and does not assume endpoint optima or raw-axis monotonicity of the rounded norm.

## Guaranteed half-max incumbent

Let H be a certified upper bound on the fixture maximum and m a feasible evaluated build with gain at least H/2. The true maximum is at most H, so m qualifies for Minimum Acceptable even before the true threshold is known. A branch whose cost lower bound exceeds the cost of m cannot win Minimum Acceptable. At equal cost it cannot win if its gain upper bound is at most the gain of m, under the higher-gain tie rule. A branch can be dropped only if its independent Maximum and Balanced checks also exclude improvement. Use this rule only with a valid fixture-wide upper bound, an already evaluated feasible incumbent, and valid branch cost and gain bounds.

Prioritizing mount paths changes traversal only. Every decision still branches over the same compiled choices and keeps the same compatibility constraints, including unresolved parent choices. The regression compares reordered and default traversals without gain cuts and checks that a cheaper feasible build below the conservative half-max threshold can still win once the true maximum is known. It also checks that a more expensive branch is skipped once a qualifying cheap incumbent is available. Regression (no longer kept).

## Balanced with certified price endpoints

Let m be the certified Minimum Acceptable cost and M the certified Maximum Performance cost, including their tie rules. Balanced admits only costs satisfying m < C < M and maximizes gain divided by C, breaking ratio ties by higher gain. The endpoints are resolved first. An unfinished endpoint search cannot establish the price window. An unrestricted ratio winner or a cheaply dominating layout can lie beyond the window, so the second pass restarts over the compiled domain.

For integer nonnegative costs, an unresolved branch with cost lower bound L, cost upper bound U and gain upper bound H has eligible costs in [max(L, m + 1), min(U, M - 1)]. The branch is infeasible when that interval is empty. For H at least zero, divide H by the lower end. For negative H, divide by the upper end. These choices yield an upper bound on gain per point by monotonicity of division for positive denominators. Resolved layouts use their exact cost for both ends. Unresolved mounts can leave U unbounded. A branch can be cut if its ratio bound is below the incumbent ratio, or if it ties and its gain bound cannot beat the incumbent gain.

The regression filters a finite set independently and checks the winning value, including a cheaper out-of-window ratio winner and an in-window winner whose gain is matched by a cheaper excluded build. It also checks strict endpoint exclusion, a window with no legal integer cost, negative gains and a stopped search with an unresolved bound. Apply the integer-adjusted bound only to integer pricing. Regression (no longer kept).


With a strict performance floor F from the certified Minimum Acceptable row, a branch is also ineligible when H is at most F. A gain exactly equal to F fails eligibility. This holds independently of the ratio bound. The regression verifies that a cheaper ratio winner at exactly F is excluded, and that a price window containing only gains at or below F certifies no Balanced build.

For incremental gain per point, subtract F from H and divide by the smallest possible extra cost, max(1, L - m). Eligibility guarantees a positive increment in score and cost. For gain above the line between the endpoints, use the certified slope s and bound the surplus by (H - F) - s * max(1, L - m). The slope is nonnegative, so higher cost cannot increase this bound. Both rules preserve gain as the secondary ordering on an objective tie. Regression fixtures distinguish the two optima. These are separate objective choices within the same admissible price and gain window.

### Relative Minimum Acceptable threshold

For a fixed share s in (0, 1], the true threshold is s times the attainable maximum gain. Multiplying the available lower and upper maximum bounds by s preserves their order. The archive lookup at the scaled upper bound gives a certainly qualifying incumbent. The scaled lower bound gives the optimistic threshold used to preserve unresolved cheaper contenders. A pre-certified fixture-wide upper bound H still supports the guaranteed-incumbent cut when a feasible row reaches sH. Equality at the threshold qualifies. The 60% fixture checks equality, the cheaper rejected row and the interrupted lower-cost certificate. Regression (no longer kept).

### Exact search across four partitions

The ordinary M4A1 domain splits by explicit barrel choice, with one additional alternative for layouts that use the bundled barrel. Each compiled layout has at most one explicit choice at that path. The coordinator obtains exact ordinary layout counts for the alternatives and assigns each alternative to one of four Workers. Their counts sum to 12,268,642. Each Worker also checks its restricted count before search.

In the endpoint pass each Worker retains its nondominated cost/gain witnesses. Let L be its local maximum witness and let H be the global gain upper bound used during local search. The unknown global Minimum threshold lies between 0.6L and 0.6H. Local pruning must preserve a cost-minimizing witness for every threshold in that range, up to identical values. A dominated witness can be dropped because the dominating witness also qualifies and cannot cost more. A guaranteed qualifying witness at 0.6H can close branches whose cost and gain bounds rule out improvement. The union of the four archives therefore suffices to select Minimum at 60% of the merged, certified Maximum. If any endpoint partition is open, the preview reports a qualifying minimum only at the scaled global upper bound and withholds endpoint proofs.

The coordinator sends one certified price/gain window and the best eligible seed from the combined archive to all Workers. A valid seed from any partition is a lower bound on the global Balanced objective. A Worker can cut branches that cannot beat it even if the seed is outside that Worker's assigned mounts. The global objective upper bound is the maximum of the four reported bounds. The demo certifies Balanced only when all four partitions certify their work under this window. [Partition and certificate tests](../../tests/archive/exact_beta_pool.mjs).
# Shared resolved-layout calibration bounds

The local exact ordinary solver checks for the pinned native state and chart
contracts, validates the resolved profile against the native 20-shot chart,
and restricts varying chart writes to one additive multiplier per recoil axis
per control. Other allowed writes leave the recoil profile, firing timeline,
and main-stat mappings fixed. Contexts that fail a guard use direct native
evaluation of the full tuning grid.

For each admitted calibration box, the ordered axis replay encloses the native
binary64 operations. The chart enclosure gives a lower bound on
`vertical excursion + horizontal tier × horizontal distance`, including the
200 ms speed thresholds. The search skips a box when that bound strictly exceeds
the cap. It also skips a box when its lower loss strictly exceeds the incumbent
at the same price. This preserves handling ties and all price categories.

For the legacy multiplier score, the same ordered replay provides the two
native recoil inputs. The solver calls the native norm when both ranges are
singletons and uses zero for a varying pair. This leaves the existing camera,
kick, and inert-control reductions available to eligible burst and single-fire
layouts. The separate spam-axis fold keeps its direct evaluation path.

When the finite kick tree exceeds its size limit, the solver evaluates the
ordered native kick pair for an exact assignment before full scoring. For a
prefix with one bounded grid remaining, it scans that final grid for the
minimum and caches it by prefix. After it has covered every prefix, it can
reuse the overall minimum for layouts with the same ordered program and
native position tables. The cutoff is strict, so all ties in kick loss still
reach the handling comparison if they can match the incumbent.

For nonsingleton horizontal ranges, a second speed floor retains the same
multiplier at every shot. Each unrounded position is the cumulative sum of the
scaled source coefficients divided by ten, times the multiplier. Interpolating
those slopes and subtracting the slopes of each window's endpoints gives a
displacement slope. The largest absolute window slope times the minimum
absolute multiplier bounds the peak real displacement from below after
subtracting the error allowance. Ranges crossing zero have a zero floor.

Each window endpoint is a convex combination of rounded points, so the
five-decimal quantization contributes at most half a decimal unit per endpoint
before binary64 error. With at most 64 shots, the implementation allows
`4096 × Number.EPSILON × max(1, scale)` in displacement units, where scale
bounds the sum of the absolute coefficients times the maximum absolute
multiplier. Each ordered sum contributes at most 64 addition roundoffs
plus the product and division roundoffs per term. The slope calculation
has the same accumulation bound. The remaining operations are the decimal
scaling and unscaling, two endpoint interpolations in each calculation,
their subtraction and the final speed division. Their magnitudes are
bounded by the coefficient mass after factoring out the multiplier.
The guard restricts interpolation durations to 1 through 10¹² ms and
caps scale at 10¹² to keep intermediates finite and prevent the interpolation
division from amplifying subnormal rounding. The
solver takes the larger of this floor and the original interval floor,
and uses the original ordered replay for singleton axes.

The same shared-axis argument bounds vertical excursion. The difference
between the largest and smallest cumulative vertical slopes, multiplied by
the minimum absolute vertical multiplier, is a floor on the unrounded
excursion. Subtracting one five-decimal unit and the binary64 allowance
above covers the two rounded points and their subtraction. Singleton axes
retain the ordered replay.

Camera is constant within admitted boxes. When independent kick controls write
one additive multiplier per kick axis, the solver replays both ordered axes
at every kick tuple and applies the same native norm as the scorer. Each
prefix of kick choices stores the smallest evaluated norm below it. The chart
bound uses the root minimum until the search fixes all chart choices. It then
uses the corresponding prefix minimum as it fixes each kick choice. This
keeps kick settings that can tie on loss and win on handling. The kick
subdomain is limited to 16,384 prefix and leaf nodes for this bound, with
up to 65,536 cached nodes per request. Larger or unsupported subdomains
use zero as the kick floor.

An ADS-only control can use its smallest native additive multiplier when the
ordered ADS replay proves the initial value plus addends and the final scale
are nonnegative. The relative handling loss is monotone in ADS time. A
constant native absolute mapping can supply the initial value, and other ADS
writers remain in the sign check. Because the eliminated control can change
only ADS time and inert targets, replacing it leaves the loss, cap and stat
floors unchanged. Unsupported writers keep their full native domains.

With the same guards, controls whose targets affect only view settings, breath
scale, aim movement sway, ADS movement speed or bullet velocity use one legal
representative. These targets do not enter the recoil objective, the handling
tie-break, the main-stat floors or the fixed chart. Unknown controls keep all
their positions. Exhaustive parity suite (no longer kept).

## Witness-backed priced mount cuts

For integer-priced domains the mount enumerator builds suffix sums from
the remaining socket choices. It includes incompatible combinations, so
adding the already-selected cost and applying the budget gives a superset
of possible completion prices. Every price in that superset must have a
scored witness before the branch can be cut. The loss lower bound must
strictly exceed the largest of those witness losses. Equal-loss completions
remain eligible for the handling tie-break. This preserves the best witness at
each price used by Max, Minimum Acceptable and Balanced.

Suffix sets with more than 2,048 entries disable this check at that depth
and all earlier depths. Non-integer prices, incomplete witness coverage
and unsupported native loss enclosures also leave the branch searchable.
The existing pattern-cap bound runs first when applicable.
Native mount-cut regression (no longer kept).

Staged searches use the chart floor from the loss enclosure for the pattern
cap in the same pass. A declined loss enclosure falls back to the separate
pattern enclosure. Tune envelopes cover the minimum and maximum of the
legal positions for a required mount. An optional mount already contributes
the neutral alternative through the mount domain, so required tune envelopes
need no extra zero unless a legal position emits it.

## Category-specific ordinary phases

Max cuts a layout or branch when its loss lower bound strictly exceeds the
loss of a qualifying witness. Equal loss remains searchable for handling and
price. The Max mount bound can reuse a finite native kick floor when all
possible kick writers are fixed or one remains optional. The guard requires
equal static multiplication factors and equal paired `Mult_A` tune values on the two kick axes, plus one
shared `DeltaMappingThenScale` from a bounded integer main-stat range. The
program enumerates the legal combinations of up to three tune values and every binary64 fold of
the fixed static factors across source orders. It then appends each possible
native curve scale and calls the same native norm as the scorer. Taking the
minimum covers the actual mount order and stat, even though some combinations
in the enclosure may be infeasible. The first two tune additions commute from
zero. With three writers, each writer can be the final addend, so the bound
covers all three possible final additions before taking the minimum.
For one optional writer, the bound covers its absence and presence
using the same stat range for each and takes the smaller native norm floor.
M4A1 Detonation also allows two optional writers by taking the minimum over
the four presence and absence combinations. Unsupported writers, optional
sets above the limit, and domains that exceed the work cap keep the existing
norm floor. Balanced can use the same
native kick floor when there is no pattern cap.
Native enumeration and mount parity (no longer kept).

Once all Max partitions close, Min uses the fixed threshold
`0.6 * maximum.score`. For a lower bound `L` its optimistic score is
`100 - L`, evaluated in the same order as the native objective. A score
strictly below the threshold cannot qualify. A qualifying witness caps
the prices Min needs to consider. At the incumbent price Min still searches
equal loss for the handling tie-break.

Balanced opens after both endpoints close. Its score must exceed Min's score
and its price must lie strictly between Min and Max. Because the line between
the endpoint scores has a nonnegative slope, using the smallest possible
completion price and the optimistic score bounds the surplus above the line.
The solver cuts only when the upper bound is strictly less than the
incumbent surplus. It uses the original floating-point expression order.
Before computing the recoil bound, Balanced can substitute the certified
Max score into this expression at the cheapest possible eligible price.
Even Max's score is insufficient when that optimistic merit is strictly below
the Balanced incumbent. The search also skips integer-priced subtrees whose
cheapest completion reaches or exceeds Max's price. When there is a Balanced
incumbent, the largest competitive integer price gives a tighter ceiling.
The solver finds it by binary search using the same merit expression. The
ceiling intersects the cheapest possible suffix price before entering a child
branch. Prices tied with the incumbent's merit remain searchable.
When the exact suffix table exceeds its size cap, the cheapest completion
estimate, rounded up to the first price above Min if needed, still bounds
Balanced merit. This fallback applies only to integer price domains.
Integer suffix prices are a superset of legal prices. Branches with
fractional or unsupported suffix prices keep the resolved-layout cost test.
For nonnegative integer prices, Min also adds the cheapest remaining choice
at each slot to the selected cost. Ignoring cross-slot compatibility can only
lower this estimate, so a branch above the incumbent price can be dropped
even where the suffix price table exceeds its size cap. Equality stays in
the search for the loss and handling tie-breaks.

Every staged partition searches the same representatives throughout the
proof. The same-price grouping is limited to ordinary sight and magwell
leaf choices with the same host availability, the same ordered native
static operations, and only view calibration. The groups exclude locked
paths and items with mount, occupancy, special-fire or ammo dependencies.
The applied result uses a concrete legal attachment. Grouping regression (no longer kept).

For stock, uncapped CI-19 Detonation, the staged solver replays catalog starts
to initialize the archive. It verifies each mount selection against the
compiled model and checks every supplied tuning value against the native grid
before scoring. A start supplies a feasible witness. Proof still requires
every partition in the corresponding phase to close. The earlier traversal
of barrel and muzzle choices in CI-19 Max and Balanced and AKS-74 Detonation
Max changes the order of visits only.
Start and partition regression (no longer kept).

For admitted stat mappings, an integer-valued main stat with only integer
addends can use the finite grid inside its interval. The bound evaluates
the native curve at every integer in that grid. If two norm axes use the
same stat and all other terms are fixed, the bound supplies each pair to
the same native norm as the scorer and takes the smallest result. This
keeps the stat value shared across the paired axes. The branch uses
the existing conservative norm floor when the finite-grid guards fail.
An unordered bucket fold with at most two nonidentity operands per
completion also needs no regrouping allowance.

At a resolved layout, the ordered horizontal interval alone determines the
weighted horizontal distance. The vertical interval
alone determines the excursion. The staged solver caches those two values
by exact interval endpoints inside a request and for a fixed profile and
timeline. Their sum uses the same arithmetic as the uncached bound.

The ordered axis replay folds the fixed Initial, Addend and Mult_C buckets
once per layout. It keeps the source order inside Mult_A and computes both
interval endpoints in that order. The staged search can reuse completed
calibration exclusions when the ordered programs and their native position
tables match. A cap-only exclusion requires every cut to follow from the
same fixed cap. A Max loss exclusion also requires matching camera and kick
bound inputs and a Max incumbent at least as strong as the recorded
cutoff. A traversal that evaluated a full tuple, dropped its bounds, or
reached a deadline supplies no reusable exclusion.

A timeout or failed shard closes no new phase. Earlier completed phases
remain proven. An interrupted Max phase can return provisional price
categories from its witnessed rows. [Independent oracle and phase parity](../../tests/native_oracle.mjs).

## Fixed-factor product sets

The native kernel starts each target's `multC` at 1 and multiplies it by
every `Mult_C` operation in operation order (`multC *= value`). A
`DeltaMappingThenScale` mapping then multiplies it by the curve value, and
the getter returns `((initial + addend) * (1 + multA)) * multC`. The mount
bound encloses the folded product (`foldedProductGroups`). Two non-identity
factors are exact because binary64 multiplication commutes. Three or more
get a rounding allowance, so the interval is no longer a point. The finite
norm grid ([admitted stat mappings](#category-specific-ordinary-phases))
needs a point, so such a target fell back to the zero norm floor.

Optic risers `13210000012` and `13210000013` write `Mult_C` 1.04 to both
camera axes (`GRecoil_HShake`, `GRecoil_VShake`) and both kick axes. With
the weapon's own factors, a riser layout has three or more camera factors, so
its camera term was 0 in every mount bound. On MP5 p18 the leaf bound of a
riser layout was 46.44, against a layout bound of 63.89 and a cutoff of
46.58. Only the per-layout [patch forecast](#patch-packages) cut these
layouts.

**The set.** `finiteProductValues` lists every value the native fold can
take. It applies when every `Mult_C` atom a branch can activate for a camera,
kick or (non-chart presets) recoil target is a fixed positive finite number.
It chooses one alternative per path group, including absence, and enumerates
every order of the chosen factors. Identity factors are dropped, since
`x * 1` is `x`. Orders use the subset recursion: `values(S)` is the union
over `x` in `S` of `values(S without x) * x`, with `values({}) = {1}`. The
last multiplication of any order is by some `x` applied to a fold of the
others. By induction the set holds the native value for the actual mount
order. Equal factors give equal remainders and are skipped once. Tune ranges
are not fixed atoms and keep the enclosure. More than 10 factors, 64
alternative combinations or 64 distinct values also keep the enclosure.

**The bound.** For each integer stat value `s` in the main-stat grid, the
target's candidates are `scaleBase * (p * curve(s))` for every `p` in its
set, in the native operation order. As before, `scaleBase` is
`(base + addend) * (1 + multA)`. It requires point `addend` and `multA` and
no initial write. The paired axes keep their shared `s` and take their `p`
independently. Every pair goes to the same native norm as the scorer, and the
smallest result is used. The actual mount order gives one `p` for each axis,
so the actual native norm is among the pairs. This needs no monotonicity of
`Math.hypot`. With a single `p` per axis it is the previous finite-grid
bound.

The fixed kick floor ([category-specific phases](#category-specific-ordinary-phases))
already enumerated fold orders, by recursion over permutations. It now uses
the same subset recursion, which gives the same set. It also allows up to 10
fixed kick factors instead of 6. Two stacked risers with an optic reach 7.

This is a bound, not a domain reduction. It removes no choice, so it has no
`domain_reductions` reason. Its cuts use the existing strict comparisons, so
tied builds stay searchable and certificates are unchanged.

**Evidence.** `tests/branch_native_ranges.mjs` compares the set with brute
force over every selection and permutation. It checks 504 sets, including a
riser stack and an optional second riser, and a seven-factor kick floor.
The oracle's riser fixture is CI-19 with a muzzle, a stock, an optic or the
multipurpose riser at `11`, a riser or optic at `11/50`, an optic at
`11/50/41`, and empty risers allowed. It runs the staged mount bound to each
of its 20 layouts. Each leaf bound must be at most the layout's exhaustive
best loss and within 2 of it; the earlier enclosure left the double-riser
layout 17 points below. The fixture also asserts that product sets were used
and that staged results with 1 and 4 jobs match the exhaustive certificate.
[Native oracle](../../tests/native_oracle.mjs). Measured
effect: [solver performance](../archive/node_solver_performance.md#changes-and-measured-effect).

## Interchangeable patch slots

Handguard panels and patches multiply the mount domain without changing what
the scorer sees: six slots with five patches each give 6^6 = 46,656
placements but only 462 multisets. `tools/exact_ordinary_symmetry.mjs` keeps
one placement of each multiset. It is a domain reduction, not a bound: it
drops a build only when a legal build with the same native state, the same
price and a strictly smaller canonical configuration key exists.

**Pure patch item** (derived from the catalog, no item list): no sockets,
tunes, bound ammo or laser selection; not named in coupling, extra occupancy
or special fire; not a sight or magwell (the same-price groups below may keep
a requested one over a smaller id); and at every node where it can mount in a candidate slot,
the native `collect` program is the same multiset of `StaticAttributeModify`
operations with scope `NONE` on `WeaponMainAttribute.MainAttrValues.[2-6]` or
`DisplayAttrValues.[2-6]`, each a safe-integer `Addend` or a `Mult_A` of 0.
Panels, patches, some rail covers and some muzzles qualify on current packs. **Candidate slot**: not locked, no default or forced-mount rule, no
extra occupancy from any item of its host, and no model row other than the
one-choice, retention, one-mount, budget, laser and ammo rows reads its
choices or nodes. The whole pack must write only safe-integer `Addend` values
(|v| ≤ 2^20) to those targets, from any source including tunes; otherwise the
reduction is off.

**Equal native state.** The native fold keeps per target `addend`, `multA`
and `multC` and returns `(initial + addend) * (1 + multA) * multC`. Moving a
pure patch to another candidate slot moves its operation block within the
mount order and leaves the order of all other blocks unchanged, because the
patch hosts nothing. Integer additions below 2^53 are exact in any order.
Adding `±0` to the `multA` sum, which starts at `+0`, leaves every partial sum
unchanged. Patches write no `multC` or `initial`. So every bucket, main and
display attribute, mapped value and reference is bit-identical. The patch is
outside special fire, so `kernel.s`/`kernel.n` fire control, the chart,
camera, kick, handling, stat floors, detailed limits and Gun Stability are
identical too. Only `appliedParts` order differs, and it is read only through
special-fire overrides.

**Equal legality and price.** Price is per item, so a permutation keeps it.
The rows that read a candidate slot treat every slot and item alike, except
retention: patch `x` at slot `q` needs an equipped node, that is, an active
host whose slot `q` offers `x`. With no rule and no occupancy at `q`, that
node is equipped exactly when its host is active. The reduction swaps a patch
into a slot only when the global choice exists, it is not restricted for the
whole request, and some host offering it is *definitely* active under the
partial assignment (mount-model activation 2). This keeps the reduction
independent of partitions.

**The rule.** Order values as item id in code-unit order, with empty after
every item. Sort the candidate slots by path in code-unit order. When the
walk fixes a candidate slot, and again at each complete layout, it rejects
the assignment if two decided slots `p < q` hold patch-or-empty values
`v(p) > v(q)` and each value is definitely legal in the other slot. The
swap gives a legal build with the same state and price. The canonical key is
the JSON text of sorted `[slotPath, itemId]` rows, and its first differing
row is at `p`: there the swapped build has the smaller item, or an item where
the original has none (a row with a smaller path, or `,` against `]`, sorts
first). So the swap is strictly smaller. Every completion of the partial
assignment keeps that swap, so the cut is sound at interior nodes.

**Certificates are unchanged.** Let `B` be the build a phase certified
without this reduction: the smallest key among the tied builds the other
reductions keep. Suppose the rule drops `B`. Let `B'` be the smallest key in
`B`'s permutation class; the rule keeps it, it ties `B` exactly and its key
is smaller, so some other reduction drops `B'`. The sight and magwell groups
cannot, because `B'` holds the same sights and magwells in the same slots as
`B`. Equivalent covers can drop `B'` only for a strictly
costlier cover in a slot where a cheaper cover has the same program and
legality; replacing it gives a legal build with `B`'s state at a lower price.
That build beats `B` in Max and Min, and in Balanced it either has higher
merit or contradicts certified Min (as in the cover proof). Either way `B`
was not certified, a contradiction. So the rule never drops a certified
build, and every build it drops has a kept-or-better twin. Mount bounds, suffix price tables, witness-backed price
cuts and partitions enclose a superset of the walked builds, so they stay
sound. Seeds and stored starts are not filtered; a seed loses exact ties to
full-search builds.

**Evidence.** Native brute force over every patch placement (CI-19 with the
six-slot handguard: 46,656 placements; M4A1 stock and tuned stock with grip:
7,776 each) found 0 differences in state, mapped values, references, scorer
components, objectives, calculator output, Gun Stability and sampled charts
within a multiset. Random legal builds on CI-19, M4A1, 725 and R93 (4,000
each) gave 15,466 rule swaps; every twin passed the compiled model and the
native resolver at the same price with a smaller key and identical outputs.
The oracle's panel fixture (CI-19, barrel `13020000514`, two panels on three
slots) asserts that the optimum mounts a panel, that permuted builds tie,
that the reduction cuts, and that direct and staged (1, 4 and 8 jobs)
certificates equal the exhaustive smallest tied build with the reduction on
and off. [Panel fixture](../../tests/native_oracle.mjs).

## Patch packages

`tools/exact_ordinary_patch_packages.mjs` treats the pure patches of one
layout as a package. It reuses the [patch-slot](#interchangeable-patch-slots)
definitions unchanged (`preparePatchBlock`): pure patch item, candidate slot,
the block (candidate slots sorted by path) and `accepts(b, r, activation)`.
The **free slots** of a layout are the block slots that hold a pure patch or
nothing; the **rest** is every other row. A package is the assignment on the
free slots; its **totals** are the per-target sums of its items' Addends
(main and display attributes 2-6). It adds three cuts.

**Equal totals give equal native state.** The native fold of a target is
`(initial + addend) * (1 + multA) * multC`. A pure patch writes only
safe-integer Addends and `Mult_A` 0 to those targets, and an Addend on
`MainAttrValues.k` is also added to the direct-rule targets of `k` that have
no curve mapping (kernel `F`). So every bucket a package reaches is the rest's
bucket plus a package total. Integer sums below 2^53 are exact in any order,
and `±0` leaves `multA` unchanged. Two packages with equal totals therefore
give bit-identical buckets, main and display attributes, mapped values and
references, for every tuning. Pure patches are outside special fire, and
`appliedParts` is read only through special-fire overrides (and the output
fingerprint), so fire control, the chart, camera, kick, Handling, floors,
detailed limits and Gun Stability are identical too. This extends the
permutation argument above from moved items to different items.

**Twin legality and the key order.** A twin replaces the package by another
assignment `Q` of the same free slots, each value empty or `accepts`-legal
under the walk's activation (a global choice whose host is definitely
active). As in the symmetry proof, the rows that read a candidate slot treat
items alike except retention, which `accepts` covers; the budget row holds
when `Q` costs no more. The rest is unchanged, so the canonical keys of the
two builds first differ at a free slot. Item ids compare in code units with
empty last (the module requires every compiled path to be a safe identity, so
JSON text order is code-unit order). Neither depends on partitions,
incumbents or workers.

**Layer 1 (equal totals, always on).** When the walk has decided the last
block slot, and again at each layout, drop the package `P` if some twin `Q`
has the same totals on every target and costs less, or costs the same with a
smaller key over the free slots. Every completion of `Q` has the same state
as the matching completion of `P` at no higher price and a strictly earlier
place in `compareOrdinaryRows`. It needs no declarations.

**Layer 3 (dominance, declared directions).** `tools/stat_directions.mjs`
declares, per main stat, how raising it alone moves each reader of a request:
the preset's objectives in lexicographic order (Lowest Recoil: `ads_recoil`
reads Control and Stability as `higher`, Handling and Accuracy as `ignore`;
`handling` reads Handling as `higher`), the pattern cap, each
`minimum_stats` floor (`higher` on its own stat) and each detailed limit
(which main stats feed it). Display attributes are `ignore`. Readers combine
per stat: `ignore` yields, equal directions stay, anything else is `any`;
undeclared is `any`. Drop `P` if some twin `Q` costs less, or the same with a
smaller key, and its totals cover `P`'s: `>=` on `higher` targets, `<=` on
`lower`, equal on `any`, free on `ignore`. Going from `P`'s totals to `Q`'s
is a chain of single-unit moves of one attribute; by the declarations no
move makes any reader of the request worse, for every completion and every
tuning (patches have no tunes, so both layouts have the same grid). So the
`Q` build meets every floor, cap and limit that the `P` build meets, and its
best row is at least as good in loss and in Handling at no higher price,
hence strictly earlier in `compareOrdinaryRows` by price or key. Max and Min
then prefer it. In Balanced its merit is at least as high; if it is
ineligible because its price is at or below certified Min, it would have
contradicted Min (as in the cover proof).

**Certificates are unchanged.** Every build dropped by layers 1 and 3 has a
strictly preferred twin in the full domain (by price, else by key; the
score is never worse). As in the symmetry proof, a twin that another
reduction drops has a strictly preferred build in turn: sight and magwell
groups treat `B` and its twin alike (pure patches are neither), equivalent
covers only swap in a strictly cheaper cover, and the tuning reductions keep
a row at least as good on all three scores. The order is total and the
domain finite, so the build a phase certified without these cuts is kept.

**The declarations are checked, not proven from the code.** The guardrail
`tests/stat_directions.mjs` moves each main attribute by +1 and -1 (and
each display attribute alone) through the native calculator on stock and
random builds with random tuning, for both presets, Lowest Recoil with
single-shot firing, the pattern component, the floors and every detailed
stat, and fails on any move against a declaration; clamps may hold a value
flat. 2026-12-04: 69 weapons × 20 builds, 0 violations (default run: 10
weapons × 12 builds). The declarations also rest on the attribute rules they
were checked with: `packStatDirections` makes a stat `any` for any pack whose
rule (direct targets, mapped targets and mapping types) differs from
`attributeRuleShapes`, or whose curve leaves its trend on a 1/8 grid 64
units past its points. All 69 weapons × 3 modes × 5 stats match.

**Forecast (bound, Max, Min and Balanced).** For a layout, let `F` be its
free slots that the resolved layout has, and `O(b)` the pure patches among
slot `b`'s resolved options. The rest fixes every host (pure patches host
nothing), so every layout with the same rest has the same `F` and `O`; a
layout holding a non-pure option at `b` has that item in its rest. Using
the primary objective's directions alone (loss), require every `any` target
to be zero on all of `O`. A slot is **raising** if the empty slot does not
cover everything it offers; each raising slot needs an offered patch that
covers everything it offers and the empty slot (`own`). If one patch `m`
offered at every raising slot covers everything they offer and the empty
slot (`uniform`), and the patches they offer that move a `higher` or
`lower` target cost at least `p > 0`, at most `k = floor((budget - rest
price) / p)` of those fit; `P*` is the rest plus `m` in the first
`min(k, |raising|)` raising slots. Otherwise `P*` is the rest plus each
raising slot's `own`. Every layout with the same rest has free-slot totals
covered by `P*`'s: non-raising slots and patches moving no read target are
covered by empty, every other item by `m` (at most `k` of them) or by its
slot's `own`. By the declarations its loss is at least `P*`'s for every
tuning. The forecast takes `P*`'s root layout bound over the whole tuning
grid (no stat-limit restriction, `prepareOrdinaryBound`), which is at most
`P*`'s best loss. If it exceeds the Max cutoff, or `stage.mountCut` rejects
it at the rest price (every completion costs at least that), the layout is
cut before its own bound or scoring. The comparison is the same strict one
as the layout cut, so a tied build is never cut. One bound per rest is
cached and compared with the current cutoff each time. `P*` need not be
legal or affordable; it must only resolve unchanged (else no forecast).
The cut is per layout, not per walk branch: a walk order with the
patch-only slots last, cutting the node where only they remain, closed
CI-19 p5 Max in 92-122 s against 68 s per layout (fewer layouts, but the
order weakened the mount bounds), so it was not kept.

**Disable conditions.** No block (as for symmetry), an unsafe compiled path,
a price that is not a non-negative safe integer, an Addend above 2^20, a
frontier over 2^15 (total, price) states for one free-slot shape (that shape
keeps every package), a nonzero `any` loss target, a raising slot without
`own`, `P*` that the resolver changes, or an unbounded layout (a bound that
throws is counted in `patch_forecast_errors`): each turns the part off. Undeclared readers (another
preset, an unknown detailed stat) make every stat `any`, which leaves layer 1
only. Seeds and stored starts are not filtered.

**Evidence.** Oracle fixtures ([native oracle](../../tests/native_oracle.mjs)):
CI-19 with four muzzles and five patches on three patch-only slots, where
`{001, 005, -}` and `{020, 010, 010}` have equal totals at different prices
and 015 (+4 Accuracy) is dominated by 001 under Lowest Recoil; and the same
with an Accuracy floor of 52 (44 without patches), where two 015 must stay.
The first asserts layer-1, layer-3 and forecast cuts; both assert the
canonical tied certificate, identical certificates with packages,
dominance, forecast and symmetry off, and staged with 1, 4 and 8 jobs. The
first also records every forecast with mount bounds off and asserts each is
at most the exhaustive best loss of its rest. Measured effect:
[solver performance](../archive/node_solver_performance.md#changes-and-measured-effect).

## Exact ties

All Exact ordinary archives, shard merges, phase incumbents and category
choices use one order, `compareOrdinaryRows` in
`tools/exact_ordinary_phase.mjs`: loss, then handling, then price. On an
exact tie in all three, a build found by the full search precedes a seed or
replayed start. Then the smaller canonical configuration key (sorted
`slotPath`/`itemId` pairs in code-unit order) wins, then the smaller
canonical tuning key (slot and control keys sorted). Shards merge in
partition order.

**The certified build on an exact tie** is the smallest key among the tied
builds that the proving phase keeps after the dominance reductions below.
The argument:

1. No incumbent cut removes a build that ties the final optimum. Every
   incumbent comparison is strict, or keeps equality: layout, kick-node and
   tuning-box loss cuts (`lower > incumbent`), the small legacy grid, the Max
   phase cut, the Min same-price cut, the Balanced merit cut and merit price
   ceiling (equal merit stays), and the mount loss, price, phase and budget
   cuts. Shared incumbents are witness-backed and also compared strictly.
   The Max program memo replays only traversals that scored nothing and
   whose cuts were strict at a cutoff no stronger than the current one.
   Pattern-cap, stat-limit and floor cuts remove only infeasible builds.
   Incumbent timing therefore changes which other builds are scored, never
   whether a tied build is scored.
2. Reductions that drop tied builds depend only on the layout and request.
   They do not depend on incumbents, partitions or workers:
   - same-price sight and magwell groups keep the requested or smallest item;
   - equivalent covers drop only strictly costlier items, which never tie on price;
   - interchangeable patch slots keep the smallest key of each permutation class
     ([below](#interchangeable-patch-slots));
   - patch packages drop only packages with a cheaper or smaller-key twin that is
     at least as good ([below](#patch-packages));
   - inert, optic-only and Ash-12 aim-offset controls keep the first ordered position;
   - handling- and stat-dominance keep the first extreme position in that order.

   The order puts the requested (or default) position first. Max with a
   stored solver start puts the start's position first instead.
3. Seeds, hardware-ranked starts and replayed starts can carry tunings
   outside the reduced grid. The reductions are dominance-sound, so the
   same layout's reduced grid holds a build at least as good on all three
   scores, and a tie goes to that full-search build.
4. Phases can order tuning differently (point 2), and each phase scores a
   timing-dependent subset of the builds that the other phases prove.
   Each certified category therefore takes its witness from the merged
   archive of the phase that proved it. Its price is then locked against
   tied rows from later phases. A strictly better row still contradicts
   the certificate and fails the run.

So a certified build, including its tuning, depends only on the request,
and the catalog. Worker count, partition count, shard arrival order and
incumbent timing do not change it. (Stored starts were removed on
2026-12-07: solvers never seed known answers.) *Best found* results carry
no such guarantee.

This change cuts nothing new and makes no cut weaker. It only selects among
exactly tied witnesses. The oracle's tie fixture adds a twin of a stock with
the same operations and price, in a partitioned slot. It solves directly,
with reversed partition shards, and staged with 1, 4 and 8 requested jobs,
each in both shard orders with a shared incumbent and seeded starts.
Every run must report the same builds and tunes,
with the exhaustive smallest tied configuration.
[Tie regression](../../tests/native_oracle.mjs).

## Search-scope accounting

Every Exact ordinary removal of a legal attachment or tuning choice records a
reason in `solver.domain_reductions` (summed over partitions, workers and
phases; request-level reasons are counted once). The allowed reasons are the
frozen list in `tools/exact_ordinary_domain.mjs`, each pointing to its proof
or request field. A removal the solver cannot attribute is reported as
`unexplained`. The oracle fails on any reason outside the list and checks that
a request without exclusions keeps the CI-19 handguard panels in the domain.
The 2026-11-30 sweep ([record](../archive/node_solver_performance.md)) removed patches and lasers with no
such reason and still certified its results.

Three shard-level reductions have no section above:

- **Partition.** Each shard drops the choices outside its partition.
  `validateExactMountPartitions` checks that the partitions cover every legal
  choice of each split path exactly once, so their union is the full domain.
  A piece split from a running job
  ([splitting an open partition](../archive/exact_search_partitions.md#splitting-an-open-partition))
  is a partition of that job's remaining walk. Owner and pieces walk exactly the
  owner's walk domain, and `validateExactPartitionSplits` checks that each piece
  lies inside its parent and that sibling pieces are disjoint. Splitting removes
  nothing.
- **Occupancy conflict.** When a partition requires a root item, another root
  choice that occupies the required item's socket, or whose socket every
  required item occupies, cannot mount with it (`extraOccupancy`). Dropping it
  removes only illegal builds of that shard.
- **Equivalent cover.** In a rail-cover slot outside the partition paths, a
  cover is dropped when a strictly cheaper cover has the same native program at
  every host and swapping the two leaves every model row unchanged. The swap
  gives a legal build with the same state at a lower price, which is better in
  Max and Min. In Balanced it has higher merit or would contradict certified
  Min. A tie is impossible because the prices differ.
  [Cover fixtures](../../tests/native_oracle.mjs).

## 20-shot recoil span

The Horizontal and Vertical recoil limits (`horizontal`, `vertical` in `builder/detailed-stats.mjs`) read the span of the first 20 points of the build's ADS chart on one axis, `max(0, r_k) - min(0, r_k)`, where `r_k` is the calculator's point `k` rounded to 5 decimals (`tools/recoil_span.mjs`). Point `k` is the running float sum `p_k(s) = sum_{i<=k} c_i * s / 10` of per-shot terms; `s` (GRecoil_H for x, GRecoil_V for y; without full auto, the same with the single/burst bonuses) scales only its own axis, and the profile, the chart (single/burst, automatic, or the converted replot) and the coefficients `c_i` do not depend on `s`.

The Rust solver evaluates the span exactly per build (`stats.rs` `recoil_span`, bit for bit with JS) and, since 2026-12-14, bounds it over a box (`boxeval.rs` `BExpr::Span`, `span_range`). The scale is the box's enclosure of the axis' recoil value, for single/burst charts the one with those bonuses. The charts are those of the box's decided ADS profile, or of every reachable one, each in every variant `recoil_span` may plot for a reachable fire-mode set (single/burst section alone, automatic opening and, for a stock Single-only weapon made automatic, the converted replot). `fire_control` starts from the stock modes and each applied override that has modes replaces them, so a build's set is the stock set or one override's set (`fire.rs` `reachable_mode_sets`, a superset because it ignores whether an override can apply). On a profile no part writes (the weapon's own), an override whose part itself writes the ADS profile is left out: with that part applied, the build's profile is a written one (2026-12-22; without this the 93R searched its own profile in full auto, a chart with no climb, and never proved a vertical limit impossible). Point `k` is computed as the running sum of `fl(fl(c_i * s) / 10)` (subtracted on y). Each term is monotone in `s` whatever the sign of `c_i`, and float addition is monotone in both operands. So summing each term's smaller (larger) value at the scale's two ends gives a computed lower (upper) end that encloses the computed point for every `s` in the range, with no slack term. Rounding to 5 decimals and `max(0, max) - min(0, min)` are monotone, so `[max(0, max lo_k) - min(0, min hi_k), max(0, max hi_k) - min(0, min lo_k)]` encloses the span. A missing profile or a NaN/undefined scale marks the result undefined, which fails the limit on those builds as it does per build. A non-finite end declines the bound (full interval).

**Inputs of a Custom span entry (2026-12-20).** The loss-input set of a Custom objective (`boxeval.rs` `core_loss_targets`) decides which parts and sliders count as loss-free. It must include every target the entry's value can depend on. By the definition above, a span depends on its own scale `s` (collected into `obj_reads` by `value_targets`), the firing schedule (kept read by `uses_timing` through `obj_recoil`) and the ADS profile (a profile writer is never loss-free: `writes_reference`). Pattern H and V are added as before. The six kick inputs are added only for an entry that reads Gun Stability (`reads_gun_stability`). No detailed-stat expression reads `GRecoil_HShake`/`VShake` except through `value(...)`, which `obj_reads` already lists. Dropping inputs the entry cannot read changes no exact value, so pins and loss-free classes stay sound. Two related tuning rules: a pin whose tie record overflowed skips children whose lower bound equals the best loss found, because `pinned_loss` then keeps only the exact loss, which no tying child can lower. A pinned node also proposes its completion when its ties are unknown; `best_tuning` scores it like any leaf, so it is a genuine row.

**Custom tie-breaks (2026-12-20).** Four rules for a Custom list, each exact:

- *Later entries play Handling's part.* Only the primary entry's reads are loss inputs (`obj_reads`, `obj_span`, `obj_gun`). The reads of later entries (`tail_targets`) are Handling inputs in `bound.rs`: their sliders are still tuned, after the loss is fixed, and the node bound still covers them through hulls. This is the argument Lowest Recoil's Handling already rests on, with the tail in Handling's place. Main-attribute reads of every entry and the schedule flag (`obj_recoil`) still count, so those stay conservative. Removing the tail reads from the loss inputs without making them Handling inputs is unsound: their sliders were then left untuned (an oracle fixture's ADS time came out 233 instead of 224).
- *A pin lifts the tail's first entry.* The first tail entry is the primary's key, a strictly increasing function of the loss for both directions. A pinned node's completions all have loss at least the pinned exact loss, so their keys are at least the key of the best row `best_tuning` found. `Pin::Exact` carries that key, and the node's widened tail bound is raised to it. It is carried only when the tuning was neither stopped nor overflowed.
- *Tie-break tuning in two passes (`tune.rs` `tail_tuning`).* Below the loss and limit controls, every remaining slider writes only tie-break inputs and the loss is fixed. Pass 1 finds the least tail T\* with `>=` pruning, and the tail bound's first entry is lifted to the fixed primary key. Pass 2 walks the same sliders in `tunes_key` order, pruning only children whose bound exceeds T\*, and stops at the first tuning whose exact tail equals T\*. The keys of these tunings differ only in these sliders' values. `tunes_key` sorts paths and then tune ids, and each value's text is followed by `]` (the path's last id) or `,`. Comparing two keys is therefore lexicographic over (path, tune id) of `js_number(value) + separator`: the first tuning reached is the smallest key with tail T\*. That is the row the full walk keeps, from the same representative positions.
- *Decision order.* At equal loss influence, slots that move the first tie-break further go first (`slot_tail_influence`). Any order is exact.

## Rust solver: pinned loss, tie sets and the affine chart bound

The Rust solver (`solver/rust`, milestone 2) bounds a search node
with budget-indexed summary tables (spec §5.1) and adds four rules that the
Node solver does not have. A node is a partial assignment of the mount
choices; its completions are the legal builds that extend it. Each certified
row is the best tuning of its layout under `compareOrdinaryRows` order
(loss, then handling, then price, then canonical keys), so a row's tuning
always minimizes loss first.

**Loss-free nodes.** A mount node is *loss-free* when neither its fixed
operations nor any position of its tuning controls write a loss target, a
main stat feeding one, the firing schedule (`timing_writer`, `timing_tuned`)
or a recoil profile reference (`node_loss_free` in `bound.rs`). A table cell
is loss-free when every node it can mount, and recursively every node under
them, is loss-free (`table_loss_free`).

**Pinned loss.** In the node walk (`Bounder::visit`), the *core* is the set of
definitely mounted nodes that are not loss-free. A node is pinned when:

1. every decided slot whose mounted node is still open (an undecided Boolean
   activation) can mount only loss-free nodes (`uncertain` stays false);
2. every open slot's table cell is loss-free; and
3. the firing schedule is known, or the pattern does not read it.

Claim: every completion has the same exact loss, the best-tuning loss of the
core. Proof: a completion's mounted set is the core plus loss-free nodes. The
loss is a function of the loss targets, the main stats feeding them, the
firing schedule and the profile reference. A loss-free node writes none of
them, at any control position. So the native fold of each loss input runs the
same sequence of operations for every completion, in the same order: the
loss-free writes are absent from that subsequence. The schedule is fixed by
point 3, and every timing writer is outside the loss-free set, so it is in the
core or certainly absent. Hence the loss as a function of the core's loss
controls is the same for every completion, and so is its minimum over those
controls. `pinned_loss` computes that minimum exactly (`best_tuning` on the
decided purchases). It is cached by core because two nodes with the same core
share that function. The pinned loss replaces the interval lower bound, which
it can only raise. When the decided purchases cannot be scored (they cannot
fire), no completion can be, because the schedule is fixed; the node is
dropped. Any other failure keeps the plain bound.

**Tie sets.** For a pinned core, `loss_ties` lists every combination of the
core's loss-control positions whose exact loss equals the pinned loss (one
position per distinct contribution, as the tuning search keeps them). The
walk skips a prefix only when its interval lower bound is strictly above the
target, so the list is complete. More than 64 combinations gives no list and
no tie rule. Every certified row of a completion uses a loss-optimal tuning,
so its loss controls sit at one listed combination. Therefore:

- the node's handling lower bound may be the minimum, over the list, of the
  node bound with those controls fixed (`with_controls`, other controls
  still at their hulls). It is raised only to that minimum.
- a leaf's tuning search may be restricted to the listed combinations
  (`best_tuning(..., Some(ties))`): no other combination can produce the
  layout's best row.

**Tie-safe pruning.** A pinned node with loss equal to the incumbent's stays
alive in Max (and at the incumbent's price level in Min) only while its
handling bound is at most the incumbent's handling. A completion with
strictly higher handling loses on the second key, and equality is kept so
price and the canonical keys still decide. Unpinned nodes keep the plain
strict rule (`lower > incumbent` prunes), so no tied build is cut. Balanced
uses only the merit bound, as before.

**Affine chart bound.** For one profile and fire mode, shot i's chart x is
round5 of a float running sum of `fl(fl(c_k·H)/10)`, with the profile's
coefficients c_k. It equals H·S_i + e_i, where S_i = Σ_{k≤i} c_k/10, enclosed
outward, and |e_i| ≤ m_i. The error bound m_i covers two roundings per term
and one per addition, each at most EPS·|value|, plus the 5-decimal rounding
(`pattern_lower_affine`). The same holds for y with V and T_i. With H and V
intervals:

- the horizontal term max_i |x_i| is at least max_i (min |H·S_i| − m_i);
- the vertical term max y − min y is at least y_b − y_a for any pair. With a
  the argmin and b the argmax of T, that is at least min(V·(T_b − T_a)) −
  m_a − m_b, floored at 0;
- the sideways weight is a positive constant (8 since 2026-12-25), so weighting
  the horizontal lower bound keeps it a lower bound.

Every operation rounds outward, so the result is a lower bound for every H
and V in the box. The pointwise bound is another lower bound, so their
maximum is one too. The minimum over profile and fire-mode candidates
covers the reference choice.

**Two ordering choices that need no proof.** Decision order (slots that
lower the stock loss bound most decide first, a host before its children)
only changes which open choice a node branches on (milestone 3 also places
the barrel's subtree right after the barrel by default). Every legal completion is
still reached, so the search domain is unchanged. When the pattern does not
read the firing schedule (the legacy pattern), the schedule is reported as
unknown, which is the unrestricted case: it never prunes.

**Evidence.** `solver solve --check-bound N` samples random legal layouts
and tunings. It checks every complete point and one random prefix node per
sample against the exact score. On a pinned prefix it also checks that the
pinned loss equals the full layout's best loss, that the tie-restricted
tuning returns the same best row, and that the tie-set handling bound is at
most the row's handling. Results: 0 violations on MP5 Detonation (3,000
samples, 1,746 pinned prefixes) and CI-19 Detonation (500 samples, 247
pinned prefixes). The
brute-force fixtures in
[the oracle](../../tests/native_oracle.mjs) (`--rust`)
certify the exhaustive optimum, including the twin fixture where two grips
reach the same loss only after tuning and the cheaper one wins, and the
legacy-pattern fixture that caught the schedule bug.

## Rust solver: stat limits, Gun Stability bound, quantized prices and symmetry

**Gun Stability retired (2026-12-20).** The RMS was DFTTK's simulation over the kick parameters, not a client value, and was hidden since 2026-12-07. Its stats, limits, Custom entries, `rms.rs`/`exp.rs`, the RMS box bound and the Node vertical-RMS preflight are removed (model schema 7). The kick-size stats, read straight from the firing-kick rows, replace it. The Gun Stability paragraphs below are history.

**`abs` in stat expressions (2026-12-22).** Random kick reads `|midpoint|` of its range (`boxeval.rs` `BExpr::Abs`). |x| is not monotone, so an interval [lo, hi] encloses to itself when lo ≥ 0, to [−hi, −lo] when hi ≤ 0, and to [0, max(−lo, hi)] when it straddles 0: every member's |x| lies inside, so limit pruning stays sound. The kick score itself takes the value as a per-row constant coefficient (`kick_score.mjs`), so its bound is unchanged.

Milestone 3 of the Rust solver adds these rules on top of the section
above. Code: `solver/rust/src/` (`boxeval.rs`, `rms.rs`, `bound.rs`,
`search.rs`, `symmetry.rs`).

**Stat limits.** (As first built; the next section generalizes them to every
registered stat, floors and the pattern cap.) A request may limit ADS time (`adsTime`), random and spring
weapon kick (`randomKick`, `springKick`) and horizontal and vertical Gun
Stability (`gunStability*Rms`). All five are lower-is-better, so a build
qualifies when each value is finite and `value − limit ≤ 0`
(`detailedViolation === 0`).
Gun Stability limits on a pack without a firing-kick profile are ignored and
reported, as `ignoredStatIds` does. A leaf's exact check (`Bounder::exact`)
computes the same values as `createDetailedStatEvaluator`: ADS ms is
`floor(fround(ADS seconds)·1000)`, the kicks read their buckets with the
`scale || 1` fallbacks, and Gun Stability is the bit-exact port of `kickRms`
(`rms.rs`, V8 `exp`). The differential test compares all five values with
the JS evaluator.

**Limit inputs in pinning.** For pinning, `Evaluator::loss_targets` adds
every target a limit reads: ADS time for an ADS limit and the four Gun
Stability scale targets for an RMS limit. The kick targets and the firing
schedule are loss inputs already. A loss-free node therefore also writes no
limit input, so a completion's limit values are a function of the core's
controls, the same for every completion. The pinned value (`best_tuning` on
the decided purchases, which enforces the limits) is the exact best loss of
every completion, and "unscorable" now also covers "no tuning meets the
limits". Under an RMS limit a node is pinned only when its Gun Stability
schedule is known.

**Tuning tiers.** Inside one layout the tuning search orders its controls in
three tiers: controls that write a loss input (`core_loss_targets`, the
schedule), then controls that write only limit inputs, then handling-only
controls. Within a tier, smaller domains go first under limits (larger
first without them); order only changes the walk, not the set of tunings.
When the loss tier is complete the loss is exact: it is computed without the
limits (`exact_unlimited`), because the later controls can still change
whether the limits are met but not the loss. When the limit tier is complete
every limit input is fixed, so the exact check with limits there decides the
whole subtree (handling-only controls write no limit input). Leaves use the
exact check with limits. Pruning against the incumbent (`loss bound >
incumbent loss`, and the handling rule at equal exact loss) is the
milestone 2 rule.

**Box test of the limits (propagation at every node and tuning step).**
`Evaluator::limits_possible` drops a box when a limited value's lower bound
exceeds its limit. ADS ms is nondecreasing in the ADS value (floor, `fround`
and the product by 1000 are all monotone), so the bound uses the box's lower
ADS endpoint. The kicks use their bucket enclosures with the RMS fallbacks.
Every node bound and every tuning step evaluates the same test, so a limit
removes items and tuning positions as soon as the box proves it cannot be
met. Slot influence (decision order) uses the bound without this test.

**Limit-restricted hulls.** At a tuning node with prefix contribution P,
`restrict` narrows each open control j of the loss and limit tiers: a
position k stays only if the box P + point_j(k) + (every other open control
at its current hull) passes the box test. A completion that meets the limits
lies in that box for its own position of j, so it uses only admissible
positions; the hull of the admissible positions therefore still contains
every limit-meeting completion, and the loss and handling bounds computed
with the narrowed hulls bound every such completion. Earlier controls'
narrowed hulls are used for later ones (each narrowing is valid given the
previous ones, by the same argument). No admissible position means no
completion meets the limits: the node is dropped. Only limit-meeting
completions can be rows, so nothing certifiable is lost. `loss_ties` uses
the same narrowing.

**Gun Stability lower bound.** With the firing schedule fixed, `kickRms` is
linear in five scale products: each shot's vertical value is
a·(spring·vertical) + b·spring + c·(random·vertical) and its horizontal value
is d·(random·horizontal) + e·(spring·horizontal). `stepToward` and `draw` are
positively homogeneous in their scale, `decay` is linear, the random stream
does not depend on the scales, and the source's three coefficient runs
(`verticalRmsCoefficients`) separate the vertical terms. So the sum of
squares is a quadratic form xᵀMx in the products x, with M the Gram matrix of
the per-(sample, shot) coefficients; `rms::Unit` stores M for vertical (3×3)
and horizontal (2×2), once per schedule (cached by the set of active timing
writers). For a box of scales the products lie in a box B (outward-rounded
interval products, taken independently: a relaxation).
`quadratic_lower` picks a candidate y in B (the best stationary point over
B's faces, each coordinate free, at its low end or at its high end) and
returns Q(y) + Σ_j min over B of ∂_jQ(y)·(x_j − y_j). M is positive
semidefinite, so Q is convex and Q(x) ≥ Q(y) + ∇Q(y)·(x − y) for every x;
the minimum of the linear part over the box is taken per coordinate. That
holds for any y in B, so the face search only affects tightness. The result
is reduced by 1e-9 times (the form of |M| at the largest |x|, plus the
gradient's spread over the box), which covers the float error of both the
native run and the Gram sums (about 1e-13 relative), then floored at 0. The
RMS of that sum, shrunk by 1e-9 relative, bounds the native RMS from below.
A schedule the calculator rejects (`gunStabilityTiming` returns null, or a
motion curve is missing) gives no value, so under an RMS limit no completion
qualifies and the node is dropped. A tuned timing writer leaves the schedule
unknown, which never prunes. A unit test compares the bound with a sampled
minimum.

**Pinned loss with a cutoff.** A pinned core only needs its exact loss when
some node with it can be alive. `loss_cutoff` finds, by bisection over the
ordered float bits, the largest loss L at which a node at this selected price
passes the current phase's test (Max: loss at most the incumbent's; Min:
`100 − loss ≥ threshold`; Balanced: the merit test at the selected price,
which is at most the node's price bound, so L only grows). The tests are
nonincreasing in the loss, so a larger loss fails them. The pinned tuning
then skips everything whose loss bound or exact loss exceeds L. If it finds
a row, everything at or below L was explored, so the row's loss is exact and
its tie list complete. If it finds none and something was skipped, every
completion's loss exceeds L, and the node takes `next_up(L)` as its loss
bound, which fails the phase test. That "above L" result is cached with L;
a later phase reuses it only when L is at least that phase's cutoff, and
otherwise tunes again.

**Ties recorded during the tuning.** The pinned tuning records every
loss-tier combination it completes with its exact (unlimited) loss. A
combination whose loss equals the returned row's loss is never pruned on
loss, because the incumbent's loss never drops below the final value and
the cutoff is at least it. Box-test drops only remove combinations that no
limit-meeting tuning extends. So the recorded combinations at the row's
loss are a superset of the loss-optimal ones that can carry a row, the
same list `loss_ties` walks for (`ACCEL_CHECK_TIES=1` compares the two;
0 mismatches on MP5 and AN-94 limited). More than 64 gives no list.

**Quantized prices.** When exact price levels would exceed 4,096 (Operations
prices against a 300,000 budget), a price counts as `floor(price / step)`
levels, with `step = ceil(budget / 256)`. The sum of floors is at most the
floor of the sum, so a completion within the budget fits the table cell of
the remaining level, and tables stay relaxations. Each reachable level sum
c gives `selected + c·step`, a lower bound of the true price of those
completions. Min keeps a node alive while that bound is at most the incumbent
price; the equal-price tie rule applies only with exact levels. Balanced
uses `max(min price, bound)`, which is at most any qualifying completion's
price, so the merit bound stays an upper bound. The archive keys rows by
exact price.

**Interchangeable patch slots.** This is the Node solver's reduction
(above), with its conditions checked on the compiled model (`symmetry.rs`).
A class is a set of slot paths that offer the same pure patches at the same
prices:

- a pure patch writes only integer `Addend` and zero `Mult_A`, and has no
  laser, reference, tuning, sockets, ammo binding or special fire. No
  override requires it.
- every `Addend` any source (weapon, item, laser, tuning grid point) writes
  to a bucket a patch writes is an integer of magnitude at most 2^20, so the
  native sums are exact in any order.
- swapping two slots' purchase and mount-node variables, extended to a
  variable map σ, maps the Boolean network onto itself and the constraint
  rows onto themselves as a multiset. σ is extended to a fixpoint: a mapped
  Boolean node's arguments map position by position onto its image's (the
  slot-availability atoms under each mount node), and an unmapped node whose
  arguments' images are exactly another node's arguments, with the same
  kind, maps to that node (the "any purchase at this slot" nodes). Each pair
  is entered in both directions and a conflict rejects the class. How σ is
  found does not matter for the proof: the checks verify that the final σ
  maps every Boolean node to a node of the same kind on the mapped arguments
  and leaves the constraint multiset unchanged, so σ is an automorphism of
  the legality model.
- no other slot path sorts between the class's paths, and no class node is
  default-mounted.

Then σ maps legal builds to legal builds with the same price and the same
native state. Every objective, limit value and tuning key is equal, so a
permutation orbit ties exactly. The canonical configuration key orders the
class's entries by quoted path. The smallest key in an orbit fills the
earliest positions first, with quoted item ids nondecreasing. The search
rejects a partial assignment as soon as two decided class members break
that order (`Symmetry::violates`). The orbit's canonical member breaks no
pair, so it is never rejected. It is the member `compare_rows` selects among
the tied builds, so every certificate is unchanged.

**Equivalent items.** Now a case of [dominated choices](#rust-solver-dominated-choices-2026-12-29).

**Measured effect.** With the two reductions on versus `--no-symmetry`, every
certificate is identical. AN-94 limited takes 94 s instead of 334 s, M4A1
7.9 s instead of 10.2 s, and CI-19 1.88 s instead of 2.09 s. The class
{4/32, 4/34, 4/35} is found on CI-19, M4A1 and SG552. On QJB 201 the
automorphism check rejects it.

**Evidence.** See the milestone 3 block in the solver-rebuild map and
`tests/native_oracle.mjs --rust` (stat-limit fixtures,
including a limit just below the unconstrained optimum's value, and the
patch-symmetry fixture), and `solver solve --check-bound N`, which
under limits also checks that a layout's best tuning is no worse than each
sampled limit-meeting tuning and that a tuning with the cutoff at the
sample's loss returns the same row.

## Rust solver: every request constraint and patch packages

User rulings of 2026-12-05 extend milestone 3: the Rust solver accepts
every constraint Exact ordinary accepts, and carries patch packages over.
Code: `solver/rust/src/` (`stats.rs`, `boxeval.rs`, `packages.rs`).

**Stats come from the registry.** The exporter compiles each stat of
`builder/detailed-stats.mjs` into an expression tree (`detailed_stats` in the
model, schema 4): constants for everything a build cannot change, `value`
reads of the kernel buckets, pack data by the build's resolved reference,
`or`, `+`, `×`, `÷`, `fround`, `floor`, the ratio to the stock build, the
product over special-fire overrides and Gun Stability. Rust has no stat id
list. `stats::value` evaluates a tree with JavaScript semantics (undefined,
`||` truthiness, `Number(x) || 0` fallbacks); the differential test compares
every registered stat with the registry's JS interpreter bit for bit, and
`tests/detailed_stat_registry.mjs` compares that interpreter with the
calculator's own path.

**Exact check.** A build is eligible exactly as `candidateConstraints` says:
each limited stat's term `max(0, gap) / max(1, limit)` is 0 with a finite
value (`gap = value − limit`, or `limit − value` for a `min` stat), the floor
shortfall summed in request order is at most 1e-8, and the pattern component
is at most `pattern_constraint.maximum` (computed by the front door with
`createPatternConstraint`). Limits on stats whose required pack data is
missing are ignored and reported, as `ignoredStatIds` does.

**Box test.** `BExpr` encloses a stat over a box. Each `value` read gets its
bucket's box (`fold_box`: initial or start, plus the Addend sum, times
`1 + Mult_A` and the `Mult_C` product, all outward-rounded interval
operations), and a velocity-tuned target folds a second layer with the
velocity tuning functions, as `fold.rs` does. Extra box slots carry every
target a limited stat reads; the router sends each operation and tuning
function to them as to the scored slots, so the enclosure contains every
completion's bucket. Pack reads hull the values of every reference a build can
resolve. A JS value set is an interval plus "NaN possible" and "undefined
possible" flags: arithmetic on a possible NaN or undefined adds NaN; `||`
keeps the truthy part and hulls with the right side when a falsy value is
possible; `÷` by an interval containing 0 gives everything. `floor` and
`fround` are monotone, so endpoint maps enclose them. An override product with
a nonzero modifier anywhere gives everything (no pruning on it). The box is
dropped only if every number in the enclosure fails its limit (the term is
monotone in the value, so testing the near endpoint suffices), and NaN or
undefined always fail. Floors: a main attribute is the base plus an integer
bucket in the box's main range (`Evaluator::mains`), so `shortfall` at each
floored main's largest value is the smallest possible; the box is dropped if
it exceeds 1e-8. The pattern cap drops a box whose pattern lower bound
exceeds the cap. Floored mains and every target a limited stat reads count as
loss inputs for pinning, as in the section above. Gun Stability keeps its
quadratic-form bound.

**Warfare.** No prices: every cost is 0, the budget is 0 and only Max is
searched (`oracleCategories` gives a null cost no Min or Balanced).

**Patch packages.** The Node proof above (#patch-packages) carries over with
these conditions, checked on the compiled model:

- The block is every decision group whose choices are all pure patches on
  plain nodes (the symmetry definition: `symmetry::patch_groups`), at prices
  that are nonnegative safe integers. A package is the block's assignment; its
  totals are per key, a key being an Addend's first written bucket (its main
  or display attribute). Every patch must write the same bucket list for a
  key (the rest is the attribute's direct-rule targets); otherwise the
  reduction is off. Equal totals give equal integer sums at every bucket
  (exact, magnitude at most 2^20), hence the same native state for every
  completion and tuning.
- Directions: the exporter writes each reader's table from
  `tools/stat_directions.mjs` (the objectives, the pattern cap, each floor,
  each registered detailed stat) and whether the pack's attribute rule matches
  the declared shape. The solver combines the readers of its own request with
  `combineDirections` and makes a stat `any` when its rule does not match.
  Display attributes are `ignore`; any other key is `any`.
- Layer 1 drops `P` for a twin `Q` with equal totals; layer 3 for a twin whose
  totals cover `P`'s under those directions. In both, `Q` costs less, or the
  same with a smaller canonical key. Then the `Q` build meets every
  constraint the `P` build meets and is strictly earlier in `compare_rows`,
  as in the Node proof.
- **Node cut** (when the walk decides the block's last group): `Q` fills the
  same slots as `P`, and at each slot where they differ, exchanging the two
  items is an automorphism of the legality model with the attachment budget
  row ignored (`symmetry::item_swap` with `ignore_budget`). Composing these
  exchanges maps every legal completion of `P` to one of `Q` with the same
  rest; `Q` costs no more, so the budget holds. Two keys that differ only at
  block slots with the same slots filled first differ at the first differing
  block slot, so the key test compares quoted item ids there.
- **Leaf cut** (a complete layout, before its tuning): any twin, including
  one that fills other slots, is accepted only if the legality model,
  evaluated on the complete assignment with `Q` substituted, holds; equal
  prices compare the full canonical keys. Patches host nothing, so the rest
  resolves unchanged.
  Only the 32 most preferred twins of a package are kept (`MAX_TWINS`): each is a
  complete proof on its own, so leaving some out loses cuts, never exactness.
- A dropped build's twin may itself be dropped (by packages, symmetry or
  equivalent items), but each step goes to a strictly preferred build of the
  full domain, which is finite, so the build a phase certifies without the
  reduction is kept. More than 2^15 packages turns the reduction off.

**Evidence.** `tests/native_oracle.mjs --rust`: 57
fixtures, all solved (no skips), each equal to brute force at two weightings,
including Warfare, the portable legacy norm (whose `deterministicHypot` is the
same number as V8's formula), one fixture per registered stat with a limit
derived from the tuning grid, and one per registered stat, per floor and for
the pattern cap where the constraint removes the unconstrained optimum. On the
two patch-package fixtures the solver asserts layer-3 cuts and identical
certificates with `--no-packages`, `--no-dominance` and `--no-packages
--no-symmetry`. `solver solve --check-bound 600` under five new limits,
two floors and a pattern cap on MP5: 0 violations.

## Rust solver: CPU speed changes (milestone 6)

Milestone 6 (spec §10 item 6, 2026-12-06) changed how the Rust solver
schedules work, not what a bound or a reduction proves. Code:
`solver/rust/src/search.rs`, `bound.rs`, `tune.rs`, `shard.rs`,
`symmetry.rs`. Each change below keeps every phase an exact search under the
total order `compare_rows`, so certificates cannot depend on it.

**Sharded frontier and termination.** Open nodes sit in several locked heaps
(a push goes to a random heap, a pop takes the better top of two), so the
order is best-first only approximately; any order is exact because no node is
dropped except by a phase test against a genuine incumbent. A phase ends when
`pending` reaches 0. `pending` counts nodes in the heaps plus nodes workers
hold: a push adds before the node is visible, and a worker subtracts its held
node only after pushing that node's children. So `pending` is 0 only when no
node is open or held, and the phase's frontier is exhausted.

**Bounded frontier.** Past `frontier_cap` open nodes a popped node is dived
depth-first by its worker instead of expanded into the heaps (the dive is the
same exact recursion as below `dive_depth`; on a stop it hands back every
unfinished child). Past `park_cap` parked nodes, parking stops for the phase
and the next phase starts from the root instead of from the parked nodes.
The root's completions are every legal build, so the next phase misses
nothing; nodes it no longer needs are pruned by its own tests. A checkpoint
records the overflow (`rewalk`) so a resumed run restarts the same way.

**One tuning per pinned core, sharded caches.** A core being tuned is marked
busy; a worker that reaches it waits for the result instead of tuning it too.
The value stored is what the tuning would have stored anyway, so a cache hit
is the same value a recomputation gives. The firing-schedule and Gun
Stability caches are split into locked shards; their values are functions of
their keys, so sharding and eviction change only speed.

**Deferred pinned tunings.** A pinned tuning may stop at a budget of bound
evaluations (`TuneStats::budget`). A tuning stopped this way proves nothing:
the core's cache entry records only the budget (`Pin::Deferred`, never used as
a value), and the node keeps its plain bound, a valid lower bound for every
completion (the same rule as a tuning cut short by a stop). The node waits in a
deferred queue that workers take only when the heaps are empty, and is bounded
again there with four times the budget. Budgets grow without limit, so each
deferred node is eventually bounded exactly or pruned, and the deferred queue
counts in `pending`, so no phase ends while one waits.

**Early incumbents.** When a worker finishes a pinned tuning and the node is
still alive, it completes the node cheapest-first to a legal build (checked
by the exact legality model on the complete assignment) and tunes it among the
core's loss-optimal ties, as a leaf under a pinned node is tuned. The row is a
genuine build scored by the same exact scorer and offered like any leaf's row.
Offering a genuine row can only tighten incumbents: a phase's certified row is
the unique minimum of `compare_rows` over all legal builds meeting its test,
and it is never pruned (pruning is strict or tie-safe against genuine rows),
so it is still found and still wins. Nothing comes from outside the request.

**Symmetry sub-classes.** When a signature class fails the swap test (QJB
201: `4/32` is offered under three hosts, `4/34` and `4/35` under two), its
slots are split into groups of mutually swap-invariant slots, and each group
must pass every condition of "Interchangeable patch slots" above on its own
(no path sorting between, legality automorphism, pure patches). The proof
there covers any class that passes, so a sub-class needs nothing new.

**Incremental legality.** `Session::possible` checks every policy row's
interval bounds. Each row depends on a fixed set of decision groups (the
groups its variables reach through the Boolean network; `row_groups`, all
groups past 64). A child differs from its parent only in the group just
decided, and the parent passed the check (it was bounded, or it is the
previous level of the same walk), so a row that does not depend on that group
has exactly the parent's bounds and passes again. `possible_after` checks only
the other rows, and returns what `possible` returns. Checked on all eight
benchmark models with `ACCEL_CHECK_LEGALITY=1` (every incremental check
compared with the full one): 0 mismatches.

**Evidence.** `tools/bench_rust.mjs --baseline` against the frozen
`solver-m5` binary: all eight benchmark certificates identical over every run;
`tests/rust_interface.mjs` (pauses in each phase at 1 and 24 threads,
stops inside tunings, refusals) and the brute-force oracle `--rust`.
Mutations caught by the interface test: dropping a leaf tuning cut short by a
stop (Max then finishes with a node lost), and caching a pinned tuning cut
short by a stop (resumed certificate differs).

## Rust solver: fresh incumbents for pinned tunings, exact zero sums (2026-12-06)

Two speed fixes from the post-milestone gap research
([rust_cpu_speed.md](rust_cpu_speed.md#gap-a-run-to-run-variance-stale-pinned-tuning-cutoffs),
[Gap B](rust_cpu_speed.md#gap-b-node-bound-cost-at-24-threads-subnormal-interval-sums)). Code:
`solver/rust/src/search.rs` (`Worker::refresh_view`), `interval.rs`
(`add_down`, `add_up`).

**Pinned tunings read the current incumbents.** A worker re-reads the phase's
view (incumbents, threshold, Balanced line) before it claims a pinned core and
again once the claim makes it the core's tuner, which can follow a wait on
another worker's tuning. "Pinned loss with a cutoff" above holds for any L
taken from the current phase's test: every incumbent is a genuine row, so a
newer view only lowers L (Max, Balanced) or raises the threshold (Min), and the
result is cached with the L it used, as before. The view is read once, at the
start of the tuning, and not during it, so this is not the "live tuning
cutoff" that milestone 6 measured and rejected. Phases change only while
workers are stopped, so a re-read view is always the same phase's.

**Zero addends add exactly.** `Sum::add` rounds each of `lo`, `hi` and `mag`
outward. When one addend is exactly zero the float sum equals the other
addend exactly, so `add_down`/`add_up` return it unrounded. The result is the
same real range, never wider and at most one ulp tighter. The term count `n`
still adds, so `widen`'s rounding allowance is unchanged. Before this change,
0 + 0 rounded outward to the subnormal ±5e-324, and every empty target's sums
drifted through subnormal values. The values never reached a bound (`widen`
of an empty sum is exactly 0), but subnormal arithmetic is about 30× slower on
this machine's E-cores.

**Evidence.** All eight benchmark certificates are identical to the
milestone 6 baseline over three runs each, with replays and references
identical. The `--rust` oracle passes on 59 fixtures with no
mismatches. `tests/rust_interface.mjs` passes (57 checks), as do
`rust_scoring` (bit-identical), the Ctrl+C test and `cargo test`
(new: `empty_and_zero_sums_stay_exact`). 40 interleaved AN-94 limited runs,
with and without the refresh, all gave one certificate.

## Rust solver: the box's ADS recoil profile (2026-12-06)

Weapons whose parts can swap the ADS recoil profile (`adsRecoilProfileId`) stalled: AKM Detonation ran 5.3 hours with Max open, and ASh-12 had its node count frozen with all 24 workers tuning. The chart bound took the least pattern over every reachable profile, even for a fully mounted layout. On ASh-12 the two profiles give pattern floors of 5.78 and 4.47. A layout on the first profile was therefore bounded 3.9–5.3 loss points below its exact loss, even at a single point, and its best tuning enumerated up to 440,000 of the 101⁵ grid positions. [Stall report](../sweeps/rust_profile_stalls.md). Code: `solver/rust/src/bound.rs` (`profile_nodes`, `profile_of`), `boxeval.rs` (`Sched::profile`, `BoxIn::profile`, `chart_lower`).

**Claim.** If every node whose operations write `adsRecoilProfileId` has a decided activation, then every completion of the box uses the profile that folding exactly those active writers gives. The chart bound may then enclose that profile alone.

**Proof.** The fold resolves references in native operation order, from the weapon's own reference. Each kept operation that carries a reference overwrites it. Only writer nodes carry `adsRecoilProfileId` operations, so the final value is the last write among the active writers in native order, or the weapon's own when no writer is active. Folding the active writers alone (sorted by native rank) visits those writes in the same order. Inactive nodes and nodes that write other targets do not change the value, and tunes carry no references. The kept-or-dropped rule for laser operations depends on other nodes. So when any laser operation carries a reference, no profile is fixed (`profile_nodes` is None) and the bound keeps the hull. For each single profile, the pointwise and affine chart bounds are the ones proved above ("Affine chart bound"). The least over a superset of profiles, which is the old behaviour while any writer is undecided, is still a lower bound. A tuning's layout is fully mounted, so `layout_timing` always fixes its profile. With one reachable profile, tracking is off, because the hull already equals that profile.

**Evidence.**
- **Speed:** ASh-12 Detonation went from open at 120 s (gap 3.39, pinned tunings 719.6 of 720 worker-seconds) to all three phases certified in 0.1 s of search. AKM went from open at 5.3 h to certified in 0.28 s (sweep weights).
- **AKM exactness:** with the default weights (0.4/0.2/0.4), AKM's three certificates equal Node Exact ordinary's from the 2026-12-03 sweep in loss, cost and handling (Max 30.984285353158803 at 800; Node took 29 min).
- **Bound checks:** `--check-bound 3000` on both weapons found 0 violations, with a mean point gap of 2e-13 (it was several loss points before).
- **Benchmarks:** all eight cases give identical certificates and node counts. The remaining time differences matched a rerun of the old binary, so they are run order, not the change.
- **Suite:** the `--rust` oracle fixtures, `rust_scoring` (bit-identical), `rust_interface` and `cargo test` pass.

## Rust solver: trigger patterns and weapon-level main sets (2026-12-07)

Found by the 2026-12-07 Rust sweep ([stall report](../sweeps/rust_profile_stalls.md#2026-12-07-sweep-trigger-patterns-and-a-warfare-refusal)). Code: `solver/rust/src/boxeval.rs` (`trigger_lower`, `trigger_pattern_lower`) and `bound.rs` (`Bounder::new`, weapon operations).

**Trigger pattern bound.** Burst and single-trigger weapons (`pattern.kind` `trigger` with a chart: M16A4, MK4, the shotguns, marksman and sniper rifles, the .357) score `mx + my − ny` over the first `shots` chart points, where mx = max(0, max|xᵢ|), my = max(0, max yᵢ) and ny = min(0, min yᵢ). The box evaluator had no case for this kind, so its pattern bound was −∞ and the loss bound never pruned.
- **Point enclosure:** each point is a running float sum of fl(fl(c·H)/10) terms, or of −fl(fl(c·V)/10) for y, rounded to 5 decimals. Each term is monotone in H (or V) whatever the sign of c. Float addition and subtraction are monotone in each operand, and rounding is monotone. So the sums at the interval ends, accumulated in the trajectory's own order with each term's least (or greatest) end, enclose xᵢ and yᵢ.
- **Bound:** |xᵢ| is then at least `min_abs` of the x enclosure, yᵢ at least its low end, and yᵢ at most its high end. Max and min are monotone, so `max(0, ·) + max(0, ·) − min(0, ·)` on those ends, evaluated in the scorer's order, is at most the exact value.
- **Sideways weight (2026-12-25):** the score is now `4·(mx·m_h) + my·m_v − ny·m_v`. The bound multiplies its own `mx·m_h ≥ 0` by the same positive constant in the same order; a float product with a positive constant is monotone, so the argument is unchanged.
- **Profiles:** the bound takes the least over the box's possible ADS profiles, as the chart bound does. A trigger pattern without a chart is `hypot(H, V)`, bounded like `legacy`.
- **Single/burst section (2026-12-22):** the shot coefficients are now `trigger_coefficients` (no loop, last value repeated). They are still constants per profile, so the argument is unchanged. H and V are the model's `TriggerRecoil_H`/`_V` when a part has a single/burst bonus: a bucket that receives every `GRecoil_H`/`_V` write plus those Mult_A bonuses, bounded like any other target. Recoil limits read the ordinary targets in slots of their own.

**Weapon-level Set on a curve-mapped main.** In Warfare, ASh-12's own operations Set main attribute 5 to 56 (base 57), and the box refused any non-Add write to a mapped main. The weapon's operations fold before every item. A Set replaces the bucket's start value, while Add writes accumulate separately. So when no mountable item Sets that main, its value is 56 + ΣAdd, which is the base shifted by the integer 56 − 57. The router adds that shift as a constant to the weapon's main range. Non-integer values, or an item Set on the same main, are still refused.

**Evidence.**
- **Trigger weapons:** all 19 skipped Detonation cases and 5 Operations cases now certify in 11–1,071 ms of search, with every replay identical. Before the fix, each was still open at 60 s. The 14 with a Node certificate from the 2026-12-03 sweep match it in loss, cost and handling for all three categories. The rest pass `--check-bound 1500` with 0 violations (mean point gap about 2e-13).
- **ASh-12 Warfare:** certified in 42 ms of search, equal to Node's `prove_weapon` Max (39.6436933885275, Handling 162.82965234019616), with 0 violations in 1,500 samples.
- **The other weapons with a Warfare main `Set`:** M7, K437, Vector, SR-3M and M14 now certify in Warfare, and each Max matches Node's `prove_weapon` in loss and Handling.
- **Suite:** the `--rust` oracle fixtures, `cargo test`, `rust_scoring` (bit-identical) and `rust_interface` pass. All eight benchmark certificates and node counts are unchanged.

## Rust solver: unread terms and flat main-attribute mappings (2026-12-07)

Found on M4A1 Detonation at zero-weight objectives ([stall report](../sweeps/rust_profile_stalls.md#2026-12-07-stall-at-a-pattern-weight-of-exactly-0-fixed)). Code: `boxeval.rs` (`core_loss_targets`, `uses_timing`, `loss_mappings_flat`), `bound.rs` (`node_loss_free`, `node_main_only`, `Bounder::node`), `search.rs` (pinned `Unscorable`), `main.rs` (decision order).

**A zero-weight term reads nothing.** `objectives` skips a zero weight, so a term's targets cannot change the loss.
- **Targets:** H and V (pattern) and the two kick targets now join the loss targets only when their weight is positive. A pattern cap still reads H and V, and stat limits add their own reads.
- **Schedule:** the firing schedule is read only by the chart pattern (weighted or capped) and by RMS limits. Otherwise a node may pin without a known schedule, and items that write only the schedule count as loss-free. Tuned schedules stay conservative.
- **Bound:** the box bound computes the pattern term only when it is weighted or capped. `objectives` skips a zero weight, so the value never enters the bound (M4A1 camera-only 11.7 s → 7.4 s, all 13 benchmark certificates identical).
- **Scorability:** the schedule still decides whether a layout scores (an unmodeled or non-automatic schedule fails scoring). A pinned core's representative layout may then be unscorable while a completion is not. In that case the node keeps its plain bound instead of being dropped. That is always sound: no exact value is claimed.

**Flat mappings pin a node.** A node is pinned when every completion shares one exact loss. Open (or undecided) choices may now remain if they reach loss inputs only through curve-mapped main attributes, and every mapping onto a loss target takes one constant value over the whole range the mains can take in the node. That range is the box's range joined with the decided part alone, which is where the representative `pinned_loss` scores lies.
- **Why the loss is identical:** main attributes are integer sums, exact in floating point. Each mapped input is then the same table value (a `Set`, `Add` or `Mult_C` of that constant) in every completion. These choices write no other loss input, and the fold applies the same operations to the same values. So every completion's loss inputs, and its loss, are bit-identical to the representative's.
- **Restriction:** off under floors and stat limits, which read mains (or more) for eligibility.
- **Cache key:** a pinned value is cached per core. A flat pin appends the mapped constants to the core key, so a core shares its value only with nodes whose mapped inputs are the same constants (another flat stretch of a curve has another value).

**Decision order.** At equal slot influence, groups that can change the loss go before loss-free ones. Influence counts improvements only, so a group that can only worsen the loss scored 0 and was decided last, keeping every node above it unpinned. Only the order changes; certificates do not depend on it.

A slot whose decision an item's activation reads ranks with the slots that item carries and goes before them (2026-12-20, [measurements](rust_cpu_speed.md#gating-aware-decision-order-2026-12-20)). This is also an order change only.

**Evidence.**
- **M4A1 Detonation:** at `{0, 0, 1}` it certifies in 0.1 s, matching JS Exact ordinary exactly. At `{1, 0, 0}`, 0.2 s. At `{0, 1, 0}`, 10.6 s (75 M → 6.8 M nodes); it never finished before.
- **Differential check:** 6 weapons × 5 zero-weight combinations against the pre-fix binary. All 17 cases the old binary finished within 60 s give identical certificates, and the 13 it never finished now certify in 10 ms to 10.6 s.
- **Suite:** the oracle now brute-forces every fixture at kick-only and camera-only weights too, and passes. All 8 benchmark certificates are identical, with node counts within run-to-run spread.

## Rust solver: squared felt-level kick (2026-12-07)

The Lowest Recoil kick term is `kick = h·h + v·v` with `h = gH·(a_h·R + b_h·S)`, `gH = (GGunKickH·GGunkickH)/ref`, and likewise `v` ([design](../superpowers/specs/2026-12-07-lowest-recoil-kick-design.md), `tools/kick_score.mjs`). Code: `scorer.rs` (`kick_score`, `objectives`), `boxeval.rs` (`kick_lower`, `core_loss_targets`).

**The bound.** `kick_lower` evaluates the scorer's operations, in the scorer's order, with `Iv` arithmetic over the boxes of the six inputs, and returns the enclosure's lower end, clamped at 0. Each `Iv` operation encloses the float result of that operation for every operand in its boxes: float `+`, `×` and division by a fixed positive divisor are monotone in each operand for a fixed sign, and `mul` takes the extremes of the four endpoint products. So the enclosure contains the float kick of every build in the box. The float kick is a sum of two float squares, so it is never below 0. No sign assumption on the coefficients or inputs is needed: a box crossing 0 only widens the enclosure. A NaN enclosure returns 0.
- **Targets:** with the kick weighted, the four axis-scale targets join the loss targets, so pinning, summary tables and influence see the parts that change only one axis.
- **Loss:** `objectives` adds kick unnormalized and, when kick is weighted, divides the sum by its stock value, a constant per model. The loss stays monotone in each component, so the bound composes as before.
- **Dominated choices:** `dominance.rs` compares every scored target, these four included, so a part that is worse in `GGunkickH` or `GGunkickV` never replaces another.

**Evidence.**
- **Unit test:** `boxeval::kick_tests` checks 20,000 random coefficient sets and boxes (including negative coefficients and boxes crossing 0): the bound equals the scorer on points and never exceeds a member's kick. It fails when the bound returns the enclosure's upper end.
- **Sampled soundness:** `--check-bound 3000` on AKM, M4A1, AN-94, AWM and Desert Eagle (Detonation) at kick-only and at pattern 0.5 / kick 0.5: 0 violations.
- **Oracle:** every Rust fixture matches brute force at 40/20/40, 50/0/50, kick only and camera only.
- **Benchmark:** all 13 cases certify; pattern-only and camera-only certificates are identical to the previous baseline, the others change with the objective. Search time ×0.03–×0.74 against the previous baseline, except M4A1 kick only ×1.52 (1.1 s), M1014 trigger ×1.11 and ASh-12 Warfare ×1.34.

### Rust joint kick bound (2026-12-07)

`kick_lower` reads six independent input ranges, so each low end can come from a different item, or from the
opposite end of a calibration range. The joint bound gives each option one number that holds its effect on every
input at once. Code: `kick.rs` (`JointKick`), `bound.rs` (`Contrib::joint`, `Bounder::setup_joint`). The node bound is
`max(kick_lower, joint)`. Rewritten 2026-12-27: the same bound, from a tangent plane in place of three AM-GM steps, with
3 multipliers in place of 5.

**Scope.** The bound is set up only when all of the following hold. Otherwise `joint` is `None` and only `kick_lower` runs.
- Kick is weighted.
- `ref > 0` and the four kick coefficients are finite and at least 0.
- Every mapping onto a kick input is DeltaThenScale, and all come from one main (Control on every weapon that has any).
- No mount node writes a kick input by Set or Add, including its tuning hull. Mult_A and Mult_C are allowed.
- No velocity tuning writes a kick input.
- Each base value (the weapon's start plus addend) has a positive low end.
- Each reachable Mult_A sum satisfies `1 + s > 0`.

**Form of a build's inputs.** In scope, each input is `x_t = B_t · (1 + s_t) · Π f · Π c_k(T_k)`:
- `B_t` is the weapon's start plus addend.
- `s_t` is the Mult_A sum of the weapon and the mounted items.
- `f` ranges over the Mult_C factors of the weapon and the items, each positive (`Prod` requires `lo > 0`).
- `c_k(T_k)` is the curve value of mapped main `k` at its integer total `T_k`, which is the weapon's offset plus the items' integer adds.

**Inequalities (real arithmetic).**
1. **Tangent plane.** With the constant dropped, `kick = h² + v²` is a sum of products of the inputs with coefficients of at least 0, so `ln kick` is convex in `y_t = ln x_t` (a log-sum-exp of linear forms). It lies above its tangent plane at any point `y⁰`: `ln kick ≥ ln kick⁰ + Σ_t α_t (y_t − y⁰_t)`, where `α_t ≥ 0` is its slope there.
   - `y⁰` is the stock gun. Any point is valid.
   - For random kick, `α = 2 (h·h_R + v·v_R) / kick`, with `h_R`, `v_R` the parts of `h` and `v` it carries; spring kick likewise. For the gun-kick inputs, `α = 2 h² / kick` and `2 v² / kick`.
2. **Concave chord.** `ln(1 + s)` is concave, so it lies above its chord on `[s0, s1]`: `ln(1 + s) ≥ ln(1 + s0) + κ (s − s0)`, with `κ ≥ 0`.
   - `[s0, s1]` encloses every reachable Mult_A sum, widened for the float sums (`Sum::widen`). It is computed with budget and legality relaxed: per slot, empty or any item with its subtree.
   - The chord is linear in the items' Mult_A terms.
3. **Lagrangian split of a curve term.** For any λ_k: `φ_k(T) = Σ_i λ_k c_i + (φ_k(T) − λ_k T)` when `T = Σ_i c_i`. Here `φ_k(T) = Σ_t α_t ln c_k,t(T)`.
   - The second part is at least its minimum over the box's range of `T`.
   - `T` lies in that range because the box's main ranges are interval sums of the parts' ranges.

**Result.** For every build in a box, `ln kick` is at least the following sum:
- `ln kick⁰ − Σ_t α_t y⁰_t`, plus `Σ_t α_t (ln B_t + intercepts)`;
- plus the sum over the build's parts of `joint(part)`;
- plus, for each mapped main, `min_T ψ_k(T)` over the box's main range.

Here `joint(part) = Σ_t α_t (ln f_lo + κ_t · s_lo) + Σ_k λ_k · c_k` at the minimizing end.
- `JointKick::of` reads the low ends, which is valid because each coefficient is at least 0. For λ it reads the end of the main range that minimizes `λ·c`.
- For one item or one tuning position, the value is exact up to rounding. For a hull of parts it stays a lower bound.

**Composition.** `Contrib::plus` adds joint sums, because a build's term is the sum over its parts. `Contrib::hull` takes the minimum, because one of the parts is present.
- `Contrib::zero` is 0, for an empty slot.
- A node's joint is its fixed part plus, per tuning control, the minimum over grid positions. Controls are independent, so this is exact for separable terms.
- The summary tables, budget levels, decided hulls and pinned overrides (`with_controls`) use only `plus` and `hull`. So every box's `joint` is at most the term of each completion it encloses, under the same relaxation as the other fields.
- Any λ is valid. The bound takes the maximum over `NJ = 3`: the secant slopes of `φ_k` over the first three quarters of the main's reachable range.

**Rounding and edge cases.** The inequalities hold in real arithmetic. The scorer's float kick differs from the real kick of the same factors by a small relative error:
- The fold's products and sums carry `(1 + u)^n` error with n under about 100 factors.
- The kick formula adds about 10 operations.
- The bound's own logs and sums are accurate to about `1e-13` absolute.

`JointKick::lower` therefore returns `exp(L − 1e-9) · (1 − 1e-9)`, a relative margin of about `2e-9`, many orders above these errors.

Other edge cases:
- A curve value that is not positive, a non-finite sum or a NaN gives `−∞`, and the bound returns 0.
- A main range outside the curve table returns 0. The plain bound already returns `−∞` loss there.
- Kick is nonnegative, so a result of 0 never cuts.

**Checklist.**
1. **Inputs read.** These are the six kick inputs' Mult_C and Mult_A writes and the kick-mapped mains, all carried by `Contrib`. Everything else is fixed by the weapon (`B_t`) or out of scope (Set, Add, velocity).
2. **Zero weights.** At kick weight 0 the bound is not set up. Pattern and camera terms are unchanged, and limits are unaffected because the joint bound is used only in the kick component.
3. **Cache keys.** No new cache. Pinned loss is exact and not bounded.
4. **Representative.** Not used.
5. **Ties.** The value is shrunk, so it never equals a member's loss and cannot create a false tie. Ties are found on pinned nodes as before.
6. **Rounding.** See above.
7. **Scope.** See above. The decision order still reads the plain bound (`main.rs`), so order changes are not part of this rule.

**Evidence.**
- `--check-bound 2000` on QJB 201, M4A1 and AKM (Detonation, kick only) found 0 violations.
- `--check-bound 2000` on QJB 201 at pattern 0.5 / kick 0.5 also found 0 violations.
- The check fails when the bound is inflated ×1.5.
- The rewrite of 2026-12-27: [checks](../sweeps/rust_profile_stalls.md#2026-12-27-a-simpler-joint-kick).
- `verify_rust` passes, and `diff_rust` against the control shows no `different` or `lost` cases.
- `diff_rust` found 31 identical cases and 1 new (QJB 201 default newly certifies).
- Measurements: [CPU speed](rust_cpu_speed.md#joint-kick-bound-2026-12-07).

### Firing-animation rows and the gun-kick form (2026-12-20)

Parts can select another `WeaponFiringAnimTable` row (`WeaponAppearanceTable.FiringAnimId`, written by parts only, never by tunings; [data](../mechanics/game_client_weapon_mechanics.md#todo-checks-2026-12-20)). The kick score then takes that row's coefficients: `h = gH·((a_h·R + b_h·S) + c_h)`. The constant `c` is 0 in the felt form and `1/gH₀` in the gun-kick form (weapons with no firing animation of their own). Code: `tools/kick_score.mjs` (`rowCoefficients`, `boxRows`, `kickScoreLower`), `model.rs` (`KickScore::axes_at`, `axes_in`, `least_axes`), `scorer.rs` (`kick_score`), `boxeval.rs` (`FIRE_ANIM`, `kick_lower`, `make_joint`, `core_loss_targets`).

- **Exactness:** adding a constant 0 is exact in binary64, so weapons with no row and a felt profile score bit for bit as before.
- **Plain bound:** the row target's box `[lo, hi]` (the fold's hull of every row a member can resolve to, always including the weapon's own row) names the candidate rows. The bound is the least, over those rows, of the existing single-row bound, and each single-row bound encloses every member that resolves to that row. No row in the box gives 0.
- **Joint bound:** it runs with the least coefficients over every row and the constant dropped. With all coefficients and inputs positive, `h` is nondecreasing in each coefficient and in the constant, so the least coefficients give a kick at most every member's. If a least coefficient is negative, the existing scope check turns the bound off.
- **Pinning:** with the kick weighted, the row joins the loss targets. A pin with a swap part's slot open would otherwise keep one row's best tuning for another row.
- **Equivalence:** swap parts carry their own operation, so `symmetry.rs` and Node never merge them with parts that lack it.
- **Kick-size stats:** the four random/spring kick stats read the build's row too (registry source `firingKick.rows`; Rust `row_read`, chosen by `state.value(FiringAnimId, own)`; a row the pack lacks reads the own row on both sides). Their box enclosure is the hull over the own row and every part row (`boxeval.rs` `RowRead`, the Node mount bound's `read`), which contains every value a member can read, so a limit cut stays sound. It is not narrowed to the box's row range. A `??` fallback is folded into each row value at export (Rust has no `??`), and the row target joins the limit's inputs.
- **Evidence:**
  - Forced-in and forced-out solves: on the 10 weapons that mount a swap part (every one in `data/client_firing_anim.json`), the free certificate equals the better of the part forced in and forced out (`.scratch/kick-rows/cross.py`).
  - `--check-bound 3000` on AKM Operations and .357 Detonation, at 50/0/50 and kick only: 0 violations.
  - `boxeval::kick_tests` now includes constants. `tests/kick_score.mjs` checks the row pick, a box over two rows, and the gun-kick form ignoring R and S.
  - The oracle passes. The benchmark changes only ASh-12 Warfare (its Tomahawk barrel, row 65). `diff_rust` against the 2026-12-20 control: 18 identical, AKM Detonation default and kick different (it now mounts the Practical Long Barrel Combo, row 60).

### Node Exact ordinary: the same kick score (2026-12-07)

- **Shared bound:** `kickScoreLower` (`tools/kick_score.mjs`) evaluates the kick score at the lower ends of the six input ranges, in the scorer's operation order. With every lower end and coefficient nonnegative, the score and each rounded operation are nondecreasing, so this is at most the score of every member. With any negative or non-finite input it returns 0, which cuts nothing.
- **Branch and mount bound:** `tools/branch_score_bounds.mjs` adds the four axis scales to the recoil score targets when the preset scores kick. It folds each of the six inputs onto the scorer's own fallback, as `state.value(target, fallback)` does, and passes the ranges to `kickScoreLower`. The finite-kick and discrete-norm kick paths apply only to the legacy kick of Highest Agility. The non-portable recoil sum uses the preset's normalization: absolute terms are not divided by the stock baseline, and the sum is divided by `solverPlan.normalizer`.
- **Layout bound:** in `tools/exact_ordinary_bounds.mjs`, `kickTree` scores the kick at R and S from the tuning program, and at the fixed layout's four axis scales. The axis scales join every kick-tree cache key. If a tuning writes an axis scale, the tree declines and the kick floor is 0.
- **Equivalence:** Node merges only items whose operations write main-attribute targets alone, or whose full operation lists are identical, so axis-only parts never merge.
- **Evidence:**
  - `tests/kick_score.mjs` checks 4,000 boxes on a felt-form and a relative-form weapon.
  - The CI-19 kick tree equals the scorer on all 10,201 tuples (`tests/exact_ordinary_bounds.mjs`).
  - Mount-bound fixtures run under both kick models (`tests/exact_ordinary_mount_bounds.mjs`).
  - The native oracle passes, and fails when the bound is inflated ×1.5.
  - AKM and M4A1 Detonation certificates are identical to Rust: Node 117 s and 206 s with 3 workers.

## Rust solver: random recoil in the pattern (2026-12-20)

Random recoil enters the Lowest Recoil pattern as the user's chosen model ([decision](../recoil/random_recoil.md#decision-2026-12-20)). Code: `tools/client_packs.py` `fold_random_drift`, `tools/timed_recoil.mjs` `randomMultipliers`, `tools/optimizer_presets.mjs`, `scorer.rs` `components`.

- **Mean drift** is folded into each section's pattern values when the pack is assembled. Every chart reader, the bounds included, reads the folded values, so no bound changes.
- **Multiplier.** The chart pattern becomes `vertical·m_v + tier·(horizontal·m_h)` and the trigger pattern `mx·m_h + my·m_v − ny·m_v`. Here `m = sqrt(1 + Σσ²/Σp²)` per axis and per ADS recoil profile, exported as numbers (model schema 8, `random`). The existing lower bounds still hold:
  - every `m ≥ 1` exactly (`sqrt` is monotone and `sqrt(1) = 1`);
  - the span terms are ≥ 0;
  - a float product `x·m` with `x ≥ 0` and `m ≥ 1` is ≥ `x` (rounding is monotone and `x` is representable);
  - so each pattern is at least its unmultiplied value, which the chart, affine and trigger bounds already bound from below.

  The pattern cap and the normalized loss read the same components, and the stock baseline carries the stock profile's `m`.
- **Done 2026-12-21:** the bounds now multiply by each profile's own `m` ([below](#rust-solver-perceived-recoil-custom-stall-classes-and-plateau-pins-2026-12-21)); SR9 at the default weights needed it.
- **Evidence:**
  - the oracle's Rust fixtures match brute force under the new score;
  - `tests/rust_scoring.mjs` gives bit-identical JS and Rust results on ASh-12, M16A4, QJB 201 and QCQ171;
  - in the benchmark, kick-only, camera-only and Custom gun-kick cases keep identical certificates, and the pattern-weighted cases changed and were re-accepted.

## Rust solver: perceived recoil, Custom stall classes and plateau pins (2026-12-21)

Stall reports and numbers: [stall report](../sweeps/rust_profile_stalls.md#2026-12-21-perceived-recoil-custom-stall-classes-and-camera-only). Each rule below answers the checklist; a rule that changes no bound or pin (scheduling, a skipped refinement) says so.

**Random multipliers in the pattern bounds** (`boxeval.rs` `pattern_lower`, `pattern_lower_affine`, `trigger_pattern_lower`).
- *Claim:* for each ADS profile, `vertical·m_v + tier·(horizontal·m_h)` and `mx·m_h + my·m_v − ny·m_v`, evaluated on the existing lower bounds of their inputs, bound the multiplied pattern from below.
- *Proof:* the inputs' bounds are non-negative (span terms, `max(0, ·)`, `−min(0, ·)`) and `m ≥ 1 > 0`. A float product with a fixed non-negative factor is monotone in the other factor, and so are float addition and the outward `down` rounding of the affine form. The bound is evaluated per profile and the least taken over the box's reachable profiles, as before. Each profile's `m` is that profile's exported constant, the one the scorer multiplies by.
- *Checklist:* inputs: the profile, already tracked (2026-12-06). Zero weights: the pattern term is skipped when unweighted and uncapped. No cache, representative or tie change. Rounding: monotone, shown above.

**Perceived recoil's inputs as tie-break inputs** (`boxeval.rs` `recoil_targets`, `core_loss_targets`, `tail_targets`).
- *Claim:* in a Custom list, the pattern, kick and shake inputs are loss targets only when perceived recoil is the first entry. When it is a later entry, they are tail targets.
- *Proof:* the primary's loss reads only its own inputs (`primary_reads`), so an input it does not read cannot change the loss or invalidate a pin. Tail targets play Handling's role ([2026-12-20](../sweeps/rust_profile_stalls.md#2026-12-20-custom-exact-ties-and-tie-break-entries-fixed-in-part)): they are bounded in the tail and tuned by `tail_tuning`, so the leaf rows' tails are exact. Before the change these inputs were in neither set, so tie-break tuning left the perceived-recoil sliders unread. A pattern cap still adds H and V to the loss targets.
- *Checklist:* zero weights: `recoil_targets` adds a term's inputs only when its default weight is positive. Evidence: the oracle now brute-forces `[perceivedRecoil]` and `[adsTime, perceivedRecoil]`.

**Loss-only pinned tunings and proposals** (`tune.rs` `TuneStats::loss_only`, `search.rs` `pinned_loss`, `propose`).
- *Claim:* a pin's value needs the exact least loss over the representative's tunings and its set of loss-optimal tunings (the ties). It does not need the best tail.
- *Proof:* the loss and limit controls are still searched completely. Only the controls after `limit_end`, which write no loss and no limit input, are scored at their defaults. So a loss leaf is feasible at the defaults exactly when some completion of those controls is (`tune.rs`, the `loss_only` branch). The pinned node's tail is still the node bound's tail, raised only by the tie bounds (`search.rs` `Pin::Exact`), so it never takes the default-slider row's tail. The row found is a real build, so it may serve as an incumbent.
- *Checklist:* cache: the cached pin holds the loss and the ties, both unchanged by this rule. Representative: unscorable is handled as before.

**No tuning for a node its own bound kills** (`search.rs` `bound_after`, `dead`, 2026-12-22).
- *Claim:* a pinned tuning may be skipped when the node's bound is strictly above the phase's loss cutoff.
- *Proof:* the skipped node keeps its plain bound, which was already valid, and is not marked pinned. A loss above the cutoff fails the phase test at the selected price, the least price any completion can have, so the node is dead in this phase with or without the exact loss. If a later phase needs it, it is parked and re-tested with that valid bound, and its children can pin then.
- *Checklist:* cache: nothing is claimed or stored. Ties: the test is strict, so a node that can tie the incumbent is still tuned.

**Balanced hill climb** (`search.rs` `climb_balanced`, 2026-12-22).
- *Claim:* offering its rows cannot change a certificate.
- *Proof:* each row is a complete layout that passed the legality model and the budget, scored by `best_tuning`, as in `propose`. Balanced's winner is the best of all rows under a total order, so extra genuine rows only raise the incumbent sooner. The climb removes no node from the frontier.

**Decided references** (`boxeval.rs` `BExpr::Read`, `Refs`; `bound.rs` `ref_nodes`, `refs_of`).
- *Claim:* the 2026-12-06 profile argument ([above](#rust-solver-the-boxs-ads-recoil-profile-2026-12-06)) holds for every reference a loss or limit reads, for example the waist-spread profile that a barrel swaps.
- *Proof:* with every reference-writing node's activation decided, folding the active writers alone, in native order, gives every completion's references. Each reference is the last write among the active writers, tunes carry none, and other nodes do not write them. `BExpr::Read` then evaluates the decided id's value. While any writer is undecided, it evaluates the hull over every reachable id, which is the old behaviour. A laser operation that carries a reference turns tracking off (`ref_nodes` is None), as for profiles. A read with only one reachable id stays a constant.
- *Checklist:* inputs: references, now decided or hulled. Cache: `ref_cache` is keyed on the sorted active writers, which determine the fold.

**Main-only pins under Custom** (`bound.rs` `custom_ok`).
- *Claim:* the 2026-12-07 flat-mapping pin ([above](#rust-solver-unread-terms-and-flat-main-attribute-mappings-2026-12-07)) holds for a Custom list whose first entry is a detailed stat that reads no curve-mapped main directly, when no stat limit is set.
- *Proof:* the loss is a function of the primary's inputs. When the primary reads mains only through the mappings, constant mapped values give bit-identical inputs and the same loss, as in the original proof. A primary that is itself a main stat, or perceived recoil, keeps main-only pins off. Limits keep them off as before.

**Plateau pins** (`bound.rs` `Bounder::plateau`, `Bounder::on_plateau`, `NodeBound::plateau`; `search.rs` at `claim`).
- *Claim:* suppose a node's open choices move only curve-mapped mains, and the mappings are not constant over the node's range `R`. Take, for each main, the largest stretch `P_k ⊆ R_k` that contains the decided part's own range and over which every loss mapping is constant. Let `off` be the least box bound over the slabs `bx` with one main restricted to `bx_k \ P_k`. Then, if the representative's exact loss is `v` and `off > v`, the node's least completion loss is exactly `v`, and its loss-optimal tunings are among the representative's ties.
- *Proof:*
  - A completion at a tuning τ whose mains all lie in `P` has the representative's mapped values. Its other loss inputs come from the decided part and τ. Main values are integer sums, so these inputs are bit-identical to the representative's at τ, and so is its loss.
  - The representative's mains under every τ lie inside `P`. This is checked on the representative itself (`on_plateau`: the weapon plus each mounted node's contribution, which spans its control positions) before a pin is computed. A representative off the plateau gets no pin and nothing is cached. The decided part's range (`alone`) is not enough: it counts an open slot's default part, which the representative does not mount. A review differential caught this. On QJB 201 Operations, kick only, the representative of a rail node lacked the stock's +8 stability, so it sat off the plateau. Its higher loss then cut the node, and the run certified a Max with worse Handling (100.06 against 98.81).
  - A completion at τ with some main `k` outside `P_k` lies in the slab for `k` and that side, so its loss is at least `off`, which is greater than `v`.
  - Every completion's loss is therefore at least `v`. One reaching `v` does so at a τ on the plateau, where τ is loss-optimal for the representative, so it is one of the ties. That is all the tie bounds and the first-entry lift use.
  - If `off ≤ v`, the pin is dropped and the node keeps its plain bound. `Pin::Above(c)` becomes the bound `min(next_up(c), off)`. An unscorable representative keeps the plain bound.
- *Checklist:*
  - Inputs: mains only, the same precondition as flat pins (`table_loss_free || table_main_only`).
  - Cache: the plateau's mapped constants join the core key. A value is cached only from a representative on its plateau (or a flat range) with those constants, and it equals the loss of any completion on another node's plateau with the same core and constants. So a cache hit needs no representative check. `off` is never cached; each node computes its own.
  - Rounding: bit equality on the plateau, and outward box bounds on the slabs.
  - Scope: off wherever flat pins are off (floors, limits).
  - Ties: `off > v` is strict.

**Not bound changes:**
- *The restrict fixpoint* (`tune.rs` `restrict`) repeats the existing sound narrowing, at most 8 passes or until no hull narrows. Each pass narrows hulls that already enclose every feasible tuning, so their intersection does too.
- *Dive donation* (`search.rs` `dive`) hands the remaining siblings to the pool when a worker sleeps and the queue is empty. Every child is either dived or settled, so none is dropped; only the order changes.
- *Skipping the tie bounds for a one-entry list* (`exact_tail`) leaves the tail at its lifted value. That value is a lower bound already, and the tie bounds could only raise it, so the bound is weaker, never wrong.

## Rust solver: limit shaving and loss-only pin cutoff (2026-12-22)

Stall report and numbers: [stall report](../sweeps/rust_profile_stalls.md#2026-12-22-two-sided-stat-limit-bands).

**Limit shaving** (`boxeval.rs` `Evaluator::shave`, called from `bound_with` after `limits_possible`).
- *Claim:* for each box slot that a stat limit reads and the loss or a later entry also reads (`shave_slots`), the bound may replace the slot's `mult_a` interval `[lo, hi]` with `[lo', hi']`, where `[lo, lo']` and `[hi', hi]` are pieces whose box fails `limits_possible`. The loss and tail bounds on the shaved box still bound every build in the box that meets the limits.
- *Proof:*
  - A target's value is `(start + addend)·(1 + mult_a)·mult_c`. A build in the box has one `mult_a` value `a ∈ [lo, hi]`. The box with `mult_a = [lo, m]` and every other field unchanged contains every build of the original box with `a ≤ m`.
  - If that box fails `limits_possible`, no build with `a ≤ m` meets the limits (the box test is an enclosure of each limited stat). So every limit-meeting build has `a ∈ [m, hi]`. The upper end is symmetric. Later cuts are tested on the already-narrowed box, so each is valid given the previous ones.
  - Only limit-meeting builds can be rows, so a bound over them is all pruning, pins and tunings need. The unlimited bound (`bound_unlimited`) is not shaved.
  - The thin-piece test: a box inside a refuted box is refuted, since interval evaluation is inclusion-monotone. When the thinnest end piece the bisection could cut passes, no larger piece containing it can fail, so skipping that end cuts nothing.
  - (Same day, later: the cut point is now found by binary search, and only the limits that read the slot are tested; a limit that does not read it gives the same verdict on every piece. See the next section.)
- *Checklist:* inputs: only `mult_a` of slots that are already loss, tail or limit inputs. No cache, representative or tie change: ties are still recorded at loss leaves, and the shaved bound only drops combinations that no limit-meeting tuning extends (as `restrict` does). Rounding: outward interval arithmetic; a dyadic midpoint that is not strictly inside the interval stops the bisection. Zero weights: unchanged (the slot set comes from `core_loss_targets` and `tail_targets`).

## Rust solver: exact shaving, products, coupled targets and Mult_A lattices (2026-12-22)

Stall report and numbers: [stall report](../sweeps/rust_profile_stalls.md#2026-12-22-later-two-sided-bands-the-box-lost-what-the-limits-pin). All four rules run only under stat limits, inside `bound_with` after `limits_possible`, in this order: shave Mult_A and snap it to its lattice, couple the pairs (then `limits_possible` again), shave the products. A false from any step means no build in the box meets the limits, and the bound returns None as `limits_possible` does.

**Binary-search shaving** (`Evaluator::shave_field`).
- *Claim:* for an end of a slot's field interval `[lo, hi]`, if the piece `[lo, c]` is refuted, so is `[lo, c']` for every `c' ≤ c`; a binary search over `c` therefore finds a refuted piece whose end lies within `(hi − lo)/2^12` of the edge, and cutting it is the cut of the previous section.
- *Proof:* inclusion monotonicity: `[lo, c'] ⊆ [lo, c]`, and interval evaluation of a sub-box encloses a subset. The search keeps one refuted end (`cut`) and one passing end (`open`). If the whole interval is refuted, the box is (the first test of `shave_field`). Only limits whose expression reads the slot (`stat_slots`) are evaluated: the others read no field that changes, so their verdict equals the full box's, which passed.
- *Interpolated cut* (2026-12-27): the next end tried comes from interpolating the violation, with a halving step every third try, until `cut` and `open` are within `(hi − lo)/2^12`, or 24 tries. Only a tested, refuted piece is ever cut, so which ends are tried affects speed and tightness, never soundness.

**Product shaving** (`Evaluator::shave_products`).
- *Claim:* a shaved slot whose Mult_C is not a point may be rewritten as Mult_A `[0, 0]` and Mult_C `P`, the enclosure of `(1 + mult_a)·mult_c` widened by 4 ulp of relative error each way; the box then still encloses every build's float value of the target, and `P` may be shaved like any field.
- *Proof:* the scorer computes `v = fl(fl(X·Y)·M)` with `X = fl(start + addend)`, `Y = fl(1 + a)` and `M` the float Mult_C product. So `v = X·Y·M·(1 + θ)` with `|θ| ≤ 2u + u²`, that is `v = X·p` for the real `p = Y·M·(1 + θ)`. `Y` lies in the float enclosure `[fl(1 + lo), fl(1 + hi)]` (rounding is monotone), and the endpoint products of `Y·M` are within `u` of the reals, so `P` contains `p`. The rewritten box computes `fl(fl(X·1)·p) = fl(X·p) = v` (`v` is a float), and `Iv::mul` encloses `fl(x·p)` over the box, since rounding is monotone in each operand. Shaving `P` is then the shaving above. The rewrite runs after `couple`, which reads Mult_A, and no later code reads the slot's fields except through the fold (`value`, `BExpr::Value`).

**Coupled targets** (`bound.rs` `alike_pairs`, `fill_diffs`; `Evaluator::couple`).
- *Claim:* for a pair of slots `(x, y)` (both read, one limited, every present tuning control writing both with the same Mult_A values at every position), each `Contrib` carries `diff = Σ (term to y) − Σ (term to x)` as a `Sum`, and `BoxIn::diffs` is its `widen()`. Then every build's float Mult_A values satisfy `F_y − F_x ∈ diffs[j]`, and intersecting `x` with `y − d` and `y` with `x + d` drops no build.
- *Proof:* an item's or a tuning position's diff is set from its own sums: `[down(b.lo − a.hi), up(b.hi − a.lo)]` encloses the real difference, its magnitude is `a.mag + b.mag` and its count `a.n + b.n`. `plus` adds and `hull` takes the hull, as for every other sum, so a box's diff encloses the real difference of the two real sums. Each float running sum is within `n·EPS·mag` of its real sum (`Sum::widen`); the diff's own count and magnitude dominate both (`(n₁ + n₂)(m₁ + m₂) ≥ n₁m₁ + n₂m₂`), so `widen()` covers both rounding errors. The intersections use outward-rounded real bounds (`down`/`up`; `Iv::add` encloses float results, not real ones). The pair condition is not needed for soundness: it picks pairs whose difference is a point within a layout, where the intersection pays.

**Mult_A lattices** (`bound.rs` `lattice_steps`; `Evaluator::snap`).
- *Claim:* when every Mult_A term the model can write to a slot (weapon and item operations, every tuning grid value; a laser term may also be 0) is within 1e-13 of a whole multiple of a step `δ ≥ 1e-5` and at most 10 in size, every build's float Mult_A value lies within `LATTICE_TOL = 1e-7` of `δ·ℤ`, so the interval may be rounded inward to `[δ·⌈(lo − τ)/δ⌉ − τ, δ·⌊(hi + τ)/δ⌋ + τ]`.
- *Proof:* the real sum of a build's terms is `δN + Σeᵢ` with `|eᵢ| ≤ 1e-13`; a build mounts far fewer than 1,000 terms on one target, so the term error is under 1e-10. The float running sum is within `n·EPS·mag ≤ 1000 · 2.3e-16 · 1e4 < 3e-9` of the real sum. Both are well under `τ`, so the float value is within `τ` of `δN`. No lattice point inside `[lo, hi]` is lost: the rounded ends keep `τ` of slack each way, and an end that lands on a lattice point to within rounding of the division keeps it. An empty result means no build in the box.
- *Checklist (all four):* inputs: only fields of slots already loss, tail or limit inputs, and the model's own operation values. No cache key changes: the shaved box feeds the bound only, and pins, tie records and representatives are as before. Ties: unchanged, losses still compare exactly at leaves. Rounding: outward, as above. Zero weights: the slot sets come from `core_loss_targets`, `tail_targets` and the limits. Scope: stat limits only; the unlimited bound (`bound_unlimited`) is untouched.

**Weighted pairs** (2026-12-22, `Links::pairs`; the coupled targets above with a slope `k`).
- *Claim:* for any finite `k ≠ 0`, carrying `diff = Σ (term to y) − k·Σ (term to x)` and intersecting `y` with `k·x + d` and `x` with `(y − d)/k` drops no build. `alike_pairs` picks `k` as the slope along which a tuning control moves a limited `x` and a loss or tail input `y` (AKM: recoil −1.0, kick −0.8 per unit of ADS time), so such a control leaves `diff` constant and the bound charges recoil for meeting the limit.
- *Proof:* the argument above with `x` replaced by `k·x`. Each term range is scaled with outward rounding. `y`'s float sum is within `n₂·EPS·m₂` of its real sum and `k·x`'s within `|k|·n₁·EPS·m₁`; the carried magnitude `|k|·m₁ + m₂` and count `n₁ + n₂` dominate both. `couple` scales and divides interval ends with outward rounding and takes the smaller and larger result, so the sign of `k` does not matter. How `k` is chosen affects speed only.

**Split trades** (2026-12-22, `Links::split`, `Evaluator::split_loss`).
- *Claim:* let `y1`, `y2` be two slots traded against the same `x` by different controls. The box carries `D ∋ c1·y1 + c2·y2 + s·x` (`c1, c2 > 0`, `s = ±1`) as one sum. The least loss bound over slices of `y1`'s range, each with `y2 ≥ (D.lo − max(s·x) − c1·y1.hi)/c2`, bounds the loss of every limit-meeting build in the box.
- *Proof:* `D` encloses the float values by the weighted-pair argument with three terms. The slices cover `y1`'s range, so a limit-meeting build lies in one of them. There `c2·y2 ≥ D.lo − s·x − c1·y1`, which is at least the stated floor, computed with downward rounding; `couple` and `box_bound` then bound that slice as they bound any box. A slice with no possible value holds no limit-meeting build. A child slice takes the larger of its own bound and its parent's, both valid. The later entries keep the unsliced box's bound. Slicing runs before `shave_products`, which rewrites the Mult_A fields it reads; the slices do not need that rewrite, whose unsliced result is the starting bound.

**Early stop in split trades** (2026-12-27, `Evaluator::split_loss`, finite targets only).
- *Claim:* before the least slice is halved, the slice `[mid, mid]` is bounded. When that bound is at most the target, slicing stops and returns the least bound so far, which is still valid.
- *Proof:* every state of the loop holds valid bounds for slices that cover `y1`'s range, so stopping at any time is sound. Nothing is lost against this target: some slice always contains `mid`, and by inclusion its bound is at most the one at `mid`. The returned value may be lower than with full slicing, which can change the order nodes are taken in.

**Cheaper `restrict`** (2026-12-22). `restrict` only narrows hulls, so skipping any of its tests is sound. It now skips controls that write no limit input, does not rerun after such a control (the parent's narrowed hulls still contain every limit-meeting completion of the child), and asks `Evaluator::possible`, which runs the same limit tests as `bound` without computing the loss.

**Position blocks** (2026-12-22, `TuneControl::blocks`; every request, limited or not).
- *Claim:* a tuning may bound a run of 10 positions by their hull, and skip the run when that bound fails the test a position's bound would have to pass.
- *Proof:* the hull contains each position's contribution, so its box contains each position's box and its bound is no higher. Every skip test in `best_tuning` is monotone in the bound. A run that passes is replaced by its positions. The hull must be built from the finished points: the joint kick sums are set after the controls are created, and blocks built before that certified wrong M4A1 builds (caught the same day, before any release; `setup_joint` now rebuilds them).

*Checklist (these four):* inputs: only fields of slots already loss, tail or limit inputs. Zero weights: the pairs come from the same slot sets. Cache keys and representatives: unchanged. Ties: losses still compare exactly at loss leaves, and an equal block bound is opened. Rounding: outward. Scope: pairs, split and `restrict` under stat limits only; blocks always. *Evidence:* the oracle brute-forces perceived recoil under a binding ADS-time limit; `--check-bound` found 0 violations in 4,560 samples (AKM and M4A1, with and without limits).

**Loss-only pin cutoff** (`tune.rs` `best_tuning`, children of a node at or below the loss leaf).
- *Claim:* in a pin's tuning (`loss_only` and `record_ties`, set only by `pinned_loss`), once the best row's loss equals the current loss leaf's exact loss, the leaf's remaining limit-control completions can be skipped.
- *Proof:* `pinned_loss` reads the row's loss, the ties recorded at loss leaves (before this cutoff), and `tail[0]`, which the loss fixes. The skipped completions share the leaf's loss, so they change none of these.
- *Checklist:* cache: the cached pin holds the loss and the ties, both unchanged. Ties: recorded at `depth == loss_controls`, before any skip. Proposals and full leaf tunings still search the whole tail: a proposal's tail prunes, and skipping it lost two Custom grid cases at 10 s.

## Rust solver: shared curves and curve values (2026-12-26)

Numbers: [stall report](../sweeps/rust_profile_stalls.md#2026-12-26-two-sided-bands-shared-curves). Both rules run only under stat limits, in `bound_with`, after `shave_products`. Below, a target's *factor* is the real `p = (1 + a)·M·(1 + θ)` of "Product shaving": the scorer's value is its start times `p`.

**Shared curves** (`Links::scales`, `Contrib::ratio`, `Evaluator::scale_ratios`, `couple_scales`).
- *Claim:* let `x` and `y` be targets that the same main-attribute curves scale (`same_scale`: same mains, bit-equal tables). Each `Contrib` carries `ratio`, the product of its other Mult_C factors for `y` over that for `x`. Then `p_y / p_x` lies in `R = ratio · (1 + a_y)/(1 + a_x)`, and intersecting `p_y` with `p_x·R` and `p_x` with `p_y/R` drops no limit-meeting build.
- *Proof:* a build has one value of each main, so both Mult_C products hold the same curve factors, which cancel in the real quotient. An item's or a tuning position's ratio is set from its own products by outward division; `plus` multiplies and `hull` takes the hull, so a box's ratio encloses the real one. Its count is both products' counts added, so `Prod::widen` covers both float products. `(1 + a_y)/(1 + a_x)` is enclosed directly, and for a coupled pair also as `1 + d/(1 + a_x)` with `d` from "Coupled targets", monotone in `d` and in `a_x > −1`. The curve multiplications and the scorer's roundings are a few ulp on each side; `R` is widened by 32 EPS. Both factors must be positive, else the pair is skipped.

**Curve values** (`Evaluator::curve_values`, `product_at`).
- *Claim:* a main is an integer. A value `v` in the box's range at which some target its curve scales cannot have a factor inside its narrowed range belongs to no limit-meeting build. Each factor range may then be replaced by the hull, over the values left, of what the target reaches there inside its range.
- *Proof:* every limit-meeting build has one `v`, and there each target's factor is `(1 + a)·c·curve(v)`, with `a` and `c` in the box as it was before `shave_products`. `product_at` encloses that set (32 EPS for the roundings) and intersects it with the target's range, which already holds every limit-meeting build. With `v` fixed, `a` is first cut to what the range allows and rounded inward to its Mult_A lattice. No reachable factor for one target rules `v` out for all of them, because they share `v`. A target that two curves scale is left out.

*Checklist (both):* inputs: Mult_A, Mult_C and mains of slots already loss, tail or limit inputs; an undecided main is covered by its whole range. Zero weights: pairs come from the same slot sets as the coupled targets. Cache keys and representatives: unchanged; the narrowed box feeds the bound only. Ties: losses still compare exactly at leaves. Rounding: outward. Scope: stat limits only (`links` is read nowhere else); targets with a velocity layer never pair. *Evidence:* `tests/rust_bounds.mjs --band` samples both rules in the gate, and reports about 50 violations when the ratio's low end is raised by 10%.

## Rust solver: goal values and fixed tails (2026-12-26)

**Goal values** (`Bounder::list_goal_values`, applied in `node_with`; Custom, limited or not).
- *Claim:* when the first entry reads one target, written only by fixed Mult_C factors and at most one main-attribute curve, the list holds the exact (loss, first key) of every build. A node's bound may be raised to the least listed pair whose loss and key are both at least the bound's; with no such pair the node holds no build.
- *Proof:* the target's float Mult_C is the running product, from 1, of the weapon's factors, then the mounted parts' factors in mount order (`rank`), then the curve value: `fold.rs` applies mappings after every operation. At most one part mounts per slot path. The walk over all writing nodes in rank order, each taken or not, with used paths tracked, therefore reaches every build's float product; it also reaches products no legal build has, which only adds values. Every curve value in the table is tried. `goal_at` evaluates the entry's own expression on that point with the scorer's operations and is refused unless the result is a single number. Loss is monotone in the key, so the list is ordered by both. Each completion's pair is in the list and at least the bound, hence at least the least such pair.
- *Checklist:* inputs: any tuning control, laser, set or add write to the target, a second curve, a velocity layer or a profile-dependent value turns the rule off. Zero weights: Custom only. Cache keys and representatives: untouched, pins keep their own exact loss. Ties: exact values compare exactly, so equal losses fall to the price. Rounding: none, the scorer's own float products. *Evidence:* `rust_bounds.mjs --band` on shake samples `node_with`; the M4A1 vertical camera shake benchmark keeps its certificate.

**Fixed tails** (`tune.rs` `tail_fixed`, `tail_tuning`'s `known`).
- *Claim:* when no control after the loss controls writes a tail input, and none writes the firing schedule, every completion of a loss leaf has the tail scored at that leaf. The first completion in key order that meets the limits is then the leaf's best row, and none exists if the walk finds none.
- *Proof:* `TuneControl::handling` marks a control that writes any target in `tail_targets`; mains and references cannot be tuned. The other completions change only limit inputs, so loss and tail are bit-identical, and rows then rank by `tunes_key` alone, the order pass 2 walks. For proposals and pins, which read no key, any completion at an equal loss and tail is as good.

## Rust solver: lasers and writes that change nothing (2026-12-26)

**Strongest laser** (`Contrib::lasers`).
- *Claim:* a box may hold each main's laser bonus as one range that two parts combine by the larger end, not the sum.
- *Proof:* `fold.rs` keeps one operation per laser key, the strongest. For non-negative bonuses keyed by the main they write, the kept bonus is therefore the maximum over the mounted lasers, or 0 with none. The maximum of two values lies between the maxima of their ranges' ends, and an empty slot is `(0, 0)`, so `plus` (maximum of the ends) and `hull` (either part) enclose it. The main is the plain integer sum plus this bonus. The box takes the tighter end of this and of the old rule, where any laser may count or not: the old one keeps a laser with its own penalty (+16 and −4 handling in one slot). A negative or fractional bonus, or an operation that also writes another read target, keeps the old rule: any laser may count or not.
- *Checklist:* inputs: a laser still marks its item as changing the main (`loss_free`), so cores and pins are unchanged. Representatives: plateau tests read `Contrib::main`. The joint kick terms add up over the parts, so there the old rule stays. Rounding: integers.

**Shared rail points** (`Contrib::main_sums`, `split_mains`; only under limits).
- *Claim:* a box may carry the ranges of the sums of its first three mains (each pair, and all three), and its bound may be the least over halves of a main's range, each cut to what those sums leave.
- *Proof:* every item's sum is the integer sum of its own plain mains, so `plus` and `hull` enclose a build's sum as they do one main; the kept laser bonuses are added at the end. A build in the box has integer mains, so it lies in one of the two halves, and each of its mains is its set's sum less the other mains, so cutting to that range keeps it. A half with an empty range, or that misses a limit, holds no build. Each part's bound holds for its builds, so the least over the parts holds for all.
- *Checklist:* inputs: integer Add writes only (others are refused). Zero weights, cache keys, representatives: untouched, pins keep their own exact loss. Ties: the tail is the least over the parts. Rounding: integers. *Evidence:* `rust_bounds.mjs --limit adsTime` fails with over 540 violations when each sum is taken one point low.

**Writes that change nothing.** Adding 0 to a fold sum, or multiplying a fold product by 1, returns the same float: sums start at +0. Such an item operation is left out of the bounds, so its item no longer counts as an input. The scorer still folds it.

**Decision order and proposals.** Any order is exact. A proposal is a real, scored build used only to prune, so stopping its tuning at the first tie cannot change a certificate: the leaf tunes the layout in full.

## Operations alternates (2026-12-22)

Operations returns Max and up to two alternates (`Stage::Top` in `search.rs`, `differ.rs`; the counting rules are in `tools/build_difference.mjs`). Order builds by `compare_rows`. Max `M` is the first; Alternate 1 `A` is the first that differs from `M` in at least 3 part families; Alternate 2 `C` is the first that differs so from both. One search proves all three.

**Distance.** A build's value in a family is the set of its counted labels, and `count` is the number of families whose sets differ. That is a Hamming distance, so the triangle inequality holds.

**Partial bound** (`Differ::most`).
- *Claim:* no completion of a node differs from a fixed build in more families than `most` says.
- *Proof:* a family that no undecided group can write has its final set already. Every other family counts as different. The unit test checks every completion of a small model.

**One row per set of counted parts** (`by_parts`).
- *Claim:* picking the three results from the best row per signature equals picking them from all rows seen.
- *Proof:* rows with one signature are equally far from every build, so each pick allows all or none of them, and the best one ranks first. Two of them can never both be results: they are 0 apart.

**Dead nodes and termination** (`top_alive`, `advance`).
- *Claim:* when no frontier or parked node is alive against the current picks, the picks are final.
- *Proof:* suppose the true `M` was never offered. The node holding it could still beat the current Max, so it is alive: a contradiction. So Max is `M`. The true `A` differs from `M` in 3 families, so `most` allows it, and it ranks at or before the current Alternate 1, so its node is alive unless it was offered. The same holds for `C` once `M` and `A` are fixed.
- A dead node can come back to life: a new Max or Alternate 1 with other parts allows other builds. Dead nodes are therefore parked, not dropped, and tested again when the frontier is empty.

**Parking overflow** (`Shared::walk`). Past `park_cap` dead nodes are lost, so the search walks again from the root.
- *Claim:* a whole walk during which the counted parts of Max and Alternate 1 never changed is final, lost nodes included.
- *Proof:* with those parts fixed, the three `reach` tests are fixed and each pick only improves, so a node that was dead at any moment of the walk is dead at its end. Any change clears `walk`, also one that is later undone: nodes lost in between were tested against other parts (unit test `a_walk_ends_when_max_changes_parts_and_back`).

**Horizon.** Nodes above the horizon are dropped for good.
- *Claim:* if three offered rows differ pairwise in at least 5 families, no result ranks after the worst of them.
- *Proof:* a build within 2 families of two of the rows would put them at most 4 apart, so each build is within 2 families of at most one row. `M` and `A` together rule out at most two of the three, and the third is allowed as Alternate 2. So `C`, and with it `A` and `M`, is no worse. The test is strict (`loss > horizon` drops), so ties survive.

**Pin cutoff** (`loss_cutoff`). The largest loss among the results the node can still reach; none while a reachable result is missing. A larger loss beats no reachable result, so the node is dead whatever the exact loss is. A cached `Above(c)` is reused only when `c` is at least the current cutoff, as in the other phases.

**Interruption** (`top_state`). Max is proven when no open or parked node could beat it: that test only tightens, so overflow does not matter. An alternate is proven only if every better result is and no node was lost.

**Equal parts.**
- Parts with the same effects, tuning, sockets and price share one label (`nameOf`), so an equal copy under another id never counts as a difference.
- The patch rules choose slots by effect, and some counted parts have only patch effects (AKM grip bases, bipod, stock pad). With alternates on, `patch_groups` leaves out every slot with a counted choice, and `redundant` twins must have the same family and label. So symmetry and packages only ever merge or drop a build in favour of one with the same signature that ranks no worse: the kept build takes any result the dropped one could. Before this, an AKM case certified a wrong alternate (review, 2026-12-22; now an oracle fixture).

**Checklist:** ties: strict tests only, as for Max. Cache: pins hold exact losses or `Above(c)`, unchanged. Decision order: counted groups first, which any exact search allows. Rounding: `most` is integer. Scope: Operations only, off under `max_only`. Checked against brute force for recoil and Custom, with one and all threads and with `--park-cap 1`.

## Quick build (2026-12-26)

`quick_search` (`main.rs`) returns a build at pace v that meets every limit and the recoil cap, and proves that none fits below v / precision. It then looks for less recoil at that pace; that part is not claimed.

- **Recoil cap.** `recoil_max` drops a box when the loss's lower bound exceeds the cap, and `Bounder::exact` drops a build whose loss does. Every build in the box has at least that loss, so no fitting build is lost.
- **Nothing faster.** Fitting builds under pace limit t are a subset of those under any t' > t. So one finished search with no build at `none_below` proves every lower limit empty. The result is certified only when v ≤ `none_below` × precision.
- **Shared tables.** Steps differ only in one limit's value. It is read by `stat_bounds` and `Limits::meets` alone, never while the `Bounder`'s tables, the decision order, symmetry or packages are built (those read which stats are limited, not how tightly), so one `Bounder` serves every step (`Evaluator::set_limit`). No pin or incumbent carries over from step to step.
- **First build.** A step that stops at its first build proves nothing and only lowers v.
- **Continued steps** (`Saved::tighter`). The limit only falls, so the next step takes over the open nodes instead of starting at the root. Under `Options::first` a node is closed only when no completion meets the limits and the cap, or none differs enough from the earlier builds; both stay true under a tighter limit. The found row closes nothing: workers do not see it as an incumbent, and its own layout stays open, as another tuning of it may still fit. Only the decided parts are kept; every bound and pin is computed again under the new limit. So a finished step still covers every build.
- **Steps.** Every step tests v / precision itself: proving that empty is all the result promises. The comparison allows a relative 1e-12 for the division, or a step could repeat for ever.
- **Local step** (`search.rs` `quicken`). Between proofs, a found build is taken faster by retuning it and by swapping one slot at a time. It only lowers v: each build is legal, within budget, far enough from the earlier builds, and scored exactly by `best_tuning` under the same limits and cap. Its tuning budget can miss a faster build but proves nothing, and `none_below` moves only on a finished search.

- **Alternates** (`quick_alternates_search`). `Options::apart` keeps only builds that differ in at least 3 part families from each given build. A node is dropped when `Differ::most`, an upper bound over its completions and exact on a full build, is below 3 for one of them; every offered row is counted again. Symmetry, packages and decision order are built as for the [plain alternates](#operations-alternates-2026-12-22), so merged builds count alike. The first step's finished search gives the least loss of the allowed builds, which fixes the cap; the steps above then apply within the same set. That first step has no pace limit, no default sway limits and no cap, so it runs on a `Bounder` of its own built without them; the user's own limits and every floor stay. The decision order, symmetry and packages were built with the limits: the order never affects a proof, and merging decided with more limits only merges less. An alternate is certified only when both searches finished and every better result is certified.

`tests/quick_build.mjs` checks the claim with plain solves that use neither the cap nor the steps, and AKM's first alternate against the plain alternates search.

## Rust solver: slider ends and the recoil cap (2026-12-26)

**Slider ends** (`tune.rs` `restrict`; replaces the test of every position in [limit-restricted hulls](#rust-solver-stat-limits-gun-stability-bound-quantized-prices-and-symmetry)).
- *Claim:* a control's narrowed hull may be the hull of the run between its first and last position not refuted, with the positions inside left untested.
- *Proof:* only refuted positions are cut: each fails the box test itself, or lies in a block whose hull fails it, and a build at that position lies in that box. The run therefore holds every admissible position, so its hull contains the old one, and the bounds computed with it hold. An empty run means no admissible position. Runs carry over between passes because a later pass tests a smaller box. Where a position between two admissible ones is refuted, the hull may be wider than before: looser, never unsound.
- *Checklist:* inputs, zero weights, cache keys, representatives and ties are untouched: only which positions are tested changed. Rounding: the same box test. *Evidence:* node counts on M4A1, CI-19 and QCQ171 proofs are the same as with every position tested.

**Recoil cap in `restrict`.**
- *Claim:* under a recoil cap a slider position may be cut when its box's loss bound exceeds the cap, and sliders that only write loss inputs may be narrowed too.
- *Proof:* the box holds every build at that position (above), and `bound_until` returns None only when no build in it meets the limits and the cap. The target of minus infinity only stops its refinement early, which leaves a lower, still valid bound.

**Recoil cap as a cutoff** (`View::recoil_max`).
- *Claim:* with a recoil cap, no tuning above it needs exploring, and a node whose loss bound is above it holds no row.
- *Proof:* `Bounder::exact` refuses every build whose loss exceeds the cap, so none can be offered. A pin cut off there returns `Above(cap)`, which holds for its core, and the node is then dropped by the same test. Custom lists have no cap.

**Handling and price in a full tuning** (`TuneStats::beat`, `View::could_beat`).
- *Claim:* in a search for Max alone, a box of tunings, or a node, may be dropped when its bounds rank after a known row by loss, then tail, then price.
- *Proof:* `compare_rows` ranks by exactly that. With loss bound l and tail bound t, every row in the box has a loss above l, or loss l and a tail of at least t; if (l, t) ranks after the row's (loss, tail), so does every such row. On a full tie the build's price, or a node's `cost_lb`, decides; equal prices stay, as the build's text breaks that tie. Min and Balanced need the best row at each price, so `beat` is set only with `max_only`. A node dropped this way is still parked for them, as before. Pinned tunings, which list every tie, do not use it.

**Parts that write nothing** (`Contrib::plus`, `hull`): a field with no terms is exactly 0 or 1, so the other side's enclosure stands without rounding outward again.

**One set of tables** (`Bounder::reorder`): contributions, prices, tables and activation variables do not depend on the decision order; only the slots name decisions, and they follow `Legality::reorder`.

## Rust solver: priced trade-offs (2026-12-27)

`Priced::refutes` (`priced.rs`) drops a partial build when its stat limits, the recoil cap and the price together leave no completion. It runs before a node is expanded and before a core is tuned (`Worker::limits_refute`). It replaces the slider check of 2026-12-26 (`tune::refuted`).

- *Claim:* a node dropped this way has no completion that `Bounder::exact` accepts.
- *Form of a limit:* each limited value is compiled to a sum of positive products of scored values (`Ctx::poly`, `Ctx::loss`); a part that does not compile is replaced by its box end on the safe side, or its limit is left out. A kept build has `f = ln(sum / limit) ≤ 0`. In the logs of the scored values `f` is a log of a sum of exponentials, so it is convex.
- *Logs that are linear in parts:* a scored value is `(1 + ΣA)·ΠC·curves`. `ln C` adds up over parts. `ln(1 + ΣA)` is concave: where it raises `f` its chord over the box's range is below it, where it lowers `f` its tangent is above it, so both put `f` lower. A value that enters `f` with both signs makes the test not apply.
- *Flat forms:* on wide sliders the chord is loose, so two more forms are used per limit. For factors in `[lo, hi]`, `(x − lo)(y − lo) ≥ 0` and `(x − hi)(y − hi) ≥ 0` give planes below `x·y`; with more than two wide factors only the low corner is used. The pattern's plane is cut at 0 before it is squared, which keeps it convex and below the pattern.
- *Patterns without a chart* (AS Val, 2026-12-28): the score is `hypot(H, V)`, so its square is `H² + V²`, two products like the shake's. No chart point is rounded, so there is no allowance; `hypot` is within 6 ulps, far below `MARGIN`.
- *Splitting:* for weights `w ≥ 0`, `Σ w·f` of a kept build is at most 0, and so is the sum of the tangents at any point. That sum is linear in the parts' own numbers, so its least value is found part by part and slider by slider. Main attributes read through curves use, per main, the least gap between the priced curves and one line; the line's slope is priced on the parts. The price limit is one more `f`. If the least total is above `MARGIN`, no completion is kept. Legality rules between slots are left out, which only adds builds.
- *Any point and any weights are valid.* The first point (`Priced::warm`: where the last test ended), the rounds, the mixing steps and the weights' sharpness only decide how strong the bound gets, never whether it holds.
- *Rounding:* the scorer rounds chart points to 5 decimals, one for sideways and two for vertical. So its pattern `P` is at least the linear one `L` minus `e = 0.5e-5·(W·m_h + 2·m_v)`, and `w·P² + rest ≤ 1` gives `w·L² + rest ≤ (1 + √w·e)²`; the cap is widened by that factor. A fixed margin of 1e-4 in its place dropped tied best builds at low recoil (MP5 at 4.0). `MARGIN` (1e-6) then covers float steps only; the coarsest, `Fround`, is 6e-8.
- *Checklist:* **Inputs read:** the schedule, profile and mains are the box's, as in the node bound. **Zero weights:** the term is skipped. **Cache:** none across nodes. A core whose tuning is skipped is not recorded, as after a stop. **Representative:** none. **Ties and incumbents:** none are read, so a dropped node is dead in every later phase and under any tighter limit (`Saved::tighter`). **Scope:** only under a limit, a floor or a cap (`Limits::any`), on unpinned nodes. Custom goals use their limits only.
- *Evidence:* `--check-bound` holds each sampled build, and its layout's best tuning, to its own loss and stats, on a random prefix and whole. 69 of 69 weapons pass at 200 samples; without the rounding allowance 53 fail.

**Ruled-out choices** (`Node::ban`, 2026-12-27). At each price set, `refutes` also holds one choice of an open slot and drops it from the whole branch when the total is above `MARGIN`.
- *Claim:* no completion of the node that `Bounder::exact` accepts makes a banned choice.
- *Proof:* the least total is a sum over slots of each slot's cheapest option. A completion with choice `c` pays at least `c`'s total in that slot instead, so the bound rises by the difference. Above `MARGIN` it fails like a dropped node. If `c` sits under a host that is still open, the completion also pays for that host, which costs at least the host slot's cheapest option.
- *Empty slots:* an empty slot pays 0, or its stock part's total if it has one. While its host is open, the slot may be missing altogether, so it is then taken at its cheapest and never banned (`Slot::sure`). Without this rule M4A1 lost its Quick build.
- *Several hosts:* a choice offered under more than one host is banned only when every copy is ruled out at the same price set.
- *Passing down:* a node's completions include its children's, so bans hold below it. Limits only tighten within a search. A saved node is resumed without its bans.
- *Checklist:* as above. No row or cutoff is read, so a ban holds in every later phase. Symmetry and packages: a ban says that no accepted build has the choice, whichever twin stands for it.
- *Evidence:* `--check-bound` tests every prefix of each sampled build: no choice of the build itself may be banned. Without the empty-slot rule it fails on M249 and SG552 at 200 samples.

## Rust solver: All-Round trades (2026-12-28)

`trade_search` (`main.rs`) finds the least goal `g = √loss · pace`. Its searches share the best goal so far through `Evaluator::best_so_far`. Everything here runs only in a trade; plain and Quick searches do not use it unless named.

**Goal cutoff.** A search drops what cannot reach `goal() = stored / precision`.
- *Claim:* a search that ends without a build proves that no build within the limits has `g` below `goal()`.
- *Proof:* every build's loss is at least `loss_floor` (the foot, from a search of recoil alone), so a build under the goal has `pace < goal / √foot`. In `Priced::refutes` the goal is one more limit, `½·ln loss + ln pace − ln goal ≤ 0`, a sum of two convex forms. Its flat forms use the chord of `ln` on `[least, 1]`, which is below `ln` there. `least` is a lower end of the pace's share of its limit.
- *Pace floor (`least_term`):* some stats give no range as a whole (barrel 13020000512 on the G3 and PTR-32: one over a speed whose range reaches 0). Then the floor is the sum over the compiled terms, each factor at its least, or its greatest under a negative power. The terms are already a lower bound of the pace. Without a floor the forms were left out and two kits stayed open at 60 s; with it they close in 2 s.

**Whole parts within the budget** (`Priced::whole`, 2026-12-28; when at most 100 price levels are left, as in Detonation). A price per point lets a mix buy shares of parts, so it lands on the budget exactly where no build does.
- *Claim:* for any weights, no completion within the budget has a priced total below the table's.
- *Proof:* the priced total is a sum of one number per chosen part. Every price is a whole multiple of `step`, their greatest common divisor, so a completion spends a whole number of steps, and at most `floor(left / step)`. The tables hold, per host's group and number of steps, the least sum over all choices that spend no more: a slot takes the least over its parts, a part adds its own value and its children's table, and slots join by the least sum over every split. By induction from the deepest host up, that is at most every completion's total. The budget then holds for each choice, so its own inequality is dropped.
- *Bans:* the same total with one choice held, from the table of everything else. Above 0, no completion has it.
- *Checks:* `rust_bounds.mjs --mode bd` gives each sampled build no more to spend than it costs. A copy that is one step short fails with 237 to 427 violations on three guns.

**The same with many prices** (`ROUGH_LEVELS`, 2027-01-02; over 100 price levels left, as in Operations). The money left is cut into 24 levels, and each part's price is rounded down to them.
- *Claim:* the tables still admit every completion within the budget.
- *Proof:* a completion's prices add up to at most the money left, so its rounded-down levels add up to at most 24. The 1e-9 taken off before rounding only lowers them. A part's value still holds its true price, and the budget's own inequality stays with its weight, so the total is at least the one without tables.
- *Checks:* `rust_bounds.mjs` in Operations gives each sampled build no more to spend than it costs. A copy that rounds up fails with 260 to 369 violations on five guns.

**Cutting slider ranges** (`Priced::split`, 2026-12-28; before a trade's core is tuned again, and since 2027-01-02 before one is in the search for the cheapest build). The mix can hold one slider at two positions at once. The range is cut there and each part is tested alone.
- *Claim:* true means no tuning of the core is within the cap, the limits and the goal. For the cheapest build the cap is the score it must reach, and there is no goal.
- *Proof:* the two parts of a cut hold every position of the slider's grid between them, so every tuning lies in some part. A part's box adds the hull of the positions left (`held`), and its prices use only those, so `refutes` is sound for the tunings in it. True needs every part refuted; running out of tests or time gives no answer.
- *Checks:* `--check-bound` cuts every sampled build under its own values as limits; one part must survive. A copy that loses one position per cut fails on two of three guns.

**Laser points.** Lasers do not add up: the strongest counts (`Priced::lasers`).
- With a price that wants more of a main, each open laser is credited with its points over the one sure to be mounted. The sum is at least the strongest's, so the total is only lower.
- With a price that wants less, only the sure laser counts, which every completion has at least.

**Curve ends.** `Hull::flat` and `CORNER` change only which slope is tried. The charge is still the least gap between the priced curves and that line, so any slope is valid.

**Slider pieces.** When the mix breaks a limit by more than `GAP`, the node is cut in two at one Mult_A sum. Every completion's sum lies in one of the halves, so the node is refuted once every piece is. Bans found in the first piece, which is the whole node, hold for the node; those found in a later piece hold for that piece only.

**Required slots.** A slot is required when legality has no completion with it empty (`may_be_empty`: `possible_after` with choice 0, on fewer rows. An empty slot only lowers the upper ends of its choices, so only a row whose upper end falls with them, or whose lower end rises, can break; `row_empties` lists the slots per row, and a debug build compares both tests). It then pays its cheapest choice, not 0. A node is refuted when every choice of a required slot is banned.
- *Ban rule:* a choice is compared with the slot's cheapest option, and "empty at 0" counts as an option only if the slot may be empty. A version that kept the 0 for required slots banned valid parts and certified an M1014 at 442.5 where 432.8 exists. `rust_bounds.mjs --weapon 18030000001 --limit aimPace=100% --samples 400` fails on that version.

**Classes of cores (`Bounder::alike`).** Cores whose parts write the same numbers tune to the same losses up to the order of float sums. They share verdicts, only when the precision is above 1. The reported bound is multiplied by `1 − 1e-12`, which covers the rounding.

**No claim from finding builds.** A tuning that runs out of budget offers its best row by its own slider positions (`TuneStats::own_tie`), scored exactly. `leap`, `improve`, `lean` and `polish` only offer builds, and each is scored exactly. A round that finds nothing proves nothing.

**Tie-break.** With best trade `T` (proven to 1%) and slack `s = 1.03 / 1.01`, it asks for a build with 1% less felt recoil than the last one found, until there is none. Each cap either holds a build with `g ≤ s·T`, or a search with precision 1.002 proves there is none below `s·T / 1.002`.
- *Claim when `steadiest` is true:* no build whose felt recoil is over 1% lower trades within the slack less 0.2%, unless the build is already at the floor (28% of a stock AKM, 44% of own stock).
- Each question runs until it is answered or the time is up; which caps are tried never changes what is claimed.

**One tree** (`search::Tree`, `trade_search`, 2026-12-28). A trade asks many questions "is there a build with recoil within cap `c` and goal below cutoff `k`?". All of them share one list of branches. A branch is a decided prefix, less the choices of its next slot that other branches hold (`Node::elsewhere`). It is open, or closed under the question `(c, k)` that closed it.
- *Invariant:* (1) every build that legality, budget and symmetry leave lies below some branch; (2) a branch closed under `(c, k)` holds no build with recoil within `c` and goal below `k`.
- *Claim:* when a question `(c', k')` ends with no open branch, no such build exists.
- *Proof:* a branch closed under `c ≥ c'` and `k ≥ k'` is skipped, by (2). Every other branch is worked on until it is split into children or closed. A split keeps (1): each child is kept, or is ruled out for every question (illegal, over budget, a twin that symmetry drops), or is recorded as closed under `(c', k')`. A question that ends at its first build closes nothing because of it: `offer` leaves the goal alone under `Options::first`, and unfinished branches stay open.
- *Any order of goals:* a bold question may come before a looser one, and may stop after some nodes. (2) names the question that closed each branch, so the looser one opens again what it needs, and a stopped one claims nothing.
- *What closes a branch for one question only:* the priced bound, a ban, an infeasible node bound, a loss above the cap, a tuning without a result, a verdict shared by a class of cores. Each is recorded: in `Worker::expand` and `composite` (a child that `bound_after` drops for anything but legality), `children`, `process`, `evaluate_leaf` and `park`.
- *What an open branch may keep:* its bounds and bans, when the new question is tighter in both. An exact loss is then only a bound, as the best tuning may no longer fit. Otherwise it keeps its prefix alone. Tuning results (`PinCache`) are never passed on.
- *Not recorded:* a search for the best build, whose goal falls as it goes. A search at precision 1 starts from the root, as the others may close a tie by the rounding of a float sum (`Bounder::alike`).
- *Order:* the branch with the most room first (`Priced::room`), reopened ones last. A core like one that ran out of tuning budget waits with it. Speed only.
- *Check:* `ACCEL_CHECK_TREE=1` asks every question the tree proves empty again from the root. It catches a copy that skips closed branches under any question, and one that does not record the choices a question closes.

**All-Round by price** (`trade_tiers`, Detonation, 2026-12-28). Every price is a whole multiple of `step`, so prices are counted in levels; without exact levels it claims nothing.
- *Min, claim:* no build within the limits and Min's own speed limit (`quick.tiers`) is cheaper. If Max breaks that limit, a search with Max's money comes first; if it ends empty there is no Min, so no line and no Balanced. *Proof:* a search for any build with the money for one level less ends empty. Less money allows fewer builds, so halving the price range is sound.
- *Balanced:* the line runs from the best trade at Min's price within Min's limits to the best at Max's. A build's merit is how far its goal lies below the line at its price; only a merit above 0 counts.
- *Claim:* no build priced between Min and Max has more merit than the one found, even with a goal 3% (`TIER_PRECISION`) worse than its own.
- *Proof:* with best merit `m` so far, a build at price `c` needs a goal below `w(c) = (line(c) - m) / 1.03`. One search asks this for every price at once (`BestSoFar::line`, 2026-12-29). In `Priced::refutes` the trade's inequality becomes `½·ln loss + ln pace − ln w(c) ≤ 0`. `w` is a constant up to the first price and falls by a line after it, so it is concave, and `−ln w` is convex: its tangent at any price is a lower bound like the others, with the price as one more linear coordinate. Below 1% of the goal it goes on along its own tangent, which is still convex. `Priced::whole` adds the same price per point to each part. Every other test reads `w` at the first price, its greatest value.
- *One tree:* the line stays and only `m` rises, so `w` falls at every price. A branch closed under one `m` stays closed under a greater one, as with any goal.
- *What Max hands on (2026-12-30):* Min and Balanced have less money, and Min a tighter pace limit, so each allows a subset of Max's builds. What is proven of all of Max's holds for them: no build has less recoil than `foot`, and none a goal below Max's `below`. A build found earlier (`seen`) is a first build only if it is within the price and the pace limit; the other limits are the same. It only changes the time.
- *The proof for every price handed on (`known`, 2026-12-30):* when a later build replaces the first one, the final search needs no proof of its own. At the found build's price `p` with merit `m`, its goal is `line(p) - m`. The search proved that no build at a price `c` has a goal below `(line(c) - m) / 1.03`; the line falls, so for `c <= p` that is at least `(line(p) - m) / 1.03`. Below the first price the search asks for the first price's goal, which is higher still. So no build for at most `p` is more than 3% better, and `below` is that number. Where the preset asks for a finer trade, `best` goes on from there.
- *Max's proof handed on (`known`):* the first build's trade is proven for at least the money it is asked again with, and it costs no more, so the proof holds and only the tie-break is searched.
- *Free choices:* the first build changes only the time. The foot from Max's price holds for less money.
- *The build shown* is what the preset picks with that price as its budget: within 3% of the best trade there, then the steadiest. If time runs out it is the best trade found there, and the tie-break is reported open.
- *Check:* `native_oracle.mjs --trade` compares both with brute force on the Detonation fixtures; a copy whose line falls 1.5 times as fast fails there. On 50 guns no build found by the older method (one search per span of prices) breaks this one's claims, or the other way round.

### Auto budget (2027-01-02)

Operations without a price cap (`quick.cheapest` in `trade.rs`, `nearly` in `solve.rs`): Max is the cheapest build nearly as good as the best, then Min and Balanced below it.
- *A falling price limit (`Request::cheapest`, `Bounder::spend`):* one search finds the cheapest build that meets a goal. Each build found at price `p` lowers the limit to `p - 1`; prices are whole numbers, so that is "cheaper than `p`". *Proof:* the limit only falls and the goal stays. A branch is closed because no completion meets the goal within the limit of that moment; a lower limit allows fewer builds, so it stays closed. When the search ends, no build meets the goal for less than the last one found. Workers share the limit, and an old value is only higher, so it closes less. An offered build that misses the goal is refused and does not lower it.
- *Rounded prices:* with more than 256 price levels the tables round a part's price down and the money left is counted in whole levels, so a bound never counts a build as dearer than it is. Whole builds and branch prices use the true price. So no build is lost; a coarse table only closes less. Min's price is found this way too; only where levels are exact, as in Detonation, is the price range still halved (fewer nodes).
- *All-Round's Max, claim:* its trade is at most 3% worse than the best, and no cheaper build comes within 1.7%. *Proof:* the best build is proven to 1% (`TRADE_PRECISION`), and the limit is 1.03 / 1.01 times its goal. The price search compares goals to `STEADY_PRECISION` (0.2%), so a cheaper build has a goal above 1.03 / 1.01 / 1.002 = 1.0177 times the best one found, which is no better than the best there is. Max is then the best trade at that price, to 1%.
- *All-Round's Min and Balanced:* as under "All-Round by price", with the line ending at this Max's price and its own trade. The claims there do not ask where the line ends. `foot` and `none` come from a search with more money, so they hold.
- *Low Recoil and Custom, claim:* exact. The first search proves the best loss `L`; Max is the cheapest build with a loss of at most `ratio * L + plus` (`Goal::Cheapest`), Min the cheapest with 60% of Max's improvement, Balanced the furthest above the line. Min scores less than Max, so Max itself meets Min's goal and its price is a valid limit; Balanced costs less than Max by definition. Low Recoil's `L` is proven without the sway limits, which are then raised to that build's own sway, so that build meets them.
- *Check:* `native_oracle.mjs`, with and without `--trade`, compares all three with brute force on every priced fixture. A copy whose limit falls 1,000 too far fails `--trade`; Low Recoil and Custom do not use the falling limit.

### All-Round alternates (2026-12-29)

One solver call (`quick.apart`, `trade_alternates`) finds Max, then each alternate with a `trade_search` that has `Options::apart`: only the builds that differ from each better result in at least 3 part families are allowed.
- *Claim:* the certificate reads as Max's, over the allowed builds: none within the limits has a goal more than 3% better.
- *Proof:* the set of allowed builds is fixed before the search, so every argument above holds with "build" read as "allowed build". Bounds, priced tests, slider cuts and class verdicts are over all completions, so also over the allowed ones. A node is dropped when `Differ::most`, an upper bound, is below 3 for one of the given builds.
- *Rows:* `offer` counts each row again. `leap` hands its build back without `offer`, so `Finder::better` tests `reaches`, which is exact on a full build. Without that test it returned builds one part away from Max.
- *What a search hands on (`Carry`):* Max may be any build, Alternate 1 any that differs enough from Max, Alternate 2 any of those that also differs enough from Alternate 1. Each set holds the next, so what is proven of all builds in one holds in the next: no build has less recoil than `foot`, and none a goal below `none`. The parts dominance leaves out of Max's search change neither: each has a stand-in at least as good on recoil and pace.
- *Builds handed on (`seen`):* a build found earlier is a first build only if `Apart::takes` counts it far enough from every better result. It is legal and within the same limits, and it only changes the time.
- *One tree for both alternates:* they have the same decisions, limits and tables, and a branch closed for Alternate 1 under a question holds no build of the smaller set either. So (1) and (2) of "One tree" stay true, and so do the bans an open branch keeps. Max's tree is not passed on: its search decides other slots in another order.
- *No first build seen:* the goals climb from `none`. Every goal within the limits is below `ceiling`, so an empty answer there proves that no build differs enough.
- *Reductions:* with `apart`, symmetry, packages and dominated choices only merge builds that count alike, as for the [plain alternates](#operations-alternates-2026-12-22). Max is searched without it, exactly as before.
- *Given builds:* a counted part this search left out would be miscounted, so `known_signature` refuses it. It cannot happen: what is dominated among parts that count alike is dominated without that condition too, so Max never holds it.
- *Forced differences (`Apart::bans`):* a choice of an undecided slot is banned when `most`, with that choice made, is below 3. *Proof:* `most` bounds every completion with the choice, so no allowed build under the node has it. The priced bound then prices the rest without the part.
- *Labels:* an alternate is certified only when every better result is. A missing one is proven when the search ends empty at a pace every build beats.

`native_oracle.mjs --trade` compares both alternates, and the proofs that there is none, with brute force. `random_trades.mjs` and `tests/all_round.mjs` find them again with plain searches that may not use Max's parts in three families.

**Evidence** (from just before the last change, which only took a shortcut out of plain searches): `native_oracle.mjs --trade` against brute force on every fixture; random parts, budgets and caps on real guns against the solver of 3c9ab84: 121 agree, none wrong, 47 of them on conversion kits; `rust_bounds` 69 of 69 weapons with a pace limit; five weapons with a raised target.

## Rust solver: dominated choices (2026-12-29)

`dominance.rs`: a choice `c` of a slot is forbidden before the search is built when another choice `w` of that slot, or leaving it empty, makes it needless.

**Claim.** Every legal build with `c` has a build with `w` in its place that is legal, and that `compare_rows` ranks strictly before it. So no row that any search returns as the best holds `c`.

**Conditions.**
- **Price:** `w` is cheaper, or as cheap with a smaller quoted id. The empty slot must be strictly cheaper, so in Warfare, where all parts are free, it replaces nothing.
- **Numbers:** `w` covers `c`: on each number of its `Contrib` it is equal or lies on the good side (below), and its sliders match `c`'s one by one, position by position, under the same test. The empty slot covers with zeros and needs `c` to have no slider and no slots of its own.
- **The rest:** equal ammo flag and reference writes; neither part has an override, is required by one, is unmodeled, writes the firing schedule, or is named in the fire control, kick or baseline data.
- **Legality:** exchanging `c` and `w` is an automorphism of the Boolean network and the rows, without the budget row (`symmetry::item_swap`, as for patch packages): the build with `w` is legal, and costs no more. For the empty slot (`removable`): no other part's place reads the purchase; every row that reads it is `<=`, with coefficients of at least 0 on what turns off and nothing that a `not` could turn on.
- **Alternates:** the two count alike (family and label), and the empty slot replaces nothing.

**Good sides.** The pattern, shake and kick factors, ADS and sprint-to-fire time: lower, since every loss and tie-break term is a sum of products of them with factors of at least 0. A stat limit's side follows from its expression (`moves`: sums and products of values of at least 0 keep the side, a divisor flips it, rounding keeps it). A number that two readers want on different sides, or that sits in an expression without a known side, must be equal, and so must the firing-animation row. Main stats use the declared directions of the patch packages. Custom goals: every scored number must be equal.

**Floats.** Each native fold is a chain of additions or products of factors of at least 0, and each such float step is monotone in each operand. The two builds fold the same chain but for the one slot, so an operand on the good side gives a result on the good side, or equal. No part of the 69 guns writes a scored number twice (checked 2026-12-29).

**Together with the other reductions.** Symmetry classes, patch packages and this rule each replace a build by one that is strictly preferred in the same total order. Builds are finite, so from any build a chain of replacements ends at one that no rule drops.

**Evidence.**
- **Sampling:** `--check-bound` puts dominated choices into random legal builds and compares both layouts' best tunings. Every gun in Operations (with an ADS limit, and with an aim-pace limit), Detonation and Warfare: 0 violations. `--raise dominance:1` takes every part for as good as any other: 118 violations on 60 M4A1 builds.
- **Certificates against the solver before it:** 692 `diff_rust` cases (all guns in all modes, other weights, ADS limits, the Custom grid, Quick): 0 different, 0 lost, 25 newly proven. `random_trades`: 0 wrong.

**A fault found on the way.** `item_swap` looked for a row named `attachment_budget`, but the export numbers its rows (`attachment_budget_3415`). The exemption never applied, so patches of different prices were not exchanged in the node cut either: a lost speed-up, never a wrong result.

## Rust solver: impossible choices leave the problem (2026-12-29)

`Legality::settle` (`legal.rs`), before the first bounds are built and again after the dominated choices go.
- *Claim:* a choice it takes out is in no legal build, and a row it takes out holds in every build left.
- *Proof:* `possible()` false means that some row fails for every completion. A choice goes when it alone, with the slots that have one choice left set to it, is not possible; those slots hold that choice in every legal build, by induction over the rounds. A row goes when its least and greatest sums over all assignments left both satisfy it, with no slot set.
- *Filled slots (`Group::filled`):* "none" is not possible there. Such a slot is decided first. Before, only a lock on the weapon's own slots was seen, not one on a slot that a part carries.
- *Other reductions:* symmetry compares the slots' remaining choices, so two slots are swapped only when the same ones are left.

## Rust solver: tight limits and price shaving (2026-12-23)

**Goal floor** (`Bounder::goal_core`, `tune::goal_floor`; Custom lists without a recoil entry, under stat limits).
- *Claim:* when no open choice can write an input of the first entry, no completion has a lower loss than the decided parts' best tuning with the limits ignored, nor, at that loss, a lower first key.
- *Proof:* `node_goal_free` is `node_loss_free` without the limit inputs, and a slot counts as decided only when every other listed part is goal-free or exactly one part is definitely mounted. So each completion's first entry equals the decided parts' at the same loss controls, and ignoring the limits only adds tunings. The walk skips a box whose bound is at least the best loss; that loses no lower loss.
- *First key:* scaling a value to a loss can round neighbouring keys together, so the least loss alone does not fix the key. `least_key` tells whether another key shares the loss (the scaling is monotone, so stepping down once is enough to know); if so, every tuning tied on the loss is walked for the least key. Pins take the least key over their recorded ties, which are all of them unless the record overflowed (then no key is claimed). Taking the smallest key that could share the loss is sound too, but it kept exact ties alive at any price: five certificates lost in the gate (lowest fire rate). Unit test `least_key_shares_the_loss`.
- *Checklist:* inputs: `core_loss_targets`, mains feeding them, schedule writers when read, reference writers. Cache: per worker, keyed by the core's items. Unscorable or over `GOAL_BUDGET`: no claim. Rounding: exact scores, no widening. Zero weights: not applicable to Custom.

**Early stop in split trades** (`bound_until`, `loss_deep`).
- *Claim:* halving may stop at any point, in particular once the least slice bound exceeds a target, and may use any number of halvings.
- *Proof:* the slices always cover `y1`'s range, so their least bound holds after every step. A bound cut off early exceeds the target, which is all the caller tests. A dead node keeps this looser but valid bound when it is parked.

**Deferred pins** keep `root_loss`, the finer bound of the whole tuning, capped by the off-plateau bound as `Above` is. The best tuning reached before the budget ran out is proposed: a real build, scored exactly, so it only prunes sooner.

**Tail tuning for Custom leaves.** `tail_tuning` takes over at the loss controls instead of after the limit controls. It already tests limits in every bound and exact score.

**Balanced price shaving** (`View::dearest`, `node_with`).
- *Claim:* let a node's loss bound for an open spend of at most `r` levels be `L`. A completion that spends a level whose merit at loss `L` is below the best Balanced merit, or whose price is outside (Min, Max), cannot be Balanced. Dropping the levels above the highest one left, and bounding again at that spend, loses no Balanced build.
- *Proof:* a completion at level `c` ≤ `r` has a loss of at least `L`, and a price of at least `selected + c·step`. The merit falls with loss and price, in floating point too, so its merit is at most the tested one. The table cell of a level hulls every completion at or below it, so the next bound covers all that are left. Each round repeats the argument.
- *Checklist:* ties: the test is strict (equal merit stays). Quantized levels: a level at or below Min's price stays and is priced at Min. Scope: Balanced, the last phase, so no later phase reads the narrowed node. Pinned nodes keep their exact loss.

**Stat rows a box can select** (`BExpr::Row`; stats read through a part-selected row, now firing kick).
- *Claim:* a `row_read` is bounded by the values of the rows whose id lies in the box's range for the row target, together with the own row's value; by one part row's value alone when the range is that single id.
- *Proof:* the target's box encloses the id each build resolves (`fold_box` from the own id, as `State::value` does). A carried id reads its row, any other id the own row (`stats.rs`), and both are in the hull. A NaN end excludes no row.
- *Checklist:* inputs: the row target is already an input of every expression that reads a row (`value_targets`), so the cores are unchanged. Only weapons with an own row carry part rows (since 2026-12-23, `tools/client_packs.py`), so the own row is always in the hull.

## Rust solver: steeper kick term (2026-12-24)

*The steeper term was removed on 2026-12-26. The plain term `k/ref` is monotone too, so the claim still holds.*

- *Claim:* `perceived_sum` at a lower bound of the kick is still a lower bound of the sum ([score](recoil_generator.md#steeper-kick-above-05-2026-12-24)).
- *Proof:* with `k = K²` in units squared, the term is `k/ref` up to the knee and `(k/ref)·√(k/knee)` above it. Each float operation (the square root is correctly rounded) is monotone in `k ≥ 0`, and above the knee the root is at least 1, so the term never falls as the kick rises.
- *Checklist:* inputs, cache keys, representatives, ties and rounding are unchanged: only the function applied to the kick changed, and the solver bounds the kick itself as before. Zero weights: the term is still skipped.

## Rust solver: sudden drops (2026-12-28)

The chart pattern gains `8·(D·max(0, V)·m_v)` ([score](recoil_generator.md#sudden-drops-2026-12-28)), D a constant of the profile. Both pattern bounds add the same rounded products at the box's least V. Each is monotone in V, so the sum stays a lower bound; the outward version rounds its sums down. The priced bound reads the pattern bound at (H, 0) and (0, V): the new term is linear in V and 0 at V = 0, so the split stays exact.

## Rust solver: steady kick as climb (2026-12-30)

The chart pattern gains `g_V·(19·k·s)` ([score](recoil_generator.md#steady-kick-as-climb-2026-12-30)): `s` the spring-kick multiplier, `g_V` the product of the two vertical gun-kick gains, `k ≥ 0` the coefficient of the build's firing-animation row.

- *Claim:* a box's old pattern bound plus the least of this term over its rows, clamped at 0 from below, is a lower bound of the new pattern.
- *Proof:* the term reads neither H nor V, so the two parts are bounded apart. Interval products enclose it for each row, a member's row is one of those the box allows, and multipliers are not negative, so clamping raises no member's bound above it. The final sum is one rounded addition, monotone in both.
- *Priced bound:* the same product enters the pattern polynomial before it is squared, with the row's coefficient as an axis, as the kick's own terms do.
- *Pins:* a chart pattern now reads the spring kick, both vertical gains and the row, at kick weight 0 and under a pattern cap alone too (`Evaluator::pattern_targets`). Without the second, a pinned core kept a tuning that broke the cap and lost the build (oracle fixture, M4A1: range first, felt recoil second, pattern cap).
- *Checked:* `rust_bounds --weapon all`, 69 of 69 weapons; scores bit-identical to JavaScript on nine weapons.

## Rust solver: a stat that starts from another (2026-12-30)

Breathing sway is target 55, whose start is 0.3825 times target 34. `Ctx::poly` took that start as a range, so its low end stood in for every build: finished AK-12 layouts at 0.55 passed a limit of 0.36. Where only factors write the outer target (no set value, no addend, only `DeltaThenScale` curves), its value is `start · (1 + ΣA) · ΠC · curves`, so the start's own products times those factors are exact, and all stay positive powers. Any other target keeps the range.

- *Measured:* the 16 hardest recorded All-Round questions: 176 to 168 s for the 14 both prove, and two more proven.

## Rust solver: relative fire rate (2026-12-24, removed 2026-12-30)

The score no longer has this factor.


- *Claim:* `perceived_sum` at a lower bound of the pattern and an upper bound of `string_ms` (first to 20th shot) is a lower bound of the sum ([score](recoil_generator.md#fire-rate-against-the-stock-weapon-2026-12-24)).
- *Proof:* the factor `max(1, reference / string_ms)` is a correctly rounded division and a maximum, so it never rises with `string_ms`, and the ratio it multiplies is not negative. A box with a known schedule uses that schedule's own float. Otherwise it uses `Bounder::slowest_string`, the most over every choice of at most one timing writer per slot path. A layout mounts at most one item per path and its schedule depends on its active timing writers only (`timing_of`), so the layouts are among those choices.
- *Checklist:* inputs: schedule writers already count as loss inputs whenever the chart pattern is read (`uses_timing`). Pins already need a known schedule. A schedule moved by tuning, or more than 4,096 choices, gives an infinite bound, so the pattern term is 0. Zero weights: the term is still skipped. The pattern cap reads the pattern without the factor.

## Rust solver: kick fade (2026-12-25)

The kick enters the loss as `kick · F²`, `F = kick_fade(string_ms)` ([score](recoil_generator.md#kick-fade-2026-12-25)). `F` is nonnegative and nonincreasing in `string_ms`: a rounded difference, products and a quotient by positive constants, `max(0, ·)` and ten squarings of a nonnegative number are each monotone under rounding. So the box's kick lower bound times `F` at an upper bound of `string_ms` is at most every member's term. That upper bound is `Bounder::slowest_string` as in the section above (the known schedule, else `slowest_ms`; infinite gives `F = 0`). Because the kick now reads the schedule, `uses_timing` holds whenever kick is weighted on a weapon with fade times: a node pins only with its schedule known, and parts that write it are no longer loss-free. Checks: `--check-bound 200` on CI-19 (also kick only), M250 and G3, no violation; scores bit-identical on 4,200 builds of 6 weapons.

## Rust solver: recovery between shots (2026-12-24)

- *Claim:* `pattern_lower` and `pattern_lower_affine` stay lower bounds when the scored chart multiplies the running offset by a recovery factor `r` before each shot (`chart::recovered_trajectory`, [rule](recoil_generator.md#recovery-in-the-pattern-2026-12-24)).
- *Proof:* `r` depends on the gap before the shot, the profile's push time and the weapon's spring, never on H or V, and is clamped to [0, 1]. Pointwise: float multiplication by `r ≥ 0` is monotone, so the products at the ends enclose every running sum. Affine: the offset stays linear in H, `S_i = r_i·S_{i−1} + c_i/10`, taken in outward real intervals; as `r ≤ 1`, earlier errors never grow, and each shot adds one rounding, covered by `(4i + 8)·EPS` on the sum of `|c|/10`. The speed tier reads the same enclosures.
- *Unknown schedule or profile:* `Bounder::slowest_string` takes, per profile and shot, the hull of `r` over the same choices of timing writers as `string_ms`; without that list every `r` is in [0, 1]. An undecided profile takes the least over the profiles, as before.
- *Checked:* `--check-bound 200` on three weapons, 0 violations; scores bit-identical to JS on 4,200 random builds of six weapons.

## Lean solver (2026-12-29)

`solver/lean` answers the same questions as `solver/rust` with fewer rules. Every section above named `Rust solver:` holds for it, except where this table says a rule is gone. Leaving out a rule that only cuts or raises bounds is always sound.

| Rule | In the lean solver |
| --- | --- |
| Coupled pairs, limit shaving, main-stat split, slider ends, joint kick bound, affine chart bound, goal floors and values, flat main mappings, plateau pins, `Priced::split`, `improve`, `Bounder::alike`, whole-choice tables, bans, symmetry, patch packages, dominated choices | Kept |
| Split trades, coupled scales, shared curves, product shaving, Mult_A lattices | Gone: without all five, 64 quick, trade and tiers questions took 1.00 times the CPU |
| Tie sets of a pinned tuning | Gone: a pin keeps the loss, and a whole layout is tuned in full below it |
| Parking, checkpoints, hosts as blocks | Gone; threads stay, see "Threads" below |

**The priced bound on plain and Custom searches** (`Search::ask`). `Priced::refutes` with a cap K shows that no legal build below a node within the limits has loss at most K, with a margin that covers its rounding. For Max, K is the best row's loss; for Min, the loss of its least score plus 1e-9; for Custom, the best row's first entry joins the limits, only where the goal is the least first entry and no later goal reuses the nodes. A refuted node holds neither a better row nor a tie, so dropping it leaves the answer and its tie-break as they were. Balanced uses the limits alone. How often the bound is asked (`Search::credit`) is speed only.

**Nodes kept for a later goal** (`Search::lift`). A node refuted with cap K has only losses above K, so its loss may be raised to the next number above K for every later goal. A node refuted without a cap broke the limits, which stay: it is dropped. Choices that a node's bound bans under a cap are kept as one node that stands for exactly those choices (`Node::elsewhere`), raised the same way. When more than `KEEP` nodes wait, all are dropped and the next goal starts from the root.

**Alternates one after the other.** The old search held Max and both alternates at once. Now each is the question "best row among the builds that differ enough from every better result", over the nodes the one before closed. `Differ::most` never falls below what a completion can reach, so a branch it closes holds no such build. What closed a node for Max by its loss says nothing about an alternate, so those nodes are kept (`Later::Apart`).

**Plateau pins that cannot help.** A plateau pin raises a node's loss to at most the least bound off the plateau. When that is no higher than the node's own bound, there is no pin (`Bounder::plateau`, `own`). Without plateau pins, questions on camera shake alone walked twice the nodes (2b51b527, c0d68d86).

**Threads** (`Search::share`, `Crew`). Each thread is a search of its own on one pool of open nodes. A node is in the pool or held by one thread, and what its holder leaves open goes back before the thread lets go of it (`Crew::put_down`), so the search ends only when nothing is open anywhere. A thread takes up the others' rows only between two nodes (`Search::sync`): the best row, and so the cutoff that a proof and `lift` read, does not move within one. Only a trade's goal is shared at once; it only falls, so what was closed at a higher goal stays closed. Shared pins hold for any thread, as their keys hold all that they depend on. All rows reach all threads, and each goal has a total order, so plain and Custom results do not depend on the number of threads; quick, trade and tiers may return another build within their precision.

**Bans from every piece left** (`Priced::refutes`). A node cut into pieces is not refuted when one piece stays. Every build still wanted then lies in a piece not refuted: the one at hand or one still open. Each piece carries choices that none of its wanted builds holds, so a choice that all of them ban is banned in the node. Before, only the first piece's bans counted. `check_bound` tests bans against sampled builds (69 of 69 guns).

**Giving up on a node** (`LOOKS`). Each cut halves a piece's share. When the share refuted so far, times the piece limit, is less than the pieces used, the bound returns "not refuted", which claims nothing. K416 spent 47% of its time on nodes cut into pieces in vain. A trigger at 1 piece was far worse (it gives up on all), 2 the best, 3 to 8 between.

**Another goal when stuck** (`Request::hasty`, `Trade::best`). A trade picks its goals itself. A layout whose best goal lies within a hair of the one asked took tunings without end (8f2bce38: 24 G cycles for a question that takes 2, old solver too). Such a question now ends open, which proves nothing. The next goal is half a step nearer the best build's: none below it proves at least as much as the step needs, and a build found there lowers the best. If that gets stuck too, the first goal is asked to the end.

**A leaf below a pin.** The pinned loss is the least loss of its best tuning, so the leaf is tuned with that loss as cutoff. If a rounding left nothing, it is tuned again without one, so no build is lost.

**A slot's table from the levels where it changes** (`Table::slot`). Cell b is the hull of the empty slot and every item with its subtree at a cost of at most b. A subtree's cells only grow with the level, so an item adds something new only where it becomes affordable and where its subtree's cell changes; a hull is unchanged by repeating a member. Test: `slot_equals_every_level`.

**Rows shared between questions** (`Bounder::with_budget`). `Rows::new` and `JointKick::new` read which stats are limited and whether recoil is capped, never the values, and no price. A trade's questions change only values and the budget, so they share rows; the tables, which do read prices, are built again for another budget.

**Why the special rules stay** (2026-12-29, the old solver with the priced bound on, G cycles with them / without): f393df81 0.66 / 0.67, but d15478c8 7.1 / 11.9, 226eb261 2.5 / 5.3, 0485e5a8 1.3 / 7.2. All eight hard questions were still solved without them.

**Checklist.** 1, 2: no rule reads a new input; the credit rule and the leaf cutoff decide only what is tried first. 3: a plateau pin's key holds the mapped values, as before. 4: `on_plateau` is asked of the representative before it is tuned; if it fails, the node keeps its plain bound. 5: caps are compared after the margin, so ties stay alive. 6: hulls are the same float operations on the same members. 7: plateau and flat pins stay off under stat limits.
