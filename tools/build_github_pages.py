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

SHIPPED = ('builder', 'tools')  # Source folders the export is built from.
# tools/ modules the site runs; a change to one needs the browser tests (tools/run_tests.py).
PAGE_MODULES = ['builder_model', 'kick_score', 'perceived_recoil', 'recoil_span', 'builder_stat_response', 'optimizer_engine', 'pass_optimizer', 'choice_groups', 'optimizer_mounts', 'optimizer_policy', 'custom_objective', 'detailed_stat_values', 'optimizer_presets', 'optimizer_selection', 'scip_linear_model', 'scip_mount_model', 'timed_recoil', 'stat_targets', 'stat_directions',
                'rust_core', 'rust_model', 'build_difference', 'quick_build', 'all_round']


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


def build_wasm_solver(destination):
    """Lowest Recoil Exact on the site runs the Rust solver as WebAssembly (builder/wasm-solver.mjs):
    a stripped wasm32-wasip1 release build of solver/, copied to solver.wasm. A missing toolchain fails the build."""
    cargo = shutil.which('cargo')
    hint = 'Install Rust (https://rustup.rs), then run: rustup target add wasm32-wasip1'
    if not cargo:
        sys.exit(f'The Pages export needs cargo to build solver.wasm. {hint}')
    env = {**os.environ, 'CARGO_PROFILE_RELEASE_DEBUG': 'false', 'CARGO_PROFILE_RELEASE_STRIP': 'true'}
    target = ROOT / 'solver/target'  # explicit: a CARGO_TARGET_DIR elsewhere would leave a stale module here
    run = subprocess.run([cargo, 'build', '--release', '--target', 'wasm32-wasip1', '--bin', 'solver',
                          '--manifest-path', str(ROOT / 'solver/Cargo.toml'), '--target-dir', str(target)], cwd=ROOT,
                         env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if run.returncode:
        tail = '\n'.join(run.stderr.strip().splitlines()[-8:])
        sys.exit(f'Building solver.wasm failed:\n{tail}\n{hint}')
    shutil.copyfile(target / 'wasm32-wasip1/release/solver.wasm', destination / 'solver.wasm')
    # The shim must provide every import, or the live site silently falls back to Node.
    check = subprocess.run(['node', str(ROOT / 'tests/wasm_solver_imports.mjs'), '--wasm',
                            str(destination / 'solver.wasm')], cwd=ROOT, capture_output=True, text=True,
                           encoding='utf-8', errors='replace')
    if check.returncode:
        sys.exit(f'solver.wasm check failed:\n{(check.stderr or check.stdout).strip()}')


def clear_release(destination):
    """Delete the Pages checkout's tracked files, so a file the build no longer writes leaves the live site.
    Only a checkout's own root that is not a source tree qualifies; anything else there is left alone."""
    destination = destination.resolve()
    git = lambda *args: subprocess.run(['git', '-C', str(destination), *args], capture_output=True, text=True,
                                       encoding='utf-8', check=True).stdout
    if not (destination / '.git').exists() or (destination / 'tools').exists():
        sys.exit(f'--release needs a checkout of the Pages branch (main) as --output: {destination}')
    for name in filter(None, git('ls-files', '-z').split('\0')):
        (destination / name).unlink(missing_ok=True)


def copy_page(destination, local=False):
    """Everything the page loads except solver.wasm, the catalog and the weapon packs."""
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
    if local:  # builder_server.py: the live site plus Rust (local) on the server's Rust solver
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
    (destination / 'model').mkdir(exist_ok=True)
    for name in PAGE_MODULES:
        # builder/ modules ship at the site root, so model/ imports them from '../'.
        source = (ROOT / f'tools/{name}.mjs').read_text('utf-8')
        (destination / f'model/{name}.mjs').write_text(source.replace('../builder/', '../'), 'utf-8')
    (destination / 'runtime').mkdir(exist_ok=True)
    for name in ('curves', 'kernel', 'attributes', 'laser_effects'):
        shutil.copyfile(REFERENCE / f'{name}.mjs', destination / f'runtime/{name}.mjs')
    data_dir = destination / 'data'
    data_dir.mkdir(exist_ok=True)
    for names in (ROOT / 'data').glob('client_names_*.json'):  # Loaded only when the page's language is chosen.
        shutil.copyfile(names, data_dir / names.name)
    shutil.copyfile(ROOT / 'data/deltaforceapi_map.json', data_dir / 'deltaforceapi_map.json')  # Build-code import.


def refresh(destination, local=False):
    """Bring an existing export up to the current page source in a second or two; its solver.wasm and data stay."""
    destination = destination.resolve()
    if missing := [name for name in ('solver.wasm', 'data/catalog.json') if not (destination / name).is_file()]:
        sys.exit(f'--builder-only refreshes a full export; {destination} has no {", ".join(missing)}. Build it once without the flag.')
    copy_page(destination, local)
    version_browser_assets(destination)
    check_imports(destination)
    print(f'Refreshed the page in {destination}; solver.wasm and weapon data are as they were.')


def build(destination, local=False):
    # Retired research pages and modules live under builder/archive and tools/archive and are never exported.
    destination = destination.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    copy_page(destination, local)
    build_wasm_solver(destination)
    data = catalog()
    data_dir = destination / 'data'
    (data_dir / 'weapons').mkdir(parents=True, exist_ok=True)
    def dump(path, value):
        path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')), 'utf-8')
    dump(data_dir / 'catalog.json', data)
    for weapon in data['weapons']:
        dump(data_dir / 'weapons' / f"{weapon['id']}.json", pack(weapon['id']))
    (destination / '.nojekyll').touch()
    (destination / 'README.md').write_text('''# Delta Weapon Workshop

Static weapon builder and experimental recoil optimizer. Calculations run in
browser module Web Workers (one to eight, sized to the device). No backend,
credentials, game-server API, special response headers, or image files.

Weapon/attachment portraits use the external URLs supplied by dfttk.com (including
its Tencent playerhub image URLs). Socket icons load directly from dfttk.com.
External assets may change or become unavailable. These assets belong to their
respective owners. This is an independent, unofficial project.

Credit: the stat calculator in `runtime/` is by [dfttk](https://dfttk.com/), with small
project changes; it belongs to its authors, who do not endorse this project.

Source model: game client tables, `DATA_VERSION`. Global/Garena validation,
prices and translations remain provisional.

Generate offers two search methods. **WASM** (default; Low Recoil
and Custom) proves Max, Min and Balanced across ordinary attachments and legal
calibration, and labels each result Proven optimal, or Best found when its time
budget ends first. **Coordinate passes** (Low Recoil) improves one attachment
or calibration at a time and labels its results Best found.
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
                        help='Live release: refuse to build unless builder/ and tools/ match HEAD')
    parser.add_argument('--local', action='store_true',
                        help='for tools/builder_server.py: add Rust (local) on its Rust solver')
    parser.add_argument('--builder-only', action='store_true',
                        help='refresh the page (builder/, tools/ page modules, languages) of an existing export; solver and weapon data stay')
    args = parser.parse_args()
    if args.builder_only:
        if args.release:
            sys.exit('A release is always a full build')
        refresh(args.output, local=args.local)
        sys.exit()
    if args.local and args.release:
        sys.exit('--local exports are for builder_server.py, never a release')
    if args.release:
        commit, changes = source_state()
        if changes:
            sys.exit('Release builds come from a commit. Uncommitted shipped source:\n' + changes +
                     '\nBuild from a clean worktree of source (see .claude/skills/deploy-live).')
        clear_release(args.output)
    build(args.output, local=args.local)
