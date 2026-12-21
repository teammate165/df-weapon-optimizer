"""Real local-process progress, cancellation and recovery for Coordinate passes."""
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from builder_server import execute


class SearchStreamTests(unittest.TestCase):
    def test_progress_replay_and_all_modes(self):
        for mode, preset in [('bd', 'recoil'), ('sol', 'recoil'), ('mp', 'recoil')]:
            with self.subTest(mode=mode, preset=preset):
                events = []
                request = dict(weapon_id='18070000005', mode=mode, preset=preset, budget=5000000, passes=1)
                result = execute('optimize', request, lambda event: events.append(event) if event else None)
                self.assertTrue(events)
                self.assertEqual({event['phase'] for event in events}, {'coordinate_passes'})
                self.assertEqual(result['solver']['name'], 'Coordinate passes')
                self.assertFalse(result['solver']['global_optimality'])
                for row in result['results']:
                    if row['status'] != 'best_found':
                        continue
                    replay = execute('evaluate', dict(weapon_id=request['weapon_id'], mode=mode, config=row['config'], tunes=row['tunes']))
                    self.assertEqual(replay['effective_stats'], row['stats'])
                    self.assertEqual(replay['cost'], row['cost'])

    def test_disconnect_stops_search_subprocess_and_can_retry(self):
        children = []
        actual_popen = subprocess.Popen

        def record_child(*args, **kwargs):
            child = actual_popen(*args, **kwargs)
            children.append(child)
            return child

        # Promptness is timed from the disconnect, not from start: a cold Node start alone takes ~3 s.
        started, disconnected = time.perf_counter(), []
        def disconnect(event):
            if event and event['phase'] == 'coordinate_passes' and event['evaluated'] > 0 and time.perf_counter() - started > .3:
                disconnected.append(time.perf_counter())
                raise BrokenPipeError('browser cancelled during search')

        with patch('builder_server.subprocess.Popen', side_effect=record_child):
            with self.assertRaises(BrokenPipeError):
                execute('optimize', dict(weapon_id='18010000001', mode='bd', passes=20), disconnect)
        self.assertLess(time.perf_counter() - disconnected[0], 1, 'Cancellation did not stop the search promptly')
        self.assertEqual(len(children), 1)
        self.assertIsNotNone(children[0].poll(), 'Cancelled search Node process was left running')
        recovered = execute('evaluate', dict(weapon_id='18070000005', mode='bd'))
        self.assertEqual(recovered['stats']['weaponId'], '18070000005')


if __name__ == '__main__':
    unittest.main()
