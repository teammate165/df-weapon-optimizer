// Workshop UI regressions from the 2026-12-02 live-site audit. Needs an export
// served by tools/serve_github_pages_preview.py; set STATIC_SITE_URL.
//   node tests/builder_ui_browser.cjs
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {requireSite,selectWeapon,openSettings,pickGoal,pickMode,workshopReady:ready}=require('./site_check.cjs');
const assert = require('node:assert/strict');

const url = process.env.STATIC_SITE_URL || 'http://127.0.0.1:8770/github-pages-site/';

// Every visible socket tile sits inside the workbench and no two tiles overlap.
const tileLayout = () => {
  const canvas = document.querySelector('#gun-canvas').getBoundingClientRect();
  const tiles = [...document.querySelectorAll('#gun-canvas .slot-tile')]
    .filter(tile => tile.offsetParent).map(tile => ({name: tile.querySelector('strong').textContent, box: tile.getBoundingClientRect()}));
  const overlaps = [];
  for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) {
    const a = tiles[i].box, b = tiles[j].box;
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(tiles[i].name + ' / ' + tiles[j].name);
  }
  const canvasEl = document.querySelector('#gun-canvas');
  const outside = tiles.filter(({box}) => box.left < canvas.left - 1 || box.right > canvas.right + 1 ||
    box.top < canvas.top - 1 - canvasEl.scrollTop || box.bottom > canvas.top + canvasEl.scrollHeight + 1).map(t => t.name);
  return {count: tiles.length, overlaps, outside};
};

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  const errors = [], checks = [];
  try {
    for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [1024, 768]]) {
      const page = await browser.newPage({viewport: {width, height}});
      page.on('pageerror', e => errors.push(e.message));
      await requireSite(url);await page.goto(url,{waitUntil:'domcontentloaded'}); await ready(page);
      const layout = await page.evaluate(tileLayout);
      assert.deepEqual(layout.overlaps, [], `${width}x${height} overlapping socket tiles`);
      assert.deepEqual(layout.outside, [], `${width}x${height} socket tiles outside the workbench`);
      assert(layout.count >= 17, `${width}x${height} shows every M4A1 socket (${layout.count})`);
      // Side panels never scroll sideways, in either search method.
      await openSettings(page);
      await pickGoal(page, 'recoil');
      for (const method of ['coordinate_passes', 'exact_ordinary_staged']) {
        await page.selectOption('#optimizer-search-method', method);
        const sideways = await page.$$eval('.side-pane, #optimizer-panel, #builder-panel', panes => panes.filter(p => p.offsetParent && p.scrollWidth > p.clientWidth + 1).map(p => p.id || p.className));
        assert.deepEqual(sideways, [], `${width}x${height} ${method} horizontal scroll`);
      }
      // The time budget keeps a usable width.
      const budget = await page.$eval('#solver-time-limit', s => s.getBoundingClientRect().width);
      assert(budget > 100, `${width}x${height} search budget width ${budget}`);
      await page.close();
    }
    checks.push('desktop/laptop/tablet socket rails reachable without overlap');

    // Keep and Exclude push the cards below down; the pressed part stays under the pointer, except at the top, where no gap may open.
    const scrolled = await browser.newPage({viewport: {width: 1440, height: 900}});
    await scrolled.goto(url, {waitUntil: 'domcontentloaded'}); await ready(scrolled);
    await scrolled.click('#builder-tab');
    await scrolled.click('[data-slot="3"]');
    await scrolled.waitForFunction(() => document.querySelector('#parts-list [data-part]') && !document.querySelector('#parts-list').textContent.includes('Comparing stats'));
    const list = scrolled.locator('#parts-list');
    const press = async (id, where) => {
      const [before, after, gap] = await list.evaluate((el, id) => new Promise(done => {
        const card = () => el.querySelector(`[data-part="${id}"]`), before = card().getBoundingClientRect().top;
        const look = () => card().matches('.selected') && card().nextElementSibling.id === 'part-actions'
          ? done([before, card().getBoundingClientRect().top, parseFloat(getComputedStyle(el).paddingTop)]) : requestAnimationFrame(look);
        card().click(); look();
      }), id);
      assert.equal(gap, 0, `${where}: a gap opened above the list`);
      return after - before;
    };
    const ids = await list.evaluate(el => [...el.querySelectorAll('[data-part]')].map(card => card.dataset.part));
    for (const n of [1, 3, 0, 2]) assert(await press(ids[n], `top of the list, part ${n}`) <= 1, `part ${n} moved down`);
    // The second press of a double press equips the pressed part, also when Keep and Exclude have moved under the pointer.
    await press(ids[0], 'back to the equipped part');
    const landedOn = await list.evaluate((el, id) => new Promise(done => {
      const card = () => el.querySelector(`[data-part="${id}"]`), box = card().getBoundingClientRect();
      const at = {clientX: box.left + 30, clientY: box.bottom - 8, detail: 1, bubbles: true, cancelable: true};
      const click = () => { const hit = document.elementFromPoint(at.clientX, at.clientY); hit.dispatchEvent(new PointerEvent('pointerdown', at)); hit.dispatchEvent(new MouseEvent('click', at)); return hit.closest('button')?.id; };
      const look = () => card().matches('.selected') ? done(click()) : requestAnimationFrame(look);
      click(); look();
    }), ids[2]);
    assert.equal(landedOn, 'keep-slot', 'the second press lands on Keep');
    await scrolled.waitForSelector(`#parts-list [data-part="${ids[2]}"].equipped`);
    assert.equal(await scrolled.getAttribute('#keep-slot', 'aria-pressed'), 'false', 'a double press does not keep the slot');
    await list.evaluate(el => { el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2); });
    const midPart = await list.evaluate(el => [...el.querySelectorAll('[data-part]')]
      .find(card => card.getBoundingClientRect().top > el.getBoundingClientRect().top + 100).dataset.part);
    const moved = await press(midPart, 'middle of the list');
    assert(Math.abs(moved) <= 1, `middle of the list: the pressed part moved by ${moved}`);
    // The last part: Equip and Cancel shorten the list, which must not hide the part, its Keep and Exclude, or the second press.
    const last = ids.at(-1), toEnd = () => list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    // Pauses between the presses: none (Equip is still greyed out), short, long. The second is held while the list redraws.
    for (const [fromBottom, pause, hold] of [[68, 0, 0], [40, 0, 0], [8, 0, 0], [68, 120, 0], [40, 120, 0], [8, 250, 0], [40, 0, 400]]) {
      await toEnd();
      const box = await scrolled.locator(`#parts-list [data-part="${last}"]`).boundingBox(), at = [box.x + 40, box.y + box.height - fromBottom];
      await scrolled.mouse.click(...at);
      await scrolled.waitForSelector(`[data-part="${last}"].selected + #part-actions`);
      const hidden = await list.evaluate(el => document.querySelector('#part-actions').getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
      assert(hidden <= 1, `the last part's Keep and Exclude are ${hidden}px below the list`);
      await scrolled.click('#cancel-preview');
      await scrolled.waitForTimeout(500);
      await toEnd();
      await scrolled.mouse.click(...at); await scrolled.waitForTimeout(pause);
      await scrolled.mouse.down({clickCount: 2}); await scrolled.waitForTimeout(hold); await scrolled.mouse.up({clickCount: 2});
      await scrolled.waitForSelector(`#parts-list [data-part="${last}"].equipped`, {timeout: 5000});
      await scrolled.dblclick(`#parts-list [data-part="${ids[2]}"]`);
      await scrolled.waitForSelector(`#parts-list [data-part="${ids[2]}"].equipped`);
      await scrolled.waitForTimeout(500);
    }
    await scrolled.close();
    const phone = await browser.newPage({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
    phone.on('pageerror', e => errors.push(e.message));
    await phone.goto(url, {waitUntil: 'domcontentloaded'}); await ready(phone);
    await phone.click('#builder-tab'); await phone.click('[data-pane=weapon]'); await phone.click('[data-slot="3"]');
    await phone.click('.mobile-nav [data-pane=parts]');
    const tapped = phone.locator('#parts-list [data-part]:not(.equipped)').last(), part = await tapped.getAttribute('data-part');
    await tapped.scrollIntoViewIfNeeded();
    const spot = await tapped.boundingBox(), tap = () => phone.touchscreen.tap(spot.x + 40, spot.y + spot.height / 2);
    await tap(); await phone.waitForTimeout(120); await tap();
    await phone.waitForSelector(`#parts-list [data-part="${part}"].equipped`, {timeout: 5000});
    await phone.close();
    checks.push('a pressed part stays where it is, no gap above the list, a double press equips');

    const mobile = await browser.newPage({viewport: {width: 390, height: 844}});
    mobile.on('pageerror', e => errors.push(e.message));
    await mobile.goto(url, {waitUntil: 'domcontentloaded'}); await ready(mobile);
    await mobile.click('[data-pane=weapon]');
    const visible = id => mobile.evaluate(id => getComputedStyle(document.getElementById(id)).display !== 'none', id);
    assert.equal(await visible('slots-top'), false, 'Core attachments hides rails & optics');
    assert.equal(await visible('slots-bottom'), true);
    assert.deepEqual((await mobile.evaluate(tileLayout)).overlaps, []);
    await mobile.click('.slot-groups [data-slot-group=accessories]');
    assert.equal(await visible('slots-top'), true, 'Rails & optics shows the accessory rows');
    assert.equal(await visible('slots-bottom'), false);
    assert.equal(await mobile.getAttribute('.slot-groups [data-slot-group=accessories]', 'aria-pressed'), 'true');
    await mobile.close();
    checks.push('mobile Core / Rails & optics toggle');

    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url, {waitUntil: 'domcontentloaded'}); await ready(page);
    const labels = await page.$$eval('#stats dt', rows => rows.map(row => row.textContent));
    assert(labels.length > 20);
    assert.deepEqual(labels.filter(label => /[a-z][A-Z]|_/.test(label)), [], 'stat labels come from the registry, not raw keys');
    // A card shows its two main rows until all are asked for.
    assert.deepEqual(await page.$$eval('.stat-overview', cards => cards.map(card => [...card.querySelectorAll('.stat-row')].filter(row => row.offsetParent).length <= 2)), [true, true, true, true]);
    await page.click('#all-stats');
    // Values line up: within a card, every row's nth value starts at the same x.
    const edges = await page.$$eval('.stat-overview', cards => cards.map(card => [0, 1, 2].map(n => new Set([...card.querySelectorAll('.stat-row dl')]
      .map(dl => dl.children[n]).filter(Boolean).map(cell => Math.round(cell.getBoundingClientRect().left))).size)));
    assert(edges.flat().every(count => count <= 1), `stat value columns do not line up: ${JSON.stringify(edges)}`);
    const cut = await page.$$eval('#stats dt, #stats dd', cells => cells.filter(c => c.scrollWidth > c.clientWidth + 1).map(c => c.textContent));
    assert.deepEqual(cut, [], 'stat captions and values are not cut');
    checks.push('stats pane labels and value columns');

    // The weapon's own stats are large and sit beside its name, above the sockets, in both views.
    for (const view of ['#gun-view', '#pattern-view', '#gun-view']) {
      await page.click(view);
      const facts = await page.$$eval('.gun-bar #weapon-facts>div', cells => cells.map(cell => [cell.querySelector('span').firstChild.textContent.trim(),
        parseFloat(getComputedStyle(cell.querySelector('strong')).fontSize) >= 20 && cell.getBoundingClientRect().height > 0]));
      assert.deepEqual(facts, ['Damage', 'Fire rate', 'Velocity', 'Magazine', 'Range'].map(label => [label, true]), view);
    }
    checks.push('weapon stats beside the weapon name');
    assert.equal(await page.isVisible('#price-note'), false, 'Detonation has no market prices');

    // Header and About: one About entry point with the four source links; no tab tag.
    assert.equal(await page.$('header .source-link'), null);
    assert.equal(await page.textContent('#optimizer-tab'), 'Find a build');
    const links = await page.$$eval('#source-notes-dialog .about-links a', anchors => anchors.map(a => a.href));
    assert.deepEqual(links, ['https://dfttk.com/demolition/builder', 'https://github.com/AVA-2568/delta-gun-tierlist', 'https://deltaforceapi.com/', 'https://github.com/teammate165/df-weapon-optimizer']);
    checks.push('About links and header');

    // Picking a slot puts the cursor in the search box; Enter previews the top match.
    await page.click('[data-slot="2/6"]');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'part-search');
    await page.keyboard.type('compensator');
    const top = await page.getAttribute('#parts-list [data-part]', 'data-part');
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => document.querySelector(`[data-part="${id}"]`)?.getAttribute('aria-pressed') === 'true', top);
    await page.click('#forbid-part');
    assert(await page.$eval(`[data-part="${top}"]`, card => card.classList.contains('excluded')));
    assert.notEqual(await page.$eval('#forbid-part', b => getComputedStyle(b).color), await page.$eval('#keep-slot', b => getComputedStyle(b).color));
    await page.click('#forbid-part');
    await page.click('#cancel-preview');
    checks.push('slot search focus, Enter preview, exclusion marker');

    // Keep on a part being tried equips and keeps it, also when the slot already keeps another part.
    await page.fill('#part-search', '');
    for (const n of [2, 3]) {
      const card = page.locator(`#parts-list :nth-child(${n} of [data-part]):not(.equipped)`), id = await card.getAttribute('data-part');
      await card.click();
      await page.waitForSelector('#equip:not([disabled])');
      assert.equal(await page.getAttribute('#keep-slot', 'aria-pressed'), 'false');
      await page.click('#keep-slot');
      assert(await page.$eval(`[data-part="${id}"]`, el => el.classList.contains('equipped')));
      assert.equal(await page.getAttribute('#keep-slot', 'aria-pressed'), 'true');
      assert(await page.isHidden('#equip'));
    }
    await page.click('#reset');
    await ready(page);
    checks.push('keep equips the part being tried');

    // The empty row names what emptying the slot gives back, also while another part is equipped.
    for (const [slot, label] of [['1', 'Stock part'], ['11', 'No attachment']]) {
      await page.click(`[data-slot="${slot}"]`);
      const part = await page.getAttribute('#parts-list [data-part]:not([data-part=""])', 'data-part');
      await page.dblclick(`[data-part="${part}"]`);
      await page.waitForSelector(`[data-part="${part}"].equipped`);
      await page.waitForFunction(() => !/Comparing/.test(document.querySelector('#parts-list').textContent));
      assert.equal(await page.textContent('[data-part=""] .part-name'), label, `slot ${slot}`);
      await page.dblclick('[data-part=""]');
      await page.waitForSelector('[data-part=""].equipped');
    }
    checks.push('empty row of a replaced stock part');

    // Every sight riser's sight is a Raised sight in the raised row, including the
    // MEO Micro Sight Riser, whose sight socket reuses the Optic id (11/11).
    for (const [riser, raised] of [['13210000012', '11/41'], ['13210000013', '11/50'], ['13210000014', '11/11']]) {
      await page.click('[data-slot="11"]');
      await page.dblclick(`[data-part="${riser}"]`);
      await page.waitForSelector(`[data-slot="${raised}"]`);
      await ready(page);
      assert.deepEqual(await page.$eval(`[data-slot="${raised}"]`, tile => [tile.querySelector('strong').textContent, Boolean(tile.closest('.raised-sights'))]),
        ['Raised sight', true], `${riser} raised sight`);
    }
    await page.click('#reset');
    await ready(page);
    checks.push('sight risers: raised sight label and row');

    for (const [open, dialog] of [['[data-choose-weapon]:visible', '#weapon-dialog'], ['#open-saved-builds', '#saved-builds-dialog'], ['#open-source-notes', '#source-notes-dialog']]) {
      await page.click(open);
      assert(await page.$eval(dialog, d => d.open));
      await page.mouse.click(4, 4);
      assert.equal(await page.$eval(dialog, d => d.open), false, `${dialog} closes on backdrop click`);
      await page.click(open);
      await page.click(`${dialog} [data-dialog-close]`);
      assert.equal(await page.$eval(dialog, d => d.open), false, `${dialog} closes from its Close button`);
    }
    checks.push('dialogs: Close button and backdrop');

    // Calibration sits beside the parts list: the selected part's sliders, what its tuning changes, and Reset. No dialog.
    const primaries = () => page.$$eval('button.primary', all => all.filter(b => b.offsetParent).map(b => b.id || b.textContent));
    assert.equal(await page.$('#calibration-dialog, #open-calibration'), null);
    await page.click('[data-slot="1"]');
    assert(await page.$eval('#calibration', c => c.hidden), 'no calibration for an empty slot');
    assert.deepEqual(await primaries(), [], 'nothing to equip yet');
    const tunable = '[data-part="13030000109"]';
    await page.click(tunable);
    await page.waitForFunction(() => /Equip it to tune it/.test(document.querySelector('#tuning').textContent) && !document.querySelector('#calibration').hidden);
    assert.deepEqual(await primaries(), ['equip']);
    await page.click('#equip'); await ready(page);
    assert.deepEqual(await primaries(), []);
    const sliders = await page.$$('#tuning input[type=range]');
    assert(sliders.length > 0, 'the equipped part shows its sliders');
    // The stats these sliders can change are listed from the start, so a drag moves neither the slider nor the parts list.
    await page.waitForFunction(() => document.querySelector('#tuning-effects span'));
    assert.match(await page.textContent('#tuning-effects'), /^Default tuning/);
    const places = await page.evaluate(async () => {
      const wait = ms => new Promise(done => setTimeout(done, ms)), seen = new Set(), inputs = [...document.querySelectorAll('#tuning input')];
      const see = () => seen.add([...inputs.map(input => input.getBoundingClientRect().top), document.querySelector('#parts-list').clientHeight].map(Math.round).join());
      see();
      for (const input of inputs) {
        const start = input.value;
        for (const at of [...Array(11).keys()].map(i => Math.round(input.max * i / 10)).concat(start)) {
          input.value = at; input.dispatchEvent(new Event('input', {bubbles: true})); await wait(120); see();
        }
      }
      return [...seen];
    });
    assert.equal(places.length, 1, `a drag moved the sliders or the list: ${places.join(' | ')}`);
    await page.waitForFunction(() => /^Default tuning/.test(document.querySelector('#tuning-effects').textContent));
    const statsBefore = await page.textContent('#stats');
    // A quick drag: every position fires, and only the last one may stick.
    await sliders[0].evaluate(input => { for (const v of [input.min, input.max, input.min, input.max]) { input.value = v; input.dispatchEvent(new Event('input', {bubbles: true})); } });
    await page.waitForFunction(() => document.querySelector('#tuning-effects .benefit, #tuning-effects .loss'));
    await page.waitForFunction(() => /Tuning updated/.test(document.querySelector('#status').textContent));
    assert.notEqual(await page.textContent('#stats'), statsBefore, 'Performance follows the slider');
    assert.equal(await sliders[0].evaluate(input => input.value === input.max && input.isConnected), true, 'the slider stays put during live updates');
    const effects = await page.$$eval('#tuning-effects span:not(.same)', all => all.map(e => [e.className, e.textContent]));
    assert(effects.every(([tone, text]) => ['benefit', 'loss', 'neutral'].includes(tone) && /[+-]?\d/.test(text) && !/ [+-]?0( |$)/.test(text)), JSON.stringify(effects));
    const ads = effects.find(([, text]) => /^ADS time/.test(text));
    if (ads) assert.equal(ads[0], /\+/.test(ads[1]) ? 'loss' : 'benefit', 'a slower ADS is a loss');
    assert.match(await page.textContent('[data-slot="1"] .tile-tune'), /^Tuning /);
    // Another slot takes the section with it; coming back restores the tuning.
    await page.click('[data-slot="5"]');
    assert(await page.$eval('#calibration', c => c.hidden));
    await page.click('[data-slot="1"]');
    await page.waitForFunction(() => document.querySelector('#tuning-effects .benefit, #tuning-effects .loss'));
    await page.click('#reset-tuning');
    await page.waitForFunction(() => /^Default tuning/.test(document.querySelector('#tuning-effects').textContent) && /Tuning updated/.test(document.querySelector('#status').textContent));
    assert.equal(await page.textContent('#stats'), statsBefore, 'Reset tuning returns to the default stats');
    checks.push('calibration beside the parts list');

    // Attachment effects wrap: no part row or effect is cut, down to phone width.
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({width, height});
      if (width < 761) await page.click('[data-pane=weapon]');
      await page.click('[data-slot="4/8"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-part-changes] .benefit').length > 3);
      const clipped = await page.$$eval('#parts-list :is(.part-card,.part-copy,.part-name,.part-changes,.part-changes span)', all => all
        .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || e.scrollHeight > e.clientHeight + 2 && getComputedStyle(e).display !== 'inline' ||
          e.getBoundingClientRect().right > e.closest('.part-card').getBoundingClientRect().right + 1).map(e => e.textContent));
      assert.deepEqual(clipped, [], `${width}px: clipped attachment effects`);
    }
    await page.setViewportSize({width: 1440, height: 900});
    await page.click('#reset'); await ready(page);
    checks.push('attachment effects wrap');

    // A part's tooltip compares unit kick sizes, never the legacy kick ratio (weapons with kick data).
    await page.click('[data-slot="2/6"]');
    await page.hover('#parts-list :nth-child(3 of [data-part])');
    await page.waitForSelector('#part-tooltip table');
    const compared = await page.textContent('#part-tooltip');
    assert.match(compared, /random kick/); assert.doesNotMatch(compared, /Kick scale/);
    checks.push('tooltip kick rows');

    // Sub stat limits leave out fire rate and the gun kick scales; Custom keeps fire rate.
    await openSettings(page);
    assert.equal(await page.textContent('#detail-title'), 'Sub stat limits');
    const offered = async picker => page.$$eval(`${picker} option`, options => options.map(o => o.value));
    const retired = ids => ids.filter(id => ['fireRate', 'gunKickHorizontal', 'gunKickVertical'].includes(id));
    assert.deepEqual(retired(await offered('#stat-picker')), []);
    assert.deepEqual(retired(await offered('#custom-objective-add')), ['fireRate']);
    // Both menus group stats by family; a stat added to Custom follows its family's direction.
    const groups = picker => page.$$eval(`${picker} optgroup`, all => all.map(g => g.label));
    assert.deepEqual(await groups('#stat-picker'), ['Control', 'Handling', 'Stability', 'Accuracy', 'Range']);  // velocity and range themselves have fields on the panel
    const offers = selector => page.$$eval(`${selector} option`, all => all.map(o => o.value).filter(id => ['velocity', 'effectiveRange'].includes(id)));
    assert.deepEqual([await offers('#stat-picker'), await offers('#custom-objective-add')], [[], ['velocity', 'effectiveRange']]);
    assert.deepEqual(await groups('#custom-objective-add'), ['Control', 'Handling', 'Stability', 'Accuracy', 'Range', 'Weapon']);
    await pickGoal(page, 'custom');
    await page.selectOption('#custom-objective-add', 'adsTime');
    await page.click('#custom-objective-list .custom-objective-direction');
    await page.selectOption('#custom-objective-add', 'adsSpeed');
    assert.deepEqual(await page.$$eval('#custom-objective-list li', all => all.map(li => [li.dataset.stat, li.dataset.direction])), [['adsTime', 'higher'], ['adsSpeed', 'lower']]);
    assert(await page.$eval('#optimizer-weight-error', e => e.hidden), 'no conflict');
    for (let i = 0; i < 2; i++) await page.click('#custom-objective-list .custom-objective-remove');
    await pickGoal(page, 'recoil');
    assert.deepEqual(await primaries(), ['generate']);
    // The weight-limit checkbox sits on its label's line, and readouts do not look like buttons.
    await page.click('#optimizer-weights>summary');
    const box = await page.$eval('#optimizer-weight-limit', input => { const range = document.createRange(); range.selectNodeContents(input.parentElement.lastChild);
      const a = input.getBoundingClientRect(), b = range.getBoundingClientRect(); return Math.abs((a.top + a.bottom) - (b.top + b.bottom)) / 2; });
    assert(box <= 3, `checkbox is ${box}px off its label`);
    assert.deepEqual(await page.$$eval('.readout, #lock', els => els.map(e => [e.id, getComputedStyle(e).borderTopStyle])),
      [['kept-count', 'none'], ['excluded-count', 'none'], ['lock', 'solid'], ['solution-badge', 'none']]);
    checks.push('sub stat pickers, checkbox line, readout vs control');

    // Optimizer panel: kept/excluded counts and what the search says.
    await page.click('[data-slot="2/6"]');
    await page.dblclick('#parts-list :nth-child(2 of [data-part])');
    await ready(page);
    await page.click('#keep-slot');
    await page.click('#optimizer-tab');
    assert.equal(await page.textContent('#kept-count'), '1 slot kept');
    assert.equal(await page.textContent('#excluded-count'), '0 parts excluded');
    assert.equal(await page.textContent('#lock'), 'Release all kept');
    assert.equal(await page.textContent('#more-summary'), '1 slot kept');
    const says = () => page.textContent('#search-says');
    assert.doesNotMatch(await says(), /laser|Suppressed/);
    assert(!await page.isChecked('#exclude-lasers'));  // lasers allowed by default (user, 2026-12-27)
    assert.match(await page.textContent('#lasers-help'), /PEQ-2 Red Laser-Light Combo/);
    await page.click('[data-rule=exclude-lasers] [data-on="1"]');
    assert.match(await says(), /No lasers\./);
    await page.click('[data-rule=exclude-lasers] [data-on=""]');
    // Part rules: each i button shows the parts its switch covers; Suppressed only is off by default.
    assert(!await page.isChecked('#require-suppressor'));
    await page.click('[data-rule-info=suppressor-help]');
    assert.match(await page.textContent('#optimizer-score-tooltip'), /Whisper Tactical Suppressor/);
    await page.click('[data-rule=require-suppressor] [data-on="1"]');
    assert(await page.isChecked('#require-suppressor'));
    assert.match(await says(), /Suppressed\./);
    await page.click('[data-rule=require-suppressor] [data-on=""]');
    await page.click('#clear-optimizer-constraints');
    assert.equal(await page.textContent('#kept-count'), '0 slots kept');
    assert(await page.$eval('#clear-optimizer-constraints', b => b.hidden));
    await page.click('#reset');
    await ready(page);
    await page.click('#optimizer-tab');
    assert.equal(await page.$eval('#source-notes-dialog', d => d.textContent.includes('Model notes')), false, 'About has no model notes');
    checks.push('kept/excluded counts, Clear, what the search says; About without model notes');

    // Weapons without a kick of their own, even where a part brings one: kick is Not measured, both menus block it, and
    // a kick entry already in the Custom list stops Generate until it is removed.
    const kickOptions = picker => page.$$eval(`${picker} option`, all => all.filter(o => /^(random|spring)Kick/.test(o.value))
      .map(o => [o.value, o.disabled, o.textContent.includes('(no firing-kick data)')]));
    const kicks = blocked => ['randomKickHorizontal', 'randomKickVertical', 'springKickHorizontal', 'springKickVertical'].map(id => [id, blocked, blocked]);
    const weapon = await page.$eval('#weapon', e => e.value);
    const sorted = async picker => (await kickOptions(picker)).sort((a, b) => a[0].localeCompare(b[0]));
    assert.deepEqual(await sorted('#stat-picker'), kicks(false));
    assert.deepEqual(await sorted('#custom-objective-add'), kicks(false));
    await pickGoal(page, 'custom');
    await page.selectOption('#custom-objective-add', 'randomKickVertical');
    assert(await page.isEnabled('#generate'));
    for (const id of ['18060000009', '18070000003']) { // M700, .357 Revolver
      await selectWeapon(page, id);
      assert.match(await page.textContent('#stats'), /Random and spring kick\s*Not measured/);
      assert.deepEqual(await sorted('#stat-picker'), kicks(true));
      assert.deepEqual(await sorted('#custom-objective-add'), kicks(true).filter(([stat]) => stat !== 'randomKickVertical'));
      assert(await page.isDisabled('#generate'));
      assert.match(await page.textContent('#optimizer-weight-error'), /can't be searched by Vertical random kick/);
    }
    await page.click('#custom-objective-list .custom-objective-remove');
    await page.selectOption('#custom-objective-add', 'adsTime');
    assert(await page.isEnabled('#generate'));
    await page.click('#custom-objective-list .custom-objective-remove');
    await pickGoal(page, 'recoil');
    await selectWeapon(page, weapon);
    await openSettings(page);
    checks.push('unmeasured kick: stats card, both menus, Custom list');

    // Progress bar, folded settings, previewed result on the workbench.
    await page.selectOption('#optimizer-search-method', 'exact_ordinary_staged');
    await page.selectOption('#solver-time-limit', '5');
    await page.click('#generate');
    await page.waitForSelector('#results .search-progress progress[max="5"]');
    assert(await page.$eval('.opt-footer #cancel-generate', b => !b.hidden && b.getBoundingClientRect().bottom <= innerHeight));
    await page.waitForSelector('[data-apply]:enabled', {timeout: 180000});
    assert.deepEqual([await page.isVisible('#find-settings'), await page.isVisible('#find-done')], [false, true], 'settings fold when results arrive');
    assert.match(await page.textContent('#find-picks'), /^Detonation, Low Recoil/);
    const applyBox = await page.$eval('[data-apply]', b => { const r = b.getBoundingClientRect(), p = document.getElementById('optimizer-panel').getBoundingClientRect(); return {bottom: r.bottom, panel: p.bottom}; });
    assert(applyBox.bottom <= applyBox.panel, 'Apply build visible without scrolling');
    assert.deepEqual(await primaries(), ['Apply build'], 'one next action once a build can be applied');
    // The same search again would find the same build: the button in its place opens the settings.
    assert.deepEqual(await page.$$eval('.opt-footer button', all => all.filter(b => b.offsetParent).map(b => b.textContent)), ['Change search']);
    assert.equal(await page.$eval('.search-details', d => d.open), false);
    assert.match(await page.textContent('.search-details summary'), /^Search details, [\d.]+ s$/);
    assert.match(await page.textContent('.solution-context'), /Proven optimal|Best found/);
    // What the build gains and gives up: the points Performance shows, against the stock gun. The top line names the picks once.
    await page.waitForSelector('#build-parts li', {state: 'attached'});
    const gains = await page.$$eval('#result-gains li', rows => rows.map(row => [...row.children].map(e => e.textContent)));
    const performance = await page.$$eval('#stats .stat-overview', cards => cards.map(card => [card.querySelector('h3').textContent, card.querySelector('.overview-title>strong').firstChild.textContent, card.querySelector('.delta').textContent]));
    assert.deepEqual(gains.map(([label, points, change]) => [label, points.split(' → ')[1], change]), performance);
    assert.deepEqual(gains.map(([, points, change]) => points.split(' → ').map(Number).reduce((from, to) => Math.abs(to - from - Number(change)) <= 1)), [true, true, true, true]);
    assert.deepEqual([await page.isVisible('#search-says'), await page.isVisible('.solution-for')], [false, false], 'nothing said twice');
    assert.match(await page.textContent('#find-picks'), /\d+ rpm/);
    // The parts are on the tiles; the list to follow in the game is one press away, and stays open for the next build.
    assert.equal(await page.isVisible('#build-parts'), false);
    await page.click('#build-list summary');
    assert.equal(await page.$$eval('#build-parts li', rows => rows.length), Number((await page.textContent('#build-list summary')).match(/\d+/)[0]));
    if (await page.$('[data-result][aria-pressed=false]')) await page.click('[data-result][aria-pressed=false]');
    assert(await page.isVisible('#build-parts'));
    await page.click('#build-list summary');
    await page.waitForFunction(() => document.querySelector('#gun-canvas').classList.contains('solution-preview'));
    assert(await page.$$eval('#gun-canvas .slot-tile.changed', tiles => tiles.length) > 0, 'previewed attachments shown on tiles');
    // A full build adds sockets (the stock's cheek rest) that the default build lacks.
    for (const [width, height] of [[1366, 768], [1024, 768], [1440, 900]]) {
      await page.setViewportSize({width, height});
      const full = await page.evaluate(tileLayout);
      assert(await page.evaluate(() => { const top = s => document.querySelector(s).getBoundingClientRect(); return top('.gun-bar').bottom <= top('#gun-canvas').top + 1; }), `the gun bar sits above the gun at ${width}`);
      assert.deepEqual([full.overlaps, full.outside], [[], []], `${width}x${height} full build's socket tiles`);
    }
    assert(await page.$eval('#cap', cap => cap.classList.contains('preview')), 'the budget is the previewed build\'s');
    assert.equal(await page.$eval('#solution-badge', b => b.hidden), false);
    await page.click('.search-details summary');
    await page.hover('.result-score-info');
    assert.match(await page.textContent('#optimizer-score-tooltip'), /stock gun, which scores 0/);
    await page.click('#builder-tab');
    assert.equal(await page.$$eval('#gun-canvas .slot-tile.changed', tiles => tiles.length), 0, 'Edit by hand shows the equipped build');
    assert(!await page.$eval('#cap', cap => cap.classList.contains('preview')));
    await page.click('#optimizer-tab');
    await page.click('#change-settings');
    assert(await page.isVisible('#find-settings') && await page.isVisible('#mode-options'), 'every setting is back');
    assert.deepEqual(await page.$$eval('.opt-footer button', all => all.filter(b => b.offsetParent).map(b => b.textContent)), ['Search again']);
    assert(await page.isVisible('#fire-rows'), 'Change reopens the settings');
    assert(await page.isVisible('[data-apply]'), 'and keeps the result');
    checks.push('progress bar, settings fold, solution preview on workbench, relative score info');
    await page.route('**/build', route => route.abort());  // A save asks the live Worker for a code, and the Garena step below would wait for it.
    await page.click('#save-result-build');
    await page.fill('#save-build-name', 'UI audit exact result');
    await page.click('#save-build');
    await page.waitForFunction(() => /^No code for UI audit exact result/.test(document.querySelector('#saved-build-status').textContent));  // The list is drawn again then.
    assert.equal(await page.$$eval('[data-delete-build]', all => all.length), 1);
    for (const button of await page.$$('[data-delete-build]')) await button.click();
    await page.keyboard.press('Escape');
    checks.push('WASM result saves to the cookie library');

    // A code for the found build. The stub answers as the API does: the build it got, plus the built-in parts of its empty slots.
    const codeMap = JSON.parse(require('node:fs').readFileSync('data/deltaforceapi_map.json', 'utf8'));
    let codeFails = false;
    await page.route('**/build', route => {
      const headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'};
      if (route.request().method() === 'OPTIONS') return route.fulfill({status: 204, headers});
      if (codeFails) return route.fulfill({status: 502, headers, json: {error: 'DeltaForceAPI could not make a code for this build.'}});
      const {config, region} = route.request().postDataJSON(), used = config.guests.map(part => part.socketId);
      const empty = Object.keys({...codeMap.sockets[codeMap.items[config.itemId]], ...codeMap.socketsAny}).filter(id => !used.includes(id));
      config.guests.push(...empty.map(socketId => ({itemId: 'built-in', socketId})));
      return route.fulfill({headers, json: {sharingCode: `Gun-Operations-${region.toUpperCase()}`, weaponBuildConfig: config}});
    });
    await page.click('#get-build-code');
    await page.selectOption('#code-region', 'global');
    await page.click('#get-code-form button[type=submit]');
    await page.waitForSelector('#made-code:not([hidden])');
    assert.equal(await page.inputValue('#made-code-text'), 'Gun-Operations-GLOBAL');
    await page.selectOption('#code-region', 'garena');
    assert(await page.isHidden('#made-code'), 'a code of the other server is taken away');
    codeFails = true;
    await page.click('#get-code-form button[type=submit]');
    await page.waitForFunction(() => /could not make a code/.test(document.querySelector('#get-code-status').textContent));
    await page.keyboard.press('Escape');
    // A save gets a code by itself; one that failed offers to try again; the same build is not asked for twice.
    await page.click('#save-result-build');
    await page.fill('#save-build-name', 'Coded'); await page.click('#save-build');
    await page.waitForFunction(() => /^No code for Coded/.test(document.querySelector('#saved-build-status').textContent));
    codeFails = false;
    await page.click('[data-make-code]:enabled');
    await page.waitForSelector('[data-copy-code]');
    assert.equal(await page.getAttribute('[data-copy-code]', 'title'), 'Gun-Operations-GARENA');
    codeFails = true;
    await page.click('[data-delete-build]');
    await page.click('#save-build');
    await page.waitForSelector('[data-copy-code]');
    await page.click('[data-delete-build]');
    await page.keyboard.press('Escape');
    await page.unroute('**/build');
    checks.push('get code: per server, cleared on a server change, errors in the dialog');

    // Build-code import (the Worker's /build is stubbed with a recorded reply) and the Legacy toggle,
    // on a page whose live prices fail to load, so the built-in prices stand in.
    const fixture = require('./fixtures/an94_build_code.json');
    const shared = await browser.newPage({viewport: {width: 1440, height: 900}});
    shared.on('pageerror', e => errors.push(e.message));
    await shared.route('**/prices.json', route => route.abort());
    await shared.route('**/build', route => route.fulfill({contentType: 'application/json', headers: {'access-control-allow-origin': '*'},
      body: JSON.stringify({weaponBuildConfig: fixture.weaponBuildConfig})}));
    await shared.goto(url, {waitUntil: 'domcontentloaded'}); await ready(shared);
    await shared.click('#open-import-code');
    await shared.fill('#import-code', `AN-94 Assault Rifle-Detonation-${fixture.code}`);
    await shared.click('#import-code-form button[type=submit]');
    await shared.waitForFunction(() => !document.querySelector('#import-code-dialog').open, null, {timeout: 60000});
    await ready(shared);
    assert.equal(await shared.inputValue('#mode'), 'bd', 'the code\'s mode label picks the mode');
    assert.equal(await shared.textContent('[data-weapon-name]'), 'AN-94 Assault Rifle');
    assert.match(await shared.textContent('#status'), new RegExp(`^Imported ${fixture.code} in Detonation`));
    checks.push('build-code import: full code text, mode from its label, prices.json fallback');

    await shared.click('#optimizer-tab'); await pickMode(shared, 'sol');
    await shared.click('#choose-weapon'); await shared.click('[data-weapon="18040000004"]');
    await shared.waitForFunction(() => document.querySelector('[data-weapon-name]').textContent.startsWith('QJB')); await ready(shared);
    const magazines = async () => { await shared.click('[data-slot="5"]'); return shared.$$eval('#parts-list [data-part]', cards => cards.map(c => c.dataset.part)); };
    assert(!(await magazines()).includes('13120000380'), 'legacy HVK Windrage hidden by default');
    await shared.check('#allow-legacy'); await ready(shared);
    assert((await magazines()).includes('13120000380'), 'Legacy shows the HVK Windrage');
    await shared.dblclick('[data-part="13120000380"]'); await ready(shared);
    await shared.uncheck('#allow-legacy'); await ready(shared);
    assert(!(await magazines()).includes('13120000380'), 'unticking Legacy hides it again');
    assert.equal(await shared.$eval('[data-slot="5"]', tile => tile.textContent.includes('Windrage')), false, 'unticking Legacy unmounts it');
    await shared.close();
    checks.push('Legacy toggle: hidden by default, shown, unmounted when unticked');

    // Operations: one budget that includes the weapon, the Quick build first, and Max with alternates that differ from it.
    const ops = await browser.newPage({viewport: {width: 1440, height: 900}});
    ops.on('pageerror', e => errors.push(e.message));
    await ops.goto(url, {waitUntil: 'domcontentloaded'}); await ready(ops);
    await pickMode(ops, 'sol');
    await ops.uncheck('#auto-budget');
    assert.match(await ops.innerText('#price-note'), /last hour's average trade/);
    const pick = async (id, name) => {
      await ops.click('#choose-weapon'); await ops.click(`[data-weapon="${id}"]`);
      await ops.waitForFunction(name => document.querySelector('[data-weapon-name]').textContent.startsWith(name), name); await ready(ops);
      await ops.click('#optimizer-tab');
    };
    await pick('18020000003', 'Vector');
    await pickGoal(ops, 'recoil');
    assert.equal(await ops.textContent('label[for="budget-0"]'), 'Budget with gun');
    assert.equal(await ops.inputValue('#budget-0'), '500000');
    assert.equal(await ops.$('#budget-help'), null);
    await ops.click('#generate');
    await ops.waitForSelector('.result-picker', {timeout: 60000});
    assert.deepEqual(await ops.$$eval('.result-picker button', b => b.map(x => x.firstChild.textContent)), ['Max', 'Alternate 1', 'Alternate 2']);
    const number = text => Number(text.replace(/[^\d]/g, ''));
    for (const index of [0, 1, 2]) {
      await ops.click(`[data-result="${index}"]`);
      const total = number(await ops.textContent(`[data-result="${index}"] small`));
      const [weapon, parts] = await ops.$$eval('#result-price b', all => all.map(b => Number(b.textContent.replace(/,/g, ''))));
      assert(weapon > 0 && weapon + parts === total && total <= 500000, `${weapon} + ${parts} = ${total}`);
      assert.equal(await ops.textContent('#result-price strong'), `${total.toLocaleString('en-US')} / 500,000`);
      const versus = await ops.$('#alternate-result');
      assert.equal(Boolean(versus), index > 0);
      const quick = await ops.$('#quick-result');
      assert.match(await quick.textContent(), /^Recoil feels -?[\d.]+% stronger than the lowest possible\. In return, ADS time goes from \d+ to \d+ ms and ADS movement from [\d.]+ to [\d.]+ m\/s\.$/);
      if (versus) assert(parseInt(await versus.textContent(), 10) >= 3);
    }
    // On a phone the tiles are on another screen, so the parts list starts open.
    assert.equal(await ops.isVisible('#build-parts'), false);
    const wide = ops.viewportSize();
    await ops.setViewportSize({width: 390, height: 844});
    await ops.click('[data-result="1"]');
    assert(await ops.isVisible('#build-parts li'));
    await ops.setViewportSize(wide);
    await openSettings(ops);
    assert(await ops.isVisible('.solution-for'), 'under open settings the result still names its gun and mode');
    await ops.fill('#budget-0', '500000');
    // A sight kept by hand is a sight pick too; a kept riser alone is not.
    const keep = async item => {
      await ops.click('#builder-tab'); await ops.click('[data-slot="11"]'); await ops.click(`[data-part="${item}"]`);
      await ops.waitForSelector('#equip:not([disabled])'); await ops.click('#equip'); await ready(ops);
      if (await ops.getAttribute('#keep-slot', 'aria-pressed') !== 'true') await ops.click('#keep-slot');
      await openSettings(ops);
    };
    await keep('13210000013');
    assert.equal(await ops.getAttribute('#choose-sight', 'aria-pressed'), 'false', 'a kept riser is not a sight');
    await keep('13110000040');
    assert.equal(await ops.getAttribute('#choose-sight', 'aria-pressed'), 'true', 'a sight is kept');
    // A budget below the weapon's own price.
    await ops.fill('#budget-0', '1000');
    await ops.click('#generate');
    await ops.waitForFunction(() => /over your budget of 1,000/.test(document.querySelector('#results').textContent));
    await ops.close();
    checks.push('Operations: total budget, Quick, Max with two alternates, a budget below the weapon price');

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed: true, url, checks}, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
