"""Import each weapon's attributes and fire control from the game client's WeaponAttributeTable, and compare with dfttk.

    python tools/import_client_weapons.py [<export>/data] [--content <client Content>] --version <client version> [--audit-only]

Converts the Operations attribute row into the pack's `weapon` fields (fire control, ammunition, timings, acoustics,
hit sway, base main stats). Per-mode fields read that mode's row (`RedirectDataTables/MP` Warfare, `BP` Detonation).
The breath sway base comes from the weapon's WeaponAppearanceTable `HoldBreathId` row in WeaponHoldBreathTable.
Writes data/client_weapons.json {source, weapons: {weaponId: {dotted pack path: value}}};
`tools/sync_dfttk_database.py` `apply_client_weapons` writes those values over dfttk's.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_table import export_root, merged, table_paths  # noqa: E402
from import_client_rows import close  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'client_weapons.json'


# Inferred: the weapon detail screen's BreathRange (native GetHoldBreathTableAttrByWeaponDesc, shown rounded to 2
# decimals) is 0.4 x StandBreathFactor on every weapon dfttk lists; the calculator's breath target is that factor.
BREATH_RANGE_PER_FACTOR = 0.4


def enum(value):
    return value.split('::')[-1]


def stats(pairs):
    return {p['Key']: p['Value'] for p in pairs}


def convert(row, by_mode, breath):
    """Dotted pack path -> value for one weapon. `by_mode` holds the mode's attribute rows, `breath` its hold-breath row."""
    return {
        'sway.baseBreathRangeDegrees': BREATH_RANGE_PER_FACTOR * breath['StandBreathFactor'],
        'fireControl.supportedModes': [enum(m) for m in row['SuppportFireModes']],
        'fireControl.fireIntervalSeconds': row['FireInterval'],
        'fireControl.sdkTiming.fireInterval': row['FireInterval'],
        'fireControl.sdkTiming.fireCd': row['FireCD'],
        'fireControl.sdkTiming.fireDelayTime': row['FireDelayTime'],
        'fireControl.sdkTiming.chamberTime': row['ChamberTime'],
        'fireControl.sdkTiming.fireRateMode': enum(row['FireRateMode']),
        'fireControl.sdkTiming.burstCount': row['BurstFireBulletCount'],
        'fireControl.sdkTiming.burstFireCd': row['BurstFireCD'],
        'fireControl.sdkTiming.burstFireInterval': row['BurstFireInterval'],
        'fireControl.sdkTiming.burstInterval': row['BurstInterval'],
        'fireControl.sdkTiming.autoFireSingleInterval': row['AutoFireSingleInterval'],
        'fireControl.sdkTiming.autoFireBurstInterval': row['AutoFireBurstInterval'],
        'fireControl.sdkTiming.singleFireTolerant': row['SingleFireTolerant'],
        'ammunition.ammoTypeId': str(row['AmmoType']),
        'ammunition.clipCapacity': row['WeaponClipAmmoCount'],
        'ammunition.maxCarriedAmmo': row['MaxCarriedAmmoCount'],
        'ammunition.maxCarriedAmmoByMode': {
            'sol': row['MaxCarriedAmmoCount'], 'mp': by_mode['mp']['MaxCarriedAmmoCount'],
            'bd': by_mode['bd']['MaxCarriedAmmoCount_BombDefusal']},
        'ammunition.baseProjectileCount': row['ProjectileNumPerShot'],
        'ammunition.projectileCountByMode': {
            'sol': row['ProjectileNumPerShot'], 'mp': by_mode['mp']['ProjectileNumPerShot'],
            'bd': by_mode['bd']['ProjectileNumPerShot']},
        'timings.reloadSeconds': row['ChangeClipTime'],
        'timings.emptyReloadSeconds': row['ChangeClipTimeWhenEmpty'],
        'timings.equipSeconds': row['EquipTime'],
        'timings.holsterSeconds': row['UnEquipTime'],
        'timings.sprintToFireSeconds': row['SprintToFireSpeed'],
        'acoustics.shotDistanceMeters': row['ShotDistance'],
        'sway.gunSwayBeHitScale': row['GunSwayBeHitScale'],
        'sway.cameraSwayBeHitScale': row['CameraSwayBeHitScale'],
        'attributes.independentCurve': row['bIndependentMainAttributeCurve'],
        'attributes.displayAttrValues': stats(row['DisplayAttrValues']),
        'attributes.mainAttrValues': stats(row['BaseMainAttributeValues']),
    }


def dig(obj, dotted):
    for key in dotted.split('.'):
        if not isinstance(obj, dict) or key not in obj:
            return KeyError
        obj = obj[key]
    return obj


def same(ours, theirs):
    if isinstance(ours, list) and isinstance(theirs, list) and all(isinstance(x, str) for x in ours + theirs):
        return sorted(ours) == sorted(theirs)  # fire modes: the order is not meaningful
    return close(ours, theirs)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    parser.add_argument('--version')
    parser.add_argument('--audit-only', action='store_true')
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    paths = table_paths(Path(args.content) if args.content else export_root())
    rows = {mode: merged(paths, 'WeaponAttributeTable', 'RecId', mode) for mode in ('sol', 'mp', 'bd')}
    appearance = merged(paths, 'WeaponAppearanceTable', 'RecId')
    breath = merged(paths, 'WeaponHoldBreathTable', 'HoldBreathId')
    weapons, identical, different, missing = {}, 0, [], []
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        wid = file.stem
        row = rows['sol'].get(int(wid))
        if row is None:
            missing.append(wid)
            continue
        ours = json.loads(file.read_text('utf-8'))['weapon']
        fields = convert(row, {m: rows[m].get(int(wid), row) for m in ('mp', 'bd')},
                         breath[appearance[int(wid)]['HoldBreathId']])
        weapons[wid] = fields
        for path, value in fields.items():
            old = dig(ours, path)
            if old is not KeyError and same(old, value):
                identical += 1
            else:
                different.append((wid, path, None if old is KeyError else old, value))
    print(f'{len(weapons)} weapons, {identical} fields identical, {len(different)} different, no client row: {missing}')
    for line in different:
        print(*line)
    if not args.audit_only:
        OUT.write_text(json.dumps({'source': {'client': args.version, 'tables': ['WeaponAttributeTable', 'WeaponAppearanceTable',
                                                                       'WeaponHoldBreathTable']}, 'weapons': weapons},
                                  ensure_ascii=False, separators=(',', ':')), 'utf-8')


if __name__ == '__main__':
    main()
