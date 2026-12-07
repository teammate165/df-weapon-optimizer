// Spike (throwaway): build the Accelerated model in Chrome from the static export and compare with Node's.
//   node .scratch/wasm-spike/browser-model.cjs <site-url> <weapon> <node-model.json>
const {chromium} = require('../../../.scratch/browser-qa/node_modules/playwright');
const {readFileSync} = require('node:fs');

(async () => {
  const [url, weapon, nodeModelFile] = process.argv.slice(2);
  const browser = await chromium.launch({channel: 'chrome'});
  try {
    const page = await browser.newPage();
    await page.goto(new URL('index.html', url).href);
    const out = await page.evaluate(async weapon => {
      const base = new URL('./', location.href);
      const curves = await import(new URL('runtime/curves.mjs', base));
      const kernel = await import(new URL('runtime/kernel.mjs', base));
      const {t: calculate} = await import(new URL('runtime/attributes.mjs', base));
      const {buildAcceleratedModel} = await import(new URL('model/accelerated_model.mjs', base));
      const catalog = await (await fetch(new URL('data/catalog.json', base))).json();
      const pack = await (await fetch(new URL(`data/weapons/${weapon}.json`, base))).json();
      const t = performance.now();
      const model = buildAcceleratedModel({pack, shop: catalog.shop, prices: catalog.prices, mode: 'bd',
        modules: {curves, kernel, calculate}, stamp: {}});
      return {ms: performance.now() - t, json: JSON.stringify(model)};
    }, weapon);
    const strip = m => { const c = JSON.parse(m); delete c.stamp; return JSON.stringify(c); };
    const node = readFileSync(nodeModelFile, 'utf8');
    console.log(JSON.stringify({weapon, browser_ms: Math.round(out.ms), bytes: out.json.length,
      identical_except_stamp: strip(out.json) === strip(node)}));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
