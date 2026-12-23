# Delta Weapon Workshop

Static weapon builder and experimental recoil optimizer. Calculations run in
browser module Web Workers (one to eight, sized to the device). No backend,
credentials, game-server API, special response headers, or image files.

Weapon/attachment portraits use the external URLs supplied by dfttk.com (including
its Tencent playerhub image URLs). Socket icons load directly from dfttk.com.
External assets may change or become unavailable. These assets belong to their
respective owners. This is an independent, unofficial project.

Credit: the stat calculator in `runtime/` is by [dfttk](https://dfttk.com/), with small
project changes; it belongs to its authors, who do not endorse this project.

Source model: game client tables, `client 1.103.37119.20`. Global/Garena validation,
prices and translations remain provisional.

Generate offers two search methods. **WASM** (default; Lowest Recoil
and Custom) proves Max, Min and Balanced across ordinary attachments and legal
calibration, and labels each result Proven optimal, or Best found when its time
budget ends first. **Coordinate passes** (Lowest Recoil) improves one attachment
or calibration at a time and labels its results Best found.
Saved builds stay in this browser's cookies; JSON export provides a backup.

Generated from the `source` branch by `tools/build_github_pages.py`; do not edit
this branch by hand. Published with GitHub Actions to GitHub Pages. Local preview
(serves `.mjs` with the correct MIME type):
`python tools/serve_github_pages_preview.py --directory <parent-dir> --port 8770`.
