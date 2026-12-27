"""Claude Code PreToolUse hook (.claude/settings.json): stop hand-written find-and-replace scripts, name tools/doc_edit.py.

Reads the tool call as JSON on stdin. Exit 2 blocks the call and shows stderr to the agent; anything else lets it run.
"""
import json
import re
import sys

REPLACES = re.compile(r'\.replace\(|\bre\.sub\(')
WRITES = re.compile(r'\.write_(?:text|bytes)\(')
MESSAGE = """Use tools/doc_edit.py for scripted edits: it checks that each old text occurs exactly once and writes all files or none.
    import sys; sys.path.insert(0, 'tools'); from doc_edit import edit, edit_files, replace_line
    edit('path', [(old, new), ...])"""


def blocked(command):
    return bool(REPLACES.search(command) and WRITES.search(command)) and 'doc_edit' not in command


if __name__ == '__main__':
    if blocked(json.load(sys.stdin).get('tool_input', {}).get('command', '')):
        print(MESSAGE, file=sys.stderr)
        sys.exit(2)
