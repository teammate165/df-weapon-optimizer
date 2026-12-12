"""Run the project's fast test suite (Node + Python) with the arguments each test needs.

    python tools/run_tests.py                 # fast suite (~3 min)
    python tools/run_tests.py --data <export>/data   # also data-dependent solver tests
    python tools/run_tests.py exact_ordinary  # only tests whose name contains a substring
    python tools/run_tests.py --browser       # browser tests (*.cjs) on a fresh export (~2 min)

Data-dependent tests need a current Pages export (python tools/build_github_pages.py
--output .scratch/<dir>); a stale export trips the oracle's fixture
self-checks. --browser builds .scratch/browser-export, serves it and runs the browser tests
instead (Playwright and Chrome: tests/README.md).
The gitignored inputs are checked first (tools/local_inputs.py).
"""
import argparse
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import local_inputs

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = '.scratch/calibration-check'

NODE = [
    'agility_optimizer', 'bounded_gate', 'branch_native_ranges', 'branch_screening', 'choice_groups',
    'deterministic-recoil-norm', 'exact_ordinary_workers', 'exhaustive_attachment_gate',
    'exhaustive_screening_study', 'full-ordinary-search-pruning', 'generate_run', 'integer_addend_fold',
    'native_chart_intervals',
    'optimizer_constraints', 'optimizer_selection', 'part_comparisons', 'proof_digest', 'saved_builds',
    'scoring_bounds', 'screening_ranking_workers', 'shared_gate', 'shared_stats', 'subtree_counting',
]
NODE_WITH_ARGS = {'calibration_reference': [RUNTIME]}
NODE_FLAGS = {'v8-norm-floor': ['--jitless']}
NODE_DATA = ['exact_ordinary_bounds', 'exact_ordinary_stat_checks', 'exact_ordinary_choice_groups', 'exact_ordinary_mount_bounds',
             'scoring_fast_paths', 'exact_ordinary_native_oracle', 'exact_ordinary_awp_handling',
             'detailed_stat_limit_order', 'detailed_stat_registry', 'coordinate_cross_check', 'stat_directions',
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
# Accelerated solver's port of V8 Math.exp vs Node, bit for bit: needs the exp_check binary from the same build.
ACCELERATED_EXP = 'accelerated_exp'
ACCELERATED_EXP_BINARY = ROOT / 'solver/target/release' / ('exp_check.exe' if sys.platform == 'win32' else 'exp_check')
PYTHON = ['test_builder_server', 'test_dfttk_sync', 'test_firing_timeline', 'test_operation_prices',
          'test_scoring_runtime', 'test_shared_runtime', 'test_exhaustive_stream', 'test_recoil_generator',
          'test_special_effects', 'test_remove_worktree', 'test_worker_workspace', 'test_accelerated_ctrl_c', 'test_run_sweep']
# The single list of known failures: test -> (failure, notes). Reported, but they do not
# fail the run. Browser tests are listed too, though this runner does not start them.
# When you fix one, delete its entry; `--known` prints the list.
KNOWN_FAILING = {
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
    parser.add_argument('--data', help='Pages export data dir for data-dependent solver tests')
    parser.add_argument('--timeout', type=int, default=300)
    parser.add_argument('--known', action='store_true', help='print the known failures and exit')
    parser.add_argument('--browser', action='store_true', help='run the browser tests on a fresh export instead')
    args = parser.parse_args()
    if args.known:
        for name, (failure, notes) in KNOWN_FAILING.items():
            print(f'{name}: {failure}. {notes}')
        return
    if not local_inputs.report():
        sys.exit('Set up the missing inputs first: python tools/local_inputs.py')

    if args.browser:
        jobs, env, server = browser_jobs(args.filter)
        try:
            run_jobs(jobs, max(args.timeout, 1200), env, browser=True)
        finally:
            server.terminate()
        return
    jobs = [(name, ['node', f'tests/{name}.mjs']) for name in NODE]
    jobs += [(name, ['node', f'tests/{name}.mjs', *extra]) for name, extra in NODE_WITH_ARGS.items()]
    jobs += [(name, ['node', *flags, f'tests/{name}.mjs']) for name, flags in NODE_FLAGS.items()]
    if ACCELERATED_EXP_BINARY.exists():
        jobs.append((ACCELERATED_EXP, ['node', f'tests/{ACCELERATED_EXP}.mjs', *(['--data', args.data] if args.data else [])]))
    else:
        print(f'(skipped {ACCELERATED_EXP}: build the solver with cargo build --release in solver/)')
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
    run_jobs(jobs, args.timeout, None, browser=False, data=args.data)


def run_jobs(jobs, timeout, env, browser, data=None):
    new_failures = []
    for name, command in jobs:
        start, log = time.time(), ''
        try:
            result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True,
                                    encoding='utf-8', errors='replace', timeout=timeout, env=env)
            ok = result.returncode == 0
            lines = (result.stderr or result.stdout).strip().splitlines()
            errors = [line for line in lines if 'Error' in line or line.startswith('FAILED')]
            detail = '' if ok else (errors or lines)[-1:]
            if not ok:
                # The summary keeps one line; the full output goes to a log, so a failure needs no rerun.
                path = ROOT / '.scratch/test-logs' / f'{name}.log'
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(f'{result.stdout}\n--- stderr ---\n{result.stderr}', 'utf-8')
                log = f'  (log: {path.relative_to(ROOT).as_posix()})'
        except subprocess.TimeoutExpired:
            ok, detail = False, ['timeout']
        known = name in KNOWN_FAILING
        label = 'pass' if ok else ('known-fail' if known else 'FAIL')
        if ok and known:
            label = 'pass (was known-fail: update tools/run_tests.py)'
        print(f'{label:>10}  {name}  {time.time() - start:5.1f}s  {" ".join(detail)[:160] if detail else ""}{log}',
              flush=True)
        if not ok and not known:
            new_failures.append(name)
    if not data and not browser:
        print('(data-dependent solver tests skipped; pass --data <export>/data)')
    print('FAILED: ' + ', '.join(new_failures) if new_failures else 'OK')
    sys.exit(1 if new_failures else 0)


if __name__ == '__main__':
    main()
