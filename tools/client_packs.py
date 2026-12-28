"""Weapon packs from the game client: `build_pack(weapon_id)`, the calculator's and solver's input for one weapon.

Reads data/client_frame.json (tools/import_client_frame.py), data/client_gunsmith.json (sockets), data/client_part_effects.json
(effects), data/client_rows.json (profiles), data/client_rails.json (rail notches, firing schedules), data/client_weapons.json, and data/pack_extras.json, the hand-kept facts
the client tables do not hold.
"""
import copy
import functools
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'  # tools/compare_client_release.py points it at an older copy
OUT = DATA / 'client_frame.json'
MODES = ('sol', 'mp', 'bd')
PUMP = '-pump'  # a weapon's pump mode is its own entry: '<weapon id>-pump'
FIRE_MODES = ('Single', 'Auto', 'Burst')  # the order packs list them in
RARITY = {1: '白', 2: '绿', 3: '蓝', 4: '紫', 5: '橙', 6: '红'}
WEAPON_CATEGORIES = {'1801': 'assaultRifle', '1802': 'submachineGun', '1803': 'shotgun', '1804': 'lightMachineGun',
                     '1805': 'marksmanRifle', '1806': 'sniperRifle', '1807': 'pistol', '1815': 'specialWeapon'}
# A part's slot by the client's id prefix; `categories` in the extras holds the exceptions.
CATEGORIES = {'1302': 'barrel', '1303': 'rearGrip', '1304': 'stock', '1305': 'handguard', '1311': 'scope', '1312': 'magazine',
              '1313': 'muzzle', '1314': 'foregrip', '1321': 'scope', '1324': 'stock', '1325': 'trigger', '1329': 'stock',
              '1333': 'rearGrip'}
IMAGE = 'https://playerhub.df.qq.com/playerhub/60004/object/%s.png'
# Profile kind -> (pack section, table)
TABLES = {'hipRecoil': ('handling', 'recoilProfiles'), 'adsRecoil': ('handling', 'recoilProfiles'),
          'hipSpread': ('handling', 'spreadProfiles'), 'adsSpread': ('handling', 'spreadProfiles'),
          'aiming': ('handling', 'aimingProfiles'), 'movement': ('handling', 'movementProfiles'),
          'bullet': ('combat', 'bulletProfiles'), 'damage': ('combat', 'damageProfiles')}

# Client target names the calculator spells differently.
# `CameraSwayBeHitScale` is the only key of the client's `BehitGunSway` group (WeaponDisplay/PartsFunctionGroupDataTable),
# so its direct part ops modify the same attribute as the Stability curve's: one target folds them as the game does.
TARGET_ALIASES = {'SprintToFireSpeed': 'GSprintToFireTime', 'CameraSwayBeHitScale': 'BehitGunSway'}
# The numeric effects the model takes from a part. The rest are animation, IK, view, reload and fire-mode rules
# (docs/mechanics/game_client_weapon_mechanics.md); tools/import_client_rails.py reads the fire-mode ones.
MODELED_TARGETS = {
    *(f'{group}.{stat}' for group in ('DisplayAttrValues', 'WeaponMainAttribute.MainAttrValues') for stat in range(2, 7)),
    'BehitGunSway', 'CBowId.ChargeDuration', 'ChamberTime', 'ChangeClipTime', 'ChangeClipTimewhenEmpty',
    'DamagePointId.HeadDamageRate', 'FireCD', 'FireDelayTime', 'FireInterval', 'FireRateMode', 'GAiming_ADSTime',
    'GBullet_OnlyRange', 'GGunkickH', 'GGunkickRandom', 'GGunkickSpring', 'GGunkickV', 'GMagCapacity',
    'GMovement_ADSSpeed', 'GRange_OnlySpeed', 'GRateOfFire', 'GRecoil_H', 'GRecoil_HShake', 'GRecoil_H_singleorburst',
    'GRecoil_V', 'GRecoil_VShake', 'GRecoil_V_singleorburst', 'GReload_Time', 'GSpread_ADS', 'GSprintToFireTime',
    'GunSwayBeHitscale', 'MaxCarriedAmmoCount', 'MaxValidBulletNumPershot', 'ProjectileNumPerShot', 'ShotDistance',
    'SuperSprintToFireSpeed', 'WeaponAmmoCost', 'WeaponAppearanceTable.HoldBreathId.CrouchBreathFactor',
    'WeaponAppearanceTable.HoldBreathId.ProneBreathFactor', 'WeaponAppearanceTable.HoldBreathId.StandBreathFactor',
    'WeaponAppearanceTable.ScopeZoomRateScale',
}
# Seasonal parts gone from the game that the client tables still list (user-checked in game 2026-12-15). Packs keep them and
# list them in `legacyItemIds`; requests leave them out unless they ask for legacy attachments (`without_legacy`).
LEGACY_ITEMS = {
    '13020000595', '13020000590', '13020000603', '13120000381', '13120000380', '13050000427',  # HVK kits
    '13120000379',  # SVCH seasonal magazine
}
WARFARE_SOCKETS = {73}  # special ammunition: Operations and Detonation have none
# Sockets whose options narrow in some modes, as published: (host item, socket number) -> {mode: the only parts allowed}.
MODE_RESTRICTIONS = {
    ('13050000424', 8): {'bd': {  # AN-94 default barrel foregrip, published Detonation list
        '13140000021', '13140000023', '13140000025', '13140000026', '13140000029', '13140000032',
        '13140000033', '13140000035', '13140000037', '13140000038', '13140000040', '13140000043'}},
}


@functools.cache
def _json(name):
    return json.loads((DATA / name).read_text('utf-8'))


def extras():
    return _json('pack_extras.json')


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


def without_legacy(weapon):
    """A copy of a pack whose sockets no longer offer its legacy items (builder/static-worker.js mirrors this)."""
    legacy = set(weapon.get('legacyItemIds', []))
    if not legacy:
        return weapon
    providers = {host: {**provider, 'sockets': [{**s, 'optionItemIds': [i for i in s['optionItemIds'] if i not in legacy]}
                                                 for s in provider['sockets']]}
                 for host, provider in weapon['assembly']['socketProviders'].items()}
    return {**weapon, 'assembly': {**weapon['assembly'], 'socketProviders': providers}}


def sockets_of(host):
    """A part's client sockets. The extras' `socketHosts` name the hidden part whose sockets a part offers instead of
    forcing that part in (the M250 Monolith's void barrel, which has no stats)."""
    return _json('client_gunsmith.json')['sockets'].get(extras()['socketHosts'].get(host, host), {})


def weapons():
    """The playable weapons: the client's Detonation armory lists every one."""
    return sorted(_json('client_gunsmith.json')['shop']['weapons'])


def reachable(weapon_id):
    """The weapon and every part its client sockets and coupling rules can mount."""
    client, skipped = _json('client_gunsmith.json'), extras()['excluded']
    seen, queue = {weapon_id: None}, [weapon_id]
    while queue:
        host = queue.pop(0)
        options = [i for items in sockets_of(host).values() for i in items]
        for item in options + [r['mountedItemId'] for r in client['coupling'].get(host, [])]:
            if item not in seen and item not in skipped:
                seen[item] = None
                queue.append(item)
    return list(seen)


def version():
    return 'client ' + _json('client_frame.json')['source']['client']


def tuning_id(item, tune, index):
    kind = tune['kind'] or f'tune{index + 1}'
    return f'authoring:part:{item}:tune:{kind}:{index}'


def availability(tune, positions):
    """The slider's positions. A continuous slider reads its range; a Discrete one snaps to the notches of the rail it is
    mounted on (`positions`: {"<slot>:<host>": [first, step, count]}, tools/import_client_rails.py), and is off elsewhere."""
    r = tune['range']
    if tune['sliderType'] == 'Continue':
        return {'default': {'enabled': True, 'positions': 0, 'notch': 0, 'min': r['minValue'], 'max': r['maxValue'],
                            'step': r['step'], 'dflt': r['defaultValue']}}
    return {'default': {'enabled': False, 'positions': 0, 'notch': 0, 'min': r['minValue'], 'max': r['maxValue'], 'step': 0,
                        'dflt': r['defaultValue']},
            'contexts': {mount: {'enabled': True, 'positions': count, 'notch': step, 'min': first, 'max': first + step * (count - 1),
                                 'step': step, 'dflt': r['defaultValue']} for mount, (first, step, count) in positions.items()}}


def display(item, entry):
    extra, prefix = extras(), item[:4]
    weapon = prefix in WEAPON_CATEGORIES
    selectable = extra['selectable'].get(item, entry.get('selectable', False) or weapon)
    out = {'objectType': 'weapon' if weapon else 'part', 'categoryId': extra['categories'].get(item)
           or WEAPON_CATEGORIES.get(prefix) or CATEGORIES.get(prefix, 'functional'), 'playerSelectable': selectable}
    if selectable:
        out['imagePath'] = extra['images'].get(item, IMAGE % item)
        if out['imagePath'] is None:
            del out['imagePath']
        if not weapon and (rarity := RARITY.get(entry.get('quality'))):
            out['rarityId'] = rarity
        if item in extra['disabled']:
            out['selectionDisabledReason'] = extra['disabled'][item]
    return out


def special_fire(weapon_id, parts, modes):
    """Ordinary Single/Auto schedules need nothing; tools/import_client_rails.py derives the rest.
    A burst weapon's schedule is modeled unless it also fires Auto."""
    extra = copy.deepcopy(_json('client_rails.json')['specialFire'].get(weapon_id, {}))
    status = 'ordinary' if 'Burst' not in modes else 'modeOnly' if 'Auto' in modes else 'modeled'
    return {'weaponProfile': {'supportedModes': modes, 'scheduleStatus': status, **extra.get('weaponProfile', {})},
            'itemOverrides': {i: o for i, o in extra.get('itemOverrides', {}).items() if i in parts},
            'explicitlyUnmodeled': extra.get('explicitlyUnmodeled', {'weapon': None, 'items': {}})}


def assembly(weapon_id, parts):
    """Every part's client sockets, the weapon's coupling rules and each part's extra occupancy. A rule whose condition
    parts the weapon cannot mount never applies and is left out."""
    client = _json('client_gunsmith.json')
    providers = {}
    for host in parts:
        sockets = []
        for socket, listed in sockets_of(host).items():
            options = [i for i in listed if i in parts]
            if not options:
                continue
            allowed = MODE_RESTRICTIONS.get((host, int(socket)))
            entry = {'socketId': int(socket), 'optionItemIds': options}
            if int(socket) in WARFARE_SOCKETS:
                sockets.append({**entry, 'modes': ['mp']})
            elif allowed:
                sockets.append({**entry, 'modes': [m for m in MODES if m not in allowed]})
                sockets += [{**entry, 'optionItemIds': [i for i in options if i in items], 'modes': [m]} for m, items in allowed.items()]
            else:
                sockets.append(entry)
        if sockets:
            providers[host] = {'sockets': sockets}
    rules = [copy.deepcopy(r) for r in client['coupling'].get(weapon_id, [])
             if all(i in parts for i in [r['mountedItemId'], *r['condition'].get('itemIds', [])])]
    return {'socketProviders': providers, 'coupling': {weapon_id: {'rules': rules}},
            'extraOccupancy': {i: {'occupiedSocketIds': client['extraOccupancy'][i]} for i in parts if i in client['extraOccupancy']}}


def pump_entries():
    """{entry id: weapon id} of the pump modes scored as weapons of their own (FS-12)."""
    return {entry: entry.removesuffix(PUMP) for entry in _json('client_rows.json')['swaps'] if entry.endswith(PUMP)}


def entries():
    """Everything the Workshop offers: the weapons and their pump modes."""
    return weapons() + sorted(pump_entries())


def pump_pack(entry_id):
    """The weapon's pack with its pump mode's rows and timing (the client's TacticalEffective swaps) as its own.
    `weaponId` stays the item's, so sockets, prices and limits need nothing; `entryId` names the entry."""
    weapon_id = pump_entries()[entry_id]
    pack, rows, kick = build_pack(weapon_id), _json('client_rows.json'), _json('client_firing_anim.json')
    pack['entryId'] = entry_id
    ref, seen = f'authoring:weapon:{weapon_id}:', {}
    tables = [pack[section][table] for section, table in TABLES.values()]
    for mode, swaps in rows['swaps'][entry_id].items():
        for _, pid in swaps:
            kind = pid.split(':')[-1]
            row = next(r[pid] for r in rows['profiles'].values() if pid in r)
            # The row in force in this mode: the weapon's own swap for it, its per-mode row, or the row all modes share.
            own = (f'authoring:part:{weapon_id}:{mode}:{kind}', f'{ref}{mode}:{kind}', ref + kind)
            place, table = next((p, t) for p in own for t in tables if p in t)
            if seen.setdefault(place, row) != row:
                raise ValueError(f'{entry_id}: modes disagree on {place}')
            table[place] = copy.deepcopy(row)
        damage = pack['combat']['damageProfiles'][f'{ref}{mode}:damage']
        pack['damageByMode'][mode].update(flesh=damage['baseDamage'], armor=damage['baseArmorDamage'])

    timing = {tuple(sorted((t, v) for _, t, _, v, scope in ops
                           if scope == 'TacticalEffective' and t in ('FireInterval', 'FireCD', 'ChamberTime')))
              for ops in _json('client_part_effects.json')['items'][weapon_id].values()}
    kicks = set(kick['swaps'][entry_id].values())
    if len(timing) != 1 or len(kicks) != 1:
        raise ValueError(f'{entry_id}: modes disagree on timing or kick')
    timing, control = dict(timing.pop()), pack['weapon']['fireControl']
    # The interval already holds the pump, as on the M870 (71 rpm for the FS-12; user decision 2026-12-26).
    control['fireIntervalSeconds'] = control['sdkTiming']['fireInterval'] = timing['FireInterval']
    control['sdkTiming'].update(fireCd=timing['FireCD'], chamberTime=timing['ChamberTime'])
    control['supportedModes'] = ['Single']
    pack['combat']['specialFire'].update(weaponProfile={'supportedModes': ['Single'], 'scheduleStatus': 'ordinary'},
                                         explicitlyUnmodeled={'weapon': None, 'items': {}})
    pack['firingKickProfile'] = copy.deepcopy(kick['rows'][str(kicks.pop())])
    for mode, ops in pack['effectsByItemId'][weapon_id].items():
        pack['effectsByItemId'][weapon_id][mode] = [op for op in ops if op['scope'] != 'TacticalEffective']
    return pack


def build_pack(weapon_id):
    if weapon_id.endswith(PUMP):
        return pump_pack(weapon_id)
    data, extra = _json('client_frame.json'), extras()
    numeric, rows = _json('client_part_effects.json'), _json('client_rows.json')
    fields = _json('client_weapons.json')['weapons'][weapon_id]
    own, items = data['weapons'][weapon_id], reachable(weapon_id)
    ref, rails = f'authoring:weapon:{weapon_id}:', _json('client_rails.json')
    notches = {tuning: group['positions'] for group in rails['rails'][weapon_id] for tuning in group['tunings']}

    parts, effects, tunes, curves, objects, names = {}, {}, {}, {}, {}, {}
    pack = {'schemaVersion': 3, 'weaponId': weapon_id, 'kind': 'weaponBuildRuntimePack', 'parts': parts,
            'effectsByItemId': effects, 'tunes': tunes, 'curves': curves,
            'combat': {'bulletProfiles': {}, 'damageProfiles': {}, 'specialFire': None},
            'handling': {t: {} for t in ('aimingProfiles', 'spreadProfiles', 'recoilProfiles', 'movementProfiles')},
            'display': {'objects': objects, 'strings': names}}

    def profile(profile_id):
        section, table = TABLES[profile_id.split(':')[-1]]
        family = next(f for f, r in rows['profiles'].items() if profile_id in r)
        row = pack[section][table][profile_id] = copy.deepcopy(rows['profiles'][family][profile_id])
        if family == 'recoil':
            fold_random_drift(row)
        return row

    for item in items:
        entry = data['items'].get(item, {})
        parts[item] = {'effectSetIds': dict.fromkeys(MODES), 'tuneIds': []}
        if item in rails['boundAmmo']:
            parts[item]['boundAmmoByMode'] = copy.deepcopy(rails['boundAmmo'][item])
        swaps = rows['swaps'].get(item, {})
        effects[item] = {mode: [dict(operation='StaticAttributeReplace', target=target, modifier='Initial', value=pid, scope='NONE')
                                for target, pid in swaps.get(mode, [])] +
                               [dict(operation=o, target=TARGET_ALIASES.get(t, t), modifier=m, value=v, scope=s)
                                for o, t, m, v, s in numeric['items'].get(item, {}).get(mode, [])
                                if TARGET_ALIASES.get(t, t) in MODELED_TARGETS]
                         for mode in MODES}
        for mode in MODES:
            for _, pid in swaps.get(mode, []):
                profile(pid)
        for index, tune_id in enumerate(entry.get('tunes', [])):
            tune = data['tunes'][str(tune_id)]
            tuning = tuning_id(item, tune, index)
            parts[item]['tuneIds'].append(tuning)
            tunes[tuning] = {**{k: copy.deepcopy(tune[k]) for k in ('sliderType', 'meshType', 'range', 'labels')}, 'functions': [],
                             'availability': availability(tune, notches.get(f'{item}:{index}', {}))}
            if item in extra.get('untunable', ()):  # the game offers no calibration for it, whatever its TuneIds say
                tunes[tuning]['availability']['default']['enabled'] = False
            for n, function in enumerate(tune['functions']):
                curve = f'{tuning}:curve:{n}'
                curves[curve] = {'points': copy.deepcopy(function['points'])}
                tunes[tuning]['functions'].append({'target': function['target'], 'curveId': curve, 'modifier': function['modifier']})
        objects[item] = display(item, entry)
        names[item] = (entry.get('name') if objects[item]['playerSelectable'] else None) or f'内部配件 {item}'

    own_rules = {**data['rules']['0'], **data['rules'].get(weapon_id, {})}
    pack['attributeRules'] = {'defaults': copy.deepcopy(own_rules), 'weaponOverrides': {}}
    for rule in own_rules.values():
        for mapping in rule['curveMappings']:
            for curve in mapping['curveIds'].values():
                curves[curve] = copy.deepcopy(data['curves'][curve])

    weapon = pack['weapon'] = {'schemaVersion': 3, 'kind': 'weapon', 'weaponId': weapon_id, 'references': {
        **{f'{name}ProfileId': ref + kind for name, kind in (('waistSpread', 'hipSpread'), ('waistRecoil', 'hipRecoil'), ('aiming', 'aiming'),
                                                             ('weaponBehavior', 'behavior'), ('firingKick', 'firingKick'))},
        'chargeProfileId': ref + 'charge' if weapon_id in extra['charge'] else None, 'weaponEffectSetIds': {m: [] for m in MODES},
        'modes': {m: {f'{name}ProfileId': f'{ref}{m}:{name}' for name in ('bullet', 'movement', 'attacker')} for m in MODES}}}
    for dotted, value in fields.items():
        *head, last = dotted.split('.')
        at = weapon
        for key in head:
            at = at.setdefault(key, {})
        at[last] = copy.deepcopy(value)
    own_rows = {kind: profile(ref + kind) for kind in ('hipSpread', 'adsSpread', 'hipRecoil', 'adsRecoil', 'aiming')}
    pack['cameraShakeProfile'] = {'ads': copy.deepcopy(own_rows['adsRecoil']['cameraShake']),
                                  'hip': copy.deepcopy(own_rows['hipRecoil']['cameraShake'])}
    # Base damage per shot (per pellet) and pellet count, per mode: the calculator reports none, so packs carry it.
    pack['damageByMode'] = {}
    for mode in MODES:
        profile(f'{ref}{mode}:bullet')
        profile(f'{ref}{mode}:movement')
        damage = profile(f'{ref}{mode}:damage')
        pack['damageByMode'][mode] = {'flesh': damage['baseDamage'], 'armor': damage['baseArmorDamage'],
                                      'pellets': weapon['ammunition']['projectileCountByMode'][mode] or 1}
    pack['handling']['holdBreathProfiles'] = {ref + 'holdBreath': copy.deepcopy(own['holdBreath'])}
    kick = _json('client_firing_anim.json')
    if 'profile' in kick['weapons'][weapon_id]:
        pack['firingKickProfile'] = copy.deepcopy(kick['weapons'][weapon_id]['profile'])
    for item, by_mode in kick['swaps'].items():
        for mode, row in by_mode.items() if item in parts else ():
            effects[item][mode].append(dict(operation='StaticAttributeReplace', target='WeaponAppearanceTable.FiringAnimId',
                                            modifier='Initial', value=row, scope='NONE'))
            # Without a kick of its own to compare with, the weapon's kick is unmeasured, whatever a part brings
            # (M700, .357; user, 2026-12-23: revisit the .357 after an in-game check).
            if 'firingKickProfile' in pack:
                pack.setdefault('firingKickRows', {})[str(row)] = copy.deepcopy(kick['rows'][str(row)])
    pack['handling']['weaponBehaviorProfiles'] = {ref + 'behavior': {
        'holdBreathProfileId': ref + 'holdBreath', 'kickScales': dict(kick['weapons'][weapon_id]['kickScales']),
        'movementScales': dict(own['movementScales'])}}
    pack['combat']['specialFire'] = special_fire(weapon_id, parts, [m for m in FIRE_MODES if m in fields['fireControl.supportedModes']])
    if 'Burst' in pack['combat']['specialFire']['weaponProfile']['supportedModes'] and fields['fireControl.sdkTiming.burstCount'] > 1:
        weapon['fireControl']['burstCount'] = fields['fireControl.sdkTiming.burstCount']
    pack['assembly'] = assembly(weapon_id, parts)
    pack['legacyItemIds'] = sorted({item for provider in pack['assembly']['socketProviders'].values()
                                    for socket in provider['sockets'] for item in socket['optionItemIds']} & LEGACY_ITEMS)
    return pack
