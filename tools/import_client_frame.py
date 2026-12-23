"""Import the frame of every weapon pack from a game-client table export: parts, tunings, main-stat rules, weapons.

    python tools/import_client_frame.py [--content <export>/DeltaForce/Content] --version <client version>

Run it after `import_client_gunsmith.py`, whose socket options decide which parts exist. Writes data/client_frame.json,
which tools/client_packs.py turns into packs:
- `items`: every part reachable from a listed weapon (name, quality, `selectable`, tuning ids, slot category).
- `tunes`: each `TunePartFunctionTable` row with its curves. `rules`: `WeaponMainAttributeTable` (RecId 0 is the
  default, a weapon's own row replaces it) with its curves.
- `weapons`: hold-breath, movement-sway and charge fields per weapon.
What the client tables do not hold is in data/pack_extras.json, kept by hand: hidden parts
to leave out and a few category, image and price exceptions.
"""
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_packs import OUT, reachable, weapons  # noqa: E402
from client_table import export_root, load_rows, merged, table_paths  # noqa: E402

# A tuning's kind in its id, by its client label; saved builds carry these ids.
KINDS = {'长度': 'length', '配重': 'weight', '厚度': 'thickness', '瞳距': 'eyeRelief', '缩放倍率': 'zoom', '安装位置': 'position',
         '托腮板安装位置': 'cheekRestPosition', '托垫安装位置': 'stockPadPosition'}
MODES = ('sol', 'mp', 'bd')


TERM = re.compile(r'\[Term#([^\]]+)\]')


def source_names(game):
    """{item id: source name}, with each `[Term#<key>]` replaced by the item string that key names."""
    strings = {row[field].get('Key'): row[field].get('SourceString') or '' for row in game.values() for field in ('Name', 'ShortName')}

    def expand(text, depth=0):
        if depth > 5:
            return text
        return TERM.sub(lambda m: expand(strings[m[1]], depth + 1) if m[1] in strings else m[0], text)
    return {item: expand(row['Name'].get('SourceString') or '') for item, row in game.items()}


def enum(value):
    return value.split('::')[-1]


def curve(content, reference):
    path = content.parent.parent / (reference['ObjectPath'].rsplit('.', 1)[0] + '.json')
    keys = json.loads(path.read_text('utf-8'))[0]['Properties']['FloatCurve']['Keys']
    return [{'inputValue': k['Time'], 'outputValue': k['Value'], 'interpolationMode': k['InterpMode'],
             'arriveTangent': k['ArriveTangent'], 'leaveTangent': k['LeaveTangent']} for k in keys]


def tune(content, row, labels):
    # A label id 0 is no label; the text is the source string, as packs have always carried it.
    text = lambda key: 'authoring:' + labels[row[key]] if row[key] in labels else ''
    main = labels.get(row['MainLocID'], '')
    return {'kind': KINDS.get(main), 'sliderType': enum(row['SliderType']), 'meshType': enum(row['TuneMeshType']),
            'range': {'defaultValue': row['DefaultValue'], 'minValue': row['MinValue'], 'maxValue': row['MaxValue'],
                      'step': row['StepValue']},
            'labels': {'mainLocId': text('MainLocID'), 'greaterLocId': text('SubLocGreaterID'),
                       'lessLocId': text('SubLocLessID'), 'unitLocId': text('SubLocUnitID')},
            'functions': [{'target': f['RuleKey'], 'modifier': f['ModifierType'], 'points': curve(content, f['FloatCurve'])}
                          for f in row['TuneAttributeFunctions'] if f['FloatCurve']]}


def rules(content, rows):
    """{RecId: {main stat id: rule}} with each mapping's curve per mode (Warfare has its own where the client gives one)."""
    out, curves = {}, {}
    for row in rows:
        if row['MainAttrId'] not in range(2, 7):  # 0 and 1 are not Gunsmith main stats
            continue
        mappings = []
        for item in row['FunctionCurvingItems']:
            ids = {}
            for mode in MODES:
                reference = (item['FloatCurve_MP'] if mode == 'mp' else None) or item['FloatCurve']
                ids[mode] = 'client:' + reference['ObjectName'].split("'")[1]
                curves[ids[mode]] = {'points': curve(content, reference)}
            mappings.append({'target': item['RuleKey'], 'mappingType': enum(item['CurvingType']), 'curveIds': ids})
        out.setdefault(str(row['RecId']), {})[str(row['MainAttrId'])] = {
            'directRuleTargets': [f['RuleKey'] for f in row['FunctionItems']], 'curveMappings': mappings}
    return out, curves


def build(content, version):
    paths = table_paths(content)
    table = lambda name, key: merged(paths, name, key)
    parts, game = table('PartsDataTable', 'ItemId'), table('GameItem', 'ItemID')
    attributes, appearance = table('WeaponAttributeTable', 'RecId'), table('WeaponAppearanceTable', 'RecId')
    breath, tunes = table('WeaponHoldBreathTable', 'HoldBreathId'), table('TunePartFunctionTable', 'TuneId')
    labels = {row['ID']: row['Loc'].get('SourceString') or '' for row in load_rows(paths['WeaponPart/TunePartFunctionLocIDTable']).values()}
    weapons = {}
    for weapon in weapons():
        look, attribute = appearance[int(weapon)], attributes[int(weapon)]
        row = breath[look['HoldBreathId']]
        weapons[weapon] = {
            'holdBreath': {'breathMeter': {'drainPerSecond': row['WeaponBreathConfig']['AttenSpeed'],
                                           'recoveryPerSecond': row['WeaponBreathConfig']['RecoverSpeed']},
                           'sway': {'standingScale': row['StandBreathFactor'], 'heldScale': row['LuaDisplayBreathFactor'],
                                    'unstableScale': row['LuaDisplayBreathUnstableFactor']},
                           'heldRecoilScale': row['RecoilScale']['X'], 'uiScale': row['LuaDisplayBreathUIFactor']},
            'movementScales': {'cameraScale': look['GSMovement_CameraScale'], 'gunScale': look['GSMovement_GunScale']},
            'canCharge': attribute['bCanChargeFire']}
    items, used, names = {}, set(), source_names(game)
    for item in sorted(set().union(*(reachable(weapon) for weapon in weapons))):
        part, entry = parts.get(int(item)), game.get(item)
        if part is None or entry is None:  # a client socket option without a row of its own: an inert internal part
            items[item] = {'selectable': False, 'tunes': []}
            continue
        used.update(part['TuneIds'])
        items[item] = {'name': names[item], 'quality': entry['Quality'],
                       'selectable': not entry['IsModelOnly'] and not part['IsHiddenInGunsmith'], 'tunes': part['TuneIds']}
    mapping, curves = rules(content, load_rows(paths['WeaponBase/WeaponMainAttributeTable']).values())
    for weapon, own in rules(content, [r for p in paths if p.split('/')[-1].startswith('WeaponMainAttributeTable_')
                                       for r in load_rows(paths[p]).values()])[0].items():
        mapping.setdefault(weapon, {}).update(own)
    return {'source': {'client': version, 'tables': ['PartsDataTable', 'GameItem', 'TunePartFunctionTable', 'WeaponMainAttributeTable',
                                                     'WeaponHoldBreathTable', 'WeaponAppearanceTable', 'WeaponAttributeTable']},
            'weapons': weapons, 'items': items, 'tunes': {str(t): tune(content, tunes[t], labels) for t in sorted(used)},
            'rules': mapping, 'curves': curves}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--content', type=Path, help='the export\'s DeltaForce/Content folder')
    parser.add_argument('--version', required=True, help='client version of the export')
    args = parser.parse_args()
    data = build(args.content or export_root(), args.version)
    if OUT.exists():  # a new selectable part goes straight into the packs: check it is really in the game
        old = json.loads(OUT.read_text('utf-8'))['items']
        for item in sorted(set(old) ^ set(data['items'])):
            print('new' if item in data['items'] else 'gone', item, data['items'].get(item, old.get(item)))
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
    print(f'{len(data["weapons"])} weapons, {len(data["items"])} parts, {len(data["tunes"])} tunings, {len(data["rules"]) - 1} weapons with own main-stat rules')


if __name__ == '__main__':
    sys.exit(main())
