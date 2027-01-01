"""run_tests.py --changed: a test reaches what it imports, the scripts it spawns, and solver/ through the binary.
Also: the gates a change leaves open are named last; a slow test is reported, then stopped; a timed-out test is killed with everything it started, and its log is kept."""
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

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


class GatesTest(unittest.TestCase):
    BROWSER = 'python tools/run_tests.py --browser'

    def test_solver_and_shipped_modules_need_the_browser_tests(self):
        for path in ('solver/rust/src/chart.rs', 'tools/timed_recoil.mjs', 'builder/app.js', 'tests/wasm_solver_browser.cjs'):
            self.assertIn(self.BROWSER, run_tests.gates_for([path]), path)
        self.assertEqual(run_tests.gates_for(['TODO.md', 'tools/sweep_cases.mjs']), [])

    def test_solver_needs_the_site_benchmark(self):
        gates = run_tests.gates_for(['solver/rust/src/chart.rs'])
        self.assertIn('node tools/bench_wasm.mjs', gates)
        self.assertIn('--weapons all --modes bd,sol,mp', gates[0])
        self.assertIn('node tools/bench_wasm.mjs --all-round', gates)
        self.assertIn('node tools/bench_wasm.mjs --all-round', run_tests.gates_for(['tools/all_round.mjs']))

    def test_same_model_is_offered_only_when_the_solver_is_untouched(self):
        self.assertIn('tools/same_model.mjs', run_tests.gates_for(['tools/rust_model.mjs'])[0])
        for path in ('solver/rust/src/chart.rs', 'tools/all_round.mjs', 'tools/quick_build.mjs', 'builder/app.js'):
            self.assertNotIn('same_model', ' '.join(run_tests.gates_for(['tools/rust_model.mjs', path] if path != 'builder/app.js' else [path])), path)

    def test_last_line_names_open_gates(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(SystemExit):
            run_tests.finish([], 'data', False, None, 1, gates=[self.BROWSER])
        self.assertEqual(out.getvalue().strip().splitlines()[-1], f'OK; STILL TO RUN: {self.BROWSER}')


class InputsTest(unittest.TestCase):
    def test_only_the_picked_tests_need_inputs(self):
        with mock.patch.object(run_tests.local_inputs, 'report', return_value=False):
            run_tests.need_inputs([('languages', []), ('test_dfapi', [])])
            with self.assertRaises(SystemExit):
                run_tests.need_inputs([('languages', []), ('kick_score', [])])


class RerunTest(unittest.TestCase):
    def test_names_only_the_failed_tests_and_what_they_need(self):
        self.assertEqual(run_tests.rerun(['languages']), 'python tools/run_tests.py languages')
        self.assertEqual(run_tests.rerun(['github_pages', 'one_of']), 'python tools/run_tests.py one_of --data ; python tools/run_tests.py github_pages --browser')


class BehindTest(unittest.TestCase):
    def test_names_files_both_sides_changed(self):
        repo = Path(tempfile.mkdtemp())

        def commit(**files):
            for name, text in files.items():
                (repo / name).write_text(text)
            for command in (['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']):
                subprocess.run(['git', '-C', str(repo), *command], check=True)

        subprocess.run(['git', 'init', '-q', '-b', 'source', str(repo)], check=True)
        commit(a='1', b='1')
        subprocess.run(['git', '-C', str(repo), 'checkout', '-q', '-b', 'work'], check=True)
        with mock.patch.object(run_tests, 'ROOT', repo):
            self.assertEqual(run_tests.behind(), '')
            commit(a='2')
            subprocess.run(['git', '-C', str(repo), 'checkout', '-q', 'source'], check=True)
            commit(a='3', b='3')
            subprocess.run(['git', '-C', str(repo), 'checkout', '-q', 'work'], check=True)
            self.assertIn('1 commit(s) this branch lacks; changed on both sides: a.', run_tests.behind())
            self.assertEqual(run_tests.behind('no-such-branch'), '')


class SlowTest(unittest.TestCase):
    def run_sleep(self, **options):
        """A 3 s test that usually takes 0.1 s, with the 30 s and 2 min floors scaled down."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out), mock.patch.multiple(run_tests, SLOW_FLOOR=0.5, STOP_FLOOR=1.5):
            result = run_tests.run_one('slow-self-check', [sys.executable, '-c', 'import time;time.sleep(3)'], 60, None, 0.1, **options)
        return result, out.getvalue()

    def test_slow_test_is_named_then_stopped(self):
        (_, ok, detail, _, _), out = self.run_sleep()
        self.assertFalse(ok)
        self.assertIn('TOO SLOW', detail[0])
        self.assertIn('SLOW  slow-self-check', out)

    def test_allow_slow_lets_it_finish(self):
        (_, ok, _, _, _), out = self.run_sleep(allow_slow=True)
        self.assertTrue(ok)
        self.assertIn('SLOW  slow-self-check', out)


class UnbuiltSolverTest(unittest.TestCase):
    def test_unbuilt_solver_tests_are_named(self):
        binary, run_tests.RUST_BINARY = run_tests.RUST_BINARY, Path('missing')
        try:
            jobs, not_run = run_tests.split_unbuilt([('rust_scoring', []), ('kick_score', [])])
        finally:
            run_tests.RUST_BINARY = binary
        self.assertEqual((jobs, not_run), ([('kick_score', [])], ['rust_scoring']))


    def test_a_build_older_than_its_source_is_not_current(self):
        with tempfile.TemporaryDirectory() as folder:
            binary = Path(folder) / 'solver'
            binary.write_bytes(b'')
            self.assertTrue(run_tests.is_current(binary))
            os.utime(binary, (0, 0))
            self.assertFalse(run_tests.is_current(binary))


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
