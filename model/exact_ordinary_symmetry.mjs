// Patch-slot symmetry for the Exact ordinary mount walk
// (docs/optimization/pruning_proofs.md#interchangeable-patch-slots).
//
// A "pure patch" writes only integer Addends (and zero Mult_A) to the main and
// display attributes 2-6, has no sockets, tunes, ammo, occupancy, coupling or
// special fire, and its native program is the same in every socket that offers
// it. Moving such patches between slots that are definitely available permutes
// commuting operations only, so the native state, price, legality and every
// objective stay identical. Of each permutation class the walk keeps only the
// assignment with the smallest canonical configuration key: a partial
// assignment is rejected as soon as two decided slots hold values in the wrong
// order and swapping them is certainly legal. The kept build is exactly the one
// the canonical tie-break would certify, so certificates do not change.

import {isOptic} from './optimizer_mounts.mjs?v=49a4e1ba19ef1cbc';

const patchTarget = /^(?:WeaponMainAttribute\.MainAttrValues|DisplayAttrValues)\.[2-6]$/;
const safeIdentity = /^[0-9A-Za-z_./-]+$/;
// Model rows that treat every slot and every non-laser, non-ammo item alike.
// A pure patch is never a laser or an ammo binder, so those rows ignore it.
const symmetricRows = new Set(['one_request', 'request_retained', 'one_mount', 'attachment_budget',
  'laser_limit', 'bound_ammo']);
const identityOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// The candidate block shared by the symmetry cut and patch packages
// (tools/exact_ordinary_patch_packages.mjs): pure patch items in rank order with
// their native programs, the candidate slots in path order, and `accepts`, which
// says a value is definitely legal in a slot under the walk's activation.
export function preparePatchBlock({pack, mode, compiled, fixed = [], kernel, scorer, restrictions, paths}) {
  const contract = kernel.u?.screeningStateContract;
  if (contract?.version !== 1 || contract.evaluate !== kernel.u || scorer.solverPlan?.kind !== 'recoil' ||
      scorer.branchScoring?.raw !== scorer.raw || scorer.branchScoring?.objectives !== scorer.objectives) return null;
  // Every Addend any source can write to these targets must be an exact integer,
  // so the native addend sum does not depend on the order of the patch blocks.
  let integerAddends = true;
  (function scan(value) {
    if (!integerAddends || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const row of value) scan(row); return; }
    if (typeof value.target === 'string' && patchTarget.test(value.target) && value.modifier === 'Addend' &&
        !(Number.isSafeInteger(Number(value.value)) && Math.abs(Number(value.value)) <= 2 ** 20)) integerAddends = false;
    for (const child of Object.values(value)) scan(child);
  })(pack);
  if (!integerAddends) return null;

  const sensitive = new Set();
  const collectIds = value => {
    if (Array.isArray(value)) { for (const x of value) collectIds(x); return; }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) { sensitive.add(key); collectIds(child); }
    } else if (['string', 'number'].includes(typeof value)) sensitive.add(String(value));
  };
  collectIds(pack.assembly.coupling); collectIds(pack.assembly.extraOccupancy); collectIds(pack.combat?.specialFire);

  // Same-price sight and magwell groups (choice_groups.mjs `exactPriceRestrictions`)
  // may keep a requested item over a smaller id; leave those items alone.
  const magwells = new Set();
  for (const provider of Object.values(pack.assembly.socketProviders)) for (const socket of provider.sockets ?? []) {
    if (Number(socket.socketId) === 44) for (const id of socket.optionItemIds ?? []) magwells.add(String(id));
  }
  function program(node) {
    const {item} = node;
    const part = pack.parts[item];
    if (!safeIdentity.test(item) || sensitive.has(item) || isOptic(pack, item) || magwells.has(item) || pack.assembly.socketProviders[item]?.sockets?.length ||
        part?.tuneIds?.length || part?.boundAmmoByMode?.[mode] || kernel.l(pack, item, mode)) return null;
    const mounted = {itemId: item, slotPath: node.path, socketId: Number(node.socketId), hostItemId: node.host, source: 'equipped'};
    const rows = [];
    for (const op of contract.collect(pack, {mounted: [mounted]},
      {mode, tacticalEffective: true, tunes: {}, includeAmmo: false, ammoItemId: null}).operations) {
      if (op.sourceKind !== 'part') continue;
      const {operation, target, modifier, value, scope} = op;
      if (Object.keys(op).length !== 7 || op.sourceItemId !== item || operation !== 'StaticAttributeModify' ||
          scope !== 'NONE' || !patchTarget.test(target) ||
          !(modifier === 'Addend' && Number.isSafeInteger(value) || modifier === 'Mult_A' && value === 0)) return null;
      rows.push(JSON.stringify([target, modifier, value]));
    }
    return rows.sort().join(';');
  }

  // Candidate slots: unlocked, no default or forced mounts, no occupancy.
  const slotsByPath = new Map();
  for (const group of compiled.groups) for (const slot of group.slots) {
    if (!slotsByPath.has(slot.path)) slotsByPath.set(slot.path, []);
    slotsByPath.get(slot.path).push({group, slot});
  }
  const excludedPaths = new Set(fixed.map(row => row.slotPath));
  for (const [path, rows] of slotsByPath) {
    if (!safeIdentity.test(path)) excludedPaths.add(path);
    for (const {group, slot} of rows) {
      const socket = String(slot.socket.socketId);
      const occupied = group.slots.some(other => other.nodes.some(n =>
        (pack.assembly.extraOccupancy?.[n.item]?.occupiedSocketIds ?? []).map(String).includes(socket)));
      if (slot.rules.length || occupied || slot.nodes.some(n => !slot.options.includes(n.item))) excludedPaths.add(path);
    }
  }
  // Any other model row that reads a node or choice of a slot pins that slot.
  const names = new Map();
  for (const node of compiled.nodes) {
    for (const key of ['preUser', 'preDefault', 'equipped', 'defaultMounted', 'active']) {
      if (typeof node[key] === 'string') names.set(node[key], node.path);
    }
  }
  for (const player of compiled.players.values()) if (typeof player.value === 'string') names.set(player.value, player.path);
  for (const row of compiled.model.constraints) {
    // LinearModel names rows `<label>_<serial>`; `c` rows define Boolean nodes.
    const label = row.name.replace(/_\d+$/, '');
    if (label === 'c' || symmetricRows.has(label)) continue;
    for (const [variable] of row.expression.terms) if (names.has(variable)) excludedPaths.add(names.get(variable));
  }

  // Items with one native program across every candidate node.
  const itemProgram = new Map();
  for (const node of compiled.nodes) {
    if (excludedPaths.has(node.path) || !slotsByPath.has(node.path)) continue;
    const player = compiled.players.get(node.path + '|' + node.item);
    if (typeof player?.value !== 'string') continue;
    let text;
    try { text = program(node); } catch { text = null; }
    const previous = itemProgram.get(node.item);
    itemProgram.set(node.item, previous === undefined ? text : previous === text ? text : null);
  }
  const items = [...itemProgram].filter(([, text]) => text !== null).map(([item]) => item).sort(identityOrder);
  if (!items.length) return null;
  const rank = new Map(items.map((item, index) => [item, index]));
  const EMPTY = items.length, OTHER = -1;

  const blockPaths = [...slotsByPath.keys()].filter(path => !excludedPaths.has(path) &&
    slotsByPath.get(path).some(({slot}) => slot.options.some(item => rank.has(item) &&
      typeof compiled.players.get(path + '|' + item)?.value === 'string')))
    .sort(identityOrder);
  if (blockPaths.length < 2) return null;
  const walkIndex = new Map(paths.map((path, index) => [path, index]));
  const block = blockPaths.filter(path => walkIndex.has(path)).map(path => {
    // A patch can move here only through a global choice (partition-independent).
    const allowed = items.map(item => {
      const value = compiled.players.get(path + '|' + item)?.value;
      return typeof value === 'string' && restrictions.get(value) !== 0;
    });
    const hosts = slotsByPath.get(path).map(({group, slot}) => ({parent: group.activeParent,
      ranks: items.map(item => slot.options.includes(item))}));
    return {path, walk: walkIndex.get(path), allowed, hosts};
  });
  if (block.length < 2) return null;
  // Definitely legal to place patch `r` at block slot `b` under the partial assignment.
  const accepts = (b, r, activation) => {
    if (r === EMPTY) return true;
    const row = block[b];
    if (!row.allowed[r]) return false;
    for (const host of row.hosts) if (host.ranks[r] && activation(host.parent) === 2) return true;
    return false;
  };
  const programs = items.map(item => itemProgram.get(item));
  return {items, rank, EMPTY, OTHER, block, accepts, programs};
}

export function createPatchSymmetry(options) {
  const prepared = preparePatchBlock(options);
  if (!prepared) return null;
  const {paths} = options;
  const {items, rank, EMPTY, OTHER, block, accepts} = prepared;
  const byPath = new Map(block.map((row, index) => [row.path, index]));
  const values = new Int32Array(block.length);
  const decided = new Uint8Array(block.length);
  const stats = {paths: block.length, items: items.length, cuts: 0, leaf_cuts: 0};

  // Block order is the sorted path order, so a smaller index is an earlier key row.
  const inverted = (p, q, activation) => {
    const a = values[p], b = values[q];
    return a !== OTHER && b !== OTHER && a > b && accepts(p, b, activation) && accepts(q, a, activation);
  };
  function load(depth, config) {
    for (let b = 0; b < block.length; b++) {
      decided[b] = block[b].walk < depth ? 1 : 0;
      values[b] = EMPTY;
    }
    for (const {slotPath, itemId} of config) {
      const b = byPath.get(slotPath);
      if (b !== undefined) values[b] = rank.get(itemId) ?? OTHER;
    }
  }
  // Called after the walk fixes depth `depth` (or at a leaf with depth === paths.length).
  function admit(depth, config, activation) {
    if (depth < paths.length) {
      const q = byPath.get(paths[depth]);
      if (q === undefined) return true;
      load(depth + 1, config);
      for (let p = 0; p < block.length; p++) {
        if (p === q || !decided[p]) continue;
        if (p < q ? inverted(p, q, activation) : inverted(q, p, activation)) { stats.cuts++; return false; }
      }
      return true;
    }
    load(Infinity, config);
    for (let p = 0; p < block.length; p++) for (let q = p + 1; q < block.length; q++) {
      if (inverted(p, q, activation)) { stats.leaf_cuts++; return false; }
    }
    return true;
  }
  return {admit, stats, paths: block.map(row => row.path), items};
}
