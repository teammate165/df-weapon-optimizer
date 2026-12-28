export function slotState(build,slotPath){
 const part=build.mounted.find(m=>m.slotPath===slotPath);
 return {slotPath,itemId:part?.itemId??'',...(part?.source==='equipped'?{}:{keepDefault:true})};
}

/** Operations: what is left of a total budget for attachments once the weapon is paid for. */
export function attachmentBudget(total, weapon) {
  if (!Number.isFinite(weapon.price)) throw Error(`${weapon.name} has no Operations price, so a total budget can't be checked.`);
  const show = value => value.toLocaleString('en-US');
  if (weapon.price > total) throw Error(`The weapon alone costs ${show(weapon.price)}, which is over your budget of ${show(total)}.`);
  return total - weapon.price;
}

function prepareRequest(input, {build, locks, forbiddenParts, switchedOffParts = [], costs, name}) {
  const locked_slots = [...locks];
  const fixed = input.config.filter(row => locked_slots.some(path =>
    path === row.slotPath || row.slotPath.startsWith(path + '/')));
  for (const path of locked_slots) {
    if (!fixed.some(row => row.slotPath === path)) fixed.push(slotState(build, path));
  }
  const forbiddenLock = fixed.find(row => !row.keepDefault && forbiddenParts.has(row.itemId));
  if (forbiddenLock) {
    throw Error(`${name(forbiddenLock.itemId)} is both locked and excluded. Unlock it or remove the exclusion.`);
  }
  // The fire-rate and laser checkboxes limit what the optimizer may pick, so a part the user locked stays.
  const lockedParts = new Set(fixed.filter(row => !row.keepDefault).map(row => row.itemId));
  const forbidden = new Set([...forbiddenParts, ...switchedOffParts.filter(id => !lockedParts.has(id))]);
  if (input.mode === 'bd' || input.mode === 'sol') {
    const unpriced = fixed.find(({itemId, keepDefault}) =>
      itemId && !keepDefault && (!Number.isFinite(costs[itemId]) || costs[itemId] < 0));
    if (unpriced) {
      const costLabel = input.mode === 'bd' ? 'Detonation mod cost' : 'Operations price';
      throw Error(`${name(unpriced.itemId)} is locked and has no ${costLabel} in the catalog. Unlock it to search within the budget.`);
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
        throw Error('Search returned no builds. Try different constraints or another weapon.');
      }
      return {result, request};
    },
  };
}
