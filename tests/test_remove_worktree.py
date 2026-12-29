"""tools/remove_worktree.py removes a worktree without deleting through the junctions inside it.

Everything happens in a throwaway repository under the system temp folder: a linked worktree holds
junctions (and a directory symlink where the OS allows one) that point at a throwaway folder full of files;
after removal the worktree is gone and every file behind the links survives.

    python -m unittest discover -s tests -p test_remove_worktree.py
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import remove_worktree  # noqa: E402

TOOL = ROOT / 'tools/remove_worktree.py'


def git(cwd, *args):
    return subprocess.run(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid',
                           '-c', 'core.hooksPath=', *args], cwd=cwd, capture_output=True, text=True, check=True).stdout


def make_dir_link(target, link):
    """A junction on Windows, a directory symlink elsewhere."""
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == 'nt':
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link, target_is_directory=True)


def snapshot(folder):
    return {str(path.relative_to(folder)): path.read_bytes() for path in sorted(folder.rglob('*')) if path.is_file()}


class RemoveWorktreeTest(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix='remove-worktree-test-'))
        self.repo = self.temp / 'repo'
        self.repo.mkdir()
        git(self.repo, 'init', '-q', '-b', 'main')
        (self.repo / 'README.md').write_text('throwaway\n')
        git(self.repo, 'add', 'README.md')
        git(self.repo, 'commit', '-q', '-m', 'init')
        self.worktree = self.temp / 'wt'
        git(self.repo, 'worktree', 'add', '-q', '-b', 'work', str(self.worktree))
        # The throwaway folder the links point at.
        self.precious = self.temp / 'precious'
        (self.precious / 'nested/deeper').mkdir(parents=True)
        for index in range(20):
            (self.precious / f'file{index}.txt').write_text(f'payload {index}\n')
        (self.precious / 'nested/deeper/data.bin').write_bytes(bytes(range(256)))
        self.before = snapshot(self.precious)

    def tearDown(self):
        # Unlink anything a failed test left behind before deleting the throwaway tree.
        for path in remove_worktree.find_links(self.temp):
            remove_worktree.unlink(path)
        shutil.rmtree(self.temp, ignore_errors=True)

    def listed(self):
        return [os.path.normcase(os.path.abspath(path)) for path, _ in remove_worktree.worktrees(self.repo)]

    def test_links_unlinked_and_targets_survive(self):
        make_dir_link(self.precious, self.worktree / '.scratch/calibration-check')
        make_dir_link(self.precious / 'nested', self.worktree / 'deep/er/link')
        try:
            os.symlink(self.precious, self.worktree / 'dir-symlink', target_is_directory=True)
        except OSError:
            pass  # Windows without Developer Mode cannot create symlinks; junctions cover the case
        (self.worktree / '.gitignore').write_text('.scratch/\ndeep/\ndir-symlink\n')
        git(self.worktree, 'add', '.gitignore')
        git(self.worktree, 'commit', '-q', '-m', 'ignore local inputs')
        self.assertGreaterEqual(len(remove_worktree.find_links(self.worktree)), 2)

        result = subprocess.run([sys.executable, str(TOOL), str(self.worktree)], capture_output=True, text=True)
        print(result.stdout, end='')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(os.path.lexists(self.worktree))
        self.assertNotIn(os.path.normcase(str(self.worktree)), self.listed())
        self.assertEqual(snapshot(self.precious), self.before)
        self.assertIn('ignore local inputs', git(self.repo, 'log', '--oneline', 'work'))  # branch kept

    def test_paths_over_the_windows_limit_go_too(self):
        deep = str(self.worktree / '.scratch' / ('a' * 120) / ('b' * 120))
        deep = '\\\\?\\' + deep if os.name == 'nt' else deep
        os.makedirs(deep)
        with open(os.path.join(deep, 'log.txt'), 'w') as file:
            file.write('log')
        remove_worktree.remove(self.worktree, force=True, log=lambda _: None)
        self.assertFalse(os.path.lexists(self.worktree))

    def test_dry_run_changes_nothing(self):
        make_dir_link(self.precious, self.worktree / 'link')
        links = remove_worktree.remove(self.worktree, dry_run=True, log=lambda _: None)
        self.assertEqual(len(links), 1)
        self.assertTrue(remove_worktree.is_link(self.worktree / 'link'))
        self.assertIn(os.path.normcase(str(self.worktree)), self.listed())

    def test_refusals(self):
        refuse = lambda path, **kw: self.assertRaises(remove_worktree.Refused, remove_worktree.remove, path,
                                                       log=lambda _: None, **kw)
        refuse(self.repo)                                   # primary checkout
        (self.worktree / 'sub').mkdir()
        refuse(self.worktree / 'sub')                       # not a worktree root
        refuse(self.precious)                               # not in any repository
        make_dir_link(self.worktree, self.temp / 'alias')
        refuse(self.temp / 'alias')                         # a link to the worktree, not the worktree
        os.rmdir(self.temp / 'alias') if os.name == 'nt' else os.unlink(self.temp / 'alias')
        (self.worktree / 'sub/untracked.txt').write_text('work in progress\n')
        refuse(self.worktree)                               # untracked work without --force
        nested = self.worktree / 'nested-wt'
        git(self.repo, 'worktree', 'add', '-q', '--detach', str(nested))
        refuse(self.worktree, force=True)                   # contains another worktree
        remove_worktree.remove(nested, log=lambda _: None)
        make_dir_link(self.precious, self.worktree / 'sub/link')
        remove_worktree.remove(self.worktree, force=True, log=lambda _: None)
        self.assertFalse(os.path.lexists(self.worktree))
        self.assertEqual(snapshot(self.precious), self.before)


    def test_ignored_files_only_here_are_refused_and_branch_notes_listed(self):
        (self.repo / '.gitignore').write_text('.scratch/\n*.log\n')
        (self.repo / 'TODO.md').write_text('Finished on `work`, not merged.\nOther work.\n')
        git(self.repo, 'add', '.gitignore', 'TODO.md')
        git(self.repo, 'commit', '-q', '-m', 'ignore scratch')
        git(self.worktree, 'merge', '-q', 'main')
        for root, name, text in [(self.worktree, 'same/a.txt', 'a'), (self.repo, 'same/a.txt', 'a'),
                                 (self.worktree, 'bench/new.json', '1'), (self.worktree, 'bench/changed.json', '2'),
                                 (self.repo, 'bench/changed.json', '3'), (self.worktree, 'test-logs/x.txt', 'log')]:
            (root / '.scratch' / name).parent.mkdir(parents=True, exist_ok=True)
            (root / '.scratch' / name).write_text(text)
            os.utime(root / '.scratch' / name, (0, 0))  # equal times and sizes must not hide changed content
        make_dir_link(self.precious, self.worktree / '.scratch/linked')
        (self.worktree / 'run.log').write_text('log')
        self.assertEqual(remove_worktree.only_here(str(self.worktree), str(self.repo)), {'.scratch/bench': [2, 2], 'run.log': [1, 3]})
        said = []
        remove_worktree.remove(self.worktree, dry_run=True, log=said.append)
        self.assertIn('.scratch/bench: 2 file(s)', '\n'.join(said))
        self.assertIn('TODO.md:1:Finished on `work`', '\n'.join(said))
        with self.assertRaisesRegex(remove_worktree.Refused, 'discard-ignored'):
            remove_worktree.remove(self.worktree, log=said.append)
        self.assertTrue((self.worktree / '.scratch/bench/new.json').exists())
        self.assertTrue(remove_worktree.is_link(self.worktree / '.scratch/linked'))
        remove_worktree.remove(self.worktree, discard_ignored=True, log=said.append)
        self.assertFalse(os.path.lexists(self.worktree))
        self.assertEqual(snapshot(self.precious), self.before)

    def test_leftover_folder_removed_only_when_empty(self):
        """The Windows leftover after a "Permission denied" removal: empty folders go, files and links stay."""
        empty = self.temp / 'leftover-empty'
        (empty / 'a/b').mkdir(parents=True)
        remove_worktree.remove_empty_folders(empty, attempts=1)
        self.assertFalse(os.path.lexists(empty))
        with_file = self.temp / 'leftover-file'
        (with_file / 'a').mkdir(parents=True)
        (with_file / 'a/keep.txt').write_text('keep\n')
        remove_worktree.remove_empty_folders(with_file, attempts=1)
        self.assertTrue((with_file / 'a/keep.txt').exists())
        with_link = self.temp / 'leftover-link'
        make_dir_link(self.precious, with_link / 'link')
        remove_worktree.remove_empty_folders(with_link, attempts=1)
        self.assertTrue(os.path.lexists(with_link / 'link'))
        self.assertEqual(snapshot(self.precious), self.before)

if __name__ == '__main__':
    unittest.main()
