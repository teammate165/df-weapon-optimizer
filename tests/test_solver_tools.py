"""live_data.merge and the question choice of solver_cycles, without network or solver."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import live_data
import solver_cycles


class LiveData(unittest.TestCase):
    def test_live_prices_replace_known_ones_only(self):
        catalog = {'weapons': [{'id': 'g+x', 'baseId': 'g', 'price': 1}, {'id': 'h', 'price': 5}], 'prices': {'a': 2, 'b': 3}}
        self.assertEqual(live_data.merge(catalog, {'g': 10, 'a': 20, 'c': 30}), 2)
        self.assertEqual([w['price'] for w in catalog['weapons']], [10, 5])
        self.assertEqual(catalog['prices'], {'a': 20, 'b': 3})


class SolverCycles(unittest.TestCase):
    QUESTIONS = {f't{i}': {'request': {'quick': {'trade': True}, 'recoil_max': 10}} for i in range(9)} | {'p': {'request': {}}}

    def test_choice_by_kind_and_id(self):
        self.assertEqual(solver_cycles.choose('trade:3+plain:1', self.QUESTIONS), ['t0', 't3', 't6', 'p'])
        self.assertEqual(solver_cycles.choose('t4,p', self.QUESTIONS), ['t4', 'p'])

    def test_nudges_span_one_percent_each_way(self):
        caps = [r['recoil_max'] for r in solver_cycles.nudged({'recoil_max': 100}, 3)]
        self.assertEqual([round(c, 9) for c in caps], [99, 100, 101])


if __name__ == '__main__':
    unittest.main()
