import fs from 'node:fs';
import assert from 'node:assert/strict';
import {drawableParts,layer} from '../builder/weapon-layers.js';
import * as curves from '../.scratch/calibration-check/curves.mjs';
// Every gun, stock and with each part swapped in, has a picture of all its parts, and each picture is on disk.
//   node tests/weapon_layers.mjs <export>/data
const data=process.argv[2];
if(!data)throw Error('Pass <export>/data');
const read=file=>JSON.parse(fs.readFileSync(file));
const folder='builder/assets/weapon-pictures',catalog=read(`${folder}/catalog.json`),undrawn=new Map();let builds=0;
for(const {id} of read(`${data}/catalog.json`).weapons) {
 const pack=read(`${data}/weapons/${id}.json`),base=curves.o(pack,[],'bd');
 const configs=[[],...base.slots.flatMap(slot=>slot.options.map(itemId=>[{slotPath:slot.slotPath,itemId}]))];
 for(const config of configs) {
  const {mounted}=curves.o(pack,config,'bd'),shown=drawableParts(catalog,pack.weaponId,mounted);builds++;
  for(const {itemId} of shown.undrawn)undrawn.set(`${pack.weaponId} ${itemId}`,(undrawn.get(`${pack.weaponId} ${itemId}`)??0)+1);
  assert.equal(shown.parts[0].itemId,pack.weaponId);
 }
}
for(const [id,{views}] of Object.entries(catalog.items))for(const view of views)if(view.length>1) {
 const file=fs.readFileSync(`${folder}/${id}${view[0]?`-${view[0]}`:''}.webp`),second=file.readUInt32LE(4)+8;
 assert(file.toString('latin1',8,12)==='WEBP'&&file.toString('latin1',second+8,second+12)==='WEBP',`${id}: colour and depth image`);
}
assert.equal(undrawn.size,0,`parts without a picture: ${[...undrawn.keys()]}`);
console.log(`${builds} builds drawn in full from ${Object.keys(catalog.items).length} parts`);
// The nearer part covers, whatever the order; glass lets what is behind it through.
const pixel=(rgba,depth)=>({colour:Uint8ClampedArray.from(rgba),depth:Uint8Array.of(depth),left:0,top:0,w:1,h:1,base:0,step:1});
const red=pixel([200,0,0,255],9),blue=pixel([0,0,200,255],3),glass=pixel([0,100,0,128],20);
for(const order of [[red,blue],[blue,red]])assert.deepEqual([...layer(order,1,1)],[200,0,0,255]);
for(const order of [[glass,red,blue],[blue,red,glass],[red,glass,blue]]) {
 const [r,g,b,a]=layer(order,1,1);assert(Math.abs(r-100)<2&&Math.abs(g-50)<2&&b===0&&a===255);
}
