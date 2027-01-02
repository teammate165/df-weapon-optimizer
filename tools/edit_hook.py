"""Claude Code PreToolUse hook (.claude/settings.json): stop five habits that cost reruns or minutes, and name what to do instead:
hand-written find-and-replace scripts and sed -i on tracked files, a background run whose failure a pipe hides, one-off Playwright scripts,
a recursive grep through .scratch, and a git grep pattern that Git Bash rewrites.

Reads the tool call as JSON on stdin. Exit 2 blocks the call and shows stderr to the agent; anything else lets it run.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REPLACES = re.compile(r'\.replace\(|\bre\.sub\(')
SAME_FILE = re.compile(r'([\w.]+(?:\([^()]*\))?)\.write_(?:text|bytes)\(')  # an edit writes the path it reads
OPENED = re.compile(r"""\bopen\(([^,()]+), *(?:mode=)?['"]w""")  # open(p, 'w'): an edit when the command also reads p
SED = re.compile(r'\bsed\b[^|;&\n]*\s(?:-[a-zA-Z]*i\b|--in-place)')
DIRECT = re.compile(r'\bnode\b[^|;&]*browser-qa|require\([^)]*browser-qa/node_modules/playwright')
MESSAGE = """Use tools/doc_edit.py for scripted edits: it checks that each old text occurs exactly once and writes all files or none.
    import sys; sys.path.insert(0, 'tools'); from doc_edit import edit, edit_files, replace_line
    edit('path', [(old, new), ...])"""
ARGS = r"""(?:"[^"]*"|'[^']*'|[^|;&\n"'])*"""  # up to the next command; a quoted pattern may hold a |
GREP_ALL = re.compile(r'(?<!git )\bgrep\s(?=' + ARGS + r'(?<=\s)-\w*[rR])' + ARGS + r'\s\./?(?=\s|$)')
WALK = """This grep also reads .scratch, which takes minutes. Use `git grep -nE '<pattern>' -- '*.mjs' '*.rs'`: tracked files only, under a second."""
PIPED = """This background run ends in `| tail`, so its exit code is tail's: a crash is reported as success.
Start the command with `set -o pipefail;`, or write to a log and read that."""
ROOTED = re.compile(r'''\bgit grep\b(?:\s+-{1,2}[\w=-]+)*\s+["']?/''')
REWRITTEN = """Git Bash rewrites a pattern that starts with / into a Windows path, so this finds nothing. Put MSYS_NO_PATHCONV=1 before git grep."""
BROWSER = """For one look at the page use Orca's browser: bash tools/page_shot.sh <url> <width> <height> [js ...]
A scripted walk through several states: require openWorkshop from tests/site_check.cjs, which waits for the page and logs its errors."""


def folder(command, cwd):
    """Where the command's last cd leads, or cwd; None when it cannot be read from the text."""
    at = re.findall(r'''(?:^|[;&|\n(])\s*cd\s+("[^"]*"|'[^']*'|[^\s;&|)]+)''', command)
    if not at:
        return Path(cwd)
    path = os.path.expanduser(os.path.expandvars(at[-1].strip('\'"')))
    if os.name == 'nt':
        path = re.sub(r'^/([a-zA-Z])(?=/|$)', r'\1:', path)
    return None if '$' in path else Path(cwd, path)


def in_repo(path):
    return path is not None and any((at / '.git').exists() for at in (path, *path.parents))


def names_tracked_file(command, cwd, text=None):
    """Does the command (or only its part `text`) name a file git tracks? Scratch files are free to edit by hand."""
    at = folder(command, cwd)
    words = {word for word in re.findall(r'[\w./:\\-]+', text or command) if '.' in word and not word.startswith('-')}
    if not words or not in_repo(at) or not at.is_dir():
        return False
    files = [os.path.relpath(Path(at, word), at) for word in words if Path(at, word).is_file()]
    return bool(files) and bool(subprocess.run(['git', 'ls-files', '--', *files], cwd=at, capture_output=True).stdout.strip())


def blocked(command, background=False, cwd='.', powershell=False):
    """The message for a command that must not run, else None."""
    if 'doc_edit' not in command and REPLACES.search(command) and any(
            f'{path}.read_{kind}(' in command for path in SAME_FILE.findall(command) for kind in ('text', 'bytes')):
        return MESSAGE
    opened = any(re.search(r'\bopen\(' + re.escape(path) + r'''\s*(?:\)|,(?!\s*(?:mode=)?['"][wa]))''', command) for path in OPENED.findall(command))
    seds = ' '.join(call for call in re.findall(r'\bsed\b' + ARGS, command) if SED.search(call))
    if 'doc_edit' not in command and (seds and names_tracked_file(command, cwd, seds)
                                      or REPLACES.search(command) and opened and names_tracked_file(command, cwd)):
        return MESSAGE
    if not powershell and ROOTED.search(command) and 'MSYS_NO_PATHCONV=1' not in command:
        return REWRITTEN
    if background and re.search(r'\|\s*tail\b', command) and 'pipefail' not in command and 'PIPESTATUS' not in command:
        return PIPED
    if GREP_ALL.search(command) and '--exclude-dir' not in command \
            and not re.search(r'\bcd [^;&|\n]*scratch', command) and in_repo(folder(command, cwd)):
        return WALK
    if DIRECT.search(command) and 'site_check' not in command:
        return BROWSER
    return None


if __name__ == '__main__':
    event = json.load(sys.stdin)
    call = event.get('tool_input', {})
    if message := blocked(call.get('command', ''), call.get('run_in_background', False), event.get('cwd') or '.', event.get('tool_name') == 'PowerShell'):
        print(message, file=sys.stderr)
        sys.exit(2)
