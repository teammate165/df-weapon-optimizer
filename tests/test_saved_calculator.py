"""The saved dfttk calculator is intact and still turns into a runtime Node can load."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from verify_calibration_reference import saved_sources, write_runtime  # noqa: E402


class SavedCalculatorTest(unittest.TestCase):
    def test_saved_copy_loads(self):
        texts, _ = saved_sources()  # raises when a file differs from its recorded hash
        with tempfile.TemporaryDirectory() as directory:
            write_runtime(texts, Path(directory))
            check = "import('./attributes.mjs').then(m => process.exit(String(m.t).includes('weaponAttributeResult') ? 0 : 1))"
            self.assertEqual(subprocess.run(['node', '-e', check], cwd=directory).returncode, 0)


if __name__ == '__main__':
    unittest.main()
