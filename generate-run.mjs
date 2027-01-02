import {fmt} from './ui/format.js?v=76aede3cc1ba5ac6';
import {t} from './ui/i18n.js?v=76aede3cc1ba5ac6';

export function slotState(build,slotPath){
 const part=build.mounted.find(m=>m.slotPath===slotPath);
 return {slotPath,itemId:part?.itemId??'',...(part?.source==='equipped'?{}:{keepDefault:true})};
}

/** Operations: what is left of a total budget for attachments once the weapon is paid for. */
export function attachmentBudget(total, weapon) {
  if (!Number.isFinite(weapon.price)) throw Error(t("{gun} has no Operations price, so a total budget can't be checked.", {gun: weapon.name}));
  if (weapon.price > total) throw Error(t('The gun alone costs {price}, which is over your budget of {budget}.', {price: fmt(weapon.price, 0), budget: fmt(total, 0)}));
  return total - weapon.price;
}

/** How full a budget is: `free`, `near` (over 80%) or `over`. */
export const budgetLevel = (paid, limit) => paid > limit ? 'over' : paid > 0.8 * limit ? 'near' : 'free';
export const budgetBar = (paid, limit) => `<i class="${budgetLevel(paid, limit)}" style="--used:${Math.min(100, 100 * paid / limit)}%"></i>`;

/** What a search must keep: the parts in the kept slots and on them, or what an empty kept slot holds. */
function keptRows(config, build, locks) {
  const paths = [...locks];
  const rows = config.filter(row => paths.some(path => path === row.slotPath || row.slotPath.startsWith(path + '/')));
  for (const path of paths) {
    if (!rows.some(row => row.slotPath === path)) rows.push(slotState(build, path));
  }
  return rows;
}
/** The kept parts that are also excluded: no search can start with one. */
export const keptAndExcluded = (config, build, locks, forbiddenParts) =>
  keptRows(config, build, locks).filter(row => !row.keepDefault && forbiddenParts.has(row.itemId));

/** The least the parts of any build can cost: the kept ones, and the cheapest of each list in `needs` (a build must mount one of
 * them) that no kept part meets. Never too high, so a budget below it is hopeless. A part without a price counts as 0. */
export function leastCost(config, build, locks, {costs, needs, forbiddenParts}) {
  const kept = keptRows(config, build, locks).filter(row => !row.keepDefault).map(row => row.itemId);
  const cheapest = ids => {
    const known = ids.filter(id => !forbiddenParts.has(id)).map(id => costs[id] ?? 0);
    return known.length ? Math.min(...known) : 0;
  };
  const open = needs.filter(ids => !ids.some(id => kept.includes(id)));
  let extra = open.reduce((sum, ids) => sum + cheapest(ids), 0);
  const both = open.length > 1 ? open[0].filter(id => open.every(ids => ids.includes(id))) : [];
  if (both.length) extra = Math.min(extra, cheapest(both));  // one part can meet every need
  return kept.reduce((sum, id) => sum + (costs[id] ?? 0), 0) + extra;
}

export function prepareRequest(input, {build, locks, forbiddenParts, switchedOffParts = [], costs, name}) {
  const locked_slots = [...locks];
  const fixed = keptRows(input.config, build, locks);
  const [forbiddenLock] = keptAndExcluded(input.config, build, locks, forbiddenParts);
  if (forbiddenLock) {
    throw Error(t('{part} is both kept and excluded. Change one of them.', {part: name(forbiddenLock.itemId)}));
  }
  // The fire-rate, magazine and laser rules limit what the optimizer may pick, so a part the user keeps stays.
  const lockedParts = new Set(fixed.filter(row => !row.keepDefault).map(row => row.itemId));
  const forbidden = new Set([...forbiddenParts, ...switchedOffParts.filter(id => !lockedParts.has(id))]);
  if (input.mode === 'bd' || input.mode === 'sol') {
    const unpriced = fixed.find(({itemId, keepDefault}) =>
      itemId && !keepDefault && (!Number.isFinite(costs[itemId]) || costs[itemId] < 0));
    if (unpriced) {
      throw Error(t('{part} is kept but has no known price. Release its slot to search within the budget.', {part: name(unpriced.itemId)}));
    }
  }
  return structuredClone({...input, fixed, locked_slots,
    ...(forbidden.size ? {forbidden_item_ids:[...forbidden]} : {}),
  });
}

export function createGenerateRun(optimize) {
  const controller = new AbortController();
  const {signal} = controller;
  return {
    signal,
    abort: () => controller.abort(),
    async execute(input, context, {onSearch, onProgress} = {}) {
      signal.throwIfAborted();
      const request = prepareRequest(input, context);
      onSearch?.();
      signal.throwIfAborted();
      const result = await optimize(request, {signal, onProgress});
      signal.throwIfAborted();
      if (!Array.isArray(result.results) || !result.results.length) {
        throw Error('The search returned no builds. Try other settings or another gun.');
      }
      return {result, request};
    },
  };
}
