// The layout stat bound skips checks whose controls kept their ranges and
// memoizes check results by integer positions. Every classify() after any
// sequence of range changes must equal a freshly prepared bound's verdict.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createOrdinaryControls, prepareOrdinaryStatBound} from '../tools/exact_ordinary_bounds.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass the data directory of a local Pages export');
const read = filename => JSON.parse(readFileSync(join(data, filename), 'utf8'));
const modules = {curves, kernel, calculate};
const pack = read('weapons/18010000052.json');
const mode = 'bd';
const config = [{slotPath:'3', itemId:'13040000119'}, {slotPath:'2', itemId:'13020000628'},
  {slotPath:'4/8', itemId:'13140000037'}, {slotPath:'11', itemId:'13110000042'}];
const build = curves.o(pack, config, mode);
assert.equal(build.config.length, config.length);
const create = createOrdinaryControls(pack, {}, curves);
const tableCache = new Map();
const baselineState = () => kernel.u(pack, build, {mode, tacticalEffective: true, tunes: {}});

let seed = 12345;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const report = [];
// The first set runs the RMS check (its bound stays near 0.3 on this layout) beside ADS;
// the second covers the other projected checks.
for (const limits of [{gunStabilityVerticalRms: 0.31, adsTime: 300},
  {adsTime: 330, adsSpeed: 3.215, velocity: 700, movementSway: 1, randomKickVertical: 0.5, springKickVertical: 0.6}]) {
  const controls = create(build, false);
  const prepare = fixedState => prepareOrdinaryStatBound({pack, build, mode, controls, modules, limits,
    minimums: {}, baselineState, tableCache, fixedState});
  let fixedCalls = 0;
  const shared = baselineState();
  const bound = prepare(() => (fixedCalls++, shared));
  assert(bound, 'stat bound prepared');
  assert.equal(fixedCalls, 1);
  const indices = [...bound.indices];
  assert(indices.length >= 2);
  const ranges = controls.map(({positions}) => [0, positions.length - 1]);
  const verdicts = {'-1': 0, 0: 0, 1: 0};
  for (let step = 0; step < 3000; step++) {
    const index = indices[Math.floor(random() * indices.length)];
    const end = controls[index].positions.length - 1;
    // Narrow one control, repeat its range, or reset every control (as the search backtracks).
    const kind = random();
    if (kind < 0.2) {
      for (const i of indices) {
        ranges[i] = [0, controls[i].positions.length - 1];
        bound.setRange(i, ...ranges[i]);
      }
    } else {
      let lo = 0, hi = end;
      if (kind < 0.85) {
        lo = Math.floor(random() * (end + 1));
        hi = Math.min(end, lo + (random() < 0.5 ? Math.floor(random() * 3) : Math.floor(random() * (end + 1 - lo))));
      } else [lo, hi] = ranges[index];
      ranges[index] = [lo, hi];
      bound.setRange(index, lo, hi);
    }
    const verdict = bound.classify();
    const fresh = prepare();
    for (const i of indices) fresh.setRange(i, ...ranges[i]);
    assert.equal(verdict, fresh.classify(), `step ${step}: ${JSON.stringify(indices.map(i => ranges[i]))}`);
    assert.equal(bound.rejects(), verdict < 0);
    verdicts[verdict]++;
  }
  assert(Object.values(verdicts).filter(Boolean).length >= 2, JSON.stringify(verdicts));
  report.push({limits: Object.keys(limits), controls: indices.length, verdicts});
}
console.log(JSON.stringify(report));
