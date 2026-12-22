// Custom priority-list objectives (docs/superpowers/specs/2026-12-12-priority-objective-design.md): validation and the
// engine's keys, exactly as the Rust solver computes them (solver/rust/src/objective.rs), so the front
// door can replay every row bit for bit. Browser-safe: no Node APIs.
import {detailedStats, familyConflict} from '../detailed-stats.mjs?v=a3d41348c622ea92';
import {detailedStatValues, ignoredStatIds} from './detailed_stat_values.mjs?v=a3d41348c622ea92';
import {presets} from './optimizer_presets.mjs?v=a3d41348c622ea92';

export const MAX_OBJECTIVE_TERMS = 8;
// optimizer_policy.mjs statIds (not imported: policy imports this module).
const MAIN = {control: '3', handling: '5', stability: '6', accuracy: '4'};
// Lowest Recoil's loss at the default weights (tools/perceived_recoil.mjs; stock 100), lower only (2026-12-21).
export const PERCEIVED_RECOIL = 'perceivedRecoil';

/** Throw the solver's refusal for a malformed list or a stat this weapon cannot measure. */
export function validateObjective(objective, pack) {
  if (!Array.isArray(objective) || objective.length < 1 || objective.length > MAX_OBJECTIVE_TERMS) {
    throw Error(`objective needs 1 to ${MAX_OBJECTIVE_TERMS} entries`);
  }
  const unavailable = new Set(pack ? ignoredStatIds(pack) : []);
  objective.forEach((term, i) => {
    const stat = term?.stat;
    if (objective.slice(0, i).some(other => other?.stat === stat)) throw Error(`objective lists ${stat} twice`);
    if (term?.direction !== 'lower' && term?.direction !== 'higher') {
      throw Error(`objective direction must be lower or higher, not ${term?.direction}`);
    }
    if (stat === PERCEIVED_RECOIL) {
      if (term.direction !== 'lower') throw Error(`${PERCEIVED_RECOIL} can only be lowered`);
      return;
    }
    if (!Object.hasOwn(MAIN, stat) && !Object.hasOwn(detailedStats, stat)) {
      throw Error(`objective stat ${stat} is neither a main stat nor a registered detailed stat`);
    }
    if (unavailable.has(stat)) throw Error(`objective stat ${stat} cannot be measured on this weapon`);
  });
  const conflict = familyConflict(objective);
  if (conflict) throw Error(`objective ${conflict}`);
}

/** Each entry's raw value on a build: main stats as floors read them, detailed stats as limits do. */
export function objectiveValues(objective, pack, mode, build, tunes, modules) {
  let mains;
  const detailedIds = objective.map(t => t.stat).filter(stat => !Object.hasOwn(MAIN, stat) && stat !== PERCEIVED_RECOIL);
  const detailed = detailedIds.length ? detailedStatValues(pack, mode, build, tunes ?? {}, modules, undefined, detailedIds) : {};
  return objective.map(({stat}) => {
    if (stat === PERCEIVED_RECOIL) {
      const scorer = perceivedScorer(pack, mode, modules);
      return scorer.score(scorer.raw(build, tunes ?? {}));
    }
    if (!Object.hasOwn(MAIN, stat)) return detailed[stat];
    mains ??= modules.kernel.u(pack, build, {mode, tacticalEffective: true, tunes: tunes ?? {}}).numeric.mainAttr;
    return mains[MAIN[stat]];
  });
}

const perceivedScorers = new WeakMap();
// Lowest Recoil at the default weights, once per pack and mode.
function perceivedScorer(pack, mode, {kernel, curves, calculate}) {
  if (!perceivedScorers.has(pack)) perceivedScorers.set(pack, new Map());
  const byMode = perceivedScorers.get(pack);
  if (!byMode.has(mode)) byMode.set(mode, presets.recoil.create({pack, request: {mode}, kernel, curves, calculate, mode,
    resolve: config => curves.o(pack, config, mode)}));
  return byMode.get(mode);
}

/** Priority 1's raw value on the stock build (no attachments, no tunes), as the solver scales against. */
export function objectiveStock(objective, pack, mode, modules) {
  return objectiveValues(objective.slice(0, 1), pack, mode, modules.curves.o(pack, [], mode), {}, modules)[0];
}

const scaled = stock => Number.isFinite(stock) && stock > 0;

/** The engine's (loss, tail) from raw values: loss 100·v/stock (higher: 200 − 100·v/stock), or the raw key when the
 * stock value is not positive; tail the raw key of every entry. Null when an entry is not finite. */
export function objectiveKeys(objective, values, stock) {
  if (!values.every(Number.isFinite)) return null;
  const key = (term, v) => term.direction === 'higher' ? -v : v;
  const tail = objective.map((term, i) => key(term, values[i]));
  const higher = objective[0].direction === 'higher';
  const r = scaled(stock) ? 100 * values[0] / stock : null;
  const loss = r === null ? tail[0] : higher ? 200 - r : r;
  return {loss, tail};
}

/** Min and Balanced's score (percent improvement of priority 1 over stock), or null when only Max is searched. */
export function objectiveScore(loss, stock) {
  return scaled(stock) ? 100 - loss : null;
}
