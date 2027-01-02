// Live-site routing of Lowest Recoil Exact to the Rust solver as WebAssembly (plan
// docs/archive/plans/2026-12-07-live-wasm-solver.md, Task 4), in Chrome against a static export:
//   certifies             AKM kick only: engine wasm, every row Proven optimal, costs and losses equal to native
//   stop returns best found  M4A1 (camera only) stopped after its first incumbent; QJB 201 stopped at 3 s: resolves within 1 s
//   stop keeps proven phases  K416 (mixed weights) stopped in Balanced: Max and Min stay Proven optimal
//   time limit mid-search QJB 201 with a 3 s limit: ends on WebAssembly within the limit, rows Best found or unresolved
//   load failure          solver.wasm 404: the search fails with an error naming the load (there is no other exact solver)
//   routing               Highest Agility and Coordinate passes never post rust-solve
//
//   STATIC_SITE_URL=http://127.0.0.1:8798/<export>/ RUST_DATA=.scratch/<export>/data node tests/wasm_solver_browser.cjs
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {requireSite, workshopReady, selectWeapon, runSearch} = require('./site_check.cjs');

const url = process.env.STATIC_SITE_URL ?? 'http://127.0.0.1:8798/pages-wasm/';
const data = process.env.RUST_DATA;
assert(data, 'Set RUST_DATA to the data folder of the export at STATIC_SITE_URL: the page is compared with a native solve of it');
const kick = {pattern: 0, camera: 0, kick: 1};
const AKM = '18010000006', M4A1 = '18010000001', K416 = '18010000013', SG552 = '18010000017', QJB201 = '18040000004';

async function native(weapon, objective) {
  const {solveRust} = await import('../tools/rust_solve.mjs');
  const budget = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8')).shop.weapons[weapon].gunsmithLimit;
  const out = await solveRust({weapon, mode: 'bd', weights: kick,
    request: {budget, ...(objective && {preset: 'custom', objective})}, data, threads: 1});
  return out.results.map(row => ({label: row.label, cost: row.cost, loss: row.loss, certified: row.status === 'certified'}))
    .sort((a, b) => a.label.localeCompare(b.label));
}

async function run() {
  const expected = await native(AKM);
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const open = async ({wasm404 = false, wasmDelayMs = 0, query = ''} = {}) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        window.postedActions = [];
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
          postMessage(data, ...args) {
            if (data?.action) window.postedActions.push(data.action);
            return super.postMessage(data, ...args);
          }
        };
      });
      if (wasm404 || wasmDelayMs) await page.route('**/solver.wasm*', async route => {
        await new Promise(resolve => setTimeout(resolve, wasmDelayMs));
        if (wasm404) await route.fulfill({status: 404, body: 'missing'});
        else await route.continue();
      });
      await requireSite(url);
      await page.goto(url + query, {waitUntil: 'domcontentloaded'});
      return {page, errors};
    };
    // Runs one request through createStaticClient in the page; `stopAfter` stops it by run id.
    const solve = (page, request, {stopAfterMs, stopOnIncumbent, stopOnPhase} = {}) => page.evaluate(async ({request, stopAfterMs, stopOnIncumbent, stopOnPhase}) => {
      const {createStaticClient} = await import(new URL('./static-client.js', location.href).href);
      const client = createStaticClient();
      const runId = crypto.randomUUID();
      let stopAt = null, timer;
      const stop = () => {
        if (stopAt) return;
        stopAt = performance.now();
        client.stop(runId);
      };
      if (stopAfterMs) timer = setTimeout(stop, stopAfterMs);
      const result = await client('optimize', {...request, run_id: runId}, {onProgress: p => {
        if (stopOnIncumbent && Number.isFinite(p.incumbent)) setTimeout(stop, 50);
        if (stopOnPhase && p.category === stopOnPhase) stop();
      }});
      clearTimeout(timer);
      const latency = stopAt === null ? null : performance.now() - stopAt;
      client('dispose');
      return {latency, solver: {engine: result.solver.engine, interrupted: result.solver.interrupted,
        name: result.solver.name}, rows: result.results.map(row => ({label: row.label, cost: row.cost, loss: row.loss, proof: row.proof,
        status: row.status, gap: row.gap}))};
    }, {request, stopAfterMs, stopOnIncumbent, stopOnPhase});
    const base = weapon => ({weapon_id: weapon, mode: 'bd', preset: 'recoil', weights: kick, search_method: 'exact_ordinary_staged',
      time_limit_seconds: 0, shot_count: 20, config: [], tunes: {}});
    // K416 at mixed weights runs ~6 s natively on one thread, ~5 s of it in Balanced: a stop there finds Max and Min proven.
    const mixed = weapon => ({...base(weapon), weights: {pattern: 0.4, camera: 0.2, kick: 0.4}});
    // QJB 201 with four stat limits is still open after 20 s natively (each pin tunes every limit): stop and limit checks.
    const stuck = () => ({...mixed(QJB201), stat_limits: {adsTime: 300, randomKickVertical: 0.35, springKickVertical: 0.5,
      adsCameraShakeVertical: 0.08}});

    // routes to WebAssembly: a short limit first, so a broken export fails here in seconds.
    {
      const {page} = await open();
      const out = await solve(page, {...base(AKM), time_limit_seconds: 5});
      assert.equal(out.solver.engine, 'wasm');
      await page.close();
    }
    // certifies
    {
      const {page, errors} = await open();
      const out = await solve(page, base(AKM));
      assert.equal(out.solver.engine, 'wasm');
      assert(out.rows.every(row => row.proof === 'Proven optimal'), JSON.stringify(out.rows));
      assert.deepEqual(out.rows.map(({label, cost, loss}) => ({label, cost, loss, certified: true})).sort((a, b) => a.label.localeCompare(b.label)), expected);
      assert.deepEqual(errors, []);
      console.log(`certifies: AKM ${out.rows.length} rows Proven optimal, identical to native`);
      await page.close();
    }
    // custom: a priority list certifies in the browser with native's rows; a stop keeps its rows as Best found
    {
      const {page, errors} = await open();
      const objective = [{stat: 'hipMaxSpread', direction: 'lower'}];
      const custom = weapon => ({...base(weapon), preset: 'custom', objective});
      const out = await solve(page, custom(M4A1));
      assert.equal(out.solver.engine, 'wasm');
      assert(out.rows.every(row => row.proof === 'Proven optimal'), JSON.stringify(out.rows));
      assert.deepEqual(out.rows.map(({label, cost, loss}) => ({label, cost, loss, certified: true})).sort((a, b) => a.label.localeCompare(b.label)),
        await native(M4A1, objective));
      const stopped = await solve(page, {...custom(M4A1), objective: [{stat: 'perceivedRecoil', direction: 'lower'}, {stat: 'adsTime', direction: 'lower'}]},
        {stopOnIncumbent: true});
      assert.equal(stopped.solver.interrupted, true);
      assert(stopped.rows.length && stopped.rows.every(row => Number.isFinite(row.loss)), JSON.stringify(stopped.rows));
      assert.deepEqual(errors, []);
      console.log(`custom: M4A1 lowest max hip spread identical to native; stopped list kept ${stopped.rows.length} rows`);
      await page.close();
    }
    // stop returns best found
    {
      const {page, errors} = await open();
      // Camera only: M4A1 has a Max row within ~2 s and runs ~7 s natively, so the stop lands mid-search.
      const m4 = await solve(page, {...base(M4A1), weights: {pattern: 0, camera: 1, kick: 0}}, {stopOnIncumbent: true});
      assert.equal(m4.solver.engine, 'wasm');
      assert.equal(m4.solver.interrupted, true);
      assert(m4.rows.length && m4.rows.every(row => row.proof === 'Best found' && row.status === 'best_found'), JSON.stringify(m4.rows));
      assert(m4.latency < 1000, `stop took ${m4.latency} ms`);
      const qjb = await solve(page, stuck(), {stopAfterMs: 1000}); // the whole search takes about 3 s
      assert.equal(qjb.solver.engine, 'wasm');
      assert.equal(qjb.solver.interrupted, true);
      // Phases proven before the stop stay Proven optimal; the open phase is Best found or unresolved.
      assert(qjb.rows.some(row => row.proof !== 'Proven optimal'), JSON.stringify(qjb.rows));
      assert(qjb.latency < 1000, `stop took ${qjb.latency} ms`);
      assert.deepEqual(errors, []);
      console.log(`stop returns best found: M4A1 ${m4.rows.length} rows in ${m4.latency.toFixed(0)} ms; QJB 201 ${qjb.rows.map(r => r.status).join(',')} in ${qjb.latency.toFixed(0)} ms`);
      await page.close();
    }
    // All-Round through the page: the certificate says what it covers.
    {
      const {page, errors} = await open();
      await workshopReady(page);
      await selectWeapon(page, '18020000001', 'sol'); // MP5
      await page.evaluate(() => document.querySelector('#auto-budget').click());
      const out = await runSearch(page, {seconds: 60});  // the page's default goal
      assert.match(out.context, /Certified: within 3% of the best trade/);
      assert.match(await page.textContent('#all-round-claim'), /^The best trade itself is proven to within 1%\. This build is within 3% of it: the steadiest of those .*Steadiness counts down to 30% of a stock AKM's felt recoil\.$/);
      // Operations: two alternates, each with its own claim and its trade against Max's; every label is translated.
      const labels = {en: ['Max', 'Alternate 1', 'Alternate 2'], vi: ['Max', 'Thay thế 1', 'Thay thế 2'], 'zh-Hans': ['最强', '备选 1', '备选 2']};
      const buttons = () => page.$$eval('.result-picker button', all => all.map(b => b.firstChild.textContent));
      assert.deepEqual(await buttons(), labels.en);
      for (const n of [1, 2]) {
        await page.click(`.result-picker button:nth-child(${n + 1})`);
        assert.match(await page.textContent('.solution-context'), /Certified: within 3% of the best trade among builds that differ enough/);
        assert.match(await page.textContent('#all-round-claim'), /differ from each better result in 3 or more main parts/);
        assert.match(await page.textContent('#alternate-result'), /^[3-9] main parts differ from Max\. Felt recoil × speed is [\d.]+% of Max's; lower is better\.$/);
      }
      for (const code of ['vi', 'zh-Hans', 'en']) {
        await page.selectOption('#language', code);
        await page.waitForFunction(first => document.querySelector('.result-picker button')?.firstChild.textContent === first, labels[code][0]);
        await page.waitForFunction(code => document.documentElement.lang.startsWith(code.slice(0, 2)), code);
        assert.deepEqual(await buttons(), labels[code]);
        await page.waitForFunction(label => document.querySelector('#stats-context').textContent.includes(label), labels[code][2]);
        await page.click('#save-result-build');
        assert((await page.inputValue('#save-build-name')).endsWith(` - ${labels[code][2]}`));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('#saved-builds-dialog').open);
      }
      await page.click('.result-picker button:nth-child(1)');
      assert.match(await page.textContent('#all-round-result'), /Felt recoil is [\d.]+% of a stock AKM's \(limit 38%\)/);
      assert.deepEqual(errors, []);
      // A saved All-Round build loads with its goal.
      await page.click('#save-result-build');
      await page.click('#save-build-form button[type=submit]');
      await page.waitForSelector('[data-load-build]');
      await page.evaluate(() => { document.querySelector('#optimizer-preset').value = 'recoil'; });
      await page.click('[data-load-build]');
      await page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false' && !document.querySelector('#saved-builds-dialog').open);
      assert.equal(await page.inputValue('#optimizer-preset'), 'allround');
      // Detonation: cheaper builds beside Max, each with its own recoil and claim.
      await selectWeapon(page, '18020000001', 'bd');
      await runSearch(page, {seconds: 60});
      for (const [label, claim, why] of [['Min', /Certified: the lowest price at stock speed or faster.*/s, /^No cheaper build fits the limits/], ['Balanced', /Certified: within 3% of the best value/, /^No build priced between Min and Max/]]) {
        await page.click(`.result-picker button:has-text("${label}")`);
        assert.match(await page.textContent('.solution-context'), claim);
        assert.match(await page.textContent('#all-round-claim'), why);
        assert.match(await page.textContent('#all-round-result'), /Felt recoil is [\d.]+% of a stock AKM's \(limit 38%\)/);
      }
      // A weapon the preset leaves out gets the Low Recoil result, with the reason.
      await selectWeapon(page, '18060000011', 'sol'); // AWM
      await page.click('#optimizer-tab');
      await page.evaluate(() => { const b = document.querySelector('#budget-0'); b.value = '1500000'; b.dispatchEvent(new Event('input', {bubbles: true})); });
      await runSearch(page, {seconds: 60});
      assert.match(await page.textContent('#all-round-result'), /leaves out bolt actions/);
      console.log('All-Round: MP5 Operations certified through the page, saved and loaded; the AWM falls back to Low Recoil');
      await page.close();
    }
    // stop keeps proven phases: a stop in Balanced leaves the proven Max and Min rows Proven optimal
    {
      const {page, errors} = await open();
      const out = await solve(page, mixed(K416), {stopOnPhase: 'balanced'});
      const proof = label => out.rows.find(row => row.label === label)?.proof;
      assert.equal(out.solver.engine, 'wasm');
      assert.equal(out.solver.interrupted, true);
      // Balanced has no row if the stop lands before its first pick.
      assert.deepEqual([proof('Max'), proof('Min'), proof('Balanced') ?? 'Best found'], ['Proven optimal', 'Proven optimal', 'Best found'], JSON.stringify(out.rows));
      assert.deepEqual(errors, []);
      console.log(`stop keeps proven phases: ${out.rows.map(row => `${row.label} ${row.proof}`).join(', ')}`);
      await page.close();
    }
    // time limit mid-search: QJB 201 limited needs about 3 s; a 1 s limit ends it on WebAssembly
    {
      const {page, errors} = await open();
      // Load the module and data first: the limit covers the search, and on the live site a first download takes seconds.
      await solve(page, {...stuck(), time_limit_seconds: 1});
      const t = Date.now();
      const out = await solve(page, {...stuck(), time_limit_seconds: 1});
      const wall = (Date.now() - t) / 1e3;
      assert.equal(out.solver.engine, 'wasm');
      assert(wall < 1 + 3, `ran ${wall} s against a 1 s limit`);
      // Max may already be proven, alone, when the limit ends the run: the run as a whole must still be Best found.
      assert(out.rows.length && out.rows.every(row => row.status === 'best_found'), JSON.stringify(out.rows));
      assert.deepEqual(errors, []);
      console.log(`time limit mid-search: QJB 201 ended after ${wall.toFixed(1)} s of 1 s; ${out.rows.map(row => row.status).join(',')}`);
      await page.close();
    }
    // stop while the module still loads: the stop is kept and ends the run once it starts (QJB 201 limited would run over 20 s).
    {
      const {page} = await open({wasmDelayMs: 2000});
      const out = await solve(page, stuck(), {stopAfterMs: 200});
      assert.equal(out.solver.engine, 'wasm');
      assert.equal(out.solver.interrupted, true);
      // Includes the 2 s delay and, on the live site, real downloads; an ignored stop would run over 20 s.
      assert(out.latency < 10000, `stop took ${out.latency} ms`);
      console.log(`stop during load: QJB 201 ended ${out.latency.toFixed(0)} ms after the stop`);
      await page.close();
    }
    // load failure: the search fails with the load error
    {
      const {page} = await open({wasm404: true});
      const error = await page.evaluate(async request => {
        const {createStaticClient} = await import(new URL('./static-client.js', location.href).href);
        const client = createStaticClient();
        try {
          await client('optimize', request);
          return null;
        } catch (error) {
          return error.message;
        } finally {
          client('dispose');
        }
      }, {...base(SG552), time_limit_seconds: 5});
      assert.match(error ?? '', /load|404/i);
      console.log(`load failure: ${error}`);
      await page.close();
    }
    // routing
    {
      const {page} = await open();
      const routes = await page.evaluate(async () => {
        const {wasmRoute} = await import(new URL('./static-client.js', location.href).href);
        const request = {preset: 'recoil', search_method: 'exact_ordinary_staged'};
        return [wasmRoute(request), wasmRoute({...request, preset: 'agility'}), wasmRoute({...request, search_method: 'coordinate_passes'}),
          wasmRoute({...request, preset: 'custom'})];
      });
      assert.equal(routes[0], null);
      assert.equal(routes.pop(), null, 'Custom runs on WebAssembly');
      assert(routes.slice(1).every(reason => typeof reason === 'string'), JSON.stringify(routes));
      console.log('routing: Agility and Coordinate passes stay off WebAssembly');
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log('wasm_solver_browser: ok');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
