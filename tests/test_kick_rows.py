"""Kick-row recogniser (tools/kick_rows.py): finds a known kick in made-up paths and rejects a rival row."""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from kick_rows import FRAMES, SCALE, START_MS, dots, evaluate, expected, sizes  # noqa: E402

KEYS = [{'Time': 0, 'Value': 1, 'ArriveTangent': -3, 'LeaveTangent': -3}, {'Time': 1, 'Value': 0, 'ArriveTangent': 0, 'LeaveTangent': 0}]


class KickRowTests(unittest.TestCase):
    def test_recovers_the_size_of_each_shot_past_hidden_frames(self):
        times = (np.arange(FRAMES) * 1000 / 60 - START_MS) / 1000 / .4
        true = np.array([.3, -.2, .05])
        paths = true[:, None] * evaluate(KEYS, times) * SCALE
        paths[:, :6] = np.nan  # muzzle flash
        np.testing.assert_allclose(sizes(paths, KEYS, .4), true, atol=1e-9)

    def test_row_range_includes_the_fixed_path(self):
        row = {'RandomKick': {'RandomYaw': {'MinValue': -.2, 'MaxValue': .2},
                              'CurveBlendOutYaw': {'LifeSpan': .3, 'CurveFloat': {'AssetPathName': 'back'}},
                              'GunKickTrans': {'KickTransItems': [{'KickTransScaleBase': .5, 'TranslationCurve': {'AssetPathName': 'path'}}]}}}
        _, life, low, high = expected(row, {'back': KEYS, 'path': [{'Value': .5}]}.get)
        self.assertEqual(life, .3)
        self.assertAlmostEqual(low, .05)
        self.assertAlmostEqual(high, .45)

    def test_finds_the_red_dot_only(self):
        frame = np.full((240, 240, 3), 90, np.int16)
        frame[100:103, 50:53] = (250, 20, 20)
        frame[10:13, 10:13] = 250
        found = dots(frame)
        self.assertEqual(len(found), 1)
        np.testing.assert_allclose(found[0], (51, 101))


if __name__ == '__main__':
    unittest.main()
