import assert from 'node:assert/strict';
import {statChanges,groupStatChanges} from '../builder/part-comparisons.js';
const before={recoil:{autoVertical:1,singleVertical:1}};
const merged=statChanges(before,{recoil:{autoVertical:0.8,singleVertical:0.8}});
assert.equal(merged.length,1);assert.equal(merged[0].label,'Vertical recoil');
const separate=statChanges(before,{recoil:{autoVertical:0.8,singleVertical:0.7}});
assert.equal(separate.length,2);
assert.ok(separate.some(c=>c.path==='recoil.singleVertical'));
const accuracy=statChanges({panel:{waistAccuracy:55},waist:{hipSpreadDeg:2}},{panel:{waistAccuracy:43},waist:{hipSpreadDeg:3}});
assert.equal(accuracy[0].label,'Accuracy');
const grouped=groupStatChanges([...merged,...accuracy]);
assert.deepEqual(grouped.map(g=>g.title),['Control','Accuracy']);
assert.equal(grouped[1].summary.label,'Accuracy');
assert.equal(grouped[1].details[0].path,'waist.hipSpreadDeg');
// Kick axis multipliers are factors of the unit kick rows: hidden when the unit kicks exist, shown otherwise; the
// legacy ratio then reads "Kick scale", never "Gun Stability".
const kick=(axis,unit)=>({recoil:{gunKickHorizontal:axis,gunKickVertical:1,fireWeaponStability:axis,
  ...(unit===undefined?{}:{randomKickHorizontal:unit,randomKickVertical:0.3})}});
assert.deepEqual(statChanges(kick(1,0.183),kick(0.774,0.142)).map(c=>c.path),['recoil.randomKickHorizontal']);
const legacy=statChanges(kick(1),kick(0.774));
assert.deepEqual(legacy.map(c=>c.path),['recoil.fireWeaponStability','recoil.gunKickHorizontal']);
assert(legacy.every(c=>!/Gun Stability/.test(c.label)),JSON.stringify(legacy.map(c=>c.label)));
// Camera shake is the client amplitude only; hip shake equal to ADS shake in both snapshots is not repeated.
const shake=(ads,hip=0.6)=>({stability:{fireCameraStability:1,adsCameraShakeVertical:ads,adsCameraShakeHorizontal:0.27,hipCameraShakeVertical:hip,hipCameraShakeHorizontal:0.27}});
assert.deepEqual(statChanges(shake(0.645),shake(0.542)).map(c=>c.path),['stability.adsCameraShakeVertical']);
assert.deepEqual(statChanges(shake(0.645,0.645),shake(0.542,0.542)).map(c=>c.path),['stability.adsCameraShakeVertical']);
// ADS spread groups with Range, not Accuracy (client lists GSpread_ADS under Range).
const spread=v=>({waist:{hipSpreadDeg:2,adsSpreadDeg:v},weaponStats:{muzzleVelocityMps:v*100}});
assert.deepEqual(groupStatChanges(statChanges(spread(0.5),spread(0.6))).map(g=>[g.title,g.details.map(c=>c.path)]),
 [['Range',['waist.adsSpreadDeg','weaponStats.muzzleVelocityMps']]]);
console.log('Matching recoil modes merge; distinct source values remain separate; kick axes yield to unit rows.');
