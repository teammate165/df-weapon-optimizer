import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import { t as calculate } from '../.scratch/calibration-check/attributes.mjs';
import { combineExactOrdinaryShards, exactOrdinaryDomainContains, planExactOrdinaryPartitions, runExactOrdinaryPhases,
  solveExactOrdinary } from '../tools/exact_ordinary.mjs';
import { DOMAIN_REDUCTION_REASONS } from '../tools/exact_ordinary_domain.mjs';
import { crossCheckCertificate } from '../tools/coordinate_cross_check.mjs';
import { runExactOrdinaryNodePool } from '../tools/exact_ordinary_node_pool.mjs';
import { createProgressCompactor } from '../tools/proof_progress_line.mjs';
import { createBranchScoreBound } from '../tools/branch_score_bounds.mjs';
import { compileMounts } from '../tools/scip_mount_model.mjs';
import { createExactOrdinaryMountBound } from '../tools/exact_ordinary_mount_bounds.mjs';
import { createMountSearch } from '../tools/mount_search.mjs';
import { timedRecoil } from '../tools/timed_recoil.mjs';
import { presets } from '../tools/optimizer_presets.mjs';
import { detailedStats, detailedValue } from '../builder/detailed-stats.mjs';
import { addGunStability } from '../tools/gun_stability.mjs';
import { addDetailedValues, detailedStatValues } from '../tools/detailed_stat_values.mjs';
import { createExactOrdinaryPhase, ordinaryBalancedMerit, ordinaryConfigKey,
  ordinaryTunesKey } from '../tools/exact_ordinary_phase.mjs';
import { sharedExactIncumbents } from '../tools/exact_ordinary_incumbents.mjs';
import { deterministicNorm } from '../docs/optimization/deterministic-norm.mjs';
import { nodeNormRuntime, v8NormFloorFor } from '../docs/optimization/v8-norm-floor.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildAcceleratedModel } from '../tools/accelerated_model.mjs';
import { exactOrdinaryResult, solveAccelerated } from '../tools/accelerated_solve.mjs';
import { defaultRecoilWeights, legacyRecoilWeights } from '../builder/optimizer_weights.mjs';
// Mixed weights (pattern, camera and kick all scored): the earlier default, kept as the oracle's mixed case since the
// default became kick only (2026-12-07).
const mixedWeights = legacyRecoilWeights;

const [data, ...options] = process.argv.slice(2);
if (!data) throw Error('Pass a local Pages export data directory, optionally with --catalog or --full-budget-catalog');
const reportPath = options.find(option => !option.startsWith('--'));
const optionValue = (name, fallback) => options.find(option => option.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const runtime = new URL('../.scratch/calibration-check/', import.meta.url);
const variableNormLower = v8NormFloorFor(nodeNormRuntime(process));

function read(path) {
  const bytes = readFileSync(path);
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

const { shop, prices, weapons } = read(join(data, 'catalog.json'));
const loadPack = id => read(join(data, 'weapons', id + '.json'));
const modules = { curves, kernel, calculate };
const targets = { control: '3', handling: '5', stability: '6', accuracy: '4' };
const compare = (a, b) => a.loss - b.loss || a.handling - b.handling || a.cost - b.cost;

{
  const maximum = {score: 60, cost: 600};
  const minimum = {score: 36, cost: 200};
  const incumbent = {score: 55, cost: 400};
  const stage = createExactOrdinaryPhase({kind: 'balanced', maximum, minimum, incumbent}, 800, () => Infinity);
  const merit = ordinaryBalancedMerit(maximum, minimum);
  const ceiling = stage.priceAtLoss(48);
  assert(ceiling < stage.priceCeiling());
  assert(merit(52, ceiling) >= merit(incumbent.score, incumbent.cost));
  assert(merit(52, ceiling + 1) < merit(incumbent.score, incumbent.cost));
}

function equipmentKey(config) {
  return JSON.stringify(config.map(({ slotPath, itemId }) => [slotPath, itemId]).sort());
}

// The weight-free part of a score (mounts, fold, raw components, stats, detailed values) for one pack, request (less its
// weights) and norm: the fixtures enumerate the same builds once per weight set and once more for Exact ordinary.
const weightFree = new WeakMap();

function native(pack, request, portableLegacyNorm) {
  const mode = request.mode;
  const packMemo = weightFree.get(pack) ?? weightFree.set(pack, new Map()).get(pack);
  const scope = JSON.stringify({ ...request, weights: undefined, portableLegacyNorm: Boolean(portableLegacyNorm) });
  const memo = packMemo.get(scope) ?? packMemo.set(scope, new Map()).get(scope);
  const resolve = config => curves.o(pack, config, mode);
  const scorer = presets.recoil.create({ pack, request, ...modules, mode, resolve,
    recoilNorm: portableLegacyNorm ? deterministicNorm : undefined });
  const reference = scorer.raw(resolve(request.config ?? []), request.tunes ?? {}).pattern;
  const cap = request.pattern_reduction_percent === undefined
    ? Infinity : reference * (1 - request.pattern_reduction_percent / 100);
  const costs = mode === 'bd' ? shop.partCosts : prices;
  function score(config, tunes) {
    const key = ordinaryConfigKey(config) + '#' + ordinaryTunesKey(tunes);
    const known = memo.get(key) ?? memo.set(key, measure(config, tunes)).get(key);
    const { cost, components, stats, detailedValues } = known;
    const [loss, handling] = scorer.objectives(components);
    const shortfall = Object.entries(request.minimum_stats ?? {})
      .reduce((sum, [key, minimum]) => sum + Math.max(0, minimum - stats[key]), 0);
    const limits = Object.entries(request.stat_limits ?? {});
    const meetsLimits = limits.every(([id, limit]) => Number.isFinite(detailedValues[id]) &&
      (detailedStats[id].direction === 'min' ? detailedValues[id] >= limit : detailedValues[id] <= limit));
    return { cost, loss, handling, gain: 100 - loss, components, stats, detailedValues,
      eligible: (cost === null || cost <= request.budget + 1e-8) && shortfall <= 1e-8 &&
        components.pattern <= cap && meetsLimits };
  }
  // One resolved build per layout, its checks and its tuning grids: scoring never changes the build (every fixture's
  // builds compare equal before and after scoring, 2026-12-07), so the tunings of a layout share it.
  const layouts = new Map();
  function layout(config) {
    const key = ordinaryConfigKey(config);
    if (layouts.has(key)) return layouts.get(key);
    const build = resolve(config);
    assert.equal(equipmentKey(build.config), equipmentKey(config), 'Native mount identities changed on replay');
    for (const lock of request.fixed ?? []) {
      assert(build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId));
    }
    const cost = mode === 'mp' ? null : build.mounted
      .filter(row => row.source === 'equipped')
      .reduce((sum, row) => sum + costs[row.itemId], 0);
    assert(cost === null || Number.isFinite(cost));
    const grids = new Map();
    const grid = (path, id) => {
      const gridKey = path + '|' + id;
      if (!grids.has(gridKey)) {
        const attachment = build.mounted.find(row => row.slotPath === path);
        assert(attachment);
        const control = curves.c(pack, attachment, id);
        grids.set(gridKey, new Set(control && control.enabled !== false ? curves.n(control) : []));
      }
      return grids.get(gridKey);
    };
    const entry = { build, cost, grid };
    layouts.set(key, entry);
    return entry;
  }
  function measure(config, tunes) {
    const { build, cost, grid } = layout(config);
    for (const [path, settings] of Object.entries(tunes)) {
      for (const [id, value] of Object.entries(settings)) {
        assert(grid(path, id).has(value), 'Witness tuning position is outside the native grid');
      }
    }
    const state = kernel.u(pack, build, { mode, tacticalEffective: true, tunes });
    const stats = Object.fromEntries(Object.entries(targets).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
    const components = scorer.raw(build, tunes, state);
    const limits = Object.entries(request.stat_limits ?? {});
    const detailedValues = {};
    if (limits.length) {
      const {current} = calculate(pack, {mode, tacticalEffective: true, tunes, resolvedLoadout: build,
        preservePrecision: true, trajectoryShotCount: 2});
      // The builder's display path: the calculator, Gun Stability, and the registry for stats the calculator lacks.
      if (limits.some(([id]) => detailedStats[id].value[0] === 'gunStability')) {
        addGunStability(pack, current, state, {curves, kernel});
      }
      addDetailedValues(current, pack, build, {mode, tunes}, {kernel, curves, calculate});
      for (const [id] of limits) detailedValues[id] = detailedValue(current, id);
    }
    return { cost, components, stats, detailedValues };
  }
  return { resolve, score, reference, cap };
}

function positions(control) {
  const all = curves.n(control);
  return [...new Set([all[0], all.find(value => value === control.range.defaultValue), all.at(-1)])]
    .filter(Number.isFinite);
}

// These fixtures expose only the explicit independent sockets listed below. All
// combinations are replayed through the native mount resolver before scoring.
function* selections(sockets, depth = 0, config = []) {
  if (depth === sockets.length) {
    yield config.slice();
    return;
  }
  const [slotPath, ...choices] = sockets[depth];
  yield* selections(sockets, depth + 1, config);
  for (const itemId of choices) {
    config.push({ slotPath, itemId });
    yield* selections(sockets, depth + 1, config);
    config.pop();
  }
}

function* tuneGrid(controls) {
  // Each control's positions once, not once per prefix of the enumeration.
  const axes = controls.map(({ path, id, control }) => ({ path, id, values: positions(control) }));
  function* walk(index, tuning) {
    if (index === axes.length) {
      yield tuning;
      return;
    }
    const { path, id, values } = axes[index];
    for (const value of values) {
      (tuning[path] ??= {})[id] = value;
      yield* walk(index + 1, tuning);
    }
  }
  yield* walk(0, {});
}

function oracleCategories(rows) {
  const max = rows.slice().sort(compare)[0];
  if (!max) return new Map();
  const result = new Map([['Max', max]]);
  if (max.cost === null || max.gain <= 0) return result;
  const min = rows.filter(row => row.gain >= 0.6 * max.gain)
    .sort((a, b) => a.cost - b.cost || compare(a, b))[0];
  if (min.cost === max.cost) return result;
  result.set('Min', min);
  const slope = (max.gain - min.gain) / (max.cost - min.cost);
  const value = row => row.gain - min.gain - slope * (row.cost - min.cost);
  const balanced = rows.filter(row => row.cost > min.cost && row.cost < max.cost && row.gain > min.gain)
    .sort((a, b) => value(b) - value(a) || compare(a, b))[0];
  if (balanced) result.set('Balanced', balanced);
  return result;
}

function replay(row, model) {
  const exact = model.score(row.config, row.tunes);
  assert(exact.eligible, 'Generated witness violates the native budget, stat floors or pattern cap');
  assert.deepEqual([row.cost, row.loss, row.handling, row.score],
    [exact.cost, exact.loss, exact.handling, exact.gain]);
  assert.deepEqual(row.stats, exact.stats);
  assert.deepEqual(row.components, exact.components);
  if (row.detailedValues) assert.deepEqual(row.detailedValues, exact.detailedValues);
}

// Every removal from the search domain must name a documented reason
// (tools/exact_ordinary_domain.mjs); an unlisted or unexplained one fails here.
function verifyDomainReductions(solver) {
  for (const row of [solver, ...(solver.phases ?? [])]) {
    assert(row.domain_reductions && typeof row.domain_reductions === 'object', 'Missing solver.domain_reductions');
    for (const [reason, count] of Object.entries(row.domain_reductions)) {
      assert(Object.hasOwn(DOMAIN_REDUCTION_REASONS, reason),
        `Unexplained search-domain reduction "${reason}" (${count}); prove it and list it in tools/exact_ordinary_domain.mjs`);
      assert(Number.isSafeInteger(count) && count > 0, `Invalid domain reduction count for ${reason}`);
    }
  }
}

function verifyCertificate(result) {
  const { solver, results } = result;
  verifyDomainReductions(solver);
  const phases = solver.phases ?? [{ exhausted: solver.exhausted, partitions: solver.partitions }];
  for (const phase of phases) {
    if (phase.exhausted) {
      assert(phase.partitions.length && phase.partitions.every(part => part.exhausted && !part.error),
        'Completed proof has an open or failed partition');
    }
  }
  if (solver.exhausted) assert(phases.length && phases.every(phase => phase.exhausted));
  const labels = { Max: 'maximum', Min: 'minimum', Balanced: 'balanced' };
  if (solver.phases) {
    const order = Object.values(labels);
    const indices = phases.map(({ phase }) => order.indexOf(phase));
    assert(indices[0] === 0 && indices.every((index, offset) => !offset || index > indices[offset - 1]),
      'Invalid proof phase order');
    for (const [index, phase] of phases.entries()) {
      if (index) assert(phases[index - 1].exhausted, 'Proof phase started before its prerequisite closed');
      if (phase.phase === 'balanced') assert.equal(phases[index - 1].phase, 'minimum');
      if (solver.proven[phase.phase]) assert(phase.exhausted, 'Proven result has an open phase');
    }
    for (const label of Object.values(labels)) {
      if (solver.proven[label]) assert(phases.some(phase => phase.phase === label));
    }
  }
  for (const row of results) {
    if (row.status === 'best_found') {
      assert(labels[row.label], 'Unknown result category');
      assert.equal(row.proof, solver.proven[labels[row.label]] ? 'Proven optimal' : 'Best found');
      if (!solver.phases && !solver.exhausted) assert.equal(row.proof, 'Best found');
      if (solver.exhausted) assert.equal(row.proof, 'Proven optimal');
    }
    if (row.label === 'Max' && row.status === 'not_found') assert(solver.exhausted || solver.infeasible);
  }
  if (solver.infeasible) assert(!results.some(row => row.status === 'best_found'));
}

// Socket sets for the remove-the-best fixtures: the default one, unless the optimum there already has the most extreme
// value of the constrained quantity.
const removeBestSockets = {
  // Found with PROBE_REMOVE_BEST='<sockets JSON>' (prints whether each constraint can remove the optimum there).
  default: [['1', '13030000109', '13030000111'], ['2', '13020000347', '13020000173'], ['5', '13120000030', '13120000234']],
  // More Stability lowers recoil on most parts: this grip pair trades it the other way (110: +4, 234: +6, worse loss).
  'floor:stability': [['3', '13040000110', '13040000234']],
  // No default-set part changes fire rate; the Silent Suppressor lowers it (and kick), so a kick-led optimum takes it.
  fireRate: [['2', '13020000347'], ['2/6', '13130000169', '13130000155']],
  // Gun kick moves only on the compensators: the horizontal and vertical ones, so each axis has a lower build.
  gunKickHorizontal: [['2', '13020000347'], ['2/6', '13130000167', '13130000168']],
  gunKickVertical: [['2', '13020000347'], ['2/6', '13130000167', '13130000168']],
  ...(process.env.PROBE_REMOVE_BEST && { default: JSON.parse(process.env.PROBE_REMOVE_BEST) }),
};

const fixtures = [
  {
    id: '18010000037', mode: 'bd', budget: 800,
    sockets: [['2', '13020000561']], portableLegacyNorm: true,
    fixed: [{slotPath: '2', itemId:'13020000561'}],
  },
  {
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: [['1','13030000109'], ['2','13020000347']],
    minimum_stats: {handling:60}, verifyHandlingBound: true,
  },
  {
    id: '18010000052', mode: 'bd', budget: 800,
    sockets: [['11', '13110000042']],
    fixed: [{slotPath: '11', itemId: '13110000042'}],
    stat_limits: {adsTime: 1000, adsSpeed: 1},
    verifyOpticReduction: true,
    feasible: true,
  },
  // One fixture per registered detailed stat (builder/detailed-stats.mjs), so a new stat is covered automatically.
  ...Object.keys(detailedStats)
    .map(metric => {
      const [slotPath, itemId] = ['velocity', 'adsSpeed'].includes(metric) ? ['2', '13020000347']
        : metric === 'movementSway' ? ['1', '13030000109'] : ['3', '13040000104'];
      return {id: '18010000001', mode: 'bd', budget: 800, sockets: [[slotPath, itemId]],
        fixed: [{slotPath, itemId}], stat_limits: {[metric]: 0}, deriveLimit: metric, feasible: true};
    }),
  ...Object.keys(targets).map(stat => ({
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: [['1', '13030000109']],
    fixed: [{slotPath: '1', itemId: '13030000109'}],
    minimum_stats: {[stat]: 1000},
    verifyStatCuts: true,
  })),
  {
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: [['1', '13030000109'], ['4/8', '13140000021']],
    fixed: [{slotPath: '1', itemId: '13030000109'}, {slotPath: '4/8', itemId: '13140000021'}],
    stat_limits: {adsTime: 1000, adsSpeed: 0},
    minimum_stats: {control: 20, handling: 20},
    deriveAdsLimits: true,
    feasible: true,
  },
  ...[true, false].map(feasible => ({
    id: '18010000001', mode: 'bd', budget: 280,
    sockets: [['1', '13030000109']],
    fixed: [{ slotPath: '1', itemId: '13030000109' }],
    stat_limits: {movementSway: feasible ? 0.99 : 0, adsSpeed: 1},
    feasible,
  })),
  {
    id: '18010000037', mode: 'bd', budget: 800,
    sockets: [['2', '13020000561']],
  },

  {
    id: '18010000038', mode: 'bd', budget: 2000, cap: 5,
    sockets: [['1', '13030000189'], ['3', '13040000110'], ['4/8', '13140000042'],
      ['4/19', '13160000007', '13160000008', '13160000016']],
    verifyBalancedCovers: true,
  },
  {
    id: '18010000001', mode: 'bd', budget: 280,
    sockets: [['1', '13030000109'], ['3', '13040000104', '13040000105'], ['4/8', '13140000021']],
    fixed: [{ slotPath: '1', itemId: '13030000109' }],
  },
  {
    id: '18010000052', mode: 'sol', budget: 30000, cap: 5,
    sockets: [['1', '13030000117'], ['4/8', '13140000021', '13140000023']],
    minimum_stats: { control: 40 },
  },
  {
    id: '18070000005', mode: 'mp', cap: 5,
    sockets: [['1', '13030000127', '13030000128'], ['2', '13020000456'], ['5', '13120000293']],
  },
  {
    id: '18040000003', mode: 'bd', cap: 5, budget: 40,
    sockets: [['1', '13030000109']],
  },
  {
    id: '18040000003', mode: 'bd', budget: 800,
    sockets: [['1', '13030000109'], ['3', '13040000112']],
  },
  {
    id: '18040000003', mode: 'bd', budget: 2000,
    sockets: [['1', '13030000109'], ['3', '13040000112'], ['5', 'local-m250-monolith-magazine']],
  },
  {
    id: '18040000003', mode: 'bd', budget: 1200,
    stat_limits: {adsTime: 1000, adsSpeed: 1},
    feasible: true, nonBindingLimits: true,
    sockets: [
      ['17', '13160000007', '13160000008', '13160000016'],
      ['19', '13160000007', '13160000008', '13160000016'],
      ['20', '13160000007', '13160000008', '13160000016'],
    ],
  },
  {
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: [['3', '13040000114'], ['38', '13030000115', '13030000178']],
  },
  {
    id: '18040000004', mode: 'bd', budget: 800,
    sockets: [['2', '13020000529'], ['5', '13120000380'], ['2/6', '13130000169'],
      ['4/47', '13390000006', '13390000007'], ['72/6', '13130000169'],
      ['72/47', '13390000006', '13390000007']],
  },
  {
    id: '18050000004', mode: 'bd', budget: 180,
    sockets: [['1', '13030000124', '13030000184'], ['2', '13020000402'],
      ['11', '13110000070', '13210000013']],
  },
  {
    // Interchangeable handguard panels: permuted placements tie exactly, so the
    // patch-slot symmetry must keep the smallest tied configuration.
    id: '18010000038', mode: 'bd', budget: 2000,
    sockets: [['2', '13020000514'], ['3', '13040000110'], ['4/17', '13320000001', '13320000020'],
      ['4/32', '13320000001', '13320000020'], ['4/34', '13320000001', '13320000020']],
    restrictSockets: true,
    verifyPatchSymmetry: true,
  },
  {
    // Patch packages: five patches on three patch-only slots and four muzzle choices (five rests).
    // {001, 005, -} and {020, 010, 010} have equal totals at different prices (layer 1);
    // 015 (+4 Accuracy) is dominated by 001 (+1 Control) under Lowest Recoil (layer 3).
    id: '18010000038', mode: 'bd', budget: 2000,
    sockets: [['1', '13030000175', '13030000180', '13030000181', '13030000189'], ['2', '13020000514'],
      ['3', '13040000110'], ...['4/32', '4/34', '4/35'].map(path => [path, '13320000001', '13320000005',
        '13320000010', '13320000015', '13320000020'])],
    restrictSockets: true,
    verifyPatchPackages: true,
    // Without kick: the squared kick score's mount bound prunes these layouts before their patch block is decided,
    // so with kick weighted (even at 40/20/40) layer 1 and the forecast never fire (2026-12-07).
    weights: { pattern: 0.5, camera: 0.5, kick: 0 },
  },
  {
    // An Accuracy floor (44 without patches) makes Accuracy `higher`: two 015 (+4 each) are needed, so 015 must not be dropped.
    id: '18010000038', mode: 'bd', budget: 2000, minimum_stats: {accuracy: 52},
    sockets: [['2', '13020000514'], ['3', '13040000110'],
      ...['4/32', '4/34', '4/35'].map(path => [path, '13320000001', '13320000015', '13320000020'])],
    restrictSockets: true,
    verifyPatchPackages: 'floor',
  },
  {
    // Optic risers (pruning_proofs.md#fixed-factor-product-sets): the multipurpose riser and the
    // riser in its top socket each scale camera and kick by 1.04, so camera has more than two fixed
    // Mult_C factors. The staged mount bound must use their exact native fold values and stay below
    // every layout's exhaustive optimum.
    id: '18010000038', mode: 'bd', budget: 2000,
    sockets: [['1', '13030000189'], ['3', '13040000110'], ['11', '13110000052', '13210000013'],
      ['11/50', '13210000012', '13110000052'], ['11/50/41', '13110000043']],
    restrictSockets: true,
    verifyProductSets: true,
  },
  {
    // The twin sorts before the original, and the stock partitions put the two in different shards.
    id: '18010000001', mode: 'bd', budget: 280,
    sockets: [['1', '13030000109'], ['3', '13040000103-twin', '13040000104', '13040000105'],
      ['4/8', '13140000021']],
    twin: ['13040000104', '13040000103-twin'],
    verifyTies: true,
  },
  {
    // Known failure (spec §9): equal gain via tuning at a lower price. The twin copies the grip, its tuning and
    // effects but costs 20 more, so both reach the best score only through tuning; the cheaper one must win.
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: [['1', '13030000109'], ['3', '13040000104', '13040000104-dear'], ['4/8', '13140000021']],
    twin: ['13040000104', '13040000104-dear'], twinSurcharge: 20,
    verifyCheaperTuned: '13040000104',
  },
  // Known failure (spec §9): constraints that remove the best build. Each registered detailed stat's limit, each
  // floor and the pattern cap sits just past the unconstrained optimum's value, so the certified builds must differ
  // from it and still match the exhaustive optimum.
  ...[...Object.keys(detailedStats), ...Object.keys(targets).map(key => 'floor:' + key), 'pattern'].map(metric => ({
    id: '18010000001', mode: 'bd', budget: 800,
    sockets: removeBestSockets[metric] ?? removeBestSockets.default,
    ...(detailedStats[metric] ? { stat_limits: {} } : {}), removeBest: metric, feasible: true,
  })),
  // Operations prices (integers in the thousands): more than 4,096 exact price levels, so the Accelerated solver
  // quantizes them (milestone 3). One budget binds, the other is the 300,000 default.
  ...[12000, 300000].map(budget => ({
    id: '18010000001', mode: 'sol', budget,
    sockets: [['1', '13030000109'], ['3', '13040000104', '13040000105'], ['4/8', '13140000021']],
  })),
];

// A twin copies an attachment's operations, tuning and price, so every build that
// uses one ties exactly with the same build using the other.
function cloneAttachment(pack, original, twin, surcharge = 0) {
  pack.parts[twin] = structuredClone(pack.parts[original]);
  if (pack.effectsByItemId?.[original]) pack.effectsByItemId[twin] = structuredClone(pack.effectsByItemId[original]);
  pack.display.objects[twin] = structuredClone(pack.display.objects[original]);
  if (pack.display.strings?.[original]) pack.display.strings[twin] = pack.display.strings[original];
  for (const provider of Object.values(pack.assembly.socketProviders)) {
    for (const socket of provider.sockets ?? []) {
      if (socket.optionItemIds?.includes(original)) socket.optionItemIds.push(twin);
    }
  }
  shop.partCosts[twin] = shop.partCosts[original] + surcharge;
  prices[twin] = prices[original] + surcharge;
}

const certificate = result => result.results.filter(row => row.status === 'best_found')
  .map(row => ({ label: row.label, cost: row.cost, loss: row.loss, handling: row.handling,
    config: ordinaryConfigKey(row.config), tunes: ordinaryTunesKey(row.tunes) }));

const report = [];

// --accelerated (spec §9 check 2): every fixture is also solved by the Accelerated solver (no skips: every
// constraint Exact ordinary accepts, Warfare, and the portable legacy norm, whose scores are the same numbers), on the
// same three-position tune grid, at the default weights (camera weighted), at camera 0, at kick only and at camera only. Every phase must be
// certified, match the exhaustive optimum's price and scores, take the canonical (smallest key) tied build, and
// replay natively. --accelerated-only skips the Exact ordinary checks.
const acceleratedBinary = fileURLToPath(new URL('../solver/target/release/accelerated' +
  (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
let acceleratedCase = 0;
let acceleratedCameraDiffers = 0;
function verifyAccelerated(fixture, pack, request, sockets) {
  const { id, mode } = fixture;
  assert(existsSync(acceleratedBinary), 'Build the Accelerated solver: cargo build --release --manifest-path solver/Cargo.toml');
  const grid = { ...modules, curves: { ...curves, n: positions } };
  const acceleratedModel = buildAcceleratedModel({ pack, shop, prices, mode, modules: grid, request, stamp: {} });
  const directory = process.env.ACCEL_SCRATCH ? join(process.env.ACCEL_SCRATCH, 'fixtures')
    : fileURLToPath(new URL('../.scratch/accelerated/fixtures/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  // The process id keeps parallel oracle processes (--shard) off each other's model files.
  const file = join(directory, `${id}-${process.pid}-${acceleratedCase++}.json`);
  writeFileSync(file, JSON.stringify(acceleratedModel));
  const checked = [];
  const certificates = [];
  // Known failure: a pattern weight of exactly 0 stalled the Accelerated pinned tunings forever (2026-12-07).
  for (const weights of [mixedWeights, { pattern: 0.5, camera: 0, kick: 0.5 }, { pattern: 0, camera: 0, kick: 1 },
    { pattern: 0, camera: 1, kick: 0 }]) {
    const scorer = native(pack, { ...request, weights }, fixture.portableLegacyNorm);
    const rows = [];
    for (const config of selections(sockets)) {
      const build = scorer.resolve(config);
      if (equipmentKey(config) !== equipmentKey(build.config)) continue;
      if ((request.fixed ?? []).some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
      const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(tuneId => {
        const control = curves.c(pack, row, tuneId);
        return control && control.enabled !== false ? [{ path: row.slotPath, id: tuneId, control }] : [];
      }));
      for (const tunes of tuneGrid(controls)) {
        const exact = scorer.score(config, tunes);
        if (exact.eligible) rows.push({ ...exact, configKey: ordinaryConfigKey(config) });
      }
    }
    const expected = oracleCategories(rows);
    const solve = (...flags) => {
      const run = spawnSync(acceleratedBinary, ['solve', '--model', file, '--request',
        JSON.stringify({ weights, stat_limits: request.stat_limits ?? {}, minimum_stats: Object.entries(request.minimum_stats ?? {}),
          ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}) }), '--seconds', '0', ...flags], { encoding: 'utf8', maxBuffer: 1 << 28 });
      assert.equal(run.status, 0, `Accelerated solver did not certify ${id} ${flags}: exit ${run.status} ${run.stderr.slice(-400)}`);
      return JSON.parse(run.stdout);
    };
    const out = solve();
    const rowsKey = result => JSON.stringify(result.results.map(row => [row.label, row.cost, row.loss, row.handling,
      ordinaryConfigKey(row.config), ordinaryTunesKey(row.tunes)]));
    // Spec §7: the certificates do not depend on the number of workers (the default is one per logical CPU).
    assert.equal(rowsKey(solve('--threads', '1')), rowsKey(out), 'Accelerated certificates changed with one thread');
    if (fixture.verifyPatchPackages) {
      // Patch packages (pruning_proofs.md#patch-packages): they cut, and the certificates are the same without them,
      // without dominance (layer 1 only) and without symmetry.
      const cuts = out.stats.package_cuts + out.stats.package_leaf_cuts;
      if (fixture.verifyPatchPackages === true) assert(cuts > 0 && out.stats.patch_packages?.layer3 > 0, 'Accelerated patch packages did not cut ' + JSON.stringify(out.stats));
      for (const flags of [['--no-packages'], ['--no-dominance'], ['--no-packages', '--no-symmetry']]) {
        assert.equal(rowsKey(solve(...flags)), rowsKey(out), `Accelerated certificates changed with ${flags}`);
      }
    }
    const context = JSON.stringify({ id, weights, got: out.results.map(r => [r.label, r.cost, r.loss, r.handling]),
      oracle: [...expected].map(([label, r]) => [label, r.cost, r.loss, r.handling]) });
    assert.equal(out.results.length, expected.size, context);
    for (const row of out.results) {
      const optimum = expected.get(row.label);
      assert(optimum, 'Unexpected Accelerated category ' + row.label + ' ' + context);
      assert.equal(row.status, 'certified');
      assert.deepEqual([row.cost, row.loss, row.handling], [optimum.cost, optimum.loss, optimum.handling], context);
      const tied = rows.filter(other => compare(other, optimum) === 0).map(other => other.configKey).sort();
      assert.equal(ordinaryConfigKey(row.config), tied[0], 'Accelerated did not take the canonical tied build ' + context);
      const exact = scorer.score(row.config, row.tunes);
      assert(exact.eligible);
      assert.deepEqual([exact.cost, exact.loss, exact.handling], [row.cost, row.loss, row.handling], 'Accelerated replay ' + context);
      for (const [limit, value] of Object.entries(exact.detailedValues)) {
        assert(Object.is(row.detailedValues?.[limit], value), `Accelerated ${limit} ${row.detailedValues?.[limit]} != ${value} ${context}`);
      }
      for (const key of Object.keys(request.minimum_stats ?? {})) {
        assert(Object.is(row.stats?.[key], exact.stats[key]), `Accelerated ${key} ${row.stats?.[key]} != ${exact.stats[key]} ${context}`);
      }
    }
    if (fixture.removedBest) {
      // Known failure (spec §9): the limit removes the unconstrained best build, so Max must change.
      assert(!out.results.some(row => ordinaryConfigKey(row.config) === fixture.removedBest.config &&
        ordinaryTunesKey(row.tunes) === fixture.removedBest.tunes), 'The limited-out best build came back ' + context);
    }
    const max = out.results.find(row => row.label === 'Max');
    if (fixture.verifyPatchSymmetry) {
      // Known failure: the CI-19 handguard panels were once excluded from the search.
      assert(max.config.some(row => ['13320000001', '13320000020'].includes(row.itemId)), 'Accelerated Max must mount a panel ' + context);
    }
    if (fixture.verifyCheaperTuned) {
      // The cheaper grip wins the exact tie, and only through tuning: its default tuning scores worse.
      const original = fixture.verifyCheaperTuned;
      assert(max.config.some(row => row.itemId === original), 'The cheaper tuned grip must win ' + context);
      const dear = rows.filter(row => JSON.parse(row.configKey).some(([, item]) => item === fixture.twin[1]));
      assert(dear.some(row => row.loss === max.loss && row.handling === max.handling), 'The dearer twin must tie ' + context);
      const untuned = scorer.score(max.config, {});
      assert(untuned.loss > max.loss || untuned.loss === max.loss && untuned.handling > max.handling,
        'The fixture must need tuning ' + context);
    }
    certificates.push(JSON.stringify(out.results.map(row => [row.label, ordinaryConfigKey(row.config), ordinaryTunesKey(row.tunes)])));
    checked.push({ pattern: weights.pattern, camera: weights.camera, categories: out.results.length, nodes: out.stats.nodes });
  }
  if (certificates[0] !== certificates[1]) acceleratedCameraDiffers++;
  checked.push(...verifyCustomObjectives(fixture, pack, request, sockets, file));
  return checked;
}

// Custom priority lists (docs/superpowers/specs/2026-12-12-priority-objective-design.md) on the same enumeration:
// the exhaustive lexicographic optimum, in the engine's keys (priority 1: 100·v/stock, or 200 − 100·v/stock when
// higher; raw keys when the stock value is not positive; tail: raw keys of every entry), must equal the certified
// Accelerated rows. Min and Balanced follow Exact ordinary's rules on the score 100 − loss.
const customObjectives = [
  { objective: [{ stat: 'hipMaxSpread', direction: 'lower' }] },
  { objective: [{ stat: 'accuracy', direction: 'higher' }, { stat: 'adsTime', direction: 'lower' }] },
  { objective: [{ stat: 'velocity', direction: 'higher' }] },
  { objective: [{ stat: 'control', direction: 'lower' }] },
  { objective: [{ stat: 'hipMaxSpread', direction: 'lower' }], limitMedian: 'hipMaxSpread' },
];
function verifyCustomObjectives(fixture, pack, request, sockets, file) {
  const { id, mode } = fixture;
  const mainIds = { control: '3', handling: '5', stability: '6', accuracy: '4' };
  const resolve = config => curves.o(pack, config, mode);
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const raw = (stat, build, tunes) => {
    if (mainIds[stat]) return kernel.u(pack, build, { mode, tacticalEffective: true, tunes }).numeric.mainAttr[mainIds[stat]];
    return detailedStatValues(pack, mode, build, tunes, modules, undefined, [stat])[stat];
  };
  const builds = [];
  for (const config of selections(sockets)) {
    const build = resolve(config);
    if (equipmentKey(config) !== equipmentKey(build.config)) continue;
    if ((request.fixed ?? []).some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
    const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(tuneId => {
      const control = curves.c(pack, row, tuneId);
      return control && control.enabled !== false ? [{ path: row.slotPath, id: tuneId, control }] : [];
    }));
    const cost = mode === 'mp' ? null : build.mounted.filter(row => row.source === 'equipped').reduce((sum, row) => sum + costs[row.itemId], 0);
    // tuneGrid yields one object it keeps mutating: keep a copy per position.
    for (const tunes of tuneGrid(controls)) builds.push({ config, build, tunes: structuredClone(tunes), cost, configKey: ordinaryConfigKey(config) });
  }
  const scorer = native(pack, { ...request, weights: mixedWeights }, fixture.portableLegacyNorm);
  const checked = [];
  for (const { objective, limitMedian } of customObjectives) {
    const stock = raw(objective[0].stat, resolve([]), {});
    const valid = Number.isFinite(stock) && stock > 0;
    const key = (term, v) => term.direction === 'higher' ? -v : v;
    let stat_limits = { ...(request.stat_limits ?? {}) };
    if (limitMedian) {
      const values = builds.map(b => raw(limitMedian, b.build, b.tunes)).filter(Number.isFinite).sort((a, b) => a - b);
      stat_limits[limitMedian] = values[Math.floor(values.length / 2)];
    }
    const rows = [];
    for (const b of builds) {
      // Eligibility as the recoil rows (budget, floors, pattern cap, limits) plus every term finite.
      const base = scorer.score(b.config, b.tunes);
      if (!(b.cost === null || b.cost <= request.budget + 1e-8)) continue;
      const shortfall = Object.entries(request.minimum_stats ?? {}).reduce((sum, [k, m]) => sum + Math.max(0, m - base.stats[k]), 0);
      if (!(shortfall <= 1e-8) || !(base.components.pattern <= scorer.cap)) continue;
      const limitsMet = Object.entries(stat_limits).every(([sid, limit]) => {
        const v = raw(sid, b.build, b.tunes);
        return Number.isFinite(v) && (detailedStats[sid].direction === 'min' ? v >= limit : v <= limit);
      });
      if (!limitsMet) continue;
      const values = objective.map(term => raw(term.stat, b.build, b.tunes));
      if (!values.every(Number.isFinite)) continue;
      const keys = objective.map((term, i) => key(term, values[i]));
      const loss = !valid ? keys[0] : objective[0].direction === 'higher' ? 200 - 100 * values[0] / stock : 100 * values[0] / stock;
      rows.push({ ...b, loss, tail: keys, gain: valid ? 100 - loss : 0, values });
    }
    const lex = (a, b) => {
      if (a.loss !== b.loss) return a.loss - b.loss;
      for (let i = 0; i < a.tail.length; i++) if (a.tail[i] !== b.tail[i]) return a.tail[i] - b.tail[i];
      return (a.cost ?? 0) - (b.cost ?? 0);
    };
    const expected = new Map();
    const max = rows.slice().sort(lex)[0];
    if (max) {
      expected.set('Max', max);
      if (valid && max.cost !== null && max.gain > 0) {
        const min = rows.filter(row => row.gain >= 0.6 * max.gain).sort((a, b) => a.cost - b.cost || lex(a, b))[0];
        if (min.cost !== max.cost) {
          expected.set('Min', min);
          const slope = (max.gain - min.gain) / (max.cost - min.cost);
          const value = row => row.gain - min.gain - slope * (row.cost - min.cost);
          const balanced = rows.filter(row => row.cost > min.cost && row.cost < max.cost && row.gain > min.gain)
            .sort((a, b) => value(b) - value(a) || lex(a, b))[0];
          if (balanced) expected.set('Balanced', balanced);
        }
      }
    }
    const run = spawnSync(acceleratedBinary, ['solve', '--model', file, '--request',
      JSON.stringify({ weights: mixedWeights, objective, stat_limits, minimum_stats: Object.entries(request.minimum_stats ?? {}),
        ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}) }), '--seconds', '0'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const context = JSON.stringify({ id, objective, stat_limits, oracle: [...expected].map(([l, r]) => [l, r.cost, r.loss, r.tail, r.configKey]) });
    assert.equal(run.status, 0, `Accelerated custom objective did not certify: exit ${run.status} ${run.stderr.slice(-400)} ${context}`);
    const out = JSON.parse(run.stdout);
    const got = JSON.stringify(out.results.map(r => [r.label, r.cost, r.loss, r.tail]));
    assert.equal(out.results.length, expected.size, context + ' got ' + got);
    for (const row of out.results) {
      const optimum = expected.get(row.label);
      assert(optimum, 'Unexpected custom category ' + row.label + ' ' + context);
      assert.equal(row.status, 'certified', context);
      assert.deepEqual([row.cost, row.loss, row.tail], [optimum.cost, optimum.loss, optimum.tail], context + ' got ' + got);
      const tied = rows.filter(other => lex(other, optimum) === 0).map(other => other.configKey).sort();
      assert.equal(ordinaryConfigKey(row.config), tied[0], 'Custom objective did not take the canonical tied build ' + context);
    }
    checked.push({ objective: objective.map(t => t.stat).join('>'), categories: out.results.length, nodes: out.stats.nodes });
  }
  return checked;
}
async function verifyFixture(fixture) {
  const { id, mode, budget, sockets, fixed = [], stat_limits, feasible } = fixture;
  let { cap, minimum_stats } = fixture;
  const pack = loadPack(id);
  if (fixture.twin) cloneAttachment(pack, ...fixture.twin, fixture.twinSurcharge);
  const firingKickProfiles = JSON.parse(readFileSync('data/dfttk_firing_kick_profiles.json', 'utf8')).profiles;
  if (firingKickProfiles[id]) pack.firingKickProfile = firingKickProfiles[id];
  const allowed = new Set(sockets.flatMap(([, ...choices]) => choices));
  for (const [item, display] of Object.entries(pack.display.objects)) {
    if (!allowed.has(item)) display.playerSelectable = false;
  }
  if (fixture.restrictSockets) {
    // Offer each declared item only at the sockets that declare it.
    const declared = new Map();
    for (const [path, ...choices] of sockets) {
      const socket = path.split('/').at(-1);
      declared.set(socket, new Set([...(declared.get(socket) ?? []), ...choices]));
    }
    for (const provider of Object.values(pack.assembly.socketProviders)) {
      for (const socket of provider.sockets ?? []) {
        const items = declared.get(String(socket.socketId)) ?? new Set();
        socket.optionItemIds = socket.optionItemIds?.filter(item => !allowed.has(String(item)) || items.has(String(item)));
      }
    }
  }
  if (fixture.verifyBalancedCovers) {
    const covers = sockets.at(-1).slice(1);
    for (const provider of Object.values(pack.assembly.socketProviders)) {
      for (const socket of provider.sockets ?? []) {
        if (Number(socket.socketId) !== 19) {
          socket.optionItemIds = socket.optionItemIds?.filter(item => !covers.includes(item));
        }
      }
    }
  }
  if (fixture.removeBest) {
    // A constraint just past the unconstrained optimum's value (at the probe weights) removes that build: the
    // nearest value another eligible build reaches, so the constrained problem stays feasible. `removeBest` is a
    // detailed stat id, `floor:<main stat>` or `pattern` (the pattern cap).
    const [kind, key] = fixture.removeBest.includes(':') ? fixture.removeBest.split(':') : [fixture.removeBest === 'pattern' ? 'pattern' : 'stat', fixture.removeBest];
    const higher = kind === 'floor' || (kind === 'stat' && detailedStats[key].direction === 'min');
    // The probe optimizes one term alone and must not already sit at the constrained quantity's extreme. Since the
    // default became kick only (2026-12-07) a single weight set cannot serve every quantity, so the first of these
    // whose optimum is not extreme is used.
    const measure = exact => kind === 'stat' ? exact.detailedValues[key] : kind === 'floor' ? exact.stats[key] : exact.components.pattern;
    let probe, at, best, past = [];
    for (const weights of [{ pattern: 1, camera: 0, kick: 0 }, { pattern: 0, camera: 0, kick: 1 }, { pattern: 0, camera: 1, kick: 0 }]) {
      probe = native(pack, { mode, budget, fixed, weights, ...(kind === 'stat' ? { stat_limits: { [key]: higher ? 0 : 1e300 } } : {}) }, false);
      best = undefined;
      const values = [];
      for (const config of selections(sockets)) {
        const build = probe.resolve(config);
        if (equipmentKey(config) !== equipmentKey(build.config)) continue;
        if (fixed.some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
        const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(tuneId => {
          const control = curves.c(pack, row, tuneId);
          return control && control.enabled !== false ? [{ path: row.slotPath, id: tuneId, control }] : [];
        }));
        for (const tunes of tuneGrid(controls)) {
          const exact = probe.score(config, tunes);
          if (!exact.eligible) continue;
          if (!best || compare(exact, best) < 0) best = { ...exact, config, tunes };
          values.push(measure(exact));
        }
      }
      at = measure(best);
      past = values.filter(v => higher ? v > at : v < at);
      if (past.length) break;
    }
    if (process.env.PROBE_REMOVE_BEST) {
      console.log(`PROBE ${fixture.removeBest} ${JSON.stringify(sockets)} ${past.length ? 'ok' : 'extreme'}`);
      return { id, probe: true };
    }
    assert(past.length, `removeBest ${fixture.removeBest}: the unconstrained best already has the most extreme value`);
    const bound = higher ? Math.min(...past) : Math.max(...past);
    if (kind === 'stat') stat_limits[key] = bound;
    else if (kind === 'floor') minimum_stats = { [key]: bound };
    else {
      // The cap is a percent below the stock build's pattern: pick one whose maximum lies in [bound, at).
      const reference = probe.reference;
      cap = (1 - (bound + at) / 2 / reference) * 100;
      const maximum = reference * (1 - cap / 100);
      assert(maximum >= bound && maximum < at, `removeBest pattern: no cap separates ${bound} and ${at}`);
    }
    fixture.removedBest = { config: ordinaryConfigKey(best.config), tunes: ordinaryTunesKey(best.tunes) };
  }
  const request = { mode, budget, time_limit_seconds: 0, fixed, minimum_stats, stat_limits, ...(fixture.weights && { weights: fixture.weights }),
    pattern_reduction_percent: cap, ...(stat_limits && {search_method: 'exact_ordinary_staged'}) };
  const model = native(pack, request, fixture.portableLegacyNorm);
  let constantLimit = false;
  if (fixture.deriveAdsLimits || fixture.deriveLimit) {
    const build = model.resolve(fixed);
    const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(id => {
      const control = curves.c(pack, row, id);
      return control && control.enabled !== false ? [{ path: row.slotPath, id, control }] : [];
    }));
    let fastest = Infinity, quickest = -Infinity, extreme = -Infinity;
    const seen = new Set();
    const metric = fixture.deriveLimit;
    const sign = detailedStats[metric]?.direction === 'max' ? -1 : 1;
    for (const tunes of tuneGrid(controls)) {
      const {detailedValues} = model.score(fixed, tunes);
      if (metric) {
        extreme = Math.max(extreme, sign * detailedValues[metric]);
        seen.add(detailedValues[metric]);
      }
      if (detailedValues.adsTime < fastest ||
          (detailedValues.adsTime === fastest && detailedValues.adsSpeed > quickest)) {
        fastest = detailedValues.adsTime;
        quickest = detailedValues.adsSpeed;
      }
    }
    if (metric) stat_limits[metric] = sign * extreme;
    else Object.assign(stat_limits, {adsTime: fastest, adsSpeed: quickest});
    // A stat no tuning of the fixed part moves (e.g. Maximum hip spread: tunes do not write Accuracy) cannot reject a
    // tuning position: its limit is checked as non-binding.
    constantLimit = Boolean(metric) && seen.size === 1;
  }
  let schedules;
  if (allowed.has('local-m250-monolith-magazine') || (id === '18040000004' && allowed.has('13120000380'))) {
    if (id === '18040000003') {
      assert(pack.combat?.specialFire?.itemOverrides?.['local-m250-monolith-magazine'],
        'M250 schedule fixture requires the Monolith special-fire override; use a source export containing that override');
    }
    const compiled = compileMounts({pack, request, shop, prices}, kernel);
    const preset = presets.recoil.create({pack, request, mode, resolve: model.resolve, ...modules});
    const bound = createBranchScoreBound({pack, request, compiled, preset, ...modules,
      nativeContexts: true, nativeTimingOrders: true, nativeChartIntervals: true,
      nativeStatIntervals: true, discreteStatCurves: true, portableScore: true});
    assert(bound, 'Special schedules must retain mount bounds');
    schedules = new Set(bound.nativeContextManifest.timelines.map(times => times.join(',')));
    assert(schedules.size > 1);
  }
  const rows = [];
  let layouts = 0;
  let evaluations = 0;
  const declaredSockets = new Set(sockets.flatMap(([path, ...choices]) => choices.map(item => path + '|' + item)));
  for (const config of selections(sockets)) {
    const build = model.resolve(config);
    for (const slot of build.slots) {
      for (const item of slot.options.filter(item => allowed.has(item))) {
        assert(declaredSockets.has(slot.slotPath + '|' + item), 'Fixture omitted a native socket choice');
      }
    }
    if (equipmentKey(config) !== equipmentKey(build.config)) continue;
    if (fixed.some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
    if (schedules) {
      const chart = timedRecoil(pack, build, {}, {mode, shot_count: 20}, modules, {abstractProfile: true});
      assert.equal(chart.status, 'modeled');
      assert(schedules.has(chart.points.map(point => point.time_ms).join(',')), 'Missing native timing context');
    }
    layouts++;
    const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(id => {
      const control = curves.c(pack, row, id);
      return control && control.enabled !== false ? [{ path: row.slotPath, id, control }] : [];
    }));
    for (const tunes of tuneGrid(controls)) {
      const exact = model.score(config, tunes);
      evaluations++;
      if (exact.eligible) rows.push({ ...exact, configKey: ordinaryConfigKey(config) });
    }
  }
  const expected = oracleCategories(rows);
  if (stat_limits) {
    assert.equal(rows.length > 0, feasible, `fixture ${id} feasibility under ${JSON.stringify(stat_limits)}: ${rows.length} eligible of ${evaluations}`);
    if (!fixture.verifyOpticReduction && !fixture.nonBindingLimits && !constantLimit) {
      assert(rows.length < evaluations, 'The limits must reject a legal tuning position: ' + JSON.stringify(stat_limits));
    }
  }
  if (options.includes('--accelerated')) {
    const checked = verifyAccelerated(fixture, pack, request, sockets);
    if (options.includes('--accelerated-only')) {
      return { id, mode, layouts, evaluations, eligible: rows.length, categories: [...expected.keys()], accelerated: checked };
    }
  }
  const input = { pack, request, shop, prices, portableLegacyNorm:fixture.portableLegacyNorm };
  if (stat_limits) {
    // Supply an otherwise legal, infeasible start to the staged coordinator.
    const tunes = {};
    if (!model.score(fixed, tunes).eligible) input.ordinary_starts = [{config: fixed, tunes}];
  }
  const runtime = { ...modules, curves: { ...curves, n: positions } };
  function verifyResult(result) {
    assert(result.solver.exhausted);
    verifyDomainReductions(result.solver);
    if (fixture.portableLegacyNorm) assert.equal(result.recoil_norm, deterministicNorm.version);
    if (stat_limits) assert.deepEqual(result.stat_limits, stat_limits);
    const present = result.results.filter(row => row.status === 'best_found');
    assert.equal(present.length, expected.size,
      JSON.stringify({ id, mode, sockets, got: result.results, oracle: [...expected.entries()] }));
    for (const row of present) {
      const optimum = expected.get(row.label);
      assert(optimum, 'Unexpected generated category ' + row.label);
      assert.equal(row.proof, 'Proven optimal');
      assert.deepEqual([row.cost, row.loss, row.handling], [optimum.cost, optimum.loss, optimum.handling]);
      replay(row, model);
    }
    if (!expected.size) {
      assert.equal(result.results[0].status, 'not_found');
      assert(result.solver.infeasible);
    }
  }
  const direct = solveExactOrdinary(input, runtime);
  verifyResult(direct);
  // A thrown bound or evaluator fast path degrades silently into slower search; none may occur here.
  // Every caught bound or check exception is counted as pruning.*_errors (layout_bound_errors,
  // stat_check_errors, kick_tree_errors, handling_program_errors, cover_program_errors, ...).
  const thrown = Object.entries(direct.solver.pruning).filter(([key, value]) => key.endsWith('_errors') && value);
  assert.deepEqual(thrown, [], 'a bound or check threw: ' + JSON.stringify(thrown));
  const mounts = direct.solver.mount_pruning ?? {};
  for (const [name, stats] of [['loss', mounts], ['price', mounts.price_bound], ['handling', mounts.handling_bound],
    ['stat', mounts.stat_feasibility]]) assert.equal(stats?.declined ?? 0, 0, `mount ${name} bound threw`);
  assert.equal(direct.solver.calibration?.native_fallbacks ?? 0, 0, 'calibration fast path fell back');
  if (fixture.verifyOpticReduction) assert(direct.solver.evaluated < evaluations);
  if (fixture.verifyPatchSymmetry) {
    // The optimum uses a panel, permuted placements tie, and the reduction cuts
    // them without changing any certified build (docs/optimization/pruning_proofs.md).
    const panels = new Set(sockets.slice(2).flatMap(([, ...items]) => items));
    assert(expected.get('Max').configKey && JSON.parse(expected.get('Max').configKey)
      .some(([, item]) => panels.has(item)), 'The patch fixture optimum must mount a panel');
    const reference = certificate(direct);
    for (const row of reference) {
      const tied = rows.filter(other => compare(other, expected.get(row.label)) === 0).map(other => other.configKey).sort();
      assert.equal(row.config, tied[0], 'Not the canonical tied build');
    }
    assert(rows.some(row => rows.some(other => other !== row && compare(row, other) === 0 &&
      other.configKey !== row.configKey)), 'The patch fixture must have permuted ties');
    assert(direct.solver.pruning.symmetric_patch_cuts > 0, 'Patch-slot symmetry made no cut');
    // Layer 1 patch packages also drop permuted placements (equal totals), so compare with packages off.
    const symmetryOnly = solveExactOrdinary(input, runtime, {patchPackages: false});
    const plain = solveExactOrdinary(input, runtime, {patchSymmetry: false, patchPackages: false});
    verifyResult(symmetryOnly);
    verifyResult(plain);
    assert.equal(plain.solver.pruning.symmetric_patch_cuts, undefined);
    assert.deepEqual(certificate(symmetryOnly), reference, 'Patch-slot symmetry changed a certificate');
    assert.deepEqual(certificate(plain), reference, 'Patch-slot symmetry changed a certificate');
    assert(symmetryOnly.solver.layouts < plain.solver.layouts);
    for (const jobs of [1, 4, 8]) {
      const parts = planExactOrdinaryPartitions(input, runtime, { workers: Math.min(jobs, 4), jobs, staged: true });
      for (const patchSymmetry of [true, false]) {
        const result = await runExactOrdinaryPhases(parts, phase => parts.map(partition => solveExactOrdinary(input,
          runtime, { phase, partition, collectArchive: true, variableNormLower, patchSymmetry })), input, runtime);
        verifyCertificate(result);
        verifyResult(result);
        assert.deepEqual(certificate(result), reference, `staged ${parts.length} (symmetry ${patchSymmetry})`);
      }
    }
  }
  if (fixture.verifyPatchPackages) {
    // Equal-total and dominated packages are dropped and the forecast cuts whole rests,
    // without changing any certified build (docs/optimization/pruning_proofs.md#patch-packages).
    const reference = certificate(direct);
    for (const row of reference) {
      const tied = rows.filter(other => compare(other, expected.get(row.label)) === 0).map(other => other.configKey).sort();
      assert.equal(row.config, tied[0], 'Not the canonical tied build');
    }
    const cuts = direct.solver.pruning;
    if (fixture.verifyPatchPackages === 'floor') {
      // 015 is the only patch that raises Accuracy: it must stay, and with it the floor's optimum.
      assert(JSON.parse(reference[0].config).some(([, item]) => item === '13320000015'), 'The floor needs 015');
    } else {
      assert(cuts.equal_patch_package_cuts > 0, 'Layer 1 made no cut');
      assert(cuts.dominated_patch_package_cuts > 0, 'Layer 3 made no cut');
    }
    for (const options of [{patchPackages: false}, {patchDominance: false}, {patchForecast: false},
      {patchPackages: false, patchSymmetry: false}]) {
      const plain = solveExactOrdinary(input, runtime, options);
      verifyResult(plain);
      assert.deepEqual(certificate(plain), reference, 'Patch packages changed a certificate ' + JSON.stringify(options));
      if (options.patchPackages === false && fixture.verifyPatchPackages !== 'floor') {
        assert(direct.solver.layouts < plain.solver.layouts);
      }
      if (options.patchDominance === false) assert.equal(plain.solver.pruning.dominated_patch_package_cuts, 0);
    }
    // Forecast soundness: every optimistic bound is at most the exhaustive best loss of its rest
    // (the layouts that differ from it only in free patch slots). Mount bounds off, so many rests reach it.
    const patches = new Set(sockets.slice(3).flatMap(([, ...items]) => items));
    const restOf = key => JSON.stringify(JSON.parse(key).filter(([, item]) => !patches.has(item)));
    const bestByRest = new Map();
    for (const row of rows) bestByRest.set(restOf(row.configKey), Math.min(bestByRest.get(restOf(row.configKey)) ?? Infinity, row.loss));
    let forecastCuts = 0, forecasts = 0;
    const onPatchForecast = ({config, lower}) => {
      if (!config || lower === undefined) return;
      forecasts++;
      const best = bestByRest.get(restOf(ordinaryConfigKey(config)));
      assert(best !== undefined && lower <= best, 'Patch forecast above its rest optimum ' + JSON.stringify({lower, best}));
    };
    const maxRow = direct.results.find(row => row.label === 'Max');
    for (const phase of [{kind: 'maximum'}, {kind: 'maximum', incumbent: maxRow}]) {
      const partitions = planExactOrdinaryPartitions(input, runtime, { workers: 1, jobs: 1, staged: true });
      const shard = solveExactOrdinary(input, runtime, { phase, partition: partitions[0], collectArchive: true,
        variableNormLower, pruneMounts: false, onPatchForecast });
      forecastCuts += shard.solver.pruning.patch_forecast_cuts;
    }
    assert(forecasts > 0, 'No patch forecast was evaluated');
    for (const jobs of [1, 4, 8]) {
      const parts = planExactOrdinaryPartitions(input, runtime, { workers: Math.min(jobs, 4), jobs, staged: true });
      for (const patchPackages of [true, false]) {
        const result = await runExactOrdinaryPhases(parts, phase => parts.map(partition => solveExactOrdinary(input,
          runtime, { phase, partition, collectArchive: true, variableNormLower, patchPackages })), input, runtime);
        verifyCertificate(result);
        verifyResult(result);
        assert.deepEqual(certificate(result), reference, `staged ${parts.length} (patch packages ${patchPackages})`);
        if (patchPackages) forecastCuts += result.solver.phases.reduce((sum, pass) => sum + (pass.pruning.patch_forecast_cuts ?? 0), 0);
      }
    }
    if (fixture.verifyPatchPackages !== 'floor') assert(forecastCuts > 0, 'The patch forecast made no cut');
  }
  if (fixture.verifyProductSets) {
    // Every fully decided branch: the staged mount bound (finite norms on) is at most the layout's
    // exhaustive best loss, and the riser layouts use exact Mult_C product sets.
    const compiled = compileMounts({pack, shop, prices, request, allowEmptyRisers: true}, kernel);
    const scorer = presets.recoil.create({pack, request, ...runtime, mode, resolve: model.resolve});
    let lastLower;
    const mountBound = createExactOrdinaryMountBound({pack, request, compiled, modules: runtime, scorer,
      phaseCut: loss => { lastLower = loss; return false; }, finiteKick: true, variableNormLower});
    const bestByLayout = new Map();
    for (const row of rows) bestByLayout.set(row.configKey, Math.min(bestByLayout.get(row.configKey) ?? Infinity, row.loss));
    const search = createMountSearch(compiled);
    let leaves = 0, risers = 0;
    for (const config of search.enumerate(new Map(), undefined, {prune: mountBound.prune, pruneLeaves: true})) {
      const best = bestByLayout.get(ordinaryConfigKey(config));
      if (best === undefined) continue;
      assert(Number.isFinite(lastLower) && lastLower <= best, 'Mount bound above a layout optimum ' +
        JSON.stringify({config, lastLower, best}));
      // Tight on risers too: with camera at its zero floor the riser stacks were about 10 points below.
      assert(best - lastLower < 2, 'Loose mount bound ' + JSON.stringify({config, lastLower, best}));
      leaves++;
      if (config.some(row => row.slotPath === '11/50' && row.itemId === '13210000012')) risers++;
    }
    assert(leaves > 0 && risers > 0, 'The riser fixture bounded no riser layout');
    const priced = mountBound.getStats().price_bound;
    assert(priced?.product_sets > 0 && priced.discrete_norms > 0, 'No exact product set was used ' + JSON.stringify(priced));
    const reference = certificate(direct);
    for (const jobs of [1, 4]) {
      const parts = planExactOrdinaryPartitions(input, runtime, { workers: jobs, jobs, staged: true });
      const result = await runExactOrdinaryPhases(parts, phase => parts.map(partition => solveExactOrdinary(input,
        runtime, { phase, partition, collectArchive: true, variableNormLower })), input, runtime);
      verifyCertificate(result);
      verifyResult(result);
      assert.deepEqual(certificate(result), reference, `staged ${parts.length} (riser product sets)`);
      assert(result.solver.phases.some(pass => pass.partitions.some(part =>
        part.mount_pruning?.price_bound?.product_sets > 0)), 'No staged partition used a product set');
    }
  }
  if (fixture.deriveAdsLimits) assert(direct.solver.pruning.stat_restricted_score_controls > 0);
  if (fixture.deriveAdsLimits || fixture.deriveLimit || fixture.verifyStatCuts) {
    const calibrationOnly = solveExactOrdinary(input, runtime, {pruneMounts: false});
    const unpruned = solveExactOrdinary(input, runtime, {pruneCalibration: false});
    verifyResult(calibrationOnly);
    verifyResult(unpruned);
    if (fixture.deriveLimit === 'gunStabilityHorizontalRms') {
      assert.equal(calibrationOnly.solver.pruning.stat_limit_cuts, 0,
        'Unsupported RMS intervals must bypass preflight pruning');
    } else if (fixture.deriveLimit === 'gunStabilityVerticalRms') {
      // Preflight uses verticalRmsLowerBound (tools/exact_ordinary_bounds.mjs); both pruned
      // and unpruned results were verified against the exhaustive optimum above.
    } else if (!constantLimit) {
      assert(calibrationOnly.solver.pruning.stat_limit_cuts > 0, fixture.deriveLimit);
      assert(calibrationOnly.solver.evaluated < unpruned.solver.evaluated);
    }
    for (const id of fixture.deriveAdsLimits ? ['adsTime', 'adsSpeed'] : [fixture.deriveLimit]) {
      const impossible = fixture.verifyStatCuts ? input : {...input, request: {...request, stat_limits: {
        [id]: detailedStats[id].direction === 'min' ? 1e6 : 0,
      }}};
      const result = solveExactOrdinary(impossible, runtime);
      assert(result.solver.infeasible);
      const stats = result.solver.mount_pruning.stat_feasibility;
      if (id?.startsWith('gunStability')) assert.equal(stats?.cuts ?? 0, 0);
      else assert(stats?.cuts > 0, JSON.stringify({id, stats}));
    }
  }
  if (options.includes('--staged-reduced')) {
    const partitions = planExactOrdinaryPartitions(input, runtime, { workers: fixture.verifyHandlingBound ? 1 : 4, staged: true });
    const result = await runExactOrdinaryPhases(partitions, phase => partitions.map(partition =>
      solveExactOrdinary(input, runtime, { phase, partition, collectArchive: true, variableNormLower })), input, runtime);
    verifyCertificate(result);
    verifyResult(result);
    if (id === '18040000003' && allowed.has('13160000008')) {
      assert(result.solver.pruning.equivalent_cover_choices > 0);
    }
    if (fixture.verifyBalancedCovers) {
      const balanced = result.solver.phases.find(pass => pass.phase === 'balanced');
      assert(balanced?.exhausted && balanced.pruning.equivalent_cover_choices > 0);
    }
    if (fixture.verifyHandlingBound) {
      assert(result.solver.phases[0].partitions.some(part => part.mount_pruning?.handling_bound?.handling_tightenings > 0));
    }
  }
  if (options.includes('--partitions')) {
    const parts = planExactOrdinaryPartitions(input, runtime, { workers: 4 });
    const shards = parts.map(partition => solveExactOrdinary(input, runtime, { partition, collectArchive: true }));
    verifyResult(combineExactOrdinaryShards(parts, shards, input, runtime));
    const partial = combineExactOrdinaryShards(parts, shards.slice(1), input, runtime);
    assert(!partial.solver.exhausted);
    assert(partial.results.every(row => row.proof !== 'Proven optimal' && row.status !== 'not_found'));
    for (const row of partial.results.filter(row => row.status === 'best_found')) replay(row, model);
  }
  if (fixture.verifyTies) {
    // On an exact (loss, handling, cost) tie the certified build is the smallest canonical
    // configuration, whatever the partitioning, shard arrival order or incumbent timing.
    const tied = label => rows.filter(row => compare(row, expected.get(label)) === 0);
    assert([...expected.keys()].some(label => new Set(tied(label).map(row => row.configKey)).size > 1),
      'The tie fixture must have exactly tied configurations');
    const reference = certificate(direct);
    for (const row of reference) {
      assert.equal(row.config, tied(row.label).map(row => row.configKey).sort()[0], 'Not the canonical tied build');
    }
    const runs = [];
    for (const reverse of [false, true]) {
      const parts = planExactOrdinaryPartitions(input, runtime, { workers: 4 });
      const shards = parts.map(partition => solveExactOrdinary(input, runtime, { partition, collectArchive: true }));
      runs.push(['partitions', reverse, combineExactOrdinaryShards(parts, reverse ? shards.reverse() : shards, input, runtime)]);
    }
    // Seed every legal layout (as hardware-ranked starts would) in one of the two orders.
    const starts = [...selections(sockets)].reverse().filter(config =>
      equipmentKey(model.resolve(config).config) === equipmentKey(config) &&
      fixed.every(lock => config.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId)));
    async function staged(input) {
      const results = [];
      for (const jobs of [1, 4, 8]) {
        for (const reverse of [false, true]) {
          const parts = planExactOrdinaryPartitions(input, runtime, { workers: Math.min(jobs, 4), jobs, staged: true });
          // Solve in either order against one shared incumbent, so cuts differ between runs.
          const result = await runExactOrdinaryPhases(parts, phase => {
            const sharedIncumbents = sharedExactIncumbents(new SharedArrayBuffer((budget + 2) * 8));
            const order = reverse ? parts.slice().reverse() : parts;
            const shards = order.map(partition => solveExactOrdinary(input, runtime, { phase, partition,
              collectArchive: true, variableNormLower, sharedIncumbents, rankedStarts: reverse ? starts : [] }));
            return reverse ? shards : shards.reverse();
          }, input, runtime);
          verifyCertificate(result);
          verifyResult(result);
          results.push(['staged ' + parts.length, reverse, result]);
        }
      }
      return results;
    }
    runs.push(...await staged(input));
    for (const [name, reverse, result] of runs) {
      assert.deepEqual(certificate(result), reference, `${name} (reverse ${reverse}) reported another tied build`);
    }
  }
  return { id, mode, layouts, evaluations, eligible: rows.length, categories: [...expected.keys()] };
}

// --fixture-filter=<text>: only fixtures whose JSON contains the text (for development).
const fixtureFilter = options.find(option => option.startsWith('--fixture-filter='))?.slice('--fixture-filter='.length);
// --skip-fixtures: no brute-force fixtures (about 3 min). Sweeps verify them once per sweep (tools/run_sweep.py)
// and pass this to every case.
const skipFixtures = options.includes('--skip-fixtures');
// --shard=i/n: only fixtures whose index is i modulo n, so n processes cover them all in parallel
// (tools/verify_accelerated.mjs). Shard 0 also runs the checks after the fixtures; the camera check below then
// reports its count for the runner to sum.
const shardText = optionValue('shard');
const shard = shardText && (([index, count]) => ({ index: +index, count: +count }))(shardText.split('/'));
if (shard) assert(Number.isInteger(shard.index) && Number.isInteger(shard.count) && shard.index >= 0 && shard.index < shard.count,
  '--shard=i/n needs 0 <= i < n');
// Largest first to the least-loaded shard, sized by the fixture's layout count (each socket: its choices or empty);
// the CI-19 patch fixture then runs alone. Every process computes the same assignment.
const shardOf = new Map();
if (shard) {
  const size = fixture => fixture.sockets.reduce((product, [, ...choices]) => product * (choices.length + 1), 1);
  const load = Array(shard.count).fill(0);
  for (const index of fixtures.map((_, i) => i).sort((a, b) => size(fixtures[b]) - size(fixtures[a]) || a - b)) {
    const target = load.indexOf(Math.min(...load));
    shardOf.set(index, target);
    load[target] += size(fixtures[index]);
  }
}
for (const [index, fixture] of (skipFixtures ? [] : fixtures).entries()) {
  if (shard && shardOf.get(index) !== shard.index) continue;
  if (fixtureFilter && !JSON.stringify(fixture).includes(fixtureFilter)) continue;
  const started = performance.now();
  const row = await verifyFixture(fixture);
  report.push({ ...row, fixture_ms: Math.round(performance.now() - started) });
}
if (options.includes('--accelerated') && !fixtureFilter && !skipFixtures) {
  // Known failure: camera at weight 0 vs weighted. Dropping the camera term must change some certificate.
  if (!shard) assert(acceleratedCameraDiffers > 0, 'Camera 0 and weighted gave the same certificates on every fixture');
  report.push({ accelerated_camera_changes: acceleratedCameraDiffers });
}

if (!shard || shard.index === 0) {
  // Search scope: every reason is documented, and a request without exclusions keeps
  // the CI-19 handguard panels in the domain (the 2026-11-30 sweep searched without them).
  assert(Object.isFrozen(DOMAIN_REDUCTION_REASONS));
  for (const [reason, proof] of Object.entries(DOMAIN_REDUCTION_REASONS)) {
    assert(typeof proof === 'string' && /pruning_proofs\.md#|equivalent_attachment_groups\.md#|request\.|shop\.|price/.test(proof),
      `Reason ${reason} must point to its proof or request field`);
  }
  const id = '18010000038';
  const request = { mode: 'bd', budget: shop.weapons[id].gunsmithLimit, time_limit_seconds: 0 };
  const panels = ['13320000001', '13320000020'];
  const keys = [...compileMounts({ pack: loadPack(id), request, shop, prices }, kernel).players.keys()]
    .filter(key => panels.includes(key.split('|')[1]));
  assert(keys.length >= panels.length, 'CI-19 must offer the handguard panels');
  for (const staged of [false, true]) {
    const { contains, domain_reductions } = exactOrdinaryDomainContains({ pack: loadPack(id), request, shop, prices },
      modules, keys, { staged });
    for (const key of keys) assert(contains[key], `CI-19 ${key} left the Exact ordinary domain (staged ${staged})`);
    verifyDomainReductions({ domain_reductions });
  }
  report.push({ search_scope: { id, panel_choices: keys.length } });
}

if (options.includes('--staged-parity')) {
  const pack = loadPack('18010000001');
  const allowed = new Set(['13030000109', '13120000342', '13130000224', '13340000001']);
  for (const [part, display] of Object.entries(pack.display.objects)) {
    if (!allowed.has(part)) display.playerSelectable = false;
  }
  const request = { mode: 'bd', budget: 800, time_limit_seconds: 0,
    fixed: [{ slotPath: '2/6', itemId: '13130000224' }], minimum_stats: { control: 20 },
    pattern_reduction_percent: 5 };
  const input = { pack, request, shop, prices };
  const model = native(pack, request);
  const direct = solveExactOrdinary(input, modules, { pruneCalibration: false, pruneMounts: false });
  const progress = [];
  const staged = await runExactOrdinaryNodePool({...input, onProgress: event => {
    if (event.proof) progress.push(event.proof);
  }}, modules, runtime, { workers: 4, staged: true });
  if (options.includes('--require-gpu-starts')) {
    assert.equal(staged.solver.gpu_starts?.status, 'ranked', JSON.stringify(staged.solver.gpu_starts));
    assert(staged.solver.gpu_starts.shortlisted > 0);
  }
  assert(direct.solver.exhausted && staged.solver.exhausted);
  verifyCertificate(staged);
  assert.deepEqual(staged.solver.phases.map(row => row.phase), ['maximum', 'minimum', 'balanced']);
  const objectives = rows => rows.map(({ label, cost, loss, handling }) => [label, cost, loss, handling]);
  assert.deepEqual(objectives(staged.results), objectives(direct.results));
  const maxLoss = direct.results.find(row => row.label === 'Max').loss;
  assert(progress.length);
  for (const event of progress) {
    assert(event.lower_loss <= maxLoss);
    assert(event.incumbent_loss === null || event.incumbent_loss >= maxLoss);
  }
  const closed = progress.at(-1);
  assert.equal(closed.closed_partitions, closed.partitions);
  assert.equal(closed.lower_loss, maxLoss);
  assert.equal(closed.absolute_gap, 0);
  for (const row of staged.results) replay(row, model);
  const partitions = planExactOrdinaryPartitions(input, modules, { workers: 4, staged: true });
  const interrupted = await runExactOrdinaryPhases(partitions, phase => {
    const completed = phase.kind === 'balanced' ? partitions.slice(1) : partitions;
    return completed.map(partition => solveExactOrdinary(input, modules, { phase, partition, collectArchive: true }));
  }, input, modules);
  verifyCertificate(interrupted);
  assert(!interrupted.solver.exhausted);
  assert.deepEqual(interrupted.solver.proven, { maximum: true, minimum: true, balanced: false });
  for (const row of interrupted.results) replay(row, model);
  report.push({ staged_parity: { objectives: objectives(staged.results), partitions: partitions.length,
    phases: staged.solver.phases, gpu_starts: staged.solver.gpu_starts, proof_progress: progress,
    interrupted: interrupted.solver.proven } });
}

if (options.includes('--catalog')) {
  const cases = [];
  let uncappedStock = 0;
  for (const { id } of weapons) {
    const pack = loadPack(id);
    for (const mode of ['bd', 'sol', 'mp']) {
      const cost = mode === 'bd' ? shop.partCosts : prices;
      const stock = curves.o(pack, [], mode);
      const eligible = (slot, item) => pack.display.objects[item]?.playerSelectable === true &&
        !pack.display.objects[item].selectionDisabledReason && !kernel.l(pack, item, mode) &&
        (mode === 'mp' || Number.isFinite(cost[item])) &&
        (mode !== 'bd' || cost[item] <= shop.weapons[id].gunsmithLimit && !shop.hiddenItemIds.includes(item)) &&
        !pack.assembly.socketProviders[item]?.sockets?.length &&
        stock.slots.every(other => other.slotPath === slot.slotPath || !other.options.includes(item));
      const slot = stock.slots.find(slot => ['1', '2', '3', '5'].includes(slot.slotPath) &&
        slot.options.some(item => eligible(slot, item)));
      const choice = slot?.options.find(item => eligible(slot, item));
      const budget = mode === 'bd' ? shop.weapons[id].gunsmithLimit : (cost[choice] ?? 0);
      cases.push(await verifyFixture({ id, mode, budget, cap: 5, sockets: slot ? [[slot.slotPath, choice]] : [] }));
      if (mode === 'mp') continue;
      const request = { mode, budget: 0, time_limit_seconds: 0 };
      const stockResult = solveExactOrdinary({ pack, request, shop, prices }, modules);
      assert(stockResult.solver.exhausted);
      assert(stockResult.results.some(row => row.status === 'best_found'), 'Missing uncapped stock for ' + id + ' ' + mode);
      for (const row of stockResult.results.filter(row => row.status === 'best_found')) replay(row, native(pack, request));
      uncappedStock++;
    }
  }
  report.push({ catalog: { cases: cases.length, uncappedStock, selections: cases.filter(row => row.layouts > 1).length,
    evaluations: cases.reduce((sum, row) => sum + row.evaluations, 0),
    feasible: cases.filter(row => row.eligible > 0).length, details: cases } });
}

// Run serial cases so each worker pool gets the machine's full time allowance.
// Detonation uses each weapon's cap, Operations uses the builder default unless
// specified, and Warfare has no price cap.
if (options.includes('--full-budget-catalog')) {
  const weapon = optionValue('weapon');
  const mode = optionValue('mode');
  const time_limit_seconds = Number(optionValue('seconds', '300'));
  const workers = Number(optionValue('workers', '4'));
  const jobs = Number(optionValue('partitions', workers));
  assert(Number.isSafeInteger(workers) && workers >= 1 && workers <= 16, 'Workers must be between 1 and 16');
  assert(Number.isSafeInteger(jobs) && jobs >= workers && jobs <= 128, 'Partitions must be between workers and 128');
  const operationsBudget = Number(optionValue('operations-budget', '300000'));
  const overridesPath = optionValue('request-overrides');
  const subtreeReference = optionValue('max-subtree-reference');
  const stock = optionValue('stock');
  const caseLog = optionValue('case-log');
  const startReport = optionValue('start-report');
  // --solver=accelerated (spec §8): each case runs the Accelerated solver through its front door (native JS replay of
  // every witness) instead of the Node pool; --threads=N (default: every logical CPU). The case keeps today's report
  // shape (solver.exhausted, solver.phases[].elapsed_ms, witnesses) with solver.name "accelerated", and every
  // witness is also replayed through this oracle's own native model. Workers, partitions, --staged, start reports
  // and subtree timing are Node pool options and are not used.
  const solverName = optionValue('solver', 'node');
  assert(['node', 'accelerated'].includes(solverName), 'Use --solver=node or --solver=accelerated');
  const acceleratedThreads = optionValue('threads');
  assert(solverName === 'accelerated' || acceleratedThreads === undefined, '--threads needs --solver=accelerated');
  assert(solverName === 'node' || !startReport && !optionValue('max-subtree-reference'),
    'Start reports and subtree timing are Node pool options');
  assert(time_limit_seconds === 0 ? weapon && mode :
    Number.isFinite(time_limit_seconds) && time_limit_seconds >= 1 && time_limit_seconds <= 1000,
  'Use 1–1000 seconds, or 0 for an unlimited single weapon and mode');
  assert(Number.isFinite(operationsBudget) && operationsBudget >= 0);
  assert(!mode || ['bd', 'sol', 'mp'].includes(mode));
  assert(!weapon || weapons.some(({ id }) => id === weapon), 'Unknown weapon ID');
  assert(!overridesPath || (weapon && mode), 'Request overrides require one weapon and mode');
  assert(!subtreeReference || (weapon && mode && options.includes('--staged')),
    'Max subtree timing requires one staged weapon and mode');
  assert(!startReport || (weapon && mode && options.includes('--staged')),
    'Start report requires one staged weapon and mode');
  const ordinary_starts = startReport ? read(startReport).at(-1).full_budget_catalog.cases
    .find(row => row.id === weapon && row.request.mode === mode)?.witnesses : undefined;
  assert(!startReport || ordinary_starts?.length, 'Start report has no matching witnesses');
  const { config, tunes, fixed, minimum_stats, pattern_reduction_percent } = overridesPath ? read(overridesPath) : {};
  const cap = optionValue('pattern-cap', pattern_reduction_percent);
  const modes = mode ? [mode] : ['bd', 'sol', 'mp'];
  const cases = [];
  const selectedWeapons = weapons.filter(row => !weapon || row.id === weapon);
  const planned = selectedWeapons.length * modes.length;
  catalog: for (const { id } of selectedWeapons) {
    const pack = loadPack(id);
    for (const mode of modes) {
      const budget = mode === 'bd' ? shop.weapons[id].gunsmithLimit : mode === 'sol' ? operationsBudget : undefined;
      const request = { mode, budget, preset: 'recoil', shot_count: 20, time_limit_seconds,
        config, tunes, fixed, minimum_stats, pattern_reduction_percent: cap === undefined ? undefined : Number(cap) };
      const start = performance.now();
      let lastProgress = start, lastPhase, loggedGpu = false;
      const compactProgress = createProgressCompactor();
      const onProgress = time_limit_seconds === 0 ? progress => {
        const now = performance.now();
        if (!loggedGpu && progress.gpu_starts) {
          loggedGpu = true;
          console.error('GPU starts ' + JSON.stringify(progress.gpu_starts));
        }
        if (!progress.phase_complete && progress.category === lastPhase && now - lastProgress < 60_000) return;
        lastProgress = now;
        lastPhase = progress.category;
        console.error(`${id} ${mode} ${lastPhase ?? 'search'} at ${Math.round((now - start) / 1000)}s: ${progress.tree_nodes} nodes, ${progress.evaluated} full evaluations`);
        if (progress.proof) console.error('Max proof ' + JSON.stringify(progress.proof));
        console.error('Progress ' + JSON.stringify(compactProgress(progress, now - start)));
      } : undefined;
      try {
        if (subtreeReference) {
          const saved = read(subtreeReference).at(-1).full_budget_catalog.cases
            .find(row => row.id === id && row.request.mode === mode);
          const incumbent = saved?.witnesses.find(row => row.label === 'Max' && row.proof === 'Proven optimal');
          assert(incumbent, 'Subtree timing requires a certified Max reference');
          if (stock) assert.equal(incumbent.config.find(row => row.slotPath === '3')?.itemId, stock,
            'Subtree stock must contain the reference Max witness');
          const model = native(pack, request);
          const exact = model.score(incumbent.config, incumbent.tunes);
          assert(exact.eligible);
          assert.deepEqual([exact.cost, exact.loss, exact.handling, exact.components.pattern],
            [incumbent.cost, incumbent.loss, incumbent.handling, incumbent.pattern]);
          const parent = planExactOrdinaryPartitions({pack, request, shop, prices}, modules, {workers: 4, staged: true})
            .find(row => row.path === '2' && row.choices.length === 1 &&
              row.choices[0] === incumbent.config.find(row => row.slotPath === '2')?.itemId);
          assert(parent, 'Expected a dedicated Max barrel partition');
          const partition = stock ? {...parent, secondary_path: '3', secondary_choices: [stock]} : parent;
          const shard = solveExactOrdinary({pack, request, shop, prices, onProgress}, modules, {
            partition, phase: {kind: 'maximum', incumbent}, collectArchive: true,
            diagnoseRootCuts: options.includes('--diagnose-root-cuts'),
          });
          for (const row of shard.price_archive) replay(row, model);
          const winner = shard.price_archive.sort(compare)[0];
          if (shard.solver.exhausted) {
            assert(winner && compare(winner, incumbent) === 0, 'Subtree must replay the incumbent optimum');
          }
          report.push({max_subtree: {id, request, partition, solver: shard.solver,
            winner: winner ? {config: winner.config, tunes: winner.tunes, cost: winner.cost, loss: winner.loss,
              handling: winner.handling, pattern: winner.components.pattern} : null}});
          if (!shard.solver.exhausted) process.exitCode = 1;
          continue;
        }
        const cpuStart = process.cpuUsage();
        let result;
        if (solverName === 'accelerated') {
          const weights = request.weights ?? { ...defaultRecoilWeights };
          const constraints = Object.fromEntries(Object.entries({ budget: request.budget, config, tunes, fixed, minimum_stats,
            pattern_reduction_percent: request.pattern_reduction_percent }).filter(([, value]) => value !== undefined));
          let lastLine = 0;
          const out = await solveAccelerated({ weapon: id, mode, weights, request: constraints, seconds: time_limit_seconds,
            data, threads: acceleratedThreads, progressSeconds: 10, onProgress: row => {
              const now = performance.now();
              if (row.done || now - lastLine >= 60_000) {
                lastLine = now;
                console.error('Progress ' + JSON.stringify(row));
              }
            } });
          assert.notEqual(out.exit, 1, `Accelerated replay mismatch: ${JSON.stringify(out.results.map(row => row.replay))}`);
          result = exactOrdinaryResult(out, { weights });
        } else {
          result = await runExactOrdinaryNodePool({ pack, request, shop, prices, onProgress, ordinary_starts }, modules, runtime,
            { workers, jobs, staged: options.includes('--staged') });
        }
        const cpu = process.cpuUsage(cpuStart);
        if (solverName === 'node') verifyCertificate(result);
        const model = native(pack, request);
        assert.equal(result.pattern_constraint?.reference, cap === undefined ? undefined : model.reference);
        assert.equal(result.pattern_constraint?.maximum, cap === undefined ? undefined : model.cap);
        for (const row of result.results.filter(row => row.status === 'best_found')) {
          if (solverName === 'accelerated') {
            // The Accelerated rows carry no components or stats: replay the score, price and eligibility.
            const exact = model.score(row.config, row.tunes);
            assert(exact.eligible, 'Accelerated witness violates the native budget, stat floors or pattern cap');
            assert.deepEqual([row.cost ?? exact.cost, row.loss, row.handling, row.score], [exact.cost, exact.loss, exact.handling, exact.gain]);
          } else replay(row, model);
          if (mode === 'mp') assert.equal(row.label, 'Max', 'Warfare should return only unpriced Max');
        }
        const wall_ms = performance.now() - start;
        // Sweep guardrail (tools/coordinate_cross_check.mjs): a short Coordinate passes
        // solve must not beat a certified Max. Not part of the case's wall time.
        const certifiedMax = result.results.find(row => row.label === 'Max' && row.proof === 'Proven optimal');
        // A Coordinate failure leaves the certificate standing; it is reported, not fatal.
        const cross_check = options.includes('--cross-check') && certifiedMax
          ? await crossCheckCertificate({ pack, request, shop, prices }, modules, certifiedMax,
            { passes: Number(optionValue('cross-check-passes', '12')) })
            .catch(error => ({ status: 'error', reason: error.message ?? String(error) })) : undefined;
        if (cross_check) console.error(`${id} ${mode} cross-check ${cross_check.status}: certified ${certifiedMax.loss}, ` +
          `coordinate ${cross_check.coordinate?.loss} (${Math.round(cross_check.elapsed_ms)} ms)`);
        cases.push({ id, request, wall_ms,
          cpu_ms: (cpu.user + cpu.system) / 1000, peak_rss_kib: process.resourceUsage().maxRSS,
          solver: result.solver, pattern_constraint: result.pattern_constraint,
          witnesses: result.results.map(({ label, status, proof, cost, loss, handling, components, config, tunes }) =>
            ({ label, status, proof, cost, loss, handling, pattern: components?.pattern, config, tunes })),
          ...(cross_check && { cross_check }), ...(cross_check?.status === 'failed' && { error: cross_check.reason }) });
      } catch (error) {
        cases.push({ id, request, wall_ms: performance.now() - start, error: error.stack ?? String(error) });
      }
      const last = cases.at(-1);
      if (caseLog) appendFileSync(caseLog, JSON.stringify(last) + '\n');
      console.error(`${id} ${mode} ${last.error ? 'failed' : last.solver.exhausted ? 'certified' : 'open'} (${Math.round(last.wall_ms)} ms)`);
      if (options.includes('--fail-fast') && (last.error || !last.solver.exhausted)) break catalog;
    }
  }
  const errors = cases.filter(row => row.error).length;
  const certified = cases.filter(row => row.solver?.exhausted && !row.error).length;
  if (!subtreeReference || errors) report.push({ full_budget_catalog: { certified,
    open: cases.length - certified - errors, errors, total: cases.length, planned, cases } });
  if (errors || options.includes('--require-certificates') && certified !== cases.length) process.exitCode = 1;
}

if (reportPath) {
  const saved = read(reportPath);
  const id = saved.weapon_id;
  const pack = loadPack(id);
  const request = saved.request ?? { mode: saved.mode, budget: shop.weapons[id].gunsmithLimit };
  const model = native(pack, request);
  const rows = saved.results.filter(row => row.status === 'best_found');
  for (const row of rows) {
    replay(row, model);
    if (saved.pattern_constraint) assert(row.components.pattern <= saved.pattern_constraint.maximum);
    assert.equal(row.proof, saved.solver.exhausted ? 'Proven optimal' : 'Best found');
  }
  report.push({ id, mode: saved.mode, replayed: rows.length, exhausted: saved.solver.exhausted });
}

if (options.includes('--ci19-baseline')) {
  const pack = loadPack('18010000038');
  const referencePath = options.find(option => option.startsWith('--reference='))?.slice('--reference='.length);
  if (!referencePath) throw Error('Pass the original tuned reference report with --reference=path');
  const equipped = read(referencePath).results.find(row => row.label === 'Max');
  const request = { mode: 'bd', budget: 2000, preset: 'recoil', shot_count: 20,
    time_limit_seconds: Number(options.find(option => option.startsWith('--seconds='))?.slice('--seconds='.length) ?? '30'),
    pattern_reduction_percent: 5, config: equipped.config, tunes: equipped.tunes };
  const input = { pack, request, shop, prices };
  const result = options.includes('--node-workers')
    ? await runExactOrdinaryNodePool(input, modules, runtime, { workers: 4, staged: options.includes('--staged') })
    : solveExactOrdinary(input, modules, { pruneMounts: false });
  const witnesses = result.results.filter(row => row.status === 'best_found');
  assert(Math.abs(result.pattern_constraint.reference - equipped.components.pattern) < 1e-12);
  for (const row of witnesses) replay(row, native(pack, request));
  report.push({ ci19: { request, solver: result.solver, pattern_constraint: result.pattern_constraint,
    witnesses: witnesses.map(({ label, cost, proof, components, config, tunes }) =>
      ({ label, cost, proof, pattern: components.pattern, config, tunes })) } });
}

console.log(JSON.stringify(report, null, 2));
