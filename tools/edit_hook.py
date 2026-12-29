"""Claude Code PreToolUse hook (.claude/settings.json): stop three habits that cost reruns, and name what to do instead:
hand-written find-and-replace scripts, a background run whose failure a pipe hides, and one-off Playwright scripts.

Reads the tool call as JSON on stdin. Exit 2 blocks the call and shows stderr to the agent; anything else lets it run.
"""
import json
import re
import sys

REPLACES = re.compile(r'\.replace\(|\bre\.sub\(')
SAME_FILE = re.compile(r'([\w.]+(?:\([^()]*\))?)\.write_(?:text|bytes)\(')  # an edit writes the path it reads
DIRECT = re.compile(r'\bnode\b[^|;&]*browser-qa|require\([^)]*browser-qa/node_modules/playwright')
MESSAGE = """Use tools/doc_edit.py for scripted edits: it checks that each old text occurs exactly once and writes all files or none.
    import sys; sys.path.insert(0, 'tools'); from doc_edit import edit, edit_files, replace_line
    edit('path', [(old, new), ...])"""
PIPED = """This background run ends in `| tail`, so its exit code is tail's: a crash is reported as success.
Start the command with `set -o pipefail;`, or write to a log and read that."""
BROWSER = """For one look at the page use Orca's browser: bash tools/page_shot.sh <url> <width> <height> [js ...]
A scripted walk through several states: require openWorkshop from tests/site_check.cjs, which waits for the page and logs its errors."""


def blocked(command, background=False):
    """The message for a command that must not run, else None."""
    if 'doc_edit' not in command and REPLACES.search(command) and any(
            f'{path}.read_{kind}(' in command for path in SAME_FILE.findall(command) for kind in ('text', 'bytes')):
        return MESSAGE
    if background and re.search(r'\|\s*tail\b', command) and 'pipefail' not in command and 'PIPESTATUS' not in command:
        return PIPED
    if DIRECT.search(command) and 'site_check' not in command:
        return BROWSER
    return None


if __name__ == '__main__':
    call = json.load(sys.stdin).get('tool_input', {})
    if message := blocked(call.get('command', ''), call.get('run_in_background', False)):
        print(message, file=sys.stderr)
        sys.exit(2)
