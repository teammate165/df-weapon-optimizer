import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {fastestHorizontalSpeed,horizontalSpeedMultiplier} from '../tools/horizontal_speed.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';
import {fireTimingParts,recoveredPoints,timedRecoil} from '../tools/timed_recoil.mjs';
const near=(a,b,why='')=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}${why}`);
for(const [speed,m] of [[0,1],[3,1],[3+1e-9,4],[4,4],[4+1e-9,6],[5,6],[5+1e-9,10]])assert.equal(horizontalSpeedMultiplier(speed),m);
for(const s of [-1,NaN,Infinity])assert.throws(()=>horizontalSpeedMultiplier(s));
const pulse=[{time_ms:0,x:0},{time_ms:200.25,x:0},{time_ms:400.25,x:2},{time_ms:600.5,x:2}];
const peak=fastestHorizontalSpeed(pulse);
near(peak.speed,10);near(peak.start_ms,200.25);
near(fastestHorizontalSpeed(pulse.map(p=>({...p,x:-p.x+17}))).speed,10);
near(fastestHorizontalSpeed(Array.from({length:20},(_,i)=>({time_ms:i*100,x:i%2}))).speed,0);
assert.throws(()=>fastestHorizontalSpeed(pulse.slice(0,1)));
assert.throws(()=>fastestHorizontalSpeed([{time_ms:0,x:0},{time_ms:100,x:1}]));

// Independent interpolation oracle for irregular schedules and tie order.
function referenceSpeed(points,window){
  const first=points[0].time_ms,last=points.at(-1).time_ms-window;
  const times=points.map(p=>p.time_ms);
  const starts=[...new Set([first,last,...times.flatMap(t=>[t,t-window])])]
    .filter(t=>t>=first&&t<=last).sort((a,b)=>a-b);
  const at=t=>{
    let i=0;
    while(i<points.length-2&&times[i+1]<=t)i++;
    const a=points[i],b=points[i+1];
    return a.x+(b.x-a.x)*(t-a.time_ms)/(b.time_ms-a.time_ms);
  };
  let start_ms=first,speed=-1;
  for(const start of starts){
    const value=Math.abs(at(start+window)-at(start))/(window/1000);
    if(value>speed){start_ms=start;speed=value;}
  }
  return {speed,start_ms,end_ms:start_ms+window};
}
assert.deepEqual(fastestHorizontalSpeed([{time_ms:-0,x:0},{time_ms:200,x:1}]),{speed:5,start_ms:0,end_ms:200});
let seed=42;
const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
for(let trial=0;trial<2000;trial++){
  let time=0,x=0;
  const points=Array.from({length:20},()=>({time_ms:time+=20+180*random(),x:x+=random()-.5}));
  const window=25+500*random();
  assert.deepEqual(fastestHorizontalSpeed(points,window),referenceSpeed(points,window));
}

const stale=(weapon,mode)=>`: stale data/horizontal_recoil.json snapshot for ${weapon} ${mode}; run python tools/calculate_horizontal_recoil.py`;
const source=JSON.parse(fs.readFileSync(new URL('../data/horizontal_recoil.json',import.meta.url)));
const audit=JSON.parse(fs.readFileSync(new URL('../data/horizontal_window_speed.json',import.meta.url)));
for(const r of source.rows)if(r.windows['20'].points){
  const p=fastestHorizontalSpeed(r.windows['20'].points);
  near(p.speed,audit.rows.find(a=>a.weapon_id===r.weapon_id&&a.mode===r.mode).metrics.windows['200'].fastest_speed,stale(r.weapon_id,r.mode));
}
const data=process.argv[2];
const read=name=>JSON.parse(fs.readFileSync(join(data,name)));
const input=data?{weapons:read('catalog.json').weapons.map(({id})=>({pack:read(`weapons/${id}.json`)}))}:
  JSON.parse(fs.readFileSync(new URL('../.scratch/horizontal-recoil/all-base-packs.json',import.meta.url)));
let chart=0,legacy=0,burst=0;
for(const {pack} of input.weapons)for(const mode of ['bd','sol','mp']) {
  const resolve=config=>curves.o(pack,config,mode),context={pack,mode,resolve,kernel,curves,calculate,request:{}};
  const preset=presets.recoil.create(context),c=preset.baseline;
  near(preset.score(c),100);
  if(c.pattern_model==='ads-chart-speed-tier-v2'){
    chart++;const [mh,mv]=c.random_multiplier;near(c.pattern,c.vertical_excursion*mv+c.horizontal_multiplier*c.horizontal_distance*mh);
    const expected=source.rows.find(r=>r.weapon_id===pack.weaponId&&r.mode===mode);
    const points=expected?.windows['20']?.points ??
      timedRecoil(pack,resolve([]),{},{mode,shot_count:20},{curves,kernel,calculate},{abstractProfile:true}).points;
    const state=kernel.u(pack,resolve([]),{mode,tacticalEffective:true,tunes:{}});
    const path=timedRecoil(pack,resolve([]),{},{mode,shot_count:20},{curves,kernel,calculate},{abstractProfile:true,state,pointsOnly:true});
    near(fastestHorizontalSpeed(path.points).speed,fastestHorizontalSpeed(points).speed,expected?stale(pack.weaponId,mode):'');
    // The score's chart points recover between shots.
    near(c.horizontal_speed,fastestHorizontalSpeed(recoveredPoints(pack,pack.handling.recoilProfiles[state.references.adsRecoilProfileId],path,
      state.value('GRecoil_H',1),state.value('GRecoil_V',1))).speed);
  } else if(c.pattern_model.includes('-trigger-')){
    burst++;
    assert.equal(c.horizontal_speed,undefined);
    assert.deepEqual(preset.weights,defaultRecoilWeights);
    assert.deepEqual(preset.objectiveNames,['ads_recoil','handling']);
    // Every weighted term raises the loss when it doubles (perceived recoil since 2026-12-21: camera scores shake2).
    for(const [term,field] of [['camera','shake2'],['kick','kick']])if(preset.weights[term]>0&&c[field]>0)assert(preset.score({...c,[field]:c[field]*2})>100,term);
    assert(preset.objectives({...c,ads_seconds:c.ads_seconds/2})[1]<100);
    const path=timedRecoil(pack,resolve([]),{},{mode},{curves,kernel,calculate},{abstractProfile:true});
    const single=path.fire_control.selectedFireMode==='Single';
    assert.equal(c.pattern_shots,single?1:path.fire_control.burstCount);
    if(c.pattern_model.endsWith('-chart-v2')){
      const state=kernel.u(pack,resolve([]),{mode,tacticalEffective:true,tunes:{}});
      const profile=pack.handling.recoilProfiles[state.references.adsRecoilProfileId];
      const points=calculate.screeningChartContract.trajectory({...profile,loop:undefined},state.value('GRecoil_H',1),
        state.value('GRecoil_V',1),true,c.pattern_shots);
      const ys=[0,...points.map(({y})=>y)],[mh,mv]=preset.randomMultiplier(state.references.adsRecoilProfileId);
      near(c.pattern,Math.max(...points.map(({x})=>Math.abs(x)))*mh+(Math.max(...ys)-Math.min(...ys))*mv);
    }
  } else legacy++;
}
// A burst repeats the single-shot value (recorded on the M16A4 and 93R, 2026-12-22), and single/burst recoil bonuses count.
if(data){
  const setup=(weapon,config=[])=>{
    const {pack}=input.weapons.find(r=>r.pack.weaponId===weapon),mode='sol',resolve=c=>curves.o(pack,c,mode);
    const preset=presets.recoil.create({pack,mode,resolve,kernel,curves,calculate,request:{}});
    return {pack,preset,raw:preset.raw(resolve(config),{})};
  };
  for(const weapon of ['18010000014','18070000006']){
    const {pack,preset}=setup(weapon),state=kernel.u(pack,curves.o(pack,[],'sol'),{mode:'sol',tacticalEffective:true,tunes:{}});
    const id=state.references.adsRecoilProfileId,{singleShot}=pack.handling.recoilProfiles[id];
    assert.equal(singleShot.verticalValues.length,1);
    const [mh,mv]=preset.randomMultiplier(id),shot=axis=>Math.abs(singleShot[axis+'Values'][0]*singleShot[axis+'Scale'])/10;
    near(preset.baseline.pattern,3*shot('horizontal')*mh+3*shot('vertical')*mv);
  }
  const {pack,preset,raw}=setup('18050000004',[{slotPath:'1',itemId:'13030000124'}]);
  const ordinary=kernel.u(pack,curves.o(pack,[{slotPath:'1',itemId:'13030000124'}],'sol'),{mode:'sol',tacticalEffective:true,tunes:{}});
  near(ordinary.value('GRecoil_V',1),1);
  near(raw.pattern,preset.baseline.pattern*0.84);
}
assert(chart>108);
assert(burst>0);
assert.equal(chart+legacy+burst,207);
// Parts the optimizer's fire-rate box excludes: rate, fire-mode and schedule changes, not a part whose rate effect is 0.
const timing=weapon=>fireTimingParts(input.weapons.find(r=>r.pack.weaponId===weapon).pack,'sol');
assert(timing('18010000014').includes('13130000169'));  // Silent Suppressor
assert(timing('18010000037').includes('13020000561'));  // AS Val burst barrel
assert(timing('18040000003').includes('13120000400'));  // firing schedule
assert(!timing('18010000014').includes('13030000109'));
assert(!input.weapons.some(r=>fireTimingParts(r.pack,'sol').includes('13020000572')));  // MCX LT barrel, rate +0%
const asVal=input.weapons.find(r=>r.pack.weaponId==='18010000037').pack;
for(const mode of ['bd','sol','mp']){
  const resolve=config=>curves.o(asVal,config,mode),stock=resolve([]);
  const barrel=resolve([{slotPath:'2',itemId:'13020000561'}]);
  assert(barrel.config.some(row=>row.itemId==='13020000561'));
  const modules={curves,kernel,calculate};
  const path=(build)=>timedRecoil(asVal,build,{},{mode,shot_count:20},modules,{abstractProfile:true});
  assert.equal(path(stock).fire_control.selectedFireMode,'Auto');
  assert(!path(barrel).fire_control.supportedModes.includes('Auto'));
  const preset=presets.recoil.create({pack:asVal,mode,resolve,request:{},...modules});
  for(const build of [stock,barrel]){
    const state=kernel.u(asVal,build,{mode,tacticalEffective:true,tunes:{}});
    const raw=preset.raw(build,{},state);
    assert.equal(raw.pattern_model,'legacy-multiplier-v1');
    assert.equal(raw.pattern,Math.hypot(state.value('GRecoil_H',1),state.value('GRecoil_V',1)));
    assert(Number.isFinite(preset.score(raw)));
  }
}
const pack=input.weapons.find(r=>r.pack.weaponId==='18010000001').pack;
const mode='bd',resolve=config=>curves.o(pack,config,mode);
const context={pack,mode,resolve,kernel,curves,calculate};
assert.deepEqual(presets.recoil.create({...context,request:{shot_count:5}}).baseline,
  presets.recoil.create({...context,request:{shot_count:40}}).baseline);
const small=structuredClone(pack);
// Preserve the real resolver/profile; simulate capacity only at the calculator boundary.
const smallCalculate=(...args)=>{
  const result=calculate(...args);result.current.weaponStats.magazineCapacity=10;return result;
};
const build=resolve([]),modules={curves,kernel,calculate:smallCalculate};
assert.equal(timedRecoil(small,build,{}, {mode,shot_count:20},modules).status,'unavailable');
assert.equal(timedRecoil(small,build,{}, {mode,shot_count:20},modules,{abstractProfile:true}).points.length,20);
assert.equal(presets.recoil.create({...context,calculate:smallCalculate,request:{}}).baseline.pattern_model,'ads-chart-speed-tier-v2');
console.log(`Speed boundaries, exact Python audit parity, all ${chart+legacy+burst} default evaluations pass`);
