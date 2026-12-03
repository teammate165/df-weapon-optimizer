import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {generatePasses} from '../tools/pass_optimizer.mjs';
import {generateAnytime,mergeAnytimeResults} from '../tools/anytime_optimizer.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const root = process.argv[2] ?? fileURLToPath(new URL('../.scratch/github-pages-site/data/', import.meta.url));
const read = path => JSON.parse(readFileSync(join(root,path),'utf8'));
const {shop,prices} = read('catalog.json');
const pack = read('weapons/18010000001.json');
const allowed = new Set(['13030000109','13120000342','13130000224','13340000001']);
for (const [id,display] of Object.entries(pack.display.objects)) {
  if (!allowed.has(id)) display.playerSelectable = false;
}

const modules = {curves,kernel,calculate};
const request = {
  mode:'bd', preset:'recoil',
  fixed:[{slotPath:'2/6',itemId:'13130000224'}],
  pattern_reduction_percent:5, minimum_stats:{control:20}, stat_limits:{adsTime:1000},
};
const base = {pack,shop,prices};
const coordinate = await generatePasses({...base, request:{...request, search_method:'coordinate_passes', passes:1}},modules);
const input = {...base, request:{...request, search_method:'anytime', time_limit_seconds:0}, collect_candidates:true};
const anytime = await generateAnytime(input,modules);
const [pool] = anytime.search_candidates;
const [valid] = pool.rows;
assert(valid,'Expected a feasible worker candidate');
const invalidRows = [
  {...valid,key:'invalid-cap',components:{...valid.components,pattern:anytime.pattern_constraint.maximum+1}},
  {...valid,key:'invalid-stat',stats:{...valid.stats,control:19}},
  {...valid,key:'invalid-detail',detailedViolation:0.1},
];
const invalid = {...anytime,search_candidates:[{...pool,rows:invalidRows}]};
assert(!mergeAnytimeResults([invalid],input,modules).results.some(row=>row.status==='best_found'));
const merged = mergeAnytimeResults([invalid,anytime],input,modules);

for (const result of [coordinate,anytime,merged]) {
  const rows = result.results.filter(row=>row.status==='best_found');
  assert(rows.length,'Expected at least one published build');
  for (const row of rows) {
    assert(row.components.pattern<=result.pattern_constraint.maximum);
    assert(row.stats.control>=20);
    assert(row.detailedValues.adsTime<=1000);
  }
}
console.log('Combined constraints passed in both searches and worker merge');
