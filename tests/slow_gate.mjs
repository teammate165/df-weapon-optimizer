// The slowdown gate of tools/bench_rust.mjs and tools/verify_rust.mjs: big slowdowns count, noise and speed-ups do not.
import assert from 'node:assert/strict';
import {slowdowns} from '../tools/proof_cli.mjs';

const before = {prepare_ms: 300, search_ms: 2000};
assert.deepEqual(slowdowns(before, [{prepare_ms: 280, search_ms: 2600}]), []);  // machine noise
assert.deepEqual(slowdowns(before, [{prepare_ms: 900, search_ms: 100}]), []);  // three times, but under a second
assert.deepEqual(slowdowns(before, [{prepare_ms: 1900, search_ms: 2000}]), ['prepare 300 -> 1900 ms']);
assert.deepEqual(slowdowns(before, [{prepare_ms: 300, search_ms: 9000}, {prepare_ms: 300, search_ms: 7000}]), ['search 2000 -> 7000 ms']);
assert.deepEqual(slowdowns(before, [{prepare_ms: 300, search_ms: 9000}, {prepare_ms: 300, search_ms: 2100}]), []);  // one unlucky race
console.log('slowdown gate: ok');
