import {addDetailedValues,ignoredStatIds} from './detailed_stat_values.mjs?v=45848ed07f39300c';
import {generate} from './optimizer_engine.mjs?v=45848ed07f39300c';
import {damageResponse,statResponse,tuneResponse} from './builder_stat_response.mjs?v=45848ed07f39300c';
import {statIds} from './optimizer_policy.mjs?v=45848ed07f39300c';
import {presets} from './optimizer_presets.mjs?v=45848ed07f39300c';
import {objectiveValues,validateObjective} from './custom_objective.mjs?v=45848ed07f39300c';
import {addGunStability} from './gun_stability.mjs?v=45848ed07f39300c';
import {convertedRecoilPlan,convertedRecoilPoints,pointSpan,recoilSpanShots} from './recoil_span.mjs?v=45848ed07f39300c';

// Damage per shot (per pellet) and pellets, which the calculator does not report: the mode's base damage (or a
// part's replacement damage profile) times the
// damage multipliers of ammo bound to mounted parts (sync_dfttk_database.py weapon_damage).
export function addWeaponDamage(pack, current, build, mode) {
  const base = pack.damageByMode?.[mode];
  if (!base) return;
  // A part that replaces the damage profile (MK47 barrels) is resolved by the calculator into references.
  const swapped = pack.combat?.damageProfiles?.[current.references?.damageProfileId];
  let damage = swapped?.baseDamage ?? base.flesh, armorDamage = swapped?.baseArmorDamage ?? base.armor;
  for (const {itemId} of build.mounted) {
    const ammo = pack.parts[itemId]?.boundAmmoByMode?.[mode];
    if (!ammo) continue;
    damage *= ammo.damageMultiplier ?? 1;
    armorDamage *= ammo.armorDamageMultiplier ?? 1;
  }
  Object.assign(current.weaponStats, {damage, armorDamage, pellets: base.pellets});
}

// The displayed 20-shot span and the replot of a converted Single-only weapon share tools/recoil_span.mjs with
// the Horizontal/Vertical recoil limits, so the shown value is the limited value.
function addRecoilSpans(recoil) {
  const points = recoil.adsTrajectory;
  const x = pointSpan(points, 'x'), y = pointSpan(points, 'y');
  if (x === undefined || y === undefined) return;
  recoil.adsHorizontalSpan = x;
  recoil.adsVerticalSpan = y;
}

function plotConvertedRecoil(pack, stats, chart, getValue) {
  const {base, current} = stats;
  const {recoil, references} = current;
  let value;
  for (const [key, profileId] of [
    ['trajectory', references.waistRecoilProfileId],
    ['adsTrajectory', references.adsRecoilProfileId],
  ]) {
    const profile = pack.handling.recoilProfiles[profileId];
    const plan = convertedRecoilPlan(profile, base.weaponStats.supportedFireModes, current.weaponStats.supportedFireModes);
    if (!chart || !plan) continue;
    value ??= getValue();
    recoil[key] = convertedRecoilPoints(chart.trajectory, profile, plan, value('GRecoil_H', 1), value('GRecoil_V', 1),
      recoil[key].length);
  }
}

export async function executeModel(input,modules) {
  if(input.action==='optimize')return generate(input,modules);
  if(input.action!=='evaluate')throw Error('Unknown action');
  const {curves,kernel,calculate}=modules;
  const {pack,request:r,shop,prices}=input;
  const build=curves.o(pack,r.config??[],r.mode);
  const tunes={};
  const controls=[];
  for(const mounted of build.mounted) for(const id of pack.parts[mounted.itemId]?.tuneIds??[]) {
    const control=curves.c(pack,mounted,id);
    if(!control||control.enabled===false) continue;
    const values=curves.n(control);
    const requested=r.tunes?.[mounted.slotPath]?.[id]??control.range.defaultValue;
    const value=Number.isFinite(requested)?values.find(v=>Math.abs(v-requested)<1e-6):undefined;
    if(value===undefined) throw Error('Invalid calibration position');
    (tunes[mounted.slotPath]??={})[id]=value;
    controls.push({slotPath:mounted.slotPath,itemId:mounted.itemId,id,control,values,value});
  }
  const shotCount=r.shot_count??recoilSpanShots;
  const stats=calculate(pack,{tacticalEffective:true,mode:r.mode,resolvedLoadout:build,tunes,preservePrecision:true,trajectoryShotCount:Math.max(shotCount,recoilSpanShots)});
  const equippedState=kernel.u(pack,build,{tacticalEffective:true,mode:r.mode,tunes});
  const {numeric,value}=equippedState;
  addDetailedValues(stats.current,pack,build,{mode:r.mode,tacticalEffective:true,tunes},{kernel,curves,calculate});
  addWeaponDamage(pack,stats.current,build,r.mode);
  addWeaponDamage(pack,stats.base,curves.o(pack,[],r.mode),r.mode);
  // The stock column of registry-only rows (weapon kick sizes).
  addDetailedValues(stats.base,pack,curves.o(pack,[],r.mode),{mode:r.mode,tunes:{}},{kernel,curves,calculate});
  plotConvertedRecoil(pack, stats, calculate.screeningChartContract, ()=>value);
  if(pack.firingKickProfile){
    const defaultBuild=curves.o(pack,[],r.mode);
    const defaultState=kernel.u(pack,defaultBuild,{mode:r.mode,tacticalEffective:false,tunes:{}});
    addGunStability(pack,stats.base,defaultState,modules);
    addGunStability(pack,stats.current,equippedState,modules);
  }
  for(const {recoil} of [stats.base,stats.current]){
    addRecoilSpans(recoil);
    for(const key of ['trajectory','adsTrajectory']){
      if(recoil[key]?.length>shotCount)recoil[key]=recoil[key].slice(0,shotCount);
    }
  }
  const effective_stats=Object.fromEntries(Object.entries(statIds).map(([key,id])=>[key,numeric.mainAttr[id]]));
  let optimization;
  if(r.preset!==undefined||r.weights!==undefined||r.objective_weights!==undefined){
    const preset=r.preset??'recoil';
    if(preset==='custom'){
      validateObjective(r.objective,pack);
      optimization={preset,objective:r.objective,objective_values:objectiveValues(r.objective,pack,r.mode,build,tunes,modules)};
    }else if(!Object.hasOwn(presets,preset))throw Error('Unknown optimizer preset');
    else{
      const scorer=presets[preset].create({pack,request:r,...modules,mode:r.mode,resolve:config=>curves.o(pack,config,r.mode)});
      const components=scorer.raw(build,tunes),loss=scorer.score(components);
      optimization={preset,weights:scorer.weights,components,loss,score:100-loss};
    }
  }
  let response_curve;
  if(r.response_stat!==undefined)response_curve=statResponse(pack,build,tunes,r.mode,r.response_stat,modules);
  else if(r.response_tune!==undefined)response_curve=tuneResponse(pack,build,tunes,r.mode,r.response_tune,controls,modules);
  else if(r.response_damage)response_curve=damageResponse(pack,stats.current);
  let comparisons;
  if(r.compare_slot!==undefined) {
    const slot=build.slots.find(s=>s.slotPath===r.compare_slot);
    if(!slot)throw Error('Unknown comparison socket');
    const compact=current=>Object.fromEntries(['panel','recoil','handling','stability','waist','weaponStats'].map(key=>[key,Object.fromEntries(Object.entries(current[key]??{}).filter(([,v])=>typeof v==='number'))]));
    comparisons=[];
    for(const itemId of ['',...slot.options]) {
      if(r.mode==='bd'&&shop.hiddenItemIds.includes(itemId))continue;
      const config=build.config.filter(c=>c.slotPath!==slot.slotPath&&!c.slotPath.startsWith(slot.slotPath+'/'));
      if(itemId)config.push({slotPath:slot.slotPath,itemId});
      const candidate=curves.o(pack,config,r.mode);
      if(itemId&&!candidate.mounted.some(m=>m.slotPath===slot.slotPath&&m.itemId===itemId)) {
        comparisons.push({itemId,available:false,reason:'Cannot mount with current parent/coupled selections'});continue;
      }
      const candidateTunes=Object.fromEntries(Object.entries(tunes).filter(([path])=>path!==slot.slotPath&&!path.startsWith(slot.slotPath+'/')));
      // Retain the exact tuning for the currently equipped option. Replacements
      // and their dependent sockets start from source defaults, as in the UI.
      const equipped=build.mounted.find(m=>m.slotPath===slot.slotPath&&m.source==='equipped');
      if((equipped?.itemId??'')===itemId) {
        comparisons.push({itemId,available:true,stats:compact(stats.current)});continue;
      }
      try {
        const options={tacticalEffective:true,mode:r.mode,tunes:candidateTunes};
        const current=calculate(pack,{...options,resolvedLoadout:candidate,preservePrecision:true,trajectoryShotCount:recoilSpanShots}).current;
        let candidateState;
        const resolveState=()=>candidateState??=kernel.u(pack,candidate,options);
        plotConvertedRecoil(pack,{base:stats.base,current},calculate.screeningChartContract,()=>resolveState().value);
        if(pack.firingKickProfile)addGunStability(pack,current,resolveState(),modules);
        addRecoilSpans(current.recoil);
        addWeaponDamage(pack,current,candidate,r.mode);
        comparisons.push({itemId,available:true,stats:compact(current)});
      }catch(error){comparisons.push({itemId,available:false,reason:error.message});}
    }
  }
  if(comparisons)for(const row of comparisons){
    const operations=kernel.c(pack,row.itemId,r.mode).filter(op=>op.scope==='TacticalEffective');
    if(operations.length)row.tactical={operations,included:kernel.l(pack,row.itemId,r.mode),stacking:'strongest_per_stat'};
  }
  const costs=r.mode==='bd'?shop.partCosts:prices;
  let total=0;const missing=[];
  for(const m of build.mounted.filter(m=>m.source==='equipped')) {
    if(!Number.isFinite(costs[m.itemId])) missing.push(m.itemId);else total+=costs[m.itemId];
  }
  return {build,stats,effective_stats,ignored_stat_ids:ignoredStatIds(pack),controls,tunes,comparisons,response_curve,optimization,display:pack.display.objects,cost:r.mode==='mp'||missing.length?null:total,missing,tier:shop.weapons[pack.weaponId],provenance:input.provenance};
}
