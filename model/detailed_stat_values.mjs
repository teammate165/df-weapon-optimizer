import {detailedStats,detailedValue} from '../detailed-stats.mjs?v=4c87df6972dd4511';
import {addGunStability} from './gun_stability.mjs?v=4c87df6972dd4511';

export function createDetailedStatEvaluator(pack,mode,limits,{calculate,kernel,curves}){
  const entries=Object.entries(limits);
  if(!entries.length)return null;
  const chart=calculate.screeningChartContract;
  const projectADS=chart?.version===1&&chart.calculate===calculate&&chart.kernel?.u===kernel.u;
  return (build,tunes,state)=>{
    const options={mode,tacticalEffective:true,tunes};
    const aiming=state&&projectADS?pack.handling.aimingProfiles[state.references.aimingProfileId]:null;
    let current,kick;
    const detailedValues={};
    let detailedViolation=0;
    for(const [id,limit] of entries){
      let value;
      if(id==='adsTime'&&aiming){
        value=Math.floor(Math.fround(state.value('GAiming_ADSTime',aiming.adsOnTimeSeconds))*1000);
      }else if(id==='randomKick'||id==='springKick'){
        kick??=kickDetails(pack,state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null}));
        value=kick[id];
      }else if(id==='gunStabilityHorizontalRms'||id==='gunStabilityVerticalRms'){
        current??=calculate(pack,{...options,resolvedLoadout:build,preservePrecision:true,trajectoryShotCount:20}).current;
        kick??=state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
        if(curves)addGunStability(pack,current,kick,{curves,kernel});
        value=detailedValue(current,id);
      }else{
        current??=calculate(pack,{...options,resolvedLoadout:build,preservePrecision:true,trajectoryShotCount:2}).current;
        value=detailedValue(current,id);
      }
      detailedValues[id]=value;
      const gap=detailedStats[id].direction==='min'?limit-value:value-limit;
      detailedViolation+=Number.isFinite(value)?Math.max(0,gap)/Math.max(1,limit):Infinity;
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
