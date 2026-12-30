import {addDetailedValues,ignoredStatIds} from './detailed_stat_values.mjs?v=f0351753a80728cf';
import {generate} from './optimizer_engine.mjs?v=f0351753a80728cf';
import {damageResponse,statResponse,tuneResponse} from './builder_stat_response.mjs?v=f0351753a80728cf';
import {statIds} from './optimizer_policy.mjs?v=f0351753a80728cf';
import {presets} from './optimizer_presets.mjs?v=f0351753a80728cf';
import {objectiveValues,validateObjective} from './custom_objective.mjs?v=f0351753a80728cf';
import {pointSpan,recoilMultiplier,recoilPoints,recoilSpanShots} from './recoil_span.mjs?v=f0351753a80728cf';
import {fireTimingParts,timedRecoil} from './timed_recoil.mjs?v=f0351753a80728cf';
import {suppressorParts} from './optimizer_mounts.mjs?v=f0351753a80728cf';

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

// Display-only stats, not in the detailed-stat registry, so they are never limits or objectives: ADS time while airborne,
// and tactical aim (the offset-optic pose without a side sight). Tactical aim uses the ADS spread, unless the weapon has its
// own tactical spread row (bolt-action snipers); moving, crouching and jumping multiply it, up to the row's maximum.
export function addDisplayStats(pack, snapshot, mode) {
  const {handling, waist, references} = snapshot;
  const factor = pack.handling?.movementProfiles?.[references?.movementProfileId]?.airborneAdsTimeFactor;
  if (Number.isFinite(factor)) handling.airborneAdsTimeMs = Math.round(handling.adsTimeMs * factor);
  const aim = pack.weapon?.laserAim?.[mode];
  if (!aim) return;
  const spread = aim.spreadDegrees ?? waist.adsSpreadDeg;
  const scaled = scale => Math.min(spread * scale, aim.maximumDegrees ?? waist.aimMaxSpreadDeg ?? Infinity);
  waist.laserAimSpreadDeg = spread;
  waist.laserAimMovingSpreadDeg = scaled(aim.movingScale);
  waist.laserAimCrouchWalkSpreadDeg = scaled(aim.movingScale * aim.crouchScale);
  waist.laserAimAirborneSpreadDeg = scaled(aim.airborneScale);
}

// The displayed 20-shot span and the chart's points share tools/recoil_span.mjs with
// the Horizontal/Vertical recoil limits, so the shown value is the limited value.
function addRecoilSpans(recoil) {
  const points = recoil.adsTrajectory;
  const x = pointSpan(points, 'x'), y = pointSpan(points, 'y');
  if (x === undefined || y === undefined) return;
  recoil.adsHorizontalSpan = x;
  recoil.adsVerticalSpan = y;
}

// Redraws one snapshot's hip-fire and ADS charts under the fire modes its build has.
function plotRecoil(pack, snapshot, stockModes, state, {kernel, calculate}) {
  const trajectory = calculate.screeningChartContract?.trajectory;
  if (!trajectory) return;
  const {recoil, references} = snapshot, modes = snapshot.weaponStats.supportedFireModes;
  const [horizontal, vertical] = ['H', 'V'].map(axis => recoilMultiplier(state, modes, axis, kernel));
  for (const [key, id] of [['trajectory', references.waistRecoilProfileId], ['adsTrajectory', references.adsRecoilProfileId]]) {
    const profile = pack.handling.recoilProfiles[id];
    if (profile) recoil[key] = recoilPoints(trajectory, profile, stockModes, modes, horizontal, vertical, recoil[key].length);
  }
}

/** Fire rate at the start and once sustained while the trigger is held: different on a gun or part with a firing schedule. */
function fireRates(pack,build,mode,rpm,modules) {
  const run=timedRecoil(pack,build,{},{mode},modules,{abstractProfile:true}),{points}=run;
  if(!points||!run.fire_control.fireScheduleRules?.some(rule=>['firstShotsRpm','intervalScaleSequence'].includes(rule.mode)))return [rpm,rpm];
  return [1,points.length-1].map(i=>60000/(points[i].time_ms-points[i-1].time_ms));
}

/** Each part that changes how the gun fires: the purchases it needs (its parent part first), and the fire rate, the rates of
 * its firing schedule, the modes and whether the delay before the first shot is gone with those alone. Leaves out parts the gun or the shop does not offer. */
function fireOptions(pack,shop,mode,modules) {
  const {curves,calculate}=modules;
  const resolve=config=>curves.o(pack,config,mode),stock=resolve([]);
  const delay=build=>timedRecoil(pack,build,{},{mode},modules,{abstractProfile:true}).fire_control?.triggerDelayMs??0;
  const offered=id=>mode!=='bd'||!shop.hiddenItemIds.includes(id);
  const spot=(build,id)=>build.slots.find(slot=>slot.options.includes(id))?.slotPath;
  return fireTimingParts(pack,mode).filter(offered).flatMap(itemId=>{
    const place=config=>{const slotPath=spot(resolve(config),itemId);return slotPath&&[...config,{slotPath,itemId}];};
    let config=place([]);
    if(!config)for(const slot of stock.slots)for(const parent of slot.options.filter(offered))config??=place([{slotPath:slot.slotPath,itemId:parent}]);
    if(!config)return [];
    const {fireRateRpm,supportedFireModes}=calculate(pack,{tacticalEffective:true,mode,resolvedLoadout:resolve(config),tunes:{},preservePrecision:true}).current.weaponStats;
    return [{itemId,config,fireRateRpm,fire_rates:fireRates(pack,resolve(config),mode,fireRateRpm,modules),supportedFireModes,no_delay:delay(stock)>0&&delay(resolve(config))===0}];
  });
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
  const {numeric}=equippedState;
  addDetailedValues(stats.current,pack,build,{mode:r.mode,tacticalEffective:true,tunes},{kernel,curves,calculate});
  addWeaponDamage(pack,stats.current,build,r.mode);
  addWeaponDamage(pack,stats.base,curves.o(pack,[],r.mode),r.mode);
  // The stock column of registry-only rows (weapon kick sizes).
  addDetailedValues(stats.base,pack,curves.o(pack,[],r.mode),{mode:r.mode,tunes:{}},{kernel,curves,calculate});
  for(const snapshot of [stats.base,stats.current])addDisplayStats(pack,snapshot,r.mode);
  const stockModes=stats.base.weaponStats.supportedFireModes;
  const stockState=kernel.u(pack,curves.o(pack,[],r.mode),{tacticalEffective:true,mode:r.mode,tunes:{}});
  plotRecoil(pack,stats.base,stockModes,stockState,modules);
  plotRecoil(pack,stats.current,stockModes,equippedState,modules);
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
        plotRecoil(pack,current,stockModes,kernel.u(pack,candidate,options),modules);
        // Unit kick sizes, or the tooltip falls back to the legacy kick ratio (stat-definitions.js statRowPlan).
        addDetailedValues(current,pack,candidate,options,modules);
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
  // A pump entry (tools/client_packs.py pump_pack) reports its own id; itemId is the weapon item, for its picture.
  stats.itemId=pack.weaponId;stats.weaponId=pack.entryId??pack.weaponId;
  return {build,stats,effective_stats,ignored_stat_ids:ignoredStatIds(pack),fire_timing_parts:fireTimingParts(pack,r.mode),fire_rates:fireRates(pack,build,r.mode,stats.current.weaponStats.fireRateRpm,modules),...(r.fire_options&&{fire_options:fireOptions(pack,shop,r.mode,modules)}),laser_parts:Object.keys(pack.parts).filter(id=>kernel.l(pack,id,r.mode)),suppressor_parts:suppressorParts(pack,r.mode),controls,tunes,comparisons,response_curve,optimization,display:pack.display.objects,cost:r.mode==='mp'||missing.length?null:total,missing,tier:shop.weapons[pack.weaponId],provenance:input.provenance};
}
