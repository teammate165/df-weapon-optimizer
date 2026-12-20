"""tools/client_table.py's output helpers: empty values drop out of a row, and `find` names the field of a hit.

    python -m unittest discover -s tests -p test_client_table.py
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from client_table import compact, hit_field  # noqa: E402


class ClientTableTest(unittest.TestCase):
    def test_compact_drops_empty_values(self):
        row = {'A': 0, 'B': 1.5, 'C': '', 'D': 'EWeaponType::None', 'E': {'F': None, 'G': [0, 2]}, 'H': {'I': False}}
        self.assertEqual(compact(row), {'B': 1.5, 'E': {'G': [0, 2]}})

    def test_hit_field_names_the_leaf(self):
        row = {'RecId': 18010000001, 'Parts': [{'ItemId': 13540000003}]}
        self.assertEqual(hit_field(row, '13540000003'), 'Parts.0.ItemId')
        self.assertIsNone(hit_field(row, '999'))


if __name__ == '__main__':
    unittest.main()
