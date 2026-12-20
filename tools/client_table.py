"""Compact queries over the game-client table export (the first source of truth; .claude/skills/client-data).

  python tools/client_table.py tables <name-substring>            list matching tables with row counts
  python tools/client_table.py rows <table> [--where F=V ...] [--fields a,b.c] [--limit 20]
  python tools/client_table.py find <text> [--in <table-substring>] [--limit 40]
  python tools/client_table.py refs <weaponId|partItemId> [--mode sol|mp|bd]   client rows behind its pack profiles

<table> is a path under Content without `.json` and `DataTables/` (or a unique substring; an exact table name
prefers the Operations copy over `RedirectDataTables/`). `--mode mp|bd` reads that mode's redirect copy; `--merged`
also reads the `<table>_<suffix>` tables (RecDataSet, operator CombinationTables) after it. Fields are dotted paths into a row;
`--where` compares the field's string form. Output is one line per row. The export root is DF_CLIENT_EXPORT, else
the newest ~/df-gamedata/export/<version>/DeltaForce/Content.
"""
import argparse
import json
import os
import sys
from pathlib import Path


def export_root():
    if os.environ.get('DF_CLIENT_EXPORT'):
        return Path(os.environ['DF_CLIENT_EXPORT'])
    versions = sorted((Path.home() / 'df-gamedata' / 'export').glob('*/DeltaForce/Content'),
                      key=lambda p: [int(x) if x.isdigit() else x for x in p.parts[-3].split('.')])
    if not versions:
        sys.exit('No client export: set DF_CLIENT_EXPORT')
    return versions[-1]


def table_paths(root):
    # DataTables/, the R13N/<platform>/DataTables/ overlays (e.g. WeaponRecoilTable, PartsDataTable) and
    # RedirectDataTables/; keys are paths under Content with a leading `DataTables/` dropped.
    bases = [root / 'DataTables', *root.glob('R13N/*/*/DataTables'), root / 'RedirectDataTables']
    out = {}
    for base in bases:
        prefix = '' if base == root / 'DataTables' else base.relative_to(root).as_posix().removesuffix('/DataTables') + '/'
        out.update({prefix + p.relative_to(base).with_suffix('').as_posix(): p for p in base.rglob('*.json')})
    return out


def resolve(paths, name, mode='sol'):
    if name in paths:
        return name
    prefix = MODE_PREFIX[mode]
    hits = [k for k in paths if name.lower() in k.lower()]
    exact = [k for k in hits if k.lower().endswith('/' + name.lower()) or k.lower() == name.lower()]
    if len(exact) > 1:
        exact = [k for k in exact if k.startswith(prefix) and (prefix or not k.startswith('RedirectDataTables/'))]
    if len(exact) == 1 or len(hits) == 1:
        return (exact or hits)[0]
    sys.exit(f'{len(hits)} tables match {name!r}: ' + ', '.join(hits[:15]))


# Mode redirects: BP = Detonation, MP = Warfare; the unprefixed tables are Operations.
MODE_PREFIX = {'sol': '', 'mp': 'RedirectDataTables/MP/', 'bd': 'RedirectDataTables/BP/'}
CONFLICTS = []


def variants(paths, name, mode='sol'):
    """Every table named `name` or `name_<suffix>` for a mode, the WeaponBase/R13N one first."""
    prefix = MODE_PREFIX[mode]
    found = [p for p in paths if p.startswith(prefix) and (prefix or not p.startswith('RedirectDataTables/'))
             and (p.split('/')[-1] == name or p.split('/')[-1].startswith(name + '_'))]
    return sorted(found, key=lambda p: (p.split('/')[-1] != name, p))


def merged(paths, name, key, mode='sol'):
    """Rows of every variant table keyed by field `key`; a later table only fills ids it lacks, and a differing
    duplicate is recorded in CONFLICTS."""
    out = {}
    for path in variants(paths, name, mode):
        for row in load_rows(paths[path]).values():
            k = row.get(key)
            if k in out:
                if out[k] != row:
                    CONFLICTS.append((name, k, path))
                continue
            out[k] = row
    return out


def load_rows(path):
    data = json.loads(path.read_text('utf-8'))
    return data[0].get('Rows', {}) if isinstance(data, list) and data and isinstance(data[0], dict) else {}


def dig(row, dotted):
    for key in dotted.split('.'):
        row = row.get(key) if isinstance(row, dict) else (row[int(key)] if isinstance(row, list) and key.isdigit() and int(key) < len(row) else None)
    return row


def short(value, width=160):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return text if len(text) <= width else text[:width] + '…'


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['tables', 'rows', 'find', 'refs'])
    parser.add_argument('target')
    parser.add_argument('--where', action='append', default=[])
    parser.add_argument('--fields')
    parser.add_argument('--in', dest='within')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--mode', choices=list(MODE_PREFIX), default='sol')
    parser.add_argument('--merged', action='store_true')
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    root = export_root()
    paths = table_paths(root)
    if args.command == 'tables':
        for name in sorted(k for k in paths if args.target.lower() in k.lower())[:args.limit or 60]:
            print(name, len(load_rows(paths[name])))
        return
    if args.command == 'refs':
        from import_client_rows import Client  # the importer's own resolver, so the two never disagree
        for line in Client(root).refs(args.target, args.mode):
            print(*line)
        return
    if args.command == 'rows':
        name = resolve(paths, args.target, args.mode)
        names = [name]
        if args.merged:
            names += [v for v in variants(paths, name.split('/')[-1], args.mode) if v != name]
        rows = {}
        for table in names:
            rows.update({(f'{table.split("/")[-1]}:{k}' if table != name else k): r
                         for k, r in load_rows(paths[table]).items()})
        where = [w.split('=', 1) for w in args.where]
        missing = [f for f, _ in where if rows and all(dig(r, f) is None for r in rows.values())]
        if missing:
            sys.exit(f'{name} rows have no field {missing}; fields: ' + ', '.join(next(iter(rows.values()))))
        fields = args.fields.split(',') if args.fields else None
        shown = 0
        for key, row in rows.items():
            if any(str(dig(row, f)) != v for f, v in where):
                continue
            body = {f: dig(row, f) for f in fields} if fields else row
            print(key, short(body, 400 if fields else 240))
            shown += 1
            if shown >= (args.limit or 20):
                break
        print(f'# {name}: {shown} of {len(rows)} rows shown', file=sys.stderr)
        return
    needle, shown = args.target, 0
    for name, path in sorted(paths.items()):
        if args.within and args.within.lower() not in name.lower():
            continue
        text = path.read_text('utf-8')
        if needle not in text:
            continue
        for key, row in load_rows(path).items():
            if needle in json.dumps(row, ensure_ascii=False):
                print(name, key)
                shown += 1
                if shown >= (args.limit or 40):
                    return


if __name__ == '__main__':
    main()
