# Delta Force weapon optimizer

The language of the attachment optimizer: what it searches for, what it returns, and how far a result can be trusted.

## Game modes

**Detonation** (`bd`):
The mode with fixed item costs and an attachment budget that depends on the weapon tier.
_Avoid_: Blasting, demolition, Black Tide demolition

**Operations** (`sol`):
The mode whose items are priced in its own market currency.
_Avoid_: Firefight

**Warfare** (`mp`):
The mode without prices, so it has no budget and returns Max only.

**Total budget**:
What an Operations player can spend on the weapon and its attachments together.

**Attachment budget**:
What may be spent on attachments alone; in Operations, the total budget minus the weapon's price.
_Avoid_: Cap, budget (when it is unclear whether the weapon is included)

## Weapons and builds

**Pack**:
Everything the model knows about one weapon: its parts, effects, tuning, curves and base stats, built from the game client's data.

**Build**:
A weapon with a chosen set of attachments and tuning positions.

**Layout**:
A build's attachments without its tuning.

**Stock**:
The weapon's default build, against which improvement is measured. The attachment is always "a stock" or "the stock slot".

**Main part**:
A part that counts when two Operations builds are compared, such as a barrel, muzzle or a magazine of a different capacity. Linked parts count as one; patches, sights, lasers and mag assists never count ([rules](docs/optimization/category_rules.md#operations-max-and-alternates-2026-12-22)).

## Objectives

**Low Recoil**:
The preset whose Max is the quick build. The lowest recoil itself is Custom with Perceived recoil.

**Quick build**:
The build that aims fastest while its felt recoil stays within 2% of the lowest ([rule](docs/optimization/category_rules.md#quick-build-2026-12-26)). The page shows it as Max; tools label it `Quick` and the lowest-recoil build `Max`.

**Custom**:
The objective that ranks builds on a player's ordered list of stats, each later stat breaking exact ties.

**Perceived recoil score**:
The combined loss from pattern, camera shake and kick while aiming, relative to stock; lower is better ([formula](docs/optimization/recoil_generator.md#perceived-recoil-score-2026-12-21)).

**Pattern**:
The path the shots climb and drift along during sustained fire.

**Camera shake**:
The view's shaking when a shot is fired.

**Kick**:
The gun's own jolt on each shot, separate from the pattern and camera shake.

**Improvement**:
How far a build beats stock on the objective: 100 minus its loss.
_Avoid_: Gain, score (which can also mean the loss)

## Results

**Max**:
The build with the largest improvement within the budget.
_Avoid_: Maximum Performance

**Min**:
The cheapest Detonation build that reaches 60% of Max's improvement.
_Avoid_: Minimum Acceptable

**Balanced**:
The Detonation build priced strictly between Min and Max that improves on Min and rises furthest above the straight line between them.

**Alternate**:
An Operations build that is the best one differing from every better result in at least three main parts. There are at most two.

**Certified**:
Proven to be the right answer to the request: the search finished and native replay matched.
_Avoid_: Optimal, proven optimal

**Best found**:
A legal, replayed build without that proof, because the search was stopped or its method cannot prove anything.

**Gap**:
The distance between a Best found result and the best value the search has not yet ruled out.

## Search

**Rust solver**:
The only exact solver, able to certify a result. It appears as **WASM** in the browser and **Rust (local)** when run natively.
_Avoid_: Accelerated solver, Exact ordinary

**Coordinate passes**:
The heuristic search that improves one slot at a time and repeats. Its results are always Best found.

**Phase**:
One question of an exact search, answered in turn: Max, then Min, then Balanced. Operations answers Max and its alternates in a single phase.

**Incumbent**:
The best legal build found so far in a phase, which any remaining candidate must match or beat.

**Bound**:
A proven limit on how good any completion of a partial build can be.

**Pinned**:
Said of a partial build whose open slots can no longer change the loss, so its loss is known exactly.

## Checking

**Native replay**:
Re-evaluating a returned build with the reference calculator to confirm its legality, price and stats.

**Oracle**:
The check of the solver against exhaustive evaluation of cases small enough to enumerate.

**Sweep**:
A run of the exact solver over many weapons, usually the whole catalog, in one or more modes ([results](docs/sweeps/README.md)).

## Retired terms

These appear in older documents, saved builds and request values. Do not use them for current work.

**Exact ordinary**:
The Node exact solver that the Rust solver replaced on 2026-12-21. The request value `exact_ordinary_staged` still means "exact search".

**Lowest Recoil**:
Low Recoil's name before 2026-12-26, when its Max was the lowest-recoil build. Handling broke exact ties, then price.

**Accelerated solver**:
The Rust solver's name before 2026-12-21.

**Anytime**:
A heuristic search retired on 2026-12-06; old saves that name it load as Coordinate passes ([guide](docs/archive/anytime_optimizer.md)).

**Partition**:
A disjoint piece of the search that Exact ordinary gave to one worker.

**Hardware acceleration**:
Exact ordinary's option to rank starting builds on the GPU, also called WebGPU starts.
_Avoid_: Using it for the Rust solver, which has no GPU path
