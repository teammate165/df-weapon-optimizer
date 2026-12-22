"""build_github_pages.check_imports: an export whose module imports a file the export lacks fails the build.
clear_release: only a Pages checkout is cleared, and only of its tracked files."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import build_github_pages  # noqa: E402


class CheckImportsTest(unittest.TestCase):
    def export(self, files):
        root = Path(tempfile.mkdtemp())
        for name, text in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text, 'utf-8')
        return root

    def test_missing_import_fails(self):
        # The 2026-12-21 bug: model/ kept a '../builder/' path that only exists in the source tree.
        root = self.export({'optimizer_weights.mjs': 'export const w = 1;',
                            'model/rust_model.mjs': "import {w} from '../builder/optimizer_weights.mjs?v=abc';"})
        with self.assertRaisesRegex(SystemExit, r'model/rust_model\.mjs -> \.\./builder/optimizer_weights\.mjs'):
            build_github_pages.check_imports(root)

    def test_resolving_imports_pass(self):
        root = self.export({'optimizer_weights.mjs': 'export const w = 1;',
                            'app.js': "const m = await import('./model/a.mjs?v=abc');",
                            'model/a.mjs': "import {w} from '../optimizer_weights.mjs?v=abc';\nexport * from './b.mjs';",
                            'model/b.mjs': 'export const b = 2;'})
        build_github_pages.check_imports(root)


class ClearReleaseTest(unittest.TestCase):
    def test_removes_tracked_files_only(self):
        root = Path(tempfile.mkdtemp())
        (root / 'accelerated.wasm').write_bytes(b'old')
        subprocess.run(['git', 'init', '-q', str(root)], check=True)
        subprocess.run(['git', '-C', str(root), 'add', '-A'], check=True)
        (root / 'untracked.txt').write_text('keep')
        build_github_pages.clear_release(root)
        self.assertEqual(sorted(p.name for p in root.iterdir()), ['.git', 'untracked.txt'])

    def test_refuses_other_folders(self):
        plain = Path(tempfile.mkdtemp())
        for folder in (plain, build_github_pages.ROOT):
            with self.assertRaisesRegex(SystemExit, 'needs a checkout of the Pages branch'):
                build_github_pages.clear_release(folder)


if __name__ == '__main__':
    unittest.main()
