"""tools/worker_workspace.py: setup copies (never links) local inputs; teardown stops the worktree's processes,
leaves other processes alone, and removes the worktree without deleting through its junctions.

Uses a throwaway repository under the system temp folder.

    python -m unittest discover -s tests -p test_worker_workspace.py
"""
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import remove_worktree  # noqa: E402
import worker_workspace  # noqa: E402
from test_remove_worktree import git, make_dir_link, snapshot  # noqa: E402

SLEEP = [sys.executable, '-c', 'import time; time.sleep(120)']


class WorkerWorkspaceTest(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix='worker-workspace-test-'))
        self.repo = self.temp / 'repo'
        self.repo.mkdir()
        git(self.repo, 'init', '-q', '-b', 'main')
        (self.repo / '.gitignore').write_text('.scratch/\n*.sqlite\n')
        git(self.repo, 'add', '.gitignore')
        git(self.repo, 'commit', '-q', '-m', 'init')
        self.worktree = self.temp / 'wt'
        git(self.repo, 'worktree', 'add', '-q', '-b', 'work', str(self.worktree))
        self.children = []

    def tearDown(self):
        for child in self.children:
            child.kill()
            child.wait()
        for path in remove_worktree.find_links(self.temp):
            remove_worktree.unlink(path)
        shutil.rmtree(self.temp, ignore_errors=True)

    def test_setup_copies_inputs(self):
        (self.repo / 'delta_force_weapons.sqlite').write_bytes(b'db')
        (self.repo / '.scratch/calibration-check').mkdir(parents=True)
        (self.repo / '.scratch/calibration-check/runtime.json').write_text('{}')
        ok = worker_workspace.setup(self.worktree)
        self.assertFalse(ok)  # stat curves and export are not provided by this fixture
        self.assertEqual((self.worktree / 'delta_force_weapons.sqlite').read_bytes(), b'db')
        copied = self.worktree / '.scratch/calibration-check'
        self.assertTrue((copied / 'runtime.json').is_file())
        self.assertEqual(remove_worktree.find_links(self.worktree), [])  # copied, not linked
        self.assertRaises(remove_worktree.Refused, worker_workspace.setup, self.repo)  # primary refused

    def test_teardown_stops_worktree_processes_and_keeps_targets(self):
        precious = self.temp / 'precious'
        precious.mkdir()
        for index in range(10):
            (precious / f'f{index}.txt').write_text(str(index))
        before = snapshot(precious)
        make_dir_link(precious, self.worktree / '.scratch/node-gpu-benchmark')
        inside = subprocess.Popen(SLEEP, cwd=self.worktree)
        outside = subprocess.Popen(SLEEP, cwd=self.temp)
        named = subprocess.Popen([*SLEEP, str(self.worktree / 'serve.py')], cwd=self.temp)
        sibling = subprocess.Popen([*SLEEP, str(self.worktree) + '2'], cwd=self.temp)
        self.children += [inside, outside, named, sibling]
        time.sleep(0.5)

        matched = {row['pid']: reason for row, reason in worker_workspace.attributable(self.worktree)}
        self.assertEqual(matched.get(inside.pid), 'working directory inside')
        self.assertEqual(matched.get(named.pid), 'command line names it')
        self.assertNotIn(outside.pid, matched)
        self.assertNotIn(sibling.pid, matched)
        self.assertNotIn(os.getpid(), matched)

        worker_workspace.teardown(self.worktree, keep_worktree=True)
        for child in (inside, named):
            child.wait(timeout=20)
        self.assertIsNone(outside.poll())
        self.assertTrue(self.worktree.is_dir())

        worker_workspace.teardown(self.worktree)
        self.assertFalse(os.path.lexists(self.worktree))
        self.assertEqual(snapshot(precious), before)
        self.assertIsNone(outside.poll())


if __name__ == '__main__':
    unittest.main()
