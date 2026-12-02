export function slotState(build,slotPath){
 const part=build.mounted.find(m=>m.slotPath===slotPath);
 return {slotPath,itemId:part?.itemId??'',...(part?.source==='equipped'?{}:{keepDefault:true})};
}

function prepareRequest(input, {build, locks, forbiddenParts, costs, name}) {
  const locked_slots = [...locks];
  const fixed = input.config.filter(row => locked_slots.some(path =>
    path === row.slotPath || row.slotPath.startsWith(path + '/')));
  for (const path of locked_slots) {
    if (!fixed.some(row => row.slotPath === path)) fixed.push(slotState(build, path));
  }
  const forbiddenLock = fixed.find(row => !row.keepDefault && forbiddenParts.has(row.itemId));
  if (forbiddenLock) {
    throw Error(`${name(forbiddenLock.itemId)} is both locked and excluded. Unlock it or allow it in the optimizer.`);
  }
  if (input.mode === 'bd' || input.mode === 'sol') {
    const unpriced = fixed.find(({itemId, keepDefault}) =>
      itemId && !keepDefault && (!Number.isFinite(costs[itemId]) || costs[itemId] < 0));
    if (unpriced) {
      const costLabel = input.mode === 'bd' ? 'Detonation mod cost' : 'Operations price';
      throw Error(`${name(unpriced.itemId)} is locked and has no ${costLabel} in the catalog. Unlock it to search within the budget.`);
    }
  }
  return structuredClone({...input, fixed, locked_slots,
    ...(forbiddenParts.size ? {forbidden_item_ids:[...forbiddenParts]} : {}),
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
