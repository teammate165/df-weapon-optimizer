"""run_tests.py --changed: a test reaches what it imports, the scripts it spawns, and solver/ through the binary.
Also: a timed-out test is killed with everything it started, and its log is kept."""
import os
import subprocess
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import run_tests  # noqa: E402


class ReachTest(unittest.TestCase):
    def test_js_imports_and_solver(self):
        reached = run_tests.reach('tests/rust_custom_objective.mjs')
        self.assertIn('tools/custom_objective.mjs', reached)  # imported through rust_core.mjs
        self.assertIn('solver/', reached)                       # names the Rust binary
        self.assertIn('tools/proof_digest.mjs', run_tests.reach('tests/proof_digest.mjs'))  # spawned by path

    def test_python_imports(self):
        self.assertIn('tools/worker_workspace.py', run_tests.reach('tests/test_worker_workspace.py'))

    def test_unrelated_test_does_not_reach_solver(self):
        self.assertNotIn('solver/', run_tests.reach('tests/saved_builds.mjs'))


class UnbuiltSolverTest(unittest.TestCase):
    def test_unbuilt_solver_tests_are_named(self):
        binary, run_tests.RUST_BINARY = run_tests.RUST_BINARY, Path('missing')
        try:
            jobs, not_run = run_tests.split_unbuilt([('rust_scoring', []), ('kick_score', [])])
        finally:
            run_tests.RUST_BINARY = binary
        self.assertEqual((jobs, not_run), ([('kick_score', [])], ['rust_scoring']))


class TimeoutTest(unittest.TestCase):
    def test_timeout_kills_grandchildren_and_keeps_the_log(self):
        # The test prints, then starts a grandchild that writes its pid and sleeps past the timeout.
        pid_file = Path(run_tests.ROOT / '.scratch/test-logs/timeout-grandchild.pid')
        pid_file.unlink(missing_ok=True)
        grandchild = (f"import os,time;open({str(pid_file)!r},'w').write(str(os.getpid()));time.sleep(60)")
        script = f"import subprocess,sys,time;print('started',flush=True);subprocess.Popen([sys.executable,'-c',{grandchild!r}]);time.sleep(60)"
        name, ok, detail, log, _ = run_tests.run_one('timeout-self-check', [sys.executable, '-c', script], 3, None)
        self.assertEqual((ok, detail), (False, ['timeout']))
        self.assertIn('started', (run_tests.ROOT / '.scratch/test-logs/timeout-self-check.log').read_text())
        self.assertIn('timeout-self-check.log', log)
        pid = pid_file.read_text()
        time.sleep(0.5)
        alive = subprocess.run(['tasklist', '/FI', f'PID eq {pid}'], capture_output=True, text=True).stdout if os.name == 'nt' \
            else ('' if subprocess.run(['kill', '-0', pid]).returncode else pid)
        self.assertNotIn(pid, alive, 'the grandchild outlived the timeout')


if __name__ == '__main__':
    unittest.main()
