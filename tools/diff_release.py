"""Drift review for deploy-live step 4: what a rebuilt Pages checkout changes against its HEAD (the live site),
ignoring the ?v=<version> asset tokens every release rewrites.

  python tools/diff_release.py .scratch/pages-release-<sha>

Prints new and deleted files, files with real changes, changed catalog keys and part/weapon names, and per weapon
pack the top-level keys that changed plus parts, tunes and socket options added or removed.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

TOKEN = re.compile(rb'\?v=[0-9a-f]{16}')


def git(pages, *args):
    return subprocess.run(['git', '-C', str(pages), *args], capture_output=True, check=True).stdout


def old(pages, path):
    return git(pages, 'show', f'HEAD:{path}')


def plain(content):
    """File bytes (solver.wasm is binary) without version tokens or Windows line endings."""
    return TOKEN.sub(b'', content).replace(b'\r\n', b'\n')


def options(pack):
    return {(host, s['socketId'], tuple(s.get('modes', ())), item)
            for host, provider in pack['assembly']['socketProviders'].items()
            for s in provider['sockets'] for item in s['optionItemIds']}


def main(pages):
    pages = Path(pages)
    status = [line.decode('utf-8') for line in git(pages, 'status', '--porcelain', '-uall').splitlines()]
    added = [line[3:] for line in status if line.startswith('??') or line[0] == 'A']
    deleted = [line[3:] for line in status if 'D' in line[:2]]
    changed = [line[3:] for line in status if line[:2].strip() == 'M']
    packs = {}
    real = [p for p in changed if plain(old(pages, p)) != plain((pages / p).read_bytes())]
    print(f'{len(changed)} modified, {len(real)} beyond version tokens; {len(added)} new, {len(deleted)} deleted')
    for label, paths in (('new', added), ('deleted', deleted)):
        for p in paths:
            print(f'  {label}: {p}')
    for p in real:
        if p == 'data/catalog.json':
            a, b = json.loads(old(pages, p)), json.loads((pages / p).read_text('utf-8'))
            print('  data/catalog.json keys:', sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k)))
            for k in sorted(a.get('names', {}).keys() | b.get('names', {}).keys()):
                if a['names'].get(k) != b['names'].get(k):
                    print(f'    name {k}: {a["names"].get(k)!r} -> {b["names"].get(k)!r}')
        elif p.startswith('data/weapons/'):
            a, b = json.loads(old(pages, p)), json.loads((pages / p).read_text('utf-8'))
            keys = sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k))
            notes = []
            for k in ('parts', 'tunes', 'curves'):
                plus, minus = len(b.get(k, {}).keys() - a.get(k, {}).keys()), len(a.get(k, {}).keys() - b.get(k, {}).keys())
                if plus or minus:
                    notes.append(f'{k} +{plus}/-{minus}')
            plus, minus = options(b) - options(a), options(a) - options(b)
            if plus or minus:
                notes.append(f'socket options +{sorted(i[3] for i in plus)} -{sorted(i[3] for i in minus)}')
            packs.setdefault(f'{keys}' + (f' ({"; ".join(notes)})' if notes else ''), []).append(Path(p).stem)
        else:
            print(f'  {p}')
    for summary, ids in packs.items():
        print(f'  {len(ids)} weapon pack(s) {summary}: ' + (', '.join(ids) if len(ids) <= 5 else ', '.join(ids[:5]) + ', ...'))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else sys.exit(__doc__))
