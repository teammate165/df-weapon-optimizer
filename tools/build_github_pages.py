"""Export an image-free, server-free GitHub Pages site from the local catalog."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import local_inputs

if gaps := [f'  {path}: {setup}' for path, setup in local_inputs.INPUTS if not (local_inputs.ROOT / path).exists()]:
    sys.exit('Missing local inputs (python tools/local_inputs.py copies them into a worktree):\n' + '\n'.join(gaps))
from builder_server import ROOT, REFERENCE, catalog, pack

SHIPPED = ('builder', 'tools', 'docs/optimization')  # Source folders the export is built from.


def source_state():
    """The commit the export is built from, and whether shipped source differs from it."""
    git = lambda *args: subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True,
                                       check=True).stdout.strip()
    changes = git('status', '--porcelain', '--', *SHIPPED)
    return git('rev-parse', 'HEAD'), changes


def version_browser_assets(destination):
    """Version the complete browser graph, including worker imports, as one release."""
    files = sorted(p for p in destination.rglob('*')
                   if p.is_file() and p.name != 'release.json' and '.git' not in p.relative_to(destination).parts
                   and p.suffix in ('.html', '.css', '.js', '.mjs', '.json', '.wasm'))
    digest = hashlib.sha256()
    for path in files:
        digest.update(path.relative_to(destination).as_posix().encode())
        digest.update(path.read_bytes())
    version = digest.hexdigest()[:16]
    # Include new URL(...) and dynamic weapon JSON paths, as well as imports.
    reference = re.compile(r"([\"'`])((?:\./|\.\./)?[A-Za-z0-9_./${}-]+\.(?:m?js|css|json|wasm))(?:\?[^\"'`]*)?\1")
    for path in files:
        if path.suffix in ('.json', '.wasm'):
            continue
        source = path.read_text('utf-8')
        source = reference.sub(lambda m: f'{m[1]}{m[2]}?v={version}{m[1]}', source)
        path.write_text(source, 'utf-8')
    commit, changes = source_state()
    (destination / 'release.json').write_text(json.dumps({'version': version, 'source': commit,
                                                          'dirty': bool(changes)}), 'utf-8')
    return version


IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}/[^'"?]+)(?:\?[^'"]*)?\1""")


def check_imports(destination):
    """Fail the build when a shipped module imports a relative path the export lacks (it would 404 on the site and
    silently push WebAssembly solves onto Node)."""
    missing = [f'{path.relative_to(destination).as_posix()} -> {match[2]}'
               for path in sorted(destination.rglob('*')) if path.suffix in ('.js', '.mjs')
               for match in IMPORT.finditer(path.read_text('utf-8', errors='replace'))
               if not (path.parent / match[2]).resolve().is_file()]
    if missing:
        sys.exit('Export imports missing files:\n  ' + '\n  '.join(missing))


def export_optimization_modules(destination):
    """Ship the docs/optimization modules that the Exact ordinary solver imports."""
    target = destination / 'optimization'
    target.mkdir(exist_ok=True)
    for name in ('deterministic-norm', 'ordered-axis-intervals', 'chart-fixture-runtime'):
        source = (ROOT / f'docs/optimization/{name}.mjs').read_text('utf-8')
        source = source.replace('../../.scratch/github-pages-site/data/', '../data/')
        (target / f'{name}.mjs').write_text(source, 'utf-8')


def build_accelerated_wasm(destination):
    """Lowest Recoil Exact on the site runs the Accelerated (Rust) solver as WebAssembly (builder/accelerated-wasm.mjs):
    a stripped wasm32-wasip1 release build of solver/, copied to accelerated.wasm. A missing toolchain fails the build."""
    cargo = shutil.which('cargo')
    hint = 'Install Rust (https://rustup.rs), then run: rustup target add wasm32-wasip1'
    if not cargo:
        sys.exit(f'The Pages export needs cargo to build accelerated.wasm. {hint}')
    env = {**os.environ, 'CARGO_PROFILE_RELEASE_DEBUG': 'false', 'CARGO_PROFILE_RELEASE_STRIP': 'true'}
    target = ROOT / 'solver/target'  # explicit: a CARGO_TARGET_DIR elsewhere would leave a stale module here
    run = subprocess.run([cargo, 'build', '--release', '--target', 'wasm32-wasip1', '--bin', 'accelerated',
                          '--manifest-path', str(ROOT / 'solver/Cargo.toml'), '--target-dir', str(target)], cwd=ROOT,
                         env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if run.returncode:
        tail = '\n'.join(run.stderr.strip().splitlines()[-8:])
        sys.exit(f'Building accelerated.wasm failed:\n{tail}\n{hint}')
    shutil.copyfile(target / 'wasm32-wasip1/release/accelerated.wasm', destination / 'accelerated.wasm')
    # The shim must provide every import, or the live site silently falls back to Node.
    check = subprocess.run(['node', str(ROOT / 'tests/accelerated_wasm_imports.mjs'), '--wasm',
                            str(destination / 'accelerated.wasm')], cwd=ROOT, capture_output=True, text=True,
                           encoding='utf-8', errors='replace')
    if check.returncode:
        sys.exit(f'accelerated.wasm check failed:\n{(check.stderr or check.stdout).strip()}')


def build(destination, local=False):
    # Retired research pages and modules live under builder/archive and tools/archive and are never exported.
    destination = destination.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    # Copy only reviewed browser source types. Never copy local binary assets.
    for source in (ROOT / 'builder').rglob('*'):
        if 'archive' in source.relative_to(ROOT / 'builder').parts:
            continue
        if source.name in ('local-client.js', 'pages-deployment.js', 'local-site-deployment.js'):
            continue  # Local-server clients; Pages gets pages-deployment.js as deployment.js below.
        if source.is_file() and (source.suffix in ('.html', '.css', '.js', '.mjs') or
                                 source.suffix == '.json' and 'weapon-layers' in source.parts):
            target = destination / source.relative_to(ROOT / 'builder')
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
    shutil.copyfile(ROOT / 'builder/pages-deployment.js', destination / 'deployment.js')
    if local:  # builder_server.py: the live site plus Accelerated (local) and Custom on the server's Rust solver
        shutil.copyfile(ROOT / 'builder/local-client.js', destination / 'local-client.js')
        shutil.copyfile(ROOT / 'builder/local-site-deployment.js', destination / 'deployment.js')
    index = destination / 'index.html'
    index.write_text(index.read_text('utf-8').replace('class="brand" href="/"', 'class="brand" href="./"'), 'utf-8')
    icons = (ROOT / 'builder/assets/slot-icons.js').read_text('utf-8')
    atlas = json.loads(icons.split('=', 1)[1].strip().rstrip(';'))['source_url']
    css = destination / 'style.css'
    style = css.read_text('utf-8').replace('assets/dfttk-slot-icons.webp', atlas)
    # Cross-origin CSS masks require CORS; ordinary backgrounds do not.
    style = re.sub(r'-webkit-mask-[a-z-]+:[^;{}]+;', '', style)
    for key in ('image', 'size', 'position', 'repeat'):
        style = style.replace(f'mask-{key}:', f'background-{key}:')
    style += '\n.default-slot-icon,.slot-tile.active .default-slot-icon{background-color:transparent;opacity:.8}\n'
    css.write_text(style, 'utf-8')
    (destination / 'assets/slot-icons.js').write_text(icons.replace('"dfttk-slot-icons.webp"', json.dumps(atlas)), 'utf-8')
    modules = ['screening_rank', 'builder_model', 'kick_score', 'perceived_recoil', 'recoil_span', 'builder_stat_response', 'optimizer_engine', 'pass_optimizer', 'choice_groups', 'optimizer_mounts', 'optimizer_policy', 'custom_objective', 'detailed_stat_values', 'optimizer_presets', 'optimizer_selection', 'exhaustive_attachment_gate', 'mount_search', 'scoring_bounds', 'branch_score_bounds', 'branch_native_ranges', 'shared_stats', 'scip_linear_model', 'scip_mount_model', 'timed_recoil', 'stat_targets', 'stat_directions', 'horizontal_speed',
               'accelerated_core', 'accelerated_model']
    (destination / 'model').mkdir(exist_ok=True)
    for name in modules:
        # builder/ modules ship at the site root, so model/ imports them from '../'.
        source = (ROOT / f'tools/{name}.mjs').read_text('utf-8')
        (destination / f'model/{name}.mjs').write_text(source.replace('../builder/', '../'), 'utf-8')
    for name in ('exact_ordinary', 'exact_ordinary_bounds', 'exact_ordinary_mount_bounds',
                 'exact_ordinary_partitions', 'exact_ordinary_phase', 'exact_ordinary_subtrees', 'exact_ordinary_symmetry', 'exact_ordinary_patch_packages', 'exact_ordinary_domain',
                 'ordinary_gpu_rank', 'ordinary_gpu_pattern', 'exact_ordinary_progress', 'exact_ordinary_incumbents'):
        source = (ROOT / f'tools/{name}.mjs').read_text('utf-8')
        source = source.replace('../docs/optimization/', '../optimization/')
        source = source.replace('../builder/detailed-stats.mjs', '../detailed-stats.mjs')
        (destination / f'model/{name}.mjs').write_text(source, 'utf-8')
    build_accelerated_wasm(destination)
    (destination / 'runtime').mkdir(exist_ok=True)
    for name in ('curves', 'kernel', 'attributes', 'laser_effects'):
        shutil.copyfile(REFERENCE / f'{name}.mjs', destination / f'runtime/{name}.mjs')
    data = catalog()
    data_dir = destination / 'data'
    (data_dir / 'weapons').mkdir(parents=True, exist_ok=True)
    def dump(path, value):
        path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')), 'utf-8')
    dump(data_dir / 'catalog.json', data)
    shutil.copyfile(ROOT / 'data/deltaforceapi_map.json', data_dir / 'deltaforceapi_map.json')  # Build-code import.
    for weapon in data['weapons']:
        dump(data_dir / 'weapons' / f"{weapon['id']}.json", pack(weapon['id']))
    export_optimization_modules(destination)
    (destination / '.nojekyll').touch()
    (destination / 'README.md').write_text('''# Delta Weapon Workshop

Static weapon builder and experimental recoil optimizer. Calculations run in
browser module Web Workers (one to eight, sized to the device). No backend,
credentials, game-server API, special response headers, or image files.

Weapon/attachment portraits use the external URLs supplied by dfttk.com (including
its Tencent playerhub image URLs). Socket icons load directly from dfttk.com.
External assets may change or become unavailable. These assets belong to their
respective owners. This is an independent, unofficial project.

Source model: dfttk snapshot `DATA_VERSION`. Global/Garena validation,
prices and translations remain provisional.

Generate offers two search methods. **Coordinate passes** (default) improves one
attachment or calibration at a time and labels its results Best found.
**Exact ordinary** (Lowest Recoil) proves Max, Min and Balanced across ordinary
attachments and legal calibration, and labels each result certified or Best found
when its time budget ends first.
Saved builds stay in this browser's cookies; JSON export provides a backup.

Generated from the `source` branch by `tools/build_github_pages.py`; do not edit
this branch by hand. Published with GitHub Actions to GitHub Pages. Local preview
(serves `.mjs` with the correct MIME type):
`python tools/serve_github_pages_preview.py --directory <parent-dir> --port 8770`.
'''.replace('DATA_VERSION', data['provenance']['data_version']), 'utf-8')
    workflow = destination / '.github/workflows/pages.yml'
    workflow.parent.mkdir(parents=True, exist_ok=True)
    workflow.write_text('''name: Deploy GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v6
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v4
        with:
          path: .
      - uses: actions/deploy-pages@v4
        id: deployment
''', 'utf-8')
    version_browser_assets(destination)
    check_imports(destination)
    files = [p for p in destination.rglob('*') if p.is_file() and '.git' not in p.relative_to(destination).parts]
    print(json.dumps(dict(directory=str(destination), weapons=len(data['weapons']), files=len(files), bytes=sum(p.stat().st_size for p in files))))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / '.scratch/github-pages-site')
    parser.add_argument('--release', action='store_true',
                        help='Live release: refuse to build unless builder/, tools/ and docs/optimization/ match HEAD')
    parser.add_argument('--local', action='store_true',
                        help='for tools/builder_server.py: add Accelerated (local) and Custom on its Rust solver')
    args = parser.parse_args()
    if args.local and args.release:
        sys.exit('--local exports are for builder_server.py, never a release')
    if args.release:
        commit, changes = source_state()
        if changes:
            sys.exit('Release builds come from a commit. Uncommitted shipped source:\n' + changes +
                     '\nBuild from a clean worktree of source (see .claude/skills/deploy-live).')
    build(args.output, local=args.local)
