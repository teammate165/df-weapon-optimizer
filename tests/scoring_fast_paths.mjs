import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createDetailedStatEvaluator,addDetailedValues,ignoredStatLimits} from '../tools/detailed_stat_values.mjs';
import {detailedStats,detailedValue} from '../builder/detailed-stats.mjs';
import {createCalibrationStatEvaluator} from '../tools/shared_stats.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {timedRecoil} from '../tools/timed_recoil.mjs';
import {fastestHorizontalSpeed,horizontalSpeedMultiplier} from '../tools/horizontal_speed.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const data=process.argv[2];
assert(data,'Pass the public export data directory');
const load=name=>JSON.parse(readFileSync(join(data,name),'utf8'));
const modules={curves,kernel,calculate};
const projectedLimits={adsTime:450,randomKickVertical:0.5,springKickVertical:0.6};
const mixedLimits={...projectedLimits,velocity:450,springKickHorizontal:1,adsCameraShakeVertical:1};
const stockCatalog=load('catalog.json');
const coverage={stock:0,mounted:0,tuned:0,charts:0,reusedBlocks:0,nativeFallbacks:0};
for(const {id} of stockCatalog.weapons){
  const pack=load('weapons/'+id+'.json');
  for(const mode of ['bd','mp','sol']){
    const resolve=config=>curves.o(pack,config,mode);
    const stock=resolve([]),builds=[stock];
    for(const slot of stock.slots){
      if(builds.length===4)break;
      for(const itemId of slot.options){
        const build=resolve([{slotPath:slot.slotPath,itemId}]);
        if(build.config.some(c=>c.slotPath===slot.slotPath&&c.itemId===itemId)){builds.push(build);break;}
      }
    }
    const combined=resolve(builds.slice(1).flatMap(build=>build.config));
    if(combined.config.length>1)builds.push(combined);
    const reuse=createCalibrationStatEvaluator(pack,kernel,mode);
    const allProjected=createDetailedStatEvaluator(pack,mode,projectedLimits,modules);
    const mixed=createDetailedStatEvaluator(pack,mode,mixedLimits,modules);
    const fallback=createDetailedStatEvaluator(pack,mode,mixedLimits,{...modules,calculate:(...args)=>calculate(...args)});
    const agility=presets.agility.create({pack,mode,resolve,request:{},...modules});
    const recoil=presets.recoil.create({pack,mode,resolve,request:{},...modules});
    const legacy=presets.recoil.create({pack,mode,resolve,request:{},...modules,legacyRecoil:true});
    for(const build of builds){
      const tunes={};
      for(const node of build.mounted){
        if(node.source!=='equipped')continue;
        for(const tuneId of pack.parts[node.itemId]?.tuneIds??[]){
          const control=curves.c(pack,node,tuneId);
          if(!control||control.enabled===false)continue;
          const position=curves.n(control).findLast(v=>v!==control.range.defaultValue);
          if(position!==undefined)(tunes[node.slotPath]??={})[tuneId]=position;
        }
      }
      for(const selection of Object.keys(tunes).length?[{},tunes]:[{}]){
        const options={mode,tacticalEffective:true,tunes:selection};
        const state=kernel.u(pack,build,options);
        const context=JSON.stringify({id,mode,config:build.config,selection});
        const prepared=reuse.evaluate(build,selection);
        for(const key of ['operations','appliedParts','references','numeric','mappedValues','baseTargets']){
          assert.deepEqual(prepared[key],state[key],context+' '+key);
        }
        for(const target of ['GBullet_Velocity','GAiming_ADSTime','GSprintToFireTime','GSpread_Hip','GRecoil_H','GRecoil_V','GRecoil_HShake','GRecoil_VShake','GGunkickRandom','GGunkickSpring']){
          assert.equal(prepared.value(target,1),state.value(target,1),context+' '+target);
        }
        const native=calculate(pack,{...options,resolvedLoadout:build,preservePrecision:true,trajectoryShotCount:2}).current;
        addDetailedValues(native,pack,build,options,{kernel,curves,calculate});
        for(const [limits,evaluate] of [[projectedLimits,allProjected],[mixedLimits,mixed],[mixedLimits,fallback]]){
          // Kick and shake limits are ignored on weapons without their data (tools/detailed_stat_values.mjs).
          const ignored=ignoredStatLimits(pack,limits),entries=Object.entries(limits).filter(([key])=>!ignored.includes(key));
          const detailedValues=Object.fromEntries(entries.map(([key])=>[key,detailedValue(native,key)]));
          const detailedViolation=entries.reduce((sum,[key,limit])=>{
            const value=detailedValues[key],gap=detailedStats[key].direction==='min'?limit-value:value-limit;
            return sum+(Number.isFinite(value)?Math.max(0,gap)/Math.max(1,limit):Infinity);
          },0);
          assert.deepEqual(evaluate(build,selection,state),{detailedValues,detailedViolation},context);
          if(evaluate===fallback)assert.deepEqual(evaluate(build,selection),{detailedValues,detailedViolation},context);
        }
        const a=agility.raw(build,selection,state),l=legacy.raw(build,selection,state);
        assert.equal(a.ads_seconds,l.ads_seconds,context);
        assert.equal(a.sprint_to_fire_seconds,l.sprint_to_fire_seconds,context);
        assert.equal(agility.objectives(a)[0],agility.score(a),context);
        assert.deepEqual(agility.raw(build,selection,prepared),a,context);
        const request={mode,shot_count:20};
        const chart=timedRecoil(pack,build,selection,request,modules,{abstractProfile:true});
        const pointsOnly=timedRecoil(pack,build,selection,request,modules,{abstractProfile:true,state,pointsOnly:true});
        assert.equal(pointsOnly.status,chart.status,context);
        if(chart.status==='modeled'){
          assert.deepEqual(pointsOnly.points,chart.points.map(({time_ms,x,y})=>({time_ms,x,y})),context);
          coverage.charts++;
        }
        if(recoil.solverPlan.chartPattern&&chart.status==='modeled'){
          const raw=recoil.raw(build,selection,state);
          const x=chart.points.map(p=>p.x),y=chart.points.map(p=>p.y);
          const peak=fastestHorizontalSpeed(chart.points);
          const [mh,mv]=recoil.randomMultiplier(state.references.adsRecoilProfileId);  // random recoil (timed_recoil.mjs)
          const expected=(Math.max(...y)-Math.min(...y))*mv+horizontalSpeedMultiplier(peak.speed)*(Math.max(...x.map(Math.abs))*mh);
          assert.equal(raw.pattern,expected,context);
          assert.deepEqual(recoil.raw(build,selection,prepared),raw,context);
          assert.equal(recoil.objectives(raw)[0],recoil.score(raw),context);
        }
        if(Object.keys(selection).length){
          const again=reuse.evaluate(build,{});
          assert.deepEqual(again.numeric,kernel.u(pack,build,{...options,tunes:{}}).numeric,context);
        }
        coverage[Object.keys(selection).length?'tuned':build.config.length?'mounted':'stock']++;
      }
    }
    const stats=reuse.getStats();
    coverage.reusedBlocks+=stats.reused_blocks;
    coverage.nativeFallbacks+=stats.native_fallbacks;
  }
}
assert(coverage.tuned>0&&coverage.charts>0&&coverage.reusedBlocks>0);
assert.equal(coverage.nativeFallbacks,0);
const unpinned={...kernel,u:(...args)=>kernel.u(...args)};
const fallbackPack=load('weapons/18010000001.json');
const fallbackBuild=curves.o(fallbackPack,[],'bd');
const fallbackReuse=createCalibrationStatEvaluator(fallbackPack,unpinned,'bd');
assert.deepEqual(fallbackReuse.evaluate(fallbackBuild,{}).numeric,
  kernel.u(fallbackPack,fallbackBuild,{mode:'bd',tacticalEffective:true,tunes:{}}).numeric);
assert.equal(fallbackReuse.getStats().native_fallbacks,1);

console.log('Native score projection parity:',coverage);
