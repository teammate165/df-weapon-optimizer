import {fmt} from './ui/format.js';
import {t} from './ui/i18n.js';

export function slotState(build,slotPath){
 const part=build.mounted.find(m=>m.slotPath===slotPath);
 return {slotPath,itemId:part?.itemId??'',...(part?.source==='equipped'?{}:{keepDefault:true})};
}

/** How far over the budget an Operations build may go: prices moved too much this season (user, 2026-12-29). 1 takes it out. */
const BUDGET_BUFFER = 1.05;

/** Operations: what is left of a total budget, buffer included, for attachments once the weapon is paid for. */
export function attachmentBudget(total, weapon) {
  const most = Math.floor(total * BUDGET_BUFFER);
  if (!Number.isFinite(weapon.price)) throw Error(t("{gun} has no Operations price, so a total budget can't be checked.", {gun: weapon.name}));
  if (weapon.price > most) throw Error(t('The gun alone costs {price}, which is over your budget of {budget}.', {price: fmt(weapon.price, 0), budget: fmt(total, 0)}));
  return most - weapon.price;
}

/** How full a budget is: `free`, `near` (over 80%) or `over`. Over is allowed up to the buffer, so it is no error. */
export const budgetLevel = (paid, limit) => paid > limit ? 'over' : paid > 0.8 * limit ? 'near' : 'free';
export const budgetBar = (paid, limit) => `<i class="${budgetLevel(paid, limit)}" style="--used:${Math.min(100, 100 * paid / limit)}%"></i>`;
export const overBudget = (paid, limit) => paid > limit ? t('{percent}% over your budget', {percent: fmt(100 * (paid / limit - 1), 1)}) : '';

function prepareRequest(input, {build, locks, forbiddenParts, switchedOffParts = [], costs, name}) {
  const locked_slots = [...locks];
  const fixed = input.config.filter(row => locked_slots.some(path =>
    path === row.slotPath || row.slotPath.startsWith(path + '/')));
  for (const path of locked_slots) {
    if (!fixed.some(row => row.slotPath === path)) fixed.push(slotState(build, path));
  }
  const forbiddenLock = fixed.find(row => !row.keepDefault && forbiddenParts.has(row.itemId));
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
