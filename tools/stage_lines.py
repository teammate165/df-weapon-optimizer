"""Stage only your own changes of a file that also holds someone else's: every changed block containing a marker.

    python tools/stage_lines.py TODO.md 'Price history' ['another marker' ...]

Prints what it staged, to check before committing. A block is a run of changed lines with no unchanged line between
them, so a change right next to yours comes along: the printed text shows it.
"""
import re
import subprocess
import sys


def pick(diff, markers):
    """The diff cut down to its blocks with a marker in an added or removed line; every marker must match."""
    head, *blocks = re.split(r'(?m)^(?=@@ )', diff)
    changed = ['\n'.join(line[1:] for line in block.split('\n')[1:]) for block in blocks]
    missing = [m for m in markers if not any(m in text for text in changed)]
    if missing:
        raise ValueError(f'no changed line contains {missing}')
    kept, shift = [], 0
    for block, text in zip(blocks, changed):
        if any(m in text for m in markers):
            # git places a block without context by its new line number, which skipped blocks have shifted.
            old, removed, added = (int(n or 1) for n in re.match(r'@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@', block).groups())
            new = old + shift + (not removed) - (not added)
            kept.append(re.sub(r'\+\d+', f'+{new}', block, count=1))
            shift += added - removed
    return head + ''.join(kept)


def main(path, *markers):
    if not markers:
        sys.exit(__doc__)
    git = ['git', '-c', 'core.quotepath=off']
    diff = subprocess.run([*git, 'diff', '-U0', '--no-color', '--no-ext-diff', '--', path], capture_output=True, check=True).stdout.decode('utf-8')
    patch = pick(diff, markers)
    subprocess.run([*git, 'apply', '--cached', '--unidiff-zero', '-'], input=patch.encode('utf-8'), check=True)
    sys.stdout.buffer.write(patch.encode('utf-8'))


if __name__ == '__main__':
    main(*sys.argv[1:])
