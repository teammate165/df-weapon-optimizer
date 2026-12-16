---
name: local-preview
description: Start, restart or stop the local builder and static-site previews. Use when the user says "show me a local preview", "put up the fixes in a local preview", "restart the builder server", "bootup translation server", or "close/stop background terminals".
---

# Local preview and servers

| Server | Command (run in background) | URL |
|---|---|---|
| Local builder: the live site as it would deploy (export rebuilt at start, WebAssembly Exact) plus Accelerated (local) and Custom on the Rust solver. `--dev`: `builder/` served raw, every search on the server, Exact ordinary traces in `.scratch/exact-ordinary-tracking/` | `python tools/builder_server.py --port 8766` | http://127.0.0.1:8766/ |
| Static export preview (what the live site will run) | build, then `python tools/serve_github_pages_preview.py --directory .scratch --port <port>` | http://127.0.0.1:&lt;port&gt;/&lt;export-dir&gt;/ |
| Translation desk | `python tools/translation_server.py` | http://127.0.0.1:8765/ |
| Sweep monitor | `node tools/solver_monitor.mjs <sweep-dir> 8775` | http://127.0.0.1:8775/ |

Static preview build: `python tools/build_github_pages.py --output .scratch/preview-<short-sha>`.

## Rules

- **Pick the preview that matches the question.** UI or solver change to judge by eye → static export preview (it is what ships). Backend/API behaviour → local builder.
- **Free the port first.** `Get-NetTCPConnection -LocalPort <port> -State Listen` → stop that PID. Reuse the documented ports. A new port per preview leaves orphan servers.
- **Never serve an export with `python -m http.server`.** On Windows it sends `.mjs` as `text/plain` and the page hangs at "Loading weapon model…". Use `serve_github_pages_preview.py`.
- **Default URL options:** Exact ordinary uses 32 partitions and hardware acceleration off. Link no `exact-jobs=`/`webgpu=1` override unless asked.
- **Code import and live prices** call the `dfwo-api` Worker, which answers only https://teammate165.github.io and ports 8766 and 8770; on any other port they fail with "Failed to fetch". To allow another, edit `ORIGINS` in `cloudflare/deploy.mjs` and redeploy it.
- **Accelerated (local):** the builder's Accelerated method runs `solver/target/release/accelerated.exe`. After any `solver/` change, run `cargo build --release` inside `solver/` before the next Generate. `$env:DF_ACCELERATED_THREADS='8'` before starting the server caps its threads.
- **Restarts:** a running solve never picks up edited code. A new Generate does. `builder_server.py` only needs a restart after editing `builder_server.py` itself or the catalog/overlay code it loads at import.
- **Stopping "background terminals":** stop the servers and solver processes you started (`Stop-Process -Id <pid>`). Confirm each port no longer listens. Leave a running sweep alone unless it is named.

## Done when

The page has finished loading in a real browser: weapon model loaded, no console errors (Playwright from `.scratch/browser-qa/node_modules`, or `node tests/github_pages.cjs` with `STATIC_SITE_URL`). Build probes on `tests/site_check.cjs`: `openWorkshop` (loads the page and collects errors as they happen), `selectWeapon`, `openSlotWith`, `workshopReady`. Then give the user the link. An HTTP 200 alone does not count. Tell the user to hard-refresh (Ctrl+F5) when re-opening an old tab.
