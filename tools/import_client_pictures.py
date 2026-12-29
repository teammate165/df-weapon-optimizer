"""Draw every weapon part from the game client's own models and write how they fit together.

    python tools/import_client_pictures.py --version <client version> [--content <export>/DeltaForce/Content]

Run it after `import_client_gunsmith.py` (it reads which part fits where). Needs the installed game and the model renderer
`~/df-gamedata/meshexporter` (`dotnet build -c Release` there), or its path in DF_MESH_EXPORTER. Writes
builder/assets/weapon-pictures/:
- `<part>[-<n>].webp`: one side view per part and angle, muzzle left, every gun at SCALE pixels per centimetre: the colour
  image, then its depth image, in one file. `builder/weapon-layers.js` puts them together pixel by pixel.
- `catalog.json`: `turns` (the 3x3 matrices), `items` (per part: `at` its sockets as [x, y, z, turn], `offsets` the extra
  models' sockets it sits on, `views` as [turn, left, top, width, height, depth at 0, depth per step]), `slots` (client
  slot number -> socket and part type), `hidden` (part -> the hidden part its slots belong to and the gun's slot for it) and
  `rules` per weapon (`WeaponExtraModelTable`: sight bases, buffer tubes ...).
- `mannequin.webp`: the shooting range's dummy, for the recoil chart.
- `slot-icons.webp`: the game's icon of every slot, 8 to a row; `builder/assets/slot-icons.js` says which is which.
- `icon-<part>.webp`: the game's own item picture of a part, for its card; `slot-icons.js` lists the parts that have one
  (the game draws the others live, so their cards keep the picture host's; two it lacks are drawn from their models).
Only a changed picture is written again, so a game update commits the parts it touched.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from client_packs import extras, reachable, sockets_of, weapons  # noqa: E402
from client_table import export_root, load_rows, merged, table_paths, variants  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'builder/assets/weapon-pictures'
RENDERER = Path(os.environ.get('DF_MESH_EXPORTER', Path.home() / 'df-gamedata/meshexporter/bin/Release/net10.0/dfmesh.exe'))
SCALE = 24
SAME_TURN = .02  # matrices closer than this in every number share one picture
STILL = (1, 0, 0, 0, 1, 0, 0, 0, 1)
MANNEQUIN = 'DeltaForce/Content/Environment/MiniWorld/Ranger/ShootingArea_Dummy_01'
NO_ICON = {'10', '17', '18', '19'}  # the game's own green 16-pixel placeholders, for slots it does not show
FACING = (0, 1, 0, -1, 0, 0, 0, 0, 1)  # turns the dummy's chest to the viewer

QUARTER = (.8192, .5736, 0, -.5736, .8192, 0, 0, 0, 1)  # 35 degrees off the side view


def colour(path):
    """The colour image alone of a rendered file, without the depth image after it."""
    data = path.read_bytes()
    return data[:int.from_bytes(data[4:8], 'little') + 8]


def condition(row):
    return {'type': row['ConditionType'].split('::')[1], 'invert': row['bInvert'], 'items': [str(i) for i in row['ItemIds']],
            'adapters': row['Adapters'], 'sockets': [s.lower() for s in row['Sockets']]}


def rule(row):
    return {**condition(row), 'owner': str(row['RecId']), 'itemId': str(row['ItemId']), 'socket': row['SocketName'].lower(),
            'priorities': row['Prioirtys'], 'extraPriorities': row['PrioirtysOnExtraModel'],
            'conditions': [{**condition(c), 'or': c['bOr']} for c in row['Conditions']],
            'visible': row['ConditionVisibility'].endswith('::Visible'), 'defaultVisible': row['DefaultVisibility'].endswith('::Visible')}


def product(a, b):
    return tuple(sum(a[r * 3 + k] * b[k * 3 + c] for k in range(3)) for r in range(3) for c in range(3))


class Turns:
    """Every angle met, close ones as one."""
    def __init__(self):
        self.all, self.known = [STILL], {}

    def index(self, matrix):
        key = tuple(round(x, 4) + 0. for x in matrix)
        if key not in self.known:
            near = next((i for i, t in enumerate(self.all) if all(abs(a - b) < SAME_TURN for a, b in zip(t, key))), None)
            if near is None:
                near = len(self.all)
                self.all.append(key)
            self.known[key] = near
        return self.known[key]

    def of(self, place, host):
        """The angle of what sits at `place` of a part shown at angle `host`."""
        return self.index(product(self.all[host], self.all[place[3]]))


def run(*args):
    if subprocess.run([str(RENDERER), *map(str, args)]).returncode:
        sys.exit('The model renderer reported errors (above): nothing was written')


def shown_angles(weapon, rules, slots, items, turns, hidden):
    """Every (part, angle) the weapon's slots and extra models can show; the browser works out the positions."""
    seen, queue = set(), [(weapon, 'EAdapterItemType::Receiver', 0)]
    offered, sitting = defaultdict(set), defaultdict(set)  # socket -> angles extra models offer it at; -> parts that sit on it
    while queue:
        state = queue.pop()
        item, kind, turn = state
        if state in seen or item not in items:
            continue
        seen.add(state)
        at = items[item]['at']
        for slot, options in sockets_of(item).items() if kind != 'extra' else ():
            socket, adapter = slots.get(slot, (None, None))
            for option in options:
                if option in hidden:
                    part, own = hidden[option]
                    queue.append((part, slots[own][1], turns.of(items[weapon]['at'][slots[own][0]], 0)))
                if socket in at:
                    queue.append((option, adapter, turns.of(at[socket], turn)))
                for offset in items.get(option, {}).get('offsets', ()):
                    sitting[offset].add((option, adapter))
                    queue.extend((option, adapter, angle) for angle in offered[offset])
                    if offset in at:
                        queue.append((option, adapter, turns.of(at[offset], turn)))
        for one in rules:
            if one['socket'] in at and (kind in one['priorities'] or (kind == 'extra' and one['extraPriorities'])):
                queue.append((one['itemId'], 'extra', turns.of(at[one['socket']], turn)))
        if kind == 'extra':
            for socket, place in at.items():
                angle = turns.of(place, turn)
                offered[socket].add(angle)
                queue.extend((option, adapter, angle) for option, adapter in sitting[socket])
    return {(item, turn) for item, _, turn in seen}


def build(content, version, work):
    paths = table_paths(content)
    assets = {str(k): r for k, r in merged(paths, 'CommonItemAssets_Weapon', 'ItemID').items()}
    parts = merged(paths, 'PartsDataTable', 'ItemId')
    slots = {str(r['SocketId']): (r['SocketName'].lower(), r['SocketPartType']) for r in merged(paths, 'PartSocketsTable', 'SocketId').values()}
    rows = [r for name in variants(paths, 'WeaponExtraModelTable') for r in load_rows(paths[name]).values()]
    guns = weapons()
    # A part's own extra models are shown on a weapon only when the row says so; a weapon's always are.
    by_owner = defaultdict(dict)
    for row in rows:
        if str(row['RecId']) in guns or row['bEnableInWepaon']:
            one = rule(row)
            by_owner[one['owner']][json.dumps(one, sort_keys=True)] = one
    fitted = {gun: reachable(gun) for gun in guns}
    rules = {gun: [one for owner in fitted[gun] for one in by_owner[owner].values()] for gun in guns}
    # A part whose slots belong to a hidden part (the M250 Monolith's own barrel) shows that part too, on the gun's slot
    # that VoidPartsTable names.
    voids = [r for name in variants(paths, 'VoidPartsTable') for r in load_rows(paths[name]).values()]
    hidden = {item: next((part, str(r['SocketId'])) for r in voids if str(r['ItemId']) == part and int(item) in r['ItemIds'])
              for item, part in extras()['socketHosts'].items()}
    wanted = {i for ids in fitted.values() for i in ids} | {part for part, _ in hidden.values()} | {one['itemId'] for own in rules.values() for one in own}

    named_models = {item: [p.split('.')[0].replace('/Game/', 'DeltaForce/Content/') for field in ('ItemUIMeshPath', 'Item1PMeshPath')
                           if (p := assets.get(item, {}).get(field, {}).get('AssetPathName', 'None')) not in ('None', '')] for item in sorted(wanted)}
    (work / 'list.txt').write_text('\n'.join(sorted({p for own in named_models.values() for p in own})), encoding='utf-8')
    run('sockets', work / 'list.txt', work / 'sockets.json')
    sockets = json.loads((work / 'sockets.json').read_text('utf-8'))
    model = {item: path for item, own in named_models.items() if (path := next((p for p in own if p in sockets), None))}

    offsets = {i: [s.lower() for s in parts.get(int(i), {}).get('SocketOffsets', [])] for i in model}
    named = {name for name, _ in slots.values()} | {s for own in offsets.values() for s in own} | {one['socket'] for own in rules.values() for one in own}
    turns, items = Turns(), {}
    for item, path in model.items():
        items[item] = {'at': {name: [*(round(x, 3) + 0. for x in row[:3]), turns.index(row[3:])]
                              for name, row in sockets[path].items() if name in named}, 'offsets': offsets[item]}
    shown = sorted(set().union(*(shown_angles(gun, rules[gun], slots, items, turns, hidden) for gun in guns)))

    jobs, views = [], defaultdict(list)
    for item, turn in shown:
        name = f'{item}-{turn}' if turn else item
        jobs.append({'name': name, 'path': model[item], 'view': turns.all[turn]})
        views[item].append((turn, name))
    # The quick steps come first: a mistake in one then shows in seconds, not after minutes of drawing.
    icons = {str(r['SocketId']): r['SocketPartIcon']['AssetPathName'].split('.')[0].replace('/Game/', 'DeltaForce/Content/')
             for r in merged(paths, 'PartSocketsTable', 'SocketId').values() if (icon := r['SocketPartIcon']['AssetPathName'].split('_WeaponPart_Icon_'))[1:] and icon[1].split('.')[0] not in NO_ICON}
    sheet = sorted(set(icons.values()))
    (work / 'icons.txt').write_text('\n'.join(sheet), encoding='utf-8')
    run('icons', work / 'icons.txt', work / 'slot-icons.webp')
    cards = {item: path.split('.')[0].replace('/Game/', 'DeltaForce/Content/') for item in {i for ids in fitted.values() for i in ids} - set(guns)
             if '/ItemIcon_RTI/' in (path := assets.get(item, {}).get('ItemIconPath', {}).get('AssetPathName', 'None'))}
    (work / 'cards.txt').write_text('\n'.join(cards.values()), encoding='utf-8')
    run('pictures', work / 'cards.txt', work / 'cards')
    for item, path in cards.items():
        shutil.copyfile(work / 'cards' / f"{path.rsplit('/', 1)[1]}.webp", work / f'icon-{item}.webp')  # some parts share one
    # Parts that neither the client nor the picture host has a picture of (two ammo types) are drawn from their models.
    bare = [i for i in json.loads((OUT.parent / 'unavailable-portraits.json').read_text('utf-8'))['items'] if i not in cards]
    (work / 'bare.json').write_text(json.dumps({'scale': SCALE, 'jobs': [{'name': f'icon-{i}', 'path': model[i], 'view': QUARTER} for i in bare]}), encoding='utf-8')
    run('render', work / 'bare.json', work / 'bare')
    for item in bare:
        (work / f'icon-{item}.webp').write_bytes(colour(work / f'bare/icon-{item}.webp'))
    (work / 'slot-icons.js').write_text('// Generated by tools/import_client_pictures.py: which picture of weapon-pictures/slot-icons.webp each client slot shows.\n'
                                        'export const slotIcons = ' + json.dumps({'columns': 8, 'rows': (len(sheet) + 7) // 8, 'slots': {
                                            slot: sheet.index(icon) for slot, icon in icons.items()}}) + ';\n'
                                        '// The parts whose card shows weapon-pictures/icon-<part>.webp.\n'
                                        'export const partIcons = new Set(' + json.dumps(sorted([*cards, *bare])) + ');\n', encoding='utf-8', newline='\n')
    (work / 'dummy.json').write_text(json.dumps({'scale': 5, 'jobs': [{'name': 'mannequin', 'path': MANNEQUIN, 'view': FACING}]}), encoding='utf-8')
    run('render', work / 'dummy.json', work / 'dummy')
    (work / 'jobs.json').write_text(json.dumps({'scale': SCALE, 'jobs': jobs}), encoding='utf-8')
    run('render', work / 'jobs.json', work / 'pictures')
    boxes = json.loads((work / 'pictures/index.json').read_text('utf-8'))
    for item, own in views.items():
        items[item]['views'] = [[turn, *(int(x) for x in boxes[name][:4]), *(round(x, 5) for x in boxes[name][4:])] if name in boxes else [turn]
                                for turn, name in own]
    items = {i: items[i] for i in sorted(views)}
    print(f'{len(items)} parts, {len(boxes)} pictures, {len(turns.all)} angles; without a model: {len(wanted - set(model))}, '
          f'never shown: {len(set(model) - set(items))}')
    return {'client': version, 'scale': SCALE, 'turns': turns.all, 'slots': slots, 'items': items, 'hidden': hidden,
            'rules': {gun: [one for one in own if one['itemId'] in items] for gun, own in rules.items()}}, boxes


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--content', type=Path)
    parser.add_argument('--version', required=True)
    args = parser.parse_args()
    if not RENDERER.exists():
        sys.exit(f'No model renderer at {RENDERER}: run `dotnet build -c Release` in ~/df-gamedata/meshexporter')
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        catalog, boxes = build(args.content or export_root(), args.version, work)
        new = {f'{name}.webp': work / f'pictures/{name}.webp' for name in boxes} | {
            'mannequin.webp': work / 'dummy/mannequin.webp', 'slot-icons.webp': work / 'slot-icons.webp'} | {path.name: path for path in work.glob('icon-*.webp')}
        new['mannequin.webp'].write_bytes(colour(new['mannequin.webp']))
        OUT.mkdir(parents=True, exist_ok=True)
        old = {p.name for p in OUT.glob('*.webp')}
        for name in old - set(new):
            (OUT / name).unlink()
        changed = [name for name, path in new.items() if name not in old or (OUT / name).read_bytes() != path.read_bytes()]
        for name in changed:
            shutil.copyfile(new[name], OUT / name)
        (OUT / 'catalog.json').write_text(json.dumps(catalog, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
        shutil.copyfile(work / 'slot-icons.js', OUT.parent / 'slot-icons.js')
        size = sum(p.stat().st_size for p in OUT.iterdir())
        print(f'{len(new)} pictures ({len(changed)} new or changed, {len(old - set(new))} removed), {size / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
