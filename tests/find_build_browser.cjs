// The "Find a build" workflow (docs/superpowers/specs/2026-12-28-intuitive-workflow-design.md). Needs an export served by
// tools/serve_github_pages_preview.py; set STATIC_SITE_URL.
//   node tests/find_build_browser.cjs [part of a check's name]
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {openWorkshop, workshopReady: ready} = require('./site_check.cjs');
const assert = require('node:assert/strict');

const url = process.env.STATIC_SITE_URL || 'http://127.0.0.1:8770/find-build/';

const checks = {
  // Pressing a card focuses it, which repaints its stat text; the click must still land.
  async 'a press on the stat text of a card selects the part'({open}) {
    const page = await open();
    await page.click('#builder-tab');
    await page.click('[data-slot="2/6"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-part-changes] .benefit').length > 3);
    const card = page.locator('#parts-list [data-part]').nth(2);
    const id = await card.getAttribute('data-part'), text = await card.locator('.part-changes span').first().boundingBox();
    await page.mouse.move(text.x + 5, text.y + 5);
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
    await page.waitForFunction(part => document.querySelector(`[data-part="${part}"]`).getAttribute('aria-pressed') === 'true', id, {timeout: 5000});
  },
};

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  const wanted = Object.entries(checks).filter(([name]) => !process.argv[2] || name.includes(process.argv[2]));
  let failed = 0;
  const run = async ([name, check]) => {
    const contexts = [], errors = [];
    const open = async ({viewport = {width: 1440, height: 900}, prepare, ...options} = {}) => {
      const context = await browser.newContext({viewport, ...options});
      contexts.push(context);
      await prepare?.(context);
      const {page, errors: seen} = await openWorkshop({newPage: () => context.newPage()}, url, viewport);
      errors.push(seen);
      return page;
    };
    try {
      await check({open, ready});
      // Pictures come from other sites and may be missing.
      assert.deepEqual(errors.flat().filter(message => !/Failed to load resource|ERR_/.test(message)), [], 'page errors');
      console.log('ok  ', name);
    } catch (error) {
      failed++;
      console.log('FAIL', name, '\n    ', error.stack.split('\n').slice(0, 14).join('\n     '));
    }
    for (const context of contexts) await context.close();
  };
  // Three at a time: each check has its own pages.
  const queue = [...wanted];
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await run(queue.shift()); }));
  await browser.close();
  if (failed || !wanted.length) { console.log(`${failed} of ${wanted.length} failed`); process.exit(1); }
})();
