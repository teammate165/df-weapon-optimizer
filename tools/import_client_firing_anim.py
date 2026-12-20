"""Import part firing-animation swaps and the kick rows they select from a game-client table export.

dfttk drops `WeaponAppearanceTable.FiringAnimId` part rules and ships only each weapon's own WeaponFiringAnimTable
row, so the kick score could not follow a swap ([client mechanics](../docs/mechanics/game_client_weapon_mechanics.md)).
This reads the client's PartsDataTable, PartsFunctionDataTable and WeaponFiringAnimTable and writes
data/client_firing_anim.json: per part, the row it selects by mode (always-on rules only), and each selected row's
random and spring kick in dfttk's `firingKickProfile` layout. Every converted row that dfttk also ships must equal
dfttk's, or the import stops.

    python tools/import_client_firing_anim.py <export>/DeltaForce/Content --version 1.103.37119.20
"""
import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'data' / 'client_firing_anim.json'
MODES = {'sol': 'FunctionId_SOL', 'mp': 'FunctionId_Breakthrough', 'bd': 'FunctionId_BombDefusal'}
AXIS = {'randomYaw': 'GunkickRandomYawScale', 'randomPitch': 'GunkickRandomPitchScale',
        'randomHorizontal': 'GunkickRandomHorizontalScale', 'randomVertical': 'GunkickRandomVerticalScale',
        'stepRangeYaw': 'GunkickStepRangeYawScale', 'stepRangePitch': 'GunkickStepRangePitchScale',
        'springUp': 'GunKickSpringUpScale', 'springDown': 'GunKickSpringDownScale', 'springLeftRight': 'GunKickSpringLRScale',
        'springHorizontal': 'GunkickSpringHorizontalScale', 'springVertical': 'GunkickSpringVerticalScale',
        'transHorizontal': 'GunkickTransHorizontalScale', 'transVertical': 'GunkickTransVerticalScale'}
SPRINGS = {'up': 'SpringKick', 'down': 'SpringKickDown', 'leftRight': 'SpringKickLeftRight'}


def rows(content, relative):
    return json.loads((content / relative).read_text(encoding='utf-8'))[0]['Rows']


def span(value):
    return {'min': value['MinValue'], 'max': value['MaxValue']}


def convert(row):
    random = row['RandomKick']
    return {
        'firingAnimId': row['FiringAnimId'],
        'randomKick': {'yaw': span(random['RandomYaw']), 'pitch': span(random['RandomPitch']),
                       'stepYaw': span(random['StepRangeYaw']), 'stepPitch': span(random['StepRangePitch'])},
        'springKicks': {name: {'kicksPerFire': row[key]['NumOfKickPerFire'], 'absRange': span(row[key]['AbsRange'])}
                        for name, key in SPRINGS.items()},
        'axisScales': {name: row['GunKickScale'][key] for name, key in AXIS.items()},
    }


def comparable(profile):
    """The fields `convert` writes, from a dfttk profile."""
    random = profile['randomKick']
    return {
        'firingAnimId': profile['firingAnimId'],
        'randomKick': {key: random[key] for key in ('yaw', 'pitch', 'stepYaw', 'stepPitch')},
        'springKicks': {name: {'kicksPerFire': kick['kicksPerFire'], 'absRange': kick['absRange']}
                        for name, kick in profile['springKicks'].items()},
        'axisScales': {name: profile['axisScales'][name] for name in AXIS},
    }


def build(content, version):
    parts = rows(content, 'R13N/Common/Base/DataTables/WeaponPart/PartsDataTable.json')
    functions = defaultdict(list)
    for row in rows(content, 'DataTables/WeaponPart/PartsFunctionDataTable.json').values():
        functions[row['FunctionId']].append(row)
    # Base rows only: the combination table holds per-weapon dataset rows (AN94 74, RM277 72, SVCH 71), read as
    # scoped to their own weapon. Base row 71 is "M700全自动", the row the M700 Whirlwind frame selects. Ids 65 and 71
    # each name two base rows; which one an id lookup returns is native, so keep the first in table order (for 65 it is
    # also the row named after the part, ASh-12's high-damage barrel). Both readings are inferred.
    table = rows(content, 'DataTables/WeaponAppearance/WeaponFiringAnimTable.json')
    anim, duplicates = {}, defaultdict(list)
    for name, row in table.items():
        if row['FiringAnimId'] in anim:
            duplicates[row['FiringAnimId']].append(name)
        else:
            anim[row['FiringAnimId']] = row

    swaps = {}
    for part in parts.values():
        by_mode = {}
        for mode, column in MODES.items():
            for op in functions.get(part.get(column), []):
                # TacticalEffective rules apply only while the tactical device is active (FS-12 underbarrel).
                if op['Param1'] == 'WeaponAppearanceTable.FiringAnimId' and op.get('PartFunctionDynamicType', '').endswith('NONE'):
                    by_mode[mode] = int(op['Param3'])
        if by_mode:
            swaps[str(part['ItemId'])] = by_mode

    selected = sorted({row for by_mode in swaps.values() for row in by_mode.values()})
    missing = [row for row in selected if row not in anim]
    if missing:
        raise SystemExit(f'WeaponFiringAnimTable has no row {missing}')
    converted = {str(row): convert(anim[row]) for row in selected}

    dfttk = json.loads((ROOT / 'data' / 'dfttk_firing_kick_profiles.json').read_text(encoding='utf-8'))['profiles']
    checked = 0
    for weapon_id, profile in dfttk.items():
        row = table.get(profile.get('source', {}).get('rowName'))
        if row is None or profile.get('firingAnimMode') != 'continuous' or anim[row['FiringAnimId']] is not row:
            continue
        if convert(row) != comparable(profile):
            raise SystemExit(f'Converted row {profile["firingAnimId"]} differs from dfttk ({weapon_id})')
        checked += 1
    return {'source': {'client': version, 'tables': ['PartsDataTable', 'PartsFunctionDataTable', 'WeaponFiringAnimTable'],
                       'checkedAgainstDfttk': checked,
                       'duplicateIdsKeptFirst': {str(row): names for row, names in sorted(duplicates.items()) if row in selected}},
            'swaps': dict(sorted(swaps.items())), 'rows': converted}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('content', type=Path, help='the export\'s DeltaForce/Content folder')
    parser.add_argument('--version', required=True, help='client version of the export')
    args = parser.parse_args()
    data = build(args.content, args.version)
    if data['source']['checkedAgainstDfttk'] < 50:
        raise SystemExit('Too few rows checked against dfttk')
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    print(f'{len(data["swaps"])} parts, {len(data["rows"])} rows, {data["source"]["checkedAgainstDfttk"]} rows equal dfttk')


if __name__ == '__main__':
    sys.exit(main())
