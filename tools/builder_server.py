"""Local builder and optimizer: python tools/builder_server.py [--port 8766] [--dev] (Python 3 + Node).

Serves what the live site would be (a fresh Pages export of this checkout, WebAssembly solver included, rebuilt at
start into .scratch/local-site) plus one local extra: Rust (local), the native Rust solver here.
--dev serves builder/ as is instead (no rebuild; edits show on reload; every search runs through this server).
"""
import argparse
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from queue import Queue, Empty
from functools import lru_cache
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import client_packs
from client_packs import LEGACY_ITEMS, ROOT, build_pack, extras, without_legacy
from prepare_project_runtime import prepare

REFERENCE = ROOT / '.scratch/calibration-check'
prepare(REFERENCE)
RUNTIME_VERSION = json.loads((ROOT / 'data/dfttk/manifest.json').read_text('utf-8'))['version']  # the pinned calculator's release


@lru_cache(maxsize=None)
def pack(weapon_id):
    return build_pack(weapon_id)


def catalog():
    translations = json.loads((ROOT / 'translation/translations.json').read_text('utf-8'))
    shop = {**client_packs._json('client_gunsmith.json')['shop']}  # Detonation tiers, limits, prices and part costs (tools/import_client_gunsmith.py)
    with sqlite3.connect(f'{(ROOT / "delta_force_weapons.sqlite").as_uri()}?mode=ro', uri=True) as db:
        weapon_prices = dict(db.execute("SELECT item_id,price_daily FROM prices WHERE item_type='weapon'"))
        prices = dict(db.execute("SELECT item_id,price_daily FROM prices WHERE item_type='part'"))
        sources = [dict(zip(('type', 'currency', 'updated_at', 'source'), r)) for r in db.execute('SELECT item_type,currency,updated_at,source FROM price_sources')]
        weapons = [dict(id=i, name=translations.get('weapon:' + key, {}).get('english') or name, original=name, category=category, price=weapon_prices.get(i), tier=shop['weapons'].get(i)) for key, i, name, category in db.execute('SELECT profile_key,weapon_id,name,category FROM weapons WHERE is_variant=0') if i in client_packs.weapons()]
        names = {i: translations.get('part:' + i, {}).get('english') or name for i, name in db.execute('SELECT item_id,name FROM parts')}
        slots = dict(db.execute('SELECT item_id,slot FROM parts'))
    prices.update(extras()['prices'])
    # Weapons and parts newer than the database, from the client.
    items = client_packs._json('client_frame.json')['items']
    categories = {w['id'][:4]: w['category'] for w in weapons}
    for i in sorted(set(client_packs.weapons()) - {w['id'] for w in weapons}):
        name = items[i]['name']
        weapons.append(dict(id=i, name=translations.get(f'weapon:{i}:base', {}).get('english') or name, original=name,
                            category=categories.get(i[:4], ''), price=weapon_prices.get(i), tier=shop['weapons'].get(i)))
    # A pump mode is an entry of its own with its weapon's price, tier and limits; `baseId` is the item it belongs to.
    by_id, pumps = {w['id']: w for w in weapons}, client_packs.pump_entries()
    weapons += [{**by_id[base], 'id': entry, 'name': f"{by_id[base]['name']} (Pump)", 'baseId': base} for entry, base in pumps.items()]
    shop['weapons'] = {**shop['weapons'], **{entry: shop['weapons'][base] for entry, base in pumps.items()}}
    for i, entry in items.items():
        shown = client_packs.display(i, entry)
        if i not in names and shown['objectType'] == 'part' and shown['playerSelectable']:
            names[i] = translations.get('part:' + i, {}).get('english') or entry['name']
            slots[i] = shown['categoryId']
    return dict(weapons=weapons, names=names, slots=slots, shop=shop, prices=prices, legacy=sorted(LEGACY_ITEMS), provenance=dict(data_version=client_packs.version(), runtime_version=RUNTIME_VERSION, price_sources=sources, model_policies={'laser_bonus_stacking': 'strongest_per_stat_v1'}, global_verified=False))


# Streamed Rust (local) runs by the page's run id, so POST /api/stop can reach the bridge's stdin.
RUNS = {}
RUNS_LOCK = threading.Lock()
RUN_ID = re.compile(r'[A-Za-z0-9-]{8,64}')


def stop_run(run_id):
    """Ask a streamed Rust run to stop; it answers with Best found rows. False if no such run."""
    with RUNS_LOCK:
        process = RUNS.get(run_id)
    if process is None or process.poll() is not None:
        return False
    try:
        process.stdin.write('{"cmd":"stop"}\n')
        process.stdin.flush()
    except (OSError, ValueError):
        return False
    return True


def execute(action, request, on_progress=None):
    if action not in ('evaluate', 'optimize'):
        raise ValueError('Unknown action')
    if request.get('weapon_id') not in client_packs.entries():
        raise ValueError('Unknown weapon')
    if request.get('mode') not in ('bd', 'mp', 'sol'):
        raise ValueError('Unknown mode')
    if not isinstance(request.get('shot_count', 20), int) or not 2 <= request.get('shot_count', 20) <= 200:
        raise ValueError('Shot count must be 2–200')
    run_id = request.pop('run_id', None)
    if run_id is not None and not (isinstance(run_id, str) and RUN_ID.fullmatch(run_id)):
        raise ValueError('Invalid run id')
    data = catalog()
    if action == 'optimize' and request['mode'] == 'bd':
        request['budgets'] = [data['shop']['weapons'][request['weapon_id']]['gunsmithLimit']]
    weapon = pack(request['weapon_id']) if request.pop('allow_legacy', False) is True else without_legacy(pack(request['weapon_id']))
    payload = dict(action=action, request=request, pack=weapon, **{k: data[k] for k in ('shop', 'prices', 'provenance')})
    if on_progress is not None:
        payload['stream_progress'] = True
    with tempfile.TemporaryDirectory(prefix='df-builder-') as directory:
        source = Path(directory) / 'input.json'
        source.write_text(json.dumps(payload), 'utf-8')
        if on_progress is not None:
            return execute_stream(source, on_progress, run_id)
        # Exhaustive screening has no deadline; the solve budget starts at calibration.
        timeout = None if action == 'optimize' else 180
        result = subprocess.run(['node', str(ROOT / 'tools/builder_bridge.mjs'), str(source), str(REFERENCE)], stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf-8', timeout=timeout)
    if result.returncode:
        error = next((line.strip() for line in result.stderr.splitlines() if line.startswith('Error:')), 'The model could not resolve this build.')
        raise ValueError(error.removeprefix('Error: '))
    return json.loads(result.stdout)


def execute_stream(source, on_progress, run_id=None):
    """Heartbeat writes detect disconnected browsers even during a SCIP solve."""
    with tempfile.TemporaryFile(mode='w+', encoding='utf-8') as errors:
        process = subprocess.Popen(['node', str(ROOT / 'tools/builder_bridge.mjs'), str(source), str(REFERENCE)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors, text=True, encoding='utf-8')
        if run_id:
            with RUNS_LOCK:
                RUNS[run_id] = process
        lines = Queue()

        def read_lines():
            try:
                for line in process.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        reader = threading.Thread(target=read_lines, daemon=True)
        reader.start()
        result = None
        try:
            while True:
                try:
                    line = lines.get(timeout=1)
                except Empty:
                    on_progress(None)
                    continue
                if line is None:
                    break
                event = json.loads(line)
                if 'progress' in event:
                    on_progress(event['progress'])
                if 'result' in event:
                    result = event['result']
            process.wait()
            if process.returncode or result is None:
                errors.seek(0)
                error = next((line.strip() for line in errors if line.startswith('Error:')), 'Search ended without a complete result.')
                raise ValueError(error.removeprefix('Error: '))
            return result
        finally:
            if run_id:
                with RUNS_LOCK:
                    RUNS.pop(run_id, None)
            if process.poll() is None:
                process.kill()
            process.wait()
            reader.join(timeout=2)
            process.stdout.close()
            try:
                process.stdin.close()
            except OSError:
                pass


class Server(ThreadingHTTPServer):
    # The page requests ~40 modules at once; the default queue of 5 refuses some of them.
    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.webp': 'image/webp'}

    site = ROOT / 'builder'  # the --dev page; __main__ points it at the local Pages export

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(self.site), **kwargs)

    def end_headers(self):
        # This is a local editor preview. Do not retain stale ES-module labels
        # or styles between iterations, including imported child modules.
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def reply(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlsplit(self.path).path == '/api/catalog':
            self.reply(200, catalog())
        elif (names := re.fullmatch(r'/data/(client_names_[a-zA-Z-]+\.json)', urlsplit(self.path).path)) and (ROOT / 'data' / names[1]).is_file():
            self.reply(200, json.loads((ROOT / 'data' / names[1]).read_text('utf-8')))
        else:
            super().do_GET()

    def do_POST(self):
        # Keep the local computational API same-origin, including browser requests.
        # A Host check also stops DNS rebinding, where a page's own domain resolves to 127.0.0.1.
        # Read the body before any reply: closing with unread data resets the connection on Windows and loses the reply.
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            length = 0
        body = self.rfile.read(max(0, min(length, 200_000)))
        host, port = self.headers.get('Host', ''), self.server.server_address[1]
        origin = self.headers.get('Origin')
        if host not in (f'127.0.0.1:{port}', f'localhost:{port}') or (origin and origin != 'http://' + host):
            self.reply(403, dict(error='Cross-origin request rejected'))
            return
        if self.path == '/api/stop':
            try:
                run_id = json.loads(body).get('run_id') if 0 < length <= 1000 else None
            except (ValueError, AttributeError):
                run_id = None
            if not (isinstance(run_id, str) and RUN_ID.fullmatch(run_id)):
                self.reply(400, dict(error='Invalid run id'))
            else:
                self.reply(200, dict(stopping=stop_run(run_id)))
            return
        action = {'/api/evaluate': 'evaluate', '/api/optimize': 'optimize'}.get(self.path)
        if not action:
            self.reply(404, dict(error='Unknown endpoint'))
            return
        try:
            if not 0 < length <= 100_000:
                raise ValueError('Invalid request size')
            request = json.loads(body)
            if action == 'optimize' and self.headers.get('X-Progress-Stream') == '1':
                tracking = None
                tracking_path = ROOT / '.scratch' / 'exact-ordinary-tracking'
                try:
                    tracking_path.mkdir(parents=True, exist_ok=True)
                    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ') + '-' + uuid.uuid4().hex[:8]
                    tracking = (tracking_path / f'{run_id}.jsonl').open('x', encoding='utf-8')
                    tracking.write(json.dumps({'type': 'request', 'run_id': run_id,
                        'started_at': datetime.now(timezone.utc).isoformat(), 'request': request}, ensure_ascii=False) + '\n')
                    tracking.flush()
                except OSError:
                    if tracking:
                        tracking.close()
                    tracking = None
                self.send_response(200)
                self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
                self.end_headers()

                def send(event):
                    encoded = json.dumps(event, ensure_ascii=False)
                    if tracking:
                        try:
                            tracking.write(json.dumps({'type': 'event', 'at': datetime.now(timezone.utc).isoformat(),
                                'event': event}, ensure_ascii=False) + '\n')
                            tracking.flush()
                        except OSError:
                            pass
                    self.wfile.write((encoded + '\n').encode('utf-8'))
                    self.wfile.flush()

                try:
                    result = execute(action, request, lambda progress: send({'progress': progress} if progress else {'heartbeat': True}))
                    send({'result': result})
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    return  # execute_stream has already stopped the subprocess.
                except (ValueError, TypeError, KeyError) as error:
                    try:
                        send({'error': str(error)})
                    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                        pass
                finally:
                    if tracking:
                        tracking.close()
                return
            self.reply(200, execute(action, request))
        except (ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
            self.reply(400, dict(error=str(error)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('--port', type=int, default=8766)
    parser.add_argument('--dev', action='store_true', help='serve builder/ as is: no export, searches on this server')
    args = parser.parse_args()
    if not all((REFERENCE / name).exists() for name in ('curves.mjs', 'attributes.mjs', 'kernel.mjs')):
        raise SystemExit('Run python tools/verify_calibration_reference.py first.')
    if not args.dev:
        print('Building the local site (live site + Rust (local))...', flush=True)
        subprocess.run([sys.executable, str(ROOT / 'tools/build_github_pages.py'), '--local',
                        '--output', str(ROOT / '.scratch/local-site')], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        Handler.site = ROOT / '.scratch/local-site'
    server = Server(('127.0.0.1', args.port), Handler)
    print(f'Builder: http://127.0.0.1:{args.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
