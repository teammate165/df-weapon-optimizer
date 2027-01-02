// What a gun can reach, and which settings rule every build out: small questions to the exact solver. No page here.

/** A top as shown: one decimal, never above the true one. */
export const shownTop = value => Math.floor((value + 1e-7) * 10) / 10;
/** A best value as shown: about four digits, rounded to the side that is reachable. `up`: higher is better. */
export function shownBest(value, up) {
  const step = 10 ** Math.min(4, Math.max(1, 3 - Math.floor(Math.log10(Math.abs(value) || 1))));
  return (up ? Math.floor : Math.ceil)(value * step) / step;
}
/** The limit to send for a typed minimum: the shown top means the true one. */
export const asked = (typed, top) => top !== undefined && typed === shownTop(top) ? Math.min(typed, top) : typed;

/** `request` as the question "what is the best `stat` a build can have?" */
export function probe({weights, objective_weights, all_round, quick_build, run_id, ...request}, stat, direction) {
  return {...request, preset: 'custom', objective: [{stat, direction}], max_only: true, search_method: 'exact_ordinary_staged', time_limit_seconds: 10};
}
/** Does this progress already answer the question? With `anyBuild`, whether a build exists is all that is asked. In Warfare, without
 * prices, a search goes on sorting equal builds long after none can be better. */
export const settled = ({gap, incumbent}, anyBuild = false) => gap === 0 || anyBuild && Number.isFinite(incumbent);
/** Only what the solver proved. */
export const answer = ({results: [row], solver}) => ({value: row?.certified || row?.gap === 0 ? row.objective_values[0] : undefined, impossible: Boolean(solver?.infeasible), found: row?.status === 'best_found'});

/** A smallest set of `keys` that cannot hold together, or null when a question was not answered. `impossible(without)`: does no build fit
 * with those left out? True or false when proven, else undefined. */
export async function findClash(keys, impossible) {
  const without = new Set();
  for (const key of keys) {
    without.add(key);
    const proven = await impossible(without);
    if (proven === undefined) return null;
    if (!proven) without.delete(key);
  }
  return keys.filter(key => !without.has(key));
}
