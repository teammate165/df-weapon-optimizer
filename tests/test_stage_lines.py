"""tools/stage_lines.py stages the marked blocks of a file and leaves the other changes unstaged.

    python -m unittest discover -s tests -p test_stage_lines.py
"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'tools/stage_lines.py'


class StageLinesTest(unittest.TestCase):
    def test_only_marked_blocks_are_staged(self):
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                return subprocess.run(['git', '-c', 'core.autocrlf=false', *args], cwd=tmp, capture_output=True, check=True).stdout.decode('utf-8')

            def stage(*markers):
                return subprocess.run([sys.executable, str(TOOL), 'a.md', *markers], cwd=tmp, capture_output=True).returncode
            path = Path(tmp) / 'a.md'
            git('init', '-q')
            path.write_text('a\nb\nc\nd\n', encoding='utf-8', newline='\n')
            git('add', 'a.md')
            path.write_text('a\ntheirs\nb\nmine é\nc\nD mine\n', encoding='utf-8', newline='\n')
            self.assertNotEqual(stage('mine', 'typo'), 0)
            self.assertEqual(git('show', ':a.md'), 'a\nb\nc\nd\n')
            self.assertEqual(stage('mine'), 0)
            self.assertEqual(git('show', ':a.md'), 'a\nb\nmine é\nc\nD mine\n')
            self.assertIn('+theirs', git('diff'))


if __name__ == '__main__':
    unittest.main()
