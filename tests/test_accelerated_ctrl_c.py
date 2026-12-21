"""Ctrl+C on the Accelerated solver (spec §8 interruption): a real console control event stops the search with
Best found results and a checkpoint, and the checkpoint resumes to a certified result.

Windows only. The solver runs in its own process group and receives CTRL_BREAK_EVENT through
GenerateConsoleCtrlEvent (the event a group can be sent; the solver's console handler treats Ctrl+C and Ctrl+Break
alike). Skipped without a console, without the release binary (DF_ACCELERATED_BINARY overrides it), or without a
data export (DF_TEST_DATA, default .scratch/github-pages-site/data).
"""
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BINARY = Path(os.environ.get('DF_ACCELERATED_BINARY', ROOT / 'solver/target/release/accelerated.exe'))
DATA = Path(os.environ.get('DF_TEST_DATA', ROOT / '.scratch/github-pages-site/data'))
# QJB 201 at the default weights. The stopped run sleeps 1 ms per node (ACCEL_TEST_NODE_DELAY_US), so the stop after
# two seconds lands mid-search however fast the solver gets; the resume runs at full speed.
WEAPON = '18040000004'
REQUEST = json.dumps({'weights': {'pattern': 0.6, 'camera': 0.25, 'kick': 0.15}})


@unittest.skipUnless(sys.platform == 'win32', 'console control events are Windows only')
class AcceleratedCtrlC(unittest.TestCase):
    def setUp(self):
        if not BINARY.exists():
            self.skipTest('build the solver: cargo build --release in solver/')
        if not (DATA / 'catalog.json').exists():
            self.skipTest(f'no data export at {DATA}')
        self.tmp = tempfile.TemporaryDirectory()
        self.model = Path(self.tmp.name) / 'model.json'
        subprocess.run(['node', str(ROOT / 'tools/export_accelerated_model.mjs'), '--weapon', WEAPON, '--data', str(DATA),
                        '--out', str(self.model)], check=True, capture_output=True, cwd=ROOT)

    def tearDown(self):
        self.tmp.cleanup()

    def test_ctrl_break_stops_with_checkpoint_and_resumes(self):
        checkpoint = Path(self.tmp.name) / 'stopped.ckpt.json'
        base = [str(BINARY), 'solve', '--model', str(self.model), '--request', REQUEST]
        proc = subprocess.Popen(base + ['--threads', '1', '--checkpoint', str(checkpoint)], stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
                                env=dict(os.environ, ACCEL_TEST_NODE_DELAY_US='1000'))
        try:
            time.sleep(2.0)
            self.assertIsNone(proc.poll(), 'the search should still be running')
            try:
                proc.send_signal(signal.CTRL_BREAK_EVENT)
            except OSError as error:
                self.skipTest(f'no console to send a control event: {error}')
            stdout, stderr = proc.communicate(timeout=120)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.communicate()
        self.assertIn('stop requested (Ctrl+C)', stderr)
        self.assertEqual(proc.returncode, 2, stderr[-2000:])
        result = json.loads(stdout.strip().splitlines()[-1])
        self.assertTrue(result['interrupted'])
        self.assertFalse(result['search_complete'])
        self.assertTrue(all(row['status'] == 'best_found' for row in result['results']))
        self.assertEqual(result['checkpoint'], str(checkpoint))
        self.assertTrue(checkpoint.exists())

        resumed = subprocess.run(base + ['--resume', str(checkpoint)], capture_output=True, text=True, timeout=600)
        self.assertEqual(resumed.returncode, 0, resumed.stderr[-2000:])
        final = json.loads(resumed.stdout.strip().splitlines()[-1])
        self.assertTrue(final['resumed'] and final['search_complete'])
        self.assertTrue(all(row['status'] == 'certified' for row in final['results']))


if __name__ == '__main__':
    unittest.main()
