"""Build data/deltaforceapi_map.json: DeltaForceAPI ids -> catalog ids, for build-code import and live prices.

  python tools/build_deltaforceapi_map.py [--allow-slot-changes]

Needs DF_API_KEY (see .claude/skills/deltaforce-api). Rerun after a game update or an item_map.json rebuild.
Takes about 2 minutes. It refuses to write when a slot of the last map resolves differently; check the printed slots, then
pass --allow-slot-changes. Also writes each item's slot types to GUESTS for tools/audit_slot_legality.py.
Output:
  items:   {apiItemId: catalogId} for every catalog weapon and part
  priced:  the auctionable ones minus NOT_PRICED: what the Worker prices daily (Garena Operations auction)
  sockets: {catalogHostId: {apiSocketId: catalogSocketNumber}}
  socketsAny: {apiSocketId: catalogSocketNumber}, the usual number, for hosts that are internal parts
  builtInSockets: {catalogHostId: [catalogSocketNumber]} that hold only built-in parts, so any unknown part there is one
  tunes:   {catalogPartId: {apiTuneId: catalogTuneId}}
  internal: {apiItemId: catalogId or null} for the internal parts a weapon bundles ("... Void" and quality 0 items, and unmapped parts that a client coupling
            rule mounts, such as the handguard of a barrel combo); build import passes through them
"""
import json
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / '.claude/skills/deltaforce-api/scripts'))
import builder_server  # noqa: E402
import client_packs  # noqa: E402
import dfapi  # noqa: E402

OUT = ROOT / 'data/deltaforceapi_map.json'
GUESTS = ROOT / '.scratch/slot-legality/guests.json'
# Seasonal items the API still marks auctionable after they left the game (user-confirmed 2026-12-15). Items the
# API marks not auctionable (AWM M-Lok Kit, Warfare ammo, Compound Bow) are skipped by that flag instead.
NOT_PRICED = {
    **dict.fromkeys(['13020000595', '13020000590', '13020000603', '13120000381', '13120000380', '13050000427'],
                    'HVK kit, unavailable since the 2026-12 update'),
    '13120000379': 'SVCH seasonal magazine, unavailable since the 2026-12 update',
}
# Rails and patches accept the same parts, so contents can't tell them apart; their names can.
SIDES = {'Upper Rail': 17, 'Lower Rail': 18, 'Left Rail': 19, 'Right Rail': 20,
         'Upper Patch': 32, 'Lower Patch': 33, 'Left Patch': 34, 'Right Patch': 35}

# Slot types that hold only built-in parts, so no shared part can pair them. Read off the 9 guns that have them (2026-12-31).
BUILT_IN_SLOTS = {
    '019f7881-8a54-72a1-92f6-62ed7dba82d6': 21,  # Mount: AUG, VSS, Desert Eagle
    '019f7881-8a54-7393-99e3-01fc2950916b': 65,  # Handguard: ASh-12, M249
    '019f7881-8a54-79a1-896b-5d085c3dc573': 69,  # Riser Optic: MP7, PKM
    '019f7881-8a54-706f-b042-aab46db1a3ca': 72,  # Barrel: QJB201, 93R
}


def norm(text):
    return re.sub(r'[^a-z]', '', text.lower())


def match_sockets(api_sockets, catalog_sockets, guests, mapped):
    """Pair each API socket with the catalog socket sharing the most parts; ties go to SIDES, else unmapped."""
    out, taken = {}, set()
    scored = []
    for s in api_sockets:
        score = {n: len(opts & guests[s['id']]) for n, opts in catalog_sockets.items()}
        best = max(score.values(), default=0)
        tied = [n for n, v in score.items() if v == best and best > 0]
        if score.get(SIDES.get(s['name']), 0) > 0:
            tied = [SIDES[s['name']]]
        if len(tied) == 1:
            scored.append((best, s['id'], tied[0]))
    for _, sid, n in sorted(scored, reverse=True):
        if n not in taken:
            out[sid] = n
            taken.add(n)
    # A socket whose catalog options are all internal parts (bundled handguards) shares nothing with the API's
    # guests; pair it when it is the only such socket left on this host.
    open_api = [s['id'] for s in api_sockets if s['id'] not in out]
    internal = [n for n, opts in catalog_sockets.items() if n not in taken and not opts & mapped]
    if len(open_api) == 1 and len(internal) == 1:
        out[open_api[0]] = internal[0]
    return out


def match_tunes(api_tunes, catalog_tunes):
    """Pair tunes by range; when one part has two tunes with the same range, by name, then by the stats they change."""
    out = {}
    for t in api_tunes:
        same = [k for k, c in catalog_tunes.items()
                if (c['range']['minValue'], c['range']['maxValue']) == (t['min'], t['max'])]
        if len(same) > 1:
            named = [k for k in same if norm(k.rsplit(':', 2)[-2]) == norm(t['name'])]
            # The game's name can differ from ours ("Cheek Pad Placement" is cheekRestPosition) or be shared by both.
            targets = {f['targetAttribute'] for f in t.get('functions', [])}
            same = named if len(named) == 1 else [k for k in same if {f['target'] for f in catalog_tunes[k]['functions']} == targets]
        if len(same) == 1:
            out[t['id']] = same[0]
    return out


@lru_cache(1)
def weapon_short_names():
    return {w['id']: w['name'].split()[0] for w in builder_server.catalog()['weapons']}


def client_name(item_id):
    """The client's Chinese part name, with its weapon-name placeholder filled in ('[Term#18020000010_ShortName]' is MP7)."""
    name = client_packs._json('client_frame.json')['items'].get(item_id, {}).get('name') or ''
    return re.sub(r'\[Term#(\d+)_ShortName\]', lambda m: weapon_short_names().get(m[1], m[0]), name)


def built_in_sockets(mapped):
    """Sockets whose options are all built in: none is mapped to the API and none is selectable in the client."""
    client, options = client_packs._json('client_frame.json')['items'], defaultdict(lambda: defaultdict(set))
    for weapon in builder_server.catalog()['weapons']:
        for host, provider in builder_server.pack(weapon['id'])['assembly']['socketProviders'].items():
            for s in provider['sockets']:
                options[host][s['socketId']].update(s['optionItemIds'])
    found = {host: sorted(n for n, opts in by_socket.items()
                          if opts and not any(i in mapped or client.get(i, {}).get('selectable', True) for i in opts))
             for host, by_socket in options.items()}
    return {host: numbers for host, numbers in found.items() if numbers}


def resolve(amap, host, sid):
    """The catalog socket build import uses (builder/build-code.js)."""
    return amap['sockets'].get(host, {}).get(sid, amap['socketsAny'].get(sid))


def changed_slots(old, new):
    return [(host, sid, resolve(old, host, sid), resolve(new, host, sid)) for host, m in old['sockets'].items()
            for sid in m if resolve(old, host, sid) != resolve(new, host, sid)]


def fetch_details(method_of, ids):
    details = {}
    with ThreadPoolExecutor(8) as pool:
        bodies = pool.map(lambda aid: dfapi.call(method_of[aid], {'id': aid, 'gameMode': 'GAME_MODE_OPERATIONS'}), ids)
        for aid, body in zip(ids, bodies):
            details[aid] = body
            if len(details) % 100 == 0:
                print(f'  {len(details)} of {len(ids)} items', flush=True)
    return details


def main():
    # Start from the ids already known: the API stops listing some internal parts that older codes still hold.
    old = json.loads(OUT.read_text('utf-8'))
    internal, auctionable, method_of = dict(old['internal']), set(), {}
    item_map = json.loads((ROOT / '.claude/skills/deltaforce-api/reference/item_map.json').read_text('utf-8'))
    items = {e['api'][0]['id']: cid for group in item_map.values() for cid, e in group.items()}
    print('Listing items...', flush=True)
    with ThreadPoolExecutor(3) as pool:
        weapons, parts, chinese = pool.map(
            lambda q: dfapi.call_all('ListItems', {'filter': f'type = "{q[0]}"', 'language': q[1]})['items'],
            [('ITEM_TYPE_WEAPON', 'LANGUAGE_EN'), ('ITEM_TYPE_WEAPON_PART', 'LANGUAGE_EN'),
             ('ITEM_TYPE_WEAPON_PART', 'LANGUAGE_ZH_HANS')])
    for kind, listing in (('ITEM_TYPE_WEAPON', weapons), ('ITEM_TYPE_WEAPON_PART', parts)):
        for it in listing:
            method_of[it['id']] = 'GetItemWeapon' if kind == 'ITEM_TYPE_WEAPON' else 'GetItemWeaponPart'
            if it.get('auctionable'):
                auctionable.add(it['id'])
            # Quality 0 marks built-in parts: no selectable part has it.
            if re.search(r'\bVoid\b', it['name']) or kind == 'ITEM_TYPE_WEAPON_PART' and not it.get('quality') and it['id'] not in items:
                internal.setdefault(it['id'], None)
    api_of = {cid: aid for aid, cid in items.items()}
    # Only the per-item methods return sockets and tunes (ListItems stopped by 2026-12-22).
    api_items = fetch_details(method_of, [aid for aid in items if aid in method_of])

    guests = defaultdict(set)
    for aid, body in api_items.items():
        for s in body.get('socketGuests', []):
            if aid in items:
                guests[s['id'] if isinstance(s, dict) else s].add(items[aid])

    sockets_by_host, tunes_by_part, bundled = defaultdict(dict), defaultdict(dict), set()
    for weapon in builder_server.catalog()['weapons']:
        pack = builder_server.pack(weapon['id'])
        bundled |= {r['mountedItemId'] for c in pack['assembly']['coupling'].values() for r in c['rules']}
        for host, provider in pack['assembly']['socketProviders'].items():
            for s in provider['sockets']:
                sockets_by_host[host].setdefault(s['socketId'], set()).update(s['optionItemIds'])
        for pid, part in pack['parts'].items():
            for tid in part.get('tuneIds') or []:
                tunes_by_part[pid][tid] = pack['tunes'][tid]

    sockets, tunes, problems = {}, {}, []
    mapped = set(items.values())
    # The client names internal parts in Chinese only, so match them on the API's Chinese names.
    bundled_names = {client_name(i): i for i in sorted(bundled - mapped) if client_name(i)}
    internal |= {i['id']: bundled_names[i['name']] for i in chinese if i['name'] in bundled_names and i['id'] not in items}
    for host, cat_sockets in sorted(sockets_by_host.items()):
        api_sockets = api_items.get(api_of.get(host), {}).get('socketHosts', [])
        sockets[host] = match_sockets(api_sockets, cat_sockets, guests, mapped)
        problems += [f'socket {host} {s["name"]}' for s in api_sockets if s['id'] not in sockets[host]]
    # Parts with no catalog id (internal parts) still carry attachments: place those by the API socket's usual number.
    votes = defaultdict(Counter)
    for host_map in sockets.values():
        for sid, n in host_map.items():
            votes[sid][n] += 1
    sockets_any = BUILT_IN_SLOTS | {sid: c.most_common(1)[0][0] for sid, c in votes.items()}
    # A slot only a bundled part has gets no vote (the rear grip of the PKM's bullpup handguard): ask for that part.
    lone = {aid: cid for aid, cid in internal.items()
            if any(opts & mapped and number not in sockets_any.values() for number, opts in sockets_by_host.get(cid, {}).items())}
    for aid, body in fetch_details(dict.fromkeys(lone, 'GetItemWeaponPart'), list(lone)).items():
        for sid, number in match_sockets(body.get('socketHosts', []), sockets_by_host[lone[aid]], guests, mapped).items():
            sockets_any.setdefault(sid, number)
    for pid, cat_tunes in sorted(tunes_by_part.items()):
        api_tunes = api_items.get(api_of.get(pid), {}).get('tunes', [])
        tunes[pid] = match_tunes(api_tunes, cat_tunes)
        problems += [f'tune {pid} {t["name"]}' for t in api_tunes if t['id'] not in tunes[pid]]

    if not any(sockets.values()) or not any(tunes.values()):
        sys.exit('DeltaForceAPI returned no sockets or tunes; the map was not written.')
    new = {'items': items, 'priced': {a: c for a, c in items.items() if a in auctionable and c not in NOT_PRICED}, 'sockets': sockets, 'socketsAny': sockets_any, 'tunes': tunes,
           'internal': internal, 'builtInSockets': built_in_sockets(mapped)}
    moved = changed_slots(old, new)
    if moved and '--allow-slot-changes' not in sys.argv[1:]:
        sys.exit(f'{len(moved)} slots resolve differently (host, API slot, old, new); the map was not written. Check them, '
                 f'then pass --allow-slot-changes: {moved[:20]}')
    OUT.write_text(json.dumps(new, separators=(',', ':'), sort_keys=True) + '\n', 'utf-8', newline='\n')
    GUESTS.parent.mkdir(parents=True, exist_ok=True)
    GUESTS.write_text(json.dumps({aid: [s['id'] for s in body.get('socketGuests', [])] for aid, body in api_items.items()}), 'utf-8')
    print(f'{OUT.relative_to(ROOT)}: {len(items)} items, {sum(map(len, sockets.values()))} sockets, '
          f'{sum(map(len, tunes.values()))} tunes; {len(problems)} unmapped')
    for p in problems[:40]:
        print('  unmapped', p)


if __name__ == '__main__':
    main()
