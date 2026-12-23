"""data/deltaforceapi_map.json still matches the catalog: after a game update or DFTTK sync, rerun
tools/build_deltaforceapi_map.py (needs DF_API_KEY) when this fails, or build-code import stops placing parts."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import build_deltaforceapi_map  # noqa: E402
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

    def test_every_bundled_part_imports(self):
        """A part a coupling rule mounts comes with codes too: unknown to the map, it would fail the whole import.
        Void (虚空) and unnamed parts can't be matched by name; the builder takes them by the API's name and quality."""
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        bundled = {r['mountedItemId'] for w in builder_server.catalog()['weapons']
                   for c in builder_server.pack(w['id'])['assembly']['coupling'].values() for r in c['rules']}
        name = build_deltaforceapi_map.client_name  # the API match is by name, and some parts share one
        known = {name(i) for i in [*amap['items'].values(), *filter(None, amap['internal'].values())]}
        self.assertEqual(sorted(i for i in bundled if name(i) and '虚空' not in name(i) and name(i) not in known), [])

    def test_built_in_sockets_match_the_catalog(self):
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        self.assertEqual(amap['builtInSockets'], build_deltaforceapi_map.built_in_sockets(set(amap['items'].values())))

    def test_changed_slots_reports_lost_and_moved_slots(self):
        old = {'sockets': {'w': {'a': 1, 'b': 2, 'c': 3}}, 'socketsAny': {'a': 1}}
        new = {'sockets': {'w': {'b': 9}}, 'socketsAny': {'a': 1}}
        self.assertEqual(build_deltaforceapi_map.changed_slots(old, new), [('w', 'b', 2, 9), ('w', 'c', 3, None)])


if __name__ == '__main__':
    unittest.main()
