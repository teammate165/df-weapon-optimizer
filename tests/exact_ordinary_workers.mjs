import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createMountSearch} from '../tools/mount_search.mjs';
import {LinearModel} from '../tools/scip_linear_model.mjs';
import {partitionExactMounts, restrictExactMountPartition, exactMountPartitionContains, excludeRootOccupancyConflicts,
  validateExactMountPartitions,exactMountPartitionRestrictions,splitExactPartition,
  validateExactPartitionSplits} from '../tools/exact_ordinary_partitions.mjs';
import {compileMounts} from '../tools/scip_mount_model.mjs';
import {solveExactOrdinary, planExactOrdinaryPartitions, combineExactOrdinaryShards,
  advanceExactOrdinaryPhases, combineExactOrdinarySplit} from '../tools/exact_ordinary.mjs';
import {runExactOrdinaryNodePool} from '../tools/exact_ordinary_node_pool.mjs';
import {sharedExactIncumbents} from '../tools/exact_ordinary_incumbents.mjs';
import {createExactOrdinaryPhase} from '../tools/exact_ordinary_phase.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const modelFor = (barrels = ['A', 'B', 'C', 'D'], magazines = []) => {
  const model = new LinearModel(), players = new Map();
  for (const [path, choices] of [['2', barrels], ['3', ['E', 'F']], ['2/1', ['G']], ['5', magazines]]) {
    for (const item of choices) players.set(path + '|' + item, {path, item, value: model.variable('mount'), cost: 0});
  }
  model.constrain(model.add(players.get('2/1|G').value, model.scale(players.get('2|A').value, -1)), '<=', 0, 'child');
  return {model, players};
};
const signature = config => config.map(row => row.slotPath + '|' + row.itemId).sort().join(',');
function comparePartitions(barrels, jobs = 4) {
  const plan = partitionExactMounts(modelFor(barrels), new Map(), 4, undefined, jobs);
  assert.equal(plan.length, jobs);
  validateExactMountPartitions(modelFor(barrels), new Map(), plan);
  assert.throws(() => validateExactMountPartitions(modelFor(barrels), new Map(), plan.slice(1)), /Incomplete/);
  const all = [...createMountSearch(modelFor(barrels)).enumerate()].map(signature).sort();
  const joined = plan.flatMap(partition => {
    const compiled = modelFor(barrels);
    const restrictions = restrictExactMountPartition(compiled, new Map(), partition);
    const rows = [...createMountSearch(compiled).enumerate(restrictions)];
    assert(rows.every(config => exactMountPartitionContains(partition, config)));
    return rows.map(signature);
  }).sort();
  assert.deepEqual(joined, all);
  return all.length;
}
const syntheticLayouts = comparePartitions(['A', 'B', 'C', 'D']);
const subdividedLayouts = comparePartitions(['A', 'B']);
assert.equal(comparePartitions(['A', 'B'], 9), subdividedLayouts);

const mixedModel = () => modelFor(['A', 'B'], ['H']);
const mixedPlan = [
  {id: 0, path: '2', choices: [null]},
  {id: 1, path: '2', choices: ['A'], secondary_path: '3', secondary_choices: [null, 'E']},
  {id: 2, path: '2', choices: ['A'], secondary_path: '3', secondary_choices: ['F']},
  {id: 3, path: '2', choices: ['B'], secondary_path: '5', secondary_choices: [null]},
  {id: 4, path: '2', choices: ['B'], secondary_path: '5', secondary_choices: ['H']},
];
validateExactMountPartitions(mixedModel(), new Map(), mixedPlan);
const mixedLayouts = mixedPlan.flatMap(partition => {
  const compiled = mixedModel();
  const restrictions = restrictExactMountPartition(compiled, new Map(), partition);
  return [...createMountSearch(compiled).enumerate(restrictions)].map(signature);
}).sort();
assert.deepEqual(mixedLayouts, [...createMountSearch(mixedModel()).enumerate()].map(signature).sort());
assert.throws(() => validateExactMountPartitions(mixedModel(), new Map(), mixedPlan.slice(0, -1)), /Incomplete/);
assert.throws(() => validateExactMountPartitions(mixedModel(), new Map(), [
  ...mixedPlan, {id: 5, path: '2', choices: ['B']},
]), /Incomplete/);
assert.throws(() => validateExactMountPartitions(mixedModel(), new Map(), [
  ...mixedPlan.slice(0, -1), {...mixedPlan.at(-1), secondary_path: '3', secondary_choices: ['E']},
]), /Incomplete/);

const thirdPlan = mixedPlan.flatMap(partition => partition.id !== 1 ? [partition] : [
  {...partition, tertiary_path: '5', tertiary_choices: [null]},
  {...partition, id: 6, tertiary_path: '5', tertiary_choices: ['H']},
]);
validateExactMountPartitions(mixedModel(), new Map(), thirdPlan);
const thirdLayouts = thirdPlan.flatMap(partition => {
  const compiled = mixedModel();
  const restrictions = restrictExactMountPartition(compiled, new Map(), partition);
  const rows = [...createMountSearch(compiled).enumerate(restrictions)];
  assert(rows.every(config => exactMountPartitionContains(partition, config)));
  return rows.map(signature);
}).sort();
assert.deepEqual(thirdLayouts, mixedLayouts);
assert.throws(() => validateExactMountPartitions(mixedModel(), new Map(), thirdPlan.filter(row => row.id !== 6)), /Incomplete/);
assert.throws(() => validateExactMountPartitions(mixedModel(), new Map(), [
  ...thirdPlan, {...thirdPlan.find(row => row.id === 6), id: 7},
]), /Incomplete/);

// Walk splits only redistribute: an owner that hands away a piece every `every`
// nodes, and pieces that split again, enumerate every layout of the parent
// exactly once between them.
function splitLayouts(model, parent, every, priority) {
  const rows = [], pieces = [];
  const run = partition => {
    const compiled = model();
    const restrictions = restrictExactMountPartition(compiled, new Map(), partition);
    let nodes = 0, serial = 0;
    const split = {requested: () => nodes % every === every - 1, give: raw => {
      const piece = raw && splitExactPartition(compiled, new Map(), partition, raw, serial + 1);
      if (!piece) return false;
      serial++;
      pieces.push(piece);
      run(piece);
      return true;
    }};
    for (const config of createMountSearch(compiled).enumerate(restrictions, () => { nodes++; }, {split, priority})) {
      assert(exactMountPartitionContains(partition, config));
      rows.push(signature(config));
    }
  };
  run(parent);
  validateExactPartitionSplits(model(), new Map(), parent, pieces);
  return {rows: rows.sort(), pieces};
}
for (const every of [1, 2, 3, 5]) {
  const whole = {id: 0, path: null, choices: []};
  const {rows, pieces} = splitLayouts(mixedModel, whole, every);
  assert.deepEqual(rows, mixedLayouts);
  assert(pieces.length > 0);
  for (const partition of mixedPlan) {
    const expected = mixedLayouts.filter(row => exactMountPartitionContains(partition,
      row.split(',').filter(Boolean).map(text => ({slotPath: text.split('|')[0], itemId: text.split('|')[1]}))));
    assert.deepEqual(splitLayouts(mixedModel, partition, every).rows, expected);
  }
  if (pieces.length > 1) {
    const siblings = pieces.filter(piece => piece.split_of === pieces[0].split_of);
    if (siblings.length > 1) assert.throws(() => validateExactPartitionSplits(mixedModel(), new Map(), whole,
      [...pieces, {...siblings[1], id: 'copy', split_of: siblings[0].split_of}]), /Overlapping/);
  }
}
// A preferred item walked before the empty choice of a path the parent requires:
// the untried empty choice is no piece, so the split moves deeper.
const preferB = (path, item) => item === 'B' ? -1 : item === null ? 0 : 1;
for (const every of [1, 2, 3]) {
  for (const parent of [{id: 0, path: '2', choices: ['B']}, {id: 1, path: '2', choices: ['A', 'B']}]) {
    const expected = mixedLayouts.filter(row => row.split(',').some(text => parent.choices.includes(text.split('|')[1]) &&
      text.startsWith('2|')));
    assert.deepEqual(splitLayouts(mixedModel, parent, every, preferB).rows, expected);
  }
}
assert.throws(() => validateExactPartitionSplits(mixedModel(), new Map(), mixedPlan[1],
  [{...mixedPlan[1], path: '2', choices: ['B'], id: '1.1', split_of: 1}]), /outside its parent/);

const size = 12 * BigUint64Array.BYTES_PER_ELEMENT;
const buffer = new SharedArrayBuffer(size);
const writer = sharedExactIncumbents(buffer), reader = sharedExactIncumbents(buffer);
assert.equal(reader.lossAt(null), Infinity);
writer.publish(null, 3.14);
writer.publish(null, 200);
writer.publish(null, 0);
writer.publish(10, 33);
writer.publish(10, 13);
writer.publish(11, 4);
assert.equal(reader.lossAt(null), 0);
assert.equal(reader.lossAt(10), 13);
assert.equal(reader.lossAt(11), Infinity);

const balanced = createExactOrdinaryPhase({kind: 'balanced', maximum: {score: 80, cost: 100},
  minimum: {score: 50, cost: 50}, incumbent: {score: 74, cost: 75}}, 120);
assert.equal(balanced.priceCeiling(), 85);
assert.equal(balanced.costCut({selectedCost: 80, suffixCosts: [5]}), false);
assert.equal(balanced.costCut({selectedCost: 80, suffixCosts: [6]}), true);
assert.equal(balanced.mountCut(20, {minimumCompletionCost: 85}), false);
assert.equal(balanced.mountCut(20, {minimumCompletionCost: 86}), true);
balanced.observe({score: 79, cost: 75});
assert.equal(balanced.priceCeiling(), 76);

const phaseBuffer = () => new SharedArrayBuffer(BigUint64Array.BYTES_PER_ELEMENT);
const balancedBuffer = phaseBuffer();
const balancedPhase = {kind: 'balanced', maximum: {score: 80, cost: 100},
  minimum: {score: 50, cost: 50}};
const balancedWriter = createExactOrdinaryPhase(balancedPhase, 120, undefined, sharedExactIncumbents(balancedBuffer));
const balancedReader = createExactOrdinaryPhase(balancedPhase, 120, undefined, sharedExactIncumbents(balancedBuffer));
balancedWriter.observe({score: 79, cost: 75});
assert.equal(balancedReader.priceCeiling(), 76);
assert.equal(balancedReader.layoutCut(21, 75), false);
assert.equal(balancedReader.layoutCut(22, 75), true);

const minimumBuffer = phaseBuffer();
const minimumPhase = {kind: 'minimum', maximum: {score: 80, cost: 100}};
const minimumWriter = createExactOrdinaryPhase(minimumPhase, 120, undefined, sharedExactIncumbents(minimumBuffer));
const minimumReader = createExactOrdinaryPhase(minimumPhase, 120, undefined, sharedExactIncumbents(minimumBuffer));
minimumWriter.observe({score: 55, cost: 65});
assert.equal(minimumReader.priceCeiling(), 65);
assert.equal(minimumReader.eligibleCost(65), true);
assert.equal(minimumReader.eligibleCost(66), false);

const root = process.argv[2] ?? fileURLToPath(new URL('../.scratch/github-pages-site/data/', import.meta.url));
const {shop, prices} = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'));
const pack = JSON.parse(readFileSync(join(root, 'weapons/18010000038.json'), 'utf8'));
const runtime = new URL('../.scratch/calibration-check/', import.meta.url);
const modules = {curves, kernel, calculate};
const m4a1 = JSON.parse(readFileSync(join(root, 'weapons/18010000001.json'), 'utf8'));
const m4a1Input = {pack: m4a1, shop, prices, request: {mode: 'bd', budget: 800}};
const m4a1Plan = planExactOrdinaryPartitions(m4a1Input, modules, {workers: 6, jobs: 32, staged: true});
const ownsChoice = (row,path,id) => exactMountPartitionRestrictions(row)
  .some(([slot,choices])=>slot===path&&choices.length===1&&choices[0]===id);
// Combo attachments split first (the integral stock in 38 removes slots), then firing timing (2/6).
assert(m4a1Plan.every(row=>row.path==='38'));
assert(m4a1Plan.some(row=>ownsChoice(row,'2/6','13130000169')));
assert(m4a1Plan.some(row=>ownsChoice(row,'38','13030000178')));
const m4a1Mounts = compileMounts(m4a1Input, kernel);
const integral = m4a1Mounts.players.get('38|13030000178').value;
assert.equal(excludeRootOccupancyConflicts(m4a1, m4a1Mounts, new Map(),
  {path: '3', choices: ['13040000114']}).get(integral), 0);
assert.equal(excludeRootOccupancyConflicts(m4a1, m4a1Mounts, new Map(),
  {path: '3', choices: [null]}).has(integral), false);
const akm = JSON.parse(readFileSync(join(root, 'weapons/18010000006.json'), 'utf8'));
const akmPlan = planExactOrdinaryPartitions({pack: akm, shop, prices, request: {mode: 'bd', budget: 800}},
  modules, {workers: 6, jobs: 32, staged: true});
assert(akmPlan.some(row=>ownsChoice(row,'2','13020000355')));
const asVal = JSON.parse(readFileSync(join(root,'weapons/18010000037.json'),'utf8'));
const asValInput={pack:asVal,shop,prices,request:{mode:'bd',budget:2000}};
const asValPlan=planExactOrdinaryPartitions(asValInput,modules,{workers:6,jobs:32,staged:true});
assert(asValPlan.every(row=>row.path==='2'));
assert(asValPlan.some(row=>ownsChoice(row,'2','13020000561')));
const lockedAsVal=planExactOrdinaryPartitions({...asValInput,request:{...asValInput.request,
  fixed:[{slotPath:'2',itemId:'13020000561'}]}},modules,{workers:6,jobs:32,staged:true});
assert(lockedAsVal.every(row=>!exactMountPartitionRestrictions(row).some(([path])=>path==='2')));
const m250 = JSON.parse(readFileSync(join(root, 'weapons/18040000003.json'), 'utf8'));
if (m250.parts['local-m250-monolith-magazine']) {
  const m250Input = {pack: m250, shop, prices, request: {mode: 'bd', budget: 2000}};
  const m250Plan = planExactOrdinaryPartitions(m250Input, modules, {workers: 6, jobs: 32, staged: true});
  assert.equal(m250Plan.length,32);
  assert(m250Plan.every(row=>row.path==='5'));
  assert(m250Plan.some(row=>ownsChoice(row,'5','local-m250-monolith-magazine')));
}
const input = {pack, shop, prices, request: {mode: 'bd', budget: 20, time_limit_seconds: 0}};
const partitions = planExactOrdinaryPartitions(input, modules, {workers: 4});
const shards = partitions.map(partition => solveExactOrdinary(input, modules, {partition, collectArchive: true}));
const serial = solveExactOrdinary(input, modules);
const merged = combineExactOrdinaryShards(partitions, shards, input, modules);
const partial = combineExactOrdinaryShards(partitions, shards.slice(0, -1), input, modules);
const expired = solveExactOrdinary(input, modules, {partition: partitions[0], collectArchive: true, deadlineEpochMs: Date.now() - 10});
const expiredMerged = combineExactOrdinaryShards(partitions, [expired, ...shards.slice(1)], input, modules);
const pooled = await runExactOrdinaryNodePool(input, modules, runtime);
let queuedProgress;
const queued = await runExactOrdinaryNodePool({...input, onProgress: event => { queuedProgress = event; }},
  modules, runtime, {workers: 2, jobs: 12});
const reduced = JSON.parse(readFileSync(join(root, 'weapons/18010000001.json'), 'utf8'));
const allowed = new Set(['13030000109', '13120000342', '13130000224', '13340000001']);
for (const [id, display] of Object.entries(reduced.display.objects)) {
  if (!allowed.has(id)) display.playerSelectable = false;
}
const staged = await runExactOrdinaryNodePool({
  pack: reduced, shop, prices,
  request: {mode:'bd', budget:shop.weapons[reduced.weaponId].gunsmithLimit, preset:'recoil',
    search_method:'exact_ordinary_staged', time_limit_seconds:0,
    fixed:[{slotPath:'2/6', itemId:'13130000224'}], minimum_stats:{control:20},
    pattern_reduction_percent:5},
}, modules, runtime, {workers:4, staged:true});
assert.deepEqual(staged.results.map(({label, cost, proof}) => [label, cost, proof]),
  // Kick score (2026-12-07): Max and Min reach the same loss, so there is no separate Balanced row; matches the
  // serial solve with and without pruning.
  [['Max', 220, 'Proven optimal'], ['Min', 160, 'Proven optimal']]);
assert.deepEqual(staged.solver.proven, {maximum:true, minimum:true, balanced:false}); // no Balanced row to prove

const ranks = result => result.results.map(({label, proof, cost, loss, handling}) => [label, proof, cost, loss, handling]);
assert.deepEqual(ranks(merged), ranks(serial));
assert.deepEqual(ranks(pooled), ranks(serial));
assert.deepEqual(ranks(queued), ranks(serial));
assert.equal(queued.solver.workers, 2);
assert.equal(queued.solver.partition_count, 12);
assert(queuedProgress.phase_complete);
assert.deepEqual(queuedProgress.partition_progress.map(({id, state}) => [id, state]),
  Array.from({length: 12}, (_, id) => [id, 'closed']));
for (const key of ['tree_nodes', 'layouts', 'evaluated']) {
  assert.equal(queuedProgress[key], queuedProgress.partition_progress.reduce((sum, row) => sum + row[key], 0));
}
assert.equal(queuedProgress.layouts, queued.solver.layouts);
assert.equal(merged.solver.layouts, serial.solver.layouts);
assert.equal(merged.solver.exhausted, true);
assert.equal(partial.solver.exhausted, false);
assert.equal(expired.solver.exhausted, false);
assert.equal(expiredMerged.solver.exhausted, false);
for (const result of [partial, expiredMerged]) {
  assert(result.results.every(row => row.proof !== 'Proven optimal'));
  assert.deepEqual(result.solver.proven, {maximum: false, minimum: false, balanced: false});
}
// Forced walk splits on a real pack: owner plus pieces give the same certificates.
const splitShards = (partition, every, phase) => {
  const out = [];
  const run = part => {
    let calls = 0;
    const pending = [];
    out.push(solveExactOrdinary(input, modules, {partition: part, collectArchive: true, phase,
      split: {requested: () => ++calls % every === 0, give: piece => { if (piece) pending.push(piece); }}}));
    for (const piece of pending) run(piece);
  };
  run(partition);
  return out;
};
let splitCount = 0;
for (const every of [7, 40]) {
  const combined = partitions.map(partition => {
    const parts = splitShards(partition, every);
    splitCount += parts.length - 1;
    return parts.length === 1 ? parts[0] : combineExactOrdinarySplit(input, modules, partition, parts);
  });
  const result = combineExactOrdinaryShards(partitions, combined, input, modules);
  assert.deepEqual(ranks(result), ranks(serial));
  assert.equal(result.solver.exhausted, true);
}
assert(splitCount > 0);
{
  const parts = splitShards(partitions[0], 7);
  if (parts.length > 2) {
    assert.throws(() => combineExactOrdinarySplit(input, modules, partitions[0], parts.slice(0, -1)), /Duplicate|coverage/);
  }
}
const splitStaged = await runExactOrdinaryNodePool({
  pack: reduced, shop, prices,
  request: {mode:'bd', budget:shop.weapons[reduced.weaponId].gunsmithLimit, preset:'recoil',
    search_method:'exact_ordinary_staged', time_limit_seconds:0,
    fixed:[{slotPath:'2/6', itemId:'13130000224'}], minimum_stats:{control:20},
    pattern_reduction_percent:5},
}, modules, runtime, {workers:4, staged:true, splitAfterMs:0});
assert.deepEqual(ranks(splitStaged), ranks(staged));
assert.throws(() => combineExactOrdinaryShards(partitions, [...shards, shards[0]], input, modules), /Unexpected/);
assert.throws(() => combineExactOrdinaryShards(partitions.slice(1), shards.slice(1), input, modules), /Incomplete/);
const controller = new AbortController();
const canceled = runExactOrdinaryNodePool({...input, signal: controller.signal}, modules, runtime);
controller.abort();
await assert.rejects(canceled, {name: 'AbortError'});

const starts = JSON.parse(readFileSync(new URL('../data/solver_starts/18010000038.json', import.meta.url), 'utf8'));
const stocked = {...input, solver_starts: starts, request: {...input.request, budget: 2000}};
const advance = (candidate, reports = []) => advanceExactOrdinaryPhases(
  planExactOrdinaryPartitions(candidate, modules, {staged: true}), reports, candidate, modules,
);
assert.equal(advance(stocked).phase.incumbent.cost, 940);
const withoutProof = advance(stocked, [[]]).result;
assert.equal(withoutProof.solver.exhausted, false);
assert(withoutProof.results.every(row => row.proof === 'Best found'));
assert.equal(advance({...stocked, request: {...stocked.request, minimum_stats: {handling: 60}}}).phase.incumbent, undefined);
const invalid = structuredClone(starts.ordinary_starts[0]);
invalid.tunes[Object.keys(invalid.tunes)[0]]['invalid calibration control'] = 1;
assert.equal(advance({...stocked, solver_starts: {...starts, ordinary_starts: [invalid]}}).phase.incumbent, undefined);
const replayed = {...input, ordinary_starts: serial.results.map(row => ({...row, loss: -1}))};
assert.equal(advance(replayed).phase.incumbent.loss, serial.results[0].loss);
assert.equal(advance({...replayed, request: {...replayed.request, budget: 0}}).phase.incumbent, undefined);
console.log(JSON.stringify({syntheticLayouts, subdividedLayouts, partitions, pooled: pooled.solver, rankings: ranks(pooled)}, null, 2));
