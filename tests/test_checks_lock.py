"""tools/checks_lock.py and .mjs: Python and Node wait for each other, say who holds it, and a killed holder frees it.

    python -m unittest discover -s tests -p test_checks_lock.py
"""
import os
import socket
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PYTHON = [sys.executable, '-u', '-c', "import sys,time; sys.path.insert(0,'tools'); import checks_lock\n"
          "with checks_lock.hold('py check', poll=.1): print('held', flush=True); time.sleep(60)"]
NODE = ['node', '--input-type=module', '-e', "import {holdChecks} from './tools/checks_lock.mjs';"
        "await holdChecks('node check'); console.log('held'); setTimeout(() => {}, 60000)"]


class ChecksLockTest(unittest.TestCase):
    def test_each_side_waits_for_the_other(self):
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        env = {**os.environ, 'DF_CHECKS_PORT': str(port)}
        env.pop('DF_CHECKS_HELD', None)

        def start(command):
            process = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True)
            self.addCleanup(process.stdout.close)
            self.addCleanup(process.wait)
            self.addCleanup(process.kill)
            return process
        for first, name, second in ((PYTHON, 'py check', NODE), (NODE, 'node check', PYTHON)):
            holder = start(first)
            self.assertEqual(holder.stdout.readline().strip(), 'held')
            waiter = start(second)
            self.assertIn(f'waiting for {name} (pid {holder.pid}', waiter.stdout.readline())
            holder.kill()
            self.assertEqual(waiter.stdout.readline().strip(), 'held')
            waiter.kill()
            waiter.wait()


if __name__ == '__main__':
    unittest.main()
