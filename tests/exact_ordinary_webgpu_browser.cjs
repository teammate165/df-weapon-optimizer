const assert = require('node:assert/strict');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');

const url = process.env.STATIC_SITE_URL ?? 'http://127.0.0.1:8796/';

async function optimize(browser, {gpu, failGpuWorker = false, combo = false}) {
  const page = await browser.newPage();
  try {
    const harness = new URL('__webgpu_test__?exact-ordinary=staged' + (gpu ? '&webgpu=1' : ''), url).href;
    if (failGpuWorker) await page.addInitScript(() => {
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        postMessage(data, ...args) {
          if (data.action !== 'exact-ordinary-gpu-starts') return super.postMessage(data, ...args);
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
            data: {id: data.id, error: 'Test GPU worker failure'},
          })));
        }
      };
    });
    if (combo) await page.route('**/data/weapons/18010000001.json*', async route => {
      const response = await route.fetch();
      const pack = await response.json();
      const allowed = new Set(['13040000104', '13040000114', '13030000115', '13030000178']);
      for (const [id, item] of Object.entries(pack.display.objects)) {
        if (!allowed.has(id)) item.playerSelectable = false;
      }
      await route.fulfill({response, json: pack});
    });
    await page.route(harness, route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
    await page.goto(harness);
    return await page.evaluate(async ({clientUrl, combo}) => {
      const {createStaticClient} = await import(clientUrl);
      const client = createStaticClient({workerCount: 2, exactOrdinaryJobs: combo ? 3 : undefined, engine: 'node'});
      try {
        const progress = [];
        const result = await client('optimize', {weapon_id: combo ? '18010000001' : '18010000038', mode: 'bd',
          preset: 'recoil', weights: {pattern: 0.4, camera: 0.2, kick: 0.4}, budget: combo ? 800 : 20, time_limit_seconds: combo ? 10 : 0,
          search_method: 'exact_ordinary_staged'}, {onProgress: row => progress.push(row)});
        return {...result, progress};
      } finally {
        await client('dispose');
      }
    }, {clientUrl: new URL('static-client.js', url).href, combo});
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const cpu = await optimize(browser, {gpu: false});
    const webgpu = await optimize(browser, {gpu: true});
    const fallback = await optimize(browser, {gpu: true, failGpuWorker: true});
    const winners = result => result.results.map(({label, loss, handling, cost, proof}) =>
      [label, loss, handling, cost, proof]);
    assert(cpu.solver.exhausted && webgpu.solver.exhausted && fallback.solver.exhausted);
    assert.equal(cpu.solver.gpu_starts, undefined);
    assert.equal(webgpu.solver.gpu_starts.status, 'ranked', JSON.stringify(webgpu.solver.gpu_starts));
    assert(webgpu.solver.gpu_starts.shortlisted > 0);
    assert.equal(fallback.solver.gpu_starts.status, 'fallback');
    assert.match(fallback.solver.gpu_starts.reason, /Test GPU worker failure/);
    assert.deepEqual(winners(webgpu), winners(cpu));
    assert.deepEqual(winners(fallback), winners(cpu));
    const combo = await optimize(browser, {gpu: false, combo: true});
    assert(combo.solver.exhausted);
    assert.equal(combo.solver.workers, 2);
    assert.equal(combo.solver.partition_count, 3);
    assert(combo.solver.phases[0].partitions.some(row => row.path === '38' && row.choices.length === 1 && row.choices[0] === '13030000178'));
    const max = combo.solver.phases[0];
    const progress = combo.progress.filter(row => row.category === 'maximum');
    assert.equal(progress[0].closed_partitions, 0);
    assert.equal(progress.at(-1).closed_partitions, 3);
    assert.equal(progress.at(-1).proof.absolute_gap, 0);
    assert.equal(progress.at(-1).tree_nodes, max.nodes);
    assert.equal(progress.at(-1).evaluated, max.evaluated);
    assert.equal(progress.at(-1).mount_bound_cuts,
      max.partitions.reduce((sum, row) => sum + (row.mount_pruning?.cuts ?? 0), 0));
    console.log(JSON.stringify({webgpu: webgpu.solver.gpu_starts, fallback: fallback.solver.gpu_starts,
      combo: {workers: combo.solver.workers, partitions: combo.solver.partition_count}}));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
