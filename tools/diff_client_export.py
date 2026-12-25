"""Row-level differences between two game-client exports: the first look at a patch or hotfix.

    python tools/diff_client_export.py <old export> <new export> [--limit 12]

An export is a folder holding DeltaForce/Content. Prints each changed table's added, removed and changed rows with the
fields that moved, then the files on one side only, grouped by folder (a whole folder there usually means the two exports
used different patterns, not a game change).
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path


def flat(value, path=''):
    if isinstance(value, dict) and value:
        return {k: v for key, item in value.items() for k, v in flat(item, f'{path}.{key}' if path else key).items()}
    if isinstance(value, list) and value:
        return {k: v for i, item in enumerate(value) for k, v in flat(item, f'{path}[{i}]').items()}
    return {path: value}


def rows(path):
    """{row key: row}: every object's Rows, or the object itself when it has none."""
    data, out = json.loads(path.read_text(encoding='utf-8-sig')), {}
    for i, item in enumerate(data if isinstance(data, list) else [data]):
        table = item.get('Rows') if isinstance(item, dict) else None
        out.update(table if isinstance(table, dict) else {f'#{i}': item})
    return out


def compare(old, new):
    """(added keys, removed keys, {key: {field: (old, new)}})."""
    changed = {}
    for key in old.keys() & new.keys():
        if old[key] != new[key]:
            a, b = flat(old[key]), flat(new[key])
            changed[key] = {f: (a.get(f), b.get(f)) for f in sorted(a.keys() | b.keys()) if a.get(f) != b.get(f) or (f in a) != (f in b)}
    return sorted(new.keys() - old.keys()), sorted(old.keys() - new.keys()), changed


def self_check():
    added, removed, changed = compare({'a': {'x': [1, 2]}, 'b': {}}, {'a': {'x': [1, 3]}, 'c': {}})
    assert (added, removed, changed) == (['c'], ['b'], {'a': {'x[1]': (2, 3)}})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('old', type=Path)
    parser.add_argument('new', type=Path)
    parser.add_argument('--limit', type=int, default=12, help='rows printed per table')
    args = parser.parse_args()
    self_check()
    sides = []
    for root in (args.old, args.new):
        base = root / 'DeltaForce' / 'Content'
        if not base.is_dir():
            sys.exit(f'no DeltaForce/Content in {root}')
        sides.append({p.relative_to(base).as_posix(): p for p in base.rglob('*') if p.is_file()})
    old, new = sides
    differ = [n for n in sorted(old.keys() & new.keys())
              if old[n].stat().st_size != new[n].stat().st_size or old[n].read_bytes() != new[n].read_bytes()]
    print(f'{len(old)} old files, {len(new)} new, {len(differ)} differ')
    for name in differ:
        print(f'\n{name}')
        if not name.endswith('.json'):
            print('  (not a table)')
            continue
        added, removed, changed = compare(rows(old[name]), rows(new[name]))
        print(f'  {len(added)} added, {len(removed)} removed, {len(changed)} changed')
        for label, keys in (('+', added), ('-', removed)):
            if keys:
                print(f'  {label} ' + ', '.join(keys[:args.limit]) + (' ...' if len(keys) > args.limit else ''))
        for key in sorted(changed)[:args.limit]:
            print(f'  ~ {key}: ' + '; '.join(f'{f} {a!r} -> {b!r}' for f, (a, b) in list(changed[key].items())[:6])[:400])
        if len(changed) > args.limit:
            print('  most changed fields: ' + ', '.join(f'{f} x{n}' for f, n in Counter(f for c in changed.values() for f in c).most_common(8)))
    for label, names in (('only in old', old.keys() - new.keys()), ('only in new', new.keys() - old.keys())):
        print(f'\n{label}: {len(names)} files')
        for folder, count in Counter('/'.join(n.split('/')[:-1][:4]) for n in names).most_common(25):
            print(f'  {count:5} {folder}')


if __name__ == '__main__':
    main()
