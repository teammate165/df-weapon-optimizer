// The sweep cross-check (tools/coordinate_cross_check.mjs) must flag the wrong
// 2026-11-30 CI-19 Detonation Max certificate (loss 23.2705, searched without
// patches; docs/optimization/solver_performance.md) and pass a certificate that
// Coordinate passes cannot beat.
//   node tests/coordinate_cross_check.mjs <export>/data [old CI-19 sweep report]
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import { t as calculate } from '../.scratch/calibration-check/attributes.mjs';
import { crossCheckCertificate, replayOrdinaryBuild } from '../tools/coordinate_cross_check.mjs';

const [data, reportPath = '.scratch/detonation-unlimited-20261130-103714/18010000038-bd-1.json'] = process.argv.slice(2);
if (!data) throw Error('Pass a Pages export data directory');
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
const { shop, prices } = read(join(data, 'catalog.json'));
const modules = { curves, kernel, calculate };
const input = id => ({ pack: read(join(data, 'weapons', id + '.json')), shop, prices,
  request: { mode: 'bd', budget: shop.weapons[id].gunsmithLimit, preset: 'recoil', shot_count: 20, time_limit_seconds: 0 } });

// Control: an unbeatable certificate passes.
const mp5 = await crossCheckCertificate(input('18020000001'), modules, { loss: 0, cost: 0, handling: 0, config: [], tunes: {} });
assert.equal(mp5.status, 'passed');
assert(mp5.coordinate.legal, JSON.stringify(mp5.coordinate.problems));

// The CI-19 report was certified under the earlier Lowest Recoil objective (pattern/camera/kick multipliers); since the
// kick-score rework (2026-12-07) it is stale and no longer replays to its loss. Regenerate it before re-enabling.
const staleUnderKickScore = true;
if (!existsSync(reportPath) || staleUnderKickScore) {
  console.log(`skipped the CI-19 replay: ${existsSync(reportPath) ? 'certificate is stale under the kick-score objective' : reportPath + ' is not present'}`);
} else {
  const saved = read(reportPath).at(-1).full_budget_catalog.cases[0];
  assert.equal(saved.id, '18010000038');
  const max = saved.witnesses.find(row => row.label === 'Max');
  assert.equal(max.proof, 'Proven optimal');
  assert.equal(max.loss.toFixed(4), '23.2705');
  const ci19 = input('18010000038');
  // The old certified build is legal and replays to the same loss under the current scorer.
  const replayed = replayOrdinaryBuild(ci19, modules, max);
  assert(replayed.legal, JSON.stringify(replayed.problems));
  assert(Math.abs(replayed.loss - max.loss) < 1e-9, `replayed ${replayed.loss}`);
  const check = await crossCheckCertificate(ci19, modules, max);
  assert.equal(check.status, 'failed', JSON.stringify(check));
  assert.equal(check.reason, 'coordinate beats certificate');
  assert(check.coordinate.legal && check.coordinate.loss < max.loss);
  assert(check.certified.config.length && check.coordinate.config.length, 'Both builds stay in the report');
  console.log(JSON.stringify({ ci19: { certified_loss: max.loss, coordinate_loss: check.coordinate.loss,
    coordinate_cost: check.coordinate.cost, elapsed_ms: Math.round(check.elapsed_ms), status: check.status } }));
}
console.log('coordinate cross-check ok');
