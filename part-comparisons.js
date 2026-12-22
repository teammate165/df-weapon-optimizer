// Colors describe modeled benefit/trade-off. Signed deltas retain the actual
// direction, so e.g. a reduction in ADS milliseconds is shown as a green minus.
import {majorStatGroups,recoilSpanMetrics,statDefinitions,statRowPlan,valueAt} from './stat-definitions.js?v=a3d41348c622ea92';
export {majorStatGroups,recoilSpanMetrics};

// ADS spread goes with range and velocity: the client lists GSpread_ADS under Range, not Accuracy (WeaponMainAttributeTable).
const rangePaths=['weaponStats.validDamageRangeMeters','weaponStats.muzzleVelocityMps','waist.adsSpreadDeg','waist.aimMaxSpreadDeg'];
export function groupStatChanges(changes){
 const result=majorStatGroups.map(group=>({title:group.title,summary:changes.find(c=>c.path==='panel.'+group.key),details:changes.filter(c=>c.path.startsWith(group.detail+'.')&&!rangePaths.includes(c.path))}));
 const range=changes.filter(c=>rangePaths.includes(c.path));
 const other=changes.filter(c=>c.path.startsWith('weaponStats.')&&!range.includes(c));
 if(range.length)result.push({title:'Range',details:range});
 if(other.length)result.push({title:'Weapon',details:other});
 return result.filter(group=>group.summary||group.details.length);
}
// Changed stats between two snapshots. Row merging and replacement follow the
// same plan as the stats pane (stat-definitions.js#statRowPlan). Single/burst-only
// effects keep separate rows because merging needs both endpoints to match.
export function statChanges(before,after){
 const plan=statRowPlan(before,after);
 return statDefinitions.flatMap(({path,unit,better})=>{
  if(!plan.visible(path))return [];
  const a=valueAt(before,path),b=valueAt(after,path);
  if(!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(b-a)<1e-7)return [];
  const delta=b-a;
  return [{path,label:plan.label(path),unit,before:a,after:b,delta,tone:better===0?'neutral':delta*better>0?'benefit':'loss'}];
 });
}

// Conditional bonuses are intrinsic ON-versus-OFF effects, independent of the
// equipped-part comparison (which can be zero for two equivalent lasers).
export function tacticalBenefits(tactical){
 const labels={
  'WeaponMainAttribute.MainAttrValues.3':['Control',1],
  'WeaponMainAttribute.MainAttrValues.4':['Accuracy',1],
  'WeaponMainAttribute.MainAttrValues.5':['Handling',1],
  'WeaponMainAttribute.MainAttrValues.6':['Stability',1],
  GRecoil_H:['Horizontal recoil',-1],GRecoil_V:['Vertical recoil',-1],
  GGunkickRandom:['Random weapon kick',-1],GGunkickSpring:['Spring weapon kick',-1],
  GRecoil_HShake:['Horizontal camera shake',-1],GRecoil_VShake:['Vertical camera shake',-1],
  'WeaponAppearanceTable.HoldBreathId.StandBreathFactor':['Standing breath sway',-1],
  'WeaponAppearanceTable.HoldBreathId.CrouchBreathFactor':['Crouched breath sway',-1],
  'WeaponAppearanceTable.HoldBreathId.ProneBreathFactor':['Prone breath sway',-1],
 };
 const benefits=[];
 for(const op of tactical?.operations??[]){
  const definition=labels[op.target];if(!definition)continue;
  const delta=op.modifier==='Mult_C'?(op.value-1)*100:op.modifier==='Mult_A'?op.value*100:op.modifier==='Addend'?op.value:null;
  if(!Number.isFinite(delta)||delta*definition[1]<=0)continue;
  const value=Number(delta.toFixed(3));
  benefits.push({label:definition[0],value:(value>0?'+':'')+value+(op.modifier==='Addend'?' pts':'%')});
 }
 return benefits;
}
