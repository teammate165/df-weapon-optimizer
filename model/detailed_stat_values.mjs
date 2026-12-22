import {detailedStats,detailedValue,evaluateDetailedStat,unavailableDetailedStats} from '../detailed-stats.mjs?v=de6d421f8868e112';
import {recoilSpan} from './recoil_span.mjs?v=de6d421f8868e112';

// Detailed stat ids every engine ignores as limits on this weapon: the pack lacks data the stat requires
// (weapon kick needs firing-kick data). Without it the limit cannot be measured on any build of the weapon, so
// it is ignored (and reported) rather than making every build fail. The registry declares `requires`.
export function ignoredStatIds(pack){
  return unavailableDetailedStats(pack);
}
export function ignoredStatLimits(pack,limits={}){
  const ignored=ignoredStatIds(pack);
  return Object.keys(limits??{}).filter(id=>ignored.includes(id));
}

// One stat-value context per build: the native state, the stock base state (cached per evaluator), the applied
// overrides and the stock fire modes (20-shot recoil span), each computed on first use.
function statContext(pack,mode,build,tunes,state,{kernel,curves,calculate},shared){
  if(!curves)throw Error('Detailed stat values need the curves module (stock build)');
  const options={mode,tacticalEffective:true,tunes};
  let native,overrides;
  const nativeState=()=>native??=state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
  const baseState=()=>shared.base??=kernel.u(pack,curves.o(pack,[]),{mode,tacticalEffective:false,tunes:{},includeAmmo:false,ammoItemId:null});
  return {
    get state(){return nativeState();},
    baseState,
    recoilSpan:(spanState,axis,scale)=>{
      const trajectory=calculate?.screeningChartContract?.trajectory;
      if(typeof trajectory!=='function')throw Error('The 20-shot recoil span needs the calculator chart contract');
      shared.stockModes??=kernel.n(pack,baseState().appliedParts,1).supportedModes;
      return recoilSpan(pack,spanState,axis,scale,shared.stockModes,{kernel,trajectory});
    },
    overrides:()=>overrides??=kernel.s(pack,nativeState().appliedParts),
  };
}

/** Every registered stat's value on one build (the builder's display and the solvers' replay). */
export function detailedStatValues(pack,mode,build,tunes,modules,state,ids=Object.keys(detailedStats)){
  const context=statContext(pack,mode,build,tunes,state,modules,{});
  const unavailable=new Set(ignoredStatIds(pack));
  return Object.fromEntries(ids.map(id=>[id,unavailable.has(id)?undefined:evaluateDetailedStat(pack,detailedStats[id].value,context)]));
}

export function createDetailedStatEvaluator(pack,mode,limits,{calculate,kernel,curves,stopOnViolation=false}){
  const ignored=new Set(ignoredStatLimits(pack,limits));
  const entries=Object.entries(limits).filter(([id])=>!ignored.has(id));
  if(!entries.length)return null;
  const shared={};
  return (build,tunes,state)=>{
    const context=statContext(pack,mode,build,tunes,state,{kernel,curves,calculate},shared);
    const detailedValues={};
    let detailedViolation=0;
    for(const [id,limit] of entries){
      const value=evaluateDetailedStat(pack,detailedStats[id].value,context);
      detailedValues[id]=value;
      const gap=detailedStats[id].direction==='min'?limit-value:value-limit;
      detailedViolation+=Number.isFinite(value)?Math.max(0,gap)/Math.max(1,limit):Infinity;
      if(stopOnViolation&&detailedViolation!==0)break;
    }
    return {detailedValues,detailedViolation};
  };
}

// The builder's stat display: fill every registered stat the calculator's attribute result does not carry
// (weapon kick sizes, the 20-shot recoil span), from the registry.
export function addDetailedValues(current,pack,build,options,{kernel,curves,calculate}){
  const ids=Object.keys(detailedStats).filter(id=>detailedValue(current,id)===undefined);
  if(!ids.length)return;
  const values=detailedStatValues(pack,options.mode,build,options.tunes??{},{kernel,curves,calculate},undefined,ids);
  for(const id of ids){
    const [group,key]=detailedStats[id].path;
    (current[group]??={})[key]=values[id];
  }
}
