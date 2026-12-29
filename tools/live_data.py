"""The data the live site solves with right now: its deployed catalog and packs, with the prices of the last hour's trades.

    python tools/live_data.py [--out .scratch/live]      # then pass --data .scratch/live/data to a solver tool

For a report from the live site: the export's own prices can be far off (a 45-round magazine at 26,549 was 172,869 that day), and
with them a failure may not show. The page itself merges prices the same way (builder/static-worker.js). A gun has its price apart.
"""
import argparse
import io
import json
import re
import subprocess
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://teammate165.github.io'


def merge(catalog, prices):
    """Live prices over the catalog's, as the page does it. Returns how many changed."""
    changed = 0
    for weapon in catalog['weapons']:
        price = prices.get(weapon.get('baseId') or weapon['id'])
        if price is not None and price != weapon['price']:
            weapon['price'], changed = price, changed + 1
    for item in catalog['prices']:
        price = prices.get(item)
        if price is not None and price != catalog['prices'][item]:
            catalog['prices'][item], changed = price, changed + 1
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', type=Path, default=ROOT / '.scratch/live')
    out = parser.parse_args().out
    subprocess.run(['git', 'fetch', '-q', 'origin', 'main'], cwd=ROOT, check=True)
    site = subprocess.run(['git', 'archive', 'origin/main', 'data', 'solver.wasm', 'release.json', 'build-code.js'], cwd=ROOT, check=True, capture_output=True).stdout
    out.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(site)) as files:
        files.extractall(out, filter='data')
    worker = re.search(r'https://[\w.-]+\.workers\.dev', (out / 'build-code.js').read_text('utf-8'))[0]
    # Cloudflare refuses Python's own user agent.
    ask = urllib.request.Request(f'{worker}/prices.json', headers={'Origin': SITE, 'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(ask, timeout=20) as reply:
        live = json.load(reply)
    path = out / 'data/catalog.json'
    catalog = json.loads(path.read_text('utf-8'))
    changed = merge(catalog, live['prices'])
    path.write_text(json.dumps(catalog, ensure_ascii=False), encoding='utf-8', newline='\n')
    release = json.loads((out / 'release.json').read_text('utf-8'))
    print(f"{out / 'data'}: live source {release['source'][:7]}, {changed} prices changed, as of {live['updated_at']}; its solver: {out / 'solver.wasm'}")


if __name__ == '__main__':
    main()
