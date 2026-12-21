"""Run the project's fast test suite (Node + Python) with the arguments each test needs.

    python tools/run_tests.py                 # fast suite (~3 min)
    python tools/run_tests.py --data [<export>/data] # also data-dependent solver tests (default export without a path)
    python tools/run_tests.py --changed [<ref>]      # only tests that reach a file changed since <ref> (default HEAD)
    python tools/run_tests.py exact_ordinary  # only tests whose name contains a substring
    python tools/run_tests.py --browser       # browser tests (*.cjs) on a fresh export (~2 min)

Data-dependent tests need a current Pages export (python tools/build_github_pages.py
--output .scratch/<dir>); a stale export trips the oracle's fixture
self-checks. --browser builds .scratch/browser-export, serves it and runs the browser tests
instead (Playwright and Chrome: tests/README.md).
The gitignored inputs are checked first (tools/local_inputs.py).
--changed follows each test's imports and the scripts it spawns (a test that reaches the Rust binary also
depends on solver/), and prints the gates that no test here covers (verify/diff, browser suite).
A green run stamps the tree (all files, staged or not), so the same run on an unchanged tree reports
"already green" at once; --force reruns.
"""
import hashlib
import json
import re
import argparse
import os
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import local_inputs
from local_inputs import EXPORT

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = '.scratch/calibration-check'

NODE = [
    'bounded_gate', 'build_code', 'dfapi_worker', 'branch_native_ranges', 'branch_screening', 'choice_groups',
    'deterministic-recoil-norm', 'exact_ordinary_workers', 'exhaustive_attachment_gate',
    'exhaustive_screening_study', 'full-ordinary-search-pruning', 'generate_run', 'integer_addend_fold',
    'native_chart_intervals',
    'optimizer_constraints', 'optimizer_selection', 'part_comparisons', 'proof_digest', 'saved_builds',
    'scoring_bounds', 'screening_ranking_workers', 'shared_gate', 'shared_stats', 'stat_card_layout', 'subtree_counting',
    'weapon_damage',
]
NODE_WITH_ARGS = {'calibration_reference': [RUNTIME]}
NODE_FLAGS = {'v8-norm-floor': ['--jitless']}
NODE_DATA = ['exact_ordinary_bounds', 'exact_ordinary_stat_checks', 'exact_ordinary_choice_groups', 'exact_ordinary_mount_bounds',
             'scoring_fast_paths', 'exact_ordinary_native_oracle', 'exact_ordinary_awp_handling',
             'detailed_stat_limit_order', 'detailed_stat_registry', 'stat_response_curves',
             'horizontal_speed', 'kick_preset', 'kick_score', 'perceived_recoil', 'laser_stacking', 'weapon_layers', 'coordinate_cross_check', 'stat_directions',
             'accelerated_core']
# Accelerated solver differential scoring test: needs the Rust binary (cargo build --release in solver/).
ACCELERATED = 'accelerated_scoring'
ACCELERATED_INTERFACE = 'accelerated_interface'
# Progress hook lines (--hook-ms) leave the search unchanged; the overhead timing is a manual run.
ACCELERATED_SESSION = 'accelerated_session'
# The browser's WebAssembly runner vs native: needs the wasm32-wasip1 build (see docs/github_pages.md).
ACCELERATED_WASM = 'accelerated_wasm'
ACCELERATED_WASM_FILE = ROOT / 'solver/target/wasm32-wasip1/release/accelerated.wasm'
ACCELERATED_BINARY = ROOT / 'solver/target/release' / ('accelerated.exe' if sys.platform == 'win32' else 'accelerated')
PYTHON = ['test_builder_server', 'test_dfttk_sync', 'test_firing_timeline', 'test_operation_prices',
          'test_scoring_runtime', 'test_shared_runtime', 'test_exhaustive_stream', 'test_recoil_generator',
          'test_special_effects', 'test_remove_worktree', 'test_worker_workspace', 'test_accelerated_ctrl_c', 'test_run_sweep',
          'test_run_tests_changed', 'test_deltaforceapi_map', 'test_camera_shake_profiles', 'test_weapon_damage', 'test_client_table', 'test_doc_edit', 'test_build_github_pages']
# The single list of known failures: test -> (failure, notes). Reported, but they do not
# fail the run. Browser tests are listed too, though this runner does not start them.
# When you fix one, delete its entry; `--known` prints the list.
KNOWN_FAILING = {
    'exact_ordinary_native_oracle': ('Node mode: no Node contexts for perceived recoil (the --accelerated mode passes)', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'exact_ordinary_mount_bounds': ('Node mount bounds predate the perceived recoil score', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'exact_ordinary_bounds': ('pinned Node pruned/direct results predate the perceived recoil score', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'branch_screening': ('branch bound declines perceived recoil plans', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'bounded_gate': ('no branch pruning under perceived recoil', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'full-ordinary-search-pruning': ('no guarded native manifest without the branch bound', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
    'exact_ordinary_workers': ('pinned Node certificates predate the perceived recoil score', 'Node Exact ordinary has no branch bound for the perceived recoil score (2026-12-21); removed with Node support (next plan)'),
}
# Browser tests against the served export; accelerated_workshop_browser starts its own local Workshop.
BROWSER = [['github_pages'], ['builder_ui_browser'], ['exact_ordinary_browser', '--staged'],
           ['exact_ordinary_webgpu_browser'], ['accelerated_wasm_browser'], ['preset_weights_browser'],
           ['accelerated_workshop_browser'], ['accelerated_custom_workshop_browser']]
BROWSER_EXPORT = 'browser-export'


def browser_jobs(filter_text):
    """Build and serve a fresh export; return (jobs, env, server) for the browser tests."""
    subprocess.run([sys.executable, 'tools/build_github_pages.py', '--output', f'.scratch/{BROWSER_EXPORT}'],
                   cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    server = subprocess.Popen([sys.executable, 'tools/serve_github_pages_preview.py', '--directory', '.scratch',
                               '--port', str(port)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    env = dict(os.environ, STATIC_SITE_URL=f'http://127.0.0.1:{port}/{BROWSER_EXPORT}/',
               ACCELERATED_DATA=f'.scratch/{BROWSER_EXPORT}/data')
    jobs = [(name, ['node', f'tests/{name}.cjs', *extra]) for name, *extra in BROWSER if filter_text in name]
    return jobs, env, server


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('filter', nargs='?', default='')
    default_data = str(Path(EXPORT[0]).parent)
    parser.add_argument('--data', nargs='?', const=default_data,
                        help=f'Pages export data dir for data-dependent solver tests (bare --data: {default_data})')
    parser.add_argument('--changed', nargs='?', const='HEAD', metavar='REF',
                        help='only tests reaching a file changed since REF (default HEAD); implies --data')
    parser.add_argument('--force', action='store_true', help='rerun even if this tree already passed')
    parser.add_argument('--timeout', type=int, default=300)
    parser.add_argument('--jobs', type=int, default=max(1, min(6, (os.cpu_count() or 2) // 4)),
                        help='tests run at once (default: a quarter of the CPUs, at most 6); browser tests run one at a time')
    parser.add_argument('--known', action='store_true', help='print the known failures and exit')
    parser.add_argument('--browser', action='store_true', help='run the browser tests on a fresh export instead')
    args = parser.parse_args()
    if args.known:
        for name, (failure, notes) in KNOWN_FAILING.items():
            print(f'{name}: {failure}. {notes}')
        return
    if not local_inputs.report():
        sys.exit('Set up the missing inputs first: python tools/local_inputs.py')

    if args.changed and not args.data:
        args.data = default_data
    if args.data == default_data:
        # The default export is never refreshed by anything else and goes stale; rebuilding takes ~15 s.
        subprocess.run([sys.executable, 'tools/build_github_pages.py'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    if args.browser:
        stamp = green_stamp(['browser', args.filter], None)
        if stamp_hit(stamp, args.force):
            return
        jobs, env, server = browser_jobs(args.filter)
        try:
            run_jobs(jobs, max(args.timeout, 1200), env, browser=True, stamp=stamp)
        finally:
            server.terminate()
        return
    jobs = [(name, ['node', f'tests/{name}.mjs']) for name in NODE]
    jobs += [(name, ['node', f'tests/{name}.mjs', *extra]) for name, extra in NODE_WITH_ARGS.items()]
    jobs += [(name, ['node', *flags, f'tests/{name}.mjs']) for name, flags in NODE_FLAGS.items()]
    if ACCELERATED_WASM_FILE.exists():
        jobs.append(('accelerated_wasm_imports', ['node', 'tests/accelerated_wasm_imports.mjs']))
    if args.data:
        jobs += [(name, ['node', f'tests/{name}.mjs', args.data]) for name in NODE_DATA]
        if ACCELERATED_BINARY.exists():
            jobs.append((ACCELERATED, ['node', f'tests/{ACCELERATED}.mjs', '--data', args.data]))
            jobs.append((ACCELERATED_INTERFACE, ['node', f'tests/{ACCELERATED_INTERFACE}.mjs', '--data', args.data]))
            jobs.append((ACCELERATED_SESSION, ['node', f'tests/{ACCELERATED_SESSION}.mjs', '--data', args.data, '--skip-overhead']))
            jobs.append(('accelerated_custom_objective', ['node', 'tests/accelerated_custom_objective.mjs', '--data', args.data]))
            if ACCELERATED_WASM_FILE.exists():
                jobs.append((ACCELERATED_WASM, ['node', f'tests/{ACCELERATED_WASM}.mjs', '--data', args.data]))
            else:
                print(f'(skipped {ACCELERATED_WASM}: build solver/ for --target wasm32-wasip1)')
        else:
            print(f'(skipped {ACCELERATED}: build the solver with cargo build --release in solver/)')
    jobs += [(name, [sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-p', f'{name}.py'])
             for name in PYTHON]
    jobs = [job for job in jobs if args.filter in job[0]]
    if args.changed:
        jobs = changed_jobs(jobs, args.changed)
    stamp = green_stamp([args.filter, args.data or '', *[name for name, _ in jobs]], args.data)
    if stamp_hit(stamp, args.force):
        return
    run_jobs(jobs, args.timeout, None, browser=False, data=args.data, stamp=stamp, parallel=args.jobs)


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


def changed_jobs(jobs, ref):
    changed = changed_files(ref)
    keys = {path: 'solver/' if path.startswith('solver/') else path for path in changed}
    picked, covered = [], set()
    for name, command in jobs:
        reached = reach(test_file(name, command) or '')
        hits = {path for path, key in keys.items() if key in reached}
        if hits:
            picked.append((name, command))
            covered |= hits
    print(f'--changed {ref}: {len(changed)} file(s) changed; {len(picked)} of {len(jobs)} tests reach them')
    gates = []
    if any(key == 'solver/' for key in keys.values()) or any(p.startswith('tools/accelerated') for p in changed):
        gates.append('node tools/verify_accelerated.mjs, then node tools/diff_accelerated.mjs --control <old binary>')
    if any(p.startswith('builder/') or p == 'tools/build_github_pages.py' for p in changed):
        gates.append('python tools/run_tests.py --browser')
    for gate in gates:
        print(f'  also run: {gate}')
    uncovered = [p for p in changed if p not in covered and p.endswith(('.mjs', '.js', '.py', '.rs'))]
    if uncovered:
        print('  no test here reaches: ' + ', '.join(uncovered))
    return picked


def green_stamp(parts, data):
    """Key of this run on this exact tree (every file, staged or not), solver binaries and export."""
    index = ROOT / '.scratch/test-stamps/index'
    index.parent.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, GIT_INDEX_FILE=str(index))
    git('read-tree', 'HEAD', env=env)
    git('add', '-A', env=env)
    tree = git('write-tree', env=env).strip()
    binaries = [ACCELERATED_BINARY, ACCELERATED_WASM_FILE]
    times = [str(path.stat().st_mtime_ns) if path.exists() else '-' for path in binaries]
    if data:  # content, not mtime: the default export is rebuilt before every run
        times += [hashlib.sha1(path.read_bytes()).hexdigest() for path in sorted((ROOT / data).rglob('*.json'))]
    return ROOT / '.scratch/test-stamps' / hashlib.sha1('\n'.join([tree, *times, *parts]).encode()).hexdigest()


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


def run_one(name, command, timeout, env):
    """Runs one test, its output streamed to .scratch/test-logs/<name>.log (kept on failure or timeout)."""
    start, log = time.time(), ROOT / '.scratch/test-logs' / f'{name}.log'
    log.parent.mkdir(parents=True, exist_ok=True)
    new_group = {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == 'nt' else {'start_new_session': True}
    with open(log, 'w', encoding='utf-8', errors='replace') as out, \
            open(log.with_suffix('.stderr'), 'w', encoding='utf-8', errors='replace') as err:
        process = subprocess.Popen(command, cwd=ROOT, stdout=out, stderr=err, env=env, **new_group)
        try:
            ok, detail = process.wait(timeout=timeout) == 0, []
        except subprocess.TimeoutExpired:
            kill_tree(process)
            ok, detail = False, ['timeout']
    stderr = log.with_suffix('.stderr').read_text('utf-8', errors='replace')
    log.with_suffix('.stderr').unlink()
    stdout = log.read_text('utf-8', errors='replace')
    if ok:
        log.unlink()
        return name, ok, detail, '', time.time() - start
    if not detail:
        lines = (stderr or stdout).strip().splitlines()
        errors = [line for line in lines if 'Error' in line or line.startswith('FAILED')]
        detail = (errors or lines)[-1:]
    # The summary keeps one line; the full output stays in the log, so a failure needs no rerun.
    log.write_text(f'{stdout}\n--- stderr ---\n{stderr}', 'utf-8')
    return name, ok, detail, f'  (log: {log.relative_to(ROOT).as_posix()})', time.time() - start


def run_jobs(jobs, timeout, env, browser, data=None, stamp=None, parallel=1):
    """Runs the jobs `parallel` at a time, slowest-first by the last recorded durations; prints each as it ends."""
    new_failures, durations_file = [], ROOT / '.scratch/test-stamps/durations.json'
    try:
        durations = json.loads(durations_file.read_text())
    except (OSError, ValueError):
        durations = {}
    jobs = sorted(jobs, key=lambda job: -durations.get(job[0], 30))
    with ThreadPoolExecutor(max_workers=parallel) as pool:
        def started(name, command):
            if parallel == 1:  # serial runs (the browser tests) say which test is running; its log grows meanwhile
                print(f'{"start":>10}  {name}  (log: .scratch/test-logs/{name}.log)', flush=True)
            return run_one(name, command, timeout, env)
        futures = [pool.submit(started, name, command) for name, command in jobs]
        for future in as_completed(futures):
            name, ok, detail, log, seconds = future.result()
            durations[name] = round(seconds, 1)
            report(name, ok, detail, log, seconds, new_failures)
    durations_file.parent.mkdir(parents=True, exist_ok=True)
    durations_file.write_text(json.dumps(durations, indent=0, sort_keys=True))
    finish(new_failures, data, browser, stamp, len(jobs))


def report(name, ok, detail, log, seconds, new_failures):
    known = name in KNOWN_FAILING
    label = 'pass' if ok else ('known-fail' if known else 'FAIL')
    if ok and known:
        label = 'pass (was known-fail: update tools/run_tests.py)'
    print(f'{label:>10}  {name}  {seconds:5.1f}s  {" ".join(detail)[:160] if detail else ""}{log}',
          flush=True)
    if not ok and not known:
        new_failures.append(name)


def finish(new_failures, data, browser, stamp, count):
    if not data and not browser:
        print(f'SKIPPED {len(NODE_DATA) + 5} data-dependent solver tests (Exact ordinary oracle, Accelerated):'
              ' pass --data to run them')
    print('FAILED: ' + ', '.join(new_failures) if new_failures else 'OK')
    if stamp and not new_failures:
        stamp.write_text(time.strftime('%Y-%m-%d %H:%M') + f', {count} tests')
    sys.exit(1 if new_failures else 0)


if __name__ == '__main__':
    main()
