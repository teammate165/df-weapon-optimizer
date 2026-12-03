import {detailedStats,detailedValue} from '../detailed-stats.mjs?v=591546d318edf69f';
import {addGunStability} from './gun_stability.mjs?v=591546d318edf69f';

export function createDetailedStatEvaluator(pack,mode,limits,{calculate,kernel,curves,stopOnViolation=false}){
  const entries=Object.entries(limits);
  if(!entries.length)return null;
  const stabilityCache=new Map();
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
        kick??=state??kernel.u(pack,build,{...options,includeAmmo:false,ammoItemId:null});
        if(curves){
          current??={weaponStats:{
            fireRateRpm:kernel.r({baseFireIntervalSeconds:pack.weapon.fireControl.fireIntervalSeconds,
              value:kick.value,legacyFireRateMultiplier:kernel.s(pack,kick.appliedParts)
                .reduce((rate,row)=>rate*(1+(Number(row.override.baseStatModifiers?.fireRate)||0)),1)}),
            magazineCapacity:Math.floor(kick.value('GMagCapacity',pack.weapon.ammunition.clipCapacity)),
          },recoil:{}};
          addGunStability(pack,current,kick,{curves,kernel,resultCache:stabilityCache});
        }
        value=detailedValue(current,id);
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
