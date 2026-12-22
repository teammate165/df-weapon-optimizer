import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import shot_times


class ShotTimes(unittest.TestCase):
    def test_audio_recovers_the_interval_from_frame_rounded_events(self):
        rng = np.random.default_rng(1)
        true = 500 + 96 * np.arange(25)
        samples = rng.normal(0, .002, 4 * shot_times.RATE).astype('f4')
        for t in true:
            start = int(t * shot_times.RATE / 1000)
            samples[start:start + 2400] += rng.normal(0, .5, 2400) * np.exp(-np.arange(2400) / 500)
        # The counter shows each shot on the next 60 FPS frame, two frames late.
        frames = (np.ceil(true * .06) + 2) / .06
        found = np.array(shot_times.refine(samples, list(frames)))
        self.assertEqual(len(found), 25)
        self.assertLess(np.abs(np.diff(found) - 96).max(), 2)
        self.assertAlmostEqual(np.diff(found).mean(), 96, delta=.1)


if __name__ == '__main__':
    unittest.main()
