"""run_tests.py --changed: a test reaches what it imports, the scripts it spawns, and solver/ through the binary."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import run_tests  # noqa: E402


class ReachTest(unittest.TestCase):
    def test_js_imports_and_solver(self):
        reached = run_tests.reach('tests/accelerated_custom_objective.mjs')
        self.assertIn('tools/custom_objective.mjs', reached)  # imported through accelerated_core.mjs
        self.assertIn('tools/prove_weapon.mjs', reached)       # spawned by path
        self.assertIn('solver/', reached)                       # names the Rust binary

    def test_python_imports(self):
        self.assertIn('tools/worker_workspace.py', run_tests.reach('tests/test_worker_workspace.py'))

    def test_unrelated_test_does_not_reach_solver(self):
        self.assertNotIn('solver/', run_tests.reach('tests/saved_builds.mjs'))


if __name__ == '__main__':
    unittest.main()
