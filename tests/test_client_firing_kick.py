"""How the firing-kick importer picks a weapon's own animation row (tools/import_client_firing_anim.py)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from import_client_firing_anim import own_row  # noqa: E402

CONTINUOUS = 'EFiringAnimMode::Continue'
BASE = {'AR57': {'FiringAnimId': 70}, '汤姆逊': {'FiringAnimId': 70}, 'MG3': {'FiringAnimId': 72}}
COMBINATION = {'RM277': {'FiringAnimId': 72}}


class OwnRowTests(unittest.TestCase):
    def pick(self, row_id, name, tables=(BASE,), mode=CONTINUOUS):
        return own_row('1', name, {'FiringAnimId': row_id, 'FiringAnimMode': mode}, tables)

    def test_shared_id_takes_the_row_in_the_weapon_name(self):
        self.assertIs(self.pick(70, 'AR57突击步枪'), BASE['AR57'])
        self.assertIs(self.pick(70, '汤姆逊冲锋枪'), BASE['汤姆逊'])

    def test_combination_row_comes_before_the_base_row(self):
        self.assertIs(self.pick(72, 'RM277突击步枪', (COMBINATION, BASE)), COMBINATION['RM277'])

    def test_weapons_without_a_continuous_animation_have_none(self):
        self.assertIsNone(self.pick(0, 'QSZ92G'))
        self.assertIsNone(self.pick(70, 'M700', mode='EFiringAnimMode::Single'))

    def test_unresolved_rows_stop_the_import(self):
        for row_id, name in ((70, 'Unknown'), (99, 'AR57突击步枪')):
            with self.assertRaises(SystemExit):
                self.pick(row_id, name)


if __name__ == '__main__':
    unittest.main()
