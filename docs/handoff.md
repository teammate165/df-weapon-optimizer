# Handoff: solver ideas still to test (2026-12-29)

## State

- **Live** since 2026-12-29: source `c7772f5`, Pages commit `162a373`: bold goals and the cheaper priced bound, the new site workflow, prices from the last hour's trades. The deployed solver is `.scratch/rust/rel-1.exe` and `.wasm` (local only).
- **Website engine, one thread, 30 s, 4 at once:** Low Recoil 69 of 69, All-Round Operations 121 of 121 and Detonation 120 of 120 fully certified. The page allows 60 s. The slowest guns are Detonation: CAR-15, M4A1, AK-12, M16A4, K416, PTR-32.
- Nothing about the ideas below is written yet. The [All-Round design](superpowers/specs/2026-12-28-all-round-design.md) is approved; do not reopen it.

## Next action

Test **joining two halves of the gun**: enumerate each half's useful sums, then join them under the shared recoil line, instead of one tree over all slots. Work through the [solver-experiment skill](../.claude/skills/solver-experiment/SKILL.md) and its "Fast check"; the control is `rel-1.exe`.

1. On paper first: which slots couple the halves (budget, stat limits, parts that open other slots, joint kick)? Count each half's undominated sums on the CAR-15 and M4A1 in Detonation.
2. **Stop** if a half keeps too many sums to join faster than today's tree, about 10 s native on those guns. Otherwise build it and race: `node tools/replay_questions.mjs --control .scratch/rust/rel-1.exe --binary <exe> --hard 16`.

## Then, in this order

| Idea | Expectation (unverified) |
|---|---|
| Cheaper `whole` and table join in `priced.rs` | Safest: most of the time is there, and the last such change took the hardest cases from 171 to 147 s |
| The four cases that bold goals slowed by over 0.7 s, worst 5.5 to 9.1 s (`18050000033` Operations) | A growing stride instead of halving fixed two but cost as much in Detonation; nothing else tried |
| Learning from dead ends (nogoods) | Low: repeated dead ends are not where the time goes |
| 2 to 4 cores on the site | Large for visitors, but the user allows it only if one core cannot do it |

Do not retry, all measured without gain: the next slot chosen from the bound's prices, more or fewer cuts and rounds per node, a faster table join alone, a local search before the first goal, WebAssembly SIMD with whole-program optimization (3%).

## Known gaps

- After any change to `trade_search`, run All-Round with `ACCEL_CHECK_TREE=1`: no line may say `TREE VIOLATION`.
- Warfare with a Holographic Sight locked, native, 30 s: the SCAR-H's tie-break stayed open on 2026-12-28; not rerun since.
- WebAssembly: the M700 with a Whirlwind kit locked ended *Best found* at 30 s on 2026-12-28; not rerun since.
- Burst and single fire stop at 44% of own stock recoil: assumed, not played.

## Evidence

- [CPU speed notes](optimization/rust_cpu_speed.md), [soundness arguments](optimization/pruning_proofs.md), [All-Round log](research/2026-12-27-one-search.md).
- Local only: `.scratch/solver-rebuild/research/22-bold-goals-and-replay.md` (every idea with its numbers), `.scratch/rust/questions` (1,158 recorded questions) and `answers`, `.scratch/bench-20261229/` (site times per gun).
