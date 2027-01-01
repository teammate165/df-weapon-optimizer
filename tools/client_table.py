"""Compact queries over the game-client table export (the first source of truth; .claude/skills/client-data).

  python tools/client_table.py tables <name-substring>            list matching tables with row counts
  python tools/client_table.py fields <regex>                      tables whose rows have a matching field name (cached in .scratch)
  python tools/client_table.py schema <table>                      each field: type, distinct values, samples
  python tools/client_table.py rows <table> [--where F=V|F~V ...] [--fields a,b.c] [--count F] [--full] [--limit 20]
  python tools/client_table.py find <text> [--in <table-substring>] [--limit 40]   table, row key and field of each hit
  python tools/client_table.py refs <weaponId|partItemId> [--mode sol|mp|bd]   client rows behind its pack profiles
  python tools/client_table.py name <itemId> [...]                 English names from the client localization
  python tools/client_table.py part <partItemId> [...] [--mode sol|mp|bd]   a part's name, effects (those of a switched-on laser or
                                                                   deployed bipod marked ON) and the weapons that take it
  python tools/client_table.py lua <regex> [--in <path-substring>]  readable strings around each hit in the UI scripts

In scripts: `from client_table import table; rows = table('VoidPartsTable', merged=True)` (one call, no path setup).

<table> is a path under Content without `.json` and `DataTables/` (or a unique substring; an exact table name
prefers the Operations copy over `RedirectDataTables/`). `--mode mp|bd` reads that mode's redirect copy; `--merged`
also reads the `<table>_<suffix>` tables (RecDataSet, operator CombinationTables) after it. Fields are dotted paths into a row;
`--fields` takes dotted paths or regexes over field names. A single matching row prints whole; several print cut
to one line each. `--where F=V` compares the field's string form (`V1|V2` matches either), `F~V` matches a substring. Output is one line
per row with empty values (None, '', 0, false, [], {}, enum `None`) dropped; `--full` keeps them. `--count F` prints the
distribution of F over the matching rows instead. The export root is DF_CLIENT_EXPORT, else
the newest ~/df-gamedata/export/<version>/DeltaForce/Content.
"""
import argparse
import collections
import functools
import json
import os
import re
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
    duplicate is recorded in CONFLICTS. Within a table the first row counts: WeaponAppearanceTable lists a gun's skins
    under the gun's id after its own row. WeaponFiringAnimTable is the opposite, see import_client_firing_anim.py."""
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


@functools.cache
def _paths():
    return table_paths(export_root())


def table(name, mode='sol', merged=False):
    """Rows of a client table by name (see `resolve`); with merged, the `<name>_<suffix>` variants' rows follow,
    keyed `<variant>:<row key>`."""
    paths = _paths()
    first = resolve(paths, name, mode)
    rows = dict(load_rows(paths[first]))
    if merged:
        for other in variants(paths, first.split('/')[-1], mode):
            if other != first:
                rows.update({f'{other.split("/")[-1]}:{k}': r for k, r in load_rows(paths[other]).items()})
    return rows


def empty(value):
    return value in (None, '', 0, False, [], {}, 'None') or (isinstance(value, str) and value.endswith('::None'))


def compact(value):
    """`value` without empty fields, recursively: client rows are mostly defaults."""
    if isinstance(value, dict):
        return {k: c for k, v in value.items() if not empty(c := compact(v))}
    if isinstance(value, list):
        return [compact(v) for v in value]
    return value


def hit_field(value, needle, at=''):
    """Dotted path of the first leaf whose text contains `needle`."""
    items = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else None
    if items is None:
        return at if needle in str(value) else None
    for k, v in items:
        if (found := hit_field(v, needle, f'{at}.{k}' if at else str(k))) is not None:
            return found
    return None


FIELD_CACHE = Path(__file__).resolve().parents[1] / '.scratch' / 'client_table_fields.json'


def field_index(paths):
    """{table: [row count, first row's field names]}, cached in .scratch per file (size, mtime): parsing every
    table takes ~9 s, a cache hit well under one."""
    try:
        cache = json.loads(FIELD_CACHE.read_text('utf-8'))
    except (OSError, ValueError):
        cache = {}
    out, dirty = {}, False
    for name, path in paths.items():
        stat = path.stat()
        stamp = [str(path), stat.st_size, stat.st_mtime_ns]
        entry = cache.get(name)
        if not entry or entry[0] != stamp:
            rows = load_rows(path)
            row = next(iter(rows.values()), None)
            entry, dirty = [stamp, len(rows), list(row) if isinstance(row, dict) else []], True
        out[name] = entry
    if dirty:
        FIELD_CACHE.parent.mkdir(exist_ok=True)
        FIELD_CACHE.write_text(json.dumps(out), 'utf-8')
    return {name: entry[1:] for name, entry in out.items()}


def dig(row, dotted):
    for key in dotted.split('.'):
        row = row.get(key) if isinstance(row, dict) else (row[int(key)] if isinstance(row, list) and key.isdigit() and int(key) < len(row) else None)
    return row


def short(value, width=160):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return text if len(text) <= width else text[:width] + '…'


def part_lines(items, mode):
    """What the packs give each part: display-only rows and zero additions or multipliers dropped, equal weapons grouped."""
    import client_packs
    from import_client_names import client_names
    name, found = client_names(export_root()), {item: {} for item in items}
    for weapon in client_packs.weapons():
        pack = client_packs.build_pack(weapon)
        for item in items:
            if item not in pack['parts']:
                continue
            effects = [f"{op['target'].replace('WeaponMainAttribute.MainAttrValues.', 'main ')} {op['modifier']} {op['value']}"
                       + (' ON' if op.get('scope') == 'TacticalEffective' else '')
                       for op in pack['effectsByItemId'].get(item, {}).get(mode, [])
                       if not op['target'].startswith('DisplayAttrValues') and (op['modifier'] == 'Initial' or op['value'])]
            found[item].setdefault(' | '.join(effects) or 'no effect', []).append(name(weapon) or weapon)
    for item, groups in found.items():
        yield f'{item} {name(item)} ({mode})' + ('' if groups else ': in no weapon pack')
        for effects, takers in groups.items():
            yield f'  {effects}\n    {len(takers)} weapons: ' + ', '.join(takers)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['tables', 'fields', 'schema', 'rows', 'find', 'refs', 'name', 'part', 'lua'])
    parser.add_argument('target', nargs='+')
    parser.add_argument('--where', action='append', default=[])
    parser.add_argument('--fields')
    parser.add_argument('--in', dest='within')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--mode', choices=list(MODE_PREFIX), default='sol')
    parser.add_argument('--merged', action='store_true')
    parser.add_argument('--count')
    parser.add_argument('--full', action='store_true')
    args = parser.parse_args()
    if args.command == 'name':
        from import_client_names import client_names
        name = client_names(export_root())
        for item in args.target:
            print(item, name(item))
        return
    if args.command == 'part':
        sys.stdout.reconfigure(encoding='utf-8')
        for line in part_lines(args.target, args.mode):
            print(line)
        return
    args.target = args.target[0]
    if args.command == 'lua':
        # LuaSource is compiled Lua 5.3: names, table paths and format strings survive as readable runs.
        pattern, shown = re.compile(args.target, re.I), 0
        for path in sorted((export_root() / 'LuaSource').rglob('*.lua')):
            rel = path.relative_to(export_root()).as_posix()
            if args.within and args.within.lower() not in rel.lower():
                continue
            strings = [s.decode('ascii') for s in re.findall(rb'[\x20-\x7e]{3,}', path.read_bytes())]
            hits = [i for i, s in enumerate(strings) if pattern.search(s)]
            if not hits:
                continue
            print(f'== {rel} ({len(hits)} hits)')
            for i in hits[:3]:
                print('  ' + short(' | '.join(strings[max(0, i - 8):i + 12]), 600))
            shown += 1
            if shown >= (args.limit or 8):
                break
        return
    sys.stdout.reconfigure(encoding='utf-8')
    root = export_root()
    paths = table_paths(root)
    if args.command == 'tables':
        for name in sorted(k for k in paths if args.target.lower() in k.lower())[:args.limit or 60]:
            print(name, len(load_rows(paths[name])))
        return
    if args.command == 'fields':
        pattern, prefix = re.compile(args.target, re.I), MODE_PREFIX[args.mode]
        found = collections.defaultdict(list)  # folder -> [(table, rows, matching fields)]
        for name, (count, names) in sorted(field_index(paths).items()):
            if not name.startswith(prefix) or (not prefix and name.startswith('RedirectDataTables/')):
                continue  # one mode's copies only (--mode)
            hits = [k for k in names if pattern.search(k)]
            if hits:
                found[name.rpartition('/')[0]].append((name, count, ','.join(hits[:10])))
        lines = []
        for folder, tables in found.items():
            if len(tables) > 3:  # per-weapon sibling tables (e.g. WeaponAdditiveAnimTable/*): one line
                lines.append(f'{folder}/* {len(tables)} tables, e.g. {tables[0][0].rpartition("/")[2]}: {tables[0][2]}')
            else:
                lines += [f'{n} {c} {h}' for n, c, h in tables]
        for line in lines[:args.limit or 40]:
            print(line)
        if len(lines) > (args.limit or 40):
            print(f'# {len(lines) - (args.limit or 40)} more lines (--limit)', file=sys.stderr)
        return
    if args.command == 'schema':
        name = resolve(paths, args.target, args.mode)
        rows = list(load_rows(paths[name]).values())
        print(f'# {name}: {len(rows)} rows')
        for field in rows[0] if rows else []:
            values = collections.Counter(short(r.get(field), 40) for r in rows)
            kind = type(rows[0][field]).__name__
            print(f'{field} {kind} {len(values)} distinct:', ' | '.join(v for v, _ in values.most_common(4)))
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
        where = [re.match(r'([^=~]+)([=~])(.*)', w).groups() for w in args.where]
        missing = [f for f, _, _ in where if rows and all(dig(r, f) is None for r in rows.values())]
        if missing:
            sys.exit(f'{name} rows have no field {missing}; fields: ' + ', '.join(next(iter(rows.values()))))
        fields = args.fields.split(',') if args.fields else None
        match = lambda row: all(v in str(dig(row, f)) if op == '~' else str(dig(row, f)) in v.split('|') for f, op, v in where)
        if args.count:
            counts = collections.Counter(short(dig(r, args.count), 80) for r in rows.values() if match(r))
            for value, n in counts.most_common(args.limit or 20):
                print(n, value)
            print(f'# {name}: {sum(counts.values())} of {len(rows)} rows, {len(counts)} distinct', file=sys.stderr)
            return
        hits = [(k, r) for k, r in rows.items() if match(r)]
        shown = 0
        for key, row in hits:
            if fields:  # a dotted path, else a regex over the row's field names
                body = {f: v for spec in fields for f, v in ([(spec, dig(row, spec))] if dig(row, spec) is not None
                        else [(k, v) for k, v in row.items() if re.search(spec, k, re.I)])}
            else:
                body = row
            body = body if args.full else compact(body)
            print(key, short(body, 10 ** 6 if len(hits) == 1 else 400 if fields else 300))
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
                print(name, key, hit_field(row, needle))
                shown += 1
                if shown >= (args.limit or 40):
                    return


if __name__ == '__main__':
    main()
