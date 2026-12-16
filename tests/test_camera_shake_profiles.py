"""Camera shake amplitudes from DeltaForceAPI (tools/build_camera_shake_profiles.py) and their pack overlay."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

import build_camera_shake_profiles as shake  # noqa: E402

# The M4A1's ADS profile as GetItemWeapon returned it on 2026-12-16.
M4_PITCH = dict(wholeAmplitude=1, frequency=0.5, amplitudeMin=[0.55, 0.7], amplitudeMax=[0.65, 0.8], percent=[0.7, 0.3])
M4_YAW = dict(wholeAmplitude=1, frequency=1, amplitudeMin=[0.18, -0.27, 0.34, -0.4], amplitudeMax=[0.27, -0.18, 0.4, -0.34],
              percent=[0.35, 0.35, 0.15, 0.15])


class CameraShakeProfiles(unittest.TestCase):
    def test_amplitude_m4a1(self):
        self.assertAlmostEqual(shake.amplitude(M4_PITCH), 0.645, delta=1e-12)
        self.assertAlmostEqual(shake.amplitude(M4_YAW), 0.2685, delta=1e-12)

    def test_refuses_band_mismatch(self):
        with self.assertRaises(ValueError):
            shake.amplitude({**M4_PITCH, 'percent': [1.0]})

    def test_no_ads_recoil(self):
        self.assertIsNone(shake.profile_from_detailed({}))

    def test_profile_shape(self):
        recoil = dict(cameraShakePitch=M4_PITCH, cameraShakeYaw=M4_YAW)
        profile = shake.profile_from_detailed(dict(adsRecoil=recoil, hipRecoil=recoil))
        self.assertEqual(profile['ads']['pitch']['amplitude'], shake.amplitude(M4_PITCH))
        self.assertEqual(profile['hip']['yaw']['frequency'], 1)

    def test_data_file(self):
        profiles = json.loads((ROOT / 'data' / 'deltaforceapi_camera_shake.json').read_text(encoding='utf-8'))['profiles']
        self.assertEqual(len(profiles), 66)
        for missing in ('18010000052', '18010000049', '18050000033'):
            self.assertNotIn(missing, profiles)
        self.assertAlmostEqual(profiles['18010000001']['ads']['pitch']['amplitude'], 0.645, delta=1e-12)

    def test_pack_overlay(self):
        import builder_server
        self.assertAlmostEqual(builder_server.pack('18010000001')['cameraShakeProfile']['ads']['pitch']['amplitude'], 0.645,
                               delta=1e-12)
        self.assertNotIn('cameraShakeProfile', builder_server.pack('18010000052'))

    def test_monolith_capacity(self):
        import builder_server
        from sync_dfttk_database import M250_ID, MONOLITH_ID
        effects = builder_server.pack(M250_ID)['effectsByItemId'][MONOLITH_ID]
        capacity = {mode: [op['value'] for op in ops if op['target'] == 'GMagCapacity'] for mode, ops in effects.items()}
        self.assertEqual(capacity, {'sol': [75], 'mp': [150], 'bd': []})


if __name__ == '__main__':
    unittest.main()
