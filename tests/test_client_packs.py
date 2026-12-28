"""Packs built from the client data alone (tools/client_packs.py), and a part only the client knows."""
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import builder_server  # noqa: E402
import client_packs  # noqa: E402
from client_packs import build_pack, entries, weapons, without_legacy  # noqa: E402
from import_client_rails import grid  # noqa: E402

M4A1, NEW_PART, NEW_WEAPON = '18010000001', '13120009999', '18010009999'
FS12 = '18030000006'


def offered(pack):
    return {i for v in pack['assembly']['socketProviders'].values() for s in v['sockets'] for i in s['optionItemIds']}


class ClientPacks(unittest.TestCase):
    def test_every_pack_is_complete(self):
        self.assertEqual(len(weapons()), 69)
        self.assertEqual(set(entries()) - set(weapons()), {FS12 + '-pump'})
        for weapon in entries():
            pack = build_pack(weapon)
            for item in offered(pack) | {r['mountedItemId'] for c in pack['assembly']['coupling'].values() for r in c['rules']}:
                self.assertIn(item, pack['parts'], weapon)
            for part in pack['parts'].values():
                for tuning in part['tuneIds']:
                    self.assertTrue(all(f['curveId'] in pack['curves'] for f in pack['tunes'][tuning]['functions']), tuning)

    def test_pump_mode_is_its_own_entry(self):
        run = lambda weapon, mode: builder_server.execute('evaluate', dict(weapon_id=weapon, mode=mode))
        stock = {mode: (run(FS12, mode), run(FS12 + '-pump', mode)) for mode in ('sol', 'mp', 'bd')}
        # Hip and ADS spread rows 13062/13063 (Warfare hip 13065), against 13060/13061 (Warfare hip 13064).
        for mode, damage, hip, ads in (('sol', 18, 2.0, 0.4), ('mp', 25, 2.5, 0.4), ('bd', 18, 2.0, 0.4)):
            pack, (semi, pump) = build_pack(FS12 + '-pump'), stock[mode]
            self.assertEqual(pack['damageByMode'][mode]['flesh'], damage)
            hip_row = pack['handling']['spreadProfiles'][f'authoring:part:{FS12}:mp:hipSpread' if mode == 'mp' else f'authoring:weapon:{FS12}:hipSpread']
            self.assertEqual(hip_row['maximumSpreadDegrees']['horizontal'], hip)
            self.assertEqual(pack['handling']['spreadProfiles'][f'authoring:weapon:{FS12}:adsSpread']['maximumSpreadDegrees']['horizontal'], ads)
            self.assertEqual((semi['stats']['weaponId'], pump['stats']['weaponId'], pump['stats']['itemId']), (FS12, FS12 + '-pump', FS12))
            self.assertAlmostEqual(semi['stats']['current']['weaponStats']['fireRateRpm'], 300, places=1)
            self.assertAlmostEqual(pump['stats']['current']['weaponStats']['fireRateRpm'], 60 / 0.85, places=1)
            self.assertEqual(pump['tier'], semi['tier'])
        self.assertEqual(build_pack(FS12 + '-pump')['firingKickProfile']['firingAnimId'], 66)
        self.assertEqual(build_pack(FS12)['firingKickProfile']['firingAnimId'], 67, 'the normal FS-12 is unchanged')
        catalog = {w['id']: w for w in builder_server.catalog()['weapons']}
        base, pump = catalog[FS12], catalog[FS12 + '-pump']
        self.assertEqual((pump['baseId'], pump['name'], pump['price'], pump['tier']), (FS12, base['name'] + ' (Pump)', base['price'], base['tier']))

    def test_rail_positions_follow_the_notch_count(self):
        self.assertEqual([grid(n) for n in (3, 5, 6, 7, 9, 11, 13, 15)],
                         [[0, 50, 3], [0, 25, 5], [10, 20, 5], [2, 16, 7], [2, 12, 9], [0, 10, 11], [2, 8, 13], [1, 7, 15]])
        stock = lambda weapon, item: build_pack(weapon)['tunes'][f'authoring:part:{item}:tune:position:0']['availability']
        m4 = stock(M4A1, '13040000104')['contexts']['3:18010000001']
        self.assertEqual((m4['min'], m4['step'], m4['max']), (2, 16, 98))
        # The MP5 stock's own tube has no notches, so its slider is off.
        self.assertEqual((stock('18020000001', '13040000190')['default']['enabled'], stock('18020000001', '13040000190')['contexts']), (False, {}))

    def test_untunable_parts_keep_their_defaults(self):
        pack = build_pack(M4A1)
        for item in set(client_packs._json('pack_extras.json').get('untunable', ())) & set(pack['parts']):
            self.assertEqual({pack['tunes'][t]['availability']['default']['enabled'] for t in pack['parts'][item]['tuneIds']}, {False})

    def test_firing_schedules_come_from_the_client(self):
        fire = lambda weapon: build_pack(weapon)['combat']['specialFire']
        an94 = fire('18010000052')['weaponProfile']['fireScheduleRules'][0]
        self.assertEqual((an94['mode'], an94['shots'], an94['rpm'], an94['sustainedRpm']), ('firstShotsRpm', 3, 1800, 600))
        kit = fire('18040000004')['itemOverrides']['13390000007']
        self.assertEqual((kit['fireScheduleRules'][0]['intervalScales'][:3], kit['requiresItemIds']), ([1.104, 1.117, 1.13], ['13120000380']))
        self.assertEqual(fire('18010000037')['itemOverrides']['13020000561']['supportedModes'], ['Single', 'Burst'])

    def test_legacy_items_are_listed_and_left_out_unless_asked(self):
        pack = build_pack('18040000004')  # QJB 201: offers the HVK Windrage Feed Kit
        self.assertEqual(pack['legacyItemIds'], ['13120000380'])
        self.assertIn('13120000380', offered(pack))
        self.assertNotIn('13120000380', offered(without_legacy(pack)))
        self.assertIn('13120000380', offered(pack), 'the cached pack itself is not changed')

    def test_expired_part_stays_blocked(self):
        self.assertTrue(build_pack('18020000010')['display']['objects']['13020000595']['selectionDisabledReason'])

    def test_monolith_replaces_the_barrel_and_keeps_its_muzzles(self):
        pack = build_pack('18040000003')
        self.assertEqual(pack['assembly']['extraOccupancy']['13120000400'], {'occupiedSocketIds': [2]})
        muzzles = lambda host: [s['optionItemIds'] for s in pack['assembly']['socketProviders'][host]['sockets'] if s['socketId'] == 6]
        self.assertEqual(muzzles('13120000400'), muzzles('13020000478'))
        self.assertNotIn('13020000626', pack['parts'])

    def test_a_part_and_a_weapon_only_the_client_has(self):
        names = ('client_frame', 'client_gunsmith', 'client_part_effects', 'client_weapons', 'client_firing_anim', 'client_rows', 'client_rails', 'pack_extras')
        files = {f'{n}.json': copy.deepcopy(client_packs._json(f'{n}.json')) for n in names}
        frame, gunsmith, numeric = (files[f'{n}.json'] for n in names[:3])
        frame['items'][NEW_PART] = {'name': 'New Magazine', 'quality': 5, 'selectable': True, 'tunes': []}
        gunsmith['sockets'][M4A1]['5'].append(NEW_PART)
        numeric['items'][NEW_PART] = {m: [['StaticAttributeReplace', 'GMagCapacity', 'Initial', 60, 'NONE'],
                                          ['StaticAttributeReplace', 'WeaponAppearanceTable.AnimId', 'Initial', 7, 'NONE']] for m in client_packs.MODES}
        frame['items'][NEW_WEAPON] = {'name': 'New Rifle', 'quality': 0, 'selectable': False, 'tunes': []}
        gunsmith['shop']['weapons'][NEW_WEAPON] = {'tier': 1, 'price': 100, 'gunsmithLimit': 100}
        with patch.object(client_packs, '_json', files.__getitem__):
            pack, catalog = build_pack(M4A1), builder_server.catalog()
        self.assertIn(NEW_PART, offered(pack))
        self.assertEqual(pack['effectsByItemId'][NEW_PART]['sol'], [
            {'operation': 'StaticAttributeReplace', 'target': 'GMagCapacity', 'modifier': 'Initial', 'value': 60, 'scope': 'NONE'}])
        self.assertEqual(pack['display']['objects'][NEW_PART]['categoryId'], 'magazine')
        self.assertEqual((catalog['names'][NEW_PART], catalog['slots'][NEW_PART]), ('New Magazine', 'magazine'))
        weapon = next(w for w in catalog['weapons'] if w['id'] == NEW_WEAPON)
        self.assertEqual((weapon['name'], weapon['category']), ('New Rifle', next(w for w in catalog['weapons'] if w['id'] == M4A1)['category']))


if __name__ == '__main__':
    unittest.main()
