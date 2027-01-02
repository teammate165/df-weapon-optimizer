"""Run the project's fast test suite (Node + Python) with the arguments each test needs.

    python tools/run_tests.py                 # fast suite (~3 min)
    python tools/run_tests.py --data [<export>/data] # also data-dependent solver tests (default export without a path)
    python tools/run_tests.py --changed [<ref>]      # only tests that reach a file changed since <ref> (default HEAD)
    python tools/run_tests.py rust kick     # only tests whose name contains one of these
    python tools/run_tests.py --portable      # only tests that need no gitignored input (CI)
    python tools/run_tests.py --browser       # browser tests (*.cjs) on a fresh export (~2 min)
    python tools/run_tests.py --browser --site <export>   # the same on an export already built: a release
    python tools/run_tests.py --status        # which runs passed on this exact code, and what changed since the others
    python tools/run_tests.py --all           # --data and --browser together on one fresh export (~4 min)

Data-dependent tests need a current Pages export (python tools/build_github_pages.py
--output .scratch/<dir>); a stale export trips the oracle's fixture
self-checks. --browser builds .scratch/browser-export, serves it and runs the browser tests
instead (Playwright and Chrome: tests/README.md).
The gitignored inputs are checked before the tests that read them (tools/local_inputs.py).
--changed follows each test's imports and the scripts it spawns (a test that reaches the Rust binary also
depends on solver/); its last line names the gates it does not run (STILL TO RUN: verify/diff, site benchmark, browser suite).
A test over twice its last passing time is reported SLOW, and one over four times (2 min at least) is stopped as TOO SLOW;
--allow-slow lets it finish, for a busy machine or a slowdown you accept.
A green run stamps the tree (all files, staged or not), so the same run on an unchanged tree reports
"already green" at once; --force reruns.
Whole suites and browser runs wait for any other long check on this machine (tools/checks_lock.py); a name filter without
--browser does not.
"""
import hashlib
import json
import re
import argparse
import os
import shutil
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import checks_lock
import local_inputs
from local_inputs import EXPORT

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = '.scratch/calibration-check'

NODE = [
    'build_code', 'dfapi_worker', 'choice_groups',
    'deterministic-recoil-norm', 'generate_run', 'languages',
    'display_stats', 'optimizer_constraints', 'optimizer_selection', 'part_comparisons', 'proof_digest', 'reach', 'saved_builds', 'score_impact', 'slow_gate', 'stat_card_layout', 'stat_families',
    'weapon_damage',
]
NODE_WITH_ARGS = {'calibration_reference': [RUNTIME]}
NODE_FLAGS = {'v8-norm-floor': ['--jitless']}
NODE_DATA = ['scoring_fast_paths',
             'detailed_stat_limit_order', 'detailed_stat_registry', 'stat_response_curves',
             'horizontal_speed', 'kick_preset', 'kick_score', 'perceived_recoil', 'laser_stacking', 'fire_options', 'weapon_layers', 'coordinate_cross_check', 'stat_directions',
             'rust_core', 'build_difference', 'sweep_cases', 'find_test_pair', 'show_build', 'play_tests']
# Rust solver differential scoring test: needs the Rust binary (cargo build --release in solver/).
RUST = 'rust_scoring'
RUST_INTERFACE = 'rust_interface'
# Progress hook lines (--hook-ms) leave the search unchanged; the overhead timing is a manual run.
RUST_SESSION = 'rust_session'
# The browser's WebAssembly runner vs native: needs the wasm32-wasip1 build (see docs/builder/github_pages.md).
WASM_SOLVER = 'wasm_solver'
WASM_SOLVER_FILE = ROOT / 'solver/target/wasm32-wasip1/release/solver.wasm'
# These run the built solver: without it they are listed in the final line, and the tree is not stamped green.
NEEDS_SOLVER = [RUST, RUST_INTERFACE, RUST_SESSION, 'operations_alternates', 'quick_build', 'all_round', 'auto_budget', 'suppressed_only', 'one_of', 'rust_custom_objective', WASM_SOLVER]
RUST_BINARY = ROOT / 'solver/target/release' / ('solver.exe' if sys.platform == 'win32' else 'solver')
PYTHON = ['test_builder_server', 'test_dfttk_sync', 'test_firing_timeline', 'test_operation_prices',
          'test_scoring_runtime', 'test_shared_runtime', 'test_exhaustive_stream', 'test_recoil_generator',
          'test_special_effects', 'test_remove_worktree', 'test_worker_workspace', 'test_rust_ctrl_c', 'test_run_sweep',
          'test_run_tests_changed', 'test_diff_release', 'test_solver_tools', 'test_check_syntax', 'test_deltaforceapi_map', 'test_camera_shake_profiles', 'test_weapon_damage', 'test_client_table', 'test_client_names', 'test_client_firing_kick', 'test_kick_rows', 'test_client_packs', 'test_saved_calculator', 'test_doc_edit', 'test_stage_lines', 'test_build_github_pages', 'test_shot_times', 'test_checks_lock', 'test_recoil_climb', 'test_edit_hook', 'test_function_id_hash', 'test_dfapi', 'test_merge_to_source']
# Tests that pass in a bare clone, without the gitignored inputs, on Linux too: CI runs them (.github/workflows/check.yml).
# Left out for Linux: v8-norm-floor (this machine's Node build) and test_worker_workspace (Windows process lookup).
PORTABLE = {'dfapi_worker', 'deterministic-recoil-norm', 'generate_run', 'languages', 'optimizer_selection', 'part_comparisons', 'proof_digest', 'reach',
            'display_stats', 'saved_builds', 'slow_gate', 'stat_card_layout', 'stat_families', 'weapon_damage', 'test_operation_prices', 'test_remove_worktree', 'test_run_sweep',
            'test_run_tests_changed', 'test_diff_release', 'test_solver_tools', 'test_check_syntax', 'test_client_table', 'test_client_firing_kick', 'test_saved_calculator', 'test_doc_edit', 'test_stage_lines', 'test_checks_lock', 'test_dfapi', 'test_merge_to_source'}
# The single list of known failures: test -> (failure, notes). Reported, but they do not
# fail the run. Browser tests are listed too, though this runner does not start them.
# When you fix one, delete its entry; `--known` prints the list.
KNOWN_FAILING = {}
# Seconds before a test can be called slow, or stopped for it, whatever it usually takes.
SLOW_FLOOR, STOP_FLOOR = 30, 120
# Browser tests against the served export; rust_workshop_browser starts its own local Workshop.
# Each chain runs one test at a time, both chains at once: the Workshop tests rebuild the same .scratch/local-site.
BROWSER = [['github_pages', 'builder_ui_browser', 'wasm_solver_browser', 'preset_weights_browser'],
           ['find_build_browser', 'rust_workshop_browser', 'rust_custom_workshop_browser']]
BROWSER_EXPORT = 'browser-export'


def picked(name, filters):
    return not filters or any(text in name for text in filters)


def browser_jobs(filters, site=None):
    """Serve `site`, or a fresh export; return (chains of jobs, env, server) for the browser tests."""
    export = Path(site).resolve() if site else ROOT / '.scratch' / BROWSER_EXPORT
    if not site:
        subprocess.run([sys.executable, 'tools/build_github_pages.py', '--output', str(export)], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    server = subprocess.Popen([sys.executable, 'tools/serve_github_pages_preview.py', '--directory', str(export.parent),
                               '--port', str(port)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    env = dict(os.environ, STATIC_SITE_URL=f'http://127.0.0.1:{port}/{export.name}/', RUST_DATA=str(export / 'data'))
    chains = [[(name, ['node', f'tests/{name}.cjs']) for name in chain if picked(name, filters)] for chain in BROWSER]
    return chains, env, server


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('filter', nargs='*', help='only tests whose name contains one of these')
    default_data = str(Path(EXPORT[0]).parent)
    parser.add_argument('--data', nargs='?', const=default_data,
                        help=f'Pages export data dir for data-dependent solver tests (bare --data: {default_data})')
    parser.add_argument('--changed', nargs='?', const='HEAD', metavar='REF',
                        help='only tests reaching a file changed since REF (default HEAD); implies --data')
    parser.add_argument('--force', action='store_true', help='rerun even if this tree already passed')
    parser.add_argument('--timeout', type=int, default=300)
    parser.add_argument('--allow-slow', action='store_true', help='let a test run past four times its last passing time')
    parser.add_argument('--jobs', type=int, default=max(1, min(6, (os.cpu_count() or 2) // 4)),
                        help='tests run at once (default: a quarter of the CPUs, at most 6); browser tests run in two chains besides')
    parser.add_argument('--status', action='store_true', help='list the runs that passed, and the files changed since each')
    parser.add_argument('--known', action='store_true', help='print the known failures and exit')
    parser.add_argument('--portable', action='store_true', help='run only the tests that need no gitignored input')
    parser.add_argument('--browser', action='store_true', help='run the browser tests on a fresh export instead')
    parser.add_argument('--site', metavar='EXPORT', help='with --browser: test this export instead of building one')
    parser.add_argument('--all', action='store_true', help='run the --data and the browser tests together on one fresh export')
    args = parser.parse_args()
    if args.all and (args.data or args.changed or args.portable or args.browser):
        parser.error('--all already picks the tests: use it alone or with a name filter')
    if args.site and not (args.browser and (Path(args.site) / 'index.html').is_file()):
        parser.error('--site needs --browser and the folder of a built export')
    if args.known:
        for name, (failure, notes) in KNOWN_FAILING.items():
            print(f'{name}: {failure}. {notes}')
        return
    if args.status:
        return status()
    if args.filter and not (args.browser or args.all):
        return run(args, default_data)
    with checks_lock.hold('run_tests ' + ' '.join(sys.argv[1:])):
        run(args, default_data)


def need_inputs(jobs):
    """Stop when a picked test reads gitignored inputs that are missing here."""
    if any(name not in PORTABLE for name, _ in jobs) and not local_inputs.report():
        sys.exit('Set up the missing inputs first: python tools/local_inputs.py')


def run(args, default_data):
    if args.changed and not args.data:
        args.data = default_data
    if args.browser or args.all:
        need_inputs([('browser', [])])
    if args.browser:
        # A given export may differ from this tree, so its run neither uses nor leaves a stamp.
        stamp = None if args.site else green_stamp(['browser', *args.filter], None)
        if stamp and stamp_hit(stamp, args.force):
            return
        chains, env, server = browser_jobs(args.filter, args.site)
        try:
            run_jobs([], args.timeout, browser=True, stamp=stamp, chains=chains, chain_env=env, allow_slow=args.allow_slow)
        finally:
            server.terminate()
        return
    chains, env, server = [], None, None
    if args.all:
        stamp = green_stamp(['all', *args.filter], None)
        if stamp_hit(stamp, args.force):
            return
        chains, env, server = browser_jobs(args.filter)
        args.data = f'.scratch/{BROWSER_EXPORT}/data'
    jobs = [(name, ['node', f'tests/{name}.mjs']) for name in NODE]
    jobs += [(name, ['node', f'tests/{name}.mjs', *extra]) for name, extra in NODE_WITH_ARGS.items()]
    jobs += [(name, ['node', *flags, f'tests/{name}.mjs']) for name, flags in NODE_FLAGS.items()]
    if WASM_SOLVER_FILE.exists():
        jobs.append(('wasm_solver_imports', ['node', 'tests/wasm_solver_imports.mjs']))
    if args.data:
        jobs += [(name, ['node', f'tests/{name}.mjs', args.data]) for name in NODE_DATA]
        jobs += [(name, ['node', f'tests/{name}.mjs', '--data', args.data, *(['--skip-overhead'] if name == RUST_SESSION else [])])
                 for name in NEEDS_SOLVER]
    jobs += [(name, [sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-p', f'{name}.py'])
             for name in PYTHON]
    unknown = [text for text in args.filter if not any(text in name for name, _ in jobs) and not args.all]
    if unknown:
        sys.exit(f'No test matches {unknown} (solver tests need --data, browser tests --browser)')
    jobs = [job for job in jobs if picked(job[0], args.filter) and (not args.portable or job[0] in PORTABLE)]
    gates = []
    if args.changed:
        jobs, gates = changed_jobs(jobs, args.changed)
    need_inputs(jobs)
    if not args.all and not any(name in NODE_DATA + NEEDS_SOLVER for name, _ in jobs):
        args.data = None
    if args.data == default_data:
        # The default export is never refreshed by anything else and goes stale; rebuilding takes ~15 s.
        subprocess.run([sys.executable, 'tools/build_github_pages.py'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    if split_unbuilt(jobs)[1]:
        build_solver()
    jobs, not_run = split_unbuilt(jobs)
    if not_run:
        stamp = None
    elif not args.all:
        stamp = green_stamp([*args.filter, args.data or '', *[name for name, _ in jobs]], args.data)
        if stamp_hit(stamp, args.force):
            if gates:
                print('STILL TO RUN: ' + '; '.join(gates))
            return
    try:
        run_jobs(jobs, args.timeout, browser=args.all, data=args.data, stamp=stamp, parallel=args.jobs, chains=chains, chain_env=env,
                 not_run=not_run, gates=gates, allow_slow=args.allow_slow)
    finally:
        if server:
            server.terminate()


def is_current(binary):
    """Built since the last solver edit? A locked solver.exe once kept its old build through a day of edits."""
    sources = [*(ROOT / 'solver/lean/src').rglob('*.rs'), ROOT / 'solver/Cargo.lock']
    return binary.exists() and binary.stat().st_mtime >= max(path.stat().st_mtime for path in sources)


def build_solver():
    """Build the solver the tests are about to run; a failed build prints why and leaves them NOT RUN."""
    if cargo := shutil.which('cargo'):
        print('building the solver: its source changed since the last build', flush=True)
        subprocess.run([cargo, 'build', '--release', '--quiet', '--manifest-path', 'solver/Cargo.toml'], cwd=ROOT)


def split_unbuilt(jobs):
    """(jobs that can run, names of those whose solver build is missing or older than its source)."""
    missing = [name for name, _ in jobs if name in NEEDS_SOLVER
               and not (is_current(RUST_BINARY) and (name != WASM_SOLVER or is_current(WASM_SOLVER_FILE)))]
    return [job for job in jobs if job[0] not in missing], missing


def git(*args, env=None):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, check=True, env=env).stdout


def changed_files(ref):
    names = git('diff', '--name-only', ref).split() + git('ls-files', '--others', '--exclude-standard').split()
    return sorted(set(names))


JS_IMPORT = re.compile(r'''(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]''')
REPO_PATH = re.compile(r'''['"`]((?:tools|tests|builder|data)/[\w./-]+\.(?:mjs|cjs|js|py|json))['"`]''')
PY_IMPORT = re.compile(r'^\s*(?:from|import)\s+(\w+)', re.M)


def reach(start):
    """Repo files a test reaches: relative imports, Python imports of tools/, quoted repo paths it spawns or
    reads, and solver/ for anything that names the Rust binary."""
    seen, queue = set(), [start]
    while queue:
        rel = queue.pop()
        if rel in seen or not (ROOT / rel).is_file():
            continue
        seen.add(rel)
        text = (ROOT / rel).read_text('utf-8', errors='replace')
        if 'solver/target' in text:
            seen.add('solver/')
        targets = REPO_PATH.findall(text)
        if rel.endswith(('.mjs', '.cjs', '.js')):
            base = (ROOT / rel).parent
            targets += [os.path.relpath((base / spec).resolve(), ROOT).replace(os.sep, '/') for spec in JS_IMPORT.findall(text)]
        elif rel.endswith('.py'):
            targets += [f'tools/{name}.py' for name in PY_IMPORT.findall(text)]
        queue += targets
    return seen


def test_file(name, command):
    for arg in command:
        if arg.startswith('tests/') or arg == name:
            return arg
    return next((f'tests/{name}{ext}' for ext in ('.mjs', '.cjs', '.py') if (ROOT / f'tests/{name}{ext}').exists()), None)


def page_modules():
    """tools/ modules the site ships, read from the export script (importing it needs the gitignored inputs)."""
    text = (ROOT / 'tools/build_github_pages.py').read_text('utf-8')
    return {f'tools/{name}.mjs' for name in re.findall(r"'(\w+)'", re.search(r'^PAGE_MODULES = \[(.*?)\]', text, re.S | re.M)[1])}


def gates_for(changed):
    """The checks these changed files need that this runner's --changed does not run."""
    gates = []
    solver = any(path.startswith('solver/') for path in changed)
    if solver or any(path.startswith('tools/rust') for path in changed):
        gates.append('node tools/verify_rust.mjs, then node tools/diff_rust.mjs --control <old binary> --weapons all --modes bd,sol,mp --weights default, again with --quick --weapons all')
        gates.append('node tools/bench_wasm.mjs')
    if solver or any(path == 'tools/all_round.mjs' or path.startswith('tools/rust') for path in changed):
        gates.append('node tools/bench_wasm.mjs --all-round')
        gates.append('node tests/random_trades.mjs --control <old binary>')
    if gates and not solver and not {'tools/all_round.mjs', 'tools/quick_build.mjs'} & set(changed):
        gates.insert(0, 'node tools/same_model.mjs --ref <base> (a PASS replaces diff_rust, bench_wasm and random_trades, unless solveAndCheck or its helpers in rust_core.mjs changed)')
    browser_tests = {f'tests/{name}.cjs' for chain in BROWSER for name in chain}
    if solver or any(path.startswith('builder/') for path in changed) \
            or {'tools/build_github_pages.py', *page_modules(), *browser_tests} & set(changed):
        gates.append('python tools/run_tests.py --browser')
    return gates


def behind(base='source'):
    """What `base` has that this branch lacks, as one line, or '': git merges files both sides changed without testing them together."""
    if subprocess.run(['git', 'rev-parse', '-q', '--verify', base], cwd=ROOT, capture_output=True).returncode:
        return ''
    fork = git('merge-base', 'HEAD', base).strip()
    count = int(git('rev-list', '--count', f'{fork}..{base}'))
    both = sorted(set(git('diff', '--name-only', fork, base).split()) & set(changed_files(fork)))
    return count and (f'{base} has {count} commit(s) this branch lacks' + (f'; changed on both sides: {", ".join(both)}. '
                      'Test the two together before merging' if both else '')) or ''


def changed_jobs(jobs, ref):
    """(the jobs that reach a file changed since ref, the gates they leave open)."""
    changed = changed_files(ref)
    keys = {path: 'solver/' if path.startswith('solver/') else path for path in changed}
    picked, covered = [], set()
    for name, command in jobs:
        reached = reach(test_file(name, command) or '')
        hits = {path for path, key in keys.items() if key in reached}
        if hits:
            picked.append((name, command))
            covered |= hits
    if note := behind():
        print(note)
    print(f'--changed {ref}: {len(changed)} file(s) changed; {len(picked)} of {len(jobs)} tests reach them')
    uncovered = [p for p in changed if p not in covered and p.endswith(('.mjs', '.js', '.py', '.rs'))]
    if uncovered:
        print('  no test here reaches: ' + ', '.join(uncovered))
    return picked, gates_for(changed)


def working_tree():
    """Git tree id of every file as it is now, staged or not. Committing it does not change the id."""
    index = ROOT / '.scratch/test-stamps/index'
    index.parent.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, GIT_INDEX_FILE=str(index))
    git('read-tree', 'HEAD', env=env)
    git('add', '-A', env=env)
    return git('write-tree', env=env).strip()


def green_stamp(parts, data):
    """Key of this run on this exact tree, solver binaries and export: the file a passing run leaves."""
    tree = working_tree()
    binaries = [RUST_BINARY, WASM_SOLVER_FILE]
    times = [str(path.stat().st_mtime_ns) if path.exists() else '-' for path in binaries]
    if data:  # content, not mtime: the default export is rebuilt before every run
        times += [hashlib.sha1(path.read_bytes()).hexdigest() for path in sorted((ROOT / data).rglob('*.json'))]
    return ROOT / '.scratch/test-stamps' / f"{tree}-{hashlib.sha1(chr(10).join([*times, *parts]).encode()).hexdigest()}"


def status():
    """The last passing run of each command: on this code, or the files changed since."""
    passed = {}
    for stamp in sorted((ROOT / '.scratch/test-stamps').glob('?' * 40 + '-*'), key=lambda path: path.stat().st_mtime):
        when, _, command = stamp.read_text('utf-8').partition(' | ')
        passed[command] = (stamp.name[:40], when)
    now = working_tree()
    for command, (tree, when) in passed.items():
        try:
            changed = [] if tree == now else git('diff', '--name-only', tree, now).split()
            state = f'{len(changed)} files changed since: {", ".join(changed[:6])}{", ..." if len(changed) > 6 else ""}' if changed else 'PASSED on this code'
        except subprocess.CalledProcessError:
            state = 'older code, no longer in git'
        print(f'run_tests.py {command}'.rstrip() + f'  ({when}): {state}')
    if not passed:
        print('No passing run recorded yet.')
    print('Not listed: failing runs, verify_rust, diff_rust and bench_wasm.')


def stamp_hit(stamp, force):
    if stamp.exists() and not force:
        print(f'already green on this tree ({stamp.read_text().strip()}); --force reruns')
        return True
    return False


def kill_tree(process):
    """Kill a test and everything it started (a Node solve outlives its parent otherwise)."""
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(process.pid)], capture_output=True)
    else:
        os.killpg(process.pid, 9)
    process.wait()


def discard(path):
    try:
        path.unlink()
    except PermissionError:
        pass  # Windows: another process still holds the log; the next run overwrites it.


def run_one(name, command, timeout, env, usual=None, allow_slow=False):
    """Runs one test, its output streamed to .scratch/test-logs/<name>.log (kept on failure or timeout). `usual`: seconds
    its last pass took; past twice that it is reported, past four times (2 min at least) stopped."""
    start, log = time.time(), ROOT / '.scratch/test-logs' / f'{name}.log'
    log.parent.mkdir(parents=True, exist_ok=True)
    new_group = {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == 'nt' else {'start_new_session': True}
    with open(log, 'w', encoding='utf-8', errors='replace') as out, \
            open(log.with_suffix('.stderr'), 'w', encoding='utf-8', errors='replace') as err:
        process = subprocess.Popen(command, cwd=ROOT, stdout=out, stderr=err, env=env, **new_group)
        try:
            slow, limit = max(SLOW_FLOOR, 2 * usual) if usual else timeout, timeout
            if usual and not allow_slow:
                limit = min(timeout, max(STOP_FLOOR, 4 * usual))
            try:
                code = process.wait(timeout=min(slow, limit))
            except subprocess.TimeoutExpired:
                if slow >= limit:
                    raise
                print(f'{"SLOW":>10}  {name}  still running after {slow:.0f} s, usually {usual:.0f} s'
                      f'  (log: {log.relative_to(ROOT).as_posix()})', flush=True)
                code = process.wait(timeout=limit - slow)
            ok, detail = code == 0, []
        except subprocess.TimeoutExpired:
            kill_tree(process)
            ok, detail = False, ['timeout' if limit == timeout else
                                 f'TOO SLOW: stopped after {limit:.0f} s, usually {usual:.0f} s (--allow-slow to let it finish)']
    stderr = log.with_suffix('.stderr').read_text('utf-8', errors='replace')
    discard(log.with_suffix('.stderr'))
    stdout = log.read_text('utf-8', errors='replace')
    if ok:
        discard(log)
        return name, ok, detail, '', time.time() - start
    if not detail:
        lines = (stderr or stdout).strip().splitlines()
        errors = [line for line in lines if 'Error' in line or line.startswith('FAILED')]
        detail = (errors or lines)[-1:]
    # The summary keeps one line; the full output stays in the log, so a failure needs no rerun.
    log.write_text(f'{stdout}\n--- stderr ---\n{stderr}', 'utf-8')
    return name, ok, detail, f'  (log: {log.relative_to(ROOT).as_posix()})', time.time() - start


def run_jobs(jobs, timeout, browser, data=None, stamp=None, parallel=1, chains=(), chain_env=None, not_run=(),
             gates=(), allow_slow=False):
    """Runs the jobs `parallel` at a time, slowest-first by the last recorded durations, and beside them each chain
    (browser tests) one test after another; prints each as it ends."""
    new_failures, durations_file = [], ROOT / '.scratch/test-stamps/durations.json'
    try:
        durations = json.loads(durations_file.read_text())
    except (OSError, ValueError):
        durations = {}
    jobs = sorted(jobs, key=lambda job: -durations.get(job[0], 30))
    with ThreadPoolExecutor(max_workers=parallel + len(chains)) as pool:
        def one(name, command, limit=timeout, env=None):
            _, ok, detail, log, seconds = run_one(name, command, limit, env, durations.get(name), allow_slow)
            if ok:
                durations[name] = round(seconds, 1)
            report(name, ok, detail, log, seconds, new_failures)

        def in_turn(chain):
            for name, command in chain:  # browser tests are long: say which is running; its log grows meanwhile
                print(f'{"start":>10}  {name}  (log: .scratch/test-logs/{name}.log)', flush=True)
                one(name, command, max(timeout, 1200), chain_env)
        futures = [pool.submit(in_turn, chain) for chain in chains] + [pool.submit(one, *job) for job in jobs]
        for future in as_completed(futures):
            future.result()
    durations_file.parent.mkdir(parents=True, exist_ok=True)
    durations_file.write_text(json.dumps(durations, indent=0, sort_keys=True))
    finish(new_failures, data, browser, stamp, len(jobs) + sum(map(len, chains)), not_run, gates)


def report(name, ok, detail, log, seconds, new_failures):
    known = name in KNOWN_FAILING
    label = 'pass' if ok else ('known-fail' if known else 'FAIL')
    if ok and known:
        label = 'pass (was known-fail: update tools/run_tests.py)'
    print(f'{label:>10}  {name}  {seconds:5.1f}s  {" ".join(detail)[:160] if detail else ""}{log}',
          flush=True)
    if not ok and not known:
        new_failures.append(name)


def rerun(names):
    """The commands that run only these tests again: a one-line fix once cost two more full suites. --browser runs browser
    tests alone, so the kinds are separate commands."""
    browser = [name for name in names if name in sum(BROWSER, [])]
    data = [name for name in names if name in [*NODE_DATA, *NEEDS_SOLVER]]
    plain = [name for name in names if name not in browser + data]
    return ' ; '.join(' '.join(['python tools/run_tests.py', *some, *flags])
                      for some, flags in ((plain, []), (data, ['--data']), (browser, ['--browser'])) if some)


def finish(new_failures, data, browser, stamp, count, not_run=(), gates=()):
    if not data and not browser and not any(arg.startswith('--changed') for arg in sys.argv):  # --changed already picked the data tests it reaches
        print(f'SKIPPED {len(NODE_DATA) + len(NEEDS_SOLVER)} data-dependent solver tests (Rust, stat registry):'
              ' pass --data to run them')
    print(('FAILED: ' + ', '.join(new_failures) if new_failures else 'OK')
          + (f'; NOT RUN, solver not built since its last edit: {", ".join(not_run)} (cargo build --release --manifest-path solver/Cargo.toml; '
             'tools/build_github_pages.py builds the WebAssembly one)' if not_run else '')
          + (f'; STILL TO RUN: {"; ".join(gates)}' if gates else '')
          + (f'\nAfter the fix, rerun only these: {rerun(new_failures)}' if new_failures else ''))
    if stamp and not new_failures:
        stamp.write_text(time.strftime('%Y-%m-%d %H:%M') + f', {count} tests | ' + ' '.join(sys.argv[1:]), 'utf-8')
    sys.exit(1 if new_failures else 0)


if __name__ == '__main__':
    main()
