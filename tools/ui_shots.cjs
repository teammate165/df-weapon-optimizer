// Screenshots of the Workshop's main states at each supported width, with the layout checks a glance misses:
// clipped text, sideways page scroll, more than one visible primary button, console errors.
//
//   STATIC_SITE_URL=http://127.0.0.1:8770/<export>/ node tools/ui_shots.cjs [name filter]
//
// Images go to .scratch/ui-shots/<state>-<width>.png. Exits 1 when a state fails or a check finds something.
const {mkdirSync} = require('node:fs');
const {join} = require('node:path');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {openWorkshop, openSettings, pickGoal, pickMode} = require('../tests/site_check.cjs');

const url = process.env.STATIC_SITE_URL || 'http://127.0.0.1:8770/github-pages-site/';
const out = join(__dirname, '../.scratch/ui-shots');
const filter = process.argv[2] ?? '';

const settle = async page => {
  await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false');
  await page.waitForTimeout(1200);  // portraits and the weapon image load after the model
};
const generate = async page => {
  await openSettings(page);
  await page.selectOption('#solver-time-limit', '5');
  await page.click('#generate');
  await page.waitForSelector('[data-apply]', {timeout: 45000});
  await settle(page);
};
const STATES = {
  find: async () => {},
  operations: page => pickMode(page, 'sol'),
  recoil: async page => {
    if (await page.isVisible('[data-pane=weapon]')) await page.click('[data-pane=weapon]');
    await page.click('#pattern-view');
  },
  stats: page => page.click('[data-pane=stats]'),
  options: openSettings,
  sight: page => page.click('#choose-sight'),
  custom: async page => {
    await openSettings(page);
    await pickGoal(page, 'custom');
    await page.selectOption('#custom-objective-add', 'adsTime');
    await page.click('#add-limit');
  },
  hand: page => page.click('#builder-tab'),
  preview: async page => {
    await page.click('#builder-tab');
    await page.click('[data-slot="2"]');
    await page.click('#parts-list :nth-child(3 of [data-part])');
    await page.mouse.move(5, 5);  // away from the comparison card
  },
  results: generate,
  // A full tuned build: the most sockets, and a slot with calibration sliders.
  tuned: async page => {
    await generate(page);
    await page.click('[data-apply]');
    await settle(page);
    await page.click('.slot-tile:has(.tile-tune)');
  },
};
const SIZES = {1920: 1080, 1440: 900, 1366: 768, 1280: 720, 1024: 768, 390: 844};
const WIDTHS = {stats: [390], recoil: [1440, 390], preview: [1440], custom: [1440, 1024], options: [1440, 390], results: [1440, 1024]};
const cases = Object.keys(STATES).flatMap(state => (WIDTHS[state] ?? Object.keys(SIZES).map(Number))
  .map(width => ({name: `${state}-${width}`, act: STATES[state], width}))).filter(c => c.name.includes(filter));

const inspect = () => {
  const seen = e => e.offsetParent && getComputedStyle(e).visibility !== 'hidden';
  const texts = '.part-card,.part-copy,.part-changes,#stats dt,#stats dd,button,.weapon-facts,.weapon-facts strong,#cap';
  const problems = [...document.querySelectorAll(texts)]
    .filter(e => seen(e) && getComputedStyle(e).display !== 'inline' &&
      (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2))
    .map(e => `clipped ${e.id || e.className || e.tagName}: ${e.textContent.trim().slice(0, 40)}`);
  const primary = [...document.querySelectorAll('button.primary')].filter(seen).map(e => e.textContent);
  if (primary.length > 1) problems.push(`primary buttons: ${primary.join(', ')}`);
  if (document.documentElement.scrollWidth > innerWidth) problems.push('page scrolls sideways');
  return problems;
};

(async () => {
  if (!cases.length) throw Error(`No state matches "${filter}": ${Object.keys(STATES).join(', ')}`);
  mkdirSync(out, {recursive: true});
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  let failed = false;
  const queue = [...cases];
  // Each search uses several threads, so four pages at a time.
  const worker = async () => {
    for (let c; (c = queue.shift());) {
      let problems;
      try {
        const {page, errors} = await openWorkshop(browser, url, {width: c.width, height: SIZES[c.width]});
        await c.act(page);
        await settle(page);
        await page.screenshot({path: join(out, `${c.name}.png`)});
        problems = [...await page.evaluate(inspect), ...errors];
        await page.close();
      } catch (error) { problems = [`failed: ${error.message.slice(0, 300)}`]; }
      failed ||= problems.length > 0;
      console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${c.name}${problems.map(p => `\n        ${p}`).join('')}`);
    }
  };
  try { await Promise.all([worker(), worker(), worker(), worker()]); } finally { await browser.close(); }
  console.log(`${cases.length} screenshots in ${out}`);
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error.message); process.exitCode = 1; });
