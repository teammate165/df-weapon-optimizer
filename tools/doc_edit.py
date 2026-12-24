"""Exact, all-or-nothing text edits for docs and code, for scripted multi-file updates (one call, many edits).

    from doc_edit import edit, replace_line
    edit('TODO.md', [(old, new), ...])          # each `old` must occur exactly once, else nothing is written
    edit_files({'a.md': [(old, new)], 'b.py': [...]})   # the same across files: one bad match writes none of them
    replace_line('docs/handoff.md', '2. **FS-12', 'new line')  # the one line starting at that unique marker

Files are read and written as UTF-8 with LF line endings.
"""
from pathlib import Path


def edit(path, pairs):
    edit_files({path: pairs})


def edit_files(edits):
    texts = {}
    for path, pairs in edits.items():
        text = Path(path).read_text(encoding='utf-8')
        for old, new in pairs:
            count = text.count(old)
            if count != 1:
                raise ValueError(f'{path}: {count} matches for {old[:80]!r}')
            text = text.replace(old, new)
        texts[path] = text
    for path, text in texts.items():
        Path(path).write_text(text, encoding='utf-8', newline='\n')


def replace_line(path, marker, new):
    """Replace from the unique `marker` to the end of its line."""
    text = Path(path).read_text(encoding='utf-8')
    if text.count(marker) != 1:
        raise ValueError(f'{path}: {text.count(marker)} matches for {marker[:80]!r}')
    start = text.index(marker)
    end = text.find('\n', start)
    end = len(text) if end < 0 else end
    Path(path).write_text(text[:start] + new + text[end:], encoding='utf-8', newline='\n')
