"""Check, and in a git worktree provide, the gitignored inputs that builds and tests read.

    python tools/local_inputs.py           # copy missing inputs from the primary checkout, build the default export
    python tools/local_inputs.py --check   # report only; exit 1 if anything is missing

The primary checkout must be set up first (docs/builder/development_environment.md).
Inputs are copied, not linked, so removing a worktree never reaches the primary copy.
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# (path, how to create it in the primary checkout). Copied into worktrees in this order.
INPUTS = [
    ('delta_force_weapons.sqlite', 'download the SQLite dataset linked in .claude/reference/research.md to the repo root'),
    ('.scratch/calibration-check', 'python tools/verify_calibration_reference.py'),
    ('data/stat_curves/responses.json', 'python tools/generate_stat_curves.py (needs matplotlib)'),
]
# Copied when the primary checkout has them, never required: Playwright for the browser tests (~19 MB) and the certificate
# baselines of tools/verify_rust.mjs and tools/bench_wasm.mjs, which fail without them.
OPTIONAL = ['.scratch/browser-qa/node_modules', '.scratch/rust/bench-baseline.json', '.scratch/rust/site-baseline.json',
            '.scratch/rust/all-round-baseline.json', '.scratch/rust/all-round-baseline-bd.json']
# Built from this checkout's own code, never copied.
EXPORT = ('.scratch/github-pages-site/data/catalog.json', 'python tools/build_github_pages.py')


def primary_checkout(root=ROOT):
    common = subprocess.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'],
                            cwd=root, capture_output=True, text=True, check=True).stdout.strip()
    return Path(common).parent


def missing(root=ROOT):
    return [(path, setup) for path, setup in INPUTS + [EXPORT] if not (Path(root) / path).exists()]


def provide(root=ROOT):
    """Copy missing inputs from the primary checkout into the checkout at root, then build its export."""
    root = Path(root).resolve()
    primary = primary_checkout(root)
    for path in [path for path, _ in INPUTS] + OPTIONAL:
        target, source = root / path, primary / path
        if target.exists() or primary == root or not source.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree if source.is_dir() else shutil.copy2)(source, target)
        print(f'copied {path} from {primary}')
    if not (root / EXPORT[0]).exists() and all((root / path).exists() for path, _ in INPUTS):
        subprocess.run([sys.executable, 'tools/build_github_pages.py'], cwd=root, check=True)


def report(root=ROOT):
    gaps = missing(root)
    for path, setup in gaps:
        print(f'missing {path}: {setup}')
    return not gaps


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--check', action='store_true', help='report only')
    args = parser.parse_args()
    if not args.check:
        provide()
    sys.exit(0 if report() else 1)
