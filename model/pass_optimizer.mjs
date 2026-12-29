import {completeRiserOptics,fixedSlotSeed,isSuppressor,retainsFixedSlots} from './optimizer_mounts.mjs?v=b6ebd50386921642';
import {timedRecoil} from './timed_recoil.mjs?v=b6ebd50386921642';
import {policy,statIds,comparator,candidateConstraints,compareObjectives,createPatternConstraint} from './optimizer_policy.mjs?v=b6ebd50386921642';
import {createDetailedStatEvaluator,ignoredStatLimits} from './detailed_stat_values.mjs?v=b6ebd50386921642';
import {presets} from './optimizer_presets.mjs?v=b6ebd50386921642';
import {alternatesNote,createDifference,MIN_DIFFERENCE} from './build_difference.mjs?v=b6ebd50386921642';
import {selectCategories,cheapestGate} from './optimizer_selection.mjs?v=b6ebd50386921642';

async function loadRuntime(directory) {
  const {pathToFileURL}=await import('node:url');
  const path=await import('node:path');
  const curves=await import(pathToFileURL(path.join(directory,'curves.mjs?v=b6ebd50386921642')));
  const kernel=await import(pathToFileURL(path.join(directory,'kernel.mjs?v=b6ebd50386921642')));
  const {t:calculate}=await import(pathToFileURL(path.join(directory,'attributes.mjs?v=b6ebd50386921642')));
  return {curves,kernel,calculate};
}

// Coordinate search from e84a28b, using the current resolver, preset and constraints.
export async function generatePasses(input, runtime) {
  const started=performance.now();
  const {curves,kernel,calculate} = typeof runtime === 'object' ? runtime : await loadRuntime(runtime);
  const {request:r, pack, shop, prices} = input;
  const mode = r.mode;
  const settings=policy(r);
  // One test per rule that a build must mount one of some parts.
  const required=[settings.suppressed&&(id=>isSuppressor(pack,id,mode)),settings.oneOf&&(id=>settings.oneOf.includes(id))].filter(Boolean);
  const fixed = r.fixed ?? [];
  if (!Array.isArray(fixed) || fixed.some(f=>typeof f?.slotPath!=='string'||typeof f.itemId!=='string')) throw Error('fixed must contain string slotPath/itemId pairs');
  if (!['sol','bd','mp'].includes(mode)) throw Error('Unknown mode');
  if (new Set(fixed.map(x=>x.slotPath)).size !== fixed.length) throw Error('Duplicate fixed slot');
  const buildCache=new Map();
  // JSON of each resolved build's config and sorted mounted pairs, keyed by
  // the array or build object. Nothing mutates a resolved build's config or
  // mounted arrays, so each string equals a fresh JSON.stringify of its key.
  const configJson=new WeakMap(),mountedJson=new WeakMap();
  const resolve=config=>{
    const key=configJson.get(config)??JSON.stringify(config);
    if(!buildCache.has(key)){
      if(buildCache.size>=2048)buildCache.delete(buildCache.keys().next().value);
      const build=curves.o(pack,config,mode);
      configJson.set(build.config,JSON.stringify(build.config));
      buildCache.set(key,build);
    }
    return buildCache.get(key);
  };
  const retains = build => retainsFixedSlots(build,fixed);
  if (r.firing && !['auto','spam'].includes(r.firing)) throw Error('firing must be auto or spam');
  const {raw,score,baseline,weights,objectives,objectiveNames,limitations,allowTargets=false}=presets[settings.preset].create({pack,request:r,kernel,resolve,mode,calculate,curves});
  if(objectives && !allowTargets && r.effectiveness_targets!==undefined)throw Error('This preset does not support custom effectiveness targets');
  const patternConstraint=createPatternConstraint({raw},resolve,r,settings.patternReduction);
  const detailedStatsFor=createDetailedStatEvaluator(pack,mode,settings.detailedLimits,{calculate,kernel,curves});
  const constraints=candidateConstraints(settings,patternConstraint);
  const {eligible}=constraints;
  const hidden=new Set(mode==='bd'?shop.hiddenItemIds:[]);
  const laserLimit=Math.max(1,fixed.filter(f=>kernel.l(pack,f.itemId,mode)).length);
  const timedModules={calculate,curves,kernel};
  const baseNumeric=kernel.u(pack,resolve([]),{tacticalEffective:true,mode,tunes:{}}).numeric;
  const baseline_stats=Object.fromEntries(Object.entries(statIds).map(([key,id])=>[key,baseNumeric.mainAttr[id]]));
  const baselinePath=timedRecoil(pack,resolve([]),{},r,timedModules);
  const costs=mode==='bd'?shop.partCosts:prices;
  const difference=mode==='sol'?createDifference({pack,mode,kernel,costs}):null;
  let alternatesFound=2;
  const cost=build=> {
    let total=0; const missing=[];
    for (const m of build.mounted.filter(m=>m.source==='equipped')) {
      const value=costs[m.itemId];
      if (!Number.isFinite(value)||value<0) missing.push(m.itemId); else total+=value;
    }
    return {total:missing.length?null:total,missing};
  };
  const initial=fixedSlotSeed(resolve,fixed,r.config);
  if (mode==='bd' && initial.mounted.some(m=>shop.hiddenItemIds.includes(m.itemId))) throw Error('Fixed setup contains a hidden Detonation item');
  if (!retains(initial)) throw Error('Fixed attachments conflict or cannot mount; include required parent selections');
  const tier=mode==='bd'?shop.weapons[pack.weaponId]:null;
  if (mode==='bd' && !tier) throw Error('Missing Detonation classification');
  let budgets=r.budgets;
  if(mode==='sol' && !budgets && Number.isFinite(r.budget))budgets=[r.budget];
  if (mode==='bd' && !budgets) budgets=[tier.gunsmithLimit];
  if (mode!=='mp' && (!Array.isArray(budgets)||![1,3].includes(budgets.length)||budgets.some((n,i)=>!Number.isFinite(n)||n<0||(i>0&&n<budgets[i-1])))) throw Error('Supply one maximum budget or three ascending mod budgets');
  if (mode==='bd' && budgets.some(n=>n>tier.gunsmithLimit)) throw Error('Budget exceeds weapon mod cap');
  if (mode==='mp') budgets=[null];
  const passes=r.passes??12;
  if (!Number.isInteger(passes)||passes<1||passes>20) throw Error('passes must be 1..20');
  const noImprovementLimit = passes <= 6 ? 1 : passes <= 12 ? 2 : 3;
  const results=[];
  const cache=new Map();
  // Oldest-first eviction through one persistent live iterator:
  // Map iteration is in insertion order and skips deleted entries, and every key it has passed was
  // evicted, so next() is cache.keys().next() without rescanning deleted slots. Recreated once done.
  let evictIterator=null;
  const oldestKey=()=>{let step=evictIterator?.next();if(!step||step.done){evictIterator=cache.keys();step=evictIterator.next();}return step.value;};
  let frontier=[],evaluated=0,lastProgress=-Infinity;
  const runs=[];
  const report=(direction,pass,budget,best,force=false)=>{
    input.signal?.throwIfAborted();
    const now=performance.now();
    if(!force&&now-lastProgress<150)return;
    lastProgress=now;
    input.onProgress?.({phase:'coordinate_passes',direction,pass,passes,budget,
      evaluated,elapsed_ms:now-started,best_loss:best?.score??null});
  };
  const targetLoss=(anchor,target)=>anchor.score>=100?anchor.score:100-(100-anchor.score)*target/100;
  // Native control resolution, cached per mounted context and tune id.
  // curves.c reads only pack.tunes[id] and the row's itemId, socketId and
  // hostItemId; curves.n reads only the control. The pack is fixed for this
  // request, so each entry is a pure function of its key. Positions are
  // resolved on first use, exactly where the uncached code called curves.n.
  // Nothing here mutates a cached control or positions array.
  const controlCache=new Map();
  const controlsOf=m=>{
    const ids=pack.parts[m.itemId]?.tuneIds;
    if(!ids?.length)return [];
    const key=JSON.stringify([m.itemId,m.slotPath,m.socketId,m.hostItemId,m.source]);
    let entries=controlCache.get(key);
    if(!entries){
      entries=ids.map(id=>({id,control:curves.c(pack,m,id),positions:null}));
      if(controlCache.size>=2048)controlCache.clear();
      controlCache.set(key,entries);
    }
    return entries;
  };
  const positionsOf=entry=>entry.positions??=curves.n(entry.control);
  // Normalize tuning whenever equipment changes: old values cannot leak into a
  // replacement part with different calibration ranges.
  const cleanTunes=(build,tunes)=>{
    const out={};
    for(const m of build.mounted)for(const entry of controlsOf(m)){
      const {id,control}=entry;
      if(!control||control.enabled===false)continue;
      const value=tunes[m.slotPath]?.[id];
      if(Number.isFinite(value)&&Math.abs(value-control.range.defaultValue)>1e-6&&positionsOf(entry).some(v=>Math.abs(v-value)<1e-6))(out[m.slotPath]??={})[id]=value;
    }
    return out;
  };
  // `apart`: builds the result must differ from in MIN_DIFFERENCE parts (Operations alternates).
  const search=(budget,seed,target=null,anchor=null,apart=null)=>{
    const direction=apart?`Alternate ${apart.length}`:target===null?'Max':seed?'Reduce cost':'Build from locks';
    const targetScore=target===null?null:targetLoss(anchor,target);
    const ranks=constraints.better(targetScore);
    // How many parts a build still lacks. Fewer comes first, so a search that starts at Max walks away from it.
    const lacking=new WeakMap();
    const lacks=c=>{
      if(!lacking.has(c.config))lacking.set(c.config,apart.reduce((sum,row)=>sum+Math.max(0,MIN_DIFFERENCE-difference.count(c.config,row.config)),0));
      return lacking.get(c.config);
    };
    const better=apart?(a,b)=>lacks(a)-lacks(b)?lacks(a)<lacks(b):ranks(a,b):ranks;
    let completed=0,incumbent;
    report(direction,0,budget,null,true);
    const evaluateSingle=(config,tunes={})=>{
      const build=resolve(config);
      if(!retains(build))return null;
      // Extra enabled devices cannot supply extra bonuses. Preserve explicitly
      // locked multi-device setups, but never add redundant devices in search.
      if(build.mounted.filter(m=>kernel.l(pack,m.itemId,mode)).length>laserLimit)return null;
      if(build.mounted.filter(m=>pack.parts[m.itemId]?.boundAmmoByMode?.[mode]).length>1)return null;
      if(build.mounted.some(m=>hidden.has(m.itemId)||m.source==='equipped'&&settings.forbiddenItems.has(m.itemId)))return null;
      const quote=mode==='mp'?{total:null}:cost(build);
      if(budget!==null&&(quote.total===null||quote.total>budget))return null;
      tunes=cleanTunes(build,tunes);
      // Same bytes as JSON.stringify([build.config,tunes]).
      const key='['+(configJson.get(build.config)??JSON.stringify(build.config))+','+JSON.stringify(tunes)+']';
      let metrics=cache.get(key);
      if(!metrics){
        const state=kernel.u(pack,build,{tacticalEffective:true,mode,tunes});
        const components=raw(build,tunes,state);
        const numeric=state.numeric;
        const ranking=objectives?.(components);
        metrics={...detailedStatsFor?.(build,tunes,state),components,score:ranking?.[0]??score(components),stats:Object.fromEntries(Object.entries(statIds).map(([k,id])=>[k,numeric.mainAttr[id]]))};
        if(ranking)metrics.objectives=ranking;
        // Outweighs any stat-limit violation, so the search fits the required parts first.
        for(const wanted of required)metrics.detailedViolation=(metrics.detailedViolation??0)+(build.mounted.some(m=>wanted(m.itemId))?0:1e6);
        if(!Number.isFinite(metrics.score)||metrics.objectives?.some(v=>!Number.isFinite(v)))throw Error('Non-finite optimizer objective');
        evaluated++;
        if(cache.size>=20000)cache.delete(oldestKey());
        cache.set(key,metrics);
      }
      const effectiveTunes=[];
      for(const mounted of build.mounted)for(const {id,control} of controlsOf(mounted)){
        const value=tunes[mounted.slotPath]?.[id];
        if(control&&value!==undefined&&Math.abs(value-control.range.defaultValue)>1e-6)effectiveTunes.push([mounted.slotPath,id,value]);
      }
      let mounted=mountedJson.get(build);
      if(mounted===undefined)mountedJson.set(build,mounted=JSON.stringify(build.mounted.map(m=>[m.slotPath,m.itemId]).sort()));
      // Same bytes as JSON.stringify([sorted mounted pairs,effectiveTunes.sort()]).
      const signature='['+mounted+','+JSON.stringify(effectiveTunes.sort())+']';
      const candidate={config:build.config,tunes,...metrics,cost:quote.total,build,signature};
      if(eligible(candidate) && !frontier.some(c=>compareObjectives(c,candidate)<=0 && (c.cost??0)<=(candidate.cost??0))){
        frontier=frontier.filter(c=>!(compareObjectives(candidate,c)<=0 && (candidate.cost??0)<=(c.cost??0)));
        frontier.push(candidate);
      }
      return candidate;
    };
    const evaluate=(config,tunes={})=>{
      let best=null;
      report(direction,Math.min(completed+1,passes),budget,incumbent);
      const resolved=resolve(config);
      if(config.some(c=>!resolved.config.some(n=>n.slotPath===c.slotPath&&n.itemId===c.itemId)))return null;
      // A riser always comes with a sight on it: a build with a bare one is scored with each sight that fits.
      for(const full of completeRiserOptics(pack,resolved,resolve,fixed)){
        const candidate=evaluateSingle(full.config,tunes);
        if(candidate&&(!best||better(candidate,best)))best=candidate;
      }
      return best;
    };
    const tune=(candidate,changedPath=null)=>{
      let best=candidate;
      if(!best)return null;
      for(const mounted of best.build.mounted.filter(m=>changedPath===null||m.slotPath===changedPath||m.slotPath.startsWith(changedPath+'/')))for(const entry of controlsOf(mounted)){
        const {id,control}=entry;
        if(!control||control.enabled===false)continue;
        const positions=positionsOf(entry);
        // Replacement screening includes both endpoints and intermediate
        // trade-offs. Incumbent calibration searches every legal position.
        const probes=changedPath===null?positions:[...new Set([positions[0],positions[Math.floor((positions.length-1)/4)],positions[Math.floor((positions.length-1)/2)],positions[Math.floor(3*(positions.length-1)/4)],positions.at(-1),control.range.defaultValue])];
        for(const value of probes){
          const tunes=structuredClone(best.tunes);
          (tunes[mounted.slotPath]??={})[id]=value;
          const next=evaluate(best.config,tunes);
          if(next&&better(next,best))best=next;
        }
      }
      return best;
    };
    let start=evaluate(seed?.config??initial.config,seed?.tunes??{});
    if(detailedStatsFor&&target===null){
      for(const candidate of [r.feasibility_seed,{config:r.config,tunes:r.tunes}]){
        if(!Array.isArray(candidate?.config))continue;
        const next=evaluate(candidate.config,candidate.tunes);
        if(next&&(!start||better(next,start)))start=next;
      }
    }
    // Fit the required parts before anything else is bought: the passes could spend the budget and never afford one.
    for(const wanted of required)if(start&&!start.build.mounted.some(m=>wanted(m.itemId))){
      for(const slot of start.build.slots)for(const itemId of slot.options.filter(wanted)){
        const next=evaluate([...start.config.filter(x=>x.slotPath!==slot.slotPath&&!x.slotPath.startsWith(slot.slotPath+'/')),{slotPath:slot.slotPath,itemId}],start.tunes);
        if(next&&better(next,start))start=next;
      }
    }
    let best=tune(start);
    if(!best){
      runs.push({direction,target_effectiveness_percent:target,budget,completed_passes:0,converged:false});
      return null;
    }
    let converged=false;
    let passesWithoutImprovement=0;
    for(let pass=0;pass<passes;pass++) {
      let changed=false;
      for (const slot of best.build.slots) {
        if (fixed.some(f=>f.slotPath===slot.slotPath||f.slotPath.startsWith(slot.slotPath+'/'))) continue;
        for(const itemId of [null,...slot.options]) {
          if(hidden.has(itemId)||settings.forbiddenItems.has(itemId)) continue;
          const occupied=pack.assembly.extraOccupancy?.[itemId]?.occupiedSocketIds;
          const replacedPaths=[slot.slotPath];
          if(occupied?.length)for(const mounted of best.build.mounted){
            if(occupied.some(id=>String(id)===String(mounted.socketId)))replacedPaths.push(mounted.slotPath);
          }
          const replaced=path=>replacedPaths.some(root=>path===root||path.startsWith(root+'/'));
          const config=best.config.filter(x=>!replaced(x.slotPath));
          if(itemId) config.push({slotPath:slot.slotPath,itemId});
          // Retain tuning only for unchanged items, then tune this candidate
          // before comparing it with a more expensive attachment combination.
          const retained=Object.fromEntries(Object.entries(best.tunes).filter(([path])=>!replaced(path)));
          const candidate=tune(evaluate(config,retained),slot.slotPath);
          if(candidate&&better(candidate,best)){best=tune(candidate);changed=true;}
        }
      }
      const calibrated=tune(best);
      if(better(calibrated,best)){best=calibrated;changed=true;}
      completed=pass+1;
      incumbent=best;
      report(direction,completed,budget,best,true);
      passesWithoutImprovement=changed?0:passesWithoutImprovement+1;
      if(passesWithoutImprovement>=noImprovementLimit){converged=true;break;}
    }
    runs.push({direction,target_effectiveness_percent:target,budget,completed_passes:completed,converged});
    return apart&&lacks(best)?null:{...best,converged};
  };
  const publish=(best,label,budget,target=null,anchor=null,categoryNote=null)=>{
    if(!best){results.push({label,budget,status:'not_found',reason:'No valid starting build found within the budget.'});return;}
    if(!eligible(best) || (target!==null&&best.score>targetLoss(anchor,target)+1e-8)){
      results.push({label,budget,status:'not_found',reason:'No build meeting the constraints was found in the requested passes.',minimum_stats:settings.minimums});return;
    }
    const {build,converged,detailedViolation,...output}=best;
    const recoilPath=timedRecoil(pack,build,output.tunes,r,timedModules);
    const baseClimb=baselinePath.metrics?.climb_model_units_per_second;
    recoilPath.climb_improvement_percent=recoilPath.status==='modeled'&&baseClimb>0
      ?100*(1-recoilPath.metrics.climb_model_units_per_second/baseClimb):null;
    results.push({...output,loss:best.score,score:100-best.score,label,budget,status:'best_found',improvement_percent:100-best.score,converged:converged??false,mounted:build.mounted,recoil_path:recoilPath,
      category_note:categoryNote,target_effectiveness_percent:target,effectiveness_percent:anchor?(100-anchor.score>1e-8?100*(100-best.score)/(100-anchor.score):100):100});
  };
  for(const [index,budget] of budgets.entries()){
    frontier=[];
    const anchor=search(budget);
    const label=budgets.length===1?'Max':['Min','Balanced','Max'][index];
    if(settings.automatic && budgets.length===1 && (mode==='mp' || !anchor || !eligible(anchor))){
      publish(anchor,'Max',budget);
      if(mode==='sol')continue;
      for(const name of ['Balanced','Min']){
        if(anchor&&eligible(anchor))results.push({label:name,budget,status:'unavailable',reason:'Cost is unavailable in Warfare; no distinct price-based alternative can be selected.'});
        else publish(anchor,name,budget);
      }
      continue;
    }
    if(settings.automatic && budgets.length===1 && mode==='sol'){
      const rank=comparator(settings.minimums),picks=[anchor];
      while(picks.length<3){
        const next=[anchor,null].map(seed=>search(budget,seed,null,null,picks)).filter(row=>row&&eligible(row));
        if(!next.length)break;
        picks.push(next.reduce((a,b)=>rank(b,a)?b:a));
      }
      // The picks differ pairwise, so if an alternate's search beat Max they only trade places.
      picks.sort((a,b)=>rank(a,b)?-1:rank(b,a)?1:0);
      for(const [i,pick] of picks.entries()){
        publish(pick,i?`Alternate ${i}`:'Max',budget);
        if(i)results.at(-1).differences=picks.slice(0,i).map(other=>difference.count(pick.config,other.config));
      }
      alternatesFound=picks.length-1;
      continue;
    }
    if(budgets.length===1 && mode!=='mp' && anchor && eligible(anchor)){
      for(const target of settings.targets){
        // Starting at both ends preserves affordable alternatives and permits
        // stripping purchases from the calibrated full-performance build.
        search(budget,anchor,target,anchor);
        search(budget,null,target,anchor);
      }
      // Every evaluated feasible configuration participates in the final
      // selection, even if another search direction rejected it locally.
      const strongest=frontier.reduce((a,b)=>comparator(settings.minimums)(b,a)?b:a,anchor);
      if(settings.automatic){
        const selected=selectCategories(frontier);
        publish(selected.strongest,'Max',budget);
        for(const [key,name] of [['value','Balanced'],['cheapest','Min']]){
          if(!selected[key]){
            results.push({label:name,budget,status:'unavailable',reason:'No distinct '+name.toLowerCase()+' build found within the budget and '+cheapestGate+'% improvement floor.'});
          }else publish(selected[key],name,budget,cheapestGate,selected.strongest);
        }
      }else{
       publish(strongest,label,budget);
       for(const target of settings.targets){
        const targetScore=targetLoss(strongest,target);
        const eligible=frontier.filter(c=>c.score<=targetScore+1e-8);
        const best=eligible.reduce((a,b)=>comparator(settings.minimums,targetScore)(b,a)?b:a,strongest);
        publish(best,target===70?'cheapest':target===90?'mid-range':`${target}% effective`,budget,target,strongest);
       }
      }
    }else publish(anchor,label,budget);
  }
  if(settings.automatic&&mode!=='sol'){
    results.sort((a,b)=>['Max','Balanced','Min'].indexOf(a.label)-['Max','Balanced','Min'].indexOf(b.label));
    const seen=new Set();
    for(let i=0;i<results.length;i++)if(results[i].status==='best_found'){
      const row=results[i];
      if(seen.has(row.signature))results[i]={label:row.label,budget:row.budget,status:'unavailable',reason:'No distinct alternative found. Duplicate solutions are not returned.'};
      else seen.add(row.signature);
    }
  }
  const ignoredLimits=ignoredStatLimits(pack,settings.detailedLimits);
  return {...(ignoredLimits.length?{ignored_stat_limits:ignoredLimits}:{}),...(patternConstraint?{pattern_constraint:patternConstraint}:{}),search_method:'coordinate_passes',solver:{name:'Coordinate passes',passes,runs,evaluated,elapsed_ms:performance.now()-started,global_optimality:false},weapon_id:pack.weaponId,mode,preset:settings.preset,...(alternatesFound<2?{alternates_note:alternatesNote(alternatesFound,false)}:{}),output_standard:settings.automatic?mode==='sol'?'max_alternates':'max_balanced_min':'custom_targets',recoil_context:'ads',selection:!settings.automatic?'custom_targets':objectiveNames?.length>1?'lexicographic':'weighted',objective_names:objectiveNames,limitations,cheapest_gate_percent:mode==='mp'?null:cheapestGate,minimum_stats:settings.minimums,...(detailedStatsFor?{stat_limits:settings.detailedLimits}:{}),effectiveness_definition:'ADS recoil improvement over default; Handling breaks recoil ties',experimental:true,method:'Coordinate search; no global optimality guarantee',score_model:presets[settings.preset].description,weights,baseline,baseline_stats,baseline_score:0,baseline_loss:100,score_direction:'higher',score_definition:'Percent reduction of primary loss from the default build; default = 0; higher is better',baseline_recoil_path:baselinePath,tier,provenance:input.provenance,results};
}
