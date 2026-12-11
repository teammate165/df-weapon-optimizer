"""tools/run_sweep.py re-adopts and kills a case's solver only while its PID still belongs to that case.

    python -m unittest discover -s tests -p test_run_sweep.py
"""
import os
import subprocess
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from run_sweep import case_alive


class CaseAliveTests(unittest.TestCase):
    def test_reused_pid_is_not_the_case(self):
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])
        started = time.time()
        try:
            self.assertTrue(case_alive(dict(pid=child.pid, started=started)))
            self.assertTrue(case_alive(dict(pid=child.pid)), 'entries saved before start times keep the old check')
            if os.name == 'nt':
                # A process created after the case started holds a reused PID.
                self.assertFalse(case_alive(dict(pid=child.pid, started=started - 3600)))
        finally:
            child.kill()
            child.wait()
        self.assertFalse(case_alive(dict(pid=child.pid, started=started)))


if __name__ == '__main__':
    unittest.main()
