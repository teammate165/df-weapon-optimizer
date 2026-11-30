// Each explicit mount path has at most one selected item. A missing explicit
// item (including a bundled/default mount at that path) is its own choice.
export function partitionExactMounts(compiled, restrictions, workers, preferredPath, jobs = workers) {
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16) throw Error('Invalid worker count');
  if (!Number.isSafeInteger(jobs) || jobs < workers || jobs > 128) throw Error('Invalid partition count');
  const paths = new Map();
  for (const {path, item, value} of compiled.players.values()) {
    if (path.includes('/') || typeof value !== 'string' || restrictions.get(value) === 0) continue;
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
  return rows;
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

export function splitExactComboPartition(pack, compiled, restrictions, partitions, resolve) {
  const defaultSlots = resolve([]).slots.filter(slot => slot.options.length);
  const candidates = new Map();
  for (const {path, item, value, cost} of compiled.players.values()) {
    if (path.includes('/') || typeof value !== 'string' || restrictions.get(value) === 0 ||
        cost > compiled.budget) continue;
    const occupies = pack.assembly.extraOccupancy?.[item]?.occupiedSocketIds?.length;
    const build = resolve([{slotPath: path, itemId: item}]);
    if (!build.config.some(row => row.slotPath === path && row.itemId === item)) continue;
    const visible = new Set(build.slots.map(slot => slot.slotPath));
    const removed = defaultSlots.filter(({slotPath}) =>
      slotPath !== path && !slotPath.startsWith(path + '/') && !visible.has(slotPath));
    if (!occupies && !removed.length) continue;
    const group = candidates.get(path) ?? {items: [], affected: 0};
    group.items.push(item);
    group.affected = Math.max(group.affected, occupies ?? 0, removed.reduce((sum, slot) => sum + slot.options.length, 0));
    candidates.set(path, group);
  }
  const order = [...candidates.keys()].sort((a, b) =>
    candidates.get(b).affected - candidates.get(a).affected || a.localeCompare(b));
  for (const path of order) {
    const combos = candidates.get(path)?.items;
    for (const parent of partitions) {
      const dimensions = exactMountPartitionRestrictions(parent);
      if (!dimensions.length || dimensions.some(([slot]) => slot === path)) continue;
      const available = exactMountChoices(compiled, restrictions, path);
      const compatible = new Set(exactMountChoices(compiled,
        excludeRootOccupancyConflicts(pack, compiled, restrictions, parent), path));
      const selected = available.filter(item => combos.includes(item) && compatible.has(item));
      if (!selected.length) continue;
      const other = available.filter(item => !selected.includes(item));
      const dimension = dimensions.length === 1 ? 'secondary' : 'tertiary';
      const nextId = Math.max(...partitions.map(row => row.id)) + 1;
      return partitions.flatMap(row => row !== parent ? [row] : [
        {...row, [dimension + '_path']: path, [dimension + '_choices']: selected},
        {...row, id: nextId, [dimension + '_path']: path, [dimension + '_choices']: other},
      ]);
    }
  }
  return partitions;
}

export function validateExactMountPartitions(compiled, restrictions, partitions) {
  const ids = new Set(partitions.map(part => part.id));
  if (partitions.length === 1 && partitions[0].path === null && partitions[0].choices.length === 0 &&
      partitions[0].secondary_path === undefined && partitions[0].tertiary_path === undefined) return;
  if (!partitions.length || ids.size !== partitions.length || partitions.some(part => !part.path ||
      part.tertiary_path !== undefined && part.secondary_path === undefined)) {
    throw Error('Expected disjoint exact ordinary partitions');
  }

  const domains = new Map();
  function cover(rows, depth, ancestors) {
    const path = rows[0][depth]?.[0];
    if (path === undefined) return rows.length === 1;
    if (typeof path !== 'string' || !path || path.includes('/') || ancestors.includes(path)) return false;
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
