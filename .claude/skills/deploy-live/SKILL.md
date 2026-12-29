---
name: deploy-live
description: Publish the builder to the live GitHub Pages site. Use when the user says "push to live", "deploy", "deploy to live site", "put it on the live site", or approves a local preview for release.
---

# Deploy to live

Deploy only when the user explicitly asks for it: a finished item is not a reason to deploy.

The live site (https://teammate165.github.io/df-weapon-optimizer/) is the generated export pushed to branch `main` of the same `origin`. Pushes to `source` never deploy. **Live is always built from a committed `source` HEAD**, so live and source cannot drift. `build_github_pages.py --release` enforces it, and the export's `release.json` records the `source` commit and `dirty: false`.

Finish the deploy once asked. Unrelated dirty files are not a reason to stop: commit what belongs to the request, leave the rest uncommitted, and say so in the report.

## Steps

1. **Commit and push source.** Run the [push-source](../push-source/SKILL.md) skill for the changes being released. Done when `git rev-list --count origin/source..source` is 0 and `git status --short -- builder tools docs/optimization data` shows nothing that the release needs.
2. **Clean source worktree and fresh Pages checkout.** Another session's uncommitted work in the primary checkout must not reach live, so build from a worktree of the pushed commit:
   ```powershell
   git fetch origin
   $sha = git rev-parse --short source
   git worktree add --detach .scratch/src-$sha source
   git worktree add --detach .scratch/pages-release-$sha origin/main
   python tools/worker_workspace.py setup .scratch/src-$sha   # copies the gitignored SQLite and runtime in
   cargo build --release --manifest-path .scratch/src-$sha/solver/Cargo.toml   # the solver and browser tests need it
   ```
3. **Build the export** from the source worktree (it first deletes the Pages checkout's tracked files, so files the build no longer writes leave the site):
   ```powershell
   python .scratch/src-$sha/tools/build_github_pages.py --release --output .scratch/pages-release-$sha
   ```
   Done when `release.json` shows `"source"` = the full `source` SHA and `"dirty": false`.
4. **Review the diff for drift.** `python tools/diff_release.py .scratch/pages-release-$sha` lists the changes beyond `?v=` version tokens, catalog names, and pack parts and socket options added or removed. Expected: files touched by the source commits since the last deploy, plus site-wide asset-version token changes. Show the user any `deleted:` files before pushing. Any *removed or reverted* live behaviour (a deleted feature, an option disappearing) means `main` holds work that never reached `source`: port it to `source` first, then rebuild. Done when every changed file maps to a source change.
5. **Preview and test the export** on a free port (the preview server fixes the `.mjs` MIME type that breaks `python -m http.server` on Windows):
   ```powershell
   python tools/serve_github_pages_preview.py --directory .scratch --port 8770   # background
   $env:STATIC_SITE_URL = "http://127.0.0.1:8770/pages-release-$sha/"
   $env:RUST_DATA = ".scratch/pages-release-$sha/data"   # wasm_solver_browser.cjs reads it
   node tests/github_pages.cjs
   ```
   Also run the browser test for the feature being shipped (e.g. `tests/wasm_solver_browser.cjs`). Done when the tests pass and the page finishes loading in Chrome with no console errors. HTTP 200 alone is not "loads".
   When a test fails, fix it, move the source worktree to the new commit, rebuild, and rerun only the failed tests and those the fix reaches (`run_tests.py --changed <commit tested before>`), side by side.
6. **Deploy the price Worker first, when `cloudflare/` changed since its last deploy.** `node cloudflare/deploy.mjs` from the source worktree. A new cron can take 15 minutes to start. Done when `/status.json` shows a finished run and `node cloudflare/logs.mjs --minutes 15 --limit 500` shows two price runs `ok` under 10 ms of CPU: this PC measures about a quarter of the CPU time Cloudflare does.
7. **Commit and push `main`.**
   ```powershell
   git -C .scratch/pages-release-$sha add -A
   git -C .scratch/pages-release-$sha commit -m "Deploy source $sha: <summary>"
   git -C .scratch/pages-release-$sha push origin HEAD:main
   ```
8. **Watch the Pages workflow.** `gh run list --branch main --limit 1`, then `gh run watch <id>`. A "couldn't find the uploaded artifact" failure is a known GitHub flake: `gh run rerun <id> --failed`.
9. **Verify live.** Compare `https://teammate165.github.io/df-weapon-optimizer/release.json` with the export's `release.json`, then rerun `node tests/github_pages.cjs` with `STATIC_SITE_URL` set to the live URL. Done when both match and pass.
10. **Renew the control, when `solver/` changed.** Later solver work is measured against what is live: copy the source worktree's `solver.exe` and the export's `solver.wasm` to `.scratch/rust/rel-<n+1>.exe` and `.wasm`, then, with nothing else running, `node tools/bench_wasm.mjs --all-round --accept` and `node tools/bench_wasm.mjs --accept`. Done when `docs/handoff.md` names the new `rel-` pair.
11. **Clean up.** Stop the step 5 preview server (it runs from this checkout, so teardown cannot attribute it), then `python tools/worker_workspace.py teardown <dir> --force` for both `.scratch/pages-release-$sha` and `.scratch/src-$sha`: it stops processes running inside them, unlinks any junction, then removes the worktree. Never `git worktree remove --force` or `rm -rf` (both follow junctions).

## Report

Lead with the result: live URL, Pages commit, Actions run link, source SHA. Then list which checks ran (local preview, live regression) and anything left local. If push fails with 403, the wrong GitHub account is active: `gh auth switch --hostname github.com --user teammate165`.
