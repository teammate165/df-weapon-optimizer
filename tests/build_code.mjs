// Build-code import: a real decoded sharing code (AN-94, 6M6JFB407BHG7VECLTQNF) converts through
// data/deltaforceapi_map.json and mounts every part with its calibration in the calculator.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {buildFromApiConfig,parseBuildCode} from '../builder/build-code.js';
import {executeModel} from '../tools/builder_model.mjs';
import * as curves from '../.scratch/calibration-check/curves.mjs';
import * as kernel from '../.scratch/calibration-check/kernel.mjs';
import {t as calculate} from '../.scratch/calibration-check/attributes.mjs';

const map=JSON.parse(fs.readFileSync('data/deltaforceapi_map.json'));
const decoded={itemId:'01a097d8-3ad1-7480-82bb-5eb422016cc8',guests:[
 {itemId:'01a1cdde-af93-7b83-8beb-e6fffcd93028',socketId:'019f7881-8a54-701f-bd1a-a3e79aab91b1',
  tunes:[{tuneId:'019f7881-8a65-73da-beec-4ed89b060c57',value:10},{tuneId:'019f7881-8a65-7333-9b26-85d8444dc350',value:50}],
  guests:[{itemId:'019f7881-8bb4-7d3b-8623-41778cdad3ad',socketId:'019f7881-8a54-7aa0-ac32-e0439caf83c4'}]},
 {itemId:'019f7881-8b83-7dc8-82bc-8d23bc0555c2',socketId:'019f7881-8a54-7e1a-8118-e2c851b90e33',
  tunes:[{tuneId:'019f7881-8a65-7385-83f6-c2aefa64f677',value:20},{tuneId:'019f7881-8a64-7f88-8c68-89d81479020b'}]},
 {itemId:'019f7881-8d5e-7111-950d-be804e823511',socketId:'019f7881-8a55-70a0-9d74-623727335110',
  tunes:[{tuneId:'019f7881-8a65-7a69-92ca-2b96e0dacadc',value:100},{tuneId:'019f7881-8a65-728b-9fe2-d82b7fd8c13b',value:50}]},
 {itemId:'019f7881-8d9a-78c2-9e62-efdf054c7f64',socketId:'019f7881-8a53-7c5f-9af2-cf1931c8efcf',
  tunes:[{tuneId:'019f7881-8a65-786e-928b-286940deb9f3',value:0},{tuneId:'019f7881-8a65-7772-8791-1b652d031537',value:0}]}]};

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
assert.throws(()=>buildFromApiConfig({...decoded,guests:[{itemId:'00000000-0000-0000-0000-000000000000',socketId:decoded.guests[0].socketId}]},map),/cannot place/);
assert.throws(()=>buildFromApiConfig({itemId:'00000000-0000-0000-0000-000000000000'},map),/weapon/);

const pack=JSON.parse(execFileSync('python',['-c','import sys,json;sys.path.insert(0,"tools");import builder_server as b;print(json.dumps(b.pack("18010000052")))'],{maxBuffer:1<<28}));
const model=await executeModel({pack,shop:{hiddenItemIds:[],partCosts:{},weapons:{}},prices:{},action:'evaluate',
 request:{mode:'sol',config:build.config,tunes:build.tunes}},{curves,kernel,calculate});
for(const c of build.config)assert.ok(model.build.mounted.some(m=>m.slotPath===c.slotPath&&m.itemId===c.itemId),`mounted ${c.slotPath}`);
for(const [slot,values] of Object.entries(build.tunes))for(const [key,value] of Object.entries(values))assert.ok(Math.abs(model.tunes[slot][key]-value)<1e-6,key);
console.log('build_code: ok');
