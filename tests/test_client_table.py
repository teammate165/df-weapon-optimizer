"""tools/client_table.py's output helpers: empty values drop out of a row, `find` names the field of a hit, and
the field-name cache rereads a changed table.

    python -m unittest discover -s tests -p test_client_table.py
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import client_table  # noqa: E402
from client_table import compact, field_index, hit_field  # noqa: E402


class ClientTableTest(unittest.TestCase):
    def test_compact_drops_empty_values(self):
        row = {'A': 0, 'B': 1.5, 'C': '', 'D': 'EWeaponType::None', 'E': {'F': None, 'G': [0, 2]}, 'H': {'I': False}}
        self.assertEqual(compact(row), {'B': 1.5, 'E': {'G': [0, 2]}})

    def test_hit_field_names_the_leaf(self):
        row = {'RecId': 18010000001, 'Parts': [{'ItemId': 13540000003}]}
        self.assertEqual(hit_field(row, '13540000003'), 'Parts.0.ItemId')
        self.assertIsNone(hit_field(row, '999'))

    def test_field_index_rereads_a_changed_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            table, cache = Path(tmp) / 'T.json', Path(tmp) / 'cache.json'
            write = lambda fields: table.write_text(json.dumps([{'Rows': {'r': dict.fromkeys(fields, 1)}}]), 'utf-8')
            saved, client_table.FIELD_CACHE = client_table.FIELD_CACHE, cache
            try:
                write(['A'])
                self.assertEqual(field_index({'T': table}), {'T': [1, ['A']]})
                write(['A', 'Bee'])
                os.utime(table, ns=(1, 1))  # a new size and mtime, even on a coarse clock
                self.assertEqual(field_index({'T': table}), {'T': [1, ['A', 'Bee']]})
            finally:
                client_table.FIELD_CACHE = saved


if __name__ == '__main__':
    unittest.main()
