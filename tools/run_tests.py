"""Run the project's fast test suite (Node + Python) with the arguments each test needs.

    python tools/run_tests.py                 # fast suite (~3 min)
    python tools/run_tests.py --data <export>/data   # also data-dependent solver tests
    python tools/run_tests.py exact_ordinary  # only tests whose name contains a substring

Data-dependent tests need a current Pages export (python tools/build_github_pages.py
--public --output .scratch/<dir>); a stale export trips the oracle's fixture
self-checks. Browser tests (*.cjs) are not run here; see tests/README.md.
"""
import argparse
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = '.scratch/calibration-check'

NODE = [
    'agility_optimizer', 'bounded_gate', 'branch_native_ranges', 'branch_screening', 'choice_groups',
    'deterministic-recoil-norm', 'exact_beta_pool', 'exact_ordinary_workers', 'exhaustive_attachment_gate',
    'exhaustive_screening_study', 'full-ordinary-search-pruning', 'generate_run', 'native_chart_intervals',
    'optimizer_constraints', 'optimizer_selection', 'parallel_search', 'part_comparisons', 'saved_builds',
    'scoring_bounds', 'screening_ranking_workers', 'shared_gate', 'shared_stats', 'subtree_counting',
]
NODE_WITH_ARGS = {'calibration_reference': [RUNTIME]}
NODE_FLAGS = {'v8-norm-floor': ['--jitless']}
NODE_DATA = ['exact_ordinary_bounds', 'exact_ordinary_choice_groups', 'exact_ordinary_mount_bounds',
             'scoring_fast_paths', 'exact_ordinary_native_oracle', 'exact_ordinary_awp_handling']
PYTHON = ['test_builder_server', 'test_dfttk_sync', 'test_firing_timeline', 'test_operation_prices',
          'test_scoring_runtime', 'test_shared_runtime', 'test_exhaustive_stream', 'test_recoil_generator',
          'test_special_effects']
# Known failing on 2026-12-02; see tests/README.md. Reported, but they do not fail the run.
KNOWN_FAILING = {'anytime_optimizer', 'exact_ordinary_awp_handling', 'scoring_fast_paths', 'test_exhaustive_stream',
                 'test_recoil_generator', 'test_special_effects'}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('filter', nargs='?', default='')
    parser.add_argument('--data', help='Pages export data dir for data-dependent solver tests')
    parser.add_argument('--timeout', type=int, default=300)
    args = parser.parse_args()

    jobs = [(name, ['node', f'tests/{name}.mjs']) for name in NODE + ['anytime_optimizer']]
    jobs += [(name, ['node', f'tests/{name}.mjs', *extra]) for name, extra in NODE_WITH_ARGS.items()]
    jobs += [(name, ['node', *flags, f'tests/{name}.mjs']) for name, flags in NODE_FLAGS.items()]
    if args.data:
        jobs += [(name, ['node', f'tests/{name}.mjs', args.data]) for name in NODE_DATA]
    jobs += [(name, [sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-p', f'{name}.py'])
             for name in PYTHON]
    jobs = [job for job in jobs if args.filter in job[0]]

    new_failures = []
    for name, command in jobs:
        start = time.time()
        try:
            result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True,
                                    encoding='utf-8', errors='replace', timeout=args.timeout)
            ok = result.returncode == 0
            lines = (result.stderr or result.stdout).strip().splitlines()
            errors = [line for line in lines if 'Error' in line or line.startswith('FAILED')]
            detail = '' if ok else (errors or lines)[-1:]
        except subprocess.TimeoutExpired:
            ok, detail = False, ['timeout']
        known = name in KNOWN_FAILING
        label = 'pass' if ok else ('known-fail' if known else 'FAIL')
        if ok and known:
            label = 'pass (was known-fail: update tools/run_tests.py)'
        print(f'{label:>10}  {name}  {time.time() - start:5.1f}s  {" ".join(detail)[:160] if detail else ""}',
              flush=True)
        if not ok and not known:
            new_failures.append(name)
    if not args.data:
        print('(data-dependent solver tests skipped; pass --data <export>/data)')
    print('FAILED: ' + ', '.join(new_failures) if new_failures else 'OK')
    sys.exit(1 if new_failures else 0)


if __name__ == '__main__':
    main()
