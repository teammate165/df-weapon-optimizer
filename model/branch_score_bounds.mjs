import {sourceChartCoefficients} from './timed_recoil.mjs?v=21eb9293a971b3f8';
import {kickScoreLower} from './kick_score.mjs?v=21eb9293a971b3f8';
import {kickScoreTargets,nativeTimingTargets,branchScoreTargets as targets,branchChartTargets,branchRecoilTargets,branchShakeKickTargets,branchKickTargets,branchFireTargetPattern as fireTarget} from './stat_targets.mjs?v=21eb9293a971b3f8';
import {createFiniteKickMinimum,finiteProductValues,fixedKickFactors,foldedAddGroups,foldedProductGroups,nativeCurveRange} from './branch_native_ranges.mjs?v=21eb9293a971b3f8';
import {fastestHorizontalSpeed,horizontalSpeedMultiplier} from './horizontal_speed.mjs?v=21eb9293a971b3f8';

// Outward-enclosed real arithmetic, including an allowance for native fold
// regrouping. Unknown/nonfinite source inputs decline pruning altogether.
const point=x=>[x,x],hull=(a,b)=>[Math.min(a[0],b[0]),Math.max(a[1],b[1])];
const widen=a=>{if(a.some(x=>!Number.isFinite(x)||Math.abs(x)>1e12))throw Error('Unsafe branch interval');const e=4096*Number.EPSILON*Math.max(1,...a.map(Math.abs));return [a[0]-e,a[1]+e];};
const add=(a,b)=>widen([a[0]+b[0],a[1]+b[1]]);
const mul=(a,b)=>{const v=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];return widen([Math.min(...v),Math.max(...v)]);};
const absoluteMin=a=>a[0]<=0&&a[1]>=0?0:Math.min(Math.abs(a[0]),Math.abs(a[1]));
const main=['2','3','4','5','6'],stat=id=>'WeaponMainAttribute.MainAttrValues.'+id;
const fields=['addend','multA','multC'];
// fireTarget (branchFireTargetPattern) disagrees with nativeTimingTargets
// (no ChamberTime; extra fire-mode targets); see stat_targets.mjs.
const handlingMain=stat('5');

function exactMainAddend(atoms) {
 if(!atoms)return 0;
 if(atoms.multA.length||atoms.multC.length||atoms.initial.length||
  atoms.addend.some(([lo,hi])=>lo!==hi||!Number.isSafeInteger(lo)||Math.abs(lo)>1e6))throw Error('Nonadditive main stat');
 return atoms.addend.reduce((sum,[value])=>sum+value,0);
}

const noMainAddends={handling:0,values:[0,0]};
function handlingConditionedMains(options,base,minimum,mains) {
 for(const [axis,id] of ['3','6'].entries()){
  if(!mains[id])continue;
  let [lo,hi]=mains[id];
  // For H >= minimum, C - kH + k*minimum <= C <= C + kH - k*minimum.
  // Optimize those linear forms over a superset of legal, one-per-slot choices.
  // Integer factors and contributions keep these relaxations exact.
  for(const [factor,weight] of [[2,1],[1,1],[1,2]]){
   let lower=factor*base.values[axis]-weight*(base.handling-minimum);
   let upper=factor*base.values[axis]+weight*(base.handling-minimum);
   for(const group of options){
    let a=Infinity,b=-Infinity;
    for(const row of group){
     const value=factor*row.values[axis],handling=weight*row.handling;
     a=Math.min(a,value-handling);b=Math.max(b,value+handling);
    }
    lower+=a;upper+=b;
   }
   lo=Math.max(lo,Math.ceil(lower/factor));hi=Math.min(hi,Math.floor(upper/factor));
  }
  if(lo>hi)return false;
  if(lo!==mains[id][0]||hi!==mains[id][1])mains[id]=[lo,hi];
 }
 return true;
}

function curveRange(curve,input,curves){
 const points=[...curve.points??[]].sort((a,b)=>a.inputValue-b.inputValue);
 if(!points.length)throw Error('Missing branch curve');
 const values=[curves.r(curve,input[0]),curves.r(curve,input[1])];
 for(let i=0;i<points.length;i++){
  const p=points[i],q=points[i+1];
  if(p.inputValue>=input[0]&&p.inputValue<=input[1])values.push(p.outputValue);
  if(q&&p.interpolationMode==='RCIM_Cubic'&&q.inputValue>=input[0]&&p.inputValue<=input[1]){
   const width=q.inputValue-p.inputValue;
   if(width<=0)continue;
   // Restrict the Bezier hull to the actual input interval. Keeping the whole
   // segment's hull is safe but far too loose even for fully determined stats.
   const controls=[p.outputValue,p.outputValue+width*p.leaveTangent/3,q.outputValue-width*q.arriveTangent/3,q.outputValue];
   const split=(v,t)=>{const lerp=(a,b)=>a+(b-a)*t,a=lerp(v[0],v[1]),b=lerp(v[1],v[2]),c=lerp(v[2],v[3]),d=lerp(a,b),e=lerp(b,c),f=lerp(d,e);return [[v[0],a,d,f],[f,e,c,v[3]]];};
   const lo=Math.max(0,(input[0]-p.inputValue)/width),hi=Math.min(1,(input[1]-p.inputValue)/width);
   let restricted=lo>=1?[q.outputValue]:split(controls,lo)[1];
   if(lo<1&&hi<1)restricted=split(restricted,(hi-lo)/(1-lo))[0];
   const error=8192*Number.EPSILON*Math.max(1,...controls.map(Math.abs));
   values.push(Math.min(...restricted)-error,Math.max(...restricted)+error);
  }
 }
 if(values.some(x=>typeof x!=='number'||!Number.isFinite(x)))throw Error('Unsupported branch curve');
 return widen([Math.min(...values),Math.max(...values)]);
}

function nativeTimingVariantOrders(paths, limit = 64) {
 const variants=[];
 function visit(order,occupied,mask){
  if(variants.length>=limit)throw Error('Too many native timing orders');
  variants.push({order,mask});
  for(const [index,path] of paths.entries()){
   if(occupied.has(path))continue;
   visit([...order,index],new Set([...occupied,path]),mask|1<<index);
  }
 }
 visit([],new Set(),0);
 return variants;
}

// Bounds the native binary64 execution, rather than its real-arithmetic
// approximation. Endpoints use the same ordered operations as the source.
export function createNativeChartInterval(profile, times, coefficients) {
 const count=times.length,windowMs=200;
 if(!count||times.at(-1)-windowMs<times[0]||
    times.some((time,i)=>!Number.isFinite(time)||(i>0&&time<=times[i-1])))throw Error('Invalid chart timeline');
 const [xCoefficients,yCoefficients]=coefficients??['horizontal','vertical']
  .map(axis=>sourceChartCoefficients(profile,count,axis));
 const round=value=>Math.round((value+2**-52)*1e5)/1e5;
 const xLower=new Float64Array(count),xUpper=new Float64Array(count);
 const yLower=new Float64Array(count),yUpper=new Float64Array(count);
 function positions(coefficients,range,vertical,low,high){
  let lo=0,hi=0;
  for(let i=0;i<count;i++){
   const coefficient=coefficients[i];
   const a=coefficient*range[0]/10,b=coefficient*range[1]/10;
   const lower=Math.min(a,b),upper=Math.max(a,b);
   lo=vertical?lo-upper:lo+lower;
   hi=vertical?hi-lower:hi+upper;
   low[i]=round(lo);high[i]=round(hi);
   if(!Number.isFinite(low[i])||!Number.isFinite(high[i]))throw Error('Nonfinite chart enclosure');
  }
 }
 const first=times[0],last=times.at(-1)-windowMs,starts=new Set([first,last]);
 for(const time of times)for(const start of [time,time-windowMs])if(start>=first&&start<=last)starts.add(start);
 function locate(t){
  let i=0;while(i<count-2&&times[i+1]<=t)i++;
  return {i,offset:t-times[i],duration:times[i+1]-times[i]};
 }
 const windows=[...starts].map(time=>[locate(time),locate(time+windowMs)]);
 // Each unrounded point is linear in the same multiplier. Keep that
 // multiplier shared through both interpolations and the subtraction.
 let coefficientMass=0,cumulative=0;
 const slopes=xCoefficients.map(coefficient=>{
  coefficientMass+=Math.abs(coefficient);
  cumulative+=coefficient;
  return cumulative/10;
 });
 const windowSlope=({i,offset,duration})=>
  slopes[i]+(slopes[i+1]-slopes[i])*offset/duration;
 const peakSlope=Math.max(...windows.map(([start,end])=>
  Math.abs(windowSlope(end)-windowSlope(start))));
 const correlatedSpeedSupported=count<=64&&Number.isFinite(coefficientMass)&&Number.isFinite(peakSlope)&&
  windows.every(window=>window.every(({offset,duration})=>
   duration>=1&&duration<=1e12&&offset>=0&&offset<=duration));
 let verticalMass=0,verticalSum=0;
 const verticalSlopes=yCoefficients.map(coefficient=>{
  verticalMass+=Math.abs(coefficient);
  verticalSum-=coefficient;
  return verticalSum/10;
 });
 const verticalSlopeSpan=Math.max(...verticalSlopes)-Math.min(...verticalSlopes);
 function correlatedSpeed(horizontal){
  const magnitude=Math.max(Math.abs(horizontal[0]),Math.abs(horizontal[1]));
  const scale=Math.max(1,coefficientMass)*magnitude;
  if(!correlatedSpeedSupported||!Number.isFinite(scale)||scale>1e12)return 0;
  // Each endpoint contributes up to half a five-decimal unit. The
  // remaining allowance covers both ordered sums (up to 64 terms),
  // rounding arithmetic, both interpolations, subtraction and division.
  const error=4096*Number.EPSILON*Math.max(1,scale);
  return Math.max(0,(peakSlope*absoluteMin(horizontal)-1e-5-error)/(windowMs/1000));
 }
 function interpolateLower({i,offset,duration}){
  return xLower[i]+(xLower[i+1]-xUpper[i])*offset/duration;
 }
 function interpolateUpper({i,offset,duration}){
  return xUpper[i]+(xUpper[i+1]-xLower[i])*offset/duration;
 }
 function verticalLower(vertical){
  positions(yCoefficients,vertical,true,yLower,yUpper);
  let verticalMax=-Infinity,verticalMin=Infinity;
  for(let i=0;i<count;i++){
   verticalMax=Math.max(verticalMax,yLower[i]);verticalMin=Math.min(verticalMin,yUpper[i]);
  }
  const independent=Math.max(0,verticalMax-verticalMin);
  if(vertical[0]===vertical[1]||count>64)return independent;
  const scale=Math.max(1,verticalMass)*Math.max(Math.abs(vertical[0]),Math.abs(vertical[1]));
  if(!Number.isFinite(scale)||scale>1e12||!Number.isFinite(verticalSlopeSpan))return independent;
  const error=1e-5+4096*Number.EPSILON*Math.max(1,scale);
  return Math.max(independent,verticalSlopeSpan*absoluteMin(vertical)-error);
 }
 function horizontalLower(horizontal){
  positions(xCoefficients,horizontal,false,xLower,xUpper);
  let distance=0;
  for(let i=0;i<count;i++)distance=Math.max(distance,absoluteMin([xLower[i],xUpper[i]]));
  let speed=horizontal[0]===horizontal[1]?0:correlatedSpeed(horizontal);
  for(const [start,end] of windows){
   const lower=interpolateLower(end)-interpolateUpper(start);
   const upper=interpolateUpper(end)-interpolateLower(start);
   speed=Math.max(speed,absoluteMin([lower,upper])/(windowMs/1000));
  }
  return {speed,weightedDistance:horizontalSpeedMultiplier(speed)*distance};
 }
 return {horizontalLower,verticalLower,lower(horizontal,vertical){
  const {speed,weightedDistance}=horizontalLower(horizontal);
  return {speed,pattern:verticalLower(vertical)+weightedDistance};
 }};
}

// Relax the remaining-price constraint with nonnegative multipliers. Each
// option supplies an entire socket's addends, so the bound can no longer
// collect independently selected upgrades whose combined price is too high.
function budgetedAddendRange(groups, allowance, original) {
 const denominator=64;
 let lower=original[0],upper=original[1];
 for(const multiplier of [1,2,4,8,16,32,64]){
  let min=-multiplier*allowance,max=multiplier*allowance;
  for(const group of groups){
   let lo=Infinity,hi=-Infinity;
   for(const {cost,range} of group){
    const penalty=cost*multiplier;
    lo=Math.min(lo,range[0]*denominator+penalty);
    hi=Math.max(hi,range[1]*denominator-penalty);
   }
   min+=lo;max+=hi;
  }
  if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max))return original;
  lower=Math.max(lower,Math.ceil(min/denominator));
  upper=Math.min(upper,Math.floor(max/denominator));
 }
 return lower<=upper?[lower,upper]:original;
}

// Integer-addend fold (performance only). It is used for a target when every
// atom the target can receive is a safe-integer Addend (no Mult_A, Mult_C or
// initial) and the summed magnitudes of all those atoms stay below 2^52.
// Then every partial sum either native fold forms (short or regrouped) is an
// exact binary64 integer, so foldedAddGroups returns exactly
// [static + sum of group minima, static + sum of group maxima], where an
// optional group also offers the empty alternative 0. Mult_A folds to [0,0]
// and Mult_C to [1,1]. tests/integer_addend_fold.mjs checks the equality.
// groups: [[{index, atoms}]], atoms = {addend,multA,multC,initial} or undefined.
export function integerAddendPlan(staticAtoms,groups){
 const additive=atoms=>!atoms||!(atoms.multA?.length||atoms.multC?.length||atoms.initial?.length)&&
  (atoms.addend??[]).every(atom=>atom.every(Number.isSafeInteger));
 if(!additive(staticAtoms)||groups.some(rows=>rows.some(row=>!additive(row.atoms))))return null;
 let magnitude=0;
 const sums=atoms=>{let lo=0,hi=0;for(const atom of atoms?.addend??[]){lo+=atom[0];hi+=atom[1];magnitude+=Math.max(Math.abs(atom[0]),Math.abs(atom[1]));}return [lo,hi];};
 const groupStart=new Int32Array(groups.length+1),rowIndex=[],rowLo=[],rowHi=[];
 groups.forEach((rows,g)=>{groupStart[g]=rowIndex.length;for(const row of rows){const [lo,hi]=sums(row.atoms);rowIndex.push(row.index);rowLo.push(lo);rowHi.push(hi);}});
 groupStart[groups.length]=rowIndex.length;
 const [staticLo,staticHi]=sums(staticAtoms);
 // Each partial magnitude sum below 2^52 is exact, and rounding is monotone.
 if(!(magnitude<2**52))return null;
 return {groupStart,rowIndex:Int32Array.from(rowIndex),rowLo:Float64Array.from(rowLo),rowHi:Float64Array.from(rowHi),staticLo,staticHi};
}
// act[index]: 0 absent, 1 optional, 2 required. Same occupancy error as the general fold.
export function integerAddendFold(plan,act){
 let lo=plan.staticLo,hi=plan.staticHi;
 const {groupStart,rowIndex,rowLo,rowHi}=plan;
 for(let g=0;g<groupStart.length-1;g++){
  let required=-1,glo=0,ghi=0;
  for(let r=groupStart[g];r<groupStart[g+1];r++){
   const code=act[rowIndex[r]];
   if(code===2){if(required>=0)throw Error('Inconsistent branch occupancy');required=r;}
   else if(code===1){if(rowLo[r]<glo)glo=rowLo[r];if(rowHi[r]>ghi)ghi=rowHi[r];}
  }
  if(required>=0){lo+=rowLo[required];hi+=rowHi[required];}else{lo+=glo;hi+=ghi;}
 }
 return [lo,hi];
}

export function createBranchScoreBound({pack,request,compiled,kernel,curves,calculate,preset,calibrationRanges=null,kickCalibrationTable=null,nativeChartIntervals=false,nativeStatIntervals=false,discreteStatCurves=false,nativeContexts=false,portableScore=false,budgetMainStats=false,variableNormLower=null,patternOnly=false,nativeTimingOrders=false,maxEntries=2048,maxKeyChars=256*1024,refreshCache=false,reserveMountCache,onUnsupported=null,diagnoseComponents=false,statFeasibility=null,jointHandling=false,errors=null}){
 const certificate=preset.branchScoring,c=kernel.u?.screeningStateContract,chart=calculate?.screeningChartContract,plan=preset.solverPlan,mode=request.mode;
 if(c?.version!==1||c.evaluate!==kernel.u||certificate?.raw!==preset.raw||certificate?.score!==preset.score||certificate?.objectives!==preset.objectives||request.firing==='spam'||!['agility','recoil'].includes(plan?.kind))return null;
 if(!statFeasibility&&plan.triggerPattern&&(!nativeStatIntervals||!portableScore||!preset.triggerPattern))return null;
 if(!statFeasibility&&preset.normVersion&&preset.normVersion!=='native-math-hypot'&&!portableScore)return null;
 if(!statFeasibility&&plan.kind==='recoil'&&plan.chartPattern&&(chart?.calculate!==calculate||chart.version!==1||!['s','r','n','t','d','u'].every(k=>chart.kernel?.[k]===kernel[k])))return null;
 if(patternOnly&&(!plan.chartPattern||!nativeChartIntervals||!nativeStatIntervals||!nativeContexts))return null;
 const stats={supported:true,evaluations:0,cache_hits:0,declined:0,entries_peak:0,key_chars_peak:0,saturated:false};
 if(discreteStatCurves)stats.discrete_norms=0;
 // Targets whose mapped values feed the finite norm minimum (mappedNorm below).
 const finiteNormTargets=new Set(discreteStatCurves&&portableScore?(plan.chartPattern?branchShakeKickTargets:branchRecoilTargets):[]);
 for(const n of [maxEntries,maxKeyChars])if(!Number.isSafeInteger(n)||n<0)throw Error('Branch cache limits must be nonnegative safe integers');
 const cache=new Map();let chars=0;
 if(refreshCache)stats.evictions=0;
 try{
  const opts={mode,tacticalEffective:true,tunes:{},includeAmmo:false,ammoItemId:null},base=c.collect(pack,{mounted:[]},opts),baseNumeric=c.numeric(pack,base.operations),baseRefs=c.references(pack,mode,base.operations,null),baseTargets=c.targets(pack,baseRefs);
  if(portableScore&&(!nativeStatIntervals||plan.kind!=='recoil'||plan.chartPattern&&!nativeContexts))
   throw Error('Portable score requires guarded native recoil enclosures');
  if(nativeContexts&&(!nativeChartIntervals||!pack.weapon.fireControl.sdkTiming||request.ammoItemId))
   throw Error('Unsupported native timing contract');
  if(base.operations.some(op=>op.scope==='TacticalEffective'))throw Error('Conditional weapon operations');
  // The kick score (tools/kick_score.mjs) also reads the four axis scales; the legacy kick only the two kick scales.
  const kickCoefficients=!statFeasibility&&!patternOnly&&plan.kind==='recoil'?preset.kickCoefficients??null:null;
  const scoreTargets=statFeasibility?.targets??(patternOnly?branchChartTargets:plan.kind==='recoil'?(kickCoefficients?[...branchRecoilTargets,...kickScoreTargets.filter(t=>!branchRecoilTargets.includes(t))]:branchRecoilTargets):targets),wanted=new Set(scoreTargets),items=new Map(),paths=new Map(),profiles=new Set([baseRefs.adsRecoilProfileId]),spreads=new Set([baseRefs.waistSpreadProfileId]);
  const handlingFloor=request.minimum_stats?.handling;
  const conditionHandling=jointHandling&&nativeStatIntervals&&calibrationRanges&&!statFeasibility&&!patternOnly&&Number.isFinite(handlingFloor);
  if(conditionHandling)wanted.add(handlingMain);
  const mappings=[],mappingCounts=new Map();
  const aliasFanout=Math.max(3,...main.map(id=>((pack.attributeRules?.weaponOverrides?.[id]||pack.attributeRules?.defaults?.[id])?.directRuleTargets?.length??0)+3));
  if(aliasFanout>64)throw Error('Excessive numeric alias fanout');
  for(const id of main)for(const map of (pack.attributeRules?.weaponOverrides?.[id]||pack.attributeRules?.defaults?.[id])?.curveMappings??[]){
   if(!statFeasibility&&(fireTarget.test(map.target)||(nativeContexts&&nativeTimingTargets.has(map.target))))throw Error('Stat-dependent firing schedule');
   if(scoreTargets.includes(map.target)&&pack.curves?.[map.curveIds?.[mode]]){
    if(!statFeasibility&&nativeStatIntervals&&!['DeltaMapping','DeltaMappingThenScale'].includes(map.mappingType))throw Error('Unproved native mapping');
    const curve=pack.curves[map.curveIds[mode]];
    const delta=map.mappingType.startsWith('Delta'),neutral=map.mappingType==='DeltaMapping'?0:1;
    const reference=delta&&!pack.weapon.attributes.independentCurve?[...curve.points??[]]
     .filter(p=>Math.abs(p.outputValue-neutral)<1e-9)
     .sort((a,b)=>Math.abs(a.inputValue)-Math.abs(b.inputValue))[0]?.inputValue||0:0;
    mappings.push({id,map,curve,delta,reference,values:new Map()});wanted.add(stat(id));
    mappingCounts.set(map.target,(mappingCounts.get(map.target)??0)+1);
   }
  }
  function rawBuckets(operations){
   const buckets=new Map();
   for(const op of operations){
    if(!['StaticAttributeModify','StaticAttributeReplace'].includes(op.operation))continue;
    const value=Number(op.value);if(!Number.isFinite(value))continue;
    const match=/^WeaponMainAttribute\.MainAttrValues\.(\d+)$/.exec(op.target);
    const rule=match&&(pack.attributeRules?.weaponOverrides?.[match[1]]||pack.attributeRules?.defaults?.[match[1]]);
    const mapped=new Set((rule?.curveMappings??[]).map(row=>row.target));
    const targets=[op.target,...(rule?.directRuleTargets??[]).filter(target=>!mapped.has(target))];
    if(op.target==='GBullet_OnlyRange')targets.push('GBullet_Range');
    if(op.target==='SprintToFireSpeed')targets.push('GSprintToFireTime');
    for(const target of targets){
     if(!wanted.has(target))continue;
     if(!buckets.has(target))buckets.set(target,{addend:[],multA:[],multC:[],initial:[]});
     const bucket=buckets.get(target),optional=op.scope==='TacticalEffective';
     if(op.modifier==='Initial'||op.modifier==='final')bucket.initial.push(value);
     else if(op.modifier==='Addend'||op.modifier==='Mult_A'){
      bucket[op.modifier==='Addend'?'addend':'multA'].push(optional?hull(point(0),point(value)):point(value));
     }else if(op.modifier==='Mult_C')bucket.multC.push(optional?hull(point(1),point(value)):point(value));
    }
   }
   return buckets;
  }
  const baseAtoms=nativeStatIntervals?rawBuckets(base.operations):null;
  const kickAxes=branchKickTargets;
  const kickMappings=mappings.filter(({map})=>kickAxes.includes(map.target));
  const [kickMap, pairedKickMap]=kickMappings;
  const behavior=pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId];
  const fixedKickBase=kickCalibrationTable&&portableScore&&discreteStatCurves&&fixedKickFactors(baseAtoms);
  const hasKickAlias=fixedKickBase&&['defaults','weaponOverrides'].some(group=>
   Object.values(pack.attributeRules?.[group]??{}).some(rule=>
    rule?.directRuleTargets?.some(target=>kickAxes.includes(target))));
  const finiteKick=!kickCoefficients&&fixedKickBase&&fixedKickBase.length===0&&c.policy==='strongest_per_stat_v1'&&
   kickMappings.length===2&&kickMap.id===pairedKickMap.id&&kickMap.curve===pairedKickMap.curve&&
   kickMap.reference===pairedKickMap.reference&&kickMap.map.mappingType==='DeltaMappingThenScale'&&
   pairedKickMap.map.mappingType==='DeltaMappingThenScale'&&
   kickAxes.every(axis=>mappingCounts.get(axis)===1)&&!hasKickAlias
   ?createFiniteKickMinimum(preset.norm??Math.hypot,behavior?.kickScales?.randomKickScale??1,
     behavior?.kickScales?.springKickScale??1):null;
  if(finiteKick)stats.finite_kick_bounds=0;
  // With the pinned SDK scorer, mounts can affect timing through these
  // numeric targets or source special-fire overrides. Test aliases through
  // the native one-operation fold rather than inspecting raw names alone.
  function writesTiming(operation){
   return [...c.numeric(pack,[operation]).buckets.keys()].some(target=>nativeTimingTargets.has(target));
  }
  // Items that inherit or replace the weapon's firing schedule (special fire), e.g. M249 and M250 magazines.
  const specialTiming=nativeTimingOrders&&Object.values(pack.combat?.specialFire?.itemOverrides??{})
   .some(override=>['inherit','replace'].includes(override.schedulePolicy));
  const featureItems=new Set(),semantics=new Map();
  for(const node of compiled.nodes){
   if(node.active===0)continue;
   let data=items.get(node.item);
   if(!data){
    const operations=c.collect(pack,{mounted:[{itemId:node.item,slotPath:node.path}]},opts).operations.slice(base.operations.length);
    if(operations.length>256)throw Error('Excessive per-part operations');
    const values=operations.filter(op=>op.operation==='StaticAttributeModify'||wanted.has(op.target)).map(op=>Number(op.value)).filter(Number.isFinite);
    if(values.some(v=>Math.abs(v)>1e6))throw Error('Unsafe operation magnitude');
    const foldError=4096*Number.EPSILON*Math.max(1,operations.length*aliasFanout)*Math.max(1,values.reduce((sum,v)=>sum+Math.abs(v)*aliasFanout,0));
    const all=c.numeric(pack,operations).buckets,ordinary=c.numeric(pack,operations.filter(o=>o.scope!=='TacticalEffective')).buckets;
    const buckets=new Map();
    for(const target of wanted){
     const a=all.get(target),b=ordinary.get(target);if(!a&&!b)continue;
     const bucket={};
     for(const field of fields){
      const fallback=field==='multC'?1:0,range=hull(point(a?.[field]??fallback),point(b?.[field]??fallback));
      const error=foldError*Math.max(1,...range.map(Math.abs));bucket[field]=widen([range[0]-error,range[1]+error]);
     }
     bucket.initial=[a?.initial,b?.initial].filter(v=>v!==undefined);
     if(bucket.initial.length||fields.some(field=>bucket[field].some(v=>v!==(field==='multC'?1:0))))buckets.set(target,bucket);
    }
    const atoms=nativeStatIntervals?rawBuckets(operations):null;
    const identity=JSON.stringify(nativeStatIntervals?[...atoms]:[...buckets]);
    if(!semantics.has(identity))semantics.set(identity,semantics.size+1);
    data={operations,buckets,atoms,semantic:semantics.get(identity),
     kickFactors:finiteKick?fixedKickFactors(atoms):undefined};items.set(node.item,data);
    if(nativeContexts){
     const override=pack.combat?.specialFire?.itemOverrides?.[node.item];
     // A fire-rate-only base modifier (the M250 Monolith Magazine) feeds the native timeline below.
     const fireRateOnly=Number.isFinite(override?.baseStatModifiers?.fireRate)&&override.baseStatModifiers.fireRate>-1&&
      Object.keys(override.baseStatModifiers).every(key=>key==='fireRate');
     if(override&&(!specialTiming||!['inherit','replace'].includes(override.schedulePolicy)||
      Object.keys(override).some(key=>!['weaponId','schedulePolicy','requiresItemIds','fireScheduleRules'].includes(key)&&!(key==='baseStatModifiers'&&fireRateOnly))||
      (override.fireScheduleRules??[]).some(rule=>rule.mode!=='intervalScaleSequence')))
      throw Error('Special-fire override requires separate coverage');
     if(operations.some(writesTiming))featureItems.add(node.item);
     if(operations.some(op=>op.scope==='TacticalEffective'&&
      (writesTiming(op)||op.target==='AimingId.RecoilId')))throw Error('Conditional context writer');
    }else if(!statFeasibility&&operations.some(o=>fireTarget.test(o.target)))featureItems.add(node.item);
   }
   const ranges=calibrationRanges?.(node);
   const kickTable=finiteKick?kickCalibrationTable(node):undefined;
   if(ranges?.size){
    const buckets=new Map(data.buckets);
    for(const [target,range] of ranges){
     const field=statFeasibility?.fields?.[target]??'multA';
     if(!wanted.has(target)||!scoreTargets.includes(target))throw Error('Unsupported calibration target');
     const previous=buckets.get(target)??{addend:point(0),multA:point(0),multC:point(1),initial:[]};
     buckets.set(target,{...previous,[field]:add(previous[field],range)});
    }
    const atoms=nativeStatIntervals?new Map(data.atoms):null;
    if(atoms)for(const [target,range] of ranges){
     const field=statFeasibility?.fields?.[target]??'multA';
     const old=atoms.get(target)??{addend:[],multA:[],multC:[],initial:[]};
     atoms.set(target,{...old,[field]:[...old[field],range]});
    }
    const identity=JSON.stringify([nativeStatIntervals?[...atoms]:[...buckets],
     kickTable===null?'unsupported':kickTable?.id??null, data.kickFactors??null]);
    if(!semantics.has(identity))semantics.set(identity,semantics.size+1);
    data={...data,buckets,atoms,semantic:semantics.get(identity),kickTable};
   }
   for(const op of data.operations){
    if(op.sourceTuneId)throw Error('Unexpected tuning in branch bounds');
    if(op.operation==='StaticAttributeReplace'&&op.target==='AimingId.RecoilId')profiles.add(String(op.value));
    if(op.operation==='StaticAttributeReplace'&&op.target==='WaistShootSpreadId')spreads.add(String(op.value));
   }
   if(!paths.has(node.path))paths.set(node.path,[]);const purchase=budgetMainStats&&node.defaultMounted===0
    ?compiled.players.get(node.path+'|'+node.item):null;
   paths.get(node.path).push({active:node.active,data,purchase});
  }
  for(const [item,o] of Object.entries(statFeasibility?{}:pack.combat?.specialFire?.itemOverrides??{}))if(items.has(item)&&(['supportedModes','schedulePolicy','fireScheduleRules','triggerDelayModifierMs'].some(k=>o[k]!==undefined)||o.baseStatModifiers?.fireRate)){
   featureItems.add(item);for(const id of o.requiresItemIds??[])if(items.has(id))featureItems.add(id);
  }
  if(!statFeasibility&&Object.keys(pack.combat?.specialFire?.explicitlyUnmodeled?.items??{}).some(id=>items.has(id)))throw Error('Unmodeled firing state');
  const timingNodes=compiled.nodes.filter(node=>node.active!==0&&featureItems.has(node.item));
  const occurrenceGroups=new Map();
  // Alternative hosts can expose the same item at the same path. The
  // resolver mounts it once there, while distinct paths can coexist.
  if(specialTiming)for(const node of timingNodes){
   const key=JSON.stringify([node.item,node.path]);
   if(!occurrenceGroups.has(key))occurrenceGroups.set(key,[]);
   occurrenceGroups.get(key).push(node);
  }
  const features=specialTiming?[...occurrenceGroups.values()].map(nodes=>nodes[0].item):[...featureItems];
  const featureGroups=specialTiming?[...occurrenceGroups.values()]:
   features.map(id=>timingNodes.filter(node=>node.item===id));
  const featurePaths=featureGroups.map(nodes=>new Set(nodes.map(node=>node.path)));
  if(featurePaths.some(paths=>paths.size!==1))throw Error('Repeated firing-feature occurrences');
  if(nativeContexts&&features.length>1&&!nativeTimingOrders&&!patternOnly)throw Error('Multiple timing writers need an ordering proof');
  if(features.length>(specialTiming?8:6))throw Error('Too many firing states');
  // Overcover native ordering, including unreachable combinations. Nodes at
  // one socket cannot coexist. Track repeated items by mounted occurrence.
  const timingVariants=patternOnly||nativeTimingOrders
   ?nativeTimingVariantOrders(featurePaths.map(paths=>[...paths][0]),specialTiming?16384:64)
   :Array.from({length:2**features.length},(_,mask)=>({mask,order:features.flatMap((_,index)=>mask&(1<<index)?[index]:[])}));
  const timelines=[],timelineIds=new Map();
  if(!statFeasibility&&plan.kind==='recoil'&&plan.chartPattern)for(const variant of timingVariants){
   const mounted=variant.order.map(index=>{
    const node=featureGroups[index][0];
    return nativeContexts
     ?{itemId:node.item,slotPath:node.path,socketId:Number(node.socketId),hostItemId:node.host,source:'equipped'}
     :{itemId:node.item,slotPath:'branch/'+index};
   });
   const state=kernel.u(pack,{mounted},opts);
   const legacy=kernel.s(pack,state.appliedParts).reduce((v,row)=>v*(1+(Number(row.override.baseStatModifiers?.fireRate)||0)),1);
   const rpm=kernel.r({baseFireIntervalSeconds:pack.weapon.fireControl.fireIntervalSeconds,value:state.value,legacyFireRateMultiplier:legacy});
   const fc=kernel.n(pack,state.appliedParts,rpm/(60/pack.weapon.fireControl.fireIntervalSeconds),null,kernel.t(pack,state.value));
   if(fc.selectedFireMode!=='Auto'||['unmodeled','modeOnly'].includes(fc.scheduleStatus)||!(rpm>0)||
    fc.fireScheduleRules.some(rule=>!['firstShotsRpm','intervalScaleSequence','repeatedBurst'].includes(rule.mode)))
    throw Error('Unsupported branch firing protocol');
   const times=[0];for(let shot=2;shot<=20;shot++){const delta=curves.u({...fc,fireRate:rpm},shot);if(!(Number.isFinite(delta)&&delta>0))throw Error('Invalid branch timeline');times.push(times.at(-1)+delta);}
   if(times.at(-1)<200)throw Error('Short branch timeline');
   const key=times.join(',');
   if(!timelineIds.has(key)){timelineIds.set(key,timelines.length);timelines.push(times);}
   variant.timeline=timelineIds.get(key);
  }
  if(specialTiming&&timelines.length>1){stats.timing_contexts=timingVariants.length;stats.unique_timelines=timelines.length;}
  const timelinesByMask=new Map();
  for(const {mask,timeline} of timingVariants){
   if(timeline===undefined)continue;
   if(!timelinesByMask.has(mask))timelinesByMask.set(mask,new Set());
   timelinesByMask.get(mask).add(timeline);
  }
  const allowedTimelines=new Map();
  function reachableTimelines(required,possible){
   const key=required+(possible<<features.length);
   let allowed=allowedTimelines.get(key);
   if(!allowed){
    allowed=new Uint8Array(timelines.length);
    for(const [mask,ids] of timelinesByMask){
     if((mask&required)===required&&(mask&possible)===mask)for(const id of ids)allowed[id]=1;
    }
    allowedTimelines.set(key,allowed);
   }
   return allowed;
  }
  const geometry=[];
  if(!statFeasibility&&plan.kind==='recoil'&&plan.chartPattern)for(const id of profiles){
   const profile=pack.handling.recoilProfiles[id];if(!profile)throw Error('Missing branch recoil profile');
   const p=chart.trajectory(profile,1,1,false,20,true);if(p.length!==20||p.some(v=>!Number.isFinite(v.x)||!Number.isFinite(v.y)))throw Error('Invalid branch chart');
   const xs=p.map(v=>v.x),ys=p.map(v=>v.y),sum=p.reduce((v,row,i)=>v+Math.abs(row.x-(p[i-1]?.x??0))+Math.abs(row.y-(p[i-1]?.y??0)),0);
   const coefficients=nativeChartIntervals?['horizontal','vertical']
    .map(axis=>sourceChartCoefficients(profile,20,axis)):null;
   const speeds=timelines.map(times=>fastestHorizontalSpeed(p.map((row,i)=>({...row,time_ms:times[i]}))).speed);
   geometry.push({id,intervals:nativeChartIntervals?timelines.map(times=>createNativeChartInterval(profile,times,coefficients)):null,h:Math.max(...xs.map(Math.abs)),v:Math.max(...ys)-Math.min(...ys),speeds,error:8192*Number.EPSILON*Math.max(1,sum)});
  }
  const bucketData=data=>nativeStatIntervals?data.atoms:data.buckets;
  const groups=[...paths.values()].filter(rows=>rows.some(row=>bucketData(row.data).size));
  const kickGroups=finiteKick?groups.map(rows=>rows.filter(({data})=>
   data.kickFactors===null||data.kickFactors.length||data.kickTable!==undefined)).filter(rows=>rows.length):[];
  const bucketPlans=new Map([...wanted].map(target=>[target,groups.map(rows=>rows.filter(row=>bucketData(row.data).has(target))).filter(rows=>rows.length)]));
  const pricedRows=budgetMainStats?[...new Set([...bucketPlans]
   .filter(([target])=>target.startsWith('WeaponMainAttribute.'))
   .flatMap(([,plans])=>plans.flat()).filter(row=>Number.isSafeInteger(row.purchase?.cost)&&
    row.purchase.cost>0&&row.purchase.cost<=1e6))]:[];
  const referenceTargets=statFeasibility?.references??['AimingId.RecoilId','WaistShootSpreadId'];
  const refRows=compiled.nodes.filter(n=>n.active!==0).flatMap(n=>items.get(n.item).operations.filter(op=>op.operation==='StaticAttributeReplace'&&referenceTargets.includes(op.target)).map(op=>({active:n.active,target:op.target,id:String(op.value)})));
  const featureRows=featureGroups.map(nodes=>nodes.map(node=>node.active));
  const relevant=[...new Set([...groups.flatMap(rows=>rows.map(row=>row.active)),...featureRows.flat(),...refRows.map(r=>r.active)])],indices=new Map(relevant.map((v,i)=>[v,i]));
  let handlingRestrictions, statFeasible;
  if(conditionHandling&&groups.length<=256&&Math.abs(handlingFloor)<=1e6){
   try{
    const h=handlingMain,ids=['3','6'];
    const values=(atoms,withBase=false)=>[h,...ids.map(stat)].map(target=>{
     const stock=withBase?pack.weapon.attributes.mainAttrValues[target.split('.').at(-1)]:0;
     const value=stock+exactMainAddend(atoms.get(target));
     if(!Number.isSafeInteger(value)||Math.abs(value)>1e6)throw Error('Unsupported Handling bound magnitude');
     return value;
    });
    const [handling,...recoil]=values(baseAtoms,true);
    const handlingBase={handling,values:recoil};
    const handlingGroups=groups.map(group=>group.map(({active,data})=>{
     const [handling,...recoil]=values(data.atoms);
     return {active,handling,values:recoil};
    }));
    let handlingMinimum=Math.ceil(handlingFloor);
    if(handlingFloor-(handlingMinimum-1)<=1e-8)handlingMinimum--;
    const contributors=handlingGroups.filter(group=>group.some(row=>row.handling||row.values.some(Boolean)));
    statFeasible=activation=>{
     let maximum=handlingBase.handling;
     for(const group of contributors){
      let best=0;
      for(const {active,handling} of group){
       const code=activation(active);
       if(code===2){best=handling;break;}
       if(code===1&&handling>best)best=handling;
      }
      maximum+=best;
     }
     return maximum>=handlingMinimum;
    };
    handlingRestrictions=({activation,interval})=>{
     stats.evaluations++;
     let maximum=handlingBase.handling;
     const options=[];
     for(const group of contributors){
      let best=0,choices=[noMainAddends];
      for(const row of group){
       const code=activation?activation(row.active):(interval(row.active)[0]?2:interval(row.active)[1]);
       if(code===2){best=row.handling;choices=[row];break;}
       if(code===1){best=Math.max(best,row.handling);choices.push(row);}
      }
      maximum+=best;options.push(choices);
     }
     if(maximum<handlingMinimum)return {infeasible:true};
     const mains={};
     for(const [axis,id] of ['3','6'].entries()){
      let lo=handlingBase.values[axis],hi=lo;
      for(const group of options){
       let smallest=Infinity,largest=-Infinity;
       for(const row of group){
        smallest=Math.min(smallest,row.values[axis]);largest=Math.max(largest,row.values[axis]);
       }
       lo+=smallest;hi+=largest;
      }
      mains[id]=[lo,hi];
     }
     const {3:control,6:stability}=mains;
     if(!handlingConditionedMains(options,handlingBase,handlingMinimum,mains))return {infeasible:true};
     if(control===mains['3']&&stability===mains['6'])return null;
     stats.handling_tightenings=(stats.handling_tightenings??0)+1;
     return {intervals:mains};
    };
   }catch{
    // Unknown numeric programs use the existing independent stat checks.
    // Count the exception in the caller's pruning stats so the weaker bound is visible.
    if(errors)errors.handling_program_errors=(errors.handling_program_errors??0)+1;
    handlingRestrictions=undefined;
   }
  }
  if(jointHandling){
   if(!handlingRestrictions)throw Error('Unsupported joint Handling program');
   return {handlingRestrictions,statFeasible,getStats:()=>({...stats})};
  }
  // If a symbolic mounted node cannot be bundled for free, its explicit
  // purchase is necessary. Multiple host variants may share the same purchase.
  const requiredPurchases=new Map();
  if(budgetMainStats)for(const rows of paths.values())for(const row of rows){
   const i=indices.get(row.active),p=row.purchase;
   if(i===undefined||!Number.isSafeInteger(p?.cost)||p.cost<=0)continue;
   const prior=requiredPurchases.get(i);
   requiredPurchases.set(i,prior===undefined||prior===p?p:null);
  }
  // An active variable may be shared with a free provider or another purchase.
  for(const rows of paths.values())for(const row of rows){
   const i=indices.get(row.active);
   if(requiredPurchases.has(i)&&row.purchase!==requiredPurchases.get(i))requiredPurchases.set(i,null);
  }
  const pricedIndices=[...requiredPurchases].filter(([,p])=>p).sort((a,b)=>b[1].cost-a[1].cost);
  const signatureGroups=groups.map(rows=>rows.map(row=>[indices.get(row.active),
   bucketData(row.data).size?row.data.semantic:null]));
  const signatureRefs=referenceTargets.map(target=>refRows
   .filter(row=>row.target===target).map(row=>[indices.get(row.active),row.id]));
  const signatureFeatures=featureRows.map(rows=>rows.map(active=>indices.get(active)));
  const groupStart=new Int32Array(signatureGroups.length+1),groupIndex=new Int32Array(signatureGroups.reduce((n,rows)=>n+rows.length,0)),groupSemantic=new Array(groupIndex.length);
  {let r=0;signatureGroups.forEach((rows,g)=>{groupStart[g]=r;for(const [index,semantic] of rows){groupIndex[r]=index;groupSemantic[r]=semantic;r++;}});groupStart[signatureGroups.length]=r;}
  const act=new Uint8Array(relevant.length);
  // Incremental semantic key (performance only). The key depends on act (plus
  // priceKey and mainIntervals). Each signature group, reference target and
  // feature keeps its JSON text from the previous call; only those that read a
  // row whose act code changed since then are rebuilt, with the expressions the
  // full build uses, and the group codes stay sorted by binary insertion.
  // keyBase is therefore byte-identical to the inside of
  // JSON.stringify([codes.sort(),refCode,featureCode]). Each owner's reader
  // list maps a relevant row to the owners that read it (CSR, deduplicated).
  const keyAct=new Uint8Array(relevant.length);
  const keyReaders=lists=>{
   const start=new Int32Array(relevant.length+1),last=new Int32Array(relevant.length).fill(-1),pairs=[];
   lists.forEach((rows,owner)=>{for(const i of rows)if(last[i]!==owner){last[i]=owner;pairs.push(i,owner);}});
   for(let k=0;k<pairs.length;k+=2)start[pairs[k]+1]++;
   for(let i=0;i<relevant.length;i++)start[i+1]+=start[i];
   const next=start.slice(0,relevant.length),owner=new Int32Array(pairs.length/2);
   for(let k=0;k<pairs.length;k+=2)owner[next[pairs[k]]++]=pairs[k+1];
   return {start,owner,dirty:new Uint8Array(lists.length),queue:new Int32Array(lists.length)};
  };
  const groupReaders=keyReaders(signatureGroups.map(rows=>rows.map(([index])=>index)));
  const refReaders=keyReaders(signatureRefs.map(rows=>rows.map(([index])=>index)));
  const featureReaders=keyReaders(signatureFeatures);
  const groupCode=new Array(signatureGroups.length).fill(null),groupJson=new Array(signatureGroups.length).fill(null),codeOrder=[];
  const refJson=new Array(signatureRefs.length).fill('');
  const featureRequired=new Uint8Array(signatureFeatures.length),featurePossible=new Uint8Array(signatureFeatures.length),featureJson=new Array(signatureFeatures.length).fill('');
  let keyFresh=true,keyBase='',codesPart='[]',refPart='[]',featurePart='[]',plainBase=null,plainKey='';
  const queueReaders=(readers,i,n)=>{
   for(let k=readers.start[i];k<readers.start[i+1];k++){
    const owner=readers.owner[k];
    if(!readers.dirty[owner]){readers.dirty[owner]=1;readers.queue[n++]=owner;}
   }
   return n;
  };
  const queueAll=readers=>{readers.dirty.fill(1);for(let o=0;o<readers.queue.length;o++)readers.queue[o]=o;return readers.queue.length;};
  function semanticKeyBase(){
   let groupCount=0,refCount=0,featureCount=0;
   if(keyFresh){
    keyFresh=false;keyAct.set(act);
    groupCount=queueAll(groupReaders);refCount=queueAll(refReaders);featureCount=queueAll(featureReaders);
   }else for(let i=0;i<act.length;i++){
    const code=act[i];
    if(code===keyAct[i])continue;
    keyAct[i]=code;
    groupCount=queueReaders(groupReaders,i,groupCount);
    refCount=queueReaders(refReaders,i,refCount);
    featureCount=queueReaders(featureReaders,i,featureCount);
   }
   if(!(groupCount|refCount|featureCount))return keyBase;
   let changed=false;
   for(let q=0;q<groupCount;q++){
    const g=groupReaders.queue[q];
    groupReaders.dirty[g]=0;
    let required=false,ids,code=null;
    for(let r=groupStart[g];r<groupStart[g+1];r++){
     const state=act[groupIndex[r]],semantic=groupSemantic[r];
     if(state===2){
      required=true;
      if(semantic!==null)code='!'+semantic;
      break;
     }
     if(state!==0&&semantic!==null)(ids??=new Set()).add(semantic);
    }
    if(!required&&ids)code='?'+[...ids].sort((a,b)=>a-b).join(',');
    const old=groupCode[g];
    if(code===old)continue;
    changed=true;
    if(old!==null)codeOrder.splice(codeOrder.indexOf(g),1);
    groupCode[g]=code;
    if(code===null)continue;
    groupJson[g]=JSON.stringify(code);
    // Array.prototype.sort's default order is UTF-16 code-unit order, as is <.
    let lo=0,hi=codeOrder.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(groupCode[codeOrder[mid]]<code)lo=mid+1;else hi=mid;}
    codeOrder.splice(lo,0,g);
   }
   if(changed){
    codesPart='[';
    for(let k=0;k<codeOrder.length;k++)codesPart+=(k?',':'')+groupJson[codeOrder[k]];
    codesPart+=']';
   }
   let refsChanged=false;
   for(let q=0;q<refCount;q++){
    const k=refReaders.queue[q];
    refReaders.dirty[k]=0;
    let required=false;
    const ids=new Set();
    for(const [index,id] of signatureRefs[k]){
     const state=act[index];
     if(state!==0){ids.add(id);required||=state===2;}
    }
    const json=JSON.stringify([required,[...ids].sort()]);
    if(json!==refJson[k]){refJson[k]=json;refsChanged=true;}
   }
   if(refsChanged){refPart='['+refJson.join(',')+']';changed=true;}
   let featuresChanged=false;
   for(let q=0;q<featureCount;q++){
    const f=featureReaders.queue[q];
    featureReaders.dirty[f]=0;
    let required=0,possible=0;
    for(const index of signatureFeatures[f]){const state=act[index];if(state===2)required=1;if(state!==0)possible=1;}
    featureRequired[f]=required;featurePossible[f]=possible;
    const json=required?(possible?'[true,true]':'[true,false]'):(possible?'[false,true]':'[false,false]');
    if(json!==featureJson[f]){featureJson[f]=json;featuresChanged=true;}
   }
   if(featuresChanged){featurePart='['+featureJson.join(',')+']';changed=true;}
   if(changed||!keyBase)keyBase=codesPart+','+refPart+','+featurePart;
   return keyBase;
  }
  // Integer-addend targets (see integerAddendPlan) skip the general fold.
  const integerTargets=new Map();
  if(nativeStatIntervals)for(const [target,plans] of bucketPlans){
   const plan=integerAddendPlan(baseAtoms.get(target),plans.map(rows=>rows.map(row=>({index:indices.get(row.active),atoms:row.data.atoms.get(target)}))));
   if(!plan)continue;
   const main=target.startsWith('WeaponMainAttribute.');
   plan.integerMain=Boolean(discreteStatCurves&&main&&Number.isSafeInteger(pack.weapon.attributes.mainAttrValues[target.split('.').at(-1)]));
   integerTargets.set(target,plan);
  }
  // Per-target bucket memo (performance only). Without a price key, a target's
  // folded native bucket depends only on the act codes of the rows in its
  // bucket plan. Keys pack those 2-bit codes, 7 per char; the row count is
  // fixed per target, so equal keys mean equal codes. Memory: at most
  // targetMemoCap entries per target (a full memo is cleared), and the memo
  // lives only as long as this bound instance.
  const targetRowIndices=nativeStatIntervals?new Map([...bucketPlans].map(([target,plans])=>
   [target,Int32Array.from(plans.flat(),row=>indices.get(row.active))])):null;
  const targetMemo=nativeStatIntervals?new Map([...bucketPlans.keys()].map(target=>[target,new Map()])):null;
  const targetMemoCap=8192;
  stats.integer_folds=0;stats.target_memo_hits=0;stats.target_memo_misses=0;
  const targetKey=rowIndices=>{
   let key='',word=0,used=0;
   for(let i=0;i<rowIndices.length;i++){
    word=word<<2|act[rowIndices[i]];
    if(++used===7){key+=String.fromCharCode(word);word=0;used=0;}
   }
   return used?key+String.fromCharCode(word):key;
  };
  // Many mount decisions leave all score-relevant activations unchanged.
  // Reuse the most recent unbudgeted result before rebuilding its semantic key.
  const lastActivation = refreshCache ? new Uint8Array(relevant.length).fill(255) : null;
  let lastUnbudgeted;
  // Only these bucket targets can affect the opted-in preset's score.
  const nativeContextManifest=nativeContexts?{
   profileIds:[...profiles], timingItems:features, timelines,
  }:null;
  let entryCap=maxEntries,keyCharCap=maxKeyChars,nextGrowthCheck=1024;
  function cacheInfeasible(key,reuseActivation){
   const result={infeasible:true,pattern:0,loss:0};
   if(cache.size<entryCap&&chars+key.length<=keyCharCap){cache.set(key,result);chars+=key.length;}
   if(reuseActivation)lastUnbudgeted=result;
   return result;
  }
  function considerCacheGrowth(key){
   if(!reserveMountCache||entryCap>=32768||stats.evictions<nextGrowthCheck||
    (cache.size<entryCap&&chars+key.length<=keyCharCap))return;
   nextGrowthCheck=stats.evictions+1024;
   if(stats.cache_hits*5<stats.evaluations*2)return;
   const entries=Math.min(entryCap+8192,32768);
   const keyChars=Math.min(keyCharCap+4*1024*1024,16*1024*1024);
   // Budget the key string at up to two bytes per character and allow
   // estimated storage for the Map entry and cached pair of numbers.
   const bytes=(entries-entryCap)*160+(keyChars-keyCharCap)*2;
   if(!reserveMountCache(bytes)){
    stats.cache_growth_denied=(stats.cache_growth_denied??0)+1;
    nextGrowthCheck=stats.evictions+4096;
    return;
   }
   entryCap=entries;
   keyCharCap=keyChars;
   stats.cache_growths=(stats.cache_growths??0)+1;
   stats.cache_reserved_estimated_bytes=(stats.cache_reserved_estimated_bytes??0)+bytes;
   stats.cache_limits={entries:entryCap,key_chars:keyCharCap};
  }
  // Rows resolved to the mount search's variable indices once per index map,
  // so activations are read by index (activationAt) instead of by name. A
  // constant row keeps activation(constant)=2*constant (rowVariable -1). An
  // unknown name keeps the name path, which throws where it always did.
  let rowIndexMap=null,rowVariable=null,rowConstant=null;
  const rowVariables=variableIndex=>{
   if(variableIndex!==rowIndexMap){
    rowIndexMap=variableIndex;rowVariable=new Int32Array(relevant.length);rowConstant=new Float64Array(relevant.length);
    for(let i=0;i<relevant.length;i++){
     const name=relevant[i];
     if(typeof name==='number'){rowVariable[i]=-1;rowConstant[i]=2*name;continue;}
     const v=variableIndex.get(name);
     if(v===undefined){rowVariable=null;break;}
     rowVariable[i]=v;
    }
   }
   return rowVariable;
  };
  // LRU eviction through one persistent live iterator: Map iteration is in
  // insertion order and skips deleted entries, and every key it has passed was
  // evicted, so next() is the oldest live key, as cache.keys().next() is,
  // without rescanning the deleted slots each time. A finished iterator stays
  // finished, so it is recreated then.
  let evictIterator=null;
  const oldestKey=()=>{
   let step=evictIterator?.next();
   if(!step||step.done){evictIterator=cache.keys();step=evictIterator.next();}
   return step.value;
  };
  // Shared read-only [lo,hi] rows for a cache miss (no per-row allocation).
  const rowInactive=Object.freeze([0,0]),rowOptional=Object.freeze([0,1]),rowRequired=Object.freeze([1,1]);
  const missBounds=new Array(relevant.length);
  function lowerComponents({interval,activation,activationAt,variableIndex,selectedCost,depth}, useBudget = false, budget = compiled.budget, mainIntervals=null){
   stats.evaluations++;
   try{
    const allowance=budget-selectedCost;
    const budgeted=useBudget&&Number.isSafeInteger(allowance)&&allowance>=0;
    const reuseActivation=lastActivation&&activation&&!budgeted&&!mainIntervals;
    const byRow=activation&&activationAt&&variableIndex?rowVariables(variableIndex):null;
    if(reuseActivation){
     let same=lastUnbudgeted!==undefined;
     for(let index=0;index<relevant.length;index++){
      const value=byRow?(byRow[index]<0?rowConstant[index]:activationAt(byRow[index])):activation(relevant[index]);
      if(lastActivation[index]!==value) same=false;
      lastActivation[index]=value;
     }
     if(same){
      stats.cache_hits++;
      stats.activation_hits=(stats.activation_hits??0)+1;
      return lastUnbudgeted;
     }
     lastUnbudgeted=undefined;
    }
    // act[i]: 0 inactive, 1 optional, 2 required (lo=act===2, hi=act!==0).
    if(reuseActivation)act.set(lastActivation);else if(byRow)for(let i=0;i<relevant.length;i++)act[i]=byRow[i]<0?rowConstant[i]:activationAt(byRow[i]);else if(activation)for(let i=0;i<relevant.length;i++)act[i]=activation(relevant[i]);else for(let i=0;i<relevant.length;i++){const [lo,hi]=interval(relevant[i]);act[i]=lo?2:hi?1:0;}
    if(budgeted)for(const [index,purchase] of pricedIndices){
     if(purchase.cost<=allowance)break;
     if(act[index]===1&&!interval(purchase.value)[0]){
      act[index]=0;
      stats.unaffordable_options=(stats.unaffordable_options??0)+1;
     }
    }
    const base=semanticKeyBase();
    const priceCosts=pricedRows.length&&depth<=8&&budgeted&&allowance<=400
     ?new Map(pricedRows.filter(row=>act[indices.get(row.active)]!==0&&!interval(row.purchase.value)[0])
       .map(row=>[row,row.purchase.cost])):null;
    // Keep the actual option identities when prices participate. The usual
    // semantic key intentionally merges equivalent effects across sockets.
    const priceKey=priceCosts?.size?[allowance,
     pricedRows.map(row=>priceCosts.has(row)?1:0).join(''),
     Array.prototype.join.call(act,'')]:null;
    // The plain key string is reused while its base is unchanged, so its hash is computed once.
    if(base!==plainBase){plainBase=base;plainKey='['+base+']';}
    const key=mainIntervals?'['+base+','+JSON.stringify(priceKey)+','+JSON.stringify(mainIntervals)+']':
     priceKey?'['+base+','+JSON.stringify(priceKey)+']':plainKey;
    if(cache.has(key)){
     stats.cache_hits++;
     const value=cache.get(key);
     if(refreshCache){cache.delete(key);cache.set(key,value);}
     if(reuseActivation)lastUnbudgeted=value;
     return value;
    }
    const bounds=missBounds;
    for(let i=0;i<act.length;i++)bounds[i]=act[i]===2?rowRequired:act[i]!==0?rowOptional:rowInactive;
    const spreadRefs=refRows.filter(row=>row.target==='WaistShootSpreadId'&&bounds[indices.get(row.active)][1]),requiredSpread=spreadRefs.some(row=>bounds[indices.get(row.active)][0]);
    const spreadIds=[...(requiredSpread?[]:[baseRefs.waistSpreadProfileId]),...spreadRefs.map(row=>row.id)];
    const fallback=target=>{
     if(target.startsWith('WeaponMainAttribute.MainAttrValues.'))return point(pack.weapon.attributes.mainAttrValues[target.split('.').at(-1)]);
     if(target==='GSpread_Hip')return widen([Math.min(...spreadIds.map(id=>pack.handling.spreadProfiles[id]?.baseSpreadDegrees?.horizontal)),Math.max(...spreadIds.map(id=>pack.handling.spreadProfiles[id]?.baseSpreadDegrees?.horizontal))]);
     if(discreteStatCurves){
      if(target==='GGunkickRandom')return point(behavior?.kickScales?.randomKickScale??1);
      if(target==='GGunkickSpring')return point(behavior?.kickScales?.springKickScale??1);
     }
     return point(baseTargets[target]??0);
    };
    const numeric=new Map(),integerMains=discreteStatCurves?new Set():null;
    for(const target of wanted){
     const original=baseNumeric.buckets.get(target),bucket={addend:point(original?.addend??0),multA:point(original?.multA??0),multC:point(original?.multC??1),initial:point(original?.initial??(target.startsWith('WeaponMainAttribute.')?pack.weapon.attributes.mainAttrValues[target.split('.').at(-1)]:0)),hasInitial:original?.initial!==undefined};
     if(nativeStatIntervals){
      let memoKey;
      const integerPlan=!priceKey&&integerTargets.get(target);
      if(integerPlan){
       stats.integer_folds++;
       bucket.addend=integerAddendFold(integerPlan,act);bucket.multA=[0,0];bucket.multC=[1,1];
       if(integerPlan.integerMain)integerMains.add(target);
       numeric.set(target,bucket);
       continue;
      }
      if(!priceKey){
       memoKey=targetKey(targetRowIndices.get(target));
       const saved=targetMemo.get(target).get(memoKey);
       if(saved!==undefined){
        stats.target_memo_hits++;
        if(saved.integer)integerMains.add(target);
        numeric.set(target,{...saved.bucket});
        continue;
       }
       stats.target_memo_misses++;
      }
      const fieldsOf=(data,field)=>data?.[field]??[];
      const staticAtoms=baseAtoms.get(target);
      const alternatives=[ [staticAtoms] ],optionCosts=priceKey?[[0]]:null;
      for(const rows of bucketPlans.get(target)){
       const active=rows.filter(row=>bounds[indices.get(row.active)][1]);
       const required=active.filter(row=>bounds[indices.get(row.active)][0]);
       if(required.length>1)throw Error('Inconsistent branch occupancy');
       alternatives.push(required.length?[required[0].data.atoms.get(target)]:
        [undefined,...active.map(row=>row.data.atoms.get(target))]);
       if(priceKey)optionCosts.push(required.length?[priceCosts.get(required[0])??0]:
        [0,...active.map(row=>priceCosts.get(row)??0)]);
      }
      const byField=field=>alternatives.map(group=>group.map(data=>fieldsOf(data,field)));
      const addends=byField('addend');
      bucket.addend=foldedAddGroups(addends);
      bucket.multA=foldedAddGroups(byField('multA'));
      const products=byField('multC');
      bucket.multC=foldedProductGroups(products);
      // The finite norm below can use the exact native fold values instead of this enclosure.
      // Shared by the memoized copies of this bucket, so the values are computed once.
      if(finiteNormTargets.has(target)&&bucket.multC[0]!==bucket.multC[1])bucket.multCGroups={groups:products};
      const initials=byField('initial').flat(2);
      if(discreteStatCurves&&target.startsWith('WeaponMainAttribute.')&&!initials.length&&
       Number.isSafeInteger(pack.weapon.attributes.mainAttrValues[target.split('.').at(-1)])&&
       bucket.addend.every(Number.isSafeInteger)&&bucket.multA[0]===0&&bucket.multA[1]===0&&
       bucket.multC[0]===1&&bucket.multC[1]===1&&addends.every(group=>
        group.every(atoms=>atoms.every(atom=>atom.every(Number.isSafeInteger))))){
       if(priceKey&&optionCosts.some(group=>group.some(Boolean))){
        stats.budget_range_checks=(stats.budget_range_checks??0)+1;
        const groups=addends.map((group,index)=>group.map((atoms,option)=>{
         let lo=0,hi=0;
         for(const atom of atoms){lo+=atom[0];hi+=atom[1];}
         return {cost:optionCosts[index][option],range:[lo,hi]};
        }));
        // The configured cost limits and this magnitude limit keep all
        // integer sums and products in the exact binary64 range.
        if(groups.length<=256&&groups.every(group=>group.every(({range})=>
         range.every(value=>Math.abs(value)<=1e6)))){
         const tightened=budgetedAddendRange(groups,allowance,bucket.addend);
         if(tightened[0]>bucket.addend[0]||tightened[1]<bucket.addend[1]){
          stats.budget_tightenings=(stats.budget_tightenings??0)+1;
          bucket.addend=tightened;
         }
        }
       }
       integerMains.add(target);
      }
      for(const value of initials){
       bucket.initial=hull(bucket.initial,point(value));bucket.hasInitial=true;
      }
      if(memoKey!==undefined){
       const memo=targetMemo.get(target);
       if(memo.size>=targetMemoCap)memo.clear();
       memo.set(memoKey,{bucket:{...bucket},integer:Boolean(integerMains?.has(target))});
      }
      numeric.set(target,bucket);
      continue;
     }
     for(const rows of bucketPlans.get(target)){
      const optional={addend:point(0),multA:point(0),multC:point(1)},required=[];
      for(const row of rows){
       const [lo,hi]=bounds[indices.get(row.active)],part=row.data.buckets.get(target);if(!hi||!part)continue;
       if(lo)required.push(part);
       for(const field of fields)optional[field]=hull(optional[field],part[field]);
       for(const value of part.initial){bucket.initial=hull(bucket.initial,point(value));bucket.hasInitial=true;}
      }
      if(required.length>1)throw Error('Inconsistent branch occupancy');
      const contribution=required[0]??optional;
      bucket.addend=add(bucket.addend,contribution.addend);bucket.multA=add(bucket.multA,contribution.multA);bucket.multC=mul(bucket.multC,contribution.multC);
     }
     numeric.set(target,bucket);
    }
    const binaryAdd=(a,b)=>nativeStatIntervals?[a[0]+b[0],a[1]+b[1]]:add(a,b);
    const binaryMul=(a,b)=>{
     if(!nativeStatIntervals)return mul(a,b);
     const values=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];
     return [Math.min(...values),Math.max(...values)];
    };
    const value=(target,baseValue=fallback(target))=>{
     const b=numeric.get(target);return binaryMul(binaryMul(binaryAdd(b.hasInitial?hull(b.initial,baseValue):baseValue,b.addend),binaryAdd(point(1),b.multA)),b.multC);
    };
    const mains=Object.fromEntries([...new Set(mappings.map(m=>m.id))].map(id=>[id,value(stat(id),point(pack.weapon.attributes.mainAttrValues[id]))]));
    if(mainIntervals)for(const [id,[lo,hi]] of Object.entries(mainIntervals)){
     if(!mains[id])continue;
     mains[id]=[Math.max(lo,mains[id][0]),Math.min(hi,mains[id][1])];
     if(mains[id][0]>mains[id][1])return cacheInfeasible(key,reuseActivation);
    }
    const finiteScales=discreteStatCurves&&portableScore?new Map():null;
    const singleton=range=>Object.is(range[0],range[1]);
    for(const {id,map,curve,delta,reference,values:curveValues} of mappings){
     let input=mains[id];
     const b=numeric.get(map.target);
     let range;
     if(integerMains?.has(stat(id))&&input.every(Number.isSafeInteger)&&input[1]-input[0]<=256){
      // Main stats with only exact integer addends can visit this finite grid.
      // Evaluate the original delta expression at each integer in the hull.
      let lo=Infinity,hi=-Infinity;
      const keepValues=finiteScales&&(plan.chartPattern?branchShakeKickTargets:branchRecoilTargets).includes(map.target)&&
       map.mappingType==='DeltaMappingThenScale'&&mappingCounts.get(map.target)===1&&
       !b.hasInitial&&[b.addend,b.multA].every(singleton)&&(singleton(b.multC)||b.multCGroups!==undefined);
      // Fixed factors reach only these native values (pruning_proofs.md#fixed-factor-product-sets).
      const fold=keepValues&&!singleton(b.multC)?b.multCGroups:null;
      if(fold&&fold.values===undefined)fold.values=finiteProductValues(fold.groups);
      const products=!keepValues?null:fold?fold.values:[b.multC[0]];
      if(products&&!singleton(b.multC))stats.product_sets=(stats.product_sets??0)+1;
      // One row of `width` candidate values per integer stat (one per possible Mult_C fold value).
      const width=products?.length??0;
      const exactValues=products?[]:null;
      const scaleBase=products?(fallback(map.target)[0]+b.addend[0])*(1+b.multA[0]):0;
      for(let offset=0;offset<=input[1]-input[0];offset++){
       const at=input[0]+offset;
       let value=curveValues.get(at);
       if(value===undefined){
        value=curves.r(curve,delta?at-pack.weapon.attributes.mainAttrValues[id]+reference:at);
        if(!Number.isFinite(value))throw Error('Nonfinite discrete stat mapping');
        if(curveValues.size>=512)curveValues.clear();
        curveValues.set(at,value);
       }
       lo=Math.min(lo,value);hi=Math.max(hi,value);
       if(exactValues)for(let k=0;k<width;k++)exactValues.push(scaleBase*(products[k]*value));
      }
      if(exactValues)finiteScales.set(map.target,{id,origin:input[0],length:Math.max(0,input[1]-input[0]+1),width,values:exactValues});
      range=[lo,hi];
     }else{
      if(delta){
       input=nativeStatIntervals?
        [input[0]-pack.weapon.attributes.mainAttrValues[id]+reference,input[1]-pack.weapon.attributes.mainAttrValues[id]+reference]:
        add(input,point(reference-pack.weapon.attributes.mainAttrValues[id]));
      }
      range=nativeStatIntervals?nativeCurveRange(curve,input,curves.r):curveRange(curve,input,curves);
     }
     if(map.mappingType==='DeltaMappingThenScale')b.multC=binaryMul(b.multC,range);
     else if(map.mappingType==='DeltaMapping')b.addend=binaryAdd(b.addend,range);
     else if(map.mappingType==='AbsoluteMapping'){b.initial=range;b.hasInitial=true;}
     else if(map.mappingType==='AbsoluteMappingThenScale'){
      const denominator=curves.r(curve,pack.weapon.attributes.mainAttrValues[id]);if(nativeStatIntervals)throw Error('Unproved scaled absolute mapping');
      range=mul(range,denominator?mul(fallback(map.target),point(1/denominator)):point(1));b.initial=range;b.hasInitial=true;
     }else throw Error('Unknown branch mapping');
    }
    if(statFeasibility){
     const references=target=>refRows.filter(row=>row.target===target&&bounds[indices.get(row.active)][1]).map(row=>row.id);
     const boundedValue=(target,baseValue)=>widen(value(target,baseValue));
     const result={infeasible:statFeasibility.rejects({value:boundedValue,references,baseRefs,add,mul,widen,point})};
     if(cache.size<entryCap&&chars+key.length<=keyCharCap){
      cache.set(key,result);chars+=key.length;
      stats.entries_peak=Math.max(stats.entries_peak,cache.size);
      stats.key_chars_peak=Math.max(stats.key_chars_peak,chars);
     }else stats.saturated=true;
     return result;
    }
    const values=Object.fromEntries(scoreTargets.map(t=>[t,value(t)])),h=absoluteMin(values.GRecoil_H),v=absoluteMin(values.GRecoil_V);
    function norm(a,b){
     if(!portableScore)return Math.hypot(absoluteMin(a),absoluteMin(b));
     // ECMAScript hypot is implementation-approximated. With varying
     // inputs, use its specified nonnegative floor.
     if(a[0]===a[1]&&b[0]===b[1])return (preset.norm??Math.hypot)(a[0],b[0]);
     return variableNormLower?variableNormLower(a,b):0;
    }
    let pattern;
    if(plan.triggerPattern){
     pattern=Math.min(...[...profiles].map(id=>preset.triggerPattern.lower(id,values.GRecoil_H,values.GRecoil_V)));
    }else if(geometry.length){
     let requiredMask=0,possibleMask=0;
     for(let i=0;i<signatureFeatures.length;i++){
      if(featureRequired[i])requiredMask|=1<<i;
      if(featurePossible[i])possibleMask|=1<<i;
     }
     const allowed=reachableTimelines(requiredMask,possibleMask);
     const refs=refRows.filter(row=>row.target==='AimingId.RecoilId'&&bounds[indices.get(row.active)][1]),required=refs.some(row=>bounds[indices.get(row.active)][0]),ids=new Set([...(required?[]:[baseRefs.adsRecoilProfileId]),...refs.map(row=>row.id)]);
     pattern=Math.min(...geometry.filter(g=>ids.has(g.id)).map(g=>{
      if(g.intervals)return Math.min(...g.intervals.filter((_,i)=>allowed[i]).map(interval=>
       interval.lower(values.GRecoil_H,values.GRecoil_V).pattern));
      const error=1e-5+g.error*Math.max(1,...values.GRecoil_H.map(Math.abs),...values.GRecoil_V.map(Math.abs));
      const speed=Math.max(0,Math.min(...g.speeds.filter((_,i)=>allowed[i]))*h-10*error);
      return Math.max(0,g.v*v-2*error)+horizontalSpeedMultiplier(speed)*Math.max(0,g.h*h-error);
     }));
    }else pattern=mappedNorm('GRecoil_H','GRecoil_V');
    function mappedNorm(horizontal,vertical){
     const x=finiteScales?.get(horizontal),y=finiteScales?.get(vertical);
     if(x&&y&&x.id===y.id&&x.origin===y.origin&&x.length===y.length){
      // Preserve the shared integer stat across the two native norm inputs.
      const evaluate=preset.norm??Math.hypot;
      let minimum=Infinity;
      // Each axis can hold any of its possible Mult_C fold values (independent orders).
      const xs=x.values,ys=y.values,xw=x.width,yw=y.width;
      for(let i=0;i<x.length;i++)for(let a=i*xw;a<(i+1)*xw;a++)for(let b=i*yw;b<(i+1)*yw;b++)
       minimum=Math.min(minimum,evaluate(xs[a],ys[b]));
      if(Number.isFinite(minimum)){stats.discrete_norms++;return minimum;}
     }
     return norm(values[horizontal],values[vertical]);
    }
    function fixedKickLower(){
     if(!finiteKick||!integerMains?.has(stat(kickMap.id)))return null;
     const [lo,hi]=mains[kickMap.id];
     if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi-lo>256)return null;
     const factors=[],tables=[];
     let optional, secondOptional;
     for(const rows of kickGroups)for(const {active,data} of rows){
      const [required,possible]=bounds[indices.get(active)];
      if(!possible)continue;
      if(data.kickFactors===null||data.kickTable===null)return null;
      if(!required){
       if(!optional)optional=data;
       else if(!secondOptional&&mode==='bd')secondOptional=data;
       else return null;
       continue;
      }
      factors.push(...data.kickFactors);
      if(data.kickTable)tables.push(data.kickTable);
     }
     const scales=[];
     for(let i=lo;i<=hi;i++){
      const scale=kickMap.values.get(i);
      if(!Number.isFinite(scale))return null;
      scales.push(scale);
     }
     const distinctScales=new Set(scales);
     let floor=finiteKick(factors,tables,distinctScales);
     if(optional&&floor!==null){
      // Both presence and absence are possible in this relaxed branch.
      const included=finiteKick([...factors,...optional.kickFactors],
       optional.kickTable?[...tables,optional.kickTable]:tables,distinctScales);
      if(included===null)return null;
      floor=Math.min(floor,included);
      if(secondOptional){
       const secondTables=secondOptional.kickTable?[...tables,secondOptional.kickTable]:tables;
       const second=finiteKick([...factors,...secondOptional.kickFactors],secondTables,distinctScales);
       const both=finiteKick([...factors,...optional.kickFactors,...secondOptional.kickFactors],
        optional.kickTable?[...secondTables,optional.kickTable]:secondTables,distinctScales);
       if(second===null||both===null)return null;
       floor=Math.min(floor,second,both);
       stats.two_optional_kick_bounds=(stats.two_optional_kick_bounds??0)+1;
      }
      stats.optional_kick_bounds=(stats.optional_kick_bounds??0)+1;
     }
     if(floor!==null)stats.finite_kick_bounds++;
     return floor;
    }
    let lower, camera, kick;
    if(patternOnly)lower=pattern;
    else{
     camera=mappedNorm('GRecoil_HShake','GRecoil_VShake');
     kick=kickCoefficients
      // The native state folds each input onto the scorer's fallback (state.value(target, fallback)).
      ?kickScoreLower(kickCoefficients,(t,fallbackValue)=>value(t,point(fallbackValue)))
      :Math.max(mappedNorm('GGunkickRandom','GGunkickSpring'),fixedKickLower()??0);
     if(portableScore)lower=preset.score({pattern,camera,kick});
     else{
      const recoilPlan=plan.kind==='agility'?plan.recoil:plan;
      // The preset's normalization (optimizer_presets.mjs): absolute terms are not divided by the stock baseline.
      const recoil=100*Object.entries(recoilPlan.weights).reduce((sum,[k,w])=>sum+(w===0?0:w*({pattern,camera,kick})[k]/(recoilPlan.absolute?.includes(k)?1:recoilPlan.baseline[k])),0)/(recoilPlan.normalizer??Object.values(recoilPlan.weights).reduce((a,b)=>a+b,0));
      lower=plan.kind==='agility'?preset.score({recoil,accuracy:values.GSpread_Hip[0],ads_seconds:values.GAiming_ADSTime[0],sprint_to_fire_seconds:values.GSprintToFireTime[0]}):recoil;
      lower-=1e-7*Math.max(1,Math.abs(lower));
     }
    }
    if(!Number.isFinite(pattern)||!Number.isFinite(lower))throw Error('Nonfinite branch score');
    considerCacheGrowth(key);
    if(refreshCache&&entryCap>0&&key.length<=keyCharCap){
     while(cache.size>=entryCap||chars+key.length>keyCharCap){
      const oldest=oldestKey();
      cache.delete(oldest);chars-=oldest.length;stats.evictions++;
     }
    }
    const components=diagnoseComponents?{pattern,camera,kick,loss:lower}:{pattern,loss:lower};
    if(reuseActivation)lastUnbudgeted=components;
    if(cache.size<entryCap&&chars+key.length<=keyCharCap){cache.set(key,components);chars+=key.length;stats.entries_peak=Math.max(stats.entries_peak,cache.size);stats.key_chars_peak=Math.max(stats.key_chars_peak,chars);}else stats.saturated=true;
    return components;
   }catch{stats.declined++;return null;}
  }
  return {nativeContextManifest,getStats:()=>({...stats}),lowerComponents,
   lower:branch=>lowerComponents(branch)?.loss??null};
 }catch(error){onUnsupported?.(error.message);return null;}
}
