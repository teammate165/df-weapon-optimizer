"""Write data/deltaforceapi_camera_shake.json: each weapon's ADS and hip-fire camera shake from DeltaForceAPI GetItemWeapon.

    python tools/build_camera_shake_profiles.py        (needs DF_API_KEY)

Each axis keeps the API's fields and adds `amplitude`, the expected absolute shake per shot:
wholeAmplitude x sum of percent_i x (|amplitudeMin_i| + |amplitudeMax_i|) / 2. `apply_local_overlays` puts a weapon's entry
on its pack as `cameraShakeProfile`; builder/detailed-stats.mjs turns it into the camera-shake stats. Weapons whose
response has no detailed stats get no entry. Refuses a weapon whose shake differs between game modes.
"""
import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DFAPI = ROOT / '.claude' / 'skills' / 'deltaforce-api' / 'scripts' / 'dfapi.py'
ITEM_MAP = ROOT / '.claude' / 'skills' / 'deltaforce-api' / 'reference' / 'item_map.json'
OUT = ROOT / 'data' / 'deltaforceapi_camera_shake.json'
MODES = ('DETONATION', 'OPERATIONS', 'WARFARE')


def amplitude(axis):
    bands = zip(axis['amplitudeMin'], axis['amplitudeMax'], axis['percent'], strict=True)  # ValueError on a length mismatch
    return axis['wholeAmplitude'] * sum(weight * (abs(low) + abs(high)) / 2 for low, high, weight in bands)


def profile_from_detailed(detailed):
    """{ads: {pitch, yaw}, hip: {pitch, yaw}} from a GetItemWeapon `detailedStats`, or None without an ADS recoil profile."""
    if not detailed.get('adsRecoil'):
        return None
    return {phase: {axis: {**detailed[key]['cameraShake' + name], 'amplitude': amplitude(detailed[key]['cameraShake' + name])}
                    for axis, name in (('pitch', 'Pitch'), ('yaw', 'Yaw'))}
            for phase, key in (('ads', 'adsRecoil'), ('hip', 'hipRecoil'))}


def fetch(api_id, mode, folder):
    out = Path(folder) / f'{api_id}_{mode}.json'
    request = json.dumps({'id': api_id, 'gameMode': 'GAME_MODE_' + mode})
    subprocess.run([sys.executable, str(DFAPI), 'GetItemWeapon', request, '--out', str(out)], check=True, capture_output=True)
    return json.loads(out.read_text(encoding='utf-8')).get('detailedStats') or {}


def main():
    weapons = json.loads(ITEM_MAP.read_text(encoding='utf-8'))['weapon']
    jobs = [(weapon_id, entry['api'][0]['id'], mode) for weapon_id, entry in sorted(weapons.items()) for mode in MODES]
    with tempfile.TemporaryDirectory() as folder, ThreadPoolExecutor(4) as pool:
        detailed = list(pool.map(lambda job: fetch(job[1], job[2], folder), jobs))
    profiles = {}
    for index in range(0, len(jobs), len(MODES)):
        weapon_id = jobs[index][0]
        by_mode = [profile_from_detailed(d) for d in detailed[index:index + len(MODES)]]
        if any(p != by_mode[0] for p in by_mode):
            raise ValueError(f'{weapon_id}: camera shake differs between game modes')
        if by_mode[0]:
            profiles[weapon_id] = by_mode[0]
    payload = {'source': 'DeltaForceAPI GetItemWeapon detailedStats.{ads,hip}Recoil.cameraShake{Pitch,Yaw}',
               'fetched_at': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'profiles': profiles}
    OUT.write_text(json.dumps(payload, indent=1, sort_keys=True) + '\n', encoding='utf-8', newline='\n')
    print(f'{len(profiles)} of {len(weapons)} weapons -> {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
