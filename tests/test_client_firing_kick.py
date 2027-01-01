"""How the firing-kick importer picks a weapon's own animation row (tools/import_client_firing_anim.py)."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from import_client_firing_anim import check_repeats, own_row  # noqa: E402

CONTINUOUS = 'EFiringAnimMode::Continue'
BASE = {'AR57': {'FiringAnimId': 70}, '汤姆逊': {'FiringAnimId': 70}, 'MG3': {'FiringAnimId': 72}}
COMBINATION = {'RM277': {'FiringAnimId': 72}}


class OwnRowTests(unittest.TestCase):
    def pick(self, row_id, tables=(BASE,), mode=CONTINUOUS):
        return own_row('1', {'FiringAnimId': row_id, 'FiringAnimMode': mode}, tables)

    def test_shared_id_takes_the_last_row(self):
        self.assertIs(self.pick(70), BASE['汤姆逊'])

    def test_part_swap_takes_the_last_row_too(self):
        data = json.loads((Path(__file__).resolve().parents[1] / 'data/client_firing_anim.json').read_text(encoding='utf8'))
        # Id 65: the first row's sideways kick is 0.1 wide, the last one's 0.4.
        self.assertEqual(data['rows']['65']['randomKick']['yaw']['max'], 0.4)

    def test_combination_row_comes_before_the_base_row(self):
        self.assertIs(self.pick(72, (COMBINATION, BASE)), COMBINATION['RM277'])

    def test_weapons_without_a_continuous_animation_have_none(self):
        self.assertIsNone(self.pick(0))
        self.assertIsNone(self.pick(70, mode='EFiringAnimMode::Single'))

    def test_a_newly_repeated_id_stops_the_import(self):
        row = lambda row_id, kick: {'FiringAnimId': row_id, 'RandomKick': kick}
        check_repeats({'a': row(70, 1), 'b': row(70, 2), 'c': row(99, 1), 'same': row(99, 1)})
        with self.assertRaises(SystemExit):
            check_repeats({'a': row(99, 1), 'b': row(99, 2)})

    def test_unresolved_rows_stop_the_import(self):
        with self.assertRaises(SystemExit):
            self.pick(99)


if __name__ == '__main__':
    unittest.main()
