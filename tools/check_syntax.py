"""Syntax-check the maintained JavaScript and Python: the pre-commit hook and CI guardrail.

Also runs the import-resolution check (tools/check_imports.mjs): `node --check` does not resolve imports,
so a commit that imports an export committed only later (30bcf10..03e204d imported fixedKickFactors and
nativeTimingTargets before 64294cc added them) passed the hook but could not run, and bisecting failed.
check_imports.mjs links, without evaluating, every module in build_github_pages.py's `modules` list plus the
Node entry points (builder_bridge, exact_ordinary_node_pool, exact_ordinary_thread, the native oracle) as
vm.SourceTextModules, so V8 itself checks each named import against the target's exports. node: builtins,
bare packages and .scratch/ (the gitignored calibration runtime) are external stubs, so CI needs no local
data. With --staged every file is read from the git index, so an export or file that exists only in the
working tree fails the commit. Takes well under a second.

Also enforces the hard word limit on the always-loaded agent instructions (CLAUDE.md, AGENTS.md):
detail belongs in .claude/reference/, reached by a pointer line.

    python tools/check_syntax.py            # every maintained file
    python tools/check_syntax.py --staged   # only files staged for commit (the pre-commit hook)
    node --experimental-vm-modules --no-warnings tools/check_imports.mjs [--staged] [--root <checkout>]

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
WORD_LIMITED = ('CLAUDE.md', 'AGENTS.md')
WORD_LIMIT = 100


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


def import_errors(staged):
    command = ['node', '--experimental-vm-modules', '--no-warnings', 'tools/check_imports.mjs']
    result = subprocess.run(command + (['--staged'] if staged else []), cwd=ROOT, capture_output=True, text=True,
                            encoding='utf-8', errors='replace')
    return result.returncode != 0, (result.stderr + result.stdout).strip()


def word_limit_errors():
    errors = []
    for name in WORD_LIMITED:
        words = len((ROOT / name).read_text(encoding='utf-8').split())
        if words >= WORD_LIMIT:
            errors.append(f'{name}: {words} words; keep it under {WORD_LIMIT} '
                          '(move detail into .claude/reference/ behind a pointer line)')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--staged', action='store_true', help='check only staged files')
    args = parser.parse_args()
    names = candidates(args.staged)
    with ThreadPoolExecutor(8) as pool:
        imports = pool.submit(import_errors, args.staged)
        errors = [error for error in pool.map(check, names) if error]
        imports_failed, imports_report = imports.result()
    limit_errors = word_limit_errors()
    for error in errors:
        print(error, file=sys.stderr)
    for error in limit_errors:
        print(error, file=sys.stderr)
    print(f'syntax: {len(names) - len(errors)} of {len(names)} files ok')
    print(imports_report, file=sys.stderr if imports_failed else sys.stdout)
    print(f'word limit: {len(WORD_LIMITED) - len(limit_errors)} of {len(WORD_LIMITED)} files ok')
    sys.exit(1 if errors or limit_errors or imports_failed else 0)


if __name__ == '__main__':
    main()
