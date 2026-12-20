"""Compare every part tune (calibration) in the packs with the game client's.

    python tools/audit_client_tunes.py [<export>/data] [--content <client Content>]

A pack tune `authoring:part:<item>:tune:<kind>:<index>` is the part's `PartsDataTable` `TuneIds[index]` row of
`WeaponPart/TunePartFunctionTable`: slider type, range (min, max, default, step) and, per function, the rule target,
modifier and `WeaponPart/PartTuneCurve` curve asset. Prints the mismatches; exit 1 if any.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_table import export_root, merged, table_paths  # noqa: E402
from import_client_rows import close  # noqa: E402


def curve_points(content, ref):
    if not ref:
        return None
    path = ref['ObjectPath'] if 'ObjectPath' in ref else ref['AssetPathName']
    rel = path.removeprefix('DeltaForce/Content/').removeprefix('/Game/').rsplit('.', 1)[0] + '.json'
    keys = json.loads((content / rel).read_text('utf-8'))[0]['Properties']['FloatCurve']['Keys']
    return [{'inputValue': k['Time'], 'outputValue': k['Value'], 'interpolationMode': k.get('InterpMode', 'RCIM_Cubic'),
             'arriveTangent': k.get('ArriveTangent', 0.0), 'leaveTangent': k.get('LeaveTangent', 0.0)} for k in keys]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    args = parser.parse_args()
    content = Path(args.content) if args.content else export_root()
    paths = table_paths(content)
    tunes = merged(paths, 'TunePartFunctionTable', 'TuneId')
    parts = merged(paths, 'PartsDataTable', 'ItemId')
    seen, bad = set(), []
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        pack = json.loads(file.read_text('utf-8'))
        for tid, tune in pack['tunes'].items():
            if tid in seen:
                continue
            seen.add(tid)
            _, _, item, _, _, index = tid.split(':')
            ids = (parts.get(int(item)) or {}).get('TuneIds') or []
            row = tunes.get(ids[int(index)]) if int(index) < len(ids) else None
            if row is None:
                bad.append((tid, 'no client row', ids))
                continue
            theirs = {'sliderType': row['SliderType'].split('::')[-1],
                      'range': {'defaultValue': row['DefaultValue'], 'minValue': row['MinValue'], 'maxValue': row['MaxValue'],
                                'step': row['StepValue']}}
            for key, value in theirs.items():
                if not close(tune[key], value):
                    bad.append((tid, key, tune[key], value))
            client_functions = [(f['RuleKey'], f['ModifierType'], curve_points(content, f['FloatCurve']))
                                for f in row['TuneAttributeFunctions']]
            ours = [(f['target'], f['modifier'], pack['curves'][f['curveId']]['points'] if f.get('curveId') else None)
                    for f in tune['functions']]
            if not close([list(x[:2]) for x in ours], [list(x[:2]) for x in client_functions]):
                bad.append((tid, 'functions', [x[:2] for x in ours], [x[:2] for x in client_functions]))
            else:
                for (target, _, a), (_, _, b) in zip(ours, client_functions):
                    if not close(a, b):
                        bad.append((tid, 'curve', target))
    print(f'{len(seen)} tunes checked, {len(bad)} mismatches')
    for line in bad[:60]:
        print(*line)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
