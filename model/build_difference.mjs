// How many parts differ between two builds, for Operations' alternates (user rules, 2026-12-22;
// docs/superpowers/specs/2026-12-22-operations-max-alternates-design.md). A part counts in a family, so a stock and
// its cheek pad are one difference and a part moved inside its family is none. Patches, sights, mag assists and
// lasers never count, wherever they are mounted, and a magazine counts only when it changes the capacity.
// Host-neutral: the model exporter hands `part` to the Rust solver, and the replay and Coordinate passes use it.
import {isOptic, riserIds} from './optimizer_mounts.mjs?v=09d098185be0f085';

/** Each alternate differs from every better result in at least this many families. */
export const MIN_DIFFERENCE = 3;

const PATCH_SOCKETS = [30, 32, 33, 34, 35], MAG_ASSIST_SOCKET = 44;
const SIGHT_SOCKETS = [7, 9, 11, 13, 21, 24, 25, 26, 31, 40, 41, 45, 50, 58, 63, 64, 69];
const CHARM_SOCKET = 150;
// Rails hold only lights, lasers and panels (checked over all weapons by tests/build_difference.mjs).
const RAIL_SOCKETS = [14, 15, 16, 17, 18, 19, 20, 70, 71];
const uncounted = new Set([...PATCH_SOCKETS, MAG_ASSIST_SOCKET, ...SIGHT_SOCKETS, ...RAIL_SOCKETS, CHARM_SOCKET]);
const familyOf = new Map(Object.entries({
  grip: [1, 43, 53, 56, 68], stock: [3, 28, 29, 38, 67, 75], barrel: [2, 39, 72], handguard: [4, 27, 37, 46, 65],
  muzzle: [6, 77], foregrip: [8], bipod: [10, 36], magazine: [5, 12, 66],
}).flatMap(([family, sockets]) => sockets.map(socket => [socket, family])));

/** Why Operations shows fewer than two alternates: `found` of them, by a search that `complete`d or not. */
export function alternatesNote(found, complete) {
  return complete
    ? `No ${found ? 'third' : 'other'} build within these limits differs in ${MIN_DIFFERENCE} or more main parts.`
    : `The search ended before it found ${found ? 'a second alternate' : 'an alternate'} that differs in ${MIN_DIFFERENCE} or more main parts.`;
}

/** `costs`: price by item id in this mode (`shop.partCosts` in Detonation, else `prices`). */
export function createDifference({pack, mode, kernel, costs}) {
  // Patches and mag assists also fit other sockets (a panel on a side rail), so they are known by item.
  const accessories = new Set();
  for (const provider of Object.values(pack.assembly.socketProviders)) for (const socket of provider.sockets ?? []) {
    const id = Number(socket.socketId);
    if (id !== MAG_ASSIST_SOCKET && !PATCH_SOCKETS.includes(id)) continue;
    for (const item of socket.optionItemIds ?? []) accessories.add(String(item));
  }
  const clip = pack.weapon.ammunition?.clipCapacity;
  const capacities = new Map();
  const capacity = itemId => {
    if (!capacities.has(itemId)) {
      const state = kernel.u(pack, {mounted: [{slotPath: '\u0000', itemId}]},
        {mode, tacticalEffective: false, tunes: {}, includeAmmo: false, ammoItemId: null});
      capacities.set(itemId, Math.floor(state.value('GMagCapacity', clip)));
    }
    return capacities.get(itemId);
  };

  // Parts with the same effects, tuning, sockets and price are one part under several ids: the smallest id names them.
  const names = new Map(), smallest = new Map();
  const options = {mode, tacticalEffective: true, tunes: {}, includeAmmo: false, ammoItemId: null};
  const contents = itemId => {
    const {tuneIds = [], boundAmmoByMode} = pack.parts[itemId] ?? {};
    const operations = kernel.u.screeningStateContract.collect(pack, {mounted: [{slotPath: '\u0000', itemId}]}, options).operations
      .filter(op => op.sourceKind === 'part').map(op => [op.operation, op.target, op.modifier, op.value, op.scope]);
    const tunes = tuneIds.map(id => JSON.stringify(pack.tunes[id] ?? null).replaceAll(id, ''));
    return JSON.stringify([costs[itemId] ?? null, operations, tunes, boundAmmoByMode?.[mode] ?? null,
      pack.assembly.socketProviders[itemId]?.sockets ?? [], pack.combat?.specialFire?.itemOverrides?.[itemId] ?? null]);
  };
  const nameOf = itemId => {
    if (!names.size) {
      for (const id of Object.keys(pack.parts).sort()) {
        const key = contents(id);
        if (!smallest.has(key)) smallest.set(key, id);
        names.set(id, smallest.get(key));
      }
    }
    return names.get(itemId) ?? itemId;
  };

  /** What a part counts as, or null when it never counts. */
  function part(slotPath, itemId) {
    const socket = Number(String(slotPath).split('/').at(-1));
    if (uncounted.has(socket) || accessories.has(itemId) || riserIds.has(itemId) || isOptic(pack, itemId)
      || kernel.l(pack, itemId, mode)) return null;
    const family = familyOf.get(socket) ?? `socket ${socket}`;
    if (family !== 'magazine') return {family, label: nameOf(itemId)};
    const rounds = capacity(itemId);
    return rounds === clip ? null : {family, label: String(rounds)};
  }

  const values = config => {
    const families = new Map();
    for (const {slotPath, itemId} of config) {
      const counted = part(slotPath, itemId);
      if (counted) families.set(counted.family, [...families.get(counted.family) ?? [], counted.label]);
    }
    return new Map([...families].sort(([a], [b]) => a < b ? -1 : 1).map(([family, labels]) => [family, [...new Set(labels)].sort().join('+')]));
  };
  const signature = config => JSON.stringify([...values(config)]);
  const count = (a, b) => {
    const x = values(a), y = values(b);
    return [...new Set([...x.keys(), ...y.keys()])].filter(family => x.get(family) !== y.get(family)).length;
  };
  return {part, signature, count};
}
