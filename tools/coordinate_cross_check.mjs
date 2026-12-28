// Sweep guardrail: a certified Exact ordinary Max must not lose to a short
// Coordinate passes solve of the same request. Coordinate passes search the
// full attachment domain by a different method, so a better legal Coordinate
// build means the certificate searched too small a domain (as the 2026-11-30
// sweep did without patches and lasers; docs/optimization/solver_performance.md).
// Both builds are replayed through the same native scorer and legality checks.
import {generate} from './optimizer_engine.mjs';
import {outsideAutomaticSearch} from './choice_groups.mjs';
import {isSuppressor, retainsFixedSlots} from './optimizer_mounts.mjs';
import {createPatternConstraint, policy, shortfall, statIds} from './optimizer_policy.mjs';
import {createDetailedStatEvaluator} from './detailed_stat_values.mjs';
import {presets} from './optimizer_presets.mjs';

const identityOrder=(a,b)=>a<b?-1:a>b?1:0;
// Canonical, locale-independent layout key: sorted slot=item identities.
export const configKey=config=>JSON.stringify(config.map(c=>[c.slotPath,c.itemId]).sort((a,b)=>identityOrder(a[0],b[0])||identityOrder(a[1],b[1])));

export const CROSS_CHECK_TOLERANCE = 1e-9;

// Native replay of one build under the request's legality rules (price, locks,
// hidden items, laser limit, tuning grid, stat floors, detailed limits, pattern cap).
export function replayOrdinaryBuild({pack, request, shop, prices}, modules, {config, tunes = {}}) {
  const {curves, kernel} = modules;
  const {mode, fixed = []} = request;
  const resolve = value => curves.o(pack, value, mode);
  const scorer = presets.recoil.create({pack, request, ...modules, mode, resolve});
  const settings = policy(request);
  const build = resolve(config);
  const problems = [];
  if (configKey(build.config) !== configKey(config)) problems.push('resolver changes the configuration');
  if (!retainsFixedSlots(build, fixed)) problems.push('a locked slot is not retained');
  const equipped = build.mounted.filter(row => row.source === 'equipped');
  const costs = mode === 'bd' ? shop.partCosts : prices;
  const cost = mode === 'mp' ? null : equipped.reduce((sum, row) => sum + costs[row.itemId], 0);
  const budget = mode === 'mp' ? null : request.budget ?? request.budgets?.[0] ?? shop.weapons[pack.weaponId]?.gunsmithLimit;
  if (cost !== null && !(Number.isFinite(cost) && cost <= budget + 1e-8)) problems.push('over budget or unpriced');
  if (mode === 'bd' && equipped.some(row => shop.hiddenItemIds.includes(row.itemId))) problems.push('hidden item');
  if (equipped.some(row => request.forbidden_item_ids?.includes(row.itemId))) problems.push('forbidden item');
  if (request.suppressed && !build.mounted.some(row => isSuppressor(pack, row.itemId, mode))) problems.push('not suppressed');
  if (request.one_of && !build.mounted.some(row => request.one_of.includes(row.itemId))) problems.push('no part of one_of');
  const laserLimit = Math.max(1, fixed.filter(row => kernel.l(pack, row.itemId, mode)).length);
  if (build.mounted.filter(row => kernel.l(pack, row.itemId, mode)).length > laserLimit) problems.push('laser limit');
  for (const [path, values] of Object.entries(tunes)) {
    const mounted = build.mounted.find(row => row.slotPath === path);
    for (const [id, value] of Object.entries(values)) {
      const control = mounted && curves.c(pack, mounted, id);
      if (!control || control.enabled === false || !curves.n(control).includes(value)) problems.push('tuning off the native grid');
    }
  }
  const state = kernel.u(pack, build, {mode, tacticalEffective: true, tunes});
  const stats = Object.fromEntries(Object.entries(statIds).map(([key, id]) => [key, state.numeric.mainAttr[id]]));
  if (shortfall(stats, settings.minimums) > 1e-8) problems.push('below a stat floor');
  const detailed = createDetailedStatEvaluator(pack, mode, settings.detailedLimits, modules);
  if (detailed && detailed(build, tunes, state).detailedViolation !== 0) problems.push('violates a stat limit');
  const components = scorer.raw(build, tunes, state);
  const pattern = createPatternConstraint(scorer, resolve, request, settings.patternReduction);
  if (pattern && components.pattern > pattern.maximum) problems.push('over the pattern cap');
  const [loss, handling] = scorer.objectives(components);
  return {legal: problems.length === 0, problems: [...new Set(problems)], cost, loss, handling};
}

// `certified` is the certified Max row ({loss, cost, handling, config, tunes}).
export async function crossCheckCertificate(input, modules, certified, {passes = 12} = {}) {
  const started = performance.now();
  const {request} = input;
  const {mode} = request;
  const budget = mode === 'mp' ? undefined : request.budget ?? request.budgets?.[0];
  // Max only: no effectiveness targets, so no Balanced/Min target searches.
  const coordinateRequest = {...request, search_method: 'coordinate_passes', passes, effectiveness_targets: [],
    ...(budget !== undefined && {budgets: [budget]})};
  delete coordinateRequest.time_limit_seconds;
  const result = await generate({...input, request: coordinateRequest}, modules);
  const found = result.results.find(entry => entry.label === 'Max' && entry.status === 'best_found');
  // Coordinate passes also fill accessory sockets, which the certificate leaves out: compare the build without them.
  const row = found && {...found, config: found.config.filter(part => !outsideAutomaticSearch(part, request.fixed))};
  if (row) row.tunes = Object.fromEntries(Object.entries(found.tunes ?? {}).filter(([path]) => row.config.some(part => part.slotPath === path)));
  const summary = build => build && {loss: build.loss, cost: build.cost, handling: build.handling,
    config: build.config, tunes: build.tunes};
  const report = {passes, tolerance: CROSS_CHECK_TOLERANCE, certified: summary(certified),
    coordinate: row ? {...summary(row), coordinate_loss: found.loss} : null};
  if (row) {
    const replayed = replayOrdinaryBuild(input, modules, row);
    Object.assign(report.coordinate, {loss: replayed.loss, handling: replayed.handling, cost: replayed.cost,
      legal: replayed.legal, problems: replayed.problems});
    const margin = CROSS_CHECK_TOLERANCE * Math.max(1, Math.abs(certified.loss));
    if (replayed.legal && replayed.loss < certified.loss - margin) {
      report.status = 'failed';
      report.reason = 'coordinate beats certificate';
    }
  }
  report.status ??= 'passed';
  report.elapsed_ms = performance.now() - started;
  return report;
}
