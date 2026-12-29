// Builds that differ from given ones in enough main parts, found without the solver's own rule for it: a plain search that may
// not use the parts of a few families. The caller counts the differences again.
import {MIN_DIFFERENCE} from '../../tools/build_difference.mjs';

/** Per family of `config`: the parts (with their equal copies) that a build must all leave out to differ there. */
export function familyParts(pack, difference, config) {
  const families = new Map();
  for (const {slotPath, itemId} of config) {
    const own = difference.part(slotPath, itemId);
    if (!own) continue;
    const same = Object.keys(pack.parts).filter(id => { const other = difference.part(slotPath, id); return other?.family === own.family && other.label === own.label; });
    families.set(own.family, [...families.get(own.family) ?? [], ...same]);
  }
  return families;
}

/** Every way to leave out MIN_DIFFERENCE families of `config`: lists of parts to ban. */
export function apartBans(pack, difference, config) {
  const parts = [...familyParts(pack, difference, config).values()];
  const pick = (from, n) => n ? from.flatMap((x, i) => pick(from.slice(i + 1), n - 1).map(rest => [...x, ...rest])) : [[]];
  return pick(parts, MIN_DIFFERENCE);
}

/** The parts to ban for a build that differs from `config` where `other` does; null when a ban would hit `other` itself. */
export function bansToward(pack, difference, config, other) {
  const [own, theirs] = [config, other].map(rows => new Map(JSON.parse(difference.signature(rows))));
  const parts = [...familyParts(pack, difference, config)].filter(([family]) => own.get(family) !== theirs.get(family)).flatMap(([, ids]) => ids);
  return other.some(({itemId}) => parts.includes(itemId)) ? null : parts;
}
