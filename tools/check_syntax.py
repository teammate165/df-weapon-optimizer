"""Syntax-check the maintained JavaScript and Python: the pre-commit hook and CI guardrail.

    python tools/check_syntax.py            # every maintained file
    python tools/check_syntax.py --staged   # only files staged for commit (the pre-commit hook)

Needs only Node and Python, no local data. Retired code under */archive/ is skipped.
Enable the hook once per clone: git config core.hooksPath .githooks
"""
import argparse
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDERS = ('builder', 'tools', 'tests', 'docs/optimization')
SUFFIXES = {'.js', '.mjs', '.cjs', '.py'}


def maintained(path):
    parts = Path(path).parts
    return (Path(path).suffix in SUFFIXES and parts[0] in ('builder', 'tools', 'tests', 'docs')
            and 'archive' not in parts and 'vendor' not in parts)


def candidates(staged):
    if staged:
        names = subprocess.run(['git', 'diff', '--cached', '--name-only', '--diff-filter=ACMR'], cwd=ROOT,
                               capture_output=True, text=True, check=True).stdout.split()
    else:
        names = subprocess.run(['git', 'ls-files', '--', *FOLDERS], cwd=ROOT,
                               capture_output=True, text=True, check=True).stdout.split()
    return [name for name in names if maintained(name) and (ROOT / name).is_file()]


def check(name):
    if name.endswith('.py'):
        try:
            compile((ROOT / name).read_bytes(), name, 'exec', dont_inherit=True)
            return None
        except SyntaxError as error:
            return f'{name}:{error.lineno}: {error.msg}'
    result = subprocess.run(['node', '--check', name], cwd=ROOT, capture_output=True, text=True,
                            encoding='utf-8', errors='replace')
    return None if result.returncode == 0 else f'{name}:\n{result.stderr.strip()}'


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--staged', action='store_true', help='check only staged files')
    args = parser.parse_args()
    names = candidates(args.staged)
    with ThreadPoolExecutor(8) as pool:
        errors = [error for error in pool.map(check, names) if error]
    for error in errors:
        print(error, file=sys.stderr)
    print(f'syntax: {len(names) - len(errors)} of {len(names)} files ok')
    sys.exit(1 if errors else 0)


if __name__ == '__main__':
    main()
