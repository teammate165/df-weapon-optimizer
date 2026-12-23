"""Compare each catalog socket's options with DeltaForceAPI ListItemCompatibleParts (which parts fit which host).

  python tools/audit_slot_legality.py [--refresh] [--out .scratch/slot-legality/report.json]

Needs DF_API_KEY, and data/deltaforceapi_map.json and .scratch/slot-legality/guests.json (each part's slot types) from
tools/build_deltaforceapi_map.py. Responses are cached under
.scratch/slot-legality/api/ (--refresh refetches). Per host socket it reports:
  extra:   our options the API does not list for that socket (possibly not mountable in game)
  missing: catalog parts the API lists that our socket lacks. The API matches by slot type, so most of these do not
           fit in game (2026-12-15: 1 of 6 checked did); confirm in game before adding a socket option
Sockets the map can't pair with an API socket are listed as unpaired. API data is a separate source: report
differences, don't overwrite the catalog (see the deltaforce-api skill).
"""
import argparse
import json
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / '.claude/skills/deltaforce-api/scripts'))
import builder_server  # noqa: E402
import dfapi  # noqa: E402
from build_deltaforceapi_map import GUESTS  # noqa: E402
from client_packs import LEGACY_ITEMS  # noqa: E402

CACHE = ROOT / '.scratch/slot-legality/api'


def compatible(api_id, refresh):
    path = CACHE / f'{api_id}.json'
    if path.exists() and not refresh:
        return json.loads(path.read_text('utf-8'))
    for attempt in range(5):
        try:
            items = dfapi.call_all('ListItemCompatibleParts', {'itemId': api_id}).get('items', [])
            break
        except SystemExit as error:  # dfapi exits on HTTP errors; retry rate limits only
            if '429' not in str(error) or attempt == 4:
                raise
            time.sleep(2 ** attempt)
    slim = [{'id': i['id'], 'name': i['name']} for i in items]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(slim), 'utf-8')
    return slim


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--out', default=str(ROOT / '.scratch/slot-legality/report.json'))
    args = parser.parse_args()
    amap = json.loads((ROOT / 'data/deltaforceapi_map.json').read_text('utf-8'))
    if not GUESTS.exists():
        sys.exit(f'{GUESTS} is missing: run python tools/build_deltaforceapi_map.py first.')
    guests = json.loads(GUESTS.read_text('utf-8'))
    if not any(guests.values()):
        sys.exit('No part has a slot type; the API response changed. Fix tools/build_deltaforceapi_map.py first.')
    to_catalog, api_of = amap['items'], {c: a for a, c in amap['items'].items()}
    catalog = builder_server.catalog()
    names = {**catalog['names'], **{w['id']: w['name'] for w in catalog['weapons']}}

    options = defaultdict(lambda: defaultdict(set))  # host -> socket number -> options (all weapons, all modes)
    for weapon in catalog['weapons']:
        for host, provider in builder_server.pack(weapon['id'])['assembly']['socketProviders'].items():
            for socket in provider['sockets']:
                options[host][socket['socketId']].update(socket['optionItemIds'])

    with ThreadPoolExecutor(8) as pool:
        hosts = [h for h in options if h in api_of]
        fits_of = dict(zip(hosts, pool.map(lambda h: compatible(api_of[h], args.refresh), hosts)))
    report, unpaired, skipped = [], [], []
    for host in sorted(options):
        if host not in api_of:
            skipped.append(host)  # internal parts: no API id to ask about
            continue
        by_number = {n: s for s, n in amap['sockets'].get(host, {}).items()}
        fits = fits_of[host]
        for number, ours in sorted(options[host].items()):
            api_socket = by_number.get(number)
            if not api_socket:
                unpaired.append({'host': host, 'host_name': names.get(host, host), 'socket': number})
                continue
            listed = {to_catalog[i['id']] for i in fits if api_socket in guests.get(i['id'], []) and i['id'] in to_catalog}
            extra = sorted(i for i in ours - listed if i in api_of)  # parts with no API id can't be checked
            missing = sorted(listed - ours)
            if extra or missing:
                report.append({'host': host, 'host_name': names.get(host, host), 'socket': number,
                               'extra': [{'id': i, 'name': names.get(i, i), 'legacy': i in LEGACY_ITEMS} for i in extra],
                               'missing': [{'id': i, 'name': names.get(i, i)} for i in missing]})
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps({'differences': report, 'unpaired': unpaired, 'skipped_hosts': skipped},
                                         ensure_ascii=False, indent=1), 'utf-8')
    print(f'{len(report)} sockets differ ({sum(len(r["extra"]) for r in report)} extra, '
          f'{sum(len(r["missing"]) for r in report)} missing); {len(unpaired)} sockets unpaired; '
          f'{len(skipped)} hosts without an API id. Report: {args.out}')


if __name__ == '__main__':
    main()
