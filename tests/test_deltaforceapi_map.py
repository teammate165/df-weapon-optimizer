"""data/deltaforceapi_map.json still matches the catalog: after a game update or DFTTK sync, rerun
tools/build_deltaforceapi_map.py (needs DF_API_KEY) when this fails, or build-code import stops placing parts."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import builder_server  # noqa: E402


class DeltaForceApiMapTests(unittest.TestCase):
    def test_map_points_at_catalog_items_sockets_and_tunes(self):
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        packs = [builder_server.pack(w['id']) for w in builder_server.catalog()['weapons']]
        items = {i for p in packs for i in p['parts']} | {w['id'] for w in builder_server.catalog()['weapons']}
        sockets = {}
        for p in packs:
            for host, provider in p['assembly']['socketProviders'].items():
                sockets.setdefault(host, set()).update(s['socketId'] for s in provider['sockets'])
        tunes = {t for p in packs for t in p['tunes']}
        self.assertEqual(sorted(set(amap['items'].values()) - items), [], 'mapped items missing from the catalog')
        self.assertLessEqual(set(amap['priced']), set(amap['items']))
        stale = [(h, n) for h, m in amap['sockets'].items() for n in m.values() if n not in sockets.get(h, ())]
        self.assertEqual(stale, [], 'mapped (host, socket) pairs missing from the catalog')
        self.assertEqual(sorted(t for m in amap['tunes'].values() for t in m.values() if t not in tunes), [],
                         'mapped tunes missing from the catalog')


if __name__ == '__main__':
    unittest.main()
