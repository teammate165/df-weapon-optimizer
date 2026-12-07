const assert = require('node:assert/strict');
const {chromium} = require('../.scratch/browser-qa/node_modules/playwright');
const {requireSite}=require('./site_check.cjs');

const url = process.env.STATIC_SITE_URL ?? 'http://127.0.0.1:8798/pages-catalog-exact/';
const staged = true;

async function run() {
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', {value: 8});
      window.exactOrdinaryJobs = [];
      window.exactSharedPhases = [];
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        postMessage(data, ...args) {
          if (data.action?.startsWith('exact-ordinary-')) window.exactOrdinaryJobs.push(data.action);
          if (data.action === 'exact-ordinary-shard' && data.incumbentBuffer) {
            window.exactSharedPhases.push(data.phase.kind);
          }
          if (data.action === 'exact-ordinary-shard' && data.phase?.kind === 'minimum' &&
              !data.tailHelper && window.delayMinimumOwners?.has(data.partition.id)) {
            window.delayMinimumOwners.delete(data.partition.id);
            setTimeout(() => super.postMessage(data, ...args), 1500);
            return;
          }
          if (data.action === 'exact-ordinary-shard' && data.phase?.kind === 'minimum' &&
              data.tailHelper && window.delayEarlyHelpers) {
            setTimeout(() => super.postMessage(data, ...args), 300);
            return;
          }
          if (data.action === 'exact-ordinary-shard' && window.stalledOwnerPhases?.has(data.phase?.kind) &&
              !data.tailHelper && !data.partition.secondary_path) {
            window.stalledOwnerPhases.delete(data.phase.kind);
            return;
          }
          if (data.action === 'exact-ordinary-shard' && data.phase?.kind === 'minimum') {
            if (data.tailDepth > 1) window.sawNestedHelper = true;
            if (data.tailDepth === 1 && window.stallFirstHelper) {
              window.stallFirstHelper = false;
              return;
            }
          }
          if (data.action === 'exact-ordinary-shard' && (window.failOneShard ||
              (window.failBalancedShard && data.phase?.kind === 'balanced'))) {
            window.failOneShard = false;
            window.failBalancedShard = false;
            queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
              data: {id: data.id, error: 'Test shard failure'},
            })));
            return;
          }
          if (data.action === 'exact-ordinary-shard' && window.stallOneShard) {
            window.stallOneShard = false;
            return;
          }
          super.postMessage(data, ...args);
        }
      };
    });

    const idle = () => page.waitForFunction(() => document.body.getAttribute('aria-busy') === 'false');
    // Results fold the settings groups; reopen them as a user would.
    const openSettings = async () => { for (const summary of await page.$$('.opt-group:not([open])>summary')) await summary.click(); };
    // engine=node: this test covers Node Exact ordinary (Lowest Recoil Exact otherwise runs as WebAssembly).
    await requireSite(url);await page.goto(url+'?engine=node',{waitUntil:'domcontentloaded'});
    await idle();
    assert.deepEqual(await page.locator('#optimizer-search-method option').evaluateAll(rows => rows.map(row => row.value)),
      ['exact_ordinary_staged', 'coordinate_passes']);
    await page.locator('#choose-weapon').click();
    await page.locator('#weapon-search').fill('18010000038');
    await page.locator('[data-weapon="18010000038"]').click();
    await idle();
    await page.locator('#mode').selectOption('sol');
    await idle();
    await page.locator('#optimizer-tab').click();
    await page.locator('#optimizer-search-method').selectOption('exact_ordinary_staged');
    if (staged) {
      assert(await page.locator('#hardware-acceleration').isVisible());
      // Off by default since 2026-12-07: it only ranks pattern starts and default weights are kick only.
      assert(!(await page.locator('#hardware-acceleration').isChecked()));
      for (const width of [1440, 390]) {
        await page.setViewportSize({width, height: 900});
        const dimensions = await page.locator('#hardware-acceleration-option').evaluate(label => {
          const checkbox = label.querySelector('input').getBoundingClientRect();
          const text = label.querySelector('span');
          const range = document.createRange();
          range.selectNodeContents(text);
          return [checkbox.width, checkbox.height, text.getBoundingClientRect().height,
            range.getClientRects().length, checkbox.right <= text.getBoundingClientRect().left];
        });
        // Own row under the selectors (2026-12-02): square checkbox, label on one
        // line, checkbox to its left and at least as tall as the text.
        assert(Math.abs(dimensions[0] - dimensions[1]) <= 1, JSON.stringify(dimensions));
        assert(dimensions[1] >= dimensions[2] - 1, JSON.stringify(dimensions));
        assert.deepEqual(dimensions.slice(3), [1, true]);
      }
      await page.setViewportSize({width: 1440, height: 900});
      await page.locator('#optimizer-preset').selectOption('agility');
      assert.equal(await page.locator('#optimizer-search-method').inputValue(), 'coordinate_passes');
      assert(await page.locator('#optimizer-search-method option[value="exact_ordinary_staged"]').isDisabled());
      await page.locator('#optimizer-preset').selectOption('recoil');
      await page.locator('#optimizer-search-method').selectOption('exact_ordinary_staged');
    }
    await page.locator('#budget-0').fill('0');
    await page.locator('#solver-time-limit').selectOption('5');
    await page.locator('#add-limit').click();
    await page.locator('#stat-picker').selectOption('adsTime');
    await page.locator('#limit-adsTime').fill('1000');
    assert.equal(await page.locator('#optimizer-search-method').inputValue(), 'exact_ordinary_staged');
    await page.locator('#generate').click();
    await idle();
    assert.match(await page.locator('#results').textContent(), /Proven optimal/);
    assert.match(await page.locator('#results').textContent(), /ADS time/);
    assert.match(await page.locator('#detailed-limit-status').textContent(), /meets all active limits/);
    const jobs = await page.evaluate(() => window.exactOrdinaryJobs);
    assert(!jobs.includes('exact-ordinary-gpu-starts'));
    const shards = jobs.filter(action => action === 'exact-ordinary-shard').length;
    assert(shards > 1);
    assert(jobs.includes(staged ? 'exact-ordinary-advance' : 'exact-ordinary-merge'));
    if (staged) assert.equal(jobs.filter(action => action === 'exact-ordinary-start').length, 1);
    await openSettings();
    await page.getByRole('button', {name: 'Remove ADS time'}).click();
    await page.locator('[data-apply]').click();
    await idle();
    assert.equal(await page.locator('#builder-tab').getAttribute('aria-selected'), 'true');

    await page.locator('#optimizer-tab').click();
    await openSettings();
    await page.locator('#add-limit').click();
    await page.locator('#stat-picker').selectOption('adsTime');
    await page.locator('#limit-adsTime').fill('0');
    await page.locator('#generate').click();
    await idle();
    assert.match(await page.locator('#detailed-limit-status').textContent(), /No ordinary build meets all active limits/);
    await openSettings();
    await page.getByRole('button', {name: 'Remove ADS time'}).click();

    await page.evaluate(() => { window.failOneShard = true; });
    await page.locator('#generate').click();
    await idle();
    assert.doesNotMatch(await page.locator('#results').textContent(), /Proven optimal/);
    assert.match(await page.locator('#results').textContent(), /Best found|Search incomplete/i);

    await page.evaluate(() => { window.stallOneShard = true; });
    const stalledAt = Date.now();
    await page.locator('#generate').click();
    await idle();
    assert(Date.now() - stalledAt < 8000);
    assert.doesNotMatch(await page.locator('#results').textContent(), /Proven optimal/);
    assert.match(await page.locator('#status').textContent(), /Search incomplete/);

    await page.locator('#mode').selectOption('bd');
    await idle();
    await page.locator('#optimizer-tab').click();
    await page.locator('#generate').click();
    await page.locator('#cancel-generate').click();
    await idle();
    assert.match(await page.locator('#results').textContent(), /Search cancelled/);
    await page.locator('#generate').click();
    await idle();
    assert.doesNotMatch(await page.locator('#results').textContent(), /Proven optimal/);
    let phaseProofs;
    if (staged) {
      let expandTailFixture = false;
      await page.exposeFunction('expandTailFixture', () => { expandTailFixture = true; });
      await page.route('**/data/weapons/18010000001.json*', async route => {
        const response = await route.fetch();
        const pack = await response.json();
        const allowed = new Set(['13030000109', '13120000342', '13130000224', '13340000001']);
        if (expandTailFixture) allowed.add('13110000042');
        for (const [part, display] of Object.entries(pack.display.objects)) {
          if (!allowed.has(part)) display.playerSelectable = false;
        }
        await route.fulfill({response, json: pack});
      });
      phaseProofs = await page.evaluate(async () => {
        const moduleUrl = performance.getEntriesByType('resource')
          .find(({name}) => new URL(name).pathname.endsWith('/static-client.js')).name;
        const {createStaticClient} = await import(moduleUrl);
        const client = createStaticClient({exactOrdinary: true, workerCount: 4});
        const queued = createStaticClient({exactOrdinary: true, workerCount: 1, exactOrdinaryJobs: 8, gpuStarts: false});
        const assisted = createStaticClient({exactOrdinary: true, workerCount: 4, exactOrdinaryJobs: 4, exactOrdinaryTailDelayMs: 10, gpuStarts: false});
        // Mixed weights so Max and Min differ and all three phases run (kick-only defaults give one loss).
        const request = {weapon_id: '18010000001', mode: 'bd', preset: 'recoil', weights: {pattern: 0.4, camera: 0.2, kick: 0.4},
          search_method: 'exact_ordinary_staged', time_limit_seconds: 30,
          fixed: [{slotPath: '2/6', itemId: '13130000224'}], minimum_stats: {control: 20},
          pattern_reduction_percent: 5, stat_limits: {adsTime: 1000}};
        try {
          const complete = await client('optimize', request);
          if (!complete.pattern_constraint || complete.results.some(row => row.components.pattern > complete.pattern_constraint.maximum)) {
            throw Error('Staged search returned a build outside the requested pattern cap');
          }
          if (complete.results.some(row => !Number.isFinite(row.detailedValues?.adsTime) ||
              row.detailedValues.adsTime > request.stat_limits.adsTime)) {
            throw Error('Staged search returned a build outside the requested ADS time cap');
          }
          const subdivided = await queued('optimize', request);
          const signature = result => JSON.stringify(result.results.map(({label, cost, loss, handling, proof}) =>
            [label, cost, loss, handling, proof]));
          if (subdivided.solver.partition_count < 2 || signature(complete) !== signature(subdivided)) {
            throw Error('Queued exact jobs disagreed with the certified results');
          }
          window.stalledOwnerPhases = new Set(['maximum', 'minimum', 'balanced']);
          const rescued = await assisted('optimize', {...request, time_limit_seconds: 0},
            {signal: AbortSignal.timeout(12000)});
          const tailJobs = rescued.solver.phases.flatMap(phase => phase.partitions
            .filter(partition => partition.mount_pruning?.tail_jobs)
            .map(partition => [phase.phase, partition.mount_pruning.tail_jobs]));
          // Every phase that ran gets helpers; kick-only weights can give Max and Min one loss, so no Balanced phase.
          if (tailJobs.map(([phase]) => phase).join(',') !== rescued.solver.phases.map(phase => phase.phase).join(',') ||
              rescued.solver.phases.length < 2 ||
              signature(rescued) !== signature(complete)) {
            throw Error(tailJobs.length ? 'Idle helpers changed a staged certificate' : 'No tail-helper jobs ran (the fixture needs a partition without a secondary path)');
          }
          for (const owners of [3, 2]) {
            window.delayMinimumOwners = new Set(owners === 3 ? [0, 1, 2] : [1, 2]);
            window.delayEarlyHelpers = true;
            let helped = false;
            const active = new Set();
            const early = await assisted('optimize', {...request, time_limit_seconds: owners === 2 ? 30 : 0}, {
              signal: AbortSignal.timeout(12000),
              onProgress(progress) {
                if (progress.active_workers > 4) throw Error('Tail workers exceeded the worker budget');
                if (progress.category === 'minimum') active.add(`${progress.active_workers}/${progress.active_helpers}`);
                if (progress.category === 'minimum' && progress.active_workers === 4 &&
                    progress.active_helpers === 4 - owners) helped = true;
              },
            });
            window.delayEarlyHelpers = false;
            if (!helped || signature(early) !== signature(complete)) {
              throw Error(`Idle workers did not help while ${owners} Minimum partitions were active (${[...active]})`);
            }
          }
          window.failBalancedShard = true;
          const partial = await client('optimize', request);
          await window.expandTailFixture();
          const referenceClient = createStaticClient({workerCount:1, gpuStarts:false});
          const nestedClient = createStaticClient({workerCount:4, exactOrdinaryJobs:4, exactOrdinaryTailDelayMs:10, gpuStarts:false});
          try {
            const reference = await referenceClient('optimize', request);
            window.stalledOwnerPhases = new Set(['minimum']);
            window.stallFirstHelper = true;
            const nested = await nestedClient('optimize', {...request, time_limit_seconds:0},
              {signal: AbortSignal.timeout(12000)});
            if (!window.sawNestedHelper || signature(nested) !== signature(reference)) {
              throw Error('An idle worker did not subdivide an unfinished helper with a matching proof');
            }
          } finally {
            await referenceClient('dispose');
            await nestedClient('dispose');
          }
          return {costs: complete.results.map(({label, cost}) => [label, cost]),
            complete: complete.solver.proven, partial: partial.solver.proven,
            phasedExhaustion: partial.solver.phases.map(({exhausted}) => exhausted),
            queuedJobs: subdivided.solver.partition_count, tailJobs, earlyAssistOwners: [3, 2]};
        } finally {
          await client('dispose');
          await queued('dispose');
          await assisted('dispose');
        }
      });
      assert.deepEqual(phaseProofs.costs, [['Max', 260], ['Balanced', 200], ['Min', 160]]);
      assert.deepEqual(phaseProofs.complete, {maximum: true, minimum: true, balanced: true});
      assert.deepEqual(phaseProofs.partial, {maximum: true, minimum: true, balanced: false});
      assert.deepEqual(phaseProofs.phasedExhaustion, [true, true, false]);
      const sharedPhases = await page.evaluate(() => crossOriginIsolated ? [...new Set(window.exactSharedPhases)] : []);
      if (await page.evaluate(() => crossOriginIsolated)) {
        assert.deepEqual(sharedPhases, ['maximum', 'minimum', 'balanced']);
      }
    }
    assert.deepEqual(pageErrors, []);
    return {url, staged, shards, proofAndApply: true, failedShard: true, stalledShard: true, deadline: true, cancelAndRestart: true,
      phaseProofs};
  } finally {
    await browser.close();
  }
}

run().then(report => console.log(JSON.stringify(report, null, 2))).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
