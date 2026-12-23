"""Has dfttk changed its stat formulas since our saved copy? Part of the game update checklist.

    python tools/check_calculator.py        (needs Node and network, under a minute)

Finds the calculator dfttk.com serves now, then runs it and the saved copy (tools/vendor/dfttk_calculator) on the same
builds of our own packs: every weapon and mode, stock and random parts and tunings. Prints each stat that differs.
Exit 0: same results. Exit 1: some stat differs, or the site's code no longer loads. It never changes the saved copy.
"""
import http.client
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

from client_packs import ROOT, build_pack, weapons
from verify_calibration_reference import MODULES, saved_sources, write_runtime

SITE = 'https://dfttk.com'
WORK = ROOT / '.scratch' / 'calculator-check'


def get(path):
    request = urllib.request.Request(SITE + path, headers={'User-Agent': 'calculator-check/1.0'})
    for wait in (3, None):  # one retry: the site drops a connection now and then
        try:
            return urllib.request.urlopen(request, timeout=20).read().decode('utf-8')
        except (OSError, http.client.HTTPException) as error:
            if wait is None or isinstance(error, urllib.error.HTTPError):
                sys.exit(f'dfttk.com did not answer ({path}: {error}); try again later')
            time.sleep(wait)


def current_names():
    """{key: file name} of the calculator the site's page scripts import."""
    queue, seen, found = re.findall(r'/static/([\w.-]+\.js)', get('/')), set(), {}
    queue.sort(key=lambda name: not name.startswith('src-'))  # the main script, which imports it today
    while queue and len(seen) < 40:
        name = queue.pop(0)
        if name in seen:
            continue
        seen.add(name)
        text = get('/static/' + name)
        for key, part in MODULES.items():
            if match := re.search(rf'weaponBuilderV3{part}-[\w-]+\.js', text):
                found[key] = match[0]
        if len(found) == len(MODULES):
            return found
        queue += re.findall(r'[\w-]+-[\w-]{8}\.js', text)
    sys.exit('Calculator not found on dfttk.com: the site changed, look for weaponBuilderV3AttributeCalculator by hand')


def main():
    saved, recorded = saved_sources()
    names = current_names()
    if all(recorded[key]['url'].endswith('/' + name) for key, name in names.items()):
        print('dfttk serves the saved calculator: no change')
        return 0
    print('dfttk serves other files:', ', '.join(names.values()))
    write_runtime(saved, WORK / 'saved')
    write_runtime({key: get('/static/' + name) for key, name in names.items()}, WORK / 'current')
    (WORK / 'packs.json').write_text(json.dumps([build_pack(weapon) for weapon in weapons()]), encoding='utf-8')
    return subprocess.run(['node', str(ROOT / 'tools' / 'check_calculator.mjs'), str(WORK)]).returncode


if __name__ == '__main__':
    sys.exit(main())
