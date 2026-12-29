"""Syntax-check the maintained JavaScript and Python: the pre-commit hook and CI guardrail.

Also runs the import-resolution check (tools/check_imports.mjs): `node --check` does not resolve imports,
so a commit that imports an export committed only later (30bcf10..03e204d imported fixedKickFactors and
nativeTimingTargets before 64294cc added them) passed the hook but could not run, and bisecting failed.
check_imports.mjs links, without evaluating, every module in build_github_pages.py's `modules` list plus the
Node entry points (builder_bridge, the native oracle) as
vm.SourceTextModules, so V8 itself checks each named import against the target's exports. node: builtins,
bare packages and .scratch/ (the gitignored calibration runtime) are external stubs, so CI needs no local
data. With --staged every file is read from the git index, so an export or file that exists only in the
working tree fails the commit. Takes well under a second.

Also enforces the hard word limit on the always-loaded agent instructions (CLAUDE.md, AGENTS.md):
detail belongs in .claude/reference/, reached by a pointer line.

Two more guardrails:
- Per-weapon special cases: maintained tools/ JS may not name a weapon id (an 11-digit '18...' literal), nor
  the Rust solver (solver/lean/src), nor tools/ Python compare against one,
  because fixes are global (AGENTS.md). Builder UI art (builder/) is exempt. KNOWN_WEAPON_CASES lists the
  cases that mirror the pinned calculator's own weapon-id rules; never add our own.
- TODO.md budget: at most TODO_BUDGET bytes. While it is over budget, a commit may not make it larger.
- Stylesheet (builder/style.css): colours are tokens, so a hex literal belongs in :root; and @media uses only
  the shared CSS_WIDTHS and CSS_HEIGHTS breakpoints.
- Translation function: a builder/ module that imports `t` from ui/i18n.js may not declare another `t`.
- Retired terms: a doc line added since HEAD may not use a name GLOSSARY.md retired, unless the line
  says it is history (HISTORY_WORDS). Dated records and archives (HISTORY_DOCS) are exempt.
- Doc paths: a Markdown path under docs/ named in code must exist (doc_path_errors).
- Registered tests: every tests/*.mjs, *.cjs and *.py is named in tools/run_tests.py or listed in
  UNLISTED_TESTS (helpers and files another test runs), so no test silently never runs. Retire one into
  tests/archive/.

    python tools/check_syntax.py            # every maintained file
    python tools/check_syntax.py --staged   # only files staged for commit (the pre-commit hook)
    node --experimental-vm-modules --no-warnings tools/check_imports.mjs [--staged] [--root <checkout>]

Needs only Node and Python, no local data. Retired code under */archive/ is skipped.
Enable the hook once per clone: git config core.hooksPath .githooks
"""
import argparse
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDERS = ('builder', 'tools', 'tests', 'docs/optimization')
SUFFIXES = {'.js', '.mjs', '.cjs', '.py'}
WORD_LIMITED = ('CLAUDE.md', 'AGENTS.md')
WORD_LIMIT = 100
TODO_BUDGET = 15 * 1024
WEAPON_ID = re.compile(r'''['"]18\d{9}['"]''')
# The one allowed case: the model mirrors a weapon-id rule inside the pinned calculator itself (curves.mjs
# resolve drops CPW's barrel with its handguard); pack data has no field to derive it from.
KNOWN_WEAPON_CASES = {
    ('tools/scip_mount_model.mjs', "(pack.baseWeaponId??pack.weaponId)==='18020000046'"),
}
# Python tools name weapon ids in data tables and fixtures; only branching on one (== / !=) is a special case.
# Overlay rules keyed by a weapon belong in a data table (data/pack_extras.json).
WEAPON_BRANCH = re.compile(r'''[!=]=\s*['"]18\d{9}['"]|['"]18\d{9}['"]\s*[!=]=''')
PY_WEAPON_EXEMPT = {'tools/sync_weapon_layers.py', 'tools/generate_stat_curves.py', 'tools/check_syntax.py'}  # art folders, sample plot, this list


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


def read(name, staged):
    if staged:
        result = subprocess.run(['git', 'show', f':{name}'], cwd=ROOT, capture_output=True)
        return result.stdout.decode('utf-8', 'replace') if result.returncode == 0 else ''
    return (ROOT / name).read_text(encoding='utf-8', errors='replace')


def weapon_case_errors(names, staged):
    errors = []
    for name in names:
        python = name.endswith('.py') and name.startswith('tools/') and name not in PY_WEAPON_EXEMPT
        if not (python or name.startswith('tools/') and name.endswith(('.js', '.mjs', '.cjs'))):
            continue
        for number, line in enumerate(read(name, staged).splitlines(), 1):
            if (WEAPON_BRANCH if python else WEAPON_ID).search(line) and not any(name == known and text in line
                                                   for known, text in KNOWN_WEAPON_CASES):
                errors.append(f'{name}:{number}: names a weapon id; derive the condition from pack data '
                              '(fixes are global, AGENTS.md)')
    # The Rust solver's files are not in `names` (JavaScript and Python only).
    rust = subprocess.run(['git', 'grep', '-nE', *(['--cached'] if staged else []), r'"18[0-9]{9}"', '--', 'solver/lean/src'],
                          cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if rust.returncode > 1:
        errors.append(f'solver/lean/src weapon id check failed: {rust.stderr.strip()}')
    errors += [':'.join(line.split(':', 2)[:2]) + ': names a weapon id; derive the condition from the model '
               '(fixes are global, AGENTS.md)' for line in rust.stdout.splitlines()]
    return errors


# `t` declared again: a lone or listed arrow parameter, a function parameter, a variable, or a destructured name.
SHADOWED_T = re.compile(r'''(?<![\w.$'"`])(?:t\s*=>|(?:const|let|var)\s+(?:t\s*(?:=|,|;|of\s|in\s)|[^;]*,\s*t\s*=(?!=))|(?:const|let|var)\s*[\[{][^=;]*\bt\s*[,}\]]'''
                        r'''|(?:function\s*\w*\s*)\((?:[^()]*[,{\[\s])?t\s*[,)}\]=]|\((?:[^()=]*[,{\[]\s*)?t\s*(?:[,}\]][^()]*)?\)\s*=>)''')


def shadowed_t_errors(name, text):
    """A page module that imports the translation `t` may not reuse the name: `t('...')` would call the other value."""
    if not re.search(r'import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*[\'"][^\'"]*i18n\.js', text):
        return []
    return [f'{name}:{number}: `t` is the translation function here; give this value another name'
            for number, line in enumerate(text.splitlines(), 1) if SHADOWED_T.search(line)]


CSS_WIDTHS = {760, 1100, 1300}  # max-width; the matching min-width is one more
CSS_HEIGHTS = {820}


def css_errors(text):
    errors, in_root = [], False
    for number, line in enumerate(text.splitlines(), 1):
        in_root = line.startswith(':root') or in_root and line != '}'
        if not in_root and re.search(r'[\w-]+\s*:[^;{}]*#[0-9a-fA-F]{3,8}\b[^{}]*;', line):
            errors.append(f'builder/style.css:{number}: hex colour outside :root; use or add a token')
        if line.lstrip().startswith('@media'):
            for bound, axis, size in re.findall(r'(min|max)-(width|height):\s*(\d+)px', line):
                if int(size) - (bound == 'min') not in (CSS_WIDTHS if axis == 'width' else CSS_HEIGHTS):
                    errors.append(f'builder/style.css:{number}: {bound}-{axis} {size}px is not a shared breakpoint '
                                  '(CSS_WIDTHS, CSS_HEIGHTS in tools/check_syntax.py)')
    return errors


def todo_budget_errors(staged):
    size = len(read('TODO.md', staged).encode('utf-8'))
    if size <= TODO_BUDGET:
        return []
    head = subprocess.run(['git', 'show', 'HEAD:TODO.md'], cwd=ROOT, capture_output=True)
    before = len(head.stdout) if head.returncode == 0 else 0
    if size > before:
        return [f'TODO.md: {size} bytes, over the {TODO_BUDGET}-byte budget and larger than HEAD ({before}); '
                'move measurements to the linked docs or the backlog history']
    return []


# GLOSSARY.md "Retired terms" that read as current solver names. Partition is left out: it is also an ordinary word.
RETIRED_TERMS = re.compile(r'\b(Exact ordinary|Lowest Recoil|Accelerated solver|Hardware acceleration|WebGPU starts)\b|\bAnytime (search|optimizer|method)\b', re.I)
HISTORY_WORDS = re.compile(r'\b(retired|historical|formerly|renamed|superseded|archived)\b', re.I)
HISTORY_DOCS = re.compile(r'(^|/)archive/|^docs/(superpowers|research|adr)/|^docs/sweeps/|^GLOSSARY\.md$|retro')


def retired_term_errors(diff):
    """`diff`: `git diff -U0` text; only its added lines are checked."""
    errors, name, number = [], None, 0
    for line in diff.splitlines():
        if line.startswith('+++ '):
            name = line[4:].removeprefix('b/')
        elif line.startswith('@@'):
            number = int(re.search(r'\+(\d+)', line)[1])
        elif line.startswith('+'):
            term = RETIRED_TERMS.search(line)
            if term and not HISTORY_WORDS.search(line) and not HISTORY_DOCS.search(name):
                errors.append(f'{name}:{number}: "{term[0]}" is a retired term; use the current one in GLOSSARY.md, '
                              'or say on the line that it is retired')
            number += 1
    return errors


def docs_diff(staged):
    return subprocess.run(['git', '-c', 'core.quotePath=false', 'diff', '--cached' if staged else 'HEAD', '-U0', '--no-color', '--no-ext-diff',
                           '--src-prefix=a/', '--dst-prefix=b/', '--diff-filter=ACMR', '--', '*.md'],
                          cwd=ROOT, capture_output=True, check=True).stdout.decode('utf-8', 'replace')


DOC_PATH = r'docs/[A-Za-z0-9_./-]+\.md'


def doc_path_errors(lines, tracked):
    """`lines`: `git grep -no` output (file:line:path); `tracked`: the files in the repo."""
    return [f'{name}:{number}: {path} does not exist' for name, number, path in (line.split(':', 2) for line in lines)
            if path not in tracked]


def missing_doc_paths(staged):
    found = subprocess.run(['git', 'grep', '-noE', *(['--cached'] if staged else []), DOC_PATH, '--', 'tools', 'tests', 'builder',
                            'solver/lean/src', '.github', ':!tests/test_check_syntax.py'],
                           cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if found.returncode > 1:
        return [f'doc path check failed: {found.stderr.strip()}']
    tracked = subprocess.run(['git', 'ls-files', '--', 'docs'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split('\n')
    return doc_path_errors(found.stdout.splitlines(), set(tracked))


# Test files tools/run_tests.py does not name, and why: a shared helper, or run by the listed test.
UNLISTED_TESTS = {
    'site_check.cjs': 'helper shared by the browser tests',
    'oracle_stat_fixtures.mjs': 'fixture data shared by native_oracle and detailed_stat_registry',
    'native_oracle.mjs': 'run by tools/verify_rust.mjs (sharded) and tools/run_sweep.py',
    'rust_bounds.mjs': 'run by tools/verify_rust.mjs',
    'rust_impossible_limits.mjs': 'run by tools/verify_rust.mjs',
    'trade_tree.mjs': 'run by hand after a solver change (solver-experiment skill)',
    'random_trades.mjs': 'run by hand against an older solver (solver-experiment skill)',
    'special_effects.mjs': 'run by test_special_effects.py',
    'timed_recoil.mjs': 'run by test_recoil_generator.py',
}


def unregistered_test_errors(staged):
    if staged:
        listing = subprocess.run(['git', 'ls-files', '--cached', 'tests'], cwd=ROOT, capture_output=True, text=True).stdout.split()
        files = [Path(name) for name in listing]
    else:
        files = [path.relative_to(ROOT) for path in (ROOT / 'tests').iterdir()]
    runner = read('tools/run_tests.py', staged)
    return [f'{path.as_posix()}: not run by tools/run_tests.py; add it to a test list there, list it in '
            'UNLISTED_TESTS (tools/check_syntax.py) with the test that runs it, or move it to tests/archive/'
            for path in files if len(path.parts) == 2 and path.suffix in ('.mjs', '.cjs', '.py')
            and path.name not in UNLISTED_TESTS and f"'{path.stem}'" not in runner]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--staged', action='store_true', help='check only staged files')
    args = parser.parse_args()
    names = candidates(args.staged)
    with ThreadPoolExecutor(8) as pool:
        imports = pool.submit(import_errors, args.staged)
        errors = [error for error in pool.map(check, names) if error]
        imports_failed, imports_report = imports.result()
    limit_errors = (word_limit_errors() + weapon_case_errors(names, args.staged) + todo_budget_errors(args.staged)
                    + unregistered_test_errors(args.staged) + missing_doc_paths(args.staged) + css_errors(read('builder/style.css', args.staged))
                    + [error for name in names if name.startswith('builder/') for error in shadowed_t_errors(name, read(name, args.staged))]
                    + retired_term_errors(docs_diff(args.staged)))
    for error in errors:
        print(error, file=sys.stderr)
    for error in limit_errors:
        print(error, file=sys.stderr)
    print(f'syntax: {len(names) - len(errors)} of {len(names)} files ok')
    print(imports_report, file=sys.stderr if imports_failed else sys.stdout)
    print(f'word limit, weapon ids, TODO budget, registered tests, doc paths, stylesheet, shadowed t, retired terms: {"ok" if not limit_errors else f"{len(limit_errors)} errors"}')
    sys.exit(1 if errors or limit_errors or imports_failed else 0)


if __name__ == '__main__':
    main()
