// Build-code import: a real decoded sharing code (AN-94, 6M6JFB407BHG7VECLTQNF) converts through
// data/deltaforceapi_map.json and mounts every part with its calibration in the calculator; the mounted build makes a code again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {buildFromApiConfig,createBuildCode,parseBuildCode,toApiConfig} from '../builder/build-code.js';
import {executeModel} from '../tools/builder_model.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const map=JSON.parse(fs.readFileSync('data/deltaforceapi_map.json'));
// GetWeaponBuild's weaponBuildConfig for 6M6JFB407BHG7VECLTQNF, as the Worker's /build returns it.
const decoded=JSON.parse(fs.readFileSync('tests/fixtures/an94_build_code.json')).weaponBuildConfig;

// Full codes as the game copies them: localized mode labels, hyphens in weapon names, no fixed length.
for(const [text,mode] of [
 ['M14 Marksman Rifle-Operations-6JUP4P40FV996DITL6AIU','sol'],
 ['AN-94 Assault Rifle-Operations (Extraction Mode)-6M6JFB407BHG7VECLTQNF','sol'],
 ['AKM Assault Rifle-Warfare-6K50M4G066D6R0SSVVE4K','mp'],
 ['AN-94 Assault Rifle-Detonation-6M6JFB407BHG7VECLTQNF','bd'],
 ['Súng trường tấn công AN-94-Chiến Dịch (Thoát Hiểm)-6M6JFB407BHG7VECLTQNF','sol'],
 ['Súng trường tấn công AN-94-Kích Nổ-6M6JFB407BHG7VECLTQNF','bd'],
 ['AN94突击步枪-烽火地带-6M6JFB407BHG7VECLTQNF','sol'],
 ['AN94突击步枪-全面战场-6M6JFB407BHG7VECLTQNF','mp'],
 ['AN94突击步枪-黑潮爆破-6M6JFB407BHG7VECLTQNF','bd'],
 ['  6m6jfb407bhg7vecltqnf ',null],
 ['AN-94 Assault Rifle-作戦モード-6M6JFB407BHG7VECLTQNF',null]])
 assert.equal(parseBuildCode(text).mode,mode,text);
assert.equal(parseBuildCode('AN-94 Assault Rifle-Operations-6M6JFB407BHG7VECLTQNF').code,'6M6JFB407BHG7VECLTQNF');
assert.equal(parseBuildCode('AN-94 Assault Rifle-作戦モード-6M6JFB407BHG7VECLTQNF').label,'作戦モード');
assert.throws(()=>parseBuildCode('AN-94 Assault Rifle-Operations-'),/as the game copies/);

const build=buildFromApiConfig(decoded,map);
assert.equal(build.weapon_id,'18010000052');
assert.deepEqual(build.config.map(c=>c.slotPath),['2','2/6','1','3','11']);
assert.equal(build.tunes['3']['authoring:part:13040000185:tune:cheekRestPosition:0'],100,'tunes pair by range, not by API order');
assert.equal(build.tunes['1']['authoring:part:13030000169:tune:weight:1'],0,'an omitted value is 0');
assert.throws(()=>buildFromApiConfig({...decoded,guests:[{itemId:'00000000-0000-0000-0000-000000000000',socketId:decoded.guests[0].socketId}]},map),/cannot place: attachment 00000000-0000-0000-0000-000000000000 in slot 2\./);
assert.throws(()=>buildFromApiConfig({itemId:'00000000-0000-0000-0000-000000000000'},map),/weapon/);

// 6M8JADS07I1HI476H0VSV: the barrel combo bundles "K437 Long Barrel Handguard" (no "Void" in its name), which carries four attachments.
const k437=buildFromApiConfig(JSON.parse(fs.readFileSync('tests/fixtures/k437_build_code.json')).weaponBuildConfig,map);
assert.equal(k437.weapon_id,'18010000040');
assert.deepEqual(k437.config.map(c=>c.slotPath),['2','2/6','17','3','5/44','1','11','4/8','4/35','4/34','4/20']);
// An unknown part in a slot that holds only built-in parts (K437 handguard, slot 4) is one: import passes through it.
const withUnknown=slot=>{const root=JSON.parse(fs.readFileSync('tests/fixtures/k437_build_code.json')).weaponBuildConfig;
 root.guests.find(g=>map.sockets['18010000040'][g.socketId]===slot).itemId='00000000-0000-0000-0000-000000000000';return root;};
assert.deepEqual(buildFromApiConfig(withUnknown(4),map),k437);
assert.throws(()=>buildFromApiConfig(withUnknown(3),map),/in slot 3\./,'a slot with a choice of attachments still fails');

for(const {weapon_id,config,tunes} of [build,k437]){
 const pack=JSON.parse(execFileSync('python',['-c',`import sys,json;sys.path.insert(0,"tools");import builder_server as b;print(json.dumps(b.pack("${weapon_id}")))`],{maxBuffer:1<<28}));
 const model=await executeModel({pack,shop:{hiddenItemIds:[],partCosts:{},weapons:{}},prices:{},action:'evaluate',
  request:{mode:'sol',config,tunes}},{curves,kernel,calculate});
 for(const c of config)assert.ok(model.build.mounted.some(m=>m.slotPath===c.slotPath&&m.itemId===c.itemId),`mounted ${c.slotPath}`);
 for(const [slot,values] of Object.entries(tunes))for(const [key,value] of Object.entries(values))assert.ok(Math.abs(model.tunes[slot][key]-value)<1e-6,key);
 // And back: a fake Worker that, like the API, answers with the build it was sent plus the built-in parts it lacks.
 const recorded=weapon_id==='18010000052'?decoded:JSON.parse(fs.readFileSync('tests/fixtures/k437_build_code.json')).weaponBuildConfig;
 const requests=[];
 const worker=change=>async(url,init)=>{
  if(!init)return Response.json(map);
  const {config:sent,region}=JSON.parse(init.body);requests.push(region);
  // The game gives a part's slider values to its sliders in this order, and a code keeps the order it was sent in (read in game 2027-01-02).
  const ordered=node=>{for(const guest of node.guests??[]){const ids=(guest.tunes??[]).map(tune=>map.tunes[map.items[guest.itemId]][tune.tuneId]);assert.deepEqual(ids,ids.map((id,i)=>ids.find(other=>other.endsWith(`:${i}`))),'sliders in the order of the game');ordered(guest);}};
  ordered(sent);
  for(const part of recorded.guests)if(!map.items[part.itemId]&&!sent.guests.some(g=>g.socketId===part.socketId))sent.guests.push({...part,guests:[]});
  change?.(sent);
  return Response.json({sharingCode:'CODE',weaponBuildConfig:sent});
 };
 const make=fetchImpl=>createBuildCode({weapon_id,mounted:model.build.mounted,tunes:model.tunes},'global',{fetchImpl,mapUrl:'map'});
 assert.equal(await make(worker()),'CODE');
 assert.deepEqual(requests,weapon_id==='18010000040'?['global','global']:['global'],'a second request only for attachments on built-in parts');
 await assert.rejects(make(worker(sent=>{sent.guests.find(g=>g.tunes?.length).tunes[0].value+=1;})),/does not match/,'a changed slider');
 await assert.rejects(make(worker(sent=>{sent.guests.splice(sent.guests.findIndex(g=>map.items[g.itemId]),1);})),/does not match/,'a lost attachment');
}

// The API can generate a code while omitting attachments hosted by a client-forced component.
// Refuse that lossy code and report the missing host clearly instead of blaming API generation.
let strandedRequests=0;
const stranded=async(url,init)=>{
 if(!init)return Response.json(map);
 strandedRequests++;
 return Response.json({sharingCode:'CODE',weaponBuildConfig:{itemId:Object.entries(map.items).find(([,id])=>id==='18010000052')[0],guests:[]}});
};
await assert.rejects(createBuildCode({weapon_id:'18010000052',mounted:[
 {slotPath:'4',itemId:'13050000436',hostItemId:'18010000052',source:'forced'},
 {slotPath:'4/8',socketId:8,itemId:'13140000029',hostItemId:'13050000436',source:'equipped'},
 {slotPath:'4/17',socketId:17,itemId:'13160000009',hostItemId:'13050000436',source:'equipped'},
],tunes:{}},'global',{fetchImpl:stranded,mapUrl:'map'}),
/built-in parts, so there is no code/);
assert.equal(strandedRequests,1,'the generator stops after the API omits the forced host');
// The API adds the M4A1's built-in magazine to its answer but refuses it when sent (2027-01-02). The stock barrel must go along, or the API fails.
const [socket2,socket4,socket5,socket8]=[2,4,5,8].map(n=>Object.keys(map.socketsAny).find(id=>map.socketsAny[id]===n));
const m4=toApiConfig('18010000001',[
 {slotPath:'5',socketId:5,itemId:'magazine',hostItemId:'18010000001',source:'forced'},
 {slotPath:'2',socketId:2,itemId:'barrel',hostItemId:'18010000001',source:'default'},
 {slotPath:'4',socketId:4,itemId:'handguard',hostItemId:'18010000001',source:'forced'},
 {slotPath:'4/8',socketId:8,itemId:'13140000044',hostItemId:'handguard',source:'equipped'},
],{},map,{5:'api-magazine',2:'api-barrel',4:'api-handguard'});
assert.deepEqual(m4.config.guests.map(g=>g.itemId),['api-barrel','api-handguard']);
assert.equal(map.items[m4.config.guests[1].guests[0].itemId],'13140000044');
assert.ok(socket2&&socket4&&socket5&&socket8);
console.log('build_code: ok');
