"""Import every part's (and weapon's own) numeric effects per mode from the game client.

  python tools/import_client_part_effects.py [--content <client Content>] --version <client version>

Writes data/client_part_effects.json: {source, items: {itemId: {mode: [[operation, target, modifier, value, scope]]}}}
with numeric StaticAttributeModify/Replace ops only. `tools/sync_dfttk_database.py` `apply_client_part_effects` puts
them in place of the dfttk pack's numeric ops on the targets the pack models (client-data source order). Row swaps
(profile references) and firing-animation swaps are other families and stay as they are.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit_client_part_effects import client_effects  # noqa: E402
from client_table import export_root  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OPERATIONS = {'StaticAttributeModify', 'StaticAttributeReplace'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--content')
    parser.add_argument('--version', required=True)
    args = parser.parse_args()
    content = Path(args.content) if args.content else export_root()
    items = {}
    for item, modes in client_effects(content).items():
        kept = {mode: [list(op) for op in ops if op[0] in OPERATIONS and isinstance(op[3], float)] for mode, ops in modes.items()}
        if any(kept.values()):
            items[item] = kept
    out = {'source': {'client': args.version, 'tables': ['PartsDataTable', 'PartsFunctionDataTable']}, 'items': items}
    (ROOT / 'data/client_part_effects.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), 'utf-8')
    print(json.dumps({'items': len(items), 'ops': sum(len(v) for m in items.values() for v in m.values())}))


if __name__ == '__main__':
    main()
