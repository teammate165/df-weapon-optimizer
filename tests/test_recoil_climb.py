"""tools/recoil_climb.py: a scene moved by known steps is measured to half a pixel, and each shot's share is right.

    python -m unittest discover -s tests -p test_recoil_climb.py
"""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from recoil_climb import climb, held  # noqa: E402


class RecoilClimbTest(unittest.TestCase):
    def test_measures_known_steps(self):
        scene = np.kron(np.random.default_rng(1).integers(0, 255, (60, 40)), np.ones((8, 8)))
        times = np.arange(30) / 60
        moved = np.select([times < .1, times < .2, times < .3], [0, 10, 20], 30)  # the scene moves down as the camera climbs
        values = climb(np.stack([scene[100 - m:300 - m, :200] for m in moved]))
        np.testing.assert_allclose(values, moved, atol=.5)
        np.testing.assert_allclose(held(times, values, [.1, .2, .3]), [10, 20, 30], atol=.5)


if __name__ == '__main__':
    unittest.main()
