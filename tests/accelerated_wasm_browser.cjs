// Live-site routing of Lowest Recoil Exact to the Accelerated solver as WebAssembly (plan
// docs/superpowers/plans/2026-12-07-live-wasm-solver.md, Task 4), in Chrome against a static export:
//   certifies             AKM kick only: engine wasm, every row Proven optimal, costs and losses equal to native
//   stop returns best found  M4A1 (camera only) stopped after its first incumbent; QJB 201 stopped at 3 s: resolves within 1 s
//   stop keeps proven phases  QJB 201 (mixed weights) stopped in Balanced (~2.4 s natively): Max and Min stay Proven optimal
//   time limit mid-search QJB 201 with a 3 s limit: ends on WebAssembly within the limit, rows Best found or unresolved
//   fallback on load failure accelerated.wasm 404: SG 552 runs on Node (15 s limit), engine node, engine_reason names the load
//   routing               Highest Agility and Coordinate passes never post accelerated-solve; engine=node forces Node
//
//   STATIC_SITE_URL=http://127.0.0.1:8798/<export>/ ACCELERATED_DATA=.scratch/<export>/data node tests/accelerated_wasm_browser.cjs
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {requireSite} = require('./site_check.cjs');

const url = process.env.STATIC_SITE_URL ?? 'http://127.0.0.1:8798/pages-wasm/';
const data = process.env.ACCELERATED_DATA ?? '.scratch/pages-wasm/data';
const kick = {pattern: 0, camera: 0, kick: 1};
const AKM = '18010000006', M4A1 = '18010000001', SG552 = '18010000017', QJB201 = '18040000004';

async function native(weapon) {
  const {solveAccelerated} = await import('../tools/accelerated_solve.mjs');
  const budget = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8')).shop.weapons[weapon].gunsmithLimit;
  const out = await solveAccelerated({weapon, mode: 'bd', weights: kick, request: {budget}, data, threads: 1});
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
      if (wasm404 || wasmDelayMs) await page.route('**/accelerated.wasm*', async route => {
        await new Promise(resolve => setTimeout(resolve, wasmDelayMs));
        if (wasm404) await route.fulfill({status: 404, body: 'missing'});
        else await route.continue();
      });
      await requireSite(url);
      await page.goto(url + query, {waitUntil: 'domcontentloaded'});
      return {page, errors};
    };
    // Runs one request through createStaticClient in the page; `stopAfter` stops it by run id.
    const solve = (page, request, {stopAfterMs, stopOnIncumbent, stopOnPhase, engine} = {}) => page.evaluate(async ({request, stopAfterMs, stopOnIncumbent, stopOnPhase, engine}) => {
      const {createStaticClient} = await import(new URL('./static-client.js', location.href).href);
      const client = createStaticClient({workerCount: 4, ...(engine ? {engine} : {})});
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
      return {latency, solver: {engine: result.solver.engine, engine_reason: result.solver.engine_reason, interrupted: result.solver.interrupted,
        name: result.solver.name}, rows: result.results.map(row => ({label: row.label, cost: row.cost, loss: row.loss, proof: row.proof,
        status: row.status, gap: row.gap}))};
    }, {request, stopAfterMs, stopOnIncumbent, stopOnPhase, engine});
    const base = weapon => ({weapon_id: weapon, mode: 'bd', preset: 'recoil', weights: kick, search_method: 'exact_ordinary_staged',
      time_limit_seconds: 0, shot_count: 20, config: [], tunes: {}});
    // QJB 201 at mixed weights runs ~8 s natively (Balanced from ~6 s): the slow case the stop and limit checks need.
    const slow = () => ({...base(QJB201), weights: {pattern: 0.4, camera: 0.2, kick: 0.4}});
    // With four stat limits it is still open after 20 s natively (each pin tunes every limit): stop and limit checks.
    const stuck = () => ({...slow(), stat_limits: {adsTime: 300, randomKickVertical: 0.35, springKickVertical: 0.5,
      adsCameraShakeVertical: 0.08}});

    // routes to WebAssembly: a short limit first, so a load failure (a 404'd import) fails here in seconds instead of
    // the untimed searches below hanging on the Node fallback.
    {
      const {page} = await open();
      const out = await solve(page, {...base(AKM), time_limit_seconds: 5});
      assert.equal(out.solver.engine, 'wasm', `fell back to Node: ${out.solver.engine_reason}`);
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
    // stop returns best found
    {
      const {page, errors} = await open();
      // Camera only: M4A1 has a Max row within ~2 s and runs ~7 s natively, so the stop lands mid-search.
      const m4 = await solve(page, {...base(M4A1), weights: {pattern: 0, camera: 1, kick: 0}}, {stopOnIncumbent: true});
      assert.equal(m4.solver.engine, 'wasm');
      assert.equal(m4.solver.interrupted, true);
      assert(m4.rows.length && m4.rows.every(row => row.proof === 'Best found' && row.status === 'best_found'), JSON.stringify(m4.rows));
      assert(m4.latency < 1000, `stop took ${m4.latency} ms`);
      const qjb = await solve(page, stuck(), {stopAfterMs: 3000});
      assert.equal(qjb.solver.engine, 'wasm');
      assert.equal(qjb.solver.interrupted, true);
      // Phases proven before the stop stay Proven optimal; the open phase is Best found or unresolved.
      assert(qjb.rows.some(row => row.proof !== 'Proven optimal'), JSON.stringify(qjb.rows));
      assert(qjb.latency < 1000, `stop took ${qjb.latency} ms`);
      assert.deepEqual(errors, []);
      console.log(`stop returns best found: M4A1 ${m4.rows.length} rows in ${m4.latency.toFixed(0)} ms; QJB 201 ${qjb.rows.map(r => r.status).join(',')} in ${qjb.latency.toFixed(0)} ms`);
      await page.close();
    }
    // stop keeps proven phases: a stop in Balanced leaves the proven Max and Min rows Proven optimal
    {
      const {page, errors} = await open();
      const out = await solve(page, slow(), {stopOnPhase: 'balanced'});
      const proof = label => out.rows.find(row => row.label === label)?.proof;
      assert.equal(out.solver.engine, 'wasm');
      assert.equal(out.solver.interrupted, true);
      // Balanced has no row if the stop lands before its first pick.
      assert.deepEqual([proof('Max'), proof('Min'), proof('Balanced') ?? 'Best found'], ['Proven optimal', 'Proven optimal', 'Best found'], JSON.stringify(out.rows));
      assert.deepEqual(errors, []);
      console.log(`stop keeps proven phases: ${out.rows.map(row => `${row.label} ${row.proof}`).join(', ')}`);
      await page.close();
    }
    // time limit mid-search: QJB 201 limited runs over 20 s; a 3 s limit ends it on WebAssembly
    {
      const {page, errors} = await open();
      const t = Date.now();
      const out = await solve(page, {...stuck(), time_limit_seconds: 3});
      const wall = (Date.now() - t) / 1e3;
      assert.equal(out.solver.engine, 'wasm');
      assert(wall < 3 + 3, `ran ${wall} s against a 3 s limit`);
      assert(out.rows.length && out.rows.some(row => row.proof !== 'Proven optimal'), JSON.stringify(out.rows));
      assert.deepEqual(errors, []);
      console.log(`time limit mid-search: QJB 201 ended after ${wall.toFixed(1)} s of 3 s; ${out.rows.map(row => row.status).join(',')}`);
      await page.close();
    }
    // stop while the module still loads: the stop is kept and ends the run once it starts (QJB 201 limited would run over 20 s).
    {
      const {page} = await open({wasmDelayMs: 2000});
      const out = await solve(page, stuck(), {stopAfterMs: 200});
      assert.equal(out.solver.engine, 'wasm');
      assert.equal(out.solver.interrupted, true);
      assert(out.latency < 4000, `stop took ${out.latency} ms`);
      console.log(`stop during load: QJB 201 ended ${out.latency.toFixed(0)} ms after the stop`);
      await page.close();
    }
    // a stop is never turned into a Node search, even when the module then fails to load
    {
      const {page} = await open({wasm404: true, wasmDelayMs: 1500});
      const outcome = await page.evaluate(async request => {
        const {createStaticClient} = await import(new URL('./static-client.js', location.href).href);
        const client = createStaticClient({workerCount: 4});
        const runId = crypto.randomUUID();
        setTimeout(() => client.stop(runId), 200);
        try {
          const result = await client('optimize', {...request, run_id: runId});
          return {engine: result.solver.engine};
        } catch (error) {
          return {error: error.name};
        } finally {
          client('dispose');
        }
      }, base(SG552));
      assert.deepEqual(outcome, {error: 'AbortError'});
      assert(!(await page.evaluate(() => window.postedActions)).includes('exact-ordinary-plan'));
      console.log('stop then load failure: cancelled, no Node search');
      await page.close();
    }
    // a fallback gets only the time left: 404 after 3 s with a 6 s limit ends within the limit (plus slack)
    {
      const {page} = await open({wasm404: true, wasmDelayMs: 3000});
      const t = Date.now();
      const out = await solve(page, {...base(SG552), time_limit_seconds: 6});
      const wall = (Date.now() - t) / 1e3;
      assert.equal(out.solver.engine, 'node');
      assert(wall < 6 + 3, `fallback ran ${wall} s against a 6 s limit`);
      console.log(`fallback within the limit: ${wall.toFixed(1)} s of 6 s`);
      await page.close();
    }
    // fallback on load failure
    {
      const {page} = await open({wasm404: true});
      // Node's speed is not under test here: a time limit keeps the case short; rows are Proven optimal or Best found.
      const out = await solve(page, {...base(SG552), time_limit_seconds: 15});
      assert.equal(out.solver.engine, 'node');
      assert.match(out.solver.engine_reason ?? '', /load|404/i);
      assert(out.rows.length && out.rows.every(row => ['Proven optimal', 'Best found'].includes(row.proof) || row.status === 'unresolved'),
        JSON.stringify(out.rows));
      console.log(`fallback on load failure: SG 552 on Node (${out.solver.engine_reason})`);
      await page.close();
    }
    // routing
    {
      const {page} = await open();
      const routes = await page.evaluate(async () => {
        const {wasmRoute} = await import(new URL('./static-client.js', location.href).href);
        const request = {preset: 'recoil', search_method: 'exact_ordinary_staged'};
        return [wasmRoute(request), wasmRoute({...request, preset: 'agility'}), wasmRoute({...request, search_method: 'coordinate_passes'}),
          wasmRoute(request, {engine: 'node'})];
      });
      assert.equal(routes[0], null);
      assert(routes.slice(1).every(reason => typeof reason === 'string'), JSON.stringify(routes));
      const forced = await solve(page, {...base(SG552), time_limit_seconds: 5}, {engine: 'node'});
      assert.equal(forced.solver.engine, 'node');
      assert(!(await page.evaluate(() => window.postedActions)).includes('accelerated-solve'));
      await page.close();
      const {page: query} = await open({query: '?engine=node'});
      const viaUrl = await solve(query, {...base(SG552), time_limit_seconds: 5});
      assert.equal(viaUrl.solver.engine, 'node');
      assert(!(await query.evaluate(() => window.postedActions)).includes('accelerated-solve'));
      console.log('routing: Agility and Coordinate passes stay off WebAssembly; engine=node forces Node');
      await query.close();
    }
  } finally {
    await browser.close();
  }
  console.log('accelerated_wasm_browser: ok');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
