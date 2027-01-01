"""tools/merge_to_source.py: the branch arrives, uncommitted edits stay uncommitted, and a clash changes nothing."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from merge_to_source import merge  # noqa: E402

LINES = [f'line {i}\n' for i in range(12)]


class MergeToSourceTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.git('init', '-q', '-b', 'source')
        self.git('config', 'core.autocrlf', 'false')
        self.write('both.md', ''.join(LINES))
        self.write('gone.md', 'x\n')
        self.write('mine.md', 'mine\n')
        self.write('.gitignore', '.scratch/\n')
        self.commit()
        self.git('checkout', '-q', '-b', 'work')
        self.write('both.md', ''.join(['branch\n', *LINES[1:]]))
        self.write('new.md', 'new\n')
        (self.repo / 'gone.md').unlink()
        self.commit()
        self.git('checkout', '-q', 'source')

    def git(self, *args):
        return subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', *args],
                              cwd=self.repo, capture_output=True, check=True).stdout.decode()

    def write(self, name, text):
        (self.repo / name).write_text(text, encoding='utf-8', newline='\n')

    def read(self, name):
        return (self.repo / name).read_bytes().decode()

    def commit(self):
        self.git('add', '-A')
        self.git('commit', '-qm', 'x')

    def refused(self):
        before = self.git('rev-parse', 'HEAD'), self.git('diff'), self.git('status', '--short')
        with self.assertRaises(SystemExit):
            merge(self.repo, 'work')
        self.assertEqual(before, (self.git('rev-parse', 'HEAD'), self.git('diff'), self.git('status', '--short')))

    def test_keeps_edits_beside_the_branch(self):
        self.write('both.md', ''.join([*LINES[:-1], 'edit\n']))
        self.write('mine.md', 'edited\n')
        self.assertEqual(merge(self.repo, 'work')[1], ['both.md'])
        self.assertEqual(self.read('both.md'), ''.join(['branch\n', *LINES[1:-1], 'edit\n']))
        self.assertEqual((self.read('mine.md'), self.read('new.md')), ('edited\n', 'new\n'))
        self.assertFalse((self.repo / 'gone.md').exists())
        self.assertEqual(self.git('status', '--short').split(), ['M', 'both.md', 'M', 'mine.md'])
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.git('rev-parse', 'work'))

    def test_clash_changes_nothing(self):
        self.write('both.md', ''.join(['edit\n', *LINES[1:]]))
        self.refused()

    def test_untracked_file_in_the_way_changes_nothing(self):
        self.write('both.md', ''.join([*LINES[:-1], 'edit\n']))
        self.write('new.md', 'not committed\n')
        self.refused()
        self.assertEqual(self.read('new.md'), 'not committed\n')

    def test_staged_work_and_an_edit_to_a_deleted_file_change_nothing(self):
        self.write('gone.md', 'edit\n')
        self.refused()
        self.git('add', 'gone.md')
        self.refused()

    def test_source_ahead_changes_nothing(self):
        self.write('mine.md', 'committed\n')
        self.commit()
        self.refused()


if __name__ == '__main__':
    unittest.main()
