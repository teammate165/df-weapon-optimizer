// The "Find a build" workflow (docs/superpowers/specs/2026-12-28-intuitive-workflow-design.md). Needs an export served by
// tools/serve_github_pages_preview.py; set STATIC_SITE_URL.
//   node tests/find_build_browser.cjs [part of a check's name]
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {openWorkshop, replacedButtons, workshopReady: ready} = require('./site_check.cjs');
const assert = require('node:assert/strict');

const url = process.env.STATIC_SITE_URL || 'http://127.0.0.1:8770/find-build/';

const widths = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [390, 844]];
// The panel has measured the gun, and nothing is running.
const settled = page => page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' &&
  document.querySelector('#find-musts').getAttribute('aria-busy') === 'false', null, {timeout: 60000});
const gun = async (page, name) => {
  await page.click('[data-choose-weapon]:visible');
  await page.fill('#weapon-search', name);
  await page.click('#weapon-list [data-weapon]');
  await page.waitForFunction(wanted => document.querySelector('[data-weapon-name]').textContent.startsWith(wanted), name);
  await settled(page);
};
const texts = (page, selector) => page.$$eval(selector, all => all.filter(e => e.offsetParent).map(e => e.textContent.trim()));
const firePart = (page, name) => page.locator('#fire-rows button', {hasText: name});
const picked = page => page.$$eval('#fire-rows [aria-pressed=true]', all => all.map(row => row.querySelector('span').firstChild.textContent));
// What the next search asks for, without running it.
const nextSearch = async page => {
  await page.evaluate(() => {
    if (window.posted) return;
    window.posted = [];
    const post = Worker.prototype.postMessage;
    // The grey tops ask small questions of their own (reach.js): not searches.
    const probe = request => request?.max_only && request.preset === 'custom' && request.time_limit_seconds === 10;
    Worker.prototype.postMessage = function (message, ...rest) { if (probe(message?.request)) return post.call(this, message, ...rest); if (message?.weights || message?.request?.fixed || message?.action === 'optimize') window.posted.push(message); return post.call(this, message, ...rest); };
  });
  await page.evaluate(() => { window.posted.length = 0; });
  await page.click('#generate');
  await page.waitForFunction(() => window.posted.length || document.querySelector('.search-feedback.error'));
  const request = await page.evaluate(() => { const find = value => value && typeof value === 'object' ? value.fixed && value.weapon_id ? value : Object.values(value).map(find).find(Boolean) : undefined; return find(window.posted) ?? null; });
  const error = await page.evaluate(() => document.querySelector('.search-feedback.error')?.textContent);
  while (await page.isVisible('#cancel-generate')) { await page.click('#cancel-generate').catch(() => {}); await page.waitForTimeout(100); }
  if (await page.isVisible('#change-settings')) await page.click('#change-settings');
  return {request, error};
};
// The highest value the grey text of an empty minimum names, once it is known.
const topOf = async (page, id) => {
  await page.waitForFunction(id => /^up to /.test(document.getElementById(id).placeholder), id, {timeout: 10000});
  return Number((await page.getAttribute('#' + id, 'placeholder')).replace(/[^\d.]/g, ''));
};
// Every question about the tops is answered.
const topsSettled = async page => { await page.waitForTimeout(400); await page.waitForFunction(() => document.querySelector('#minimum-fields').getAttribute('aria-busy') === 'false', null, {timeout: 15000}); };
const operations = async (page, name) => { await gun(page, name); await page.click('[data-mode=sol]'); await settled(page); };
// With a typed budget.
const budgeted = async (page, name) => { await operations(page, name); await page.uncheck('#auto-budget'); };
// The settings marked as clashing, and what the page says of them once it has worked them out.
const marked = page => page.$$eval('[data-clash]', all => all.map(e => e.id || e.closest('[id]').id));
const clash = async page => { await page.waitForFunction(() => /clash\.|does that\./.test(document.querySelector('#clash').textContent), null, {timeout: 60000}); return page.textContent('#clash'); };
const limit = async (page, id, value) => { if (!await page.isVisible('#add-limit')) await page.click('#more-options > summary'); await page.click('#add-limit'); await page.selectOption('#stat-picker', id); await page.fill('#limit-' + id, String(value)); };
// M250 in Operations with three settings that cannot hold together. Prices are live: null if they ever can.
const clashing = async page => {
  await budgeted(page, 'M250');
  await limit(page, 'adsTime', 250);
  await topsSettled(page);
  if (await topOf(page, 'min-velocity') < 900) return null;
  await page.fill('#min-velocity', '900');
  await page.click('#generate');
  await page.waitForFunction(() => !document.querySelector('#clash').hidden || document.querySelector('#result-price'), null, {timeout: 60000});
  return await page.isVisible('#clash') ? clash(page) : null;
};
// The web font arrives late, and the stand-in is wider.
const clipped = page => page.evaluate(() => document.fonts.ready.then(() => ({
  sideways: [...document.querySelectorAll('html, body, .panel, #optimizer-panel, #builder-panel, .gun-canvas, dialog[open], .browse-list')].filter(e => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className || e.tagName),
  cut: [...document.querySelectorAll('button, legend, h2, h3, h4, dt, dd, .weapon-facts span, .weapon-facts strong, .budget *, .slot-tile strong, .slot-tile small, .gun-button strong')]
    .filter(e => e.checkVisibility() && getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3)).map(e => `${e.id || e.className || e.tagName}: ${e.textContent.trim().slice(0, 40)}`),
})));

const checks = {
  async 'Auto budget: on by default in Operations, and the typed budget waits'({open}) {
    const page = await open();
    assert(await page.isHidden('#auto-budget'), 'Detonation');
    await operations(page, 'MP5');
    assert.deepEqual([await page.isChecked('#auto-budget'), await page.isDisabled('#budget-0'), await page.inputValue('#budget-0')], [true, true, '500000']);
    const coordinate = () => page.$eval('#optimizer-search-method option[value=coordinate_passes]', o => o.disabled);
    await page.click('[data-goal=recoil]');
    assert.equal(await coordinate(), true, 'Coordinate passes cannot do it');
    let {request} = await nextSearch(page);
    assert.deepEqual([request.auto_budget, request.budget], [true, 10000000]);
    assert(await page.isDisabled('#budget-0'), 'still greyed out after a search');
    await page.uncheck('#auto-budget');
    assert.deepEqual([await page.isDisabled('#budget-0'), await coordinate()], [false, false]);
    ({request} = await nextSearch(page));
    assert.equal(request.auto_budget, undefined);
    assert(request.budget > 0 && request.budget < 500000, 'the typed budget less the gun');
    // An empty field is no obstacle, nor is a gun dearer than the number in it.
    for (const value of ['', '1']) {
      await page.uncheck('#auto-budget');
      await page.fill('#budget-0', value);
      await page.check('#auto-budget');
      assert(await page.isHidden('#budget-conflict'));
      const {request, error} = await nextSearch(page);
      assert.deepEqual([error, request?.auto_budget], [undefined, true], `budget "${value}"`);
    }
    // A phone in the longest language: the whole number shows.
    await page.setViewportSize({width: 390, height: 844});
    await page.selectOption('#language', 'vi');
    await settled(page);
    assert(await page.$eval('#budget-0', e => e.clientWidth) >= 110, 'the number is cut off');
    await page.selectOption('#language', 'en');
    await settled(page);
    await page.setViewportSize({width: 1440, height: 900});
    await page.hover('[data-rule-info=auto-budget-help]');
    assert.match(await page.textContent('#optimizer-score-tooltip'), /^ Auto budget.*No price cap\./s);
    await page.click('[data-mode=bd]');
    await settled(page);
    assert.equal((await nextSearch(page)).request.auto_budget, undefined, 'Detonation keeps its mod budget');
  },

  async 'Auto budget: Min, Balanced and Max, cheapest first'({open}) {
    const page = await open(), number = text => Number(text.replace(/[^\d]/g, ''));
    await operations(page, 'MP5');
    for (const [goal, gained] of [['allround', /Felt recoil × speed is [\d.]+% of that build's/], ['recoil', /Recoil feels [\d.]+% weaker\./]]) {
      await page.click(`[data-goal=${goal}]`);
      await page.click('#generate');
      await page.waitForSelector('.result-picker', {timeout: 60000});
      assert.deepEqual(await page.$$eval('.result-picker button', all => all.map(b => b.firstChild.textContent)), ['Min', 'Balanced', 'Max']);
      assert.equal(await page.$eval('.result-picker [aria-pressed=true]', b => b.firstChild.textContent), 'Balanced');
      const prices = (await page.$$eval('.result-picker small', all => all.map(e => e.textContent))).map(number);
      assert(prices[0] < prices[1] && prices[1] < prices[2], prices.join());
      assert.match(await page.textContent('#find-picks'), /Auto budget/);
      for (const [i, label] of ['Min', 'Balanced', 'Max'].entries()) {
        await page.locator('.result-picker button', {hasText: label}).click();
        assert.equal(number(await page.textContent('#result-price strong')), prices[i], 'a plain price');
        assert.equal(await page.locator('#result-price > i').count(), 0, 'no budget bar');
        assert.match(await page.textContent('.solution-context'), goal === 'allround' ? /Certified/ : /Proven optimal/);
        assert.doesNotMatch(await page.textContent('.solution-context'), /none does better/);
        if (!i) { assert.equal(await page.locator('#auto-step').count(), 0); continue; }
        const step = await page.textContent('#auto-step');
        assert(step.startsWith(`Costs ${(prices[i] - prices[i - 1]).toLocaleString('en-US')} more than ${['Min', 'Balanced'][i - 1]}.`), step);
        assert.match(step, gained);
      }
      if (goal === 'allround') assert.match(await page.textContent('#all-round-claim'), /^Trades within 3% of the best\. No cheaper build comes within 1\.7%\.$/);
      await page.click('#change-settings');
    }
  },

  async 'Auto budget: the budget is never blamed for a clash'({open}) {
    const page = await open();
    await operations(page, 'MP5');
    await topsSettled(page);
    await limit(page, 'adsTime', 1);
    await page.click('#generate');
    const text = await clash(page);
    assert.doesNotMatch(text, /[Bb]udget/);
    assert(!(await marked(page)).includes('budget-0'));
  },

  async 'opens on Find a build; changing the gun keeps the tab'({open}) {
    const page = await open();
    await settled(page);
    assert.equal(await page.getAttribute('#optimizer-tab', 'aria-selected'), 'true');
    assert(await page.isVisible('#generate'));
    assert.deepEqual(await texts(page, 'button.primary'), ['Find best build']);
    await gun(page, 'AKM');
    assert.equal(await page.getAttribute('#optimizer-tab', 'aria-selected'), 'true');
    await page.click('#builder-tab');
    await gun(page, 'MP5');
    assert.equal(await page.getAttribute('#builder-tab', 'aria-selected'), 'true');
    // The next visit starts where this one ended.
    await page.reload();
    await ready(page);
    assert.match(await page.textContent('[data-weapon-name]'), /^MP5/);
  },

  async 'every gun name fits on one line'({open}) {
    for (const [width, height] of [[1920, 1080], [1024, 768], [390, 844]]) {
      const page = await open({viewport: {width, height}});
      await settled(page);
      const long = await page.evaluate(async () => {
        const {weapons} = await (await fetch('data/catalog.json')).json(), label = document.querySelector('#choose-weapon strong');
        return weapons.map(w => w.name).filter(name => { label.textContent = name; return label.scrollWidth > label.clientWidth + 1 || label.getClientRects()[0].height > 34; });
      });
      assert.deepEqual(long, [], `${width}px`);
    }
  },

  async 'the gun bar never changes height'({open}) {
    for (const [width, height, language] of [[1440, 900, 'en'], [390, 844, 'en'], [1366, 768, 'vi'], [390, 844, 'vi']]) {
      const page = await open({viewport: {width, height}});
      await settled(page);
      await page.selectOption('#language', language);
      await page.waitForFunction(code => document.documentElement.lang === code, language);
      if (language === 'vi') await page.click('[data-mode=sol]');  // the longest prices
      await settled(page);
      const bar = async () => { if (width < 761) await page.click('[data-pane=weapon]'); return page.$eval('.gun-bar', b => b.offsetHeight); };
      const before = await bar();
      await page.click('#builder-tab');
      assert.equal(await bar(), before, 'on Edit by hand');
      await page.click('[data-slot="2"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-part-changes] .loss, [data-part-changes] .benefit').length > 3);
      await page.click('#parts-list :nth-child(3 of [data-part])');
      await page.waitForSelector('#equip:not([hidden]):not([disabled])');
      assert.equal(await bar(), before, `with a preview at ${width}px`);
      assert.match(await page.textContent('#status'), /^(Trying|Đang thử) /);
      const message = await page.$eval('#status', s => s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1);
      assert(message, 'the message is not cut');
      assert.deepEqual((await clipped(page)).cut.filter(text => /^(STRONG|SPAN|budget)/.test(text)), [], `the bar's numbers at ${width}px`);
    }
  },

  ...Object.fromEntries(['en', 'vi', 'zh-Hans'].map(language => [`nothing is cut or scrolls sideways (${language})`, async ({open}) => {
    for (const [width, height] of widths) {
      const page = await open({viewport: {width, height}});
      await page.selectOption('#language', language);
      await page.waitForFunction(code => document.documentElement.lang === code, language);
      for (const name of ['M4A1', 'QCQ171']) {
        await gun(page, name);
        for (const pane of width < 761 ? ['parts', 'weapon', 'stats'] : [null]) {
          if (pane) await page.click(`[data-pane=${pane}]`);
          assert.deepEqual(await clipped(page), {sideways: [], cut: []}, `${name} at ${width}px ${pane ?? ''}`);
        }
        if (width < 761) await page.click('[data-pane=parts]');
        await page.click('#builder-tab');
        assert.deepEqual(await clipped(page), {sideways: [], cut: []}, `${name} by hand at ${width}px`);
        await page.click('#optimizer-tab');
      }
    }
  }])),

  async 'the language changes every text, and guns are found by either name'({open}) {
    const page = await open();
    await settled(page);
    const english = await texts(page, 'button, legend, h2, h3, h4, dt');
    await page.selectOption('#language', 'vi');
    await page.waitForFunction(() => document.documentElement.lang === 'vi');
    await settled(page);
    assert.equal(await page.textContent('#generate'), 'Tìm cấu hình tốt nhất');
    const same = (await texts(page, 'button, legend, h2, h3, h4, dt')).filter(text => /[a-z]{3}/.test(text) && english.includes(text));
    assert.deepEqual(same.filter(text => !/^(M4A1|WASM|Laser)/.test(text)), []);
    assert.equal(await page.evaluate(() => ['Vietnam', 'undefined', '{'].some(word => document.body.innerText.includes(word))), false);
    // Rules read ids, not texts: the picks still reach the search.
    await page.click('#fire-rows button:nth-of-type(2)');
    await settled(page);
    const {request} = await nextSearch(page);
    assert.equal(request.fixed.length, 1);
    await page.click('[data-choose-weapon]:visible');
    await page.fill('#weapon-search', 'akm');
    assert((await texts(page, '#weapon-list [data-weapon]')).length);
    await page.keyboard.press('Escape');
    // The choice is remembered, and going back is complete.
    await page.reload();
    await ready(page);
    assert.equal(await page.getAttribute('html', 'lang'), 'vi');
    await page.selectOption('#language', 'en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.equal(await page.textContent('#generate'), 'Find best build');
  },

  async 'fire-rate picks combine, swap and bring the part they need'({open}) {
    const page = await open();
    const fire = async name => { await gun(page, name); return texts(page, '#fire-rows button > span:first-child'); };
    for (const name of ['CI-19', 'QCQ171', 'M700', 'SVCH']) {
      const rows = await fire(name);
      assert(rows.length > 1, name);
      const count = rows.length - 1, stock = await page.textContent('#fire-rate');
      for (let i = 1; i <= count; i++) {
        const row = page.locator('#fire-rows button').nth(i), before = await picked(page);
        const alone = (await row.locator('span').last().textContent()).trim();
        await row.click();
        await settled(page);
        const now = await picked(page), own = await row.locator('span').first().evaluate(span => span.firstChild.textContent);
        assert(now.includes(own), `${name}: ${own} is on`);
        if (before[0] === 'Stock parts') assert.equal(await page.textContent('#fire-rate'), alone, `${name}: ${own} alone`);
        assert.deepEqual(await page.$$eval('.slot-tile.locked', tiles => tiles.length > 0), true, 'its slot is kept');
      }
      await page.click('#fire-rows [data-fire=""]');
      await settled(page);
      assert.deepEqual(await picked(page), ['Stock parts'], name);
      assert.equal(await page.textContent('#fire-rate'), stock, name);
      assert.equal(await page.$$eval('.slot-tile.locked, .slot-tile.mounted', tiles => tiles.length), 0, `${name}: nothing left behind`);
    }
    // A firing schedule shows its first and sustained rate, in the list, the heading and the summary.
    await fire('M250');
    const ramp = firePart(page, 'Monolith');
    assert.equal((await ramp.locator('span').last().textContent()).trim(), '450→626 rpm');
    await ramp.click();
    await settled(page);
    assert.equal(await page.textContent('#fire-rate'), '450→626 rpm');
    assert.match(await page.textContent('#search-says'), /^Keeps 450→626 rpm\./);
    assert.match(await page.textContent('#weapon-facts'), /450→626 rpm/);
    // The longest one, on a phone and in the longest language.
    for (const [width, height] of [[1024, 768], [390, 844]]) {
      const small = await open({viewport: {width, height}, locale: 'vi-VN'});
      await gun(small, 'AN-94');
      assert.match(await small.textContent('#weapon-facts'), /1.800→600/);
      assert.deepEqual((await clipped(small)).cut.filter(text => /→/.test(text)), [], `${width}px`);
    }
  },

  async 'fire-rate parts combine in either order, or the last one pressed wins'({open}) {
    const page = await open();
    const cases = [['M250', 'Monolith', 'Silent Suppressor', true], ['MCX LT', 'SUR Heat Shield', 'Silent Suppressor', false],
      ['M700', 'Integrally Suppressed', 'Silent Suppressor', false]];
    for (const [name, a, b, together] of cases) for (const order of [[a, b], [b, a]]) {
      await gun(page, name);
      const on = part => firePart(page, part).getAttribute('aria-pressed');
      for (const part of order) { await firePart(page, part).click(); await page.waitForFunction(text => [...document.querySelectorAll('#fire-rows button')].find(row => row.textContent.includes(text)).getAttribute('aria-pressed') === 'true', part); await settled(page); }
      assert.deepEqual([await on(order[0]), await on(order[1])], [String(together), 'true'], `${name}: ${order}`);
      if (together) {
        assert.equal(await page.textContent('#fire-rate'), '392→544 rpm');
        assert.equal((await nextSearch(page)).request.fixed.length, 2);
        // Without the magazine the suppressor goes back to the barrel.
        await firePart(page, a).click();
        await page.waitForFunction(text => [...document.querySelectorAll('#fire-rows button')].find(row => row.textContent.includes(text)).getAttribute('aria-pressed') === 'false', a);
        await settled(page);
        assert.equal(await on(b), 'true');
        assert(await page.isVisible('[data-slot="2/6"].mounted'));
      }
      await page.click('#fire-rows [data-fire=""]');
      await settled(page);
      assert.deepEqual(await picked(page), ['Stock parts']);
    }
  },

  async 'a part both kept and excluded is said before the search'({open}) {
    const page = await open(), warning = page.locator('#builder-panel [data-conflict]');
    await page.click('#builder-tab');
    await page.click('[data-slot="2/6"]');
    const conflict = async () => {
      if (await page.getAttribute('#keep-slot', 'aria-pressed') !== 'true') await page.click('#keep-slot');
      await page.click('#forbid-part');
      assert(await warning.isVisible());
    };
    await page.dblclick('#parts-list :nth-child(2 of [data-part])');
    await page.waitForSelector('[data-slot="2/6"].mounted');
    await ready(page);
    assert(await warning.isHidden());
    await conflict();
    assert.match(await warning.textContent(), /is both kept and excluded/);
    await warning.locator('[data-allow]').click();
    assert(await warning.isHidden());
    assert.equal(await page.textContent('#forbid-part'), 'Exclude');
    await conflict();
    await page.click('#optimizer-tab');
    assert(await page.isVisible('#optimizer-panel [data-conflict]'));
    await page.click('#optimizer-panel [data-release]');
    assert(await page.isHidden('#optimizer-panel [data-conflict]'));
    assert.equal(await page.$$eval('.slot-tile.locked', tiles => tiles.length), 0);
  },

  async 'kept parts over the budget are said before the search'({open}) {
    const page = await open(), warning = page.locator('#budget-conflict');
    await page.click('[data-mode="sol"]:visible');
    await settled(page);
    await page.click('#builder-tab');
    await page.click('[data-slot="2/6"]');
    await page.dblclick('#parts-list :nth-child(2 of [data-part])');
    await page.waitForSelector('[data-slot="2/6"].mounted');
    await ready(page);
    if (await page.getAttribute('#keep-slot', 'aria-pressed') !== 'true') await page.click('#keep-slot');
    await page.click('#optimizer-tab');
    await page.uncheck('#auto-budget');
    await page.fill('#budget-0', '100000000');
    assert(await warning.isHidden());
    await page.fill('#budget-0', '1000');
    assert.match(await warning.textContent(), /cost at least [\d,]+\. Your budget is 1,000\./);
    // The amount named is enough: at it the warning goes.
    const least = (await warning.textContent()).match(/at least ([\d,]+)/)[1].replaceAll(',', '');
    await page.fill('#budget-0', least);
    assert(await warning.isHidden());
    await page.fill('#budget-0', String(least - 1));
    assert(await warning.isVisible());
  },

  async 'a magazine size that the kept slot rules out is said before the search'({open}) {
    const page = await open(), warning = page.locator('#size-conflict');
    await settled(page);
    await page.click('#size-options [data-size="45"]');
    assert(await warning.isHidden());
    await page.click('#builder-tab');
    await page.click('[data-slot="5"]');
    await page.click('#keep-slot');
    await page.click('#optimizer-tab');
    assert.match(await warning.textContent(), /^45 rounds won't fit while you keep: Magazine\.$/);
    assert.match((await nextSearch(page)).error, /45 rounds won't fit/);
    await page.click('#size-options [data-size="30"]');
    assert(await warning.isHidden());
  },

  async 'a search without a build says what to loosen'({open}) {
    const page = await open();
    await page.click('[data-mode="sol"]:visible');
    await page.uncheck('#auto-budget');
    await settled(page);
    // One credit less than the gun with its cheapest suppressor, at the page's own (live) prices.
    await page.click('[data-rule="require-suppressor"] [data-on="1"]');
    await page.fill('#budget-0', '1');
    const least = (await page.textContent('#budget-conflict')).match(/at least ([\d,]+)/)[1].replaceAll(',', '');
    await page.fill('#budget-0', String(least - 1));
    await page.click('#generate');
    assert.match(await clash(page), /^Budget [\d,]+ and Suppressed clash\.$/);
    assert.deepEqual(await marked(page), ['budget-0', 'suppressor-field']);
    assert.equal(await page.textContent('#results'), '');
    assert.equal(await page.textContent('#status'), 'No build meets all your limits.', 'a finished search did not run out of time');
    await page.click('#more-options > summary');
    await page.fill('#minimum-control', '100');
    assert.match(await page.textContent('#find-picks'), /1 stat limit/, 'the results name the hidden limits');
  },

  async 'the gun picture survives lost images'({open}) {
    const seen = new Map(), status = page => page.waitForFunction(() => { const {status} = document.querySelector('#gun-assembly').dataset; return status !== 'loading' && status; }, null, {timeout: 60000}).then(value => value.jsonValue());
    let lose = (url, tries) => tries === 1;
    const page = await open({prepare: context => context.route(/weapon-pictures\/\d/, route => {
      const url = route.request().url(), tries = (seen.get(url) ?? 0) + 1;
      seen.set(url, tries);
      return lose(url, tries) ? route.abort() : route.continue();
    })});
    assert.equal(await status(page), 'ready', 'each image is asked for again');
    // One part's image never comes: the rest of the gun is drawn, without a note, and the next change asks again.
    const first = new Set(seen.keys());
    lose = url => !first.has(url);
    await page.click('#builder-tab');
    await page.click('[data-slot="2/6"]');
    await page.click('#parts-list :nth-child(2 of [data-part])');
    await page.waitForSelector('#equip:not([disabled])');
    assert.equal(await status(page), 'partial');
    assert(await page.isVisible('#gun-assembly') && await page.isHidden('#gun-image'));
    assert.equal(await page.textContent('#gun-image-caption'), '');
    lose = () => false;
    await page.click('#cancel-preview');
    await page.click('#parts-list :nth-child(2 of [data-part])');
    await page.waitForSelector('#equip:not([disabled])');
    assert.equal(await status(page), 'ready');
    // The Monolith's slots belong to a hidden barrel; every part is still drawn.
    await gun(page, 'M250');
    await page.click('#optimizer-tab');
    await firePart(page, 'Monolith').click();
    await settled(page);
    assert.equal(await status(page), 'ready');
    assert.equal(await page.textContent('#gun-image-caption'), '');
    // Nothing comes: the stock picture, as before.
    lose = () => true;
    await gun(page, 'AKM');
    assert.equal(await status(page), 'fallback');
  },

  async 'More options is in view on a 1920x1080 screen'({open}) {
    // What a maximized browser leaves of the screen, with a bookmarks bar.
    const page = await open({viewport: {width: 1920, height: 911}});
    const over = () => page.evaluate(() => document.querySelector('#more-options > summary').getBoundingClientRect().bottom - document.querySelector('.opt-footer').getBoundingClientRect().top);
    for (const [language, name] of [['en', 'M4A1'], ['en', 'M250'], ['vi', 'PKM']]) {
      await page.selectOption('#language', language);
      await operations(page, name);
      await page.fill('#min-velocity', '9999');
      await page.waitForSelector('#min-velocity[aria-invalid=true]');
      const px = await over();
      assert(px <= 0, `${name} ${language}: ${px}px under the search button`);
    }
    // Opened, it scrolls to what it holds.
    await page.click('#more-options > summary');
    await page.waitForFunction(() => document.querySelector('#minimum-control').getBoundingClientRect().bottom < document.querySelector('.opt-footer').getBoundingClientRect().top, null, {timeout: 3000});
  },

  async 'the search is told the picks'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    const plain = (await nextSearch(page)).request;
    assert.equal(plain.one_of, undefined);
    assert(plain.forbidden_item_ids.length, 'fire-rate parts are left out until they are picked');
    await firePart(page, 'Silent Suppressor').click();
    await settled(page);
    await page.click('#size-options [data-size="60"]');
    assert.match(await page.textContent('#search-says'), /^Keeps 696 rpm\. 60 rounds\. Any sight/);
    const {request} = await nextSearch(page);
    assert.equal(request.fixed.length, 1);
    assert.equal(request.one_of.length, 2, 'either 60-round magazine');
    assert(!request.forbidden_item_ids?.includes(request.fixed[0].itemId));
    // The stock size has no part of its own on some guns, so the other sizes are left out instead.
    await page.click('#size-options [data-size="30"]');
    const stock = (await nextSearch(page)).request;
    assert.equal(stock.one_of, undefined);
    assert(request.one_of.every(id => stock.forbidden_item_ids.includes(id)));
    // Another gun or mode starts without the old picks.
    await page.click('[data-mode=mp]');
    await settled(page);
    assert.deepEqual(await texts(page, '#size-options [aria-pressed=true]'), ['Any']);
    assert.deepEqual(await picked(page), ['Stock parts']);
    assert.equal((await nextSearch(page)).request.fixed.length, 0);
  },

  async 'the search asks for every pick'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('[data-mode=sol]');
    await settled(page);
    await page.uncheck('#auto-budget');
    const plain = (await nextSearch(page)).request;
    assert.deepEqual([plain.stat_limits, plain.suppressed, plain.one_of, plain.minimum_stats], [undefined, undefined, undefined, {}]);
    await page.click('#size-options [data-size="60"]');
    await page.click('#no-sight');
    await page.click('[data-rule="require-suppressor"] [data-on]:not([data-on=""])');
    await page.click('[data-rule="exclude-lasers"] [data-on]:not([data-on=""])');
    await page.click('#more-options summary');
    await page.fill('#minimum-control', '40');
    await page.click('#add-limit');
    await page.selectOption('#stat-picker', 'adsTime');
    await page.fill('#limit-adsTime', '400');
    const {request} = await nextSearch(page);
    assert.deepEqual(request.stat_limits, {adsTime: 400});
    assert.deepEqual(request.minimum_stats, {control: 40});
    assert.equal(request.suppressed, true);
    assert.equal(request.one_of.length, 2, 'either 60-round magazine');
    assert(request.budget > 0 && request.budget < 500000, 'the gun is paid from the budget');  // its price is live
    assert.equal(request.budget, plain.budget);
    assert.deepEqual(request.fixed, []);
    const added = request.forbidden_item_ids.filter(id => !plain.forbidden_item_ids.includes(id)).length;
    assert(plain.forbidden_item_ids.every(id => request.forbidden_item_ids.includes(id)), 'fire-rate parts stay out');
    assert(added > 30, `sights, lasers and the other magazines are left out: ${added}`);
    assert(!request.one_of.some(id => request.forbidden_item_ids.includes(id)));
  },

  async 'a stopped Warfare search keeps its build'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('[data-mode=mp]');
    await settled(page);
    await page.click('[data-goal=recoil]');
    await page.click('#generate');
    await page.waitForFunction(() => /Best so far/.test(document.querySelector('#results').textContent), null, {timeout: 20000});
    await page.click('#cancel-generate');
    await page.waitForFunction(() => /^Search stopped|failed/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#status'), /^Search stopped\. These are the best builds/);
  },

  async 'minimums show the top'({open}) {
    const page = await open();
    await operations(page, 'M4A1');
    assert(await topOf(page, 'min-velocity') > 500);
    assert(await topOf(page, 'min-range') > 20);
    // Not both tops at once on this gun: the other field follows.
    await operations(page, 'Desert Eagle');
    const velocity = await topOf(page, 'min-velocity'), range = await topOf(page, 'min-range');
    await page.fill('#min-velocity', String(velocity));
    await topsSettled(page);
    assert(await topOf(page, 'min-range') < range, 'the range falls with the velocity at its top');
    assert.equal(await page.getAttribute('#min-velocity', 'aria-invalid'), 'false', 'the shown top is allowed');
  },

  async 'a top of the picks before is never shown'({open}) {
    // Slow answers: the mode changes while one is on its way.
    const page = await open({prepare: context => context.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) { message?.request?.time_limit_seconds === 10 ? setTimeout(() => post.call(this, message, ...rest), 1200) : post.call(this, message, ...rest); };
    })});
    await gun(page, 'M4A1');
    await page.click('[data-mode=mp]');
    await settled(page);
    await page.waitForTimeout(600);
    await page.click('[data-mode=sol]');
    await settled(page);
    await page.evaluate(() => { const field = document.querySelector('#min-velocity'); window.shown = []; new MutationObserver(() => window.shown.push(field.placeholder)).observe(field, {attributeFilter: ['placeholder']}); });
    await topsSettled(page);
    const last = await page.getAttribute('#min-velocity', 'placeholder');
    assert.match(last, /^up to /);
    assert.deepEqual((await page.evaluate(() => window.shown)).filter(text => text !== 'None' && text !== last), []);
  },

  async 'a minimum over the top waits'({open}) {
    const page = await open();
    await operations(page, 'M4A1');
    const top = await topOf(page, 'min-velocity');
    await page.fill('#min-velocity', String(top + 1));
    await page.waitForSelector('#min-velocity[aria-invalid=true]');
    assert.match(await page.textContent('#min-velocity-note'), /^This gun reaches [\d.,]+ m\/s at most with your picks\.$/);
    await page.click('#generate');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'min-velocity');
    assert(await page.isHidden('#cancel-generate'), 'no search starts');
    assert.equal(await page.inputValue('#min-velocity'), String(top + 1), 'the number is left as typed');
    await page.fill('#min-velocity', String(top));
    await page.waitForSelector('#min-velocity[aria-invalid=false]');
    await page.click('#generate');
    await page.waitForSelector('#result-price', {timeout: 90000});
    assert(parseFloat((await page.textContent('.weapon-facts')).match(/Velocity\s*([\d.,]+)/)[1].replace(',', '')) >= Math.floor(top));
  },

  async 'picks change the top'({open}) {
    const tops = async (page, wait) => {
      await operations(page, 'M4A1');
      if (wait) await topsSettled(page);
      await page.click('[data-rule="require-suppressor"] [data-on]:not([data-on=""])');
      await topsSettled(page);
      return [await topOf(page, 'min-velocity'), await topOf(page, 'min-range')];
    };
    const [early, late] = await Promise.all([tops(await open(), false), tops(await open(), true)]);
    assert.deepEqual(early, late);
  },

  async 'no top, still a search'({open}) {
    // The second worker, the one that asks for the tops, never starts.
    const page = await open({prepare: context => context.addInitScript(() => {
      const Real = Worker; let made = 0;
      window.Worker = function (...args) { if (++made === 2) { const dead = new Real('data:text/javascript,'); setTimeout(() => dead.onerror?.(new ErrorEvent('error', {message: 'blocked'}))); dead.postMessage = () => {}; return dead; } return new Real(...args); };
      window.Worker.prototype = Real.prototype;
    })});
    await settled(page);
    await topsSettled(page);
    assert.equal(await page.getAttribute('#min-velocity', 'placeholder'), 'None');
    assert.equal((await nextSearch(page)).request.stat_limits, undefined);
  },

  async 'minimums reach the search'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.fill('#min-velocity', '600');
    await page.fill('#min-range', '30');
    assert.match(await page.textContent('#search-says'), /At least 600 m\/s bullet speed\. At least 30 m range\./);
    // Pressed at once, before the tops are known.
    assert.deepEqual((await nextSearch(page)).request.stat_limits, {velocity: 600, effectiveRange: 30});
    await page.click('[data-mode=sol]');
    await settled(page);
    assert.equal(await page.inputValue('#min-velocity'), '600', 'the mode keeps them');
    await gun(page, 'AKM');
    assert.deepEqual([await page.inputValue('#min-velocity'), await page.inputValue('#min-range')], ['', '']);
    // With both over their own tops, both are told so.
    await page.fill('#min-velocity', '9999');
    await page.fill('#min-range', '9999');
    await page.waitForSelector('#min-velocity[aria-invalid=true]');
    await page.waitForSelector('#min-range[aria-invalid=true]');
  },

  async 'a clash is marked'({open}) {
    const page = await open();
    const says = await clashing(page);
    if (!says) return console.log('     skipped: today\'s prices let the M250 meet all three');
    const marks = await marked(page);
    assert(marks.includes('min-velocity') && marks.includes('limit-adsTime'), marks.join());
    assert(marks.every(id => ['min-velocity', 'limit-adsTime', 'budget-0'].includes(id)), marks.join());
    assert(await page.isVisible('#limit-adsTime'), 'More options is open');
    assert(await page.isVisible('#min-velocity'), 'the settings are open again');
    const velocity = Number(says.match(/velocity reaches ([\d.,]+) m\/s at most/i)[1].replace(',', '')), ads = Number(says.match(/ADS time gets down to ([\d.,]+) ms at best/)[1]);
    assert(velocity < 900 && ads > 250, says);
    // What it names is true.
    await page.fill('#min-velocity', String(velocity));
    assert.deepEqual([await marked(page), await page.isHidden('#clash')], [[], true], 'a changed setting clears the marks');
    await page.click('#generate');
    await page.waitForSelector('#result-price', {timeout: 90000});
  },

  async 'a mark goes when its setting, the gun or the language changes'({open}) {
    const page = await open();
    if (!await clashing(page)) return;
    await page.fill('#minimum-control', '1');
    assert((await marked(page)).length, 'another setting leaves the marks');
    await page.selectOption('#language', 'vi');
    await page.waitForFunction(() => document.querySelector('#clash').hidden);
    assert.deepEqual([await marked(page), await page.textContent('#clash')], [[], '']);
    await page.selectOption('#language', 'en');
    await page.fill('#minimum-control', '');
    // Changed while the clash is being worked out: nothing is marked afterwards.
    await page.click('#generate');
    await page.waitForFunction(() => /Finding which/.test(document.querySelector('#clash').textContent), null, {timeout: 60000});
    await page.fill('#min-velocity', '');
    await topsSettled(page);
    await page.waitForTimeout(1500);
    assert.deepEqual([await marked(page), await page.isHidden('#clash')], [[], true]);
  },

  async 'no build and no clash to name still says so'({open}) {
    const page = await open({viewport: {width: 390, height: 844}, prepare: context => context.addInitScript(() => {
      // Every question fails.
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) { message?.request?.time_limit_seconds === 10 ? setTimeout(() => this.onmessage({data: {id: message.id, error: 'blocked'}})) : post.call(this, message, ...rest); };
    })});
    await operations(page, 'M4A1');
    await page.fill('#min-velocity', '99999');
    await page.click('#generate');
    await page.waitForFunction(() => document.querySelector('#clash').textContent === 'No build meets all your limits.', null, {timeout: 20000});
    assert(await page.isVisible('#clash'));
    assert.deepEqual(await marked(page), []);
    await page.fill('#min-velocity', '');
    assert(await page.isHidden('#clash'));
  },

  async 'a clash shows small numbers as typed'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('[data-mode=mp]');
    await settled(page);
    await limit(page, 'hipMaxSpread', 1.95);
    await page.click('#generate');
    const says = await clash(page), best = Number(says.match(/gets down to ([\d.]+)/)[1]);
    assert.match(says, /^Maximum hip spread 1\.95\s?°: no build/);
    assert(best > 1.95 && best < 2.05, says);
    await page.fill('#limit-hipMaxSpread', String(best));
    await page.click('#generate');
    await page.waitForSelector('#results .solution-actions', {timeout: 60000});
  },

  async 'a clash blames the fire-rate part, not the magazine size it gives'({open}) {
    const page = await open();
    await gun(page, 'M250');
    await page.click('[data-mode=mp]');
    await settled(page);
    await firePart(page, 'HVK Monolith').click();
    await settled(page);
    await page.click('#size-options [data-size="150"]');
    await limit(page, 'adsTime', 190);
    await page.click('#generate');
    assert.match(await clash(page), /450→626 rpm/);
    assert((await marked(page)).includes('fire-rows'));
  },

  async 'a timeout names nothing'({open}) {
    const page = await open({prepare: context => context.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (!message?.request?.fixed || message.request.time_limit_seconds === 10) return post.call(this, message, ...rest);
        setTimeout(() => this.onmessage({data: {id: message.id, result: {weapon_id: message.request.weapon_id, mode: message.request.mode, preset: 'recoil', search_method: 'rust',
          results: [{label: 'Max', status: 'unresolved', reason: 'The search stopped before it found a build.'}], solver: {name: 'rust', infeasible: false, exhausted: false, phases: []}}}}));
      };
    })});
    await operations(page, 'M4A1');
    await page.fill('#min-velocity', '600');
    await page.click('#generate');
    await page.waitForFunction(() => /No matching build was found in time/.test(document.querySelector('#status').textContent));
    await page.waitForTimeout(500);
    assert.deepEqual([await page.isHidden('#clash'), await marked(page)], [true, []]);
  },

  async 'the minimums fit at every width and language'({open}) {
    for (const [width, height] of widths) {
      const page = await open({viewport: {width, height}});
      for (const language of ['en', 'vi', 'zh-Hans']) {
        await page.selectOption('#language', language);
        await operations(page, 'M4A1');
        await page.fill('#min-velocity', '9999');
        await page.waitForSelector('#min-velocity[aria-invalid=true]');
        const found = await clipped(page);
        assert.deepEqual([found.sideways, found.cut.filter(text => /^(min-|minimum|operations|budget)/.test(text))], [[], []], `${width} ${language}`);
      }
    }
  },

  async 'a kept magazine of another size is explained'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('[data-slot="5"]');
    await page.waitForFunction(() => /rounds/.test(document.querySelector('#parts-list').textContent));
    await page.locator('#parts-list [data-part]', {hasText: '45'}).first().dblclick();
    await page.waitForSelector('[data-slot="5"].mounted');
    await ready(page);
    await page.click('#keep-slot');
    await page.click('#optimizer-tab');
    assert.match(await page.textContent('#search-says'), /Keeps your magazine/);
    await page.click('#size-options [data-size="60"]');
    const {request, error} = await nextSearch(page);
    assert.equal(request, null);
    assert.match(error, /holds 45 rounds, but you asked for 60/);
    assert(await page.isVisible('#size-options'), 'the size can be changed right there');
  },

  async 'a kit that moves the optic slot still takes a sight, and is a fire-rate pick'({open}) {
    const page = await open();
    await gun(page, 'PKM');
    await firePart(page, 'Bullpup').click();
    await settled(page);
    assert.match(await firePart(page, 'Bullpup').textContent(), /no firing delay/);
    await page.click('#choose-sight');
    await page.waitForFunction(() => { const cards = [...document.querySelectorAll('#sight-list [data-part]')]; return cards.length && cards.every(card => !/Comparing/.test(card.textContent)); }, null, {timeout: 10000});
    await page.click('#sight-list [data-part]');
    await settled(page);
    assert.deepEqual(await page.$$eval('.slot-tile.locked', tiles => tiles.map(tile => tile.dataset.slot).sort()), ['2', '69/11']);
    assert.equal(await page.getAttribute('#choose-sight', 'aria-pressed'), 'true');
    // Without the kit the slot is back on the gun.
    await firePart(page, 'Stock parts').click();
    await settled(page);
    await page.click('#choose-sight');
    await page.click('#sight-list [data-part]');
    await settled(page);
    assert.deepEqual(await page.$$eval('.slot-tile.locked', tiles => tiles.map(tile => tile.dataset.slot)), ['11']);
  },

  async 'a sight and its risers are picked, kept and cleared together'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    const locked = () => page.$$eval('.slot-tile.locked', tiles => tiles.map(tile => tile.dataset.slot).sort());
    const box = () => page.$eval('#sight-dialog', d => { const {x, y, width, height} = d.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(); });
    await page.click('#choose-sight');
    const listed = async (atMost = Infinity) => {
      await page.waitForFunction(most => { const n = document.querySelectorAll('#sight-list [data-part]').length; return document.querySelector('#sight-dialog').open && n && n < most; }, atMost, {timeout: 5000});
      return (await texts(page, '#sight-list [data-part]')).length;
    };
    const all = await listed(), start = await box();
    // The comparison numbers arrive in place: a button redrawn while it is pressed would lose the click.
    assert.equal(await replacedButtons(page, {trigger: '#sight-mount button', list: '#sight-list', buttons: '#sight-dialog :is([data-mount], [data-part])'}), 0);
    // Closing changes nothing.
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('#sight-dialog', d => d.open), false);
    assert.deepEqual(await texts(page, '#sight-field [aria-pressed=true]'), ['Any']);
    await page.click('#choose-sight');
    await listed();
    await page.locator('#sight-mount button', {hasText: 'Multi-Purpose'}).click();
    await page.waitForSelector('#sight-stack:not([hidden])');
    const one = await listed(all);
    await page.locator('#sight-stack button').nth(1).click();
    const few = await listed(one);
    assert(few < one && one < all, `${few} of ${all} sights fit on two risers`);
    assert.equal(await box(), start, 'the window keeps its place and size');
    await page.fill('#sight-search', 'zzz');
    assert.equal(await box(), start);
    await page.fill('#sight-search', '');
    await page.click('#sight-list [data-part]');
    await page.waitForFunction(() => document.querySelectorAll('.slot-tile.locked').length === 3);
    assert.match(await page.textContent('#choose-sight'), /on Multi-Purpose Tactical Riser \+ /);
    // Another sight on the gun itself replaces all three.
    await page.click('#choose-sight');
    await page.locator('#sight-mount button').first().click();
    await page.click('#sight-list [data-part]');
    await page.waitForFunction(() => document.querySelectorAll('.slot-tile.locked').length === 1);
    assert.deepEqual(await locked(), ['11']);
    await ready(page);
    await page.click('#any-sight');
    await page.waitForFunction(() => !document.querySelector('.slot-tile.locked, .slot-tile.mounted'));
    assert.deepEqual(await texts(page, '#sight-field [aria-pressed=true]'), ['Any']);
  },

  async 'no sight: the search leaves every sight out'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('#choose-sight');
    await page.waitForSelector('#sight-list [data-part]');
    await page.click('#sight-list [data-part]');
    await page.waitForSelector('#choose-sight[aria-pressed=true]');
    await ready(page);
    await page.click('#no-sight');
    await page.waitForFunction(() => !document.querySelector('.slot-tile.locked, .slot-tile.mounted'));
    assert.deepEqual(await texts(page, '#sight-field [aria-pressed=true]'), ['No sight']);
    assert.match(await page.textContent('#search-says'), /No sight\./);
    await page.click('#generate');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Search complete.', null, {timeout: 60000});
    assert.match(await page.textContent('#find-picks'), /No sight/);
    assert(await page.$('.slot-tile.mounted'), 'a build was found');
    assert.equal(await page.$('.slot-tile.mounted[data-slot="11"]'), null, 'no sight on the optic slot');
    await page.click('#change-settings');
    await page.click('#any-sight');
    assert.deepEqual(await texts(page, '#sight-field [aria-pressed=true]'), ['Any']);
  },

  async 'a sight asked for before the gun is measured opens its window'({open}) {
    const page = await open();
    await page.click('#choose-weapon');
    // Both presses land before the worker can answer.
    await page.evaluate(() => {
      const panel = document.querySelector('#find-musts');
      new MutationObserver((_, watch) => { if (panel.getAttribute('aria-busy') === 'true') { watch.disconnect(); document.querySelector('#choose-sight').click(); window.early = !document.querySelector('#sight-dialog').open; } })
        .observe(panel, {attributes: true});
      document.querySelector('#weapon-list [data-weapon="18010000006"]').click();
    });
    await page.waitForFunction(() => document.querySelector('#sight-dialog').open && document.querySelector('#sight-list [data-part]'));
    assert.equal(await page.evaluate(() => window.early), true);
  },

  async 'blocked storage, a gone gun or a missing language still opens the page'({open}) {
    const blocked = await open({prepare: page => page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('blocked', 'SecurityError'); }});
    })});
    await settled(blocked);
    assert.equal(await blocked.textContent('#generate'), 'Find best build');
    const old = await open({prepare: page => page.addInitScript(() => {
      localStorage.setItem('df-weapon-optimizer.last', JSON.stringify({weapon: 'gone', mode: 'gone'}));
      localStorage.setItem('df-weapon-optimizer.language', '"xx"');
    })});
    await settled(old);
    assert(await old.isVisible('[data-mode=bd][aria-pressed=true]'));
    assert.equal(await old.textContent('[data-weapon-name]'), 'M4A1 Assault Rifle');
    const lost = await open({prepare: async page => {
      await page.addInitScript(() => localStorage.setItem('df-weapon-optimizer.language', '"vi"'));
      await page.route('**/languages/vi.js*', route => route.abort());
      await page.route('**/client_names_vi.json*', route => route.abort());
    }});
    await settled(lost);
    assert.equal(await lost.textContent('#generate'), 'Find best build');
  },

  async 'Saved builds saves the found build on screen, not the gun before the search'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await page.click('#choose-sight');
    await page.waitForSelector('#sight-list [data-part]');
    await page.click('#sight-list [data-part]');
    await page.waitForSelector('#choose-sight[aria-pressed=true]');
    await ready(page);
    await page.click('#generate');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Search complete.', null, {timeout: 60000});
    await page.waitForFunction(() => document.querySelectorAll('.slot-tile.mounted').length > 3);
    const shown = await page.$$eval('#build-parts li', rows => rows.length);
    await page.click('#open-saved-builds');
    assert.match(await page.textContent('#save-build-context'), new RegExp(`, ${shown} attachments$`));
    await page.click('#save-build-form [type=submit]');
    await page.click('[data-load-build]');
    await page.waitForFunction(() => !document.querySelector('#saved-builds-dialog').open);
    assert.equal(await page.$$eval('.slot-tile.mounted', tiles => tiles.length), shown, 'every part comes back');
  },

  async 'a saved build comes back with its picks'({open}) {
    const page = await open();
    await gun(page, 'M4A1');
    await firePart(page, 'Silent Suppressor').click();
    await settled(page);
    await page.click('#choose-sight');
    await page.click('#sight-list [data-part]');
    await page.waitForSelector('#choose-sight[aria-pressed=true]');
    await settled(page);
    const picks = () => page.$$eval('#find-musts [aria-pressed=true]', all => all.map(e => e.textContent));
    const before = await picks();
    await page.click('#open-saved-builds');
    await page.click('#save-build');
    await page.waitForSelector('[data-load-build]');
    await page.keyboard.press('Escape');
    await page.click('#reset');
    await settled(page);
    assert.deepEqual(await picked(page), ['Stock parts']);
    await page.click('#open-saved-builds');
    await page.click('[data-load-build]');
    await page.waitForFunction(() => !document.querySelector('#saved-builds-dialog').open);
    await page.click('#optimizer-tab');
    await settled(page);
    assert.deepEqual(await picks(), before);
  },

  async 'a quick reload does not flash the page'({open}) {
    const page = await open();
    await settled(page);
    await page.click('#builder-tab');
    await page.click('[data-slot="5"]');
    await page.waitForSelector('#parts-list [data-part]');
    const frames = await page.evaluate(async () => {
      const seen = [], look = () => seen.push([document.body.getAttribute('aria-busy'), getComputedStyle(document.querySelector('#reset')).opacity, document.querySelector('#status').textContent]);
      document.querySelector('#allow-legacy').click();
      look();
      while (document.body.getAttribute('aria-busy') === 'true') { await new Promise(requestAnimationFrame); look(); }
      return seen;
    });
    assert.equal(frames[0][0], 'true', 'the build reloads');
    assert.deepEqual(frames.filter(([, opacity, status]) => opacity !== '1' || status), []);
  },

  async 'guns are grouped by class and coloured by Detonation tier'({open}) {
    const page = await open();
    await settled(page);
    const groups = () => page.$$eval('#weapon-list > *', all => all.reduce((groups, e) => {
      if (e.matches('h3')) groups.push({name: e.textContent, guns: []});
      else groups.at(-1).guns.push({id: e.dataset.weapon, tier: Number(e.querySelector('.tier')?.textContent.match(/\d/)[0] ?? 0), edge: getComputedStyle(e).borderLeftColor});
      return groups;
    }, []));
    await page.click('#choose-weapon');
    const shop = await groups();
    assert.deepEqual(shop.map(group => group.name), ['Assault rifles', 'Submachine guns', 'Shotguns', 'Machine guns', 'Marksman rifles', 'Sniper rifles', 'Pistols', 'Special weapons']);
    const guns = shop.flatMap(group => group.guns);
    assert.equal(guns.length, await page.evaluate(async () => (await (await fetch('data/catalog.json')).json()).weapons.length));
    for (const group of shop) {
      assert.equal(new Set(group.guns.map(gun => gun.id.slice(0, 4))).size, 1, group.name);
      const tiers = group.guns.map(gun => gun.tier);
      assert(tiers.every(Boolean));
      assert.deepEqual(tiers, [...tiers].sort());
    }
    // One colour a tier.
    assert.equal(new Set(guns.map(gun => gun.edge)).size, new Set(guns.map(gun => gun.tier)).size);
    assert.equal(new Set(guns.map(gun => gun.tier + gun.edge)).size, new Set(guns.map(gun => gun.tier)).size);
    // A class can be searched, and classes without a match leave no heading.
    await page.fill('#weapon-search', 'pistols');
    assert.deepEqual((await groups()).map(group => group.name), ['Pistols']);
    await page.click('#weapon-dialog button:has-text("Close")');
    // Tiers belong to the Detonation shop.
    await page.click('[data-mode=sol]');
    await settled(page);
    await page.click('#choose-weapon');
    const market = await groups();
    assert.equal(market.length, 8);
    assert(market.every(group => group.guns.every(gun => !gun.tier)));
  },

  async 'fields a gun has no use for are hidden'({open}) {
    const page = await open();
    await gun(page, 'Compound Bow');
    for (const id of ['size-field', 'suppressor-field', 'laser-field']) assert.equal(await page.isVisible('#' + id), false, id);
    await gun(page, 'QBZ95-1');
    assert(await page.isVisible('#choose-sight'), 'its sight needs another part first');
    await page.click('#choose-sight');
    await page.waitForSelector('#sight-list [data-part]');
  },

  // Pressing a card focuses it, which repaints its stat text; the click must still land.
  async 'a press on the stat text of a card selects the part'({open}) {
    const page = await open();
    await page.click('#builder-tab');
    assert.equal(await replacedButtons(page, {trigger: '[data-slot="2/6"]', list: '#parts-list'}), 0);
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
      await context.route('**/build', route => route.abort());  // A save asks the live Worker for a code.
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
      console.log('FAIL', name, '\n    ', [...error.stack.split('\n').slice(0, 14), ...errors.flat()].join('\n     '));
    }
    for (const context of contexts) await context.close();
  };
  // Three at a time: each check has its own pages.
  const queue = [...wanted];
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await run(queue.shift()); }));
  await browser.close();
  if (failed || !wanted.length) { console.log(`${failed} of ${wanted.length} failed`); process.exit(1); }
})();
