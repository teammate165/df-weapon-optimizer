"""Import the verified dfttk cache into SQLite, with per-mode data and conflict audit.

python tools/fetch_dfttk.py
python tools/sync_dfttk_database.py [--database PATH]
"""
import argparse
import copy
import functools
import hashlib
import json
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from fetch_dfttk import CACHE, ROOT
from vendor.delta_gun_tierlist import normalize as norm


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def load(path):
    return json.loads((CACHE / path).read_text('utf-8'))


def branch(obj, dotted):
    for key in dotted.split('.'):
        obj = obj[key]
    return obj


def assemble(spec):
    core = load(spec['sharedBuild']['core'])
    result = copy.deepcopy(core['payload'])
    records = {}
    for path in spec['sharedBuild']['shards']:
        payload = load(path)['payload']
        for category in core['sharedRecordKeys']:
            try:
                values = branch(payload, category)
            except KeyError:
                continue
            bucket = records.setdefault(category, {})
            for key, value in values.items():
                if key in bucket and bucket[key] != value:
                    raise ValueError(f'Inconsistent shared record {category}/{key}')
                bucket[key] = value
    for category, keys in core['sharedRecordKeys'].items():
        target = branch(result, category)
        for key in keys:
            value = records[category][key]
            if key in target and target[key] != value:
                raise ValueError(f'Core/shared conflict {category}/{key}')
            target[key] = value
    return result


SCHEMA = '''
CREATE TABLE IF NOT EXISTS dfttk_snapshots (
 snapshot_id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, data_version TEXT NOT NULL,
 manifest_sha256 TEXT NOT NULL, game_build_version TEXT, provenance_json TEXT NOT NULL CHECK(json_valid(provenance_json)));
CREATE TABLE IF NOT EXISTS dfttk_raw_files (
 snapshot_id TEXT NOT NULL, path TEXT NOT NULL, source_url TEXT NOT NULL, sha256 TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json)), PRIMARY KEY(snapshot_id,path));
CREATE TABLE IF NOT EXISTS weapon_mode_stats (
 weapon_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('sol','mp','bd')), snapshot_id TEXT NOT NULL,
 name TEXT NOT NULL, rpm REAL, muzzle_velocity_mps REAL, flesh_damage REAL, armor_damage REAL,
 clip_capacity INTEGER, max_carried_ammo INTEGER, effective_range_m REAL,
 recoil_control REAL, handling REAL, stability REAL, hip_fire_accuracy REAL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json)),
 library_json TEXT NOT NULL CHECK(json_valid(library_json)), PRIMARY KEY(weapon_id,mode));
CREATE TABLE IF NOT EXISTS part_mode_stats (
 item_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('sol','mp','bd')), snapshot_id TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json)), PRIMARY KEY(item_id,mode));
CREATE TABLE IF NOT EXISTS dfttk_part_effects (
 weapon_id TEXT NOT NULL, item_id TEXT NOT NULL, mode TEXT NOT NULL, snapshot_id TEXT NOT NULL,
 effects_json TEXT NOT NULL CHECK(json_valid(effects_json)), PRIMARY KEY(weapon_id,item_id,mode));
CREATE TABLE IF NOT EXISTS dfttk_conflicts (
 run_id TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL, mode TEXT,
 field_path TEXT NOT NULL, change_kind TEXT NOT NULL, previous_json TEXT, incoming_json TEXT,
 resolution TEXT NOT NULL, source_url TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS dfttk_conflicts_run ON dfttk_conflicts(run_id);
CREATE VIEW IF NOT EXISTS weapon_library_stats AS
 SELECT weapon_id,mode,name,
 json_extract(library_json,'$.ads') AS ads_ms,
 json_extract(library_json,'$.sprintToFire') AS sprint_to_fire_ms,
 json_extract(library_json,'$.reload') AS reload_seconds,
 json_extract(library_json,'$.emptyReload') AS empty_reload_seconds,
 json_extract(library_json,'$.walk') AS walk_mps,
 json_extract(library_json,'$.sprint') AS sprint_mps,
 json_extract(library_json,'$.adsMove') AS ads_move_mps,
 json_extract(library_json,'$.silent') AS silent_move_mps,
 json_extract(library_json,'$.hipSpread') AS hip_spread_degrees,
 json_extract(library_json,'$.hipMaxSpread') AS hip_max_spread_degrees,
 json_extract(library_json,'$.breath') AS breath_sway_degrees,
 library_json,snapshot_id FROM weapon_mode_stats;
'''


M250_ID = '18040000003'
# The client's item ID (PartsDataTable, client 1.103.37119.20); dfttk lists only its Detonation cost. Until 2026-12-20
# the overlay used the placeholder `local-m250-monolith-magazine`.
MONOLITH_ID = '13120000400'
MONOLITH_NAME = 'HVK Monolith Magazine'
# Seasonal parts gone from the game that DFTTK still lists (user-checked in game 2026-12-15). Packs keep them and
# list them in `legacyItemIds`; requests leave them out unless they ask for legacy attachments (`without_legacy`).
LEGACY_ITEMS = {
    '13020000595', '13020000590', '13020000603', '13120000381', '13120000380', '13050000427',  # HVK kits
    '13120000379',  # SVCH seasonal magazine
}
# Mounts the client's option lists miss, each confirmed in game (DeltaForceAPI ListItemCompatibleParts flagged them;
# tools/audit_slot_legality.py). (host item, socket number) -> parts added to that socket in every mode. The AN-94
# White Phosphor Thermal Scope (2026-12-15) left this list on 2026-12-20: the client lists it.
COMPATIBILITY_ADDITIONS = {}
# Sockets whose options narrow in some modes, as published: (host item, socket number) -> {mode: the only parts allowed}.
MODE_RESTRICTIONS = {
    ('13050000424', 8): {'bd': {  # AN-94 default barrel foregrip, published Detonation list
        '13140000021', '13140000023', '13140000025', '13140000026', '13140000029', '13140000032',
        '13140000033', '13140000035', '13140000037', '13140000038', '13140000040', '13140000043'}},
}
# Rarity the DFTTK snapshot omits or gets wrong for player-selectable parts, as checked in game
# ('紫' purple, '蓝' blue, '绿' green, '白' white, shown uncoloured). The Workshop colours tiles and orders part lists by it.
RARITY_OVERRIDES = {
    '13020000550': '紫',  # 725 Double-Barrel Shotgun Falcon Long Barrel
    '13130000216': '紫',  # 725 Double-Barrel Shotgun Cowboy Suppressor
    '13040000201': '紫',  # 725 Double-Barrel Shotgun Governor Short Stock
    '13040000202': '紫',  # 725 Double-Barrel Shotgun Watcher Stock
    '13130000187': '紫',  # Shotgun Cage Compensator
    '13130000188': '紫',  # Shotgun Cannon Muzzle Brake
    '13130000190': '紫',  # Shotgun Echo Suppressor
    '13130000186': '紫',  # Shotgun Precision Suppressor
    '13130000189': '紫',  # Shotgun Vortex Choke
    '13020000451': '紫',  # S12K Breakthrough Long Barrel Combo
    '13020000449': '紫',  # S12K Defender Short Barrel Set
    '13020000616': '紫',  # MDR.308 Confronter Long Barrel
    '13290000014': '紫',  # MDR.308 Cheek Pad
    '13240000017': '紫',  # MDR.308 Recoil Pad
    '13120000392': '紫',  # MDR.308 Extended Mag
    '13020000608': '紫',  # Thompson Integral SMG Barrel
    '13020000607': '紫',  # Thompson Precision Long Barrel
    '13050000410': '紫',  # Thompson Adv. Frame System
    '13030000213': '紫',  # Thompson Ergonomic Rear Grip
    '13040000247': '紫',  # Thompson Light Arc Stock
    '13020000625': '紫',  # HVK Bullpup Kit
    '13560000002': '紫',  # HVK Whirldwind Enhanced Gas Block
    '13050000425': '紫',  # HVK Whirldwind Frame System
    '13050000427': '紫',  # HVK Weasel SMG Kit
    '13120000380': '紫',  # HVK Windrage Feed Kit
    '13040000252': '紫',  # HVK Binary Trigger Stock Kit
    '13120000381': '紫',  # HVK Speed Magazine
    '13120000344': '紫',  # Newtype 75-Round Extended Drum Mag
    '13110000105': '紫',  # APX Hybrid Sight
    '13040000225': '紫',  # QR High-Performance Stock
    '13040000132': '蓝',  # 1014 Collapsible Stock (Extended)
    '13040000133': '蓝',  # 1014 Collapsible Stock (Folded)
    '13040000134': '蓝',  # 1014 Fixed Stock
    '13020000539': '蓝',  # 725 Double-Barrel Shotgun Interceptor Sawed-Off Barrel
    '13020000578': '蓝',  # FS-12 Sword Tomb Long Barrel
    '13050000381': '蓝',  # FS-12 Ergo Handguard
    '13120000365': '蓝',  # FS-12 Extended Drum Mag
    '13120000364': '蓝',  # FS-12 Extended Mag
    '13120000363': '蓝',  # FS-12 Short Mag
    '13020000453': '蓝',  # M1014 Breakpoint Barrel
    '13120000291': '蓝',  # S12K 24-Round Extended Drum Mag
    '13040000135': '蓝',  # S12K Bump Stock
    '13020000615': '蓝',  # MDR.308 Infiltrator Short Barrel
    '13050000423': '蓝',  # Thompson Extended Handguard
    '13120000389': '蓝',  # Thompson Extended Mag
    '13030000212': '蓝',  # Thompson Polymer Rear Grip
    '13420000002': '蓝',  # QCQ171 Newtype Rapid Bolt
    '13420000003': '蓝',  # QCQ171 Newtype Stable Bolt
    '13050000188': '绿',  # M1014 Rail Handguard
    '13020000494': '绿',  # M870 Extended Barrel
    '13130000184': '绿',  # Shotgun Practical Choke
    '13120000340': '绿',  # Shotgun Speedloader
    '13020000450': '绿',  # S12K Practical Long Barrel Combo
    '13020000448': '绿',  # S12K Practical Short Barrel Combo
    '13120000289': '绿',  # S12K 10-Round Extended Mag
    '13030000210': '绿',  # Thompson Wooden Anti-Slip Rear Grip
    '13020000528': '绿',  # QSZ-92G Rattlesnake Tactical Barrel
    '13050000191': '白',  # M870 Rail Handguard
    '13020000628': '紫',  # AN-94 Heavy Buffer Long Barrel
    '13020000629': '紫',  # AN-94 Quick Release Short Barrel
    MONOLITH_ID: '紫',
}


def add_m250_monolith(weapon):
    assembly = weapon['assembly']
    sockets = assembly['socketProviders'][M250_ID]['sockets']
    magazine = next(socket for socket in sockets if socket['socketId'] == 5)
    magazine['optionItemIds'].append(MONOLITH_ID)
    # Occupying the barrel removes its nested muzzle. The magazine provides its own.
    stock_barrel = assembly['socketProviders']['13020000478']['sockets']
    muzzle = next(socket for socket in stock_barrel if socket['socketId'] == 6)
    assembly['socketProviders'][MONOLITH_ID] = {'sockets': [muzzle.copy()]}
    assembly['extraOccupancy'][MONOLITH_ID] = {'occupiedSocketIds': [2]}

    weapon['parts'][MONOLITH_ID] = {'effectSetIds': dict(sol=None, mp=None, bd=None), 'tuneIds': []}
    weapon['display']['objects'][MONOLITH_ID] = {
        'objectType': 'part', 'categoryId': 'magazine', 'playerSelectable': True,
    }
    # Client functions 150400 (Operations), 1150400 (Warfare), 2150400 (Detonation). Each also has a no-op
    # `DisplayAttrValues.2` Mult_A 0 and FireDelayTime 0 (our M250 models no trigger delay).
    operations_stats = (8, -16, 8, 4)
    stats_by_mode = {'sol': operations_stats, 'mp': (6, -12, 2, 4), 'bd': operations_stats}
    weapon['effectsByItemId'][MONOLITH_ID] = {
        mode: [
            dict(operation='StaticAttributeModify', target=f'{prefix}.{stat_id}',
                 modifier='Addend', value=value, scope='NONE')
            for stat_id, value in zip((3, 4, 5, 6), stats)
            for prefix in ('WeaponMainAttribute.MainAttrValues', 'DisplayAttrValues')
        ]
        for mode, stats in stats_by_mode.items()
    }
    # Client GMagCapacity replaces (DeltaForceAPI agrees); none in Detonation, where the stock 125 stays.
    for mode, rounds in (('sol', 75), ('mp', 150)):
        weapon['effectsByItemId'][MONOLITH_ID][mode].append(dict(
            operation='StaticAttributeReplace', target='GMagCapacity', modifier='Initial', value=rounds, scope='NONE'))

    # The magazine sets bEnableVariableFireRate; the M250's curve `M250Devotion` (axis ContinueFireCount) scales the
    # 0.109 s interval: 1.222 (450 RPM) stepping in pairs to 0.88 (626 RPM) from 10 shots fired. The interval into
    # shot n reads the curve at n - 1, as dfttk's QJB 201 schedules read theirs.
    curve = [1.222, 1.222, 1.1500001, 1.1500001, 1.075, 1.075, 1.0, 1.0, 0.925, 0.925, 0.88]
    weapon['combat']['specialFire']['itemOverrides'][MONOLITH_ID] = {
        'weaponId': M250_ID,
        'schedulePolicy': 'replace',
        'fireScheduleRules': [{
            'type': 'fireSchedule', 'mode': 'intervalScaleSequence',
            'intervalScales': curve[1:10], 'sustainedIntervalScale': curve[10],
        }],
    }


# Local overlays on an assembled upstream pack: parts missing upstream (M250 Monolith Magazine), compatibility fixes,
# rarities and measured firing-kick profiles. Everything that models the Workshop's weapons applies them; raw upstream
# audits (the database import, release comparison, calibration inventory) use `assemble` alone.
@lru_cache(maxsize=1)
def firing_kick_profiles():
    return json.loads((ROOT / 'data/dfttk_firing_kick_profiles.json').read_text('utf-8'))['profiles']


@lru_cache(maxsize=1)
def client_firing_anim():
    # Part firing-animation swaps and the kick rows they select (tools/import_client_firing_anim.py): dfttk drops them.
    return json.loads((ROOT / 'data/client_firing_anim.json').read_text('utf-8'))


@lru_cache(maxsize=1)
def client_part_effects():
    # Numeric part and weapon effects per mode from the game client (tools/import_client_part_effects.py).
    return json.loads((ROOT / 'data/client_part_effects.json').read_text('utf-8'))['items']


# Client target names that dfttk spells differently.
# `CameraSwayBeHitScale` is the only key of the client's `BehitGunSway` group (WeaponDisplay/PartsFunctionGroupDataTable),
# so its direct part ops modify the same attribute as the Stability curve's: one target folds them as the game does.
CLIENT_TARGET_ALIASES = {'SprintToFireSpeed': 'GSprintToFireTime', 'CameraSwayBeHitScale': 'BehitGunSway'}


def apply_client_part_effects(weapon):
    """The client's numeric ops replace the pack's on every item and mode both have (client-data source order).

    Only targets the pack models with numeric values are taken; row swaps (string profile ids), the firing-animation
    swap (its own importer) and targets the pack never reads stay as the pack has them. Returns the changed
    (item, mode) pairs."""
    effects = weapon['effectsByItemId']
    numeric = lambda op: isinstance(op.get('value'), (int, float)) and not isinstance(op.get('value'), bool)
    alias = lambda t: CLIENT_TARGET_ALIASES.get(t, t)
    for modes in effects.values():  # dfttk's own ops use the client names too
        for ops in modes.values():
            for op in ops or []:
                if numeric(op):
                    op['target'] = alias(op['target'])
    known = {op['target'] for modes in effects.values() for ops in modes.values() for op in ops or [] if numeric(op)}
    known.discard('WeaponAppearanceTable.FiringAnimId')
    client, changed = client_part_effects(), []
    for item_id, modes in effects.items():
        for mode, ops in modes.items():
            theirs = client.get(item_id, {}).get(mode)
            if theirs is None or ops is None:
                continue
            kept = [op for op in ops if not (numeric(op) and op['target'] in known)]
            taken = [dict(operation=o, target=alias(t), modifier=m, value=v, scope=sc)
                     for o, t, m, v, sc in theirs if alias(t) in known]
            new = kept + taken
            key = lambda op: (op['operation'], op['target'], op['modifier'], round(float(op['value']), 9) if numeric(op) else str(op['value']), op['scope'])
            if sorted(map(key, new)) != sorted(map(key, ops)):
                changed.append((item_id, mode))
                modes[mode] = new
    return changed


@lru_cache(maxsize=1)
def client_rows():
    # Recoil, spread, aiming and bullet profiles converted from the client's rows (tools/import_client_rows.py).
    return json.loads((ROOT / 'data/client_rows.json').read_text('utf-8'))['profiles']


CLIENT_ROW_TABLES = {'recoil': ('handling', 'recoilProfiles'), 'spread': ('handling', 'spreadProfiles'),
                     'aiming': ('handling', 'aimingProfiles'), 'bullet': ('combat', 'bulletProfiles'),
                     'damage': ('combat', 'damageProfiles'), 'movement': ('handling', 'movementProfiles')}


def apply_client_rows(weapon):
    """Each pack profile the client has a row for takes the client's contents (client-data source order)."""
    for family, (section, table) in CLIENT_ROW_TABLES.items():
        rows = client_rows()[family]
        for pid in weapon[section].get(table, {}):
            if pid in rows:
                weapon[section][table][pid] = json.loads(json.dumps(rows[pid]))  # packs are mutated later
                if family == 'recoil':
                    fold_random_drift(weapon[section][table][pid])


def fold_random_drift(profile):
    """Random recoil's mean drift (docs/recoil/random_recoil.md#decision-2026-12-20): each shot's pattern value gains its
    section's mean (min+max)/2, so every chart reader (calculator, bounds, Rust) sees it. The range stays as imported;
    its width sets the scorer's multiplier. Uniform ranges are inferred. Shot i uses its per-shot range when the row
    lists one (inferred: it replaces the section range, docs/recoil/random_recoil.md#per-shot-ranges).
    shortcut: a per-shot range applies only to listed values; a shot past the value list repeats the last value with
    its drift, and sections with no pattern values get none. Today's lists hold one entry each; revisit if longer ones appear."""
    for section in ('singleShot', 'continuousFire', 'loop'):
        part = profile.get(section) or {}
        for axis in ('horizontal', 'vertical'):
            low, high = part.get(f'{axis}Random', (0, 0))
            lows, highs = part.get(f'{axis}RandomPerShot', ([], []))
            if part.get(f'{axis}Values'):
                part[f'{axis}Values'] = [value + ((lows[i] + highs[i]) / 2 if i < len(lows) else (low + high) / 2)
                                         for i, value in enumerate(part[f'{axis}Values'])]


@lru_cache(maxsize=1)
def client_weapons():
    return json.loads((ROOT / 'data/client_weapons.json').read_text('utf-8'))['weapons']


def apply_client_weapons(weapon_id, weapon):
    """The weapon's attribute-row fields (tools/import_client_weapons.py) replace dfttk's."""
    for dotted, value in client_weapons().get(weapon_id, {}).items():
        *path, last = dotted.split('.')
        node = weapon['weapon']
        for key in path:
            node = node.setdefault(key, {})
        node[last] = json.loads(json.dumps(value))  # packs are mutated later


@lru_cache(maxsize=1)
def camera_shake_profiles():
    # Each weapon's camera shake from its own client recoil rows (tools/import_client_rows.py; dfttk carries none).
    rows = client_rows()['recoil']
    out = {}
    for pid, row in rows.items():
        parts = pid.split(':')
        if parts[1] == 'weapon' and parts[-1] in ('adsRecoil', 'hipRecoil') and 'cameraShake' in row:
            out.setdefault(parts[2], {})['ads' if parts[-1] == 'adsRecoil' else 'hip'] = row['cameraShake']
    return {wid: shake for wid, shake in out.items() if len(shake) == 2}


@lru_cache(maxsize=1)
def weapon_damage():
    # Base damage per shot (per pellet) and pellet count, per mode: the calculator reports none, so packs carry it.
    return {wid: {mode: {'flesh': summary['baseFleshDamage'], 'armor': summary['baseArmorDamage'],
                         'pellets': summary.get('projectileCount') or 1}
                  for mode, summary in weapon['combatSummaryByMode'].items()}
            for wid, weapon in load('catalog/weapons.json')['objects'].items()}


@functools.cache
def donor_part(item_id):
    """Pack data of a part from the first weapon pack that carries it: entry, effects, tunes with their curves, display."""
    for entry in load('manifest.json')['weaponPacks'].values():
        donor = assemble(entry)
        if item_id in donor['parts']:
            part = donor['parts'][item_id]
            tunes = {t: donor['tunes'][t] for t in part.get('tuneIds') or []}
            curves = {f['curveId']: donor['curves'][f['curveId']] for t in tunes.values() for f in t['functions']}
            return json.dumps(dict(part=part, effects=donor['effectsByItemId'].get(item_id), tunes=tunes, curves=curves,
                                   display=donor['display']['objects'].get(item_id)))
    raise ValueError(f'No weapon pack carries {item_id}')


def add_part_from_donor(weapon, item_id):
    """A compatibility addition whose data this pack lacks takes it from another weapon's pack."""
    data = json.loads(donor_part(item_id))  # a fresh copy each time: packs are mutated later
    weapon['parts'][item_id] = data['part']
    if data['effects'] is not None:
        weapon['effectsByItemId'][item_id] = data['effects']
    weapon['tunes'].update(data['tunes'])
    weapon['curves'].update(data['curves'])
    if data['display'] is not None:
        weapon['display']['objects'][item_id] = data['display']


@lru_cache(maxsize=1)
def client_gunsmith():
    # Socket options, extra occupancy and the Detonation shop from the client (tools/import_client_gunsmith.py).
    return json.loads((ROOT / 'data/client_gunsmith.json').read_text('utf-8'))


@functools.cache
def carried_by_some_pack(item_id):
    try:
        return bool(donor_part(item_id))
    except ValueError:
        return False


def apply_client_assembly(weapon):
    """Each provider's socket options, its coupling rules and each part's extra occupancy become the client's.

    Every part with client sockets provides them (dfttk gives none to e.g. the AN-94's default barrel and magazine).
    A client option this pack has no data for takes it from another weapon's pack; one no pack carries (a part newer
    than dfttk's catalog) is left out. Returns those left-out (host, socket, item) triples."""
    client, missing = client_gunsmith(), []
    providers, created = weapon['assembly']['socketProviders'], set()

    def provide(item):
        if item in client['sockets'] and item not in providers:
            providers[item] = {'sockets': []}
            created.add(item)
            queue.append(item)

    queue = list(providers)
    for item in list(weapon['parts']):
        provide(item)
    while queue:
        host = queue.pop()
        provider, theirs = providers[host], client['sockets'].get(host)
        if theirs is None:
            continue
        present = {str(s['socketId']) for s in provider['sockets']}
        provider['sockets'] += [{'socketId': int(s), 'optionItemIds': []} for s in theirs if s not in present]
        for socket in provider['sockets']:
            options = []
            for item in theirs.get(str(socket['socketId']), []):
                if item not in weapon['parts'] and carried_by_some_pack(item):
                    add_part_from_donor(weapon, item)
                if item in weapon['parts']:
                    options.append(item)
                    provide(item)
                else:
                    missing.append((host, socket['socketId'], item))
            socket['optionItemIds'] = options
        provider['sockets'] = [s for s in provider['sockets'] if s['optionItemIds'] or str(s['socketId']) in present]
    for host in created:
        if not providers[host]['sockets']:
            del providers[host]
    # Coupling: the client's void-part rules. Matching dfttk rules keep their place; a rule whose condition parts this
    # pack lacks can never apply and is dropped.
    key = lambda r: json.dumps([r['condition']['type'], sorted(r['condition'].get('itemIds', [])), r['targetSocketId'],
                                r['mountedItemId'], r['mountPolicy']])
    for host, coupling in weapon['assembly']['coupling'].items():
        theirs = {key(r): r for r in client['coupling'].get(host, [])}
        rules = [r for r in coupling['rules'] if key(r) in theirs]
        kept = {key(r) for r in rules}
        for k, rule in theirs.items():
            if k in kept or not all(i in weapon['parts'] for i in rule['condition'].get('itemIds', [])):
                continue
            item = rule['mountedItemId']
            if item not in weapon['parts'] and carried_by_some_pack(item):
                add_part_from_donor(weapon, item)
            if item in weapon['parts']:
                rules.append(json.loads(json.dumps(rule)))
            else:
                missing.append((host, rule['targetSocketId'], item))
        coupling['rules'] = rules
    occupancy = weapon['assembly']['extraOccupancy']
    for item in weapon['parts']:
        if item in client['extraOccupancy']:
            occupancy[item] = {'occupiedSocketIds': client['extraOccupancy'][item]}
        else:
            occupancy.pop(item, None)
    return missing


def apply_local_overlays(weapon_id, weapon):
    """Mutates and returns `weapon`, a fresh `assemble` result."""
    apply_client_assembly(weapon)
    apply_client_part_effects(weapon)
    apply_client_weapons(weapon_id, weapon)
    profiles = firing_kick_profiles()
    if weapon_id in profiles:
        weapon['firingKickProfile'] = profiles[weapon_id]
    anim = client_firing_anim()
    for item_id, by_mode in anim['swaps'].items():
        if item_id not in weapon['parts']:
            continue
        effects = weapon['effectsByItemId'].setdefault(item_id, {})
        for mode, row in by_mode.items():
            effects[mode] = (effects.get(mode) or []) + [dict(
                operation='StaticAttributeReplace', target='WeaponAppearanceTable.FiringAnimId', modifier='Initial',
                value=row, scope='NONE')]
            weapon.setdefault('firingKickRows', {})[str(row)] = anim['rows'][str(row)]
    if weapon_id in weapon_damage():
        weapon['damageByMode'] = {mode: dict(v) for mode, v in weapon_damage()[weapon_id].items()}
        # Parts can replace the damage profile (AttackerValueId.DefaultDamageId, e.g. MK47 barrels); the build pack
        # omits the profiles, so copy them from the combat pack.
        combat = load(load('manifest.json')['weaponPacks'][weapon_id]['combat'])['combat']
        weapon['combat']['damageProfiles'] = combat.get('damageProfiles', {})
    # After the damage profiles are copied in, so the client's rows replace dfttk's there too.
    apply_client_rows(weapon)
    rows = client_rows()['damage']
    for mode, summary in weapon.get('damageByMode', {}).items():
        # Flesh and armor damage per shot from the client's weapon damage row, pellets from its attribute row.
        if (row := rows.get(f'authoring:weapon:{weapon_id}:{mode}:damage')):
            summary.update(flesh=row['baseDamage'], armor=row['baseArmorDamage'])
        if (pellets := weapon['weapon'].get('ammunition', {}).get('projectileCountByMode', {}).get(mode)):
            summary['pellets'] = pellets
    if weapon_id in camera_shake_profiles():
        weapon['cameraShakeProfile'] = camera_shake_profiles()[weapon_id]
    if weapon_id == M250_ID:
        add_m250_monolith(weapon)
    for (host, socket_id), allowed in MODE_RESTRICTIONS.items():
        sockets = weapon['assembly']['socketProviders'].get(host, {}).get('sockets', [])
        for index, socket in enumerate(sockets):
            if socket['socketId'] == socket_id and 'modes' not in socket:
                sockets[index:index + 1] = [{**socket, 'modes': [m for m in ('sol', 'mp', 'bd') if m not in allowed]}] + [
                    {**socket, 'optionItemIds': [item for item in socket['optionItemIds'] if item in items], 'modes': [mode]}
                    for mode, items in allowed.items()]
                break
    for (host, socket_id), items in COMPATIBILITY_ADDITIONS.items():
        for socket in weapon['assembly']['socketProviders'].get(host, {}).get('sockets', []):
            if socket['socketId'] == socket_id:
                socket['optionItemIds'] += [item for item in items if item not in socket['optionItemIds']]
                for item in items:
                    if item not in weapon['parts']:
                        add_part_from_donor(weapon, item)
    weapon['legacyItemIds'] = sorted({item for provider in weapon['assembly']['socketProviders'].values()
                                      for socket in provider['sockets'] for item in socket['optionItemIds']} & LEGACY_ITEMS)
    objects = weapon['display']['objects']
    for item_id, rarity in RARITY_OVERRIDES.items():
        if item_id in objects:
            objects[item_id]['rarityId'] = rarity
    return weapon


def without_legacy(weapon):
    """A copy of a pack whose sockets no longer offer its legacy items (builder/static-worker.js mirrors this)."""
    legacy = set(weapon.get('legacyItemIds', []))
    if not legacy:
        return weapon
    providers = {host: {**provider, 'sockets': [{**s, 'optionItemIds': [i for i in s['optionItemIds'] if i not in legacy]}
                                                 for s in provider['sockets']]}
                 for host, provider in weapon['assembly']['socketProviders'].items()}
    return {**weapon, 'assembly': {**weapon['assembly'], 'socketProviders': providers}}


def synchronize(database, artifacts_root=None):
    artifacts_root = artifacts_root or ROOT / 'data'
    manifest = load('manifest.json')
    sources = load('download_provenance.json')
    for path, source in sources.items():
        if hashlib.sha256((CACHE / path).read_bytes()).hexdigest() != source['sha256']:
            raise ValueError(f'Cache hash mismatch: {path}; fetch again')
    if sources['manifest.json']['sha256'] != hashlib.sha256((CACHE / 'manifest.json').read_bytes()).hexdigest():
        raise ValueError('Manifest mismatch')
    for path, source in sources.items():
        if path in manifest['files'] and source['sha256'] != manifest['files'][path]['sha256']:
            raise ValueError(f'Manifest/file mismatch: {path}')
    modes = manifest['supportedModes']
    if set(modes) != {'sol', 'mp', 'bd'}:
        raise ValueError('Unsupported mode schema')
    now = datetime.now(timezone.utc)
    run_id = now.strftime('%Y%m%dT%H%M%S%fZ')
    snapshot = manifest['version'] + '-' + sources['manifest.json']['sha256'][:12]
    packs = {wid: assemble(spec) for wid, spec in manifest['weaponPacks'].items()}
    combat = {wid: load(spec['combat']) for wid, spec in manifest['weaponPacks'].items()}
    catalog = load('catalog/weapons.json')['objects']
    names = load('locales/zh-CN/items.json')['items']
    libraries = {mode: load(manifest['entrypoints']['library'][mode]) for mode in modes}
    for mode in modes:
        if libraries[mode]['mode'] != mode or set(libraries[mode]['weapons']) != set(packs):
            raise ValueError(f'Incomplete mode library: {mode}')
    # Compatibility tables keep the same normalized schema as the original import.
    overrides = dict(weapons={}, ammo={}, armor={})
    ammo_catalog = load('catalog/ammo.json')
    ammo_profiles = {}
    for payload in combat.values():
        ammo_profiles.update(payload.get('combat', {}).get('ammoProfiles', {}))
    ammo = norm.normalize_ammo(ammo_catalog, load('combat/defense/ammo-interactions.json'),
                               overrides, [], ammo_profiles=ammo_profiles)
    caliber = norm.ammo_type_to_caliber_map(ammo)
    ammo_types = {}
    for item_id, value in ammo_catalog['ammo'].items():
        ammo_types.setdefault(str(value.get('ammoTypeId', '')), []).append(item_id)
    mode_weapons = {}
    source_cross_checks = []
    for mode in modes:
        norm.DEFAULT_MODE = mode
        for wid, pack in packs.items():
            obj = copy.deepcopy(catalog[wid])
            # The legacy helper uses a literal sol summary, but its profile resolver
            # uses DEFAULT_MODE. Provide the selected summary without changing source.
            summary = catalog[wid]['combatSummaryByMode'][mode]
            obj['combatSummaryByMode']['sol'] = summary
            checks = []
            record = norm.normalize_weapon(wid, pack, obj, names.get(wid, wid), ammo_types,
                                           overrides, [], combat_pack=combat[wid],
                                           cross_checks=checks, ammo_type_to_caliber=caliber)
            if record is None:
                raise ValueError(f'Missing weapon summary {wid}/{mode}')
            source_cross_checks.extend(dict(mode=mode, **check) for check in checks)
            record.update(mode=mode, source='dfttk', snapshot_id=snapshot,
                          fire_schedule_rules=summary.get('fireScheduleRules'),
                          schedule_status=summary.get('scheduleStatus'),
                          trigger_delay_ms=summary.get('triggerDelayMs'),
                          raw_catalog_summary=summary,
                          raw_weapon=pack['weapon'],
                          library_stats=libraries[mode]['weapons'][wid])
            record['max_carried_ammo'] = pack['weapon']['ammunition'].get('maxCarriedAmmoByMode', {}).get(mode)
            record['combat_variant_item_ids'] = pack.get('combatVariantItemIds', {}).get(mode, [])
            # Zero armor damage (mp) must remain zero, never use truthy fallback.
            record['flesh_damage'] = summary.get('baseFleshDamage')
            record['armor_damage'] = summary.get('baseArmorDamage')
            mode_weapons[wid, mode] = record
    norm.DEFAULT_MODE = 'sol'
    parts = norm.normalize_parts(packs, names)
    profiles = norm.normalize_profiles(packs, combat)
    mechanisms = norm.normalize_mechanism_curves(packs)
    if profiles['conflicts'] or mechanisms['disagreements']:
        raise ValueError('Nonunique source profiles/curves; resolve before a global compatibility import')
    # Prove shared reconstruction matches a full pack, if downloaded for inspection.
    inspected = CACHE / manifest['weaponPacks']['18010000001']['build']
    if inspected.exists() and json.loads(inspected.read_text('utf-8')) != packs['18010000001']:
        raise ValueError('Shared-build reconstruction differs from full M4A1 build pack')
    database = database.resolve()
    if not database.exists():
        raise ValueError('Existing project database required')
    backups = artifacts_root / 'backups'
    backups.mkdir(parents=True, exist_ok=True)
    backup = backups / (database.stem + '.before-dfttk-' + run_id + '.sqlite')
    db = sqlite3.connect(database)
    with closing(sqlite3.connect(backup)) as target:
        db.backup(target)
    changes = []

    def difference(entity, entity_id, old, new, url, mode='sol', path=''):
        if isinstance(old, dict) and isinstance(new, dict):
            for key in sorted(set(old) | set(new)):
                field = path + '/' + key
                if key not in old:
                    changes.append((entity, entity_id, mode, field, 'added', None, encode(new[key]), 'dfttk', url))
                elif key not in new:
                    changes.append((entity, entity_id, mode, field, 'removed', encode(old[key]), None, 'dfttk', url))
                else:
                    difference(entity, entity_id, old[key], new[key], url, mode, field)
        elif old != new:
            changes.append((entity, entity_id, mode, path, 'changed', encode(old), encode(new), 'dfttk', url))

    try:
        # executescript commits before running. All data updates below share one transaction.
        db.executescript(SCHEMA)
        db.execute('BEGIN IMMEDIATE')
        db.execute('INSERT OR REPLACE INTO dfttk_snapshots VALUES (?,?,?,?,?,?)',
                   (snapshot, now.isoformat(), manifest['dataVersion'], sources['manifest.json']['sha256'],
                    manifest.get('gameBuildVersion'), encode(dict(manifest=manifest, sources=sources))))
        for path, source in sources.items():
            db.execute('INSERT OR REPLACE INTO dfttk_raw_files VALUES (?,?,?,?,?)',
                       (snapshot, path, source['url'], source['sha256'], (CACHE / path).read_text('utf-8')))
        for (wid, mode), record in mode_weapons.items():
            attrs = record['panel_attributes']
            previous = db.execute('SELECT record_json FROM weapon_mode_stats WHERE weapon_id=? AND mode=?', (wid, mode)).fetchone()
            if previous:
                difference('weapon_mode_stats', wid, json.loads(previous[0]), record,
                           sources[manifest['entrypoints']['library'][mode]]['url'], mode)
            db.execute('INSERT OR REPLACE INTO weapon_mode_stats VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (wid, mode, snapshot, record['name'], record['rpm'], record['muzzle_velocity_mps'],
                 record['flesh_damage'], record['armor_damage'], record['clip_capacity'], record['max_carried_ammo'],
                 record['panel_attributes'].get('effective_range'), attrs.get('recoil_control'), attrs.get('handling'),
                 attrs.get('stability'), attrs.get('waist_accuracy'), encode(record),
                 encode(libraries[mode]['weapons'][wid])))
        # Explicit columns avoid silently assuming a later migration's column order.
        for wid, mode in mode_weapons:
            record = mode_weapons[wid, mode]
            if mode != 'sol':
                continue
            for profile_key, old_json in db.execute('SELECT profile_key,record_json FROM weapons WHERE weapon_id=?', (wid,)).fetchall():
                old = json.loads(old_json)
                new = {**old, **record}
                difference('weapons', profile_key, old, new, sources[manifest['weaponPacks'][wid]['sharedBuild']['core']]['url'])
                attrs = new['panel_attributes']
                db.execute('UPDATE weapons SET name=?,category=?,caliber=?,rpm=?,muzzle_velocity_mps=?,flesh_damage=?,armor_damage=?,clip_capacity=?,effective_range_m=?,recoil_control=?,stability=?,handling=?,hip_fire_accuracy=?,source_path=?,record_json=? WHERE profile_key=?',
                    (new['name'], new['category'], new['caliber'], new['rpm'], new['muzzle_velocity_mps'], new['flesh_damage'],
                     new['armor_damage'], new['clip_capacity'], attrs.get('effective_range'), attrs.get('recoil_control'),
                     attrs.get('stability'), attrs.get('handling'), attrs.get('waist_accuracy'),
                     sources[manifest['weaponPacks'][wid]['sharedBuild']['core']]['url'], encode(new), profile_key))
        for item_id, part in parts.items():
            url = sources['locales/zh-CN/items.json']['url']
            old = db.execute('SELECT record_json FROM parts WHERE item_id=?', (item_id,)).fetchone()
            if old:
                difference('parts', item_id, json.loads(old[0]), part, url)
            db.execute('INSERT OR REPLACE INTO parts VALUES (?,?,?,?,?,?)',
                       (item_id, part['name'], part['slot'], int(part['selectable']), url, encode(part)))
            db.execute('DELETE FROM part_effects WHERE item_id=?', (item_id,))
            db.execute('DELETE FROM part_tune_functions WHERE item_id=?', (item_id,))
            db.execute('DELETE FROM part_tunes WHERE item_id=?', (item_id,))
            for ordinal, effect in enumerate(part['effects']):
                db.execute('INSERT INTO part_effects VALUES (?,?,?,?,?,?,?,?)',
                    (item_id, ordinal, effect.get('target'), effect.get('operation'), effect.get('modifier'),
                     effect.get('scope'), effect.get('value'), effect.get('value_ref')))
            for tune in part['tunes']:
                db.execute('INSERT INTO part_tunes VALUES (?,?,?,?,?,?,?,?)',
                    (item_id, tune['tune_id'], tune.get('dimension'), tune.get('unit'), tune.get('min_value'),
                     tune.get('max_value'), tune.get('step'), tune.get('default_value')))
                for ordinal, function in enumerate(tune.get('functions', [])):
                    db.execute('INSERT INTO part_tune_functions VALUES (?,?,?,?,?,?)',
                        (item_id, tune['tune_id'], ordinal, function.get('target'), function.get('modifier'), encode(function.get('curve'))))
        for mode, library in libraries.items():
            for item_id, part in library['parts'].items():
                previous = db.execute('SELECT record_json FROM part_mode_stats WHERE item_id=? AND mode=?', (item_id, mode)).fetchone()
                if previous:
                    difference('part_mode_stats', item_id, json.loads(previous[0]), part, sources[manifest['entrypoints']['library'][mode]]['url'], mode)
                db.execute('INSERT OR REPLACE INTO part_mode_stats VALUES (?,?,?,?)', (item_id, mode, snapshot, encode(part)))
        for wid, pack in packs.items():
            for item_id, effects in pack['effectsByItemId'].items():
                for mode in modes:
                    db.execute('INSERT OR REPLACE INTO dfttk_part_effects VALUES (?,?,?,?,?)',
                               (wid, item_id, mode, snapshot, encode(effects.get(mode))))
        for table, key, values in [('profiles', 'profile_id', profiles['profiles']), ('mechanism_curves', 'curve_id', mechanisms['curves'])]:
            for item_id, value in values.items():
                old = db.execute(f'SELECT record_json FROM {table} WHERE {key}=?', (item_id,)).fetchone()
                if old:
                    difference(table, item_id, json.loads(old[0]), value, sources['manifest.json']['url'], None)
                if table == 'profiles':
                    db.execute('INSERT OR REPLACE INTO profiles VALUES (?,?,?)', (item_id, value['kind'], encode(value)))
                else:
                    db.execute('INSERT OR REPLACE INTO mechanism_curves VALUES (?,?)', (item_id, encode(value)))
        # Refresh compatibility options from refreshed normalized weapon records.
        db.execute('DELETE FROM weapon_socket_options')
        for profile_key, record_json in db.execute('SELECT profile_key,record_json FROM weapons').fetchall():
            record = json.loads(record_json)
            providers = {None: record.get('sockets', [])}
            providers.update(record.get('provider_sockets', {}))
            for provider, sockets in providers.items():
                for socket in sockets:
                    for item_id in socket['options']:
                        default = record.get('default_items', {}).get(str(socket['socket_id'])) == item_id
                        db.execute('INSERT INTO weapon_socket_options VALUES (?,?,?,?,?)',
                                   (profile_key, provider, str(socket['socket_id']), item_id, int(default)))
        db.executemany('INSERT INTO dfttk_conflicts VALUES (?,?,?,?,?,?,?,?,?,?)', [(run_id, *change) for change in changes])
        for key, value in dict(dfttk_snapshot_id=snapshot, dfttk_data_version=manifest['dataVersion'],
            dfttk_source_of_truth='https://dfttk.com; conflicts resolve to dfttk per user instruction; Garena equivalence unverified',
            weapon_stat_definition='Legacy weapons/parts are sol raw-input compatibility tables. Use weapon_mode_stats and part_mode_stats for explicit modes. Library resolved values are separate from raw inputs.',
            dfttk_latest_sync_run=run_id).items():
            db.execute('INSERT OR REPLACE INTO metadata VALUES (?,?)', (key, value))
        assert db.execute('SELECT count(*) FROM weapon_mode_stats WHERE snapshot_id=?', (snapshot,)).fetchone()[0] == len(packs) * len(modes)
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('Database integrity failure')
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    directory = artifacts_root / 'dfttk_sync_logs'
    directory.mkdir(parents=True, exist_ok=True)
    fields = ['entity', 'entity_id', 'mode', 'field_path', 'change_kind', 'previous_json', 'incoming_json', 'resolution', 'source_url']
    log = directory / (run_id + '.jsonl')
    log.write_text(''.join(encode(dict(zip(fields, change))) + '\n' for change in changes), encoding='utf-8')
    summary = dict(run_id=run_id, snapshot_id=snapshot, data_version=manifest['dataVersion'], backup=str(backup),
        database=str(database), weapon_mode_rows=len(mode_weapons), library_part_rows=sum(len(l['parts']) for l in libraries.values()),
        raw_sources=len(sources), changes=dict(Counter(change[4] for change in changes)),
        source_cross_checks=source_cross_checks, profiles=len(profiles['profiles']), curves=len(mechanisms['curves']),
        counts_by_entity=dict(Counter(change[0] for change in changes)), log=str(log))
    (directory / (run_id + '.summary.json')).write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=True, indent=2))
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, default=ROOT / 'delta_force_weapons.sqlite')
    synchronize(parser.parse_args().database)
