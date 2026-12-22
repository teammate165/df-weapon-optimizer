"""Compare each weapon's main-stat curves (pack `attributeRules` + `curves`) with the game client's.

    python tools/audit_client_curves.py [<export>/data] [--content <client Content>] [--curves <dir>]

The client row for a weapon and main stat is its own `WeaponMainAttributeTable` row (RecId = weapon) or else the
default (RecId 0); each `FunctionCurvingItems` entry names a rule target, a mapping type and a `FloatCurve` asset
(`FloatCurve_MP` for Warfare when present; Detonation reads `FloatCurve`: confirmed on the M4A1 Gunsmith panel, 2026-12-22).
Curve assets come from the dfx export (default ~/df-gamedata/monolith/curves). Prints the mismatches; exit 1 if any.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_table import export_root, load_rows, resolve, table_paths  # noqa: E402
from import_client_rows import close  # noqa: E402


def curve_points(curves_dir, ref):
    path = curves_dir / (ref['ObjectPath'].rsplit('.', 1)[0] + '.json')
    keys = json.loads(path.read_text('utf-8'))[0]['Properties']['FloatCurve']['Keys']
    return [{'inputValue': k['Time'], 'outputValue': k['Value'], 'interpolationMode': k.get('InterpMode', 'RCIM_Cubic'),
             'arriveTangent': k.get('ArriveTangent', 0.0), 'leaveTangent': k.get('LeaveTangent', 0.0)} for k in keys]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    parser.add_argument('--curves', default=str(Path.home() / 'df-gamedata' / 'monolith' / 'curves'))
    args = parser.parse_args()
    paths = table_paths(Path(args.content) if args.content else export_root())
    rows = load_rows(paths[resolve(paths, 'WeaponMainAttributeTable')]).values()
    table = {(r['RecId'], r['MainAttrId']): r for r in rows}
    curves_dir = Path(args.curves)
    checked, bad = 0, []
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        pack = json.loads(file.read_text('utf-8'))
        wid = int(file.stem)
        rules = pack['attributeRules']
        for stat in ('2', '3', '4', '5', '6'):
            ours = (rules.get('weaponOverrides') or {}).get(stat) or rules['defaults'].get(stat) or {}
            ours_by_target = {m['target']: m for m in ours.get('curveMappings', [])}
            row = table.get((wid, int(stat))) or table[(0, int(stat))]
            theirs = row['FunctionCurvingItems']
            if set(ours_by_target) != {i['RuleKey'] for i in theirs}:
                bad.append((file.stem, stat, 'targets', sorted(ours_by_target), sorted(i['RuleKey'] for i in theirs)))
                continue
            for item in theirs:
                mapping = ours_by_target[item['RuleKey']]
                if mapping['mappingType'] != item['CurvingType'].split('::')[-1]:
                    bad.append((file.stem, stat, item['RuleKey'], 'mapping', mapping['mappingType'], item['CurvingType']))
                for mode in ('sol', 'mp', 'bd'):
                    ref = item['FloatCurve_MP'] if mode == 'mp' and item['FloatCurve_MP'] else item['FloatCurve']
                    client = curve_points(curves_dir, ref)
                    pack_curve = pack['curves'][mapping['curveIds'][mode]]['points']
                    checked += 1
                    if not close(pack_curve, client):
                        bad.append((file.stem, stat, item['RuleKey'], mode, ref['ObjectName']))
    print(f'{checked} weapon-stat-target-mode curves checked, {len(bad)} mismatches')
    for line in bad[:60]:
        print(*line)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
