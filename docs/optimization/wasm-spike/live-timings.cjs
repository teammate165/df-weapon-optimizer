// Live-site timings (plan docs/superpowers/plans/2026-12-07-live-wasm-solver.md, Task 6): Lowest Recoil Exact in
// Chrome on a local export, engine=wasm vs engine=node, Detonation kick only, one run at a time; certificates compared
// with the native binary (one thread). Node runs stop at NODE_CAP seconds (default 300).
//
//   STATIC_SITE_URL=http://127.0.0.1:8798/<export>/ ACCELERATED_DATA=.scratch/<export>/data node docs/optimization/wasm-spike/live-timings.cjs [ids]
const {readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require(resolve('.scratch/browser-qa/node_modules/playwright'));

const url = process.env.STATIC_SITE_URL ?? 'http://127.0.0.1:8798/pages-wasm/';
const data = process.env.ACCELERATED_DATA ?? '.scratch/pages-wasm/data';
const nodeCap = Number(process.env.NODE_CAP ?? 300);
const kick = {pattern: 0, camera: 0, kick: 1};
const weapons = (process.argv[2] ?? '18020000001,18010000038,18010000017,18010000006,18010000001,18040000004').split(',');
const key = rows => JSON.stringify(rows.map(({label, cost, loss}) => [label, cost, loss]).sort());

(async () => {
  const {solveAccelerated} = await import(pathToFileURL(resolve('tools/accelerated_solve.mjs')).href);
  const {loadWeapon} = await import(pathToFileURL(resolve('tools/proof_cli.mjs')).href);
  const catalog = JSON.parse(readFileSync(join(data, 'catalog.json'), 'utf8'));
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    for (const weapon of weapons) {
      const budget = catalog.shop.weapons[weapon].gunsmithLimit;
      const native = await solveAccelerated({weapon, mode: 'bd', weights: kick, request: {budget}, data, threads: 1});
      const expected = key(native.results);
      const row = {weapon, name: loadWeapon(data, weapon).name};
      for (const engine of ['wasm', 'node']) {
        const page = await browser.newPage();
        await page.goto(url, {waitUntil: 'domcontentloaded'});
        const out = await page.evaluate(async ({weapon, engine, limit, kick}) => {
          const {createStaticClient} = await import(new URL('./static-client.js', location.href).href);
          const client = createStaticClient({workerCount: 4, engine});
          const t = performance.now();
          const result = await client('optimize', {weapon_id: weapon, mode: 'bd', preset: 'recoil', weights: kick,
            search_method: 'exact_ordinary_staged', time_limit_seconds: limit, shot_count: 20, config: [], tunes: {}});
          const ms = performance.now() - t;
          client('dispose');
          return {ms, engine: result.solver.engine, rows: result.results.map(r => ({label: r.label, cost: r.cost, loss: r.loss, proof: r.proof}))};
        }, {weapon, engine, limit: engine === 'node' ? nodeCap : 0, kick});
        await page.close();
        const certified = out.rows.length > 0 && out.rows.every(r => r.proof === 'Proven optimal');
        row[engine] = {s: +(out.ms / 1e3).toFixed(2), ran: out.engine, certified, identical: certified && key(out.rows) === expected};
      }
      console.log(JSON.stringify(row));
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
