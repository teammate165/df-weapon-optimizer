"""Offline experimental optimizer. See docs/optimization/recoil_generator.md."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path
# The Workshop's packs and catalog, local overlays included; importing it prepares the calibration runtime.
from builder_server import REFERENCE, ROOT, catalog, pack


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('request', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    request = json.loads(args.request.read_text('utf-8'))
    aliases = {'detonation': 'bd', 'blasting': 'bd', 'operations': 'sol', 'firefight': 'sol', 'warfare': 'mp'}
    request['mode'] = aliases.get(request['mode'].lower(), request['mode'].lower())
    if request['mode'] not in ('bd', 'sol', 'mp'):
        raise ValueError('Unknown mode')
    directory = ROOT / '.scratch' / 'generator'
    directory.mkdir(parents=True, exist_ok=True)
    calculator_hashes = {}
    for name in ('curves.mjs', 'kernel.mjs', 'attributes.mjs', 'laser_effects.mjs'):
        if not (REFERENCE / name).exists():
            raise ValueError('Run tools/verify_calibration_reference.py first')
        body = (REFERENCE / name).read_bytes()
        (directory / name).write_bytes(body)
        calculator_hashes[name] = hashlib.sha256(body).hexdigest()
    data = catalog()
    payload = dict(request=request, pack=pack(str(request['weapon_id'])), shop=data['shop'], prices=data['prices'],
                   provenance=dict(data['provenance'], calculator_module_sha256=calculator_hashes))
    input_path = directory / 'input.json'
    input_path.write_text(json.dumps(payload), encoding='utf-8')
    subprocess.run(['node', str(ROOT / 'tools' / 'recoil_generator.mjs'), str(input_path), str(args.output.resolve())], check=True)


if __name__ == '__main__':
    main()
