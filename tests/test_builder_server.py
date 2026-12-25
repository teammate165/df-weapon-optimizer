"""Builder API integration: real source resolution and optimizer result round-trip."""
import os
import subprocess
import sys
import http.client
import json
import select
import socket
import threading
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import client_packs
from builder_server import ROOT, Handler, Server, execute, pack, stop_run


class RequestCheckTests(unittest.TestCase):
    """The POST checks on input from outside the process: origin, host (DNS rebinding), size and run id."""
    @classmethod
    def setUpClass(cls):
        cls.server = Server(('127.0.0.1', 0), Handler)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def post(self, path, body, host=None, origin=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        headers = {'Content-Type': 'application/json', 'Host': host or f'127.0.0.1:{self.port}'}
        if origin:
            headers['Origin'] = origin
        connection.request('POST', path, body=body, headers=headers)
        response = connection.getresponse()
        status, payload = response.status, json.loads(response.read())
        connection.close()
        return status, payload

    def test_rejects_cross_origin_and_rebound_hosts(self):
        stop = json.dumps({'run_id': 'no-such-run-0000'})
        self.assertEqual(self.post('/api/stop', stop)[0], 200)
        self.assertEqual(self.post('/api/stop', stop, host=f'localhost:{self.port}')[0], 200)
        self.assertEqual(self.post('/api/stop', stop, origin='http://evil.example')[0], 403)
        rebound = f'evil.example:{self.port}'
        self.assertEqual(self.post('/api/stop', stop, host=rebound, origin='http://' + rebound)[0], 403)

    def test_rejection_waits_for_the_body(self):
        # A reply sent before the body is read is lost when the connection closes (Windows resets it).
        with socket.create_connection(('127.0.0.1', self.port), timeout=10) as client:
            client.sendall(f'POST /api/stop HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nOrigin: http://evil.example\r\n'
                           'Content-Length: 2\r\n\r\n'.encode())
            self.assertEqual(select.select([client], [], [], 0.3)[0], [])
            client.sendall(b'{}')
            self.assertIn(b' 403 ', client.recv(1000).split(b'\r\n')[0])

    def test_rejects_bad_sizes_and_run_ids(self):
        self.assertEqual(self.post('/api/evaluate', b'x' * 100_001)[0], 400)
        self.assertEqual(self.post('/api/stop', json.dumps({'run_id': '../x'}))[0], 400)
        self.assertEqual(self.post('/api/nothing', '{}')[0], 404)


class BuilderTests(unittest.TestCase):
    def test_rarity_overlay_marks_purple_parts(self):
        for weapon_id, item_id in (('18010000052', '13020000628'), ('18010000052', '13020000629'),
                                   ('18040000003', '13120000400')):
            self.assertEqual(pack(weapon_id)['display']['objects'][item_id]['rarityId'], '紫', item_id)

    def test_kick_stats_follow_the_part_firing_animation_row(self):
        # The AKM combo (13020000357) swaps in client firing-animation row 60 (data/client_firing_anim.json).
        request = dict(weapon_id='18010000006', mode='bd', shot_count=2)
        stock = execute('evaluate', request)['stats']['current']['recoil']
        combo = execute('evaluate', dict(request, config=[dict(slotPath='2', itemId='13020000357')]))['stats']['current']['recoil']
        row = pack('18010000006')['firingKickRows']['60']['randomKick']['yaw']
        own = pack('18010000006')['firingKickProfile']['randomKick']['yaw']
        # Row 60's yaw range is about half the AKM's own; the combo's intensity change alone is a few percent.
        self.assertLess(row['max'] - row['min'], 0.6 * (own['max'] - own['min']))
        self.assertLess(combo['randomKickHorizontal'], 0.6 * stock['randomKickHorizontal'])

    def test_kick_is_unmeasured_when_only_a_part_brings_a_kick_row(self):
        weapons = [w for w in client_packs.weapons() if not pack(w).get('firingKickProfile')
                   and 'WeaponAppearanceTable.FiringAnimId' in json.dumps(pack(w))]
        self.assertTrue(weapons)
        for weapon_id in weapons:
            result = execute('optimize', dict(weapon_id=weapon_id, mode='bd', preset='recoil', search_method='coordinate_passes',
                passes=1, stat_limits=dict(randomKickVertical=0, springKickVertical=0)))
            self.assertNotIn('firingKickRows', pack(weapon_id))
            self.assertEqual(result.get('ignored_stat_limits'), ['randomKickVertical', 'springKickVertical'], weapon_id)

    def test_kick_limits_work_in_both_builder_search_methods(self):
        baseline = execute('evaluate', dict(weapon_id='18010000001', mode='bd'))['stats']['current']['recoil']
        limits = {
            'randomKickVertical': baseline['randomKickVertical'] * 1.1,
            'springKickVertical': baseline['springKickVertical'] * 1.1,
        }
        for method, options in (
            ('coordinate_passes', {'passes': 1}),
            ('exact_ordinary_staged', {'time_limit_seconds': 2}),
        ):
            with self.subTest(method=method):
                if method != 'coordinate_passes' and not RUST_BINARY.exists():
                    self.skipTest('Rust solver not built (cargo build --release --manifest-path solver/Cargo.toml)')
                result = execute('optimize', dict(weapon_id='18010000001', mode='bd', preset='recoil',
                    search_method=method, stat_limits=limits, **options))
                rows = [row for row in result['results'] if row['status'] == 'best_found']
                self.assertTrue(rows)
                for row in rows:
                    for key, limit in limits.items():
                        self.assertLessEqual(row['detailedValues'][key], limit)

    def test_ads_recoil_spans_use_twenty_shots_at_any_graph_length(self):
        request = dict(weapon_id='18010000001', mode='bd', config=[dict(slotPath='1', itemId='13030000109')])
        short = execute('evaluate', dict(request, shot_count=2))['stats']
        long = execute('evaluate', dict(request, shot_count=40))['stats']
        for build in ('base', 'current'):
            points = long[build]['recoil']['adsTrajectory']
            self.assertEqual(len(points), 40)
            self.assertEqual(short[build]['recoil']['adsTrajectory'], points[:2])
            for axis, key in (('x', 'adsHorizontalSpan'), ('y', 'adsVerticalSpan')):
                values = [0, *(point[axis] for point in points[:20])]
                self.assertAlmostEqual(short[build]['recoil'][key], max(values) - min(values))
                self.assertEqual(short[build]['recoil'][key], long[build]['recoil'][key])

    def test_generated_build_round_trip_and_modes(self):
        for mode in ('bd', 'mp', 'sol'):
            with self.subTest(mode=mode):
                request = dict(weapon_id='18010000001', mode=mode, shot_count=20, passes=2)
                if mode == 'sol':
                    request['budget'] = 300000
                result = execute('optimize', request)
                self.assertEqual([r['label'] for r in result['results']],
                                 ['Max', 'Alternate 1', 'Alternate 2'] if mode == 'sol' else ['Max', 'Balanced', 'Min'])
                base = execute('evaluate', dict(weapon_id=request['weapon_id'], mode=mode))
                self.assertEqual(result['baseline_stats'], base['effective_stats'])
                for row in result['results']:
                    if row['status']=='unavailable':
                        self.assertEqual(mode,'mp')
                        continue
                    self.assertEqual(row['status'], 'best_found')
                    evaluated = execute('evaluate', dict(request, config=row['config'], tunes=row['tunes']))
                    self.assertEqual(evaluated['cost'], row['cost'])
                    self.assertEqual(evaluated['build']['config'], row['config'])
                    if mode == 'bd':
                        self.assertEqual(row['budget'], 800)
                    if mode == 'mp':
                        self.assertIsNone(row['cost'])
                        self.assertIsNone(row['budget'])

    def test_invalid_mode_and_calibration(self):
        with self.assertRaisesRegex(ValueError, 'Unknown mode'):
            execute('evaluate', dict(weapon_id='18010000001', mode='invalid'))
        with self.assertRaisesRegex(ValueError, 'Invalid calibration'):
            execute('evaluate', dict(weapon_id='18010000001', mode='bd', config=[dict(slotPath='1', itemId='13030000109')], tunes={'1': {'authoring:part:13030000109:tune:thickness:0': 999}}))

    def test_part_comparisons_match_independent_builds_and_preserve_current_tuning(self):
        request = dict(weapon_id='18010000001', mode='bd', config=[dict(slotPath='1', itemId='13030000109')])
        initial = execute('evaluate', request)
        control = initial['controls'][0]
        request['tunes'] = {control['slotPath']: {control['id']: control['values'][-1]}}
        compared = execute('evaluate', dict(request, compare_slot='1'))
        by_item = {row['itemId']: row for row in compared['comparisons']}
        for item_id in ('', '13030000109', '13030000111'):
            with self.subTest(item_id=item_id):
                expected_request = dict(request)
                if item_id != '13030000109':
                    expected_request['config'] = [dict(slotPath='1', itemId=item_id)] if item_id else []
                    expected_request['tunes'] = {}
                expected = execute('evaluate', expected_request)['stats']['current']
                self.assertTrue(by_item[item_id]['available'])
                for group, fields in by_item[item_id]['stats'].items():
                    for key, value in fields.items():
                        self.assertEqual(value, expected[group][key], f'{group}.{key}')

    def test_response_curves_match_preserved_reference_and_current_tuned_build(self):
        root = Path(__file__).resolve().parents[1]
        references = json.loads((root / 'data/stat_curves/responses.json').read_text('utf-8'))['responses']
        mappings = {
            '3': ('control', {'vertical': 'auto_vertical', 'horizontal': 'auto_horizontal', 'random_kick': 'random_kick', 'spring_kick': 'spring_kick'}),
            '5': ('handling', {'ads': 'ads_ms', 'sprint_to_fire': 'sprint_to_fire_ms', 'ads_move': 'ads_move_mps'}),
            '6': ('stability', {'breath': 'breath_deg', 'hold': 'hold_breath_s', 'held_recoil': 'held_recoil', 'hit': 'hit_sway', 'movement': 'move_sway'}),
            '4': ('accuracy', {'hip': 'hip_deg', 'maximum': 'hip_max_deg', 'moving': 'hip_moving_deg'}),
        }
        for mode in ('bd', 'sol', 'mp'):
            for attribute, (stat, metrics) in mappings.items():
                with self.subTest(mode=mode, attribute=attribute):
                    result = execute('evaluate', dict(weapon_id='18010000001', mode=mode, response_stat=attribute))
                    curve = result['response_curve']
                    reference = next(r for r in references if r['weapon_id'] == '18010000001' and r['mode'] == mode and r['stat'] == stat)
                    for key, reference_key in metrics.items():
                        actual = next(s for s in curve['series'] if s['key'] == key)
                        expected = next(s for s in reference['series'] if s['key'] == reference_key)
                        for point in (0, 50, 100, 150):
                            self.assertAlmostEqual(actual['values'][curve['xs'].index(point)], expected['values'][reference['xs'].index(point)], places=8)
        request = dict(weapon_id='18010000001', mode='bd', config=[dict(slotPath='1', itemId='13030000111')])
        initial = execute('evaluate', request)
        control = initial['controls'][0]
        request['tunes'] = {control['slotPath']: {control['id']: control['values'][-1]}}
        result = execute('evaluate', dict(request, response_stat='3'))
        curve = result['response_curve']
        self.assertEqual(curve['current_main'], result['stats']['current']['mainAttr']['3'])
        index = curve['xs'].index(curve['current_main'])
        self.assertAlmostEqual(curve['series'][0]['values'][index], result['stats']['current']['raw']['aimContinueVerticalRecoilScale'])
        an94 = execute('evaluate', dict(weapon_id='18010000052', mode='bd', response_stat='3'))
        curve = an94['response_curve']
        self.assertAlmostEqual(curve['series'][0]['values'][curve['xs'].index(curve['current_main'])], an94['stats']['current']['raw']['aimContinueVerticalRecoilScale'])


RUST_BINARY = Path(__file__).resolve().parents[1] / 'solver/target/release' / (
    'solver.exe' if sys.platform == 'win32' else 'solver')


@unittest.skipUnless(RUST_BINARY.exists(), 'Rust solver not built (cargo build --release --manifest-path solver/Cargo.toml)')
class RustLocalTests(unittest.TestCase):
    """Rust (local): the Workshop's route to the Rust solver (spec §10 milestone 7)."""
    request = dict(weapon_id='18020000001', mode='bd', preset='recoil', time_limit_seconds=0,
                   weights=dict(pattern=0.5, camera=0, kick=0.5))

    def test_certifies_mp5(self):
        # No Exact ordinary comparison since the perceived recoil score (2026-12-21): Node Exact ordinary has no branch
        # bound for it and is being retired; brute-force parity is tests/native_oracle.mjs.
        rust = execute('optimize', dict(self.request, search_method='rust'))
        self.assertEqual(rust['solver']['name'], 'rust')
        self.assertTrue(rust['solver']['exhausted'])
        self.assertEqual(rust['solver']['labels'], dict(Max='certified', Min='certified', Balanced='certified'))
        for row in rust['results']:
            self.assertEqual((row['certified'], row['gap']), (True, 0))
            self.assertEqual(set(row['stats']), {'control', 'handling', 'stability', 'accuracy'})
            self.assertEqual(row['recoil_path']['status'], 'modeled')

    def test_refusals_reach_the_page(self):
        for change, message in ((dict(preset='agility'), 'Highest Agility was removed'),
                                (dict(time_limit_seconds=0.5), 'search time')):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, message):
                execute('optimize', dict(self.request, search_method='rust', **change))
        with self.assertRaisesRegex(ValueError, 'Invalid run id'):
            execute('optimize', dict(self.request, search_method='rust', run_id='../x'))
        self.assertFalse(stop_run('no-such-run-0000'))
        script = ("import('./tools/rust_workshop.mjs').then(m=>console.log(m.rustRefusal("
                  "{preset:'recoil'},'missing.exe')))")
        refusal = subprocess.run(['node', '-e', script], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        self.assertIn('not built', refusal)

    def test_stop_returns_best_found_rows_with_gaps(self):
        # One thread and 1 ms per node (ACCEL_TEST_NODE_DELAY_US), so the stop sent once a build is found lands
        # mid-search on CI-19 however fast it solves.
        os.environ['DF_RUST_THREADS'] = '1'
        os.environ['ACCEL_TEST_NODE_DELAY_US'] = '1000'
        try:
            run_id = 'test-stop-' + uuid.uuid4().hex
            sent = []

            def progress(event):
                if event and event.get('solver') == 'rust' and event.get('incumbent') is not None and not sent:
                    sent.append(stop_run(run_id))
            result = execute('optimize', dict(self.request, weapon_id='18010000038', search_method='rust',
                                              run_id=run_id), progress)
        finally:
            del os.environ['DF_RUST_THREADS']
            del os.environ['ACCEL_TEST_NODE_DELAY_US']
        self.assertEqual(sent, [True])
        self.assertTrue(result['solver']['interrupted'])
        self.assertFalse(result['solver']['exhausted'])
        rows = [row for row in result['results'] if row['status'] == 'best_found']
        self.assertTrue(any(row['proof'] == 'Best found' for row in rows))
        for row in rows:
            if not row['certified']:
                self.assertEqual(row['proof'], 'Best found')
                # A phase the stop reached before it started has no bound, so its gap is null (solver main.rs).
                if row['gap'] is not None:
                    self.assertGreaterEqual(row['gap'], 0)


if __name__ == '__main__':
    unittest.main()
