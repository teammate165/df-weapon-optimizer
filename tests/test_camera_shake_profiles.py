"""Camera shake amplitudes from the client's recoil rows (tools/import_client_rows.py) and their pack overlay."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

from import_client_rows import camera_shake  # noqa: E402

# The M4A1's ADS rows (WeaponRecoilTable 11011, client 1.103.37119.20); DeltaForceAPI gave the same on 2026-12-16.
AXIS = dict(AfterFireCycleTime=0.3, AfterFireDampingRatio=7.0, InFireDampingRatio=0.0, ShiftMin=0.1, ShiftMax=0.3)
M4_PITCH = dict(AXIS, WholeAmplitude=1.0, Frequency=0.5, AmplitudeMin=[0.55, 0.7], AmplitudeMax=[0.65, 0.8], Percent=[0.7, 0.3])
M4_YAW = dict(AXIS, WholeAmplitude=1.0, Frequency=1.0, AmplitudeMin=[0.18, -0.27, 0.34, -0.4],
              AmplitudeMax=[0.27, -0.18, 0.4, -0.34], Percent=[0.35, 0.35, 0.15, 0.15])


class CameraShakeProfiles(unittest.TestCase):
    def test_amplitude_m4a1(self):
        self.assertAlmostEqual(camera_shake(M4_PITCH)['amplitude'], 0.645, delta=1e-12)
        self.assertAlmostEqual(camera_shake(M4_YAW)['amplitude'], 0.2685, delta=1e-12)

    def test_refuses_band_mismatch(self):
        with self.assertRaises(ValueError):
            camera_shake({**M4_PITCH, 'Percent': [1.0]})

    def test_data_file(self):
        rows = json.loads((ROOT / 'data' / 'client_rows.json').read_text(encoding='utf-8'))['profiles']['recoil']
        shake = rows['authoring:weapon:18010000001:adsRecoil']['cameraShake']
        self.assertAlmostEqual(shake['pitch']['amplitude'], 0.645, delta=1e-12)

    def test_pack_overlay(self):
        import builder_server
        self.assertAlmostEqual(builder_server.pack('18010000001')['cameraShakeProfile']['ads']['pitch']['amplitude'], 0.645,
                               delta=1e-12)
        # DeltaForceAPI had no shake for these three; the client does.
        for wid in ('18010000052', '18010000049', '18050000033'):
            self.assertIn('cameraShakeProfile', builder_server.pack(wid))

    def test_monolith_capacity(self):
        import builder_server
        from sync_dfttk_database import M250_ID, MONOLITH_ID
        effects = builder_server.pack(M250_ID)['effectsByItemId'][MONOLITH_ID]
        capacity = {mode: [op['value'] for op in ops if op['target'] == 'GMagCapacity'] for mode, ops in effects.items()}
        self.assertEqual(capacity, {'sol': [75], 'mp': [150], 'bd': []})


if __name__ == '__main__':
    unittest.main()
