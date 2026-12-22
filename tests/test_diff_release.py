"""diff_release.py: a changed binary (solver.wasm) is listed, a version-token change is not, a deleted file is."""
import contextlib
import io
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import diff_release  # noqa: E402


class DiffReleaseTest(unittest.TestCase):
    def test_binary_token_and_deleted(self):
        with tempfile.TemporaryDirectory() as folder:
            pages = Path(folder)
            git = lambda *args: subprocess.run(['git', '-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@t',
                                                '-c', 'core.autocrlf=false', *args], check=True, capture_output=True)
            git('init', '-q')
            (pages / 'solver.wasm').write_bytes(b'\0asm\xc4\x01')
            (pages / 'app.js').write_bytes(b"import './b.mjs?v=58de20c41f0745ab';\n")
            (pages / 'old.js').write_bytes(b'1;\n')
            git('add', '-A')
            git('commit', '-qm', 'live')
            (pages / 'solver.wasm').write_bytes(b'\0asm\xc4\x02')
            (pages / 'app.js').write_bytes(b"import './b.mjs?v=0000000000000000';\r\n")
            (pages / 'old.js').unlink()
            with contextlib.redirect_stdout(io.StringIO()) as out:
                diff_release.main(folder)
        self.assertIn('2 modified, 1 beyond version tokens; 0 new, 1 deleted', out.getvalue())
        self.assertIn('  deleted: old.js', out.getvalue())
        self.assertIn('  solver.wasm', out.getvalue())


if __name__ == '__main__':
    unittest.main()
