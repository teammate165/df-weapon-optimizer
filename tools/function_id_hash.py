"""Name the parts behind each row of the client's precomputed-build table (WeaponDataModifierRuleSummaryFastTable).

  python tools/function_id_hash.py                 self-check, then a summary of the named rows (about 20 s)
  python tools/function_id_hash.py --out <file>    also write every named row as JSON

FunctionIdListHash = UE4's FCrc::Strihash_DEPRECATED over the UTF-16 text "<id>,<id>,...,<weaponId>,": one function id
per list entry (0 for an entry without a function), sorted ascending, the weapon id last. Evidence and limits:
docs/research/2027-01-02-function-id-hash.md.

Rows are named in two passes: the client's own preset builds (and OLD_FACTORY), then builds that differ from a named one by one part (any
function id the client has). A second-pass row is `confirmed` when its new id (`added`) is used by that weapon's presets or
by another named row; a lone new id could be a chance match.
"""
import argparse
import collections
import json

import numpy as np

from client_table import table

MAX_ZEROS = 20  # the longest named list has 16 zeros
# Factory builds of the table's time that no preset has any more. AKS-74: two ids (120138, 150244) that recur in five rows.
OLD_FACTORY = {18010000010: (110375, 120138, 130145, 140223, 150244)}


def _crc_table():
    out = []
    for i in range(256):
        c = i << 24
        for _ in range(8):
            c = (c << 1 & 0xffffffff) ^ (0x04C11DB7 if c >> 31 else 0)
        out.append(c)
    return np.array(out, dtype=np.uint32)


CRC = _crc_table()
FROM_TOP = np.argsort(CRC >> 24).astype(np.uint32)  # every top byte occurs once, so a step can be undone


def forward(state, text):
    state = np.atleast_1d(np.asarray(state, dtype=np.uint32))
    for byte in text.encode('utf-16le'):
        state = (state >> 8) ^ CRC[(state ^ byte) & 255]
    return state


def backward(state, text):
    state = np.atleast_1d(np.asarray(state, dtype=np.uint32))
    for byte in reversed(text.encode('utf-16le')):
        index = FROM_TOP[state >> 24]
        state = ((state ^ CRC[index]) << 8) | (index ^ byte)
    return state


def function_id_list_hash(function_ids, weapon):
    """The table's signed 32-bit key for these parts' function ids (zeros included) on this weapon."""
    return int(forward(0, ''.join(f'{i},' for i in [*sorted(function_ids), weapon]))[0].astype(np.int32))


def one_id_away(weapon, targets, bases, ids):
    """{target: {(zeros, sorted ids): the added id}} for lists made by adding one of `ids` to a base list."""
    blank = '\0' * 7
    ids = np.array(sorted(ids))
    keys = np.array([forward(0, f'{i},')[0] for i in ids])  # the hash is linear: step(state, id) = step(state, blank) ^ step(0, id)
    order = np.argsort(keys)
    keys, ids = keys[order], ids[order]
    starts = np.concatenate([forward(0, '0,' * n) for n in range(MAX_ZEROS + 1)])
    ends = backward(np.array(targets, dtype=np.int64).astype(np.uint32), f'{weapon},')
    found = collections.defaultdict(dict)
    for base in bases:
        heads, tails = [starts], [ends]
        for i in base:
            heads.append(forward(heads[-1], f'{i},'))
        for i in reversed(base):
            tails.append(backward(tails[-1], f'{i},'))
        for at in range(len(base) + 1):
            need = (forward(heads[at], blank)[:, None] ^ tails[len(base) - at][None, :]).ravel()
            left, right = np.searchsorted(keys, need, 'left'), np.searchsorted(keys, need, 'right')
            for n in np.nonzero(right > left)[0]:
                for new in ids[left[n]:right[n]]:
                    built = (*base[:at], int(new), *base[at:])
                    if list(built) == sorted(built):
                        found[targets[n % len(targets)]].setdefault((int(n) // len(targets), built), int(new))
    return found


def name_rows():
    functions = {r['ItemId']: r['FunctionId'] for r in table('PartsDataTable').values()}
    every_id = {i for i in functions.values() if 100000 <= i < 1000000}
    targets = collections.defaultdict(set)
    for key in table('WeaponDataModifierRuleSummaryFastTable'):
        weapon, value = map(int, key.split('_'))
        targets[weapon].add(value)
    presets = collections.defaultdict(dict)
    for r in table('GunDescTable').values():
        presets[r['DesId']].setdefault(r['Index'], r['ItemId'])
    lists = collections.defaultdict(dict)  # weapon -> {sorted nonzero ids: a preset with them}
    for preset, nodes in presets.items():
        weapon, *parts = (nodes[i] for i in sorted(nodes))
        lists[weapon].setdefault(tuple(sorted(f for p in parts if (f := functions.get(p)))), preset)
    for weapon, ids in OLD_FACTORY.items():
        lists[weapon].setdefault(ids, None)
    starts = np.concatenate([forward(0, '0,' * n) for n in range(MAX_ZEROS + 1)])
    named, unnamed, used = {}, [], collections.Counter()
    for weapon, values in targets.items():
        for ids, preset in {(): None, **lists[weapon]}.items():
            for n, value in enumerate(forward(starts, ''.join(f'{i},' for i in [*ids, weapon])).astype(np.int32)):
                if int(value) in values:
                    named[f'{weapon}_{value}'] = {'functionIds': list(ids), 'zeros': n, 'preset': preset, 'confirmed': True}
        known = {(), *lists[weapon]}
        new, tried = known, set()
        rest = {}  # value -> candidate lists
        while new:
            left = [v for v in values if f'{weapon}_{v}' not in named and v not in rest]
            bases = {b for ids in new for b in [ids, *(ids[:i] + ids[i + 1:] for i in range(len(ids)))]} - tried
            tried |= bases
            found = one_id_away(weapon, left, bases, every_id) if left else {}
            rest.update(found)
            new = {ids for hits in found.values() if len(hits) == 1 for _, ids in hits}
        pool = {i for ids in lists[weapon] for i in ids}
        for value, hits in rest.items():
            if len(hits) == 1:
                (zeros, ids), added = next(iter(hits.items()))
                named[f'{weapon}_{value}'] = {'functionIds': list(ids), 'zeros': zeros, 'preset': None,
                                              'confirmed': added in pool, 'added': added}
        unnamed += [f'{weapon}_{v}' for v in values if f'{weapon}_{v}' not in named]
    used.update(i for row in named.values() for i in row['functionIds'])
    for row in named.values():
        row['confirmed'] = row['confirmed'] or used[row['added']] > 1
    return named, unnamed


def self_check():
    # Two rows of the client table: a bare AT4, and the M14 receiver without parts.
    assert function_id_list_hash([0], 18080000003) == -220240450
    assert function_id_list_hash([0], 18050000005) == 322539137
    ids = (0, 0, 110426, 130148, 200046, 230158)
    value = function_id_list_hash(ids, 18020000001)
    assert backward(forward(7, 'ab,'), 'ab,')[0] == 7
    assert one_id_away(18020000001, [value], [(110426, 130148, 230158)], [200046, 200047])[value] == {(2, ids[2:]): 200046}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out')
    args = parser.parse_args()
    self_check()
    named, unnamed = name_rows()
    search = [r for r in named.values() if not r['preset'] and r['functionIds']]
    confirmed = sum(r['confirmed'] for r in search)
    print(f'{len(named)} of {len(named) + len(unnamed)} rows named: {len(named) - len(search)} from a client preset or a bare weapon,',
          f'{confirmed} one part away from a named build, {len(search) - confirmed} the same but resting on an id seen once')
    if args.out:
        with open(args.out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump({'named': named, 'unnamed': unnamed}, f, indent=1)
