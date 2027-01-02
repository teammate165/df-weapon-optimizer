# Commands

Scripted edits: `sys.path.insert(0, 'tools'); from doc_edit import edit, edit_files, replace_line`; `edit(path, [(old, new), ...])` writes nothing unless every `old` occurs exactly once. Several files go in one `edit_files({path: [(old, new), ...], ...})`, which writes all or none. Chain what depends on the edit with `&&`.

Suites and `verify_rust` take one machine-wide lock (`tools/checks_lock.py`, `.mjs`): a second one prints who holds it and waits. A run with a name filter does not wait, unless it is a browser run. Start a long run as a background command and wait for its finish notice; its exit code is the result. A command that runs several checks exits non-zero when any of them fails (`wait $pid || failed=1`).

Guardrail: `tools/check_syntax.py` (syntax, import resolution via `tools/check_imports.mjs`, word limit, weapon-id literals in `tools/`, stylesheet colours and breakpoints, a second `t` in a module that imports the translation `t`, TODO.md may not grow while over 15 KB, no retired glossary terms in added doc lines) runs as the pre-commit hook and in CI on `source`; CI also runs `run_tests.py --portable`.

```powershell
python tools/builder_server.py [--dev]               # http://127.0.0.1:8766: the live site (fresh export, WASM) + Rust (local); --dev serves builder/ raw, searches on the server
python tools/verify_calibration_reference.py         # (re)create the calibration runtime in .scratch/calibration-check from tools/vendor/dfttk_calculator
python tools/check_calculator.py                     # has dfttk changed its stat formulas since our saved copy?
python tools/build_github_pages.py --output .scratch/<dir>   # static site export (seconds)
python tools/build_github_pages.py --builder-only --output .scratch/<dir>   # page edits into an existing export, in a second or two (solver and weapon data stay)
python tools/serve_github_pages_preview.py --directory .scratch --port 8770   # serve an export (correct .mjs MIME)

python tools/local_inputs.py                         # check gitignored inputs; in a worktree, copy them from the primary checkout
python tools/worker_workspace.py setup|teardown <worktree>  # subagent worktree: copy inputs in, build the solver; stop processes, remove. teardown --dry-run lists ignored files that exist only there and notes that name its branch
python tools/remove_worktree.py <worktree>           # remove a worktree without deleting through its junctions
python tools/run_tests.py                            # fast Node + Python suite, parallel (--jobs N; --known lists known failures)
python tools/run_tests.py --data [.scratch/<dir>/data]   # + solver tests that need an export (bare: rebuilds and uses the default export)
python tools/run_tests.py --changed [<ref>]          # only tests that reach files changed since <ref>; the first line names what `source` has that this branch lacks, the last line names the gates still to run. Green trees are stamped: a repeat says "already green"
python tools/run_tests.py <substring>                # filter by test name
python tools/run_tests.py --portable                 # the tests that need no gitignored input (what CI runs)
python tools/run_tests.py --browser [--site <export>] # browser tests (*.cjs) on a fresh export, or on a built one (a release), served for you. Run by hand several at a time they time out
python tools/run_tests.py --status                   # which runs passed on this exact code: check before saying a suite has or has not run
python tools/run_tests.py --all                      # --data and --browser together on one fresh export (~4 min): before a release
# Reproducing a UI bug: Orca's browser (below) against `builder_server.py --dev`
bash tools/page_shot.sh <url> <width> <height> [js ...]   # look at one state in Orca's browser: closes its tab, restores the page's saved settings
node tools/ui_shots.cjs [name filter]                # screenshots and layout checks of a served export (STATIC_SITE_URL)
node tests/<name>.mjs [args]                         # one Node test (args per tests/README.md)
python -m unittest discover -s tests -p test_<name>.py   # one Python test

python tools/run_sweep.py new|run|status|skip ...    # certified all-weapon sweeps (see arsenal-sweep skill)
node tools/solve_at.mjs --weapon <name>[,...] [--recoil 25,30,35] [--stat aimPace] [--engine wasm]   # the fastest build at a felt-recoil level, with its speeds: use it for studies instead of a new script
node tools/solve_at.mjs --all-round --weapon <name>[,...] [--sight "Holographic Sight"] [--threads 1] [--out <json>]   # the All-Round preset, with what is proven
node tools/show_build.mjs <solve_at --out json> [<more>]   # each build as the game shows it (parts, slider steps), then every stat of a weapon's builds side by side with stock
node tools/score_impact.mjs '<name>=<file>::<old>::<new>' ...   # what a score or limit change does to every gun and every play test (tune-score skill)
node tools/find_test_pair.mjs --weapon <name> --more shake [--less climb,sideways] [--hold score]   # two builds that differ only in the named measures (in-game-check skill)
node tools/make_build_codes.mjs <solve_at or find_test_pair --out json>   # a Garena code for every build the user is to test (in-game-check skill)
python tools/shot_times.py <video> [--sheet <dir>]   # shot times and ammo-counter changes in an in-game recording (in-game-check skill)
python tools/kick_rows.py <video> --rows A,B   # which firing-kick row (WeaponFiringAnimTable) a gun uses, from single aimed shots with a red dot
python tools/recoil_climb.py <video> --pull START:END [--shots a,b,c]   # camera climb of a trigger pull in a recording, share after each shot
python tools/client_table.py part <id> [...]         # a part's effects (switched-on ones marked ON) and the weapons that take it
python tools/merge_to_source.py [<branch>]           # fast-forward `source` in the primary checkout and keep its uncommitted edits (push-source skill)
node cloudflare/logs.mjs --summary                   # the price Worker's last day: runs and CPU by kind, refreshes that lost answers
node cloudflare/bench.mjs <workerd.exe> [--old <ref>]   # the price Worker's CPU time per run, cold, against an older commit, ~20 s
python tools/function_id_hash.py [--out <json>]      # names the parts behind the client's precomputed-build rows (docs/research/2027-01-02-function-id-hash.md), ~30 s
python tools/stat_relationships.py collect|analyze   # minor-stat relationship study (docs/mechanics/minor_stat_relationships.md), ~2 min
```

Proof dev tools (Node only, not shipped; usage in each file's header; workflow in `docs/optimization/solver_performance.md`):

```powershell
node tools/snapshot_code.mjs <dir> [--ref <commit>]  # freeze a code tree; --clean removes it safely
node tools/proof_digest.mjs <progress.jsonl | out.json | case.log | UI trace.jsonl> | <sweep dir> <weapon id>   # ≤10-line digest; run before opening any proof log
node tools/same_model.mjs [--ref <commit>]           # ~15 s: does every weapon still give the solver the same model and request? For a new option or refactor without solver/ changes
node tools/compare_proofs.mjs <a.json> <b.json>      # identical certificates? per-phase ms and nodes; exit 3 = different problems (weights, locks, limits)
node tools/replay_build.mjs --result <json> --weapon <id> [--label Max] [--code <dir>]   # native replay
node tools/compare_sweeps.mjs <new sweep dir> <old sweep dir>

cargo build --release --manifest-path solver/Cargo.toml   # Rust solver (Rust); old shells need $HOME/.cargo/bin on PATH
node tools/build_solver.mjs <name> [--wasm]   # build and keep a named copy in .scratch/rust/ for comparisons; a failed build leaves none
node tools/export_rust_model.mjs --weapon <id> [--mode bd] [--data <dir>]   # model JSON into .scratch/rust/models/
node tests/rust_scoring.mjs [--weapons a,b] [--count 3000]   # JS vs Rust scores, bit for bit
node tools/rust_solve.mjs --weapon <id> [--weights <json>] [--seconds 0] [--threads N] [--out <json>] [--progress]   # solve + native JS replay; Ctrl+C stops with Best found; exit 0 = all certified
node tools/prove_weapon.mjs --weapon <id> [--mode bd] [--code <dir>] [--request <json>] [--seconds 0] [--threads N] [--progress <file>] [--out <json>]   # one whole proof; compare_proofs.mjs reads --out
node tools/bench_rust.mjs --quick [--only <weapon,...>]   # the site's Quick search, native on one thread: seconds and nodes per step
node tools/bench_rust.mjs [--only <name,...>] [--runs N] [--baseline <json>] [--out <json>]   # benchmark cases (data/rust_benchmarks.json) with replay; --runs adds a min/max/SD spread line; waits for other proofs
node tools/verify_rust.mjs [--data <dir>] [--accept]   # build + every Rust check in parallel, printing each as it finishes and flagging slow ones; certificates vs the standing baseline; --accept takes deliberate certificate changes, at once when the last run already checked the same code and data
node tools/diff_rust.mjs --control <old exe> [--weapons bench|all|ids] [--modes bd,sol,mp] [--weights default,pattern,camera,kick | --objectives grid] [--limits adsTime:-4%,adsTime:-10%] [--quick] [--threads 12]   # --threads caps the whole run; two builds over a request grid (Custom lists with --objectives; the site's Quick and alternates with --quick): identical/tie/different/new/lost
ACCEL_PROFILE=1   # solver env: the solver's log, then the time of each part of the search and how much closed nothing (stderr). An unknown option or ACCEL_ variable is an error
python tools/file_users.py <file>   # which program holds a file open, when a build fails with "os error 32" (the game holds solver.exe while it runs)
node tools/bench_wasm.mjs [--weapons all|<id,...>] [--accept] [--out <json>] [--baseline <json>]   # what the site returns in 30 s (Quick and alternates, one thread per weapon, four at once); fails when a weapon loses a certificate the baseline has; run after a solver or legality change; --out then --baseline compares two builds' times and results (when the request changed, run the old build from a checkout of its own commit: it refuses fields it does not know); --all-round does the same for that preset, alternates included, against its own baseline, and with --auto Auto budget's Min, Balanced and Max; --mode bd|mp times the other modes
ACCEL_TEST_NODE_DELAY_US=1000   # solver env for tests: sleep per node, so a stop lands mid-search on any weapon
python tools/run_sweep.py new <name> [--threads N] ...           # sweep on the Rust solver (binary frozen into the snapshot)
node tests/rust_workshop_browser.cjs          # local Workshop: Rust (local) MP5 certified, stopped CI-19 (starts its own server)
node tests/rust_interface.mjs [--data <dir>]   # stdin protocol, progress lines, stop
node tests/native_oracle.mjs <export>/data [--claims=<empty folder>]   # Rust vs brute-force fixtures + known failures (verify_rust runs 8 processes on one queue)
solver/target/release/solver solve --model <json> --check-bound 3000   # bound soundness: random layouts, prefixes, pinned loss and tie sets; slow; verify_rust runs 400 on each `bounds` entry of data/rust_benchmarks.json (tests/rust_bounds.mjs)
node tests/rust_bounds.mjs --weapon all --limit adsTime=100% --samples 100 [--mode bd]   # the same sampling on every weapon under a limit; after a bound change; bd also reaches the whole-part budget
node tests/rust_bounds.mjs --weapon <id> --raise joint:1.1   # the joint kick bound made 10% too high; passes when the sampling notices
node tests/random_trades.mjs --control <old exe> [--cases <id,...>] [--seed 1] [--seconds 60] [--mode bd]   # All-Round's trade and tie-break against an older solver's plain searches, on random bans, caps and budgets
python tools/solver_cycles.py old=<exe>,new=<exe> trade:30+tiers:20 | <question ids> --nudge 12   # CPU cycles of builds on recorded questions, usable while the PC is busy; --nudge takes the luck out of a trade
python tools/live_data.py   # the live site's data with today's prices into .scratch/live/data: for any report from the live site
node tools/solver_outliers.mjs [--modes bd,sol,mp] [--top 12]   # which guns are suspiciously slow under All-Round, and which rule makes them so (~3 min)
node tests/rust_impossible_limits.mjs [--weapons a,b]   # every weapon proves an unreachable recoil limit within 10 s (~25 s; verify_rust runs it)
node tools/custom_objective_sweep.mjs --objective '[{"stat":"<id>","direction":"lower"}]' --out .scratch/<dir> [--modes bd,sol]   # lowest/highest of any stat per weapon (Max only; resumable)
```

Without `--data`, every tool reads `.scratch/github-pages-site/data` (`python tools/build_github_pages.py` rebuilds it in ~15 s; stale exports fail the oracle's fixture checks).
A run over 2 min writes its output to a log and runs in the background; carry on with other work until its completion notice, then read the log. Piping it into `tail` hides every progress line until it ends. Solves in tests carry a time limit, so a stall fails with a message.

On Windows a windowless process runs on efficiency cores only (about half speed); the Rust solver opts out of power throttling itself. For the Workshop's exact searches, `$env:DF_RUST_THREADS='8'` before `builder_server.py` caps the Rust solver's threads (default: one per logical CPU) ([core use](../../docs/optimization/solver_performance.md#core-use-on-windows)).

Search with `git grep` or the Grep tool, which skip `.scratch`; name one subfolder when you need something in it. A `grep -r`, `find` or `du` over all of `.scratch` takes minutes.

One-off browser work (reproduce, click through, screenshot): Orca's browser (user, 2026-12-28). Load the `orca-cli` skill and read its `browser` page. The Workshop is ready at `orca browser wait --selector 'body[aria-busy=false] .slot-tile'`; then check `orca browser console`.
Registered browser tests (`*.cjs`, in `tests/README.md`) stay on Playwright: `python tools/run_tests.py --browser`.
