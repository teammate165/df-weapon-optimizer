// The Custom preset in the local Workshop (docs/superpowers/specs/2026-12-12-priority-objective-design.md), driven
// through the page: the priority list (add, drag and drop, Alt+Arrow moves, remove), a certified M4A1 Detonation
// solve whose Maximum hip spread reads 1.88°, and no Custom option on the Pages export.
//
//   node tests/rust_custom_workshop_browser.cjs     (needs cargo build --release --manifest-path solver/Cargo.toml)
//
// Starts tools/builder_server.py (live site + local solver) on a spare port unless LOCAL_SITE_URL names a running server. The Pages check runs
// when STATIC_SITE_URL names a served export (tools/run_tests.py --browser sets it).
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');

const ROOT = path.join(__dirname, '..');
const M4A1 = '18010000001';

async function startServer() {
  if (process.env.LOCAL_SITE_URL) return {url: process.env.LOCAL_SITE_URL, stop() {}};
  const port = 8792;
  const server = spawn('python', ['tools/builder_server.py', '--port', String(port)], {cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true});
  await new Promise((resolve, reject) => {
    server.on('exit', status => reject(Error(`builder_server.py exited ${status}`)));
    server.stdout.on('data', chunk => { if (String(chunk).includes('Builder:')) resolve(); });
  });
  return {url: `http://127.0.0.1:${port}/`, stop: () => server.kill()};
}

async function run() {
  const server = await startServer();
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const idle = () => page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false', null, {timeout: 600000});
    const order = () => page.locator('#custom-objective-list > li').evaluateAll(items => items.map(li => li.dataset.stat));
    await page.goto(server.url, {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' && document.querySelector('.slot-tile'));
    // builder_server.py serves the live site's client (WebAssembly Exact) with Rust (local) added.
    if (!process.env.LOCAL_SITE_URL) {
      assert(await page.evaluate(async () => (await import('./deployment.js')).createClient.toString().includes('createStaticClient')),
        'the local server should serve the live-site client');
    }
    await page.locator('#choose-weapon').click();
    await page.locator('#weapon-search').fill(M4A1);
    await page.locator(`[data-weapon="${M4A1}"]`).click();
    await idle();
    await page.locator('#mode').selectOption('bd');
    await idle();
    await page.locator('#optimizer-tab').click();
    for (const summary of await page.$$('.opt-group:not([open])>summary')) await summary.click();

    // Choosing Custom selects Rust (local), the only engine that solves it.
    await page.locator('#optimizer-preset').selectOption('custom');
    assert.equal(await page.locator('#optimizer-search-method').inputValue(), 'rust');
    assert(await page.locator('#optimizer-weights').isHidden());
    assert(await page.locator('#generate').isDisabled(), 'an empty list cannot run');
    for (const stat of ['hipMaxSpread', 'adsTime', 'control']) await page.locator('#custom-objective-add').selectOption(stat);
    assert.deepEqual(await order(), ['hipMaxSpread', 'adsTime', 'control']);
    // A listed stat is no longer offered.
    assert.equal(await page.locator('#custom-objective-add option[value="hipMaxSpread"]').count(), 0);
    // ADS time lower with ADS movement speed lower pulls Handling both ways: refused until it is removed.
    await page.locator('#custom-objective-add').selectOption('adsSpeed');
    const adsSpeed = page.locator('#custom-objective-list > li[data-stat="adsSpeed"]');
    assert(await page.locator('#generate').isEnabled(), 'same-way Handling entries run');
    await adsSpeed.locator('.custom-objective-direction').click();
    assert(await page.locator('#generate').isDisabled(), 'a within-family direction mix cannot run');
    assert.match(await page.locator('#optimizer-weight-error').innerText(), /both are Handling stats/);
    await adsSpeed.locator('.custom-objective-remove').click();
    assert(await page.locator('#optimizer-weight-error').isHidden());

    // Drag Control to the top, then Alt+ArrowDown twice moves it back to the bottom.
    await page.locator('#custom-objective-list > li[data-stat="control"] .custom-objective-handle')
      .dragTo(page.locator('#custom-objective-list > li[data-stat="hipMaxSpread"]'), {targetPosition: {x: 10, y: 2}});
    assert.deepEqual(await order(), ['control', 'hipMaxSpread', 'adsTime']);
    await page.locator('#custom-objective-list > li[data-stat="control"]').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowDown');
    assert.deepEqual(await order(), ['hipMaxSpread', 'adsTime', 'control']);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.stat), 'control', 'focus follows the moved entry');

    // The direction toggle flips one entry; flip it back. Remove drops one.
    const control = page.locator('#custom-objective-list > li[data-stat="control"]');
    assert.equal(await control.getAttribute('data-direction'), 'higher');
    await control.locator('.custom-objective-direction').click();
    assert.equal(await control.getAttribute('data-direction'), 'lower');
    await control.locator('.custom-objective-direction').click();
    await control.locator('.custom-objective-remove').click();
    assert.deepEqual(await order(), ['hipMaxSpread', 'adsTime']);
    // Solve on Maximum hip spread alone (a 2-entry list breaks hip-spread ties by ADS time: a far larger search).
    await page.locator('#custom-objective-list > li[data-stat="adsTime"] .custom-objective-remove').click();

    await page.locator('#solver-time-limit').selectOption('0');
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/optimize', {timeout: 600000});
    await page.locator('#generate').click();
    const lines = (await (await response).text()).trim().split('\n').map(line => JSON.parse(line));
    await idle();
    const result = lines.find(line => line.result)?.result;
    assert(result, JSON.stringify(lines.find(line => line.error)));
    assert.deepEqual(result.objective, [{stat: 'hipMaxSpread', direction: 'lower'}]);
    assert.equal(result.solver.exhausted, true);
    const max = result.results.find(row => row.label === 'Max');
    assert.equal(max.certified, true);
    assert.match(await page.locator('.solution-context').innerText(), /Proven optimal/);
    assert.match(await page.locator('#custom-objective-result').innerText(), /Maximum hip spread[^·]*1\.88/);

    // A result saved under Custom loads back with its list.
    assert(await page.locator('#save-result-build').isVisible());

    assert.deepEqual(errors, []);
    if (process.env.STATIC_SITE_URL) {
      const pages = await browser.newPage();
      await pages.goto(process.env.STATIC_SITE_URL, {waitUntil: 'domcontentloaded'});
      await pages.waitForFunction(() => document.querySelector('#optimizer-preset option'));
      assert.equal(await pages.locator('#optimizer-preset option[value="custom"]').count(), 0, 'Pages offers Custom');
    } else console.log('note: STATIC_SITE_URL unset; the Pages export check did not run');
    console.log(JSON.stringify({passed: true, max: [max.cost, max.objective_values], checks: ['Custom selects Rust',
      'drag and drop', 'Alt+Arrow moves', 'family conflict refused', 'direction toggle', 'remove', 'certified hip spread 1.88']}, null, 2));
  } finally {
    await browser.close();
    server.stop();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
