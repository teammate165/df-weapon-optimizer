"""Build data/deltaforceapi_map.json: DeltaForceAPI ids -> catalog ids, for build-code import and live prices.

  python tools/build_deltaforceapi_map.py

Needs DF_API_KEY (see .claude/skills/deltaforce-api). Rerun after a game update or an item_map.json rebuild.
Output:
  items:   {apiItemId: catalogId} for every catalog weapon and part
  priced:  the auctionable ones minus NOT_PRICED: what the Worker prices daily (Garena Operations auction)
  sockets: {catalogHostId: {apiSocketId: catalogSocketNumber}}
  socketsAny: {apiSocketId: catalogSocketNumber}, the usual number, for hosts that are internal parts
  tunes:   {catalogPartId: {apiTuneId: catalogTuneId}}
  internal: API ids of "... Void" items, the internal parts a weapon bundles; build import passes through them
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / '.claude/skills/deltaforce-api/scripts'))
import builder_server  # noqa: E402
import dfapi  # noqa: E402

OUT = ROOT / 'data/deltaforceapi_map.json'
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
    """Pair tunes by range; when one part has two tunes with the same range, by name."""
    out = {}
    for t in api_tunes:
        same = [k for k, c in catalog_tunes.items()
                if (c['range']['minValue'], c['range']['maxValue']) == (t['min'], t['max'])]
        if len(same) > 1:
            same = [k for k in same if norm(k.rsplit(':', 2)[-2]) == norm(t['name'])]
        if len(same) == 1:
            out[t['id']] = same[0]
    return out


def main():
    api_items, internal, auctionable = {}, [], set()
    for kind in ('ITEM_TYPE_WEAPON', 'ITEM_TYPE_WEAPON_PART'):
        for it in dfapi.call_all('ListItems', {'filter': f'type = "{kind}"'})['items']:
            api_items[it['id']] = it.get('weapon') or it.get('weaponPart') or {}
            if it.get('auctionable'):
                auctionable.add(it['id'])
            if re.search(r'\bVoid\b', it['name']):
                internal.append(it['id'])
    item_map = json.loads((ROOT / '.claude/skills/deltaforce-api/reference/item_map.json').read_text('utf-8'))
    items = {e['api'][0]['id']: cid for group in item_map.values() for cid, e in group.items()}
    api_of = {cid: aid for aid, cid in items.items()}

    guests = defaultdict(set)
    for aid, body in api_items.items():
        for s in body.get('socketGuests', []):
            if aid in items:
                guests[s['id'] if isinstance(s, dict) else s].add(items[aid])

    sockets_by_host, tunes_by_part = defaultdict(dict), defaultdict(dict)
    for weapon in builder_server.catalog()['weapons']:
        pack = builder_server.pack(weapon['id'])
        for host, provider in pack['assembly']['socketProviders'].items():
            for s in provider['sockets']:
                sockets_by_host[host].setdefault(s['socketId'], set()).update(s['optionItemIds'])
        for pid, part in pack['parts'].items():
            for tid in part.get('tuneIds') or []:
                tunes_by_part[pid][tid] = pack['tunes'][tid]

    sockets, tunes, problems = {}, {}, []
    mapped = set(items.values())
    for host, cat_sockets in sorted(sockets_by_host.items()):
        api_sockets = api_items.get(api_of.get(host), {}).get('socketHosts', [])
        sockets[host] = match_sockets(api_sockets, cat_sockets, guests, mapped)
        problems += [f'socket {host} {s["name"]}' for s in api_sockets if s['id'] not in sockets[host]]
    # Parts with no catalog id (internal parts) still carry attachments: place those by the API socket's usual number.
    votes = defaultdict(Counter)
    for host_map in sockets.values():
        for sid, n in host_map.items():
            votes[sid][n] += 1
    sockets_any = {sid: c.most_common(1)[0][0] for sid, c in votes.items()}
    for pid, cat_tunes in sorted(tunes_by_part.items()):
        api_tunes = api_items.get(api_of.get(pid), {}).get('tunes', [])
        tunes[pid] = match_tunes(api_tunes, cat_tunes)
        problems += [f'tune {pid} {t["name"]}' for t in api_tunes if t['id'] not in tunes[pid]]

    OUT.write_text(json.dumps({'items': items, 'priced': {a: c for a, c in items.items() if a in auctionable and c not in NOT_PRICED}, 'sockets': sockets, 'socketsAny': sockets_any, 'tunes': tunes,
                                'internal': sorted(internal)}, separators=(',', ':'), sort_keys=True) + '\n',
                   'utf-8', newline='\n')
    print(f'{OUT.relative_to(ROOT)}: {len(items)} items, {sum(map(len, sockets.values()))} sockets, '
          f'{sum(map(len, tunes.values()))} tunes; {len(problems)} unmapped')
    for p in problems[:40]:
        print('  unmapped', p)


if __name__ == '__main__':
    main()
