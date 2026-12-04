const identityOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Canonical, locale-independent build keys: sorted slot=item identities, then
// tuning positions with sorted slot and control keys (empty slots omitted).
export function ordinaryConfigKey(config) {
  return JSON.stringify(config.map(row => [row.slotPath, row.itemId])
    .sort((a, b) => identityOrder(a[0], b[0]) || identityOrder(a[1], b[1])));
}

export function ordinaryTunesKey(tunes = {}) {
  return JSON.stringify(Object.keys(tunes).sort(identityOrder)
    .filter(path => Object.keys(tunes[path] ?? {}).length)
    .map(path => [path, Object.keys(tunes[path]).sort(identityOrder).map(id => [id, tunes[path][id]])]));
}

// Score order only: loss, then handling, then price.
export function compareOrdinaryScores(a, b) {
  if (a.loss !== b.loss) return a.loss < b.loss ? -1 : 1;
  if (a.handling !== b.handling) return a.handling < b.handling ? -1 : 1;
  return identityOrder(a.cost ?? 0, b.cost ?? 0);
}

const rowKeys = new WeakMap();
function rowKey(row) {
  let key = rowKeys.get(row);
  if (!key) rowKeys.set(row, key = [ordinaryConfigKey(row.config), ordinaryTunesKey(row.tunes)]);
  return key;
}

// The one total order for ordinary witnesses. Exact score ties go to a build
// from the full search over a seed or replayed start (`seed`), then to the
// smaller canonical configuration, then to the smaller canonical tuning. The
// reported build therefore does not depend on shard arrival order or timing
// (docs/optimization/pruning_proofs.md#exact-ties).
export function compareOrdinaryRows(a, b) {
  const order = compareOrdinaryScores(a, b);
  if (order || a === b) return order;
  if (Boolean(a.seed) !== Boolean(b.seed)) return a.seed ? 1 : -1;
  const [configA, tunesA] = rowKey(a), [configB, tunesB] = rowKey(b);
  return identityOrder(configA, configB) || identityOrder(tunesA, tunesB);
}

const stronger = (a, b) => compareOrdinaryRows(a, b) < 0;

// Compute the floating-point merit in the same order as the ordinary archive.
export function ordinaryBalancedMerit(maximum, minimum) {
  const slope = (maximum.score - minimum.score) / (maximum.cost - minimum.cost);
  return (score, cost) => score - minimum.score - slope * (cost - minimum.cost);
}

export function createExactOrdinaryPhase(phase, budget, globalMaximumLoss, sharedIncumbents) {
  const {kind, maximum, minimum} = phase;
  let incumbent = phase.incumbent;
  const merit = kind === 'balanced' ? ordinaryBalancedMerit(maximum, minimum) : null;
  let incumbentMerit = merit && incumbent ? merit(incumbent.score, incumbent.cost) : -Infinity;
  const threshold = kind === 'minimum' ? 0.6 * maximum.score : minimum?.score;
  const minimumPrice = () => Math.min(incumbent?.cost ?? budget, sharedIncumbents?.lossAt(null) ?? Infinity);
  const balancedCutoff = () => Math.max(incumbentMerit, sharedIncumbents?.bestMerit() ?? -Infinity);
  const eligibleCost = cost => kind === 'minimum' ? cost <= minimumPrice()
    : kind === 'balanced' ? cost > minimum.cost && cost < maximum.cost : true;
  const eligibleScore = score => kind === 'minimum' ? score >= threshold
    : kind === 'balanced' ? score > threshold : true;
  const prefer = (row, best) => {
    if (!best) return true;
    if (kind === 'minimum' && row.cost !== best.cost) return row.cost < best.cost;
    if (merit) {
      const value = merit(row.score, row.cost), previous = merit(best.score, best.cost);
      if (value !== previous) return value > previous;
    }
    return stronger(row, best);
  };
  const cut = (lower, cost) => {
    if (kind === 'maximum') return lower > Math.min(incumbent?.loss ?? Infinity, globalMaximumLoss());
    const upper = 100 - lower;
    if (!eligibleScore(upper)) return true;
    if (kind === 'minimum') return Boolean(incumbent && cost === incumbent.cost && lower > incumbent.loss);
    return cost !== undefined && merit(upper, cost) < balancedCutoff();
  };
  const eligibleSuffix = branch => {
    for (const suffix of branch.suffixCosts) {
      const cost = branch.selectedCost + suffix;
      if (cost > budget) break;
      if (eligibleCost(cost)) return cost;
    }
    return undefined;
  };
  let priceCeilingCutoff, priceCeilingValue;
  const integerBalancedPrices = kind === 'balanced' && Number.isSafeInteger(maximum.cost) && Number.isSafeInteger(minimum.cost);
  const scorePriceCache = new Map();
  function priceAtScore(score, cutoff, high) {
    let low = minimum.cost;
    // Merit decreases with price. Keep equal merit for the tie breakers.
    while (low < high) {
      const middle = low + Math.ceil((high - low) / 2);
      if (merit(score, middle) >= cutoff) low = middle;
      else high = middle - 1;
    }
    return low;
  }
  function balancedPriceCeiling() {
    const cutoff = balancedCutoff();
    if (priceCeilingValue !== undefined && priceCeilingCutoff === cutoff) return priceCeilingValue;
    priceCeilingCutoff = cutoff;
    const high = maximum.cost - 1;
    priceCeilingValue = Number.isFinite(cutoff) ? priceAtScore(maximum.score, cutoff, high) : high;
    scorePriceCache.clear();
    return priceCeilingValue;
  }
  function balancedPriceAtLoss(lower) {
    const ceiling = balancedPriceCeiling();
    const cutoff = priceCeilingCutoff;
    const score = 100 - lower;
    if (!Number.isFinite(cutoff) || !Number.isFinite(score) || score >= maximum.score) return ceiling;
    if (scorePriceCache.has(score)) return scorePriceCache.get(score);
    const price = priceAtScore(score, cutoff, ceiling);
    if (scorePriceCache.size >= 2048) scorePriceCache.clear();
    scorePriceCache.set(score, price);
    return price;
  }
  return {
    best: () => incumbent,
    priceBudget: kind === 'maximum' ? undefined : kind === 'balanced' ? Math.min(budget, maximum.cost) : budget,
    priceCeiling: kind === 'minimum' ? minimumPrice :
      integerBalancedPrices ? balancedPriceCeiling : undefined,
    priceAtLoss: integerBalancedPrices ? balancedPriceAtLoss : undefined,
    eligibleCost,
    eligibleScore,
    costCut: branch => {
      if (!branch.suffixCosts) return false;
      const cost = eligibleSuffix(branch);
      return cost === undefined || (kind === 'balanced' &&
        merit(maximum.score, cost) < balancedCutoff());
    },
    layoutCut: cut,
    mountCut: (lower, branch) => {
      // The cheapest eligible completion maximizes the upper bound on merit.
      // For Minimum, a cheaper completion prevents a same-price loss cut.
      const cost = branch.suffixCosts ? eligibleSuffix(branch)
        : kind === 'balanced' && branch.minimumCompletionCost !== undefined
          ? Math.max(minimum.cost + 1, branch.minimumCompletionCost) : undefined;
      return cut(lower, cost);
    },
    observe(row) {
      if (!prefer(row, incumbent)) return;
      incumbent = row;
      if (kind === 'minimum') sharedIncumbents?.publish(null, row.cost);
      if (merit) {
        incumbentMerit = merit(row.score, row.cost);
        sharedIncumbents?.publishMerit(incumbentMerit);
      }
    },
  };
}
