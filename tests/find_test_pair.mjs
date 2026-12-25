// tools/find_test_pair.mjs: a pair varies what was asked, holds the rest, and mounts nothing the weapon's sweep entry bans.
//
//   node tests/find_test_pair.mjs <export>/data
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fireTimingParts} from '../tools/timed_recoil.mjs';

const data = process.argv[2];
if (!data) throw Error('Pass <export>/data');
mkdirSync('.scratch/test-logs', {recursive: true});
const find = (...args) => spawnSync(process.execPath, ['tools/find_test_pair.mjs', '--data', data, '--seconds', '4', ...args], {encoding: 'utf8'});
const near = (a, b) => Math.abs(a - b) <= 0.05 * Math.max(a, b);
// Full auto and burst: the two ways climb and sideways are read.
for (const [weapon, id] of [['M4A1', '18010000001'], ['M16A4', '18010000014']]) {
  const out = `.scratch/test-logs/find_test_pair-${id}.json`, run = find('--weapon', weapon, '--more', 'climb', '--less', 'sideways', '--out', out);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const pairs = JSON.parse(readFileSync(out, 'utf8')), pack = JSON.parse(readFileSync(join(data, 'weapons', `${id}.json`), 'utf8'));
  assert(pairs.length);
  const banned = new Set(fireTimingParts(pack, 'sol'));
  for (const {a, b, changed} of pairs) {
    assert(b.climb >= 1.3 * a.climb && a.sideways >= 1.3 * b.sideways, `${weapon}: varied measures`);
    for (const name of ['kick', 'shake', 'breath']) assert(near(a[name], b[name]), `${weapon}: ${name} is held`);
    assert.equal(a.string_ms, b.string_ms);
    assert.equal(a.row, b.row);
    assert(changed.length >= 1 && changed.length <= 4);
    for (const {itemId} of [...a.config, ...b.config]) assert(!banned.has(itemId), `${weapon}: ${itemId} changes fire rate`);
  }
}
assert.equal(find('--weapon', 'M4A1', '--more', 'recoil').status, 2, 'unknown measure');
assert.equal(find('--weapon', 'M4A1').status, 2, 'nothing to vary');
console.log('find_test_pair: ok');
