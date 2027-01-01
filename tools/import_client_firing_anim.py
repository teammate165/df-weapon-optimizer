"""Import every weapon's firing kick and the firing-animation rows parts swap in from a game-client table export.

Writes data/client_firing_anim.json:
- `weapons`: each weapon's own random and spring kick (`profile`, absent for weapons without a continuous firing
  animation) and its kick intensities (`kickScales`), from its WeaponAppearanceTable and WeaponFiringAnimTable rows.
- `swaps`, `rows`: per part, the row it selects by mode (always-on rules only), and each selected row's kick
  ([client mechanics](../docs/mechanics/game_client_weapon_mechanics.md)).
And data/client_kick_curves.json, the curves that play those kicks back, for tools/simulated_player.mjs: `weapons` and `rows`
name a curve and its length in seconds per kick part, `curves` holds the keys.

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
CURVES_OUT = ROOT / 'data' / 'client_kick_curves.json'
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


def curve_names(row):
    """Each kick part's return curve asset and length; a part without a curve is left out."""
    random = row['RandomKick']
    parts = {'yaw': random['CurveBlendOutYaw'], 'pitch': random['CurveBlendOutPitch'],
             'up': row['SpringKick']['CurveBlendOutConfig'], 'side': row['SpringKickLeftRight']['CurveBlendOutConfig']}
    return {name: {'seconds': part['LifeSpan'], 'curve': part['CurveFloat']['AssetPathName'].split('.')[0]}
            for name, part in parts.items() if part['LifeSpan'] and part['CurveFloat']['AssetPathName'] != 'None'}


# Ids that two different rows of the base table share; the last row was recorded in game for both
# (docs/mechanics/game_client_weapon_mechanics.md#shared-kick-row-70-2027-01-02).
CHECKED_REPEATS = {65, 70}


def check_repeats(table):
    """Stop on a newly repeated id: that the last row counts was recorded for a few ids only."""
    seen, new = {}, set()
    for row in table.values():
        if seen.setdefault(row['FiringAnimId'], row) != row:
            new.add(row['FiringAnimId'])
    if new := sorted(new - CHECKED_REPEATS):
        raise SystemExit(f'WeaponFiringAnimTable repeats id {new} with different rows: record a gun that fires with it in game '
                         '(tools/kick_rows.py), then add the id to CHECKED_REPEATS')


def own_row(weapon_id, appearance, tables):
    """The WeaponFiringAnimTable row a weapon fires with, None when it has no continuous firing animation.

    A weapon in the operator CombinationTables reads its row there first (inferred). When several rows of a table share
    the id, the last one counts: the AR-57 and the Thompson both fire with the later row 70 (recorded in game 2027-01-02)."""
    row_id = appearance['FiringAnimId']
    if not row_id or not appearance['FiringAnimMode'].endswith('::Continue'):
        return None
    for table in tables:
        found = {key: row for key, row in table.items() if row['FiringAnimId'] == row_id}
        if found:
            return list(found.values())[-1]
    raise SystemExit(f'No WeaponFiringAnimTable row {row_id} for {weapon_id}')


def own_kicks(content):
    """Each modeled weapon's own kick profile and intensities, and its kick curves."""
    paths = table_paths(content)
    appearances, anims = ([(path, load_rows(paths[path])) for path in variants(paths, name)]
                          for name in ('WeaponAppearanceTable', 'WeaponFiringAnimTable'))
    weapons, curves = {}, {}
    for weapon_id in json.loads((ROOT / 'data' / 'client_weapons.json').read_text(encoding='utf-8'))['weapons']:
        path, appearance = next(((path, table[weapon_id]) for path, table in appearances if weapon_id in table), (None, None))
        if appearance is None:
            raise SystemExit(f'WeaponAppearanceTable has no row {weapon_id}')
        combination = 'CombinationTable' in path
        tables = [table for _, table in sorted(anims, key=lambda item: ('CombinationTable' in item[0]) != combination)]
        row = own_row(weapon_id, appearance, tables if combination else tables[:1])
        weapons[weapon_id] = {'kickScales': {'randomKickScale': appearance['RandomKickIntensity'],
                                             'springKickScale': appearance['SpringKickIntensity'],
                                             'gunKickScale': appearance['GunKickIntensity']},
                              **({'profile': convert(row)} if row else {})}
        if row:
            curves[weapon_id] = curve_names(row)
    return weapons, curves


def build(content, version):
    from kick_rows import load_curve  # needs numpy, which the tests of this file do without
    parts = rows(content, 'R13N/Common/Base/DataTables/WeaponPart/PartsDataTable.json')
    functions = defaultdict(list)
    for row in rows(content, 'DataTables/WeaponPart/PartsFunctionDataTable.json').values():
        functions[row['FunctionId']].append(row)
    # Base rows only: the combination table holds per-weapon dataset rows (AN94 74, RM277 72, SVCH 71), read as
    # scoped to their own weapon. Base row 71 is "M700全自动", the row the M700 Whirlwind frame selects. Base id 65
    # has two rows, and the last counts, as in own_row: the ASh-12's heavy barrel fires with it (recorded 2027-01-02).
    table = rows(content, 'DataTables/WeaponAppearance/WeaponFiringAnimTable.json')
    check_repeats(table)
    anim, duplicates = {}, defaultdict(list)
    for name, row in table.items():
        if row['FiringAnimId'] in anim:
            duplicates[row['FiringAnimId']].append(name)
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
    weapons, curves = own_kicks(content)
    used = {'weapons': curves, 'rows': {str(row): curve_names(anim[row]) for row in selected}}
    names = sorted({part['curve'] for group in used.values() for parts in group.values() for part in parts.values()})
    keys = {name: [[key[field] for field in ('Time', 'Value', 'ArriveTangent', 'LeaveTangent')] for key in load_curve(name)] for name in names}

    return {'source': {'client': version, 'tables': ['PartsDataTable', 'PartsFunctionDataTable', 'WeaponFiringAnimTable',
                                                         'WeaponAppearanceTable'],
                       'duplicateIdsTookLast': {str(row): names for row, names in sorted(duplicates.items()) if row in selected}},
            'weapons': weapons, 'swaps': dict(sorted(swaps.items())), 'rows': converted}, {
                'source': {'client': version, 'keys': 'time as a share of the length, value, arrive and leave tangent'}, **used, 'curves': keys}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--content', type=Path, default=None, help='the export\'s DeltaForce/Content folder')
    parser.add_argument('--version', required=True, help='client version of the export')
    args = parser.parse_args()
    data, curves = build(args.content or export_root(), args.version)
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    CURVES_OUT.write_text(json.dumps(curves, separators=(',', ':')).replace('},"', '},\n"') + '\n', encoding='utf-8', newline='\n')
    print(f'{len(data["weapons"])} weapons, {sum("profile" in w for w in data["weapons"].values())} with a kick profile, '
          f'{len(data["swaps"])} parts, {len(data["rows"])} rows')


if __name__ == '__main__':
    sys.exit(main())
