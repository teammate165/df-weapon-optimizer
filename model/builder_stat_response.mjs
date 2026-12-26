// Response curves for the Workshop's chart dialog, one shape for three kinds: a main stat (the same effective-main-
// attribute intervention as build_stat_curves.mjs, holding the resolved equipment and calibration fixed), one
// calibration slider, and damage over distance.
import {addDetailedValues,detailedStatValues,ignoredStatIds} from './detailed_stat_values.mjs?v=8bbb1255f372bbe5';
import {detailedStats} from '../detailed-stats.mjs?v=8bbb1255f372bbe5';
const definitions={
 '3':[
  ['vertical','Vertical recoil','×','lower','raw','aimContinueVerticalRecoilScale'],['horizontal','Horizontal recoil','×','lower','raw','aimContinueHorizontalRecoilScale'],
  ['single_vertical','Single/burst vertical recoil','×','lower','raw','aimSingleVerticalRecoilScale'],['single_horizontal','Single/burst horizontal recoil','×','lower','raw','aimSingleHorizontalRecoilScale'],
  ['random_kick','Random weapon kick','×','lower','raw','randomKickIntensity'],['spring_kick','Spring weapon kick','×','lower','raw','springKickIntensity']],
 '5':[['ads','ADS time','ms','lower','handling','adsTimeMs'],['sprint_to_fire','Sprint to fire','ms','lower','handling','sprintToFireMs'],['ads_move','ADS movement speed','m/s','higher','handling','adsMoveSpeed']],
 '6':[['camera','Firing camera shake','×','lower','stability','fireCameraStability'],['breath','Breath sway','°','lower','stability','breathRangeDeg'],['hold','Hold-breath duration','s','higher','stability','holdBreathSeconds'],['held_recoil','Held recoil','×','lower','stability','holdBreathRecoilScale'],['hit','Hit sway','×','lower','stability','beHitScale'],['movement','Movement sway','×','lower','stability','moveStability']],
 '4':[['hip','Standing hip spread','°','lower','waist','hipSpreadDeg'],['maximum','Maximum hip spread','°','lower','waist','maxSpreadDeg'],['moving','Moving hip spread','°','lower','waist','legend','moving']],
};
// Registry stats (units) a main-stat curve adds, keyed 'detailed:<id>', and the × ratio series each set replaces, as
// on the stats cards. Replaced series stay in the response, flagged `replaced`: tests/test_builder_server.py pins the
// ratio series (keys, order, values) to the saved references in data/stat_curves/responses.json.
const registrySeries={
 '3':[[['horizontal','vertical'],['horizontal','vertical']],
  [['randomKickHorizontal','randomKickVertical','springKickHorizontal','springKickVertical'],['random_kick','spring_kick']]],
 '6':[[['adsCameraShakeVertical','adsCameraShakeHorizontal','hipCameraShakeVertical','hipCameraShakeHorizontal'],['camera']],
  [['hitCameraSway'],['hit']]],
};
const better=id=>detailedStats[id].direction==='max'?'lower':'higher';
const titles={'3':'Control','4':'Accuracy','5':'Handling','6':'Stability'};

export function statResponse(pack,build,tunes,mode,attribute,{calculate,kernel,curves}){
 const metrics=definitions[attribute];if(!metrics)throw Error('Unknown response stat');
 const reference=kernel.u(pack,build,{tacticalEffective:true,mode,tunes}),current=reference.numeric.mainAttr[attribute];
 const bucket=reference.numeric.buckets.get(`WeaponMainAttribute.MainAttrValues.${attribute}`);
 const scale=bucket?(1+bucket.multA)*bucket.multC:1;
 if(!Number.isFinite(current)||!Number.isFinite(scale)||scale===0)throw Error('Cannot isolate this main attribute');
 const min=Math.min(0,Math.floor(current-5)),max=Math.max(150,Math.ceil(current+20));
 const xs=[...new Set([...Array.from({length:max-min+1},(_,i)=>min+i),current,current-5,current+5,current+10])].sort((a,b)=>a-b);
 const ignored=new Set(ignoredStatIds(pack)),replaced=new Set(),ids=[];
 for(const [set,ratios] of registrySeries[attribute]??[])if(set.every(id=>!ignored.has(id))){ids.push(...set);ratios.forEach(key=>replaced.add(key));}
 const series=[...metrics.map(([key,label,unit,better])=>({key,label,unit,better,values:[]})),
  ...ids.map(id=>({key:'detailed:'+id,label:detailedStats[id].label,unit:detailedStats[id].unit,better:better(id),values:[]}))];
 // Silent walk speed: GMovement_SilentWalkSpeed on the movement profile's base (build_stat_curves.mjs).
 const movement=attribute==='5'?pack.handling.movementProfiles?.[kernel.u(pack,build,{tacticalEffective:true,mode,tunes}).references?.movementProfileId]:undefined;
 const silent=movement?.silentMoveSpeedCmPerSecond>0?{key:'silent_walk',label:'Silent walk speed',unit:'m/s',better:'higher',values:[]}:null;
 if(silent)series.push(silent);
 const effects=pack.effectsByItemId?.[pack.weaponId]?.[mode]??[];
 for(const x of xs){
  const probe={...pack,effectsByItemId:{...pack.effectsByItemId,[pack.weaponId]:{...pack.effectsByItemId[pack.weaponId],[mode]:[...effects,{operation:'StaticAttributeModify',target:`WeaponMainAttribute.MainAttrValues.${attribute}`,modifier:'Addend',value:(x-current)/scale,scope:'NONE'}]}}};
  const state=kernel.u(probe,build,{tacticalEffective:true,mode,tunes}),numeric=state.numeric;
  if(Math.abs(numeric.mainAttr[attribute]-x)>1e-7)throw Error('Main-attribute probe did not reach its requested value');
  for(const id of ['3','4','5','6'])if(id!==attribute&&numeric.mainAttr[id]!==reference.numeric.mainAttr[id])throw Error('Probe changed another main stat');
  const output=calculate(probe,{tacticalEffective:true,mode,resolvedLoadout:build,tunes,preservePrecision:true,trajectoryShotCount:2}).current;
  for(let i=0;i<metrics.length;i++){
   const value=metrics[i].slice(4).reduce((o,k)=>o?.[k],output);
   if(!Number.isFinite(value))throw Error('Unavailable curve metric: '+metrics[i][0]);
   series[i].values.push(value);
  }
  if(ids.length){
   const values=detailedStatValues(probe,mode,build,tunes,{calculate,kernel,curves},state,ids);
   for(const id of ids)series.find(s=>s.key==='detailed:'+id).values.push(values[id]);
  }
  if(silent)silent.values.push(state.value('GMovement_SilentWalkSpeed',movement.silentMoveSpeedCmPerSecond)/100);
 }
 if(attribute==='3')for(const axis of ['vertical','horizontal']){
  const a=series.find(s=>s.key===axis),b=series.find(s=>s.key==='single_'+axis);
  if(a.values.every((v,i)=>Math.abs(v-b.values[i])<1e-7))series.splice(series.indexOf(b),1);
  else a.label='Automatic '+axis+' recoil';
 }
 for(const s of series)if(replaced.has(s.key))s.replaced=true;
 return{kind:'stat',attribute_id:attribute,weapon_id:pack.weaponId,mode,title:titles[attribute]+' response',x_label:'Effective '+titles[attribute]+' points',x_unit:'pts',
  current_main:current,current_x:current,current_label:'Current',displayed_current:reference.numeric.displayAttr[attribute],xs,series,
  method:'One effective main stat varied; equipped parts, tuning and other main stats fixed',domain_note:'Exploratory point range; not an engine cap or a claim every value is attainable'};
}

// One calibration slider across its positions, everything else fixed. Series are the numeric stats (by path) that
// move; the Workshop labels them from builder/stat-definitions.js and drops paths it does not define.
export function tuneResponse(pack,build,tunes,mode,{slot,id},controls,modules){
 const control=controls.find(c=>c.slotPath===slot&&c.id===id);
 if(!control)throw Error('Unknown calibration slider');
 const groups=['panel','recoil','handling','stability','waist','weaponStats'],rows=[];
 for(const value of control.values){
  const probe={...tunes,[slot]:{...tunes[slot],[id]:value}};
  const current=modules.calculate(pack,{tacticalEffective:true,mode,resolvedLoadout:build,tunes:probe,preservePrecision:true,trajectoryShotCount:2}).current;
  addDetailedValues(current,pack,build,{mode,tacticalEffective:true,tunes:probe},modules);
  rows.push(current);
 }
 const paths=[];
 const walk=(object,path)=>{for(const [key,value] of Object.entries(object??{})){
  if(typeof value==='number')paths.push(path+key);else if(value&&typeof value==='object'&&!Array.isArray(value))walk(value,path+key+'.');}};
 for(const group of groups)walk(rows[0][group],group+'.');
 const at=(row,path)=>path.split('.').reduce((o,k)=>o?.[k],row);
 const series=paths.map(path=>({key:path,values:rows.map(row=>at(row,path))}))
  .filter(s=>s.values.every(Number.isFinite)&&s.values.some(v=>Math.abs(v-s.values[0])>1e-9));
 return{kind:'tune',weapon_id:pack.weaponId,mode,slot,id,xs:control.values,current_x:control.value,current_label:'Current',series};
}

// Damage over distance: full damage to the effective range, then each attenuation band's rate (bullet profile).
// shortcut: assumes the effective range ends inside the first band; re-check if a build pushes range past it.
export function damageResponse(pack,current){
 const {damage,armorDamage,pellets,validDamageRangeMeters:range}=current.weaponStats;
 const bullet=pack.combat.bulletProfiles?.[current.references.bulletProfileId];
 if(!Number.isFinite(damage)||!bullet)throw Error('No damage data for this weapon');
 const bands=bullet.attenuationDistancesCm.map((cm,i)=>[cm/100,bullet.attenuationRates[i]]);
 const rate=m=>m<=range?1:(bands.find(([to])=>m<=to)??bands.at(-1))[1];
 const xs=Array.from({length:Math.max(150,Math.ceil(range/50)*50+50)+1},(_,i)=>i);
 const series=[{key:'damage',label:pellets>1?'Damage per pellet':'Damage',unit:'pts',better:'higher',values:xs.map(m=>damage*rate(m))}];
 if(armorDamage>0)series.push({key:'armor',label:'Armor damage',unit:'pts',better:'higher',values:xs.map(m=>armorDamage*rate(m))});
 return{kind:'damage',weapon_id:pack.weaponId,title:'Damage over distance',x_label:'Distance (m)',x_unit:'m',xs,current_x:range,current_label:'Effective range',series};
}
