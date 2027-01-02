// Native oracle: brute-force fixtures (every layout × a three-position tune grid, scored natively) against the
// Rust solver's certificates, plus the sweep engine (--full-budget-catalog, tools/run_sweep.py).
//   node tests/native_oracle.mjs <export>/data [--claims=<empty folder>] [--fixture-filter=<text>] [--skip-fixtures] [--catalog]
//        [--full-budget-catalog --weapon=<id> --mode=<bd|sol|mp> --seconds=<s> --threads=<n> --cross-check ...]
import { attachmentBudget } from '../builder/generate-run.mjs';
import { createDifference, MIN_DIFFERENCE } from '../tools/build_difference.mjs';
import { emptyRisers } from '../tools/optimizer_mounts.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import { t as calculate } from '../.scratch/calibration-check/attributes.mjs';
import { configKey as ordinaryConfigKey, crossCheckCertificate } from '../tools/coordinate_cross_check.mjs';
import { presets } from '../tools/optimizer_presets.mjs';
import { detailedStats, detailedValue } from '../builder/detailed-stats.mjs';
import { removeBestSockets, selections, statWeapon } from './oracle_stat_fixtures.mjs';
import { addDetailedValues, detailedStatValues } from '../tools/detailed_stat_values.mjs';
import { deterministicNorm } from '../docs/optimization/deterministic-norm.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRustModel } from '../tools/rust_model.mjs';
import { DEFAULT_BINARY, exactOrdinaryResult, solveRust } from '../tools/rust_solve.mjs';
import { defaultRecoilWeights } from '../builder/optimizer_weights.mjs';
import { objectiveValues } from '../tools/custom_objective.mjs';
// Mixed weights (pattern, camera and kick all scored): the perceived recoil default (2026-12-21).
const mixedWeights = defaultRecoilWeights;

const [data, ...options] = process.argv.slice(2);
if (!data || data.startsWith('--')) throw Error('Pass a local Pages export data directory, optionally with --catalog or --full-budget-catalog');
const optionValue = (name, fallback) => options.find(option => option.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;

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
const identityOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// Canonical tuning key: sorted slot and control keys, empty slots omitted.
const ordinaryTunesKey = (tunes = {}) => JSON.stringify(Object.keys(tunes).sort(identityOrder)
  .filter(path => Object.keys(tunes[path] ?? {}).length)
  .map(path => [path, Object.keys(tunes[path]).sort(identityOrder).map(id => [id, tunes[path][id]])]));

function equipmentKey(config) {
  return JSON.stringify(config.map(({ slotPath, itemId }) => [slotPath, itemId]).sort());
}

// The weight-free part of a score (mounts, fold, raw components, stats, detailed values) for one pack, request (less its
// weights) and norm: the fixtures enumerate the same builds once per weight set.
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
      // The builder's display path: the calculator, and the registry for stats the calculator lacks.
      addDetailedValues(current, pack, build, {mode, tunes}, {kernel, curves, calculate});
      for (const [id] of limits) detailedValues[id] = detailedValue(current, id);
    }
    return { cost, components, stats, detailedValues };
  }
  return { resolve, score, reference, cap };
}

// Set per fixture (`tuningEnds`): a fixture about mounts skips the default position, which multiplies its builds.
let tuningEnds = false;
function positions(control) {
  const all = curves.n(control);
  if (tuningEnds) return [...new Set([all[0], all.at(-1)])].filter(Number.isFinite);
  return [...new Set([all[0], all.find(value => value === control.range.defaultValue), all.at(-1)])]
    .filter(Number.isFinite);
}

// These fixtures expose only the explicit independent sockets listed below. All
// combinations are replayed through the native mount resolver before scoring.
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

/** Max, Min and Balanced; `nearly`: Auto budget's, whose Max is the cheapest build with a loss within `ratio` and `plus` of the best. */
function oracleCategories(rows, order = compare, nearly) {
  let [max] = rows.slice().sort(order);
  if (max && nearly) {
    const score = 100 - (max.loss * nearly.ratio + (nearly.plus ?? 0));
    [max] = rows.filter(row => 100 - row.loss >= score).sort((a, b) => a.cost - b.cost || order(a, b));
  }
  if (!max) return new Map();
  const result = new Map([['Max', max]]);
  if (max.cost === null || max.gain <= 0) return result;
  const min = rows.filter(row => row.gain >= 0.6 * max.gain)
    .sort((a, b) => a.cost - b.cost || order(a, b))[0];
  if (min.cost === max.cost) return result;
  result.set('Min', min);
  const slope = (max.gain - min.gain) / (max.cost - min.cost);
  const value = row => row.gain - min.gain - slope * (row.cost - min.cost);
  const balanced = rows.filter(row => row.cost > min.cost && row.cost < max.cost && row.gain > min.gain)
    .sort((a, b) => value(b) - value(a) || order(a, b))[0];
  if (balanced) result.set('Balanced', balanced);
  return result;
}

const fixtures = [
  {
    id: '18010000037', mode: 'bd', budget: 800,
    sockets: [['2', '13020000561']], portableLegacyNorm: true,
    fixed: [{slotPath: '2', itemId:'13020000561'}],
  },
  // Chart limits without full auto: single/burst bonuses (SVD), and a barrel that takes full auto away (AS Val).
  {
    id: '18050000004', mode: 'bd', budget: 180, sockets: [['1', '13030000124', '13030000184']],
    stat_limits: {vertical: 0}, deriveLimit: 'vertical', feasible: true,
  },
  {
    id: '18010000037', mode: 'bd', budget: 800, sockets: [['2', '13020000561']],
    stat_limits: {horizontal: 0}, deriveLimit: 'horizontal', feasible: true,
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
      const [slotPath, itemId] = ['velocity', 'effectiveRange', 'adsSpeed'].includes(metric) ? ['2', '13020000347']
        : metric === 'movementSway' ? ['1', '13030000109'] : ['3', '13040000104'];
      const {id, budget} = statWeapon(metric);
      return {id, mode: 'bd', budget, sockets: [[slotPath, itemId]],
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
    sockets: [['1', '13030000109'], ['3', '13040000112'], ['5', '13120000400']],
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
    // 1,736 layouts: with three positions per control 544,600 builds, half of the whole oracle's time (2026-12-23).
    tuningEnds: true,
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
    ...statWeapon(metric), mode: 'bd',
    sockets: removeBestSockets[metric] ?? removeBestSockets.default,
    ...(detailedStats[metric] ? { stat_limits: {} } : {}), removeBest: metric, feasible: true,
  })),
  // Operations prices (integers in the thousands): more than 4,096 exact price levels, so the Rust solver
  // quantizes them (milestone 3). One budget binds, the other is the 300,000 default.
  ...[12000, 300000].map(budget => ({
    id: '18010000001', mode: 'sol', budget,
    sockets: [['1', '13030000109'], ['3', '13040000104', '13040000105'], ['4/8', '13140000021']],
  })),
  // Operations alternates: enough independent main parts for three results, beside parts that never count (a panel,
  // a sight, a magazine of the default size), a budget that binds and one that does not.
  ...[90000, 400000].map(budget => ({
    id: '18010000001', mode: 'sol', budget, alternates: 3, weightsOnly: budget === 400000,
    sockets: [['1', '13030000109'], ['3', '13040000104', '13040000105'], ['4/8', '13140000021', '13140000023'],
      ['5', '13120000030', '13120000234'], ['4/19', '13320000001']],
    restrictSockets: true,
  })),
  // Two of the four main parts are locked, so no build can differ in three.
  {
    id: '18010000001', mode: 'sol', budget: 400000, alternates: 1, weightsOnly: true,
    sockets: [['1', '13030000109'], ['3', '13040000104'], ['4/8', '13140000021', '13140000023'], ['5', '13120000234']],
    fixed: [{ slotPath: '1', itemId: '13030000109' }, { slotPath: '3', itemId: '13040000104' }],
  },
  // Counted parts whose effects are a patch's (AKM grip bases, cap, stock pad, bipod): a patch package that ranks behind
  // its twin may still be the alternate, because the twin has other parts. Once certified Max alone (review 2026-12-22).
  {
    id: '18010000006', mode: 'sol', budget: 400000, weightsOnly: true, customObjective: [{ stat: 'control', direction: 'higher' }],
    sockets: [['1', '13030000167'], ['1/43', '13330000001', '13330000002'], ['3', '13040000116'], ['3/28', '13240000006'],
      ['4/10', '13170000004'], ['54', '13430000001']],
    restrictSockets: true,
  },
  // The one recoil pattern with a sudden drop in climb, against the barrel that competes with it (`suddenDrop`, 2026-12-28).
  {
    id: '18010000006', mode: 'sol', budget: 400000,
    sockets: [['2', '13020000355', '13020000357'], ['2/6', '13130000167'], ['3', '13040000116']],
    restrictSockets: true,
  },
];

// Operations alternates by brute force: the best row, then twice the best row that differs from every better pick
// in at least three parts.
function oracleAlternates(rows, order, difference) {
  const signatures = new Map();
  const config = row => {
    if (!signatures.has(row.configKey)) {
      signatures.set(row.configKey, JSON.parse(row.configKey).map(([slotPath, itemId]) => ({ slotPath, itemId })));
    }
    return signatures.get(row.configKey);
  };
  const best = candidates => candidates.reduce((a, b) => !a || order(b, a) < 0 || order(b, a) === 0 && b.configKey < a.configKey ? b : a, null);
  const picks = [];
  let left = rows;
  while (picks.length < 3) {
    const pick = best(left);
    if (!pick) break;
    picks.push(pick);
    // One count per layout: tunings never count.
    const near = new Map();
    left = left.filter(row => {
      if (!near.has(row.configKey)) near.set(row.configKey, difference.count(config(row), config(pick)) < MIN_DIFFERENCE);
      return !near.get(row.configKey);
    });
  }
  return new Map(picks.map((row, i) => [['Max', 'Alternate 1', 'Alternate 2'][i], row]));
}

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

const report = [];

// Spec §9 check 2: every fixture is solved by the Rust solver (no skips: every
// constraint Exact ordinary accepts, Warfare, and the portable legacy norm, whose scores are the same numbers), on the
// same three-position tune grid, at the default weights (camera weighted), at camera 0, at kick only and at camera only. Every phase must be
// certified, match the exhaustive optimum's price and scores, take the canonical (smallest key) tied build, and
// replay natively.
// --one-search: only the one-search question (`QuickSpec::single`), on every fixture; --trade: the same for percent for
// percent (`QuickSpec::trade`); --binary=<exe> to test another build.
const trade = options.includes('--trade'), oneSearch = trade || options.includes('--one-search');
let apartCases = 0, apartFound = 0, oneSearchCases = 0, tierCases = 0, balancedCases = 0, nearlyCases = 0;
const rustBinary = optionValue('binary') ?? DEFAULT_BINARY;
let rustCase = 0;
let rustCameraDiffers = 0;
const rustAlternates = [0, 0, 0, 0];  // Fixtures by how many results the alternates search returned.
function verifyRust(fixture, pack, request, sockets) {
  const { id, mode } = fixture;
  assert(existsSync(rustBinary), 'Build the Rust solver: cargo build --release --manifest-path solver/Cargo.toml');
  const grid = { ...modules, curves: { ...curves, n: positions } };
  const rustModel = buildRustModel({ pack, shop, prices, mode, modules: grid, request, stamp: {} });
  const directory = process.env.ACCEL_SCRATCH ? join(process.env.ACCEL_SCRATCH, 'fixtures')
    : fileURLToPath(new URL('../.scratch/rust/fixtures/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  // The process id keeps parallel oracle processes (--claims) off each other's model files.
  const file = join(directory, `${id}-${process.pid}-${rustCase++}.json`);
  writeFileSync(file, JSON.stringify(rustModel));
  if (oneSearch) return verifyCustomObjectives(fixture, pack, request, sockets, file,
    [{ objective: [{ stat: 'snapPace', direction: 'lower' }, { stat: 'perceivedRecoil', direction: 'lower' }] }]);
  const checked = [];
  const certificates = [];
  // Known failure: a pattern weight of exactly 0 stalled the Rust pinned tunings forever (2026-12-07).
  for (const weights of [mixedWeights, { pattern: 0.5, camera: 0, kick: 0.5 }, { pattern: 0, camera: 0, kick: 1 },
    { pattern: 0, camera: 1, kick: 0 }]) {
    const scorer = native(pack, { ...request, weights }, fixture.portableLegacyNorm);
    const rows = [];
    for (const config of selections(sockets)) {
      const build = scorer.resolve(config);
      if (equipmentKey(config) !== equipmentKey(build.config) || emptyRisers(pack, build).length) continue;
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
    const solve = (...all) => {
      const flags = all.filter(flag => typeof flag === 'string' && flag !== '--alternates');
      const run = spawnSync(rustBinary, ['solve', '--model', file, '--request',
        JSON.stringify({ weights, stat_limits: request.stat_limits ?? {}, minimum_stats: Object.entries(request.minimum_stats ?? {}),
          ...(all.includes('--alternates') && { alternates: true }), ...all.find(flag => flag.nearly),
          ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}) }), '--seconds', '0', ...flags], { encoding: 'utf8', maxBuffer: 1 << 28 });
      assert.equal(run.status, 0, `Rust solver did not certify ${id} ${flags}: exit ${run.status} ${run.stderr.slice(-400)}`);
      return JSON.parse(run.stdout);
    };
    const out = solve();
    if (mode !== 'mp') {
      // Auto budget: Max is the cheapest build that feels at most 3% stronger than the lowest recoil.
      const nearly = { ratio: 1.03 ** 2 }, near = solve({ nearly });
      assert.deepEqual(new Map(near.results.map(row => [row.label, [row.cost, row.loss, row.handling]])),
        new Map([...oracleCategories(rows, compare, nearly)].map(([label, row]) => [label, [row.cost, row.loss, row.handling]])), 'Auto budget ' + JSON.stringify({ id, weights }));
      nearlyCases++;
    }
    const rowsKey = result => JSON.stringify(result.results.map(row => [row.label, row.cost, row.loss, row.handling,
      ordinaryConfigKey(row.config), ordinaryTunesKey(row.tunes)]));
    // Spec §7: the certificates do not depend on the number of workers (the default is one per logical CPU).
    assert.equal(rowsKey(solve('--threads', '1')), rowsKey(out), 'Rust certificates changed with one thread');
    if (fixture.verifyPatchPackages) {
      // Patch packages (pruning_proofs.md#patch-packages): they cut, and the certificates are the same without them,
      // without dominance (layer 1 only) and without symmetry.
      // Symmetry drops the same twins where both apply, so whether packages cut is asked without it.
      const alone = solve('--no-symmetry').stats, cuts = alone.package_cuts + alone.package_leaf_cuts;
      if (fixture.verifyPatchPackages === true) assert(cuts > 0 && alone.patch_packages?.layer3 > 0, 'Rust patch packages did not cut ' + JSON.stringify(alone));
      for (const flags of [['--no-packages'], ['--no-dominance'], ['--no-packages', '--no-symmetry']]) {
        assert.equal(rowsKey(solve(...flags)), rowsKey(out), `Rust certificates changed with ${flags}`);
      }
    }
    if (mode !== 'mp') {
      // Operations' search (three results together), on every priced fixture: brute force, then one thread, and with
      // rules switched off.
      const picks = oracleAlternates(rows, compare, createDifference({ pack, mode, kernel, costs: mode === 'bd' ? shop.partCosts : prices }));
      if (fixture.alternates) assert.equal(picks.size, fixture.alternates, 'The fixture lost its alternates');
      const alternates = solve('--alternates');
      const got = alternates.results.map(row => [row.label, row.cost, row.loss, row.handling, ordinaryConfigKey(row.config)]);
      assert.deepEqual(got, [...picks].map(([label, row]) => [label, row.cost, row.loss, row.handling, row.configKey]),
        'Rust alternates ' + JSON.stringify({ id, weights }));
      assert(alternates.results.every(row => row.status === 'certified'));
      for (const flags of [['--threads', '1'], ['--no-dominance'], ['--no-packages', '--no-symmetry']]) {
        assert.equal(rowsKey(solve('--alternates', ...flags)), rowsKey(alternates), `Rust alternates changed with ${flags}`);
      }
      rustAlternates[picks.size]++;
    }
    const context = JSON.stringify({ id, weights, got: out.results.map(r => [r.label, r.cost, r.loss, r.handling]),
      oracle: [...expected].map(([label, r]) => [label, r.cost, r.loss, r.handling]) });
    assert.equal(out.results.length, expected.size, context);
    for (const row of out.results) {
      const optimum = expected.get(row.label);
      assert(optimum, 'Unexpected Rust category ' + row.label + ' ' + context);
      assert.equal(row.status, 'certified');
      assert.deepEqual([row.cost, row.loss, row.handling], [optimum.cost, optimum.loss, optimum.handling], context);
      const tied = rows.filter(other => compare(other, optimum) === 0).map(other => other.configKey).sort();
      assert.equal(ordinaryConfigKey(row.config), tied[0], 'Rust did not take the canonical tied build ' + context);
      const exact = scorer.score(row.config, row.tunes);
      assert(exact.eligible);
      assert.deepEqual([exact.cost, exact.loss, exact.handling], [row.cost, row.loss, row.handling], 'Rust replay ' + context);
      for (const [limit, value] of Object.entries(exact.detailedValues)) {
        assert(Object.is(row.detailedValues?.[limit], value), `Rust ${limit} ${row.detailedValues?.[limit]} != ${value} ${context}`);
      }
      for (const key of Object.keys(request.minimum_stats ?? {})) {
        assert(Object.is(row.stats?.[key], exact.stats[key]), `Rust ${key} ${row.stats?.[key]} != ${exact.stats[key]} ${context}`);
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
      assert(max.config.some(row => ['13320000001', '13320000020'].includes(row.itemId)), 'Rust Max must mount a panel ' + context);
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
  if (certificates[0] !== certificates[1]) rustCameraDiffers++;
  if (fixture.customObjective) checked.push(...verifyCustomObjectives(fixture, pack, request, sockets, file, [{ objective: fixture.customObjective }]));
  else if (!fixture.weightsOnly) checked.push(...verifyCustomObjectives(fixture, pack, request, sockets, file));
  return checked;
}

// Custom priority lists (docs/superpowers/specs/2026-12-12-priority-objective-design.md) on the same enumeration:
// the exhaustive lexicographic optimum, in the engine's keys (priority 1: 100·v/stock, or 200 − 100·v/stock when
// higher; raw keys when the stock value is not positive; tail: raw keys of every entry), must equal the certified
// Rust rows. Min and Balanced follow Exact ordinary's rules on the score 100 − loss.
const customObjectives = [
  { objective: [{ stat: 'hipMaxSpread', direction: 'lower' }] },
  { objective: [{ stat: 'accuracy', direction: 'higher' }, { stat: 'adsTime', direction: 'lower' }] },
  { objective: [{ stat: 'velocity', direction: 'higher' }] },
  { objective: [{ stat: 'effectiveRange', direction: 'higher' }, { stat: 'perceivedRecoil', direction: 'lower' }] },
  { objective: [{ stat: 'control', direction: 'lower' }] },
  { objective: [{ stat: 'hipMaxSpread', direction: 'lower' }], limitMedian: 'hipMaxSpread' },
  // 2026-12-21: perceived recoil first and as a tie-break (its inputs are then tie-break inputs), and a camera-shake
  // entry (curve-mapped mains: main-only pins and plateau pins under Custom).
  { objective: [{ stat: 'perceivedRecoil', direction: 'lower' }] },
  { objective: [{ stat: 'adsTime', direction: 'lower' }, { stat: 'perceivedRecoil', direction: 'lower' }] },
  { objective: [{ stat: 'adsCameraShakeVertical', direction: 'lower' }] },
  // 2026-12-22: a binding ADS-time limit under perceived recoil, the trade the coupled pairs and split bound charge.
  { objective: [{ stat: 'perceivedRecoil', direction: 'lower' }], limitMedian: 'adsTime' },
];
function verifyCustomObjectives(fixture, pack, request, sockets, file, objectives = customObjectives) {
  const { id, mode } = fixture;
  const mainIds = { control: '3', handling: '5', stability: '6', accuracy: '4' };
  const resolve = config => curves.o(pack, config, mode);
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const scorer = native(pack, { ...request, weights: mixedWeights }, fixture.portableLegacyNorm);
  const minimums = Object.entries(request.minimum_stats ?? {});
  const bounded = minimums.length > 0 || Number.isFinite(scorer.cap);
  const limitIds = Object.keys(request.stat_limits ?? {});
  const stats = [...new Set([...objectives.flatMap(({ objective }) => objective.map(term => term.stat)), ...limitIds, ...(oneSearch ? ['breath'] : [])])];
  const mains = stats.filter(stat => mainIds[stat]);
  const detailed = stats.filter(stat => !mainIds[stat] && stat !== 'perceivedRecoil');
  // Every needed stat of one build, once for all objectives (each native state costs about 50 us).
  const measure = (build, tunes) => {
    const values = detailed.length ? detailedStatValues(pack, mode, build, tunes, modules, undefined, detailed) : {};
    if (mains.length) {
      const { mainAttr } = kernel.u(pack, build, { mode, tacticalEffective: true, tunes }).numeric;
      for (const stat of mains) values[stat] = mainAttr[mainIds[stat]];
    }
    // Perceived recoil's value is Lowest Recoil's loss at the default weights (tools/custom_objective.mjs).
    if (stats.includes('perceivedRecoil')) values.perceivedRecoil = objectiveValues([{ stat: 'perceivedRecoil' }], pack, mode, build, tunes, modules)[0];
    return values;
  };
  const builds = [];
  for (const config of selections(sockets)) {
    const build = resolve(config);
    if (equipmentKey(config) !== equipmentKey(build.config) || emptyRisers(pack, build).length) continue;
    if ((request.fixed ?? []).some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
    const controls = build.mounted.flatMap(row => (pack.parts[row.itemId]?.tuneIds ?? []).flatMap(tuneId => {
      const control = curves.c(pack, row, tuneId);
      return control && control.enabled !== false ? [{ path: row.slotPath, id: tuneId, control }] : [];
    }));
    const cost = mode === 'mp' ? null : build.mounted.filter(row => row.source === 'equipped').reduce((sum, row) => sum + costs[row.itemId], 0);
    const configKey = ordinaryConfigKey(config);
    for (const tunes of tuneGrid(controls)) {
      // Eligibility as the recoil rows: budget, floors and pattern cap here, limits per objective below.
      let eligible = cost === null || cost <= request.budget + 1e-8;
      if (eligible && bounded) {
        const base = scorer.score(config, tunes);
        eligible = minimums.reduce((sum, [k, m]) => sum + Math.max(0, m - base.stats[k]), 0) <= 1e-8 && base.components.pattern <= scorer.cap;
      }
      builds.push({ cost, configKey, eligible, stats: measure(build, tunes) });
    }
  }
  const stockStats = measure(resolve([]), {});
  const checked = [];
  for (const { objective, limitMedian } of objectives) {
    const stock = stockStats[objective[0].stat];
    const valid = Number.isFinite(stock) && stock > 0;
    const key = (term, v) => term.direction === 'higher' ? -v : v;
    let stat_limits = { ...(request.stat_limits ?? {}) };
    if (limitMedian) {
      const values = builds.map(b => b.stats[limitMedian]).filter(Number.isFinite).sort((a, b) => a - b);
      stat_limits[limitMedian] = values[Math.floor(values.length / 2)];
    }
    const rows = [];
    for (const b of builds) {
      if (!b.eligible) continue;
      const limitsMet = Object.entries(stat_limits).every(([sid, limit]) => {
        const v = b.stats[sid];
        return Number.isFinite(v) && (detailedStats[sid].direction === 'min' ? v >= limit : v <= limit);
      });
      if (!limitsMet) continue;
      const values = objective.map(term => b.stats[term.stat]);
      if (trade) values[0] *= Math.sqrt(values[1]);
      if (!values.every(Number.isFinite)) continue;
      const keys = objective.map((term, i) => key(term, values[i]));
      const loss = !valid ? keys[0] : objective[0].direction === 'higher' ? 200 - 100 * values[0] / stock : 100 * values[0] / stock;
      rows.push({ cost: b.cost, configKey: b.configKey, breath: b.stats.breath, pace: b.stats.snapPace, loss, tail: keys, gain: valid ? 100 - loss : 0 });
    }
    const lex = (a, b) => {
      if (a.loss !== b.loss) return a.loss - b.loss;
      for (let i = 0; i < a.tail.length; i++) if (a.tail[i] !== b.tail[i]) return a.tail[i] - b.tail[i];
      return (a.cost ?? 0) - (b.cost ?? 0);
    };
    if (oneSearch) {
      // The fastest build within a recoil cap: caps from just below the least recoil to the greatest, then with a breathing
      // sway limit half of the builds meet.
      const recoils = [...new Set(rows.map(row => row.tail[1]))].sort((a, b) => a - b), at = share => recoils[Math.floor(share * (recoils.length - 1))];
      const sways = builds.map(b => b.stats.breath).filter(Number.isFinite).sort((a, b) => a - b), sway = sways[Math.floor(sways.length / 2)];
      const asks = recoils.length ? [recoils[0] * (1 - 1e-9), ...[0, 0.05, 0.25, 0.5, 1].map(at)].map(cap => [cap, null]) : [[100, null]];
      if (recoils.length && sway && stat_limits.breath === undefined) asks.push([at(0.25), sway], [at(0.6), sway]);
      for (const [cap, breath] of asks) for (const threads of ['1', '4']) {
        const allowed = rows.filter(row => row.tail[1] <= cap && (breath === null || row.breath <= breath)), best = allowed.sort(lex)[0];
        const run = spawnSync(rustBinary, ['solve', '--model', file, '--threads', threads, '--seconds', '0', '--request', JSON.stringify({ weights: mixedWeights, max_only: true,
          stat_limits: { ...stat_limits, ...(breath !== null && { breath }), snapPace: stat_limits.snapPace ?? 1e6 }, minimum_stats: minimums, recoil_max: cap,
          ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}), quick: { stat: 'snapPace', precision: 1, pairs: true, [trade ? 'trade' : 'single']: true } })], { encoding: 'utf8', maxBuffer: 1 << 28 });
        const context = JSON.stringify({ id, mode, cap, breath, threads, best });
        assert.equal(run.status === 0 || !best, true, `one search: exit ${run.status} ${run.stderr.slice(-400)} ${context}`);
        const out = JSON.parse(run.stdout), [got] = out.results;
        oneSearchCases++;
        if (!best) {
          assert(!got && out.quick.none_below === (stat_limits.snapPace ?? 1e6), 'one search found or missed a proof of nothing ' + context);
          continue;
        }
        assert.deepEqual([got?.status, got?.detailedValues.snapPace * (trade ? Math.sqrt(got.loss) : 1), got?.loss, got?.cost], ['certified', best.tail[0], best.tail[1], best.cost], 'one search ' + context);
        const tied = allowed.filter(other => lex(other, best) === 0).map(other => other.configKey).sort();
        assert.equal(ordinaryConfigKey(got.config), tied[0], 'one search did not take the canonical tied build ' + context);
        // All-Round's alternates (`quick.apart`): the best trade among the builds that differ enough from each better one.
        if (trade) {
          const difference = createDifference({ pack, mode, kernel, costs: mode === 'bd' ? shop.partCosts : prices });
          const configOf = key => JSON.parse(key).map(([slotPath, itemId]) => ({ slotPath, itemId }));
          const solved = spawnSync(rustBinary, ['solve', '--model', file, '--threads', threads, '--seconds', '0', '--request', JSON.stringify({ weights: mixedWeights, max_only: true,
            stat_limits: { ...stat_limits, ...(breath !== null && { breath }), snapPace: stat_limits.snapPace ?? 1e6 }, minimum_stats: minimums, recoil_max: cap,
            ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}), quick: { stat: 'snapPace', precision: 1, pairs: true, trade: true, apart: true } })], { encoding: 'utf8', maxBuffer: 1 << 28 });
          assert.equal(solved.status, 0, `apart: ${solved.stderr.slice(-400)} ${context}`);
          const answer = JSON.parse(solved.stdout), wanted = [tied[0]];
          for (let left = allowed; wanted.length < 3; apartFound++) {
            left = left.filter(row => difference.count(configOf(row.configKey), configOf(wanted.at(-1))) >= 3);
            const next = left.slice().sort(lex)[0];
            apartCases++;
            if (!next) break;
            wanted.push(left.filter(other => lex(other, next) === 0).map(other => other.configKey).sort()[0]);
          }
          assert.deepEqual(answer.results.map(row => [row.label, row.status, ordinaryConfigKey(row.config), row.loss, row.cost]), wanted.map((key, i) => {
            const { tail, cost } = allowed.find(row => row.configKey === key);
            return [['Max', 'Alternate 1', 'Alternate 2'][i], 'certified', key, tail[1], cost];
          }), 'apart ' + context);
          assert.deepEqual(answer.proven, { maximum: true, alternate1: true, alternate2: true }, 'apart ' + context);
        }
        // All-Round's Min and Balanced (`trade_tiers`): the best trade at the lowest price that has a build no slower than
        // `most`, and no build between that is worth more even with a trade 3% worse than its own.
        // Auto budget (`quick.cheapest`): Max is the best trade at its price and within so much of the
        // best, and no cheaper build is within 0.2% less (`STEADY_PRECISION`).
        const paces = allowed.map(row => row.pace).sort((a, b) => a - b);
        if (trade && mode !== 'mp') for (const cheapest of mode === 'bd' ? [undefined, 1.02] : [1.02]) for (const most of new Set([1e6, paces[Math.floor(paces.length / 2)], paces[0]])) {
          if (cheapest && threads !== '1') continue;
          const solved = spawnSync(rustBinary, ['solve', '--model', file, '--threads', threads, '--seconds', '0', '--request', JSON.stringify({ weights: mixedWeights, max_only: true,
            stat_limits: { ...stat_limits, ...(breath !== null && { breath }), snapPace: stat_limits.snapPace ?? 1e6 }, minimum_stats: minimums, recoil_max: cap,
            ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}), quick: { stat: 'snapPace', precision: 1, pairs: true, trade: true, tiers: most, ...(cheapest && { cheapest }) } })], { encoding: 'utf8', maxBuffer: 1 << 28 });
          const about = `${context} most ${most} cheapest ${cheapest}`;
          assert.equal(solved.status, 0, `tiers: exit ${solved.status} ${solved.stderr.slice(-400)} ${about}`);
          const byLabel = Object.fromEntries(JSON.parse(solved.stdout).results.map(row => [row.label, row])), goalOf = row => Math.sqrt(row.loss) * row.detailedValues.snapPace;
          const fast = allowed.filter(row => row.pace <= most), least = Math.min(...fast.map(row => row.cost)), first = fast.filter(row => row.cost === least).sort(lex)[0];
          const max = cheapest ? allowed.filter(row => row.cost <= byLabel.Max.cost).sort(lex)[0] : best;
          assert.deepEqual([byLabel.Max.status, byLabel.Max.cost, byLabel.Max.loss], ['certified', max.cost, max.tail[1]], 'tiers: Max ' + about);
          if (cheapest) {
            assert(max.tail[0] <= best.tail[0] * cheapest * (1 + 1e-9), 'Auto budget: Max trades too badly ' + about);
            assert(!allowed.some(row => row.cost < max.cost && row.tail[0] <= best.tail[0] * cheapest / 1.002 * (1 - 1e-9)), 'Auto budget: a cheaper Max ' + about);
          }
          tierCases++;
          if (cheapest && max.cost < best.cost) nearlyCases++;
          if (least >= max.cost) { assert(!byLabel.Min && !byLabel.Balanced, 'tiers without a cheaper build ' + about); continue; }
          assert.deepEqual([byLabel.Min?.cost, byLabel.Min?.loss], [least, first.tail[1]], 'tiers: Min ' + about);
          assert(byLabel.Min.detailedValues.snapPace <= most, 'tiers: a slow Min ' + about);
          const slope = (first.tail[0] - max.tail[0]) / (max.cost - least), merit = (goal, cost) => first.tail[0] - goal - slope * (cost - least);
          const own = byLabel.Balanced ? merit(goalOf(byLabel.Balanced), byLabel.Balanced.cost) : 0;
          if (byLabel.Balanced) { balancedCases++; assert(byLabel.Balanced.cost > least && byLabel.Balanced.cost < max.cost && own > 0, 'tiers: Balanced ' + about); }
          const better = allowed.find(row => row.cost > least && row.cost < max.cost && merit(row.tail[0] * 1.03, row.cost) > own + 1e-6);
          assert(!better, 'tiers: a better Balanced ' + JSON.stringify(better) + about);
        }
      }
      checked.push({ one_search: asks.length, builds: rows.length });
      continue;
    }
    const expected = oracleCategories(rows, lex);
    const solve = (extra, ...flags) => spawnSync(rustBinary, ['solve', '--model', file, '--request',
      JSON.stringify({ ...extra, weights: mixedWeights, objective, stat_limits, minimum_stats: Object.entries(request.minimum_stats ?? {}),
        ...(Number.isFinite(scorer.cap) ? { pattern_max: scorer.cap } : {}) }), '--seconds', '0', ...flags], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const run = solve({});
    const context = JSON.stringify({ id, objective, stat_limits, oracle: [...expected].map(([l, r]) => [l, r.cost, r.loss, r.tail, r.configKey]) });
    assert.equal(run.status, 0, `Rust custom objective did not certify: exit ${run.status} ${run.stderr.slice(-400)} ${context}`);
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
    if (mode !== 'mp' && valid) {
      const nearly = objective[0].direction === 'higher' ? { ratio: 0.97, plus: 6 } : { ratio: 1.03 };
      const wanted = [...oracleCategories(rows, lex, nearly)].map(([label, r]) => [label, r.cost, r.loss, r.tail]);
      for (const flags of [[], ['--threads', '1']]) {
        const near = solve({ nearly }, ...flags);
        assert.equal(near.status, 0, `Auto budget did not certify ${near.stderr.slice(-400)} ${context}`);
        assert.deepEqual(new Map(JSON.parse(near.stdout).results.map(r => [r.label, [r.cost, r.loss, r.tail]])), new Map(wanted.map(([label, ...r]) => [label, r])), `Auto budget ${flags} ${context}`);
      }
      if (wanted[0] && wanted[0][1] < expected.get('Max').cost) nearlyCases++;
    }
    if (mode !== 'mp') {
      const picks = [...oracleAlternates(rows, lex, createDifference({ pack, mode, kernel, costs: mode === 'bd' ? shop.partCosts : prices }))]
        .map(([label, r]) => [label, r.cost, r.loss, r.tail, r.configKey]);
      for (const flags of [[], ['--threads', '1', '--no-packages', '--no-symmetry', '--no-dominance']]) {
        const alternates = solve({ alternates: true }, ...flags);
        assert.equal(alternates.status, 0, `Rust custom alternates did not certify ${alternates.stderr.slice(-400)} ${context}`);
        assert.deepEqual(JSON.parse(alternates.stdout).results.map(r => [r.label, r.cost, r.loss, r.tail, ordinaryConfigKey(r.config)]), picks,
          `Rust custom alternates ${flags} ${context}`);
      }
    }
    checked.push({ objective: objective.map(t => t.stat).join('>'), categories: out.results.length, nodes: out.stats.nodes });
  }
  return checked;
}
async function verifyFixture(fixture) {
  const { id, mode, budget, sockets, fixed = [], stat_limits, feasible } = fixture;
  let { cap, minimum_stats } = fixture;
  tuningEnds = Boolean(fixture.tuningEnds);
  const pack = loadPack(id);
  if (fixture.twin) cloneAttachment(pack, ...fixture.twin, fixture.twinSurcharge);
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
        if (equipmentKey(config) !== equipmentKey(build.config) || emptyRisers(pack, build).length) continue;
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
    if (equipmentKey(config) !== equipmentKey(build.config) || emptyRisers(pack, build).length) continue;
    if (fixed.some(lock => !build.mounted.some(row => row.slotPath === lock.slotPath && row.itemId === lock.itemId))) continue;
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
  const checked = verifyRust(fixture, pack, request, sockets);
  return { id, mode, layouts, evaluations, eligible: rows.length, categories: [...expected.keys()], solver: checked };
}

// --fixture-filter=<text>: only fixtures whose JSON contains the text (for development).
const fixtureFilter = options.find(option => option.startsWith('--fixture-filter='))?.slice('--fixture-filter='.length);
// --skip-fixtures: no brute-force fixtures (about 3 min). Sweeps verify them once per sweep (tools/run_sweep.py)
// and pass this to every case.
const skipFixtures = options.includes('--skip-fixtures');
// --claims=<folder>: any number of processes given the same empty folder cover the fixtures together, each taking the
// next free one, largest first (tools/verify_rust.mjs, tools/run_sweep.py). A fixed split by estimated size once left one
// process with 333 s of work and another with 107 s. The camera check below then reports its count for the runner to sum.
const claims = optionValue('claims');
const size = fixture => fixture.sockets.reduce((product, [, ...choices]) => product * (choices.length + 1), 1);
const claim = index => {
  try {
    mkdirSync(join(claims, String(index)));
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
};
const order = fixtures.map((_, i) => i);
if (claims) order.sort((a, b) => size(fixtures[b]) - size(fixtures[a]) || a - b);
for (const index of skipFixtures ? [] : order) {
  const fixture = fixtures[index];
  if (fixtureFilter && !JSON.stringify(fixture).includes(fixtureFilter)) continue;
  if (claims && !claim(index)) continue;
  const started = performance.now();
  const row = await verifyFixture(fixture);
  report.push({ ...row, fixture_ms: Math.round(performance.now() - started) });
}
if (oneSearch) console.log(`one search: ${oneSearchCases} questions match brute force${trade ? `; Min and Balanced: ${tierCases}, ${balancedCases} with a Balanced; alternates: ${apartCases}, ${apartFound} found` : ''}`);
if (nearlyCases) console.log(`Auto budget: ${nearlyCases} cases`);
else if (!fixtureFilter && !skipFixtures) {
  // Known failure: camera at weight 0 vs weighted. Dropping the camera term must change some certificate.
  if (!claims) assert(rustCameraDiffers > 0, 'Camera 0 and weighted gave the same certificates on every fixture');
  report.push({ rust_camera_changes: rustCameraDiffers, rust_alternates: rustAlternates });
}

if (options.includes('--catalog')) {
  const cases = [];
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
    }
  }
  report.push({ catalog: { cases: cases.length, selections: cases.filter(row => row.layouts > 1).length,
    evaluations: cases.reduce((sum, row) => sum + row.evaluations, 0),
    feasible: cases.filter(row => row.eligible > 0).length, details: cases } });
}

// Run serial cases, each through the Rust solver's front door (tools/rust_solve.mjs; native JS replay
// of every witness; --threads=N, default every logical CPU). Detonation uses each weapon's cap, Operations the
// builder default unless specified, and Warfare has no price cap. Each case keeps the Exact ordinary report shape
// (solver.exhausted, solver.phases[].elapsed_ms, witnesses), and every witness is replayed again here.
if (options.includes('--full-budget-catalog')) {
  const weapon = optionValue('weapon');
  const mode = optionValue('mode');
  const time_limit_seconds = Number(optionValue('seconds', '300'));
  // --total-budget: Operations as the page asks it, the weapon's price included.
  const totalBudget = Number(optionValue('total-budget', 'NaN'));
  const operationsBudget = id => Number.isNaN(totalBudget) ? Number(optionValue('operations-budget', '300000'))
    : attachmentBudget(totalBudget, weapons.find(row => row.id === id));
  const overridesPath = optionValue('request-overrides');
  const caseLog = optionValue('case-log');
  const rustThreads = optionValue('threads');
  assert(time_limit_seconds === 0 ? weapon && mode :
    Number.isFinite(time_limit_seconds) && time_limit_seconds >= 1 && time_limit_seconds <= 1000,
  'Use 1–1000 seconds, or 0 for an unlimited single weapon and mode');
  if (Number.isNaN(totalBudget)) assert(operationsBudget() >= 0, 'Bad --operations-budget');
  assert(!mode || ['bd', 'sol', 'mp'].includes(mode));
  assert(!weapon || weapons.some(({ id }) => id === weapon), 'Unknown weapon ID');
  assert(!overridesPath || (weapon && mode), 'Request overrides require one weapon and mode');
  const { budget: ownBudget, config, tunes, fixed, forbidden_item_ids, minimum_stats, pattern_reduction_percent } = overridesPath ? read(overridesPath) : {};
  const cap = optionValue('pattern-cap', pattern_reduction_percent);
  const modes = mode ? [mode] : ['bd', 'sol', 'mp'];
  const cases = [];
  const selectedWeapons = weapons.filter(row => !weapon || row.id === weapon);
  const planned = selectedWeapons.length * modes.length;
  catalog: for (const { id } of selectedWeapons) {
    const pack = loadPack(id);
    for (const mode of modes) {
      const budget = ownBudget ?? (mode === 'bd' ? shop.weapons[id].gunsmithLimit : mode === 'sol' ? operationsBudget(id) : undefined);
      const request = { mode, budget, preset: 'recoil', shot_count: 20, time_limit_seconds,
        config, tunes, fixed, forbidden_item_ids, minimum_stats, pattern_reduction_percent: cap === undefined ? undefined : Number(cap) };
      const start = performance.now();
      try {
        const cpuStart = process.cpuUsage();
        const weights = request.weights ?? { ...defaultRecoilWeights };
        const constraints = Object.fromEntries(Object.entries({ budget: request.budget, config, tunes, fixed, forbidden_item_ids, minimum_stats,
          pattern_reduction_percent: request.pattern_reduction_percent }).filter(([, value]) => value !== undefined));
        let lastLine = 0;
        const out = await solveRust({ weapon: id, mode, weights, request: constraints, seconds: time_limit_seconds,
          data, threads: rustThreads, progressSeconds: 10, onProgress: row => {
            const now = performance.now();
            if (row.done || now - lastLine >= 60_000) {
              lastLine = now;
              console.error('Progress ' + JSON.stringify(row));
            }
          } });
        assert.notEqual(out.exit, 1, `Rust replay mismatch: ${JSON.stringify(out.results.map(row => row.replay))}`);
        const result = exactOrdinaryResult(out, { weights });
        const cpu = process.cpuUsage(cpuStart);
        const model = native(pack, request);
        assert.equal(result.pattern_constraint?.reference, cap === undefined ? undefined : model.reference);
        assert.equal(result.pattern_constraint?.maximum, cap === undefined ? undefined : model.cap);
        for (const row of result.results.filter(row => row.status === 'best_found')) {
          // The Rust rows carry no components or stats: replay the score, price and eligibility.
          const exact = model.score(row.config, row.tunes);
          assert(exact.eligible, 'Rust witness violates the native budget, stat floors or pattern cap');
          assert.deepEqual([row.cost ?? exact.cost, row.loss, row.handling, row.score], [exact.cost, exact.loss, exact.handling, exact.gain]);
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
          ...(result.alternates_note && { alternates_note: result.alternates_note }),
          witnesses: result.results.map(({ label, status, proof, cost, loss, handling, components, config, tunes, differences }) =>
            ({ label, status, proof, cost, loss, handling, pattern: components?.pattern, config, tunes, differences })),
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
  report.push({ full_budget_catalog: { certified,
    open: cases.length - certified - errors, errors, total: cases.length, planned, cases } });
  if (errors || options.includes('--require-certificates') && certified !== cases.length) process.exitCode = 1;
}

console.log(JSON.stringify(report, null, 2));
