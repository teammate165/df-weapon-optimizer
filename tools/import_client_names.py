"""Check (and with --apply, adopt) English weapon and attachment names from the game client's Global localization.

Each item's name key is `Name.Key` of its row in the client's `R13N/Common/Base/GameItem` table (often another
item's key: M4A1 reads `10010000122_Name`); its text is the `en` .locres string in `LOC_GameItem`, where the Global
region file R13NGlobal_Base overrides GameItem. `[Term#<key>]` expands to that key's string. Export the locres
files into the client export first (they are not in the JSON table export):

    dfx raw "Localization/(GameItem|R13NGlobal_Base)/en/" <tmp>   then move <tmp>/DeltaForce/Content/Localization
    into <export>/DeltaForce/Content/

    python tools/import_client_names.py [--content <export>/DeltaForce/Content] [--apply]

Without --apply it prints every translation whose name differs from the client's. --apply writes the client name
into translation/translations.json, marks it verified, and keeps a changed earlier name in the notes.

    python tools/import_client_names.py --language vi

writes data/client_names_<language>.json instead: the client's names of the catalog's guns and parts, and its words for
stats, slots and modes (TERMS), in that language. It prints the items the client has no name for; the page shows those
in English. A new language needs its .locres files in the export (the FILES and TERM_FILES of that language).
"""
import argparse
import json
import re
import struct
from pathlib import Path

from client_table import export_root, load_rows, resolve, table_paths

ROOT = Path(__file__).resolve().parents[1]
TRANSLATIONS = ROOT / 'translation' / 'translations.json'
MAGIC = bytes.fromhex('0E147475674A03FC4A15909DC3377F1B')
FILES = ['GameItem', 'R13NGlobal_Base']  # later files override earlier ones
TERM_FILES = ['Lua', 'BeforeLogin']
# The page's English term -> (namespace, key) of the client's own label.
_DETAIL, _SLOT = 'LUALOC_ItemDetailModule', 'LUALOC_GlobalText'
TERMS = {
    **{term: (_DETAIL, f'Lua_ItemDetail_SecondWeapon_{key}_Text') for term, key in {
        'Damage': 'harm', 'Control': 'recoilControl', 'Handling': 'handling', 'Stability': 'stability', 'Accuracy': 'waist'}.items()},
    **{term: (_DETAIL, f'Lua_ItemDetail_FireMode{key}_Text') for term, key in {'Auto': 'Auto', 'Single': 'Single', 'Burst': 'Burst'}.items()},
    **{term: (_SLOT, f'Lua_ItemConfig_{key}_Text') for term, key in {
        'Muzzle': 'Muzzle', 'Barrel': 'GunBarral', 'Stock': 'Stock', 'Magazine': 'Magazine', 'Handguard': 'Handguard', 'Foregrip': 'Foregrip',
        'Pistol grip': 'PistolGrip', 'Optic': 'Sight', 'Stock pad': 'Connector', 'Bolt': 'Bolt'}.items()},
    **{term: ('UIST_HUD', f'H_SupplyWeapon_WBP_CommonMainTab{key}_ClassName') for term, key in {
        'Assault rifles': '', 'Submachine guns': '_1', 'Shotguns': '_3', 'Machine guns': '_4', 'Marksman rifles': '_5', 'Pistols': '_6'}.items()},
    'Sniper rifles': ('LUALOC_StoreModule', 'Lua_Store_Weapon_Sort_Sniper_Text'),
    'Special weapons': ('LUALOC_GunsmithModule', 'Lua_Gunsmith_GunsmithInspectorWeaponItemTypeUniversal_Text'),
    'Fire rate': ('UIST_UMGCommon', 'WBP_ItemDetailContent_Effect_Detail'),
    'Velocity': ('UIST_UMGCommon', 'WBP_ContentEquippedWeapon_WBP_ItemDetailContent_Effect_3_Detail'),
    'Range': ('UIST_UMGCommon', 'WBP_ContentEquippedWeapon_WBP_ItemDetailContent_LimitGroup_1_Text'),
    'Operations': ('UIST_UMGCommon', 'WBP_ModeLoading2_ModeText_0'),
    'Warfare': ('LUALOC_CollectionModule', 'Lua_Collection_ModeName2_Text'),
    'Detonation': ('LUALOC_CollectionModule', 'Lua_Collection_ModeName4_Text'),
}
TERM = re.compile(r'\[Term#([^\]]+)\]')
INVISIBLE = re.compile('[\u200b-\u200f\u202a-\u202e\u2060\ufeff]')


def read_locres(path):
    """(namespace, key) -> string. Delta Force writes version byte 2 with the version 3 layout (entry and ref counts)."""
    b = path.read_bytes()
    pos = 0

    def i32():
        nonlocal pos
        pos += 4
        return struct.unpack_from('<i', b, pos - 4)[0]

    def fstr():
        nonlocal pos
        n = i32()
        if n >= 0:
            pos += n
            return b[pos - n:pos - 1].decode('latin-1') if n else ''
        pos += -2 * n
        return b[pos + 2 * n:pos - 2].decode('utf-16-le')

    if b[:16] != MAGIC or b[16] != 2:
        raise ValueError(f'{path}: unexpected locres header')
    offset = struct.unpack_from('<q', b, 17)[0]
    pos = 25
    i32()  # entry count
    keys_at, pos = pos, offset
    strings = []
    for _ in range(i32()):
        strings.append(fstr())
        i32()  # ref count
    pos = keys_at
    out = {}
    for _ in range(i32()):
        i32()  # namespace hash
        ns = fstr()
        for _ in range(i32()):
            i32()  # key hash
            key = fstr()
            i32()  # source string hash
            out[(ns, key)] = strings[i32()]
    return out


def client_names(content, language='en'):
    table = {}
    for name in FILES:
        table.update(read_locres(content / 'Localization' / name / language / f'{name}.locres'))
    items = {k: v for (ns, k), v in table.items() if ns == 'LOC_GameItem'}

    def expand(text, depth=0):
        assert depth < 8, text
        return TERM.sub(lambda m: expand(items.get(m.group(1), m.group(0)), depth + 1), text).strip()

    paths = table_paths(content)
    keys = {row['ItemID']: (row.get('Name') or {}).get('Key') for row in load_rows(paths[resolve(paths, 'R13N/Common/Base/GameItem')]).values()}
    return lambda item_id: expand(INVISIBLE.sub('', items[keys[item_id]])) if items.get(keys.get(item_id), '').strip() else None


def import_language(content, language):
    from builder_server import catalog
    name_of, data = client_names(content, language), catalog()
    english = {**{w['id']: w['name'] for w in data['weapons'] if 'baseId' not in w}, **data['names']}
    names = {item: name_of(item) for item in sorted(english)}
    texts = {}
    for name in TERM_FILES:
        texts.update(read_locres(content / 'Localization' / name / language / f'{name}.locres'))
    # One space kind only: some names hold no-break spaces, which would stop a search from matching.
    clean = lambda text: ' '.join(INVISIBLE.sub('', text).split())
    out = {'version': content.parts[-3], 'language': language, # A title may space out its Chinese characters.
           'terms': {term: re.sub(r'(?<=[\u4e00-\u9fff]) (?=[\u4e00-\u9fff])', '', clean(texts[key])) for term, key in TERMS.items()},
           'names': {item: clean(name) for item, name in names.items() if name}}
    path = ROOT / 'data' / f'client_names_{language}.json'
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='\n')
    missing = [f'{item} {english[item]}' for item, name in names.items() if not name]
    print(f'{path.name}: {len(out["names"])} names, {len(out["terms"])} terms; {len(missing)} without a client name, shown in English:')
    print('\n'.join(missing))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--content', type=Path)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--language', help='write data/client_names_<language>.json')
    args = parser.parse_args()
    content = args.content or export_root()
    if args.language:
        return import_language(content, args.language)
    version = content.parts[-3]
    name_of = client_names(content)
    data = json.loads(TRANSLATIONS.read_text(encoding='utf-8'))
    missing, changed, same = [], [], 0
    for key, entry in data.items():
        client = name_of(key.split(':')[1])
        if client is None:
            missing.append(key)
        elif client == entry['english']:
            same += 1
        else:
            changed.append((key, entry['english'], client))
        if client is not None and args.apply:
            note = f'Client en locres {version}.' + (f' Earlier name: {entry["english"]}.' if entry['english'] and client != entry['english'] else '')
            entry.update(english=client, status='verified', notes=' '.join(filter(None, [entry['notes'], note])) if note not in entry['notes'] else entry['notes'])
    for key, old, new in changed:
        print(f'{key}: {old!r} -> {new!r}')
    print(f'{same} identical, {len(changed)} differ, {len(missing)} not in the client: {missing}')
    if args.apply:
        TRANSLATIONS.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
