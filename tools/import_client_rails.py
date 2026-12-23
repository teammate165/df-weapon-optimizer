"""Import rail positions, firing schedules and bound ammo from a game-client table export.

    python tools/import_client_rails.py [--content <export>/DeltaForce/Content] --version <client version>

Run it after `import_client_gunsmith.py` and `import_client_frame.py`. Writes data/client_rails.json:
- `rails`, per weapon: the positions of every `Discrete` tuning. A rail's notches are sockets of the mesh the part slides
  on, named `<anchor>_<slider value>` (`For_point_2`, `For_point_18` ...). The anchor is the part's `SocketOffsets`, the
  tuning's `ExtraModelItemSocketName` or the slot's socket; the mesh is the host part's or that of the extra model
  (`WeaponExtraModelTable`, e.g. a buffer tube) the weapon shows with this part. Needs the meshes in the export
  (.claude/skills/update-game-data, step 2).
- `specialFire`, per weapon: fire modes and schedules other than plain Single/Auto. A part's `SuppportFireModes` and
  `GFiremode` ops switch modes; `bEnableVariableFireRate` turns on the weapon's `VariableFireRateCurves`, which scale the
  interval after n shots.
- `boundAmmo`, per part: the Warfare ammunition it loads (`BoundAmmoDataId` -> `AmmoDataTable`).
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from functools import cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_packs import DATA, _json, reachable, sockets_of, weapons  # noqa: E402
from client_table import export_root, load_rows, merged, table_paths, variants  # noqa: E402

OUT = DATA / 'client_rails.json'
MODES = ('Auto', 'Single', 'Burst')  # EGPWeaponFiringMode by number; `GFiremode` holds the same modes as bits (inferred)
FUNCTIONS = {'sol': 'FunctionId_SOL', 'mp': 'FunctionId_Breakthrough', 'bd': 'FunctionId_BombDefusal'}


class Meshes:
    def __init__(self, content, assets):
        self.content, self.assets = content, assets

    @cache
    def sockets(self, item):
        """Socket names of an item's meshes and their skeletons; None when no mesh is in the export."""
        names, found = set(), False
        for field in ('Item1PMeshPath', 'ItemUIMeshPath'):
            path = self.assets.get(item, {}).get(field, {}).get('AssetPathName', 'None').split('.')[0].replace('/Game/', '')
            file = self.content / f'{path}.json'
            if not file.exists():
                continue
            found, text = True, file.read_text('utf-8')
            skeleton = re.search(r'"Skeleton": \{\s*"ObjectName": "[^"]*",\s*"ObjectPath": "([^"]+)\.\d+"', text)
            if skeleton and (file := self.content.parent.parent / f'{skeleton[1]}.json').exists():
                text += file.read_text('utf-8')
            names.update(re.findall(r'"SocketName": "([^"]+)"', text))
        return names if found else None

    def notches(self, item, anchor):
        pattern = re.compile(re.escape(anchor) + r'_(\d+)', re.I)
        return sorted({int(m[1]) for name in self.sockets(item) or () if (m := pattern.fullmatch(name))})


def grid(count):
    """[first, step, positions]. The Gunsmith's fine-tuning script reads only the number of notches and spaces the slider
    evenly around 50 (step rule inferred; it matches all 2,742 mounts the packs listed before)."""
    step = 100 // (count - 1)
    side = (count - 1) // 2
    return [50 - step * side, step, 2 * side + 1]


def rails(weapon, frame, parts, tunes, slots, models, meshes, warn):
    items = [i for i in reachable(weapon) if frame['items'].get(i, {}).get('tunes')]
    mounts = defaultdict(list)
    for host in reachable(weapon):
        for slot, options in sockets_of(host).items():
            for item in options:
                mounts[item].append((slot, host))
    groups = defaultdict(list)
    for item in items:
        for index, tune_id in enumerate(frame['items'][item]['tunes']):
            tune = tunes[tune_id]
            if not tune['SliderType'].endswith('::Discrete'):
                continue
            own = tune['ExtraModelItemSocketName']
            anchors = [a for a in (own if own != 'None' else None, *parts[int(item)]['SocketOffsets']) if a]
            shown = [str(m['ItemId']) for m in models[weapon] if any(int(item) in ids for ids in
                     [m['ItemIds'], *(c.get('ItemIds', []) for c in m.get('Conditions') or [])])]
            named = [str(i) for i in tune['FindSocketsItemIds']]
            positions = {}
            for slot, host in mounts[item]:
                # Only the meshes a tuning names carry its notches; without a list it is the part it sits on.
                tried = [i for i in [*shown, item, host] if i in named] if named else [host]
                found = next((n for a in anchors or [slots[int(slot)]] for i in tried if (n := meshes.notches(i, a))), None)
                if found and len(found) > 1:
                    positions[f'{slot}:{host}'] = grid(len(found))
                elif not found and meshes.sockets(host) is None and frame['items'].get(host, {}).get('selectable'):
                    warn(f'no mesh in the export for {host}')
            groups[json.dumps(positions, sort_keys=True)].append(f'{item}:{index}')
    return [{'tunings': tunings, 'positions': json.loads(key)} for key, tunings in groups.items()]


def schedule(content, reference, interval):
    """The rule for a curve of interval scales over shots fired: the interval into shot n + 1 reads it at n."""
    keys = json.loads((content / (reference['AssetPathName'].split('.')[0].replace('/Game/', '') + '.json')).read_text('utf-8'))
    keys = [(k['Time'], k['Value']) for k in keys[0]['Properties']['FloatCurve']['Keys']]

    def at(x):
        for (x0, y0), (x1, y1) in zip(keys, keys[1:]):
            if x <= x1:
                return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
        return keys[-1][1]
    scales = [at(n) for n in range(1, int(keys[-1][0]))]
    if len(set(scales)) == 1 and abs(keys[-1][1] - 1) < 1e-6:  # a fast opening burst; rpm rounded like the panel's
        return {'type': 'fireSchedule', 'mode': 'firstShotsRpm', 'shots': len(scales) + 1,
                'rpm': round(60 / (interval * scales[0])), 'sustainedRpm': round(60 / interval)}
    return {'type': 'fireSchedule', 'mode': 'intervalScaleSequence', 'intervalScales': [round(s, 9) for s in scales],
            'sustainedIntervalScale': round(keys[-1][1], 9)}


def special_fire(content, weapon, attributes, functions):
    """`functions(item)`: the part's raw ops [(type, target, modifier, value)]."""
    modes = [m.split('::')[-1] for m in attributes['SuppportFireModes']]
    curves, interval = attributes['VariableFireRateCurves'], attributes['FireInterval']
    out, overrides = {}, {}
    if attributes['bEnableVariableFireRate']:
        out['weaponProfile'] = {'scheduleStatus': 'modeled', 'supportedModes': [attributes['DefaultFireMode'].split('::')[-1]],
                                'fireScheduleRules': [schedule(content, curves[attributes['VariableFireRateCurveIndex']], interval)]}
    if 'SinglePump' in modes:
        out['weaponProfile'] = {'scheduleStatus': 'unmodeled'}
        out['explicitlyUnmodeled'] = {'weapon': {'reason': 'singlePumpNotModeled'}, 'items': {}}
    ops = {item: functions(item) for item in reachable(weapon) if item != weapon}
    enabling = sorted(i for i, own in ops.items() if any(t == 'bEnableVariableFireRate' and v == '1' for _, t, _, v in own))
    switched = {}
    for item, own in ops.items():
        now = set(modes)
        for kind, target, modifier, value in own:
            if target == 'GFiremode' and modifier == 'Rem':
                now -= {m for bit, m in enumerate(MODES) if int(value) >> bit & 1}
        for kind, target, modifier, value in own:
            if target == 'SuppportFireModes' or (target == 'GFiremode' and modifier == 'Initial'):
                now = {MODES[int(value)]} | (set() if modifier == 'Initial' else now)
        if now != set(modes):
            switched[item] = [m for m in ('Single', 'Auto', 'Burst') if m in now]
    automatic = [i for i, own in switched.items() if 'Auto' in own]
    for item, own in ops.items():
        index = next((int(v) for _, t, _, v in own if t == 'VariableFireRateCurveIndex'), None)
        if item in switched:  # a mode switch ends a burst schedule but keeps a rate curve another part turns on
            overrides[item] = {'weaponId': weapon, 'supportedModes': switched[item],
                               **({'schedulePolicy': 'inherit'} if curves else {'schedulePolicy': 'clear', 'fireScheduleRules': []})}
        elif curves and (item in enabling or index is not None):
            overrides[item] = {'weaponId': weapon, 'schedulePolicy': 'replace', 'fireScheduleRules': [schedule(content, curves[index or 0], interval)]}
            needs = automatic if 'Auto' not in modes else [] if item in enabling else enabling
            if needs:
                overrides[item]['requiresItemIds'] = sorted(needs)
    if overrides:
        out['itemOverrides'] = overrides
    return out


def build(content, version, warn=print):
    paths, frame = table_paths(content), _json('client_frame.json')
    one = lambda name: next(p for p in paths if p.split('/')[-1] == name and not p.startswith('RedirectDataTables/'))
    parts, attributes = merged(paths, 'PartsDataTable', 'ItemId'), merged(paths, 'WeaponAttributeTable', 'RecId')
    tunes, ammo = merged(paths, 'TunePartFunctionTable', 'TuneId'), merged(paths, 'AmmoDataTable', 'ItemId')
    slots = {r['SocketId']: r['SocketName'] for r in load_rows(paths[one('PartSocketsUIAudioTable')]).values()}
    assets = {r['ItemID']: r for r in load_rows(paths[one('CommonItemAssets_Weapon')]).values()}
    models, functions = defaultdict(list), defaultdict(list)
    for name in variants(paths, 'WeaponExtraModelTable'):
        for row in load_rows(paths[name]).values():
            models[str(row['RecId'])].append(row)
    for name in variants(paths, 'PartsFunctionDataTable'):
        for row in load_rows(paths[name]).values():
            functions[row['FunctionId']].append((row['PartFunctionType'], row['Param1'], row['Param2'], row['Param3']))
    meshes = Meshes(content, assets)
    fire_targets = {'SuppportFireModes', 'GFiremode', 'bEnableVariableFireRate', 'VariableFireRateCurveIndex'}

    @cache
    def fire_ops(item):
        row = parts.get(int(item))
        by_mode = {m: [op for op in functions.get(row[f], []) if op[1] in fire_targets] for m, f in FUNCTIONS.items()} if row else {'sol': []}
        if any(set(ops) != set(by_mode['sol']) for ops in by_mode.values()):
            warn(f'fire-mode ops differ between modes, Operations used: {item}')
        return by_mode['sol']

    warned = set()

    def once(message):
        if message not in warned:
            warned.add(message)
            warn(message)
    out = {'source': {'client': version}, 'rails': {}, 'specialFire': {}, 'boundAmmo': {}}
    for weapon in weapons():
        out['rails'][weapon] = rails(weapon, frame, parts, tunes, slots, models, meshes, once)
        if special := special_fire(content, weapon, attributes[int(weapon)], fire_ops):
            out['specialFire'][weapon] = special
        for item in reachable(weapon):
            if (row := parts.get(int(item))) and (bound := ammo.get(row['BoundAmmoDataId'])):
                out['boundAmmo'][item] = {'mp': {
                    'itemId': str(bound['ItemId']), 'ammoTypeId': str(bound['Type']), 'penetrationLevel': bound['PenetrateLevel'],
                    'damageMultiplier': bound['DamageRate'], 'armorDamageMultiplier': bound['ArmorDamageRate'],
                    'limbDamageMultiplier': bound['LimbsDamageRate'], 'projectileMultiplier': bound['ProjectileNum'], 'supportedModes': ['mp']}}
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--content', type=Path)
    parser.add_argument('--version', required=True)
    args = parser.parse_args()
    content = args.content or export_root()
    if not (content / 'Models/Weapons').exists():
        sys.exit('The export has no weapon meshes: run the mesh export in .claude/skills/update-game-data/SKILL.md step 2')
    data = build(content, args.version)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
    print(f"{sum(len(g) for g in data['rails'].values())} rail groups, special fire on {len(data['specialFire'])} weapons, "
          f"{len(data['boundAmmo'])} parts with bound ammo; {OUT.stat().st_size} bytes")


if __name__ == '__main__':
    sys.exit(main())
