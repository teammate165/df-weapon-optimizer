"""Import the row contents (profiles) that weapons and parts point at from the game client, and compare with dfttk.

  python tools/import_client_rows.py [<export>/data] [--content <client Content>] --version <client version> [--audit-only]

Each pack profile is named by dfttk (`authoring:weapon:<id>:hipRecoil`, `authoring:part:<item>:<mode>:adsRecoil`).
Its client row comes from the weapon's attribute row (WeaponAttributeTable, mode redirects BP = Detonation,
MP = Warfare) or from the part's row-swap op (data/client_part_effects.json has only numeric ops, so this reads the
swap values here). Ammo profiles (`authoring:ammo:<itemId>:<kind>`) read the ammo's AmmoDataTable row. Families: recoil, spread,
aiming, bullet, damage, movement. Writes data/client_rows.json {source, profiles: {family: {profileId: row}}} in
pack form; `tools/sync_dfttk_database.py` `apply_client_rows` puts them in place of dfttk's.
"""
import argparse
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit_client_part_effects import client_effects  # noqa: E402
from client_table import CONFLICTS, MODE_PREFIX, export_root, merged, table_paths  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent



MALFORMED = []  # client tokens that are not plain numbers, such as '3`.7' and '1.3-'

# Inferred: UE parses these strings with FCString::Atof (C atof), which reads the longest leading number.
LEADING_NUMBER = re.compile(r'\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?')


def number(token):
    try:
        return float(token)
    except ValueError:
        match = LEADING_NUMBER.match(token)
        value = float(match.group(0)) if match else 0.0
        MALFORMED.append((token, value))
        return value


assert [number(t) for t in ('3`.7', '1.3-', '--2', '-0.5')] == [3.0, 1.3, 0.0, -0.5]
MALFORMED.clear()


def values(text):
    return [number(x) for x in text.split(',') if x.strip()] if text.strip() else []


def recoil_section(section, empty_values):
    out = {'horizontalValues': values(section['HorizontalRecoils']), 'verticalValues': values(section['VerticalRecoils']),
           'horizontalScale': section['HorizontalScale'], 'verticalScale': section['VerticalScale']}
    if not out['horizontalValues'] and not out['verticalValues'] and not empty_values:
        del out['horizontalValues'], out['verticalValues']
    # Per-shot random recoil on top of the pattern (dfttk drops it). Packs fold its mean into the values
    # (sync_dfttk_database.py fold_random_drift); its width sets the scorer's multiplier (timed_recoil.mjs).
    # Inferred: a per-shot entry replaces the section range for its shot (docs/recoil/random_recoil.md#per-shot-ranges).
    for axis in ('horizontal', 'vertical'):
        span = section[f'{axis.title()}RandomRecoil']
        out[f'{axis}Random'] = [span['MinValue'], span['MaxValue']]
        # Per-shot ranges, shot i of the section: the structured list, else the string layout (they agree where both are
        # filled). Kept only where they differ from the section range: 1,069 of 1,106 entries are copies of it.
        shots = section[f'{axis.title()}RandomRecoils']
        listed = [(v.get('MinValue', 0.0), v.get('MaxValue', 0.0)) for v in shots.get('RandomValues', [])]
        if not any(low or high for low, high in listed):
            listed = list(zip(values(shots['RandomValuesStr_Min']), values(shots['RandomValuesStr_Max'])))
        if any(pair != tuple(out[f'{axis}Random']) for pair in listed if any(pair)):
            out[f'{axis}RandomPerShot'] = [[low for low, _ in listed], [high for _, high in listed]]
    return out


RANDOM_KEYS = ('horizontalRandom', 'verticalRandom', 'horizontalRandomPerShot', 'verticalRandomPerShot', 'cameraShake')


def dfttk_view(profile):
    """A converted profile without the client-only keys, for the comparison with dfttk."""
    if not isinstance(profile, dict):
        return profile
    return {k: dfttk_view(v) for k, v in profile.items() if k not in RANDOM_KEYS}


def camera_shake(axis):
    """One camera-shake axis in DeltaForceAPI's layout, plus `amplitude`, the expected absolute shake per shot:
    wholeAmplitude x sum of percent_i x (|amplitudeMin_i| + |amplitudeMax_i|) / 2; DeltaForceAPI's 66 weapons matched exactly (2026-12-20)."""
    out = {'afterFireCycleTime': axis['AfterFireCycleTime'], 'afterFireDampingRatio': axis['AfterFireDampingRatio'],
           'amplitudeMax': axis['AmplitudeMax'], 'amplitudeMin': axis['AmplitudeMin'], 'frequency': axis['Frequency'],
           'inFireDampingRatio': axis['InFireDampingRatio'], 'percent': axis['Percent'], 'shiftMax': axis['ShiftMax'],
           'shiftMin': axis['ShiftMin'], 'wholeAmplitude': axis['WholeAmplitude']}
    bands = zip(out['amplitudeMin'], out['amplitudeMax'], out['percent'], strict=True)
    out['amplitude'] = out['wholeAmplitude'] * sum(w * (abs(lo) + abs(hi)) / 2 for lo, hi, w in bands)
    return out


def recoil_profile(row, like):
    """`like` is dfttk's profile: it decides whether an empty loop or empty value lists appear at all."""
    out = {}
    for name, field in (('singleShot', 'SingleOrBurstShootRecoil'), ('continuousFire', 'ContinueShootRecoil'),
                        ('loop', 'ContinueShootRecoilLoop')):
        if name in like:
            out[name] = recoil_section(row[field], 'horizontalValues' in like[name])
    # The row's camera shake (dfttk carries none; packs took it from DeltaForceAPI per weapon).
    out['cameraShake'] = {'pitch': camera_shake(row['RecoilShakePitch']), 'yaw': camera_shake(row['RecoilShakeYaw'])}
    return out


def spread_profile(row, like):
    return {'baseSpreadDegrees': {'horizontal': row['AreaSize'][0], 'vertical': row['AreaSize'][1]},
            'maximumSpreadDegrees': {'horizontal': row['SpreadMax']['X'], 'vertical': row['SpreadMax']['Y']},
            'runtimeScaleFactor': row['LuaDisplaySpreadFactor'], 'runtimeUiScaleFactor': row['LuaDisplaySpreadUIFactor']}


def aiming_profile(row, like):
    # The two profile references are dfttk names; only the numbers come from the client.
    return {**like, 'adsOnTimeSeconds': row['AimingOnAnimTime'], 'adsOffTimeSeconds': row['AimingOffAnimTime'],
            'zoomRate': row['ZoomRate']}


def bullet_profile(row, like):
    return {'initialSpeedCmPerSecond': row['InitSpeedFor1P'], 'maxDistanceCm': row['MaxDistance'],
            'validDistanceCm': row['ValidDistance'], 'attenuationDistancesCm': row['AttenDistances'],
            # Inferred: a distance with no rate does not attenuate (dfttk reads it as 1 too).
            'attenuationRates': row['AttenRates'] + [1.0] * (len(row['AttenDistances']) - len(row['AttenRates'])),
            'chartDistancesCm': row['AttenShowDistances']}


HITBOXES = {'head': 'HeadDamageRate', 'upperChest': 'ThoraxUpperDamageRate', 'lowerChest': 'ThoraxDamageRate',
            'upperArm': 'ArmUpperDamageRate', 'lowerArm': 'ArmDamageRate', 'thigh': 'LegUpperDamageRate',
            'lowerLeg': 'LegDamageRate'}


def damage_profile(row, like):
    return {'baseDamage': row['Damage'], 'baseArmorDamage': row['ArmorDamage'], 'basePenetrationLevel': row['PenetrateLevel'],
            'hitboxMultipliers': {k: row[f] for k, f in HITBOXES.items()}}


def movement_profile(row, like):
    return {'walkSpeedCmPerSecond': row['StandRunSpeed'], 'sprintSpeedCmPerSecond': row['StandSprintSpeed'],
            'silentMoveSpeedCmPerSecond': row['StandSilentWalkSpeed'], 'adsMovementModifier': row['StandAimSpeedFactor'],
            'firingMovementModifier': row['StandFireSpeedFactor']}


# family: (pack section, pack table, client table, its key, converter)
FAMILIES = {
    'recoil': ('handling', 'recoilProfiles', 'WeaponRecoilTable', 'RecoilId', recoil_profile),
    'spread': ('handling', 'spreadProfiles', 'WeaponSpreadTable', 'SpreadId', spread_profile),
    'aiming': ('handling', 'aimingProfiles', 'WeaponAimingTable', 'AimingId', aiming_profile),
    'bullet': ('combat', 'bulletProfiles', 'WeaponBulletTable', 'BulletId', bullet_profile),
    'damage': ('combat', 'damageProfiles', 'DamagePointValue', 'AttackerValueId', damage_profile),
    'movement': ('handling', 'movementProfiles', 'MovementSpeedConfig', 'SpeedID', movement_profile),
}
# The weapon's movement row per mode, and the field a part's row swap writes in that mode.
MODE_MOVEMENT = {'sol': ('MovementSpeedID', 'MovementSpeedId'), 'mp': ('BattlefieldMovementSpeedID', 'BattlefieldMovementSpeedId'),
                 'bd': ('BombDefusalMovementSpeedID', 'MovementSpeedId')}
# AttackerValueTable: the damage row per mode (matched against dfttk: Operations default, Warfare 01, Detonation 02).
MODE_DAMAGE = {'sol': 'DefaultDamageId', 'mp': 'DamageIdGameMode01', 'bd': 'DamageIdGameMode02'}
# Profile kind -> (weapon attribute field, or a (field, aiming field) pair; part row-swap target)
KINDS = {
    'hipRecoil': ('WaistShootRecoilId', 'WaistShootRecoilId'),
    'adsRecoil': (('AimingId', 'RecoilId'), 'AimingId.RecoilId'),
    'hipSpread': ('WaistShootSpreadId', 'WaistShootSpreadId'),
    'adsSpread': (('AimingId', 'SpreadId'), 'AimingId.SpreadId'),
    'aiming': ('AimingId', 'AimingId'),
    'bullet': ('BulletFlyingId', 'BulletFlyingId'),
}
# Ammo profile kind -> AmmoDataTable field (0 = the ammo keeps the weapon's row)
AMMO = {'hipSpread': 'WaistShootSpreadId', 'adsSpread': 'AimShootSpreadId', 'bullet': 'WeaponBulletId'}


class Client:
    def __init__(self, content):
        paths = table_paths(content)
        self.attributes = {mode: merged(paths, 'WeaponAttributeTable', 'RecId', mode) for mode in MODE_PREFIX}
        self.tables = {family: merged(paths, table, key) for family, (_, _, table, key, _) in FAMILIES.items()}
        self.ammo = merged(paths, 'AmmoDataTable', 'ItemId')
        self.attackers = merged(paths, 'AttackerValueTable', 'AttackerValueId')
        self.swaps = collections.defaultdict(dict)  # (item, mode) -> {target: row id}
        for item, modes in client_effects(content).items():
            for mode, ops in modes.items():
                for op in ops:
                    # Scoped swaps (FS-12 TacticalEffective) apply only in that state: not the part's standing row.
                    if op[0] == 'StaticAttributeReplace' and op[2] == 'Initial' and isinstance(op[3], float) and op[4] == 'NONE':
                        self.swaps[(item, mode)][op[1]] = int(op[3])

    def row_id(self, profile_id):
        """Client row id for a pack profile id, or None (ammo profiles, unknown kinds)."""
        parts = profile_id.split(':')
        if parts[1] == 'ammo':
            return (self.ammo.get(int(parts[2])) or {}).get(AMMO.get(parts[-1])) or None
        if parts[-1] == 'damage':
            return self.damage_row(parts)
        if parts[-1] == 'movement':
            weapon_field, part_field = MODE_MOVEMENT[parts[3]]
            if parts[1] == 'weapon':
                return (self.attributes[parts[3]].get(int(parts[2])) or {}).get(weapon_field)
            return self.swaps.get((parts[2], parts[3]), {}).get(part_field)
        if parts[-1] not in KINDS:
            return None
        field, swap = KINDS[parts[-1]]
        if parts[1] == 'weapon':
            # Per-mode profiles (`...:<mode>:bullet`) read that mode's attribute row; the others Operations'.
            mode = parts[3] if len(parts) == 5 else 'sol'
            attr = self.attributes[mode].get(int(parts[2]))
            if attr is None:
                return None
            if isinstance(field, tuple):
                return self.tables['aiming'].get(attr[field[0]], {}).get(field[1])
            return attr.get(field)
        if parts[1] == 'part':
            return self.swaps.get((parts[2], parts[3]), {}).get(swap)
        return None


    def damage_row(self, parts):
        """`authoring:weapon:<id>:<mode>:damage` or `authoring:part:<item>:<mode>:damage` -> DamagePointValue row id."""
        mode, field = parts[3], MODE_DAMAGE[parts[3]]
        if parts[1] == 'weapon':
            attr = self.attributes[mode].get(int(parts[2]))
            return attr and self.attackers.get(attr['AttackerValueId'], {}).get(field)
        swaps = self.swaps.get((parts[2], mode), {})
        if f'AttackerValueId.{field}' in swaps:
            return swaps[f'AttackerValueId.{field}']
        # A whole attacker row swapped in, or (for a few parts) a damage row id written to the same field.
        row = swaps.get('AttackerValueId')
        return self.attackers[row][field] if row in self.attackers else row

    def refs(self, item, mode):
        """(kind, row id, table) for each profile kind of a weapon, or the row swaps of a part, in one mode."""
        attr = self.attributes[mode].get(int(item))
        if attr is not None:
            for kind, (field, _) in KINDS.items():
                family = next(f for f, k in FAMILY_OF.items() if kind in k)
                row = self.row_id(f'authoring:weapon:{item}:{mode}:{kind}' if kind == 'bullet' else f'authoring:weapon:{item}:{kind}')
                yield kind, row, FAMILIES[family][2], 'found' if row in self.tables[family] else 'missing'
            for field, value in attr.items():
                if field.endswith('Id') and field != 'RecId' and value:
                    yield field, value, 'WeaponAttributeTable field', ''
            return
        swaps = self.swaps.get((item, mode))
        if not swaps:
            yield item, None, f'no weapon attribute row or unscoped part row swap in {mode}', ''
        for target, row in sorted((swaps or {}).items()):
            yield target, row, 'part row swap', ''


FAMILY_OF = {'recoil': ('hipRecoil', 'adsRecoil'), 'spread': ('hipSpread', 'adsSpread'), 'aiming': ('aiming',),
             'bullet': ('bullet',)}


def close(a, b):
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(close(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(close(x, y) for x, y in zip(a, b))
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) <= 1e-6 * max(1, abs(a), abs(b))
    return a == b


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    parser.add_argument('--version')
    parser.add_argument('--audit-only', action='store_true')
    parser.add_argument('--show', type=int, default=25)
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    client = Client(Path(args.content) if args.content else export_root())
    profiles = {family: {} for family in FAMILIES}
    outcomes, shown = collections.Counter(), []
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        pack = json.loads(file.read_text('utf-8'))
        for family, (section, table, _, _, convert) in FAMILIES.items():
            for pid, ours in pack[section].get(table, {}).items():
                if pid in profiles[family] or (family, pid) in {(f, p) for f, p, *_ in shown}:
                    continue
                row_id = client.row_id(pid)
                row = client.tables[family].get(row_id)
                if row is None:
                    outcomes[(family, 'no client row')] += 1
                    shown.append((family, pid, row_id, 'no client row'))
                    continue
                theirs = convert(row, ours)
                profiles[family][pid] = theirs
                if close(dfttk_view(ours), dfttk_view(theirs)):
                    outcomes[(family, 'identical')] += 1
                else:
                    outcomes[(family, 'different')] += 1
                    diff = {k: (ours.get(k), theirs.get(k)) for k in ours if not close(dfttk_view(ours.get(k)), dfttk_view(theirs.get(k)))}
                    shown.append((family, pid, row_id, json.dumps(diff)[:300]))
    for key, n in sorted(outcomes.items()):
        print(n, *key)
    print('conflicting duplicate rows (first kept):', CONFLICTS[:10], len(CONFLICTS))
    print('malformed client tokens (read as their leading number):', sorted(set(MALFORMED)))
    for line in shown[:args.show]:
        print(*line)
    if not args.audit_only:
        out = {'source': {'client': args.version, 'tables': ['WeaponAttributeTable', 'AmmoDataTable', *(f[2] for f in FAMILIES.values())]},
               'profiles': profiles}
        (ROOT / 'data/client_rows.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), 'utf-8')


if __name__ == '__main__':
    main()
