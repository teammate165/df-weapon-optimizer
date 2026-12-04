// Each explicit mount path has at most one selected item. A missing explicit
// item (including a bundled/default mount at that path) is its own choice.
export function partitionExactMounts(compiled, restrictions, workers, preferredPath, jobs = workers, fixedPaths = new Set()) {
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16) throw Error('Invalid worker count');
  if (!Number.isSafeInteger(jobs) || jobs < workers || jobs > 128) throw Error('Invalid partition count');
  const paths = new Map();
  for (const {path, item, value} of compiled.players.values()) {
    if (path.includes('/') || fixedPaths.has(path) || typeof value !== 'string' || restrictions.get(value) === 0) continue;
    if (!paths.has(path)) paths.set(path, []);
    paths.get(path).push(item);
  }
  const roots = [...paths].sort(([a, av], [b, bv]) => bv.length - av.length || a.localeCompare(b));
  const [path, items] = paths.get(preferredPath)?.length >= workers - 1 ? [preferredPath, paths.get(preferredPath)]
    : paths.get('2')?.length >= 2 ? ['2', paths.get('2')] : roots[0] ?? [];
  if (!items || jobs === 1) return [{id: 0, path: null, choices: []}];
  const choices = [null, ...items.sort()];
  const secondary = roots.find(([other]) => other === '3' && other !== path) ??
    roots.find(([other]) => other !== path);
  if (jobs > workers && choices.length < jobs && secondary) {
    const [secondaryPath, items] = secondary;
    const secondaryChoices = [null, ...items.sort()];
    const count = Math.min(jobs, choices.length * secondaryChoices.length);
    return choices.flatMap((item, i) => {
      const splits = Math.floor(count / choices.length) + Number(i < count % choices.length);
      return Array.from({length: splits}, (_, j) => splits === 1 ? {path, choices: [item]}
        : {path, choices: [item], secondary_path: secondaryPath,
          secondary_choices: secondaryChoices.filter((_, index) => index % splits === j)});
    }).map((part, id) => ({id, ...part}));
  }
  if (choices.length < workers && secondary) {
    const [secondaryPath, secondaryItems] = secondary;
    const extra = Math.min(workers - choices.length + 1, secondaryItems.length + 1);
    const partitions = choices.slice(1).map(item => ({path, choices: [item]}));
    const subdivisions = Array.from({length: extra}, () =>
      ({path, choices: [null], secondary_path: secondaryPath, secondary_choices: []}));
    [null, ...secondaryItems.sort()].forEach((item, index) => subdivisions[index % extra].secondary_choices.push(item));
    return [...subdivisions, ...partitions].map((partition, id) => ({id, ...partition}));
  }
  const partitions = Array.from({length: Math.min(jobs, choices.length)},
    (_, id) => ({id, path, choices: []}));
  choices.forEach((item, index) => partitions[index % partitions.length].choices.push(item));
  return partitions;
}

export function exactMountPartitionRestrictions(partition) {
  if (!partition || partition.path === null) return [];
  const rows = [[partition.path, partition.choices]];
  if (partition.secondary_path !== undefined) rows.push([partition.secondary_path, partition.secondary_choices]);
  if (partition.tertiary_path !== undefined) rows.push([partition.tertiary_path, partition.tertiary_choices]);
  if (partition.extra_dimensions !== undefined) rows.push(...partition.extra_dimensions);
  return rows;
}

export function withExactPartitionChoices(partition, path, choices) {
  const dimensions = exactMountPartitionRestrictions(partition);
  const existing = dimensions.findIndex(([slot]) => slot === path);
  const index = existing < 0 ? dimensions.length : existing;
  if (index === 0) return {...partition, path, choices};
  if (index === 1) return {...partition, secondary_path:path, secondary_choices:choices};
  if (index === 2) return {...partition, tertiary_path:path, tertiary_choices:choices};
  const extra_dimensions = [...(partition.extra_dimensions ?? [])];
  extra_dimensions[index - 3] = [path, choices];
  return {...partition, extra_dimensions};
}

// The piece of `parent` that a walk split hands away (tools/mount_search.mjs
// `split`): the walk prefix pinned to its current choices and, at the split
// path, the owner's untried walk choices (`rest`). The owner's walk domain is
// the parent's choices less its proven shard reductions, plus the empty choice,
// which is infeasible where the parent requires an item; so `rest` is kept
// only where it lies in the parent. Returns null when nothing is left.
export function splitExactPartition(compiled, restrictions, parent, {prefix, path, rest}, serial) {
  const base = parent ?? {id: 0, path: null, choices: []};
  const dimensions = exactMountPartitionRestrictions(base);
  const domain = slot => dimensions.find(([other]) => other === slot)?.[1] ?? exactMountChoices(compiled, restrictions, slot);
  let piece = base;
  for (const [slot, item] of prefix) {
    if (slot === path || !domain(slot).includes(item)) throw Error('Invalid exact ordinary split prefix');
    piece = withExactPartitionChoices(piece, slot, [item]);
  }
  const allowed = domain(path);
  const remaining = rest.filter(item => allowed.includes(item));
  if (!remaining.length) return null;
  return {...withExactPartitionChoices(piece, path, remaining), id: `${base.id}.${serial}`, split_of: base.id};
}

// A split piece lies inside its parent, and pieces split from one parent are
// pairwise disjoint (some shared path has disjoint choices).
export function validateExactPartitionSplits(compiled, restrictions, root, pieces) {
  const byId = new Map([[root.id, root], ...pieces.map(piece => [piece.id, piece])]);
  if (byId.size !== pieces.length + 1) throw Error('Duplicate exact ordinary split piece');
  const dimensions = new Map([...byId].map(([id, part]) => [id, new Map(exactMountPartitionRestrictions(part))]));
  const domain = (id, slot) => dimensions.get(id).get(slot) ?? exactMountChoices(compiled, restrictions, slot);
  for (const piece of pieces) {
    const parent = byId.get(piece.split_of);
    if (!parent || parent === piece) throw Error('Exact ordinary split piece without a parent');
    for (const [slot, items] of dimensions.get(piece.id)) {
      const allowed = domain(parent.id, slot);
      if (!items.length || new Set(items).size !== items.length || items.some(item => !allowed.includes(item))) {
        throw Error('Exact ordinary split piece outside its parent');
      }
    }
  }
  for (let a = 0; a < pieces.length; a++) for (let b = a + 1; b < pieces.length; b++) {
    if (pieces[a].split_of !== pieces[b].split_of) continue;
    const left = dimensions.get(pieces[a].id), right = dimensions.get(pieces[b].id);
    if (![...left].some(([slot, items]) => right.has(slot) && !items.some(item => right.get(slot).includes(item)))) {
      throw Error('Overlapping exact ordinary split pieces');
    }
  }
}

export function partitionExactIdentities(domains, rules, jobs, preferredPath) {
  let leaves = [{partition:{id:0,path:null,choices:[]}, weight:1}];
  const domain = (partition, path) => exactMountPartitionRestrictions(partition)
    .find(([slot]) => slot === path)?.[1] ?? domains.get(path);
  const split = (leaf, path, groups, size) => groups.map(choices => ({
    partition:withExactPartitionChoices(leaf.partition,path,choices), weight:leaf.weight*choices.length/size,
  }));
  for (const [path, items] of rules) {
    if (leaves.length >= jobs) break;
    let capacity = jobs - leaves.length;
    leaves = leaves.flatMap(leaf => {
      const choices = domain(leaf.partition,path);
      if (!capacity || choices.length < 2) return [leaf];
      const separated = choices.filter(item => items.has(item)).slice(0,Math.min(capacity,choices.length-1));
      if (!separated.length) return [leaf];
      const other = choices.filter(item => !separated.includes(item));
      capacity -= separated.length;
      return split(leaf,path,[...separated.map(item=>[item]),other],choices.length);
    });
  }
  if (leaves.length === 1) return null;

  const roots = [...domains].filter(([path]) => !path.includes('/')).sort(([a,av],[b,bv]) =>
    Number(b===preferredPath)-Number(a===preferredPath) || bv.length-av.length || a.localeCompare(b));
  // Subdivide the largest remaining domains first without crossing identity boundaries.
  while (leaves.length < jobs) {
    let target, path, choices;
    for (const leaf of leaves) {
      if (target && leaf.weight <= target.weight) continue;
      const slot = roots.find(([slot]) => domain(leaf.partition,slot).length > 1)?.[0];
      if (!slot) continue;
      target = leaf;path = slot;choices = domain(leaf.partition,slot);
    }
    if (!target) break;
    const two = [choices.filter((_,i)=>i%2===0),choices.filter((_,i)=>i%2===1)];
    leaves.splice(leaves.indexOf(target),1,...split(target,path,two,choices.length));
  }
  return leaves.map(({partition},id)=>({...partition,id}));
}

export function exactMountChoices(compiled, restrictions, path) {
  return [null, ...[...compiled.players.values()]
    .filter(player => player.path === path && typeof player.value === 'string' && restrictions.get(player.value) !== 0)
    .map(player => player.item).sort()];
}

export function excludeRootOccupancyConflicts(pack, compiled, restrictions, partition) {
  const root = compiled.groups.find(group => group.path === '' && group.host === pack.weaponId);
  if (!root) return restrictions;
  const slots = new Map(root.slots.map(({path, socket}) => [path, String(socket.socketId)]));
  const required = exactMountPartitionRestrictions(partition)
    .filter(([path, items]) => slots.has(path) && !items.includes(null));
  if (!required.length) return restrictions;
  const occupies = (item, socket) => pack.assembly.extraOccupancy?.[item]?.occupiedSocketIds
    ?.some(id => String(id) === socket);
  const allowed = new Map(restrictions);
  for (const {path, item, value} of compiled.players.values()) {
    if (!slots.has(path) || typeof value !== 'string' || allowed.has(value)) continue;
    if (required.some(([other, items]) => other !== path && (occupies(item, slots.get(other)) ||
        items.every(requiredItem => occupies(requiredItem, slots.get(path)))))) allowed.set(value, 0);
  }
  return allowed;
}

// Attachments that change the choices outside their own subtree: they occupy another socket, add or
// remove slots elsewhere, or change which items an existing slot accepts (an AN-94 barrel adds foregrips).
// Slots an item adds under itself (patches, grip mounts, stock pads, a riser's raised optic and tactical
// slots, scope covers) are flattened into that item's own choices: they travel with the item in every
// partition and are not a reason to split first.
export function exactComboChoices(pack, compiled, restrictions, resolve, fixedPaths = new Set()) {
  const options = slot => new Set(slot.options.map(option => typeof option === 'string' ? option : option.itemId));
  const defaultSlots = resolve([]).slots.filter(slot => slot.options.length);
  const defaultOptions = new Map(defaultSlots.map(slot => [slot.slotPath, options(slot)]));
  const candidates = new Map();
  for (const {path, item, value, cost} of compiled.players.values()) {
    if (path.includes('/') || fixedPaths.has(path) || typeof value !== 'string' || restrictions.get(value) === 0 ||
        cost > compiled.budget) continue;
    const occupies = pack.assembly.extraOccupancy?.[item]?.occupiedSocketIds?.length;
    const build = resolve([{slotPath: path, itemId: item}]);
    if (!build.config.some(row => row.slotPath === path && row.itemId === item)) continue;
    const own = slotPath => slotPath === path || slotPath.startsWith(path + '/');
    const visible = new Set(build.slots.map(slot => slot.slotPath));
    const removed = defaultSlots.filter(({slotPath}) => !own(slotPath) && !visible.has(slotPath));
    let added = 0, changed = 0;
    for (const slot of build.slots) {
      if (!slot.options.length || own(slot.slotPath)) continue;
      const before = defaultOptions.get(slot.slotPath);
      if (!before) { added += slot.options.length; continue; }
      const after = options(slot);
      for (const option of after) if (!before.has(option)) changed++;
      for (const option of before) if (!after.has(option)) changed++;
    }
    if (!occupies && !removed.length && !added && !changed) continue;
    const group = candidates.get(path) ?? {items: [], affected: 0};
    group.items.push(item);
    group.affected = Math.max(group.affected, occupies ?? 0,
      removed.reduce((sum, slot) => sum + slot.options.length, 0), added, changed);
    candidates.set(path, group);
  }
  const order = [...candidates.keys()].sort((a, b) =>
    candidates.get(b).affected - candidates.get(a).affected || a.localeCompare(b));
  return order.map(path=>[path,new Set(candidates.get(path).items)]);
}

export function validateExactMountPartitions(compiled, restrictions, partitions) {
  const ids = new Set(partitions.map(part => part.id));
  if (partitions.length === 1 && partitions[0].path === null && partitions[0].choices.length === 0 &&
      partitions[0].secondary_path === undefined && partitions[0].tertiary_path === undefined &&
      partitions[0].extra_dimensions === undefined) return;
  if (!partitions.length || ids.size !== partitions.length || partitions.some(part => !part.path ||
      part.tertiary_path !== undefined && part.secondary_path === undefined)) {
    throw Error('Expected disjoint exact ordinary partitions');
  }

  const domains = new Map();
  function cover(rows, depth, ancestors) {
    const path = rows[0][depth]?.[0];
    if (path === undefined) return rows.length === 1;
    if (typeof path !== 'string' || !path || ancestors.includes(path)) return false;
    if (!domains.has(path)) domains.set(path, exactMountChoices(compiled, restrictions, path));
    const available = domains.get(path);
    if (rows.some(row => {
      const [current, items] = row[depth] ?? [];
      return current !== path || !Array.isArray(items) || !items.length ||
        new Set(items).size !== items.length || items.some(item => !available.includes(item));
    })) return false;
    return available.every(item => {
      const children = rows.filter(row => row[depth][1].includes(item));
      return children.length && cover(children, depth + 1, [...ancestors, path]);
    });
  }
  if (!cover(partitions.map(exactMountPartitionRestrictions), 0, [])) {
    throw Error('Incomplete exact ordinary subdivision coverage');
  }
}

function restrictPath(compiled, restrictions, path, items) {
  const choices = new Set(items);
  const variables = [...compiled.players.values()].filter(player =>
    player.path === path && typeof player.value === 'string');
  const allowed = variables.filter(({item, value}) => choices.has(item) && restrictions.get(value) !== 0);
  if (!choices.size || choices.size !== allowed.length + Number(choices.has(null))) {
    throw Error('Invalid exact ordinary partition');
  }
  const result = new Map(restrictions);
  for (const {item, value} of variables) if (!choices.has(item)) result.set(value, 0);
  if (!choices.has(null)) {
    // Without this constraint, every partition would include the null branch.
    compiled.model.constrain(compiled.model.add(...allowed.map(({value}) => value)), '>=', 1, 'exact_partition');
  }
  return result;
}

export function restrictExactMountPartition(compiled, restrictions, partition) {
  return exactMountPartitionRestrictions(partition).reduce(
    (allowed, [path, items]) => restrictPath(compiled, allowed, path, items), restrictions);
}

export function exactMountPartitionContains(partition, config) {
  return exactMountPartitionRestrictions(partition).every(([path, items]) =>
    items.includes(config.find(row => row.slotPath === path)?.itemId ?? null));
}
