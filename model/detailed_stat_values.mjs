import {detailedStats,detailedValue} from '../detailed-stats.mjs?v=caf98cfb2d5d8337';
import {addGunStability} from './gun_stability.mjs?v=caf98cfb2d5d8337';

// Gun Stability RMS needs the weapon's firing-kick data. Without it the limit cannot be measured on
// any build of the weapon, so it is ignored (and reported) rather than making every build fail.
const rmsStatIds=['gunStabilityHorizontalRms','gunStabilityVerticalRms'];
// Detailed stat ids every engine ignores as limits on this weapon: Gun Stability needs firing-kick data.
export function ignoredStatIds(pack){
  return pack.firingKickProfile?[]:[...rmsStatIds];
}
export function ignoredStatLimits(pack,limits={}){
  const ignored=ignoredStatIds(pack);
  return Object.keys(limits??{}).filter(id=>ignored.includes(id));
}

export function createDetailedStatEvaluator(pack,mode,limits,{calculate,kernel,curves,stopOnViolation=false}){
  const ignored=new Set(ignoredStatLimits(pack,limits));
  const entries=Object.entries(limits).filter(([id])=>!ignored.has(id));
  if(!entries.length)return null;
  const stabilityCache=new Map();
  const chart=calculate.screeningChartContract;
  const projectADS=chart?.version===1&&chart.calculate===calculate&&chart.kernel?.u===kernel.u;
  return (build,tunes,state)=>{
    const options={mode,tacticalEffective:true,tunes};
    const aiming=state&&projectADS?pack.handling.aimingProfiles[state.references.aimingProfileId]:null;
    // `stability` holds only the fields Gun Stability needs; `current` is the full calculator result.
    // Sharing one variable made limits after an RMS limit read the partial object (null values).
    let current,stability,kick,native;
    const nativeState=()=>native??=state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
    const detailedValues={};
    let detailedViolation=0;
    for(const [id,limit] of entries){
      let value;
      if(id==='adsTime'&&aiming){
        value=Math.floor(Math.fround(state.value('GAiming_ADSTime',aiming.adsOnTimeSeconds))*1000);
      }else if(id==='randomKick'||id==='springKick'){
        kick??=kickDetails(pack,nativeState());
        value=kick[id];
      }else if(id==='gunStabilityHorizontalRms'||id==='gunStabilityVerticalRms'){
        const kickState=nativeState();
        if(curves){
          stability??={weaponStats:{
            fireRateRpm:kernel.r({baseFireIntervalSeconds:pack.weapon.fireControl.fireIntervalSeconds,
              value:kickState.value,legacyFireRateMultiplier:kernel.s(pack,kickState.appliedParts)
                .reduce((rate,row)=>rate*(1+(Number(row.override.baseStatModifiers?.fireRate)||0)),1)}),
            magazineCapacity:Math.floor(kickState.value('GMagCapacity',pack.weapon.ammunition.clipCapacity)),
          },recoil:{}};
          addGunStability(pack,stability,kickState,{curves,kernel,resultCache:stabilityCache});
          value=detailedValue(stability,id);
        }else value=detailedValue(current,id);
      }else{
        current??=calculate(pack,{...options,resolvedLoadout:build,preservePrecision:true,trajectoryShotCount:2}).current;
        value=detailedValue(current,id);
      }
      detailedValues[id]=value;
      const gap=detailedStats[id].direction==='min'?limit-value:value-limit;
      detailedViolation+=Number.isFinite(value)?Math.max(0,gap)/Math.max(1,limit):Infinity;
      if(stopOnViolation&&detailedViolation!==0)break;
    }
    return {detailedValues,detailedViolation};
  };
}

function kickDetails(pack,state){
  const scales=pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId]?.kickScales;
  return {randomKick:state.value('GGunkickRandom',scales?.randomKickScale||1),
    springKick:state.value('GGunkickSpring',scales?.springKickScale||1)};
}

export function addKickDetails(current,pack,build,options,kernel){
  const state=kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
  Object.assign(current.recoil,kickDetails(pack,state));
}
