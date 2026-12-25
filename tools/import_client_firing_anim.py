"""Import every weapon's firing kick and the firing-animation rows parts swap in from a game-client table export.

Writes data/client_firing_anim.json:
- `weapons`: each weapon's own random and spring kick (`profile`, absent for weapons without a continuous firing
  animation) and its kick intensities (`kickScales`), from its WeaponAppearanceTable and WeaponFiringAnimTable rows.
- `swaps`, `rows`: per part, the row it selects by mode (always-on rules only), and each selected row's kick
  ([client mechanics](../docs/mechanics/game_client_weapon_mechanics.md)).

    python tools/import_client_firing_anim.py [--content <export>/DeltaForce/Content] --version 1.103.37119.20
"""
import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_packs import PUMP  # noqa: E402
from client_table import export_root, load_rows, table_paths, variants  # noqa: E402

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
                       'stepYaw': span(random['StepRangeYaw']), 'stepPitch': span(random['StepRangePitch']),
                       # Lengths of the curves that bring the kick back (tools/kick_score.mjs `kickFadeSeconds`).
                       'yawFadeSeconds': random['CurveBlendOutYaw']['LifeSpan'],
                       'pitchFadeSeconds': random['CurveBlendOutPitch']['LifeSpan']},
        'springKicks': {name: {'kicksPerFire': row[key]['NumOfKickPerFire'], 'absRange': span(row[key]['AbsRange']),
                               'fadeSeconds': row[key]['CurveBlendOutConfig']['LifeSpan']}
                        for name, key in SPRINGS.items()},
        'axisScales': {name: row['GunKickScale'][key] for name, key in AXIS.items()},
    }


def own_row(weapon_id, name, appearance, tables):
    """The WeaponFiringAnimTable row a weapon fires with, None when it has no continuous firing animation.

    A weapon in the operator CombinationTables reads its row there first. When several rows share the id (AR-57 and
    Thompson, 70), the row named in the weapon's client name is its own. Both readings are inferred; the lookup is native."""
    row_id = appearance['FiringAnimId']
    if not row_id or not appearance['FiringAnimMode'].endswith('::Continue'):
        return None
    for table in tables:
        found = {key: row for key, row in table.items() if row['FiringAnimId'] == row_id}
        if len(found) > 1:
            found = {key: row for key, row in found.items() if key in name}
        if len(found) == 1:
            return next(iter(found.values()))
        if found:
            break
    raise SystemExit(f'No single WeaponFiringAnimTable row {row_id} for {weapon_id} {name}')


def own_kicks(content):
    """Each modeled weapon's own kick profile and intensities."""
    paths = table_paths(content)
    appearances, anims = ([(path, load_rows(paths[path])) for path in variants(paths, name)]
                          for name in ('WeaponAppearanceTable', 'WeaponFiringAnimTable'))
    names = {row['ItemID']: row['Name']['SourceString'] for row in rows(content, 'R13N/Common/Base/DataTables/GameItem.json').values()
             if row['Name'].get('SourceString')}
    weapons = {}
    for weapon_id in json.loads((ROOT / 'data' / 'client_weapons.json').read_text(encoding='utf-8'))['weapons']:
        path, appearance = next(((path, table[weapon_id]) for path, table in appearances if weapon_id in table), (None, None))
        if appearance is None:
            raise SystemExit(f'WeaponAppearanceTable has no row {weapon_id}')
        combination = 'CombinationTable' in path
        tables = [table for _, table in sorted(anims, key=lambda item: ('CombinationTable' in item[0]) != combination)]
        row = own_row(weapon_id, names.get(weapon_id, ''), appearance, tables if combination else tables[:1])
        weapons[weapon_id] = {'kickScales': {'randomKickScale': appearance['RandomKickIntensity'],
                                             'springKickScale': appearance['SpringKickIntensity'],
                                             'gunKickScale': appearance['GunKickIntensity']},
                              **({'profile': convert(row)} if row else {})}
    return weapons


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
        by_mode = defaultdict(dict)
        for mode, column in MODES.items():
            for op in functions.get(part.get(column), []):
                if op['Param1'] == 'WeaponAppearanceTable.FiringAnimId':
                    # A TacticalEffective swap is a pump mode's (FS-12): kept under the pump entry's id.
                    pump = op.get('PartFunctionDynamicType', '').endswith('TacticalEffective')
                    if pump or op.get('PartFunctionDynamicType', '').endswith('NONE'):
                        by_mode[PUMP if pump else ''][mode] = int(op['Param3'])
        for suffix, rows_by_mode in by_mode.items():
            swaps[str(part['ItemId']) + suffix] = rows_by_mode

    selected = sorted({row for by_mode in swaps.values() for row in by_mode.values()})
    missing = [row for row in selected if row not in anim]
    if missing:
        raise SystemExit(f'WeaponFiringAnimTable has no row {missing}')
    converted = {str(row): convert(anim[row]) for row in selected}

    return {'source': {'client': version, 'tables': ['PartsDataTable', 'PartsFunctionDataTable', 'WeaponFiringAnimTable',
                                                         'WeaponAppearanceTable', 'GameItem'],
                       'duplicateIdsKeptFirst': {str(row): names for row, names in sorted(duplicates.items()) if row in selected}},
            'weapons': own_kicks(content), 'swaps': dict(sorted(swaps.items())), 'rows': converted}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--content', type=Path, default=None, help='the export\'s DeltaForce/Content folder')
    parser.add_argument('--version', required=True, help='client version of the export')
    args = parser.parse_args()
    data = build(args.content or export_root(), args.version)
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    print(f'{len(data["weapons"])} weapons, {sum("profile" in w for w in data["weapons"].values())} with a kick profile, '
          f'{len(data["swaps"])} parts, {len(data["rows"])} rows')


if __name__ == '__main__':
    sys.exit(main())
