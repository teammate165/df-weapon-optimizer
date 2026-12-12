import {exactMountPartitionRestrictions} from './exact_ordinary_partitions.mjs?v=21eb9293a971b3f8';

// Cheaper equivalent rail covers dominate for Maximum and Minimum.
const covers = ['13160000007', '13160000008', '13160000016'];
const unsupportedCover = 'Unsupported cover operation';

function constraintSignature(model, swap = new Map()) {
  const memo = new Map();
  function atom(value) {
    const node = model.booleanNodes.get(value);
    if (!node) return swap.get(value) ?? value;
    if (!memo.has(value)) {
      const args = node.args.map(atom).sort();
      memo.set(value, node.kind + '(' + args.join(',') + ')');
    }
    return memo.get(value);
  }
  const rows = model.constraints
    .filter(row => !/^(?:c|attachment_budget)_/.test(row.name))
    .map(({sense, bound, expression}) => JSON.stringify([sense, bound, expression.constant,
      [...expression.terms].map(([value, coefficient]) => [atom(value), coefficient]).sort()]));
  return JSON.stringify(rows.sort());
}

export function reuseEquivalentCoverSubtrees(input, compiled, modules, restrictions, partition, scorer) {
  const {pack, request} = input;
  const {kernel} = modules;
  const contract = kernel.u.screeningStateContract;
  const result = {pairs: [], excluded_choices: 0};
  const {mode} = request;
  if (covers.filter(id => pack.parts[id]).length < 2 || !['bd', 'sol'].includes(mode) ||
      !Number.isSafeInteger(compiled.budget) ||
      contract?.version !== 1 || contract.evaluate !== kernel.u ||
      scorer.branchScoring?.raw !== scorer.raw ||
      scorer.branchScoring?.objectives !== scorer.objectives ||
      [...compiled.players.values()].some(p => p.value !== 0 &&
        (!Number.isSafeInteger(p.cost) || p.cost < 0)) ||
      compiled.model.variables.size * Math.max(0, ...[...compiled.players.values()]
        .filter(p => p.value !== 0).map(p => p.cost)) > Number.MAX_SAFE_INTEGER) return result;
  const contextIdentityText = JSON.stringify([pack.assembly.coupling, pack.assembly.extraOccupancy,
    pack.combat?.specialFire, request.fixed ?? [], request.config ?? []]);
  if (covers.some(id => contextIdentityText.includes(id) || pack.assembly.socketProviders[id]?.sockets?.length ||
      pack.parts[id]?.tuneIds?.length || pack.parts[id]?.boundAmmoByMode?.[mode] ||
      kernel.l(pack,id,mode))) return result;

  let canonical;
  const program = p => JSON.stringify(compiled.nodes
    .filter(n => n.path === p.path && n.item === p.item)
    .map(n => {
      const mounted = {itemId:p.item, slotPath:p.path, socketId:Number(n.socketId),
        hostItemId:n.host, source:'equipped'};
      const ops = contract.collect(pack, {mounted:[mounted]}, {
        mode, tacticalEffective:true, tunes:{}, includeAmmo:false, ammoItemId:null
      }).operations.filter(o => o.sourceKind === 'part').map(o => {
        if (Object.keys(o).length !== 7 || o.sourceItemId !== p.item ||
            o.operation !== 'StaticAttributeModify' || o.scope !== 'NONE' ||
            !/^(?:WeaponMainAttribute\.MainAttrValues|DisplayAttrValues)\.[2-6]$/.test(o.target) ||
            !['Addend','Mult_A','Mult_C'].includes(o.modifier) || !Number.isFinite(o.value)) {
          throw Error(unsupportedCover);
        }
        return [o.target, o.modifier, Object.is(o.value,-0) ? '-0' : o.value];
      });
      return [n.host, n.socketId, ops];
    }).sort());

  // Every slot offering two or more covers (docs/optimization/pruning_proofs.md, Equivalent cover).
  const coverPaths = [...compiled.players.values()].filter(p => covers.includes(p.item)).map(p => p.path);
  const slots = [...new Set(coverPaths)].filter(path => coverPaths.filter(other => other === path).length > 1).sort();
  const partitionPaths = new Set(exactMountPartitionRestrictions(partition).map(([path]) => path));
  for (const slot of slots) {
    if (partitionPaths.has(slot)) continue;
    const players = covers.map(id => compiled.players.get(slot+'|'+id))
      .filter(p => typeof p?.value === 'string' && !restrictions.has(p.value))
      .sort((a,b) => a.cost-b.cost || a.item.localeCompare(b.item));
    const [best, ...others] = players;
    if (!best) continue;
    for (const other of others) {
      if (other.cost <= best.cost) continue;
      let sameProgram;
      try { sameProgram = program(best) === program(other); }
      catch (error) {
        // An unsupported operation is expected. Count any other exception,
        // which silently skips a reusable cover pair.
        if (error?.message !== unsupportedCover) result.program_errors = (result.program_errors ?? 0) + 1;
        continue;
      }
      if (!sameProgram) continue;
      canonical ??= constraintSignature(compiled.model);
      const sameLegality = canonical === constraintSignature(compiled.model,
        new Map([[best.value,other.value], [other.value,best.value]]));
      if (!sameLegality) continue;
      result.pairs.push({slot, representative:best.item, removed:other.item,
        representativeCost:best.cost, removedCost:other.cost});
      restrictions.set(other.value, 0);
      result.excluded_choices++;
    }
  }
  return result;
}
