"""tools/function_id_hash.py: its self-check, and a build that two known builds lead to is one answer, not a clash."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import function_id_hash as fih  # noqa: E402


class FunctionIdHashTest(unittest.TestCase):
    def test_self_check(self):
        fih.self_check()

    def test_a_build_reached_from_two_known_builds(self):
        weapon, ids = 18020000001, (110426, 130148, 200046)
        value = fih.function_id_list_hash(ids, weapon)
        found = fih.one_id_away(weapon, [value], [(110426, 130148), (110426, 200046)], [130148, 200046, 200047])
        self.assertEqual({build for _, build in found[value]}, {ids})
        self.assertEqual(len(found[value]), 1)


if __name__ == '__main__':
    unittest.main()
