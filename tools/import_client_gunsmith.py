"""Import attachment compatibility and the Detonation shop from the game client, and compare with the packs and dfttk.

    python tools/import_client_gunsmith.py [<export>/data] [--content <client Content>] --version <client version> [--audit-only]

- Sockets: an item's (weapon's or part's) `PartsDataTable.RuleId` names its `PartsRuleTable` rows, one per
  (socket, option item); `PartsRuleGroupTable` groups arrive already expanded there. No mode has its own table.
- Extra occupancy: `PartsDataTable.ExtraOccupySockets`.
- Detonation shop: `CompetitiveArmoryTable` (tier `ArmGroup`, `GunsmithLimit`), the weapon's own
  `PartsDataTable.BlastingGunsmithCost` (its price), each part's `BlastingGunsmithCost` and
  `IsHiddenInGunsmith_BombDefusal`. (`BombDefusalItemTable.ItemPrice` is a different, higher number.)
Writes data/client_gunsmith.json; `tools/sync_dfttk_database.py` `apply_client_assembly` and
`tools/builder_server.py` `catalog` read it. Parts the client lacks keep dfttk's Detonation cost. Not imported (no single client table found): the default mounts and the
forced kit mounts in `assembly.coupling`, which stay dfttk's.
"""
import argparse
import collections
import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_table import export_root, load_rows, merged, resolve, table_paths  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'client_gunsmith.json'


def convert(paths):
    parts = merged(paths, 'PartsDataTable', 'ItemId')
    rules = collections.defaultdict(lambda: collections.defaultdict(set))
    for row in load_rows(paths[resolve(paths, 'PartsRuleTable')]).values():
        rules[row['RuleId']][row['SocketId']].add(str(row['ItemId']))
    sockets = {str(item): {str(s): sorted(options) for s, options in sorted(rules[row['RuleId']].items())}
               for item, row in parts.items() if rules.get(row['RuleId'])}
    occupancy = {str(item): sorted(row['ExtraOccupySockets']) for item, row in parts.items() if row['ExtraOccupySockets']}
    armory = load_rows(paths[resolve(paths, 'CompetitiveArmoryTable')]).values()
    shop = {
        'weapons': {str(r['RecID']): {'tier': r['ArmGroup'], 'price': parts[r['RecID']]['BlastingGunsmithCost'],
                                      'gunsmithLimit': r['GunsmithLimit']} for r in armory},
        'hiddenItemIds': sorted(str(i) for i, r in parts.items() if r['IsHiddenInGunsmith_BombDefusal']),
        'partCosts': {str(i): r['BlastingGunsmithCost'] for i, r in sorted(parts.items())},
    }
    return sockets, occupancy, shop


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', nargs='?', default='.scratch/github-pages-site/data')
    parser.add_argument('--content')
    parser.add_argument('--version')
    parser.add_argument('--audit-only', action='store_true')
    args = parser.parse_args()
    paths = table_paths(Path(args.content) if args.content else export_root())
    sockets, occupancy, shop = convert(paths)

    # Packs: every provider socket, client list vs pack list.
    same, different = 0, []
    for file in sorted(Path(args.data, 'weapons').glob('*.json')):
        pack = json.loads(file.read_text('utf-8'))
        for host, provider in pack['assembly']['socketProviders'].items():
            ours = collections.defaultdict(set)
            for s in provider['sockets']:
                ours[str(s['socketId'])] |= set(s['optionItemIds'])
            theirs = sockets.get(host, {})
            for s in sorted(set(ours) | set(theirs), key=int):
                a, b = ours.get(s, set()), set(theirs.get(s, []))
                if a == b:
                    same += 1
                else:
                    different.append((file.stem, host, s, 'pack only', sorted(a - b), 'client only', sorted(b - a)))
    print(f'sockets: {same} identical, {len(different)} different')
    for line in different:
        print(*line)

    # dfttk's Detonation shop (the cached release).
    with sqlite3.connect(f'{(ROOT / "delta_force_weapons.sqlite").as_uri()}?mode=ro', uri=True) as db:
        dfttk = json.loads(db.execute("SELECT record_json FROM dfttk_raw_files WHERE path='catalog/bd-shop.json' "
                                      'ORDER BY rowid DESC LIMIT 1').fetchone()[0])
    weapons = [w for w in dfttk['weapons'] if dfttk['weapons'][w] != shop['weapons'].get(w)]
    costs = [(i, c, shop['partCosts'].get(i)) for i, c in dfttk['partCosts'].items() if shop['partCosts'].get(i) != c]
    print(f"shop: weapons {len(dfttk['weapons']) - len(weapons)}/{len(dfttk['weapons'])} identical {weapons}; "
          f"part costs {len(dfttk['partCosts']) - len(costs)}/{len(dfttk['partCosts'])} identical {costs}; "
          f"hidden identical: {sorted(dfttk['hiddenItemIds']) == shop['hiddenItemIds']}")
    # Parts the client's PartsDataTable lacks (none player-selectable) keep dfttk's cost, so every cost lookup resolves.
    gaps = sorted(i for i in dfttk['partCosts'] if i not in shop['partCosts'])
    shop['partCosts'].update({i: dfttk['partCosts'][i] for i in gaps})
    if not args.audit_only:
        source = {'client': args.version, 'tables': ['PartsDataTable', 'PartsRuleTable', 'CompetitiveArmoryTable'],
                  'dfttkPartCosts': gaps}
        OUT.write_text(json.dumps({'source': source, 'sockets': sockets, 'extraOccupancy': occupancy, 'shop': shop},
                                  separators=(',', ':')), 'utf-8')


if __name__ == '__main__':
    main()
