import {detailedStats,detailedValue,evaluateDetailedStat,unavailableDetailedStats} from '../builder/detailed-stats.mjs';
import {addGunStability} from './gun_stability.mjs';

// Detailed stat ids every engine ignores as limits on this weapon: the pack lacks data the stat requires
// (Gun Stability needs firing-kick data). Without it the limit cannot be measured on any build of the weapon, so
// it is ignored (and reported) rather than making every build fail. The registry declares `requires`.
export function ignoredStatIds(pack){
  return unavailableDetailedStats(pack);
}
export function ignoredStatLimits(pack,limits={}){
  const ignored=ignoredStatIds(pack);
  return Object.keys(limits??{}).filter(id=>ignored.includes(id));
}

// One stat-value context per build: the native state, the stock base state (cached per evaluator), the applied
// overrides and Gun Stability, each computed on first use.
function statContext(pack,mode,build,tunes,state,{kernel,curves},shared){
  if(!curves)throw Error('Detailed stat values need the curves module (stock build and Gun Stability)');
  const options={mode,tacticalEffective:true,tunes};
  let native,overrides,stability;
  const nativeState=()=>native??=state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
  return {
    get state(){return nativeState();},
    baseState:()=>shared.base??=kernel.u(pack,curves.o(pack,[]),{mode,tacticalEffective:false,tunes:{},includeAmmo:false,ammoItemId:null}),
    overrides:()=>overrides??=kernel.s(pack,nativeState().appliedParts),
    gunStability:axis=>{
      if(!stability){
        const kickState=nativeState();
        stability={weaponStats:{
          fireRateRpm:kernel.r({baseFireIntervalSeconds:pack.weapon.fireControl.fireIntervalSeconds,
            value:kickState.value,legacyFireRateMultiplier:kernel.s(pack,kickState.appliedParts)
              .reduce((rate,row)=>rate*(1+(Number(row.override.baseStatModifiers?.fireRate)||0)),1)}),
          magazineCapacity:Math.floor(kickState.value('GMagCapacity',pack.weapon.ammunition.clipCapacity)),
        },recoil:{}};
        addGunStability(pack,stability,kickState,{curves,kernel,resultCache:shared.stabilityCache});
      }
      return stability.recoil[axis==='horizontal'?'gunStabilityHorizontalRms':'gunStabilityVerticalRms'];
    },
  };
}

/** Every registered stat's value on one build (the builder's display and the solvers' replay). */
export function detailedStatValues(pack,mode,build,tunes,modules,state,ids=Object.keys(detailedStats)){
  const shared={stabilityCache:new Map()};
  const context=statContext(pack,mode,build,tunes,state,modules,shared);
  const unavailable=new Set(ignoredStatIds(pack));
  return Object.fromEntries(ids.map(id=>[id,unavailable.has(id)?undefined:evaluateDetailedStat(pack,detailedStats[id].value,context)]));
}

export function createDetailedStatEvaluator(pack,mode,limits,{calculate,kernel,curves,stopOnViolation=false}){
  const ignored=new Set(ignoredStatLimits(pack,limits));
  const entries=Object.entries(limits).filter(([id])=>!ignored.has(id));
  if(!entries.length)return null;
  const shared={stabilityCache:new Map()};
  return (build,tunes,state)=>{
    const context=statContext(pack,mode,build,tunes,state,{kernel,curves},shared);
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
// (weapon kick; Gun Stability is added by `addGunStability`), from the registry's computation.
export function addDetailedValues(current,pack,build,options,{kernel,curves}){
  const ids=Object.keys(detailedStats).filter(id=>detailedValue(current,id)===undefined&&detailedStats[id].value[0]!=='gunStability');
  if(!ids.length)return;
  const values=detailedStatValues(pack,options.mode,build,options.tunes??{},{kernel,curves},undefined,ids);
  for(const id of ids){
    const [group,key]=detailedStats[id].path;
    (current[group]??={})[key]=values[id];
  }
}
