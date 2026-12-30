// Presets own objective semantics; the search owns mounting, tuning and costs.
import {detailedStats} from '../detailed-stats.mjs?v=cecb91cc788e6152';
import {presets} from './optimizer_presets.mjs?v=cecb91cc788e6152';
import {validateObjective} from './custom_objective.mjs?v=cecb91cc788e6152';
export const statIds = {control:'3', handling:'5', stability:'6', accuracy:'4'};
/** Validate a request's constraints. `custom: true` (the Rust front door only) admits the Custom preset; every
 * other engine refuses it. */
export function policy(request, {custom = false} = {}) {
  const forbidden = request.forbidden_item_ids ?? [];
  if (!Array.isArray(forbidden) || forbidden.some(id => typeof id !== 'string' || !id)) {
    throw Error('forbidden_item_ids must contain attachment IDs');
  }
  if (![undefined, true, false].includes(request.suppressed)) throw Error('suppressed must be true or false');
  const {one_of: oneOf} = request;
  if (oneOf !== undefined && !(Array.isArray(oneOf) && oneOf.length && oneOf.every(id => typeof id === 'string' && id))) {
    throw Error('one_of must be a non-empty list of attachment IDs');
  }
  const forbiddenItems = new Set(forbidden);
  const conflict = request.fixed?.find?.(row => !row?.keepDefault && forbiddenItems.has(row?.itemId));
  if (conflict) throw Error(`Attachment ${conflict.itemId} is both locked and forbidden`);
  const preset=request.preset??'recoil';
  if(preset==='custom'){
    if(!custom)throw Error('Custom objectives need an exact search (WASM or Rust (local))');
    validateObjective(request.objective);
  }else if(preset==='agility')throw Error('Highest Agility was removed (2026-12-21); use Custom');
  else if(!Object.hasOwn(presets,preset))throw Error('Unknown optimizer preset');
  const minimums=request.minimum_stats??{};
  if(!minimums || Array.isArray(minimums) || typeof minimums!=='object' || Object.entries(minimums).some(([k,v])=>!Object.hasOwn(statIds,k)||!Number.isFinite(v)||v<0))throw Error('minimum_stats accepts nonnegative control, handling, stability and accuracy only');
  const detailedLimits=request.stat_limits===undefined?{}:request.stat_limits;
  if(!detailedLimits || typeof detailedLimits!=='object' || Array.isArray(detailedLimits) ||
    Object.entries(detailedLimits).some(([id,value])=>!Object.hasOwn(detailedStats,id)||!Number.isFinite(value)||value<0)){
    throw Error('stat_limits requires known detailed stats and finite nonnegative values');
  }
  if(Object.keys(detailedLimits).length && request.search_method!==undefined &&
    !['coordinate_passes','exact_ordinary','exact_ordinary_staged'].includes(request.search_method)){
    throw Error('Sub stat limits require Exact ordinary or Coordinate passes');
  }
  const automatic=request.effectiveness_targets===undefined;
  const targets=request.effectiveness_targets??[50,60,70,80,90];
  if(!Array.isArray(targets)||targets.length>8||targets.some(v=>!Number.isFinite(v)||v<=0||v>100))throw Error('effectiveness_targets must contain up to eight percentages in (0,100]');
  const patternReduction=request.pattern_reduction_percent;
  if(patternReduction!==undefined&&(preset!=='recoil'||!Number.isFinite(patternReduction)||patternReduction<=0||patternReduction>=100))throw Error('pattern_reduction_percent requires Lowest Recoil and a percentage between 0 and 100');
  return {preset,minimums,detailedLimits,patternReduction,automatic,forbiddenItems,suppressed:request.suppressed===true,oneOf,targets:[...new Set(targets)].sort((a,b)=>a-b)};
}
export const shortfall=(stats,minimums)=>Object.entries(minimums).reduce((sum,[key,min])=>sum+Math.max(0,min-stats[key]),0);
export function createPatternConstraint(preset, resolve, request, reductionPercent) {
  if (reductionPercent === undefined) return null;
  const raw = preset.raw(resolve(request.config ?? []), request.tunes ?? {});
  const reference = raw.pattern;
  return {reference, maximum: reference * (1 - reductionPercent / 100),
    reduction_percent: reductionPercent, pattern_model: raw.pattern_model};
}
// Floating-point equality only: no gameplay trade-off tolerance.
export function compareObjectives(a,b) {
  const av=a.objectives??[a.score],bv=b.objectives??[b.score];
  for(let i=0;i<av.length;i++){
    const delta=av[i]-bv[i];
    if(Math.abs(delta)>1e-12*Math.max(1,Math.abs(av[i]),Math.abs(bv[i])))return Math.sign(delta);
  }
  return 0;
}
export function comparator(minimums, targetScore=null, patternCap=null) {
  const violation=c=>shortfall(c.stats,minimums)+(targetScore===null?0:Math.max(0,c.score-targetScore));
  return (a,b)=>{
    if(patternCap!==null){
      const ap=Math.max(0,a.components.pattern-patternCap),bp=Math.max(0,b.components.pattern-patternCap);
      if(ap!==bp)return ap<bp;
    }
    const ad=a.detailedViolation??0,bd=b.detailedViolation??0;
    if(ad!==bd)return ad<bd;
    const av=violation(a),bv=violation(b);
    if(Math.abs(av-bv)>1e-8)return av<bv;
    if(targetScore!==null && av<1e-8 && a.cost!==b.cost)return a.cost<b.cost;
    const order=compareObjectives(a,b);
    return order<0 || (order===0 && (a.cost??0)<(b.cost??0));
  };
}

export function candidateConstraints(settings, patternConstraint) {
  const {minimums, detailedLimits} = settings;
  const patternCap = patternConstraint?.maximum ?? null;
  // A build without a required part (suppressed, one_of) counts as a violation too (pass_optimizer.mjs).
  const hasDetailedLimits = Object.keys(detailedLimits).length > 0 || settings.suppressed || Boolean(settings.oneOf);
  return {
    patternCap,
    eligible: row => (!hasDetailedLimits || row.detailedViolation === 0) &&
      shortfall(row.stats, minimums) <= 1e-8 &&
      (patternCap === null || row.components.pattern <= patternCap),
    better: (targetScore = null) => comparator(minimums, targetScore, patternCap),
  };
}
