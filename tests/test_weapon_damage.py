"""Base damage per mode (dfttk catalog combatSummaryByMode) as a pack overlay, `damageByMode`."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))


class WeaponDamage(unittest.TestCase):
    def test_pack_overlay(self):
        import builder_server
        self.assertEqual(builder_server.pack('18010000001')['damageByMode'],
                         {'sol': {'flesh': 31, 'armor': 33, 'pellets': 1}, 'mp': {'flesh': 20, 'armor': 0, 'pellets': 1},
                          'bd': {'flesh': 31, 'armor': 33, 'pellets': 1}})

    def test_part_damage_profiles(self):
        # MK47 barrels replace the damage profile (AttackerValueId.DefaultDamageId); dfttk's build packs omit the profiles.
        import builder_server
        profiles = builder_server.pack('18010000043')['combat']['damageProfiles']
        self.assertEqual(profiles['authoring:part:13020000559:sol:damage']['baseDamage'], 45)
        self.assertEqual(profiles['authoring:part:13020000560:sol:damage']['baseArmorDamage'], 47)

    def test_every_weapon(self):
        import builder_server
        from sync_dfttk_database import load
        for wid in load('manifest.json')['weaponPacks']:
            damage = builder_server.pack(wid)['damageByMode']
            self.assertEqual(set(damage), {'sol', 'mp', 'bd'}, wid)
            self.assertTrue(all(d['flesh'] > 0 and d['pellets'] >= 1 for d in damage.values()), wid)


if __name__ == '__main__':
    unittest.main()
