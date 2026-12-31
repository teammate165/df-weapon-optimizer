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

    def test_every_calibration_of_a_mapped_part_imports(self):
        """One unmapped calibration fails the whole import (Cardinal Stable Stock on a CI-19 code, 2026-12-24)."""
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        names, mapped, missing = builder_server.catalog()['names'], set(amap['items'].values()), set()
        for w in builder_server.catalog()['weapons']:
            for pid, part in builder_server.pack(w['id'])['parts'].items():
                if pid in mapped and set(part.get('tuneIds') or []) - set(amap['tunes'].get(pid, {}).values()):
                    missing.add(f'{pid} {names.get(pid)}')
        self.assertEqual(sorted(missing), [])

    def test_every_selectable_part_and_its_slot_import(self):
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        client, mapped = build_deltaforceapi_map.client_packs._json('client_frame.json')['items'], set(amap['items'].values())
        numbers, parts, slots = set(amap['socketsAny'].values()), set(), set()
        for w in builder_server.catalog()['weapons']:
            for host, provider in builder_server.pack(w['id'])['assembly']['socketProviders'].items():
                for s in provider['sockets']:
                    chosen = {i for i in s['optionItemIds'] if client.get(i, {}).get('selectable')}
                    parts |= chosen - mapped
                    if chosen and s['socketId'] not in numbers | set(amap['sockets'].get(host, {}).values()):
                        slots.add((host, s['socketId']))
        self.assertEqual((sorted(parts), sorted(slots)), ([], []))

    def test_match_tunes_with_one_range_by_name_then_stats(self):
        def api(i, name, target):
            return {'id': i, 'name': name, 'min': 0, 'max': 100, 'functions': [{'targetAttribute': target}]}

        def ours(target):
            return {'range': {'minValue': 0, 'maxValue': 100}, 'functions': [{'target': target}]}
        match = build_deltaforceapi_map.match_tunes
        # Names that differ from ours, and two sliders sharing one name in the other order.
        self.assertEqual(match([api('a', 'Cheek Pad Placement', 'Breath'), api('b', 'Stock Pad Placement', 'Kick')],
                               {'p:tune:cheekRestPosition:0': ours('Breath'), 'p:tune:stockPadPosition:1': ours('Kick')}),
                         {'a': 'p:tune:cheekRestPosition:0', 'b': 'p:tune:stockPadPosition:1'})
        self.assertEqual(match([api('a', 'Position', 'Breath'), api('b', 'Position', 'Kick')],
                               {'p:tune:position:0': ours('Kick'), 'p:tune:position:1': ours('Breath')}),
                         {'a': 'p:tune:position:1', 'b': 'p:tune:position:0'})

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

    def test_built_in_slots_that_carry_attachments_are_mapped(self):
        """The AUG's top rail: without its slot, codes with a sight on it neither import nor get made (2026-12-31)."""
        amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
        mapped, numbers, missing = set(amap['items'].values()), set(amap['socketsAny'].values()), set()
        for w in builder_server.catalog()['weapons']:
            providers = builder_server.pack(w['id'])['assembly']['socketProviders']
            for host, provider in providers.items():
                for s in provider['sockets']:
                    carries = any(mapped & set(child['optionItemIds']) for i in s['optionItemIds'] if i not in mapped
                                  for child in providers.get(i, {}).get('sockets', []))
                    if carries and s['socketId'] not in numbers | set(amap['sockets'].get(host, {}).values()):
                        missing.add((host, s['socketId']))
        self.assertEqual(sorted(missing), [])

    def test_changed_slots_reports_lost_and_moved_slots(self):
        old = {'sockets': {'w': {'a': 1, 'b': 2, 'c': 3}}, 'socketsAny': {'a': 1}}
        new = {'sockets': {'w': {'b': 9}}, 'socketsAny': {'a': 1}}
        self.assertEqual(build_deltaforceapi_map.changed_slots(old, new), [('w', 'b', 2, 9), ('w', 'c', 3, None)])


if __name__ == '__main__':
    unittest.main()
