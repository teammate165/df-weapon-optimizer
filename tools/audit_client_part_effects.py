"""Compare every pack's part effects per mode with the game client's (client-data adoption, step 1).

  python tools/audit_client_part_effects.py [<export>/data] [--content <client Content>] [--out <json>] [--show 12]

Client effects: PartsDataTable FunctionId_SOL / _Breakthrough / _BombDefusal -> PartsFunctionDataTable rows
(operation = PartFunctionType, target = Param1, modifier = Param2, value = Param3, scope = PartFunctionDynamicType).
Ours: the exported packs' `effectsByItemId[item][mode]`. Prints counts by outcome and the first differing items;
`--out` writes every difference.
"""
import argparse
import collections
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_table import export_root, load_rows, table_paths  # noqa: E402

MODES = {'sol': 'FunctionId_SOL', 'mp': 'FunctionId_Breakthrough', 'bd': 'FunctionId_BombDefusal'}


def op_key(operation, target, modifier, value, scope):
    try:
        value = round(float(value), 9)
    except (TypeError, ValueError):
        value = str(value)
    return (operation, target, modifier, value, scope)


def client_effects(content):
    paths = table_paths(content)
    parts = load_rows(paths['R13N/Common/Base/WeaponPart/PartsDataTable'])
    by_function = collections.defaultdict(list)
    for row in load_rows(paths['WeaponPart/PartsFunctionDataTable']).values():
        by_function[row['FunctionId']].append(op_key(row['PartFunctionType'].split('::')[-1], row['Param1'], row['Param2'],
                                                     row['Param3'], row['PartFunctionDynamicType'].split('::')[-1]))
    return {str(row['ItemId']): {mode: sorted(by_function.get(row[field], []), key=str) for mode, field in MODES.items()}
            for row in parts.values()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    parser.add_argument('--out')
    parser.add_argument('--show', type=int, default=12)
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    client = client_effects(Path(args.content) if args.content else export_root())
    outcomes, diffs, seen = collections.Counter(), [], set()
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        pack = json.loads(file.read_text('utf-8'))
        for item, modes in pack.get('effectsByItemId', {}).items():
            for mode, ops in modes.items():
                key = (item, mode)
                if key in seen:
                    continue
                seen.add(key)
                ours = [op_key(o.get('operation'), o.get('target'), o.get('modifier'), o.get('value'), o.get('scope'))
                        for o in ops]
                theirs = client.get(item, {}).get(mode)
                # Row swaps: ours names dfttk profiles (`authoring:...`), the client numeric rows; compare by target
                # here (row contents are a separate family).
                refs = {op[1] for op in ours if isinstance(op[3], str) and op[3].startswith('authoring:')}
                aliases = {'BattlefieldMovementSpeedId': 'MovementSpeedId', 'BulletFlyingId_Breakthrough': 'BulletFlyingId'}
                norm = lambda op: (op[0], aliases.get(op[1], op[1]), op[2], 'row', op[4]) if aliases.get(op[1], op[1]) in {aliases.get(r, r) for r in refs} and op[2] == 'Initial' else op
                ours = sorted(map(norm, ours), key=str)
                theirs = None if theirs is None else sorted(map(norm, theirs), key=str)
                if theirs is None:
                    outcomes['not in client'] += 1
                    diffs.append({'item': item, 'mode': mode, 'weapon': pack['weaponId'], 'kind': 'not in client'})
                    continue
                if ours == theirs:
                    outcomes['identical'] += 1
                    continue
                only_ours = sorted(set(ours) - set(theirs), key=str)
                only_client = sorted(set(theirs) - set(ours), key=str)
                kind = 'duplicate counts' if not only_ours and not only_client else 'different'
                outcomes[kind] += 1
                diffs.append({'item': item, 'mode': mode, 'weapon': pack['weaponId'], 'kind': kind,
                              'only_ours': only_ours, 'only_client': only_client})
    print(json.dumps(dict(outcomes)))
    targets = collections.Counter()
    for d in diffs:
        for side in ('only_ours', 'only_client'):
            for op in d.get(side, []):
                targets[(side, op[1], op[2])] += 1
    print('differing ops by (side, target, modifier):')
    for (side, target, modifier), n in targets.most_common(25):
        print(f'  {n:5d} {side:11s} {target} {modifier}')
    for d in [d for d in diffs if d['kind'] == 'different'][:args.show]:
        print(d['weapon'], d['item'], d['mode'], 'ours', d['only_ours'][:3], 'client', d['only_client'][:3])
    if args.out:
        Path(args.out).write_text(json.dumps(diffs, ensure_ascii=False, indent=1), 'utf-8')


if __name__ == '__main__':
    main()
