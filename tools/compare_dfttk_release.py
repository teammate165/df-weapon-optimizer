"""Find model changes between the committed dfttk cache (old) and the working-tree cache (new).

python tools/compare_dfttk_release.py [--ref HEAD] [--out .scratch/dfttk-release] [--stock-only] [--old-export DIR]

Scores every stock weapon, and every root-socket option mounted alone, in bd/sol/mp through the
Workshop's evaluate path on both caches, then prints each group of changed fields with the
weapon:part pairs it hits. A full run is ~14k evaluations per side (about 30 min); --stock-only takes
seconds. --old-export also builds a Pages export from the old cache, for old-vs-new certificates.
"""
import argparse
import concurrent.futures
import io
import json
import subprocess
import sys
import tarfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODES = ('bd', 'sol', 'mp')


def use_cache(cache):
    sys.path.insert(0, str(ROOT / 'tools'))
    import sync_dfttk_database
    sync_dfttk_database.CACHE = Path(cache)  # builder_server and the Pages build read packs through it


def evaluate(cache, out, stock_only):
    use_cache(cache)
    import builder_server as server
    jobs = [(wid, mode, None) for wid in server.MANIFEST['weaponPacks'] for mode in MODES]
    if not stock_only:
        for wid, spec in server.MANIFEST['weaponPacks'].items():
            root = server.assemble(spec)['assembly']['socketProviders'].get(wid, {}).get('sockets', [])
            jobs += [(wid, mode, [{'slotPath': str(s['socketId']), 'itemId': item}])
                     for s in root for item in s.get('optionItemIds', []) for mode in MODES]

    def one(job):
        wid, mode, config = job
        key = f"{wid}|{mode}|{config[0]['itemId'] if config else 'stock'}"
        try:
            stats = server.execute('evaluate', dict(weapon_id=wid, mode=mode, **({'config': config} if config else {})))
            return key, stats['stats']['current']
        except Exception as exc:  # an error is a result too: compared across caches, never hidden
            return key, dict(error=str(exc))

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        results = dict(pool.map(one, jobs))
    Path(out).write_text(json.dumps(dict(data_version=server.MANIFEST['dataVersion'], results=results)), 'utf-8')


def changed_paths(a, b, path=''):
    if isinstance(a, dict) and isinstance(b, dict):
        return {p for k in set(a) | set(b) for p in changed_paths(a.get(k), b.get(k), f'{path}/{k}')}
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return {p for x, y in zip(a, b) for p in changed_paths(x, y, path + '[*]')}
    return set() if a == b else {path}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--ref', default='HEAD', help='git ref holding the old data/dfttk')
    parser.add_argument('--out', type=Path, default=ROOT / '.scratch/dfttk-release')
    parser.add_argument('--stock-only', action='store_true')
    parser.add_argument('--old-export', type=Path, help='also build a Pages export from the old cache here')
    parser.add_argument('--evaluate', nargs=2, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.evaluate:
        return evaluate(*args.evaluate, args.stock_only)

    old = args.out / 'old'
    archive = subprocess.run(['git', '-C', str(ROOT), 'archive', args.ref, 'data/dfttk'], capture_output=True, check=True).stdout
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(old, filter='data')
    caches = {'old': old / 'data/dfttk', 'new': ROOT / 'data/dfttk'}
    if args.old_export:
        code = ('import runpy,sys; sys.path.insert(0,"tools"); import sync_dfttk_database as s; from pathlib import Path; '
                f's.CACHE=Path({str(caches["old"])!r}); '
                f'sys.argv=["build_github_pages.py","--public","--output",{str(args.old_export)!r}]; '
                'runpy.run_path("tools/build_github_pages.py",run_name="__main__")')
        subprocess.run([sys.executable, '-c', code], cwd=ROOT, check=True)
    flags = ['--stock-only'] if args.stock_only else []
    # One process per cache: builder_server reads the manifest when it is imported.
    runs = [subprocess.Popen([sys.executable, __file__, '--evaluate', str(cache), str(args.out / f'{side}.json'), *flags])
            for side, cache in caches.items()]
    if any(run.wait() for run in runs):
        sys.exit('evaluation failed')
    a, b = (json.loads((args.out / f'{side}.json').read_text('utf-8')) for side in caches)
    assert a['results'].keys() == b['results'].keys(), 'the two caches list different weapon/part options'
    groups = defaultdict(set)
    for key, value in a['results'].items():
        paths = changed_paths(value, b['results'][key])
        if paths:
            wid, mode, item = key.split('|')
            groups[tuple(sorted(paths))].add(f'{wid}:{item}')
    errors = sum('error' in v for v in b['results'].values())
    print(f"{a['data_version']} -> {b['data_version']}: {len(a['results'])} evaluations per side, {errors} errors in new")
    for paths, pairs in sorted(groups.items(), key=lambda g: -len(g[1])):
        print(f'{len(pairs)} weapon:part pairs change {", ".join(paths[:6])}{" ..." if len(paths) > 6 else ""}')
        print('    ' + ' '.join(sorted(pairs)[:12]) + (' ...' if len(pairs) > 12 else ''))
    if not groups:
        print('no evaluation output changed')


if __name__ == '__main__':
    main()
