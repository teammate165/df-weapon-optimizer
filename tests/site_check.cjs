// Shared by the browser tests: stop with a clear message when the site under test is not being served.
exports.requireSite = async url => {
  let problem;
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(5000)});
    await response.body?.cancel();  // An unread body can crash Node when the server closes the connection.
    if (response.ok) return;
    problem = `HTTP ${response.status}`;
  } catch (error) { problem = error.cause?.code ?? error.message; }
  throw Error(`Site not reachable at ${url} (${problem}). Serve the export with ` +
    '`python tools/serve_github_pages_preview.py --directory .scratch --port 8770` and set STATIC_SITE_URL.');
};

// Workshop page helpers for browser tests and ad hoc probes. openWorkshop logs page errors and console errors into
// `errors` as they happen, so a probe that crashes midway still has them; print or assert them at the end.
const workshopReady = page => page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' &&
  document.querySelector('.slot-tile') && document.querySelector('#stats .stat-overview'), null, {timeout: 120000});
exports.workshopReady = workshopReady;

exports.openWorkshop = async (browser, url, viewport = {width: 1440, height: 900}) => {
  await exports.requireSite(url);
  const page = await browser.newPage({viewport}), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await workshopReady(page);
  return {page, errors};
};

// Switch weapon and mode the way the weapon picker does, and wait for the stats pane to show the new build.
exports.selectWeapon = async (page, weaponId, mode) => {
  const before = await page.evaluate(() => ({weapon: document.getElementById('weapon').value,
    mode: document.getElementById('mode').value, stats: document.getElementById('stats').innerHTML}));
  if (before.weapon === weaponId && (!mode || before.mode === mode)) return;
  await page.evaluate(([id, m]) => {
    document.getElementById('weapon').value = id;
    const select = document.getElementById('mode');
    if (m) select.value = m;
    select.dispatchEvent(new Event('change'));
  }, [weaponId, mode]);
  await page.waitForFunction(old => document.body.getAttribute('aria-busy') === 'false' &&
    document.getElementById('stats').innerHTML !== old, before.stats, {timeout: 120000});
};

/** Press `trigger`, which draws a list whose comparisons arrive later; count its buttons that the late numbers replaced.
 * It must be 0: a button redrawn while it is pressed loses the click. */
exports.replacedButtons = async (page, {trigger, list, buttons = `${list} [data-part]`}) => {
  const waiting = await page.evaluate(([press, inside, all]) => {
    document.querySelector(press).click();
    for (const button of document.querySelectorAll(all)) button.dataset.seen = 1;
    return /Comparing/.test(document.querySelector(inside).textContent);
  }, [trigger, list, buttons]);
  if (!waiting) throw Error(`${list} was drawn with its numbers, so nothing arrives late to test`);
  await page.waitForFunction(inside => !/Comparing/.test(document.querySelector(inside).textContent), list);
  return page.$$eval(buttons, all => all.filter(button => !button.dataset.seen).length);
};

// Show every setting of Find a build: the tab, the settings a result folds away, and More options.
exports.openSettings = async page => {
  await page.click('#optimizer-tab');
  if (await page.isVisible('#change-settings')) await page.click('#change-settings');
  if (!await page.$eval('#more-options', details => details.open)) await page.click('#more-options > summary');
};
/** Pick the goal ('allround', 'recoil', 'custom') or the game mode ('bd', 'sol', 'mp') with its button. */
exports.pickGoal = async (page, goal) => { await page.click(`[data-goal="${goal}"]`); };
exports.pickMode = async (page, mode) => { await page.click(`[data-mode="${mode}"]`); await workshopReady(page); };

// One search through the page: opens the search and its folded settings, sets what is given, waits for the end.
// Returns the text of the whole result, its context line (build and proof status) and the solver details.
exports.runSearch = async (page, {preset, method, seconds, timeout = 180000} = {}) => {
  await exports.openSettings(page);
  if (preset !== undefined) await exports.pickGoal(page, preset);
  for (const [id, value] of [['optimizer-search-method', method], ['solver-time-limit', seconds]]) {
    if (value !== undefined) await page.selectOption('#' + id, String(value));
  }
  await page.click('#generate');
  await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' && !document.querySelector('.search-progress') &&
    document.querySelector('#results').textContent.trim(), null, {timeout});
  return page.$eval('#results', results => {
    const text = selector => results.querySelector(selector)?.textContent ?? '';
    return {text: results.textContent, context: text('.solution-context'), details: text('#rust-result')};
  });
};

// Select the first socket whose part list offers `partId`; returns its slot path.
exports.openSlotWith = async (page, partId) => {
  for (const slot of await page.$$eval('[data-slot]', tiles => tiles.map(tile => tile.dataset.slot))) {
    await page.click(`[data-slot="${slot}"]`);
    if (await page.waitForSelector(`#parts-list [data-part="${partId}"]`, {timeout: 1500}).catch(() => null)) return slot;
  }
  throw Error(`No socket offers part ${partId}`);
};
