"""Run executable calibration checks against the saved dfttk calculator (tools/vendor/dfttk_calculator).

python tools/verify_calibration_reference.py
Requires Node.js; no download, browser or game.
"""
import hashlib
import json
import re
import subprocess
from pathlib import Path

from sync_dfttk_database import ROOT, assemble, load


VENDOR = ROOT / 'tools' / 'vendor' / 'dfttk_calculator'
MODULES = {'curves': 'Curves', 'kernel': 'FireControl', 'attributes': 'AttributeCalculator'}


def write_runtime(sources, directory):
    """Write dfttk's three calculator files ({key: text}) as Node modules; the calculator functions stay unchanged."""
    directory.mkdir(parents=True, exist_ok=True)
    for key, text in sources.items():
        for name, part in MODULES.items():
            text = re.sub(rf'\./weaponBuilderV3{part}-[\w-]+\.js', f'./{name}.mjs', text)
        if key == 'kernel':
            # Remove unrelated React selector UI and preserve calculator functions.
            curves = re.search(r'import(\{[^}]*\}from"\./curves\.mjs";)', text)[0]
            text = curves + 'var ' + text[text.index('v=/(?:FireCD'):].replace(',_ as p', '')
        (directory / f'{key}.mjs').write_text(text, encoding='utf-8', newline='\n')


def saved_sources():
    """The saved copy, checked against its recorded hashes: ({key: text}, {key: {url, sha256}})."""
    recorded = json.loads((ROOT / 'data/calibration/reference_checks.json').read_text('utf-8'))['sources']
    texts = {}
    for key in MODULES:
        body = (VENDOR / recorded[key]['url'].split('/')[-1]).read_bytes()
        if hashlib.sha256(body).hexdigest() != recorded[key]['sha256']:
            raise ValueError(f'Saved calculator file changed: {key}')
        texts[key] = body.decode('utf-8')
    return texts, recorded


def main():
    directory = ROOT / '.scratch' / 'calibration-check'
    texts, sources = saved_sources()
    write_runtime(texts, directory)
    # Test-only exports.
    with (directory / 'kernel.mjs').open('a', encoding='utf-8', newline='\n') as kernel:
        kernel.write('\nexport{k,A,j};\n')
    manifest = load('manifest.json')
    pack = assemble(manifest['weaponPacks']['18010000001'])
    (directory / 'pack.json').write_text(json.dumps(pack), encoding='utf-8')
    (directory / 'inventory.json').write_bytes((ROOT / 'data' / 'calibration' / 'inventory.json').read_bytes())
    (directory / 'package.json').write_text('{"type":"module"}\n', encoding='utf-8')
    subprocess.run(['node', str(ROOT / 'tests' / 'calibration_reference.mjs'), str(directory)], check=True)
    result = json.loads((directory / 'results.json').read_text('utf-8'))
    result.update(data_version=manifest['dataVersion'], runtime_version=manifest['version'], sources=sources,
        execution='Local Node execution of deployed source; kernel UI prefix removed, test-only exports added; calculator functions unchanged.')
    output = ROOT / 'data' / 'calibration' / 'reference_checks.json'
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Evidence:', output)
    # Source parity above is checked before adding the explicit project policy.
    from prepare_project_runtime import prepare
    prepare(directory)


if __name__ == '__main__':
    main()
