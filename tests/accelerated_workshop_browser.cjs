// Accelerated (local) in the local Workshop (spec §10 milestone 7), driven through the page.
//
//   node tests/accelerated_workshop_browser.cjs        (needs the solver binary: cargo build --release --manifest-path solver/Cargo.toml)
//
// Starts tools/builder_server.py --dev (Exact ordinary on the server, so both searches stream through /api/optimize)
// on a spare port with DF_ACCELERATED_THREADS=1 (so the CI-19 stop lands mid-search),
// unless LOCAL_SITE_URL names a running server. Checks: the option exists locally; MP5 Detonation solved by
// Accelerated (local) and by Exact ordinary in the same page at the page's default weights gives identical certified
// rows; a stopped CI-19 solve shows Best found rows with their gaps; Highest Agility is refused in the page.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');

const ROOT = path.join(__dirname, '..');
const MP5 = '18020000001', CI19 = '18010000038';

async function startServer() {
  if (process.env.LOCAL_SITE_URL) return {url: process.env.LOCAL_SITE_URL, stop() {}};
  const port = 8791;
  const server = spawn('python', ['tools/builder_server.py', '--dev', '--port', String(port)], {cwd: ROOT,
    env: {...process.env, DF_ACCELERATED_THREADS: process.env.DF_ACCELERATED_THREADS ?? '1'},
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
    const openSettings = async () => { for (const summary of await page.$$('.opt-group:not([open])>summary')) await summary.click(); };
    const chooseWeapon = async id => {
      await page.locator('#choose-weapon').click();
      await page.locator('#weapon-search').fill(id);
      await page.locator(`[data-weapon="${id}"]`).click();
      await idle();
    };
    // One search through the page; returns the streamed result the page received.
    const generate = async ({method, onSearching}) => {
      await openSettings();
      await page.locator('#optimizer-search-method').selectOption(method);
      await page.locator('#solver-time-limit').selectOption('0');
      const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/optimize', {timeout: 600000});
      await page.locator('#generate').click();
      if (onSearching) await onSearching();
      const lines = (await (await response).text()).trim().split('\n').map(line => JSON.parse(line));
      await idle();
      const error = lines.find(line => line.error);
      return {result: lines.find(line => line.result)?.result, error: error?.error, lines};
    };

    await page.goto(server.url, {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' && document.querySelector('.slot-tile'));
    assert.deepEqual(await page.locator('#optimizer-search-method option').evaluateAll(rows => rows.map(row => row.value)),
      ['accelerated', 'exact_ordinary_staged', 'coordinate_passes']);

    // MP5: Accelerated (local) vs Exact ordinary, same page, same (default) weights.
    await chooseWeapon(MP5);
    await page.locator('#mode').selectOption('bd');
    await idle();
    await page.locator('#optimizer-tab').click();
    await page.locator('#optimizer-search-method').selectOption('accelerated');
    assert.match(await page.locator('#optimizer-search-note').innerText(), /Accelerated \(local\)/);
    assert(await page.locator('#hardware-acceleration-option').isHidden());
    const accelerated = await generate({method: 'accelerated'});
    assert(accelerated.result, accelerated.error);
    assert(accelerated.lines.some(line => line.progress?.solver === 'accelerated'), 'no Accelerated progress event');
    assert.equal(accelerated.result.solver.name, 'accelerated');
    assert.equal(accelerated.result.solver.exhausted, true);
    assert.match(await page.locator('.solution-context').innerText(), /Proven optimal/);
    assert.match(await page.locator('#accelerated-result').innerText(), /Max certified, Min certified, Balanced certified/);
    assert.match(await page.locator('#accelerated-result').innerText(), new RegExp(accelerated.result.solver.stamp.data_hash));
    // Saving a result and the recoil chart work as for Exact ordinary.
    assert(await page.locator('#save-result-build').isVisible());
    const exact = await generate({method: 'exact_ordinary_staged'});
    assert(exact.result, exact.error);
    // compare_proofs.mjs's rule: Node vs Accelerated tunes are compared on the Accelerated row's controls (it omits
    // controls that write nothing scored; any scored difference shows in loss, handling or price).
    const sorted = object => Object.fromEntries(Object.entries(object).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0));
    const certificate = result => result.results.map(row => {
      const keep = accelerated.result.results.find(other => other.label === row.label)?.tunes ?? {};
      const tunes = sorted(Object.fromEntries(Object.entries(row.tunes ?? {}).map(([slot, controls]) => [slot,
        sorted(Object.fromEntries(Object.entries(controls).filter(([id]) => keep[slot] && id in keep[slot])))])
        .filter(([, controls]) => Object.keys(controls).length)));
      return {label: row.label, proof: row.proof, cost: row.cost, loss: row.loss, score: row.score, handling: row.handling,
        config: row.config.map(mount => mount.slotPath + '=' + mount.itemId).sort().join(' '),
        tunes: JSON.stringify(tunes), weights: JSON.stringify(result.weights)};
    });
    assert.deepEqual(certificate(accelerated.result), certificate(exact.result));
    assert(certificate(exact.result).every(row => row.proof === 'Proven optimal'));

    // CI-19: stop mid-search; every phase's best build so far comes back as Best found with its gap.
    await chooseWeapon(CI19);
    await page.locator('#optimizer-tab').click();
    const stopped = await generate({method: 'accelerated', onSearching: async () => {
      await page.waitForFunction(() => / nodes/.test(document.querySelector('.search-progress')?.innerText ?? ''), null, {timeout: 120000});
      assert.equal(await page.locator('#cancel-generate').innerText(), 'Stop search');
      await page.locator('#cancel-generate').click();
      assert.match(await page.locator('#cancel-generate').innerText(), /Stopping/);
    }});
    assert(stopped.result, stopped.error);
    assert.equal(stopped.result.solver.interrupted, true);
    const rows = stopped.result.results.filter(row => row.status === 'best_found');
    assert(rows.some(row => row.proof === 'Best found'), JSON.stringify(stopped.result.solver.labels));
    for (const row of rows) {
      assert.equal(row.certified, row.proof === 'Proven optimal');
      if (!row.certified) assert(Number.isFinite(row.gap), `${row.label} has no gap`);
    }
    assert.match(await page.locator('#status').innerText(), /Search stopped/);
    const open = rows.find(row => !row.certified);
    await page.locator(`[data-result="${stopped.result.results.indexOf(open)}"]`).click().catch(() => {});
    assert.match(await page.locator('.solution-context').innerText(), /Best found \(gap /);
    assert.match(await page.locator('#accelerated-result').innerText(), /Best found/);

    // Refusal in the page: presets other than Lowest Recoil, with no fallback to another solver.
    await openSettings();
    await page.locator('#optimizer-preset').selectOption('agility');
    const refused = await generate({method: 'accelerated'});
    assert.equal(refused.result, undefined);
    assert.match(refused.error, /Lowest Recoil only/);
    assert.match(await page.locator('#results').innerText(), /Lowest Recoil only/);

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed: true, url: server.url,
      mp5: certificate(accelerated.result).map(row => `${row.label} ${row.proof} ${row.cost} ${row.loss}`),
      ci19_stopped: rows.map(row => `${row.label} ${row.proof}${row.certified ? '' : ` gap ${row.gap}`}`),
      checks: ['option shown by the local client', 'MP5 certificates equal Exact ordinary at the default weights',
        'stopped CI-19 gives Best found rows with gaps', 'agility refused in the page']}, null, 2));
  } finally {
    await browser.close();
    server.stop();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
