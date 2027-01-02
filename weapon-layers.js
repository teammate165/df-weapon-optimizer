// The build's picture, put together from the side view of each part (tools/import_client_pictures.py). Every part comes
// with its depth, so what covers what is settled pixel by pixel, whatever is mounted.
import {t} from './ui/i18n.js?v=932ce1d1739224e1';
const FOLDER='./assets/weapon-pictures/';
const noPicture=(slotPath,message)=>Object.assign(Error(message),{slotPath});
const times=(a,b)=>[0,1,2].flatMap(r=>[0,1,2].map(c=>a[r*3]*b[c]+a[r*3+1]*b[3+c]+a[r*3+2]*b[6+c]));
/** Where a part's `socket` lies on the gun: `at` in centimetres and the angle `turn` of what sits there. */
function mountAt(catalog,host,socket) {
 const [x,y,z,turn]=catalog.items[host.itemId].at[socket],m=host.turn;
 return {at:[0,1,2].map(r=>host.at[r]+m[r*3]*x+m[r*3+1]*y+m[r*3+2]*z),turn:turn?times(m,catalog.turns[turn]):m};
}
/** The parts to draw, each with its place and picture, and the parts that have none (with whatever hangs on them). */
export function drawableParts(catalog,weaponId,mounted) {
 const undrawn=[];
 for(;;)try{return {parts:resolveParts(catalog,weaponId,mounted),undrawn};}catch(error) {
  if(!error.slotPath)throw error;
  const off=m=>m.slotPath===error.slotPath||m.slotPath.startsWith(error.slotPath+'/');
  undrawn.push(...mounted.filter(off));mounted=mounted.filter(m=>!off(m));
 }
}
export function resolveParts(catalog,weaponId,mounted) {
 const root={itemId:weaponId,parent:null,socket:null,adapter:'EAdapterItemType::Receiver',path:''};
 const nodes=[root],byPath=new Map([['',root]]),extras=[];
 const owns=(node,socket)=>socket in (catalog.items[node.itemId]?.at??{});
 // A stock or forced filler the game has no model for (e.g. the AN-94's void muzzle) shows its host's picture.
 const sorted=mounted.filter(m=>m.source==='equipped'||catalog.items[m.itemId]).toSorted((a,b)=>a.slotPath.split('/').length-b.slotPath.split('/').length||a.slotPath.localeCompare(b.slotPath,'en',{numeric:true}));
 for(const mount of sorted) {
  const parent=byPath.get(mount.slotPath.includes('/')?mount.slotPath.slice(0,mount.slotPath.lastIndexOf('/')):'');
  const [socket,adapter]=catalog.slots[mount.socketId]??[],item=catalog.items[mount.itemId];
  if(!parent||!item||!owns(parent,socket)&&!item.offsets.length)throw noPicture(mount.slotPath,`No place for part ${mount.itemId}`);
  const node={itemId:mount.itemId,parent,socket,adapter,path:mount.slotPath};nodes.push(node);byPath.set(node.path,node);
  if(catalog.hidden[mount.itemId]) { // its slots belong to a part the game mounts unseen in the lists
   const [itemId,slot]=catalog.hidden[mount.itemId],[on,kind]=catalog.slots[slot];
   const own={itemId,parent:root,socket:on,adapter:kind,path:node.path};nodes.push(own);byPath.set(node.path,own);
  }
 }
 const ids=new Set(nodes.map(n=>n.itemId)),adapters=new Set(nodes.map(n=>n.adapter)),sockets=new Set(nodes.map(n=>n.socket));
 function condition(rule) {
  let value;
  if(rule.type==='None')value=true;
  else if(rule.type==='ItemId')value=rule.items.some(id=>ids.has(id));
  else if(rule.type==='AdapterType')value=rule.adapters.some(id=>adapters.has(id));
  else if(rule.type==='Socket')value=rule.sockets.some(id=>sockets.has(id));
  else throw Error('Unsupported layer visibility condition');
  return rule.invert?!value:value;
 }
 // Where a part or extra model sits, worked out when asked: its host's place first.
 function place(node) {
  if(node.at)return node;
  if(!node.parent)return Object.assign(node,{at:[0,0,0],turn:catalog.turns[0]});
  if(node.placing)throw Error('Cyclic attachment layer');node.placing=true;
  if(!owns(node.parent,node.socket))throw noPicture(node.path,`No place for part ${node.itemId}`);
  return Object.assign(node,mountAt(catalog,place(node.parent),node.socket));
 }
 const rules=(catalog.rules[weaponId]??[]).filter(rule=>ids.has(rule.owner)),used=new Set();
 for(let pass=0;pass<=rules.length;pass++) {
  const previous=extras.length;
  for(const rule of rules) {
   if(used.has(rule))continue;
   let visible=condition(rule);
   for(const c of rule.conditions)visible=c.or?visible||condition(c):visible&&condition(c);
   if(!(visible?rule.visible:rule.defaultVisible))continue;
   let parent;
   for(const priority of rule.priorities) {
    const possible=nodes.filter(n=>n.adapter===priority&&owns(n,rule.socket));
    parent=possible.find(n=>n.itemId===rule.owner)??bearer(possible,rule);
    if(parent)break;
   }
   if(!parent&&rule.extraPriorities.length)parent=extras.find(n=>owns(n,rule.socket));
   if(parent) {
    used.add(rule);
    if(!extras.some(n=>n.itemId===rule.itemId&&n.parent===parent&&n.socket===rule.socket))extras.push({itemId:rule.itemId,parent,socket:rule.socket,adapter:'extra',path:parent.path});
   }
  }
  if(extras.length===previous)break;
 }
 /** Of several parts that could carry an extra model, the one that carries what the rule asks for. */
 function bearer(possible,rule) {
  return possible.find(n=>nodes.some(child=>child.parent===n&&(rule.items.includes(child.itemId)||rule.adapters.includes(child.adapter))))??possible[0];
 }
 for(const node of nodes.slice(1)) {
  const {offsets}=catalog.items[node.itemId];if(!offsets.length)continue;
  let choices=offsets.flatMap(socket=>[...extras,node.parent].filter(parent=>owns(parent,socket)).map(parent=>({parent,socket})));
  if(choices.some(c=>c.parent!==node.parent))choices=choices.filter(c=>c.parent!==node.parent);
  // On a chain of extra models the last one carries the part.
  choices=choices.filter(c=>!choices.some(other=>{for(let n=other.parent.parent;n;n=n.parent)if(n===c.parent)return true;return false;}));
  if(!choices.length)continue;
  // Of several places (a stock on the buffer tube or on its adapter) it is pushed on as far as it goes.
  const host=place(node.parent).at,reach=choice=>Math.hypot(...mountAt(catalog,place(choice.parent),choice.socket).at.map((x,i)=>x-host[i]));
  Object.assign(node,choices.reduce((best,one)=>reach(one)<reach(best)-.001?one:best));
 }
 return [...nodes,...extras].map(node=>{
  place(node);
  const {views}=catalog.items[node.itemId],miss=view=>Math.max(...catalog.turns[view[0]].map((x,i)=>Math.abs(x-node.turn[i])));
  const view=views.reduce((best,one)=>miss(one)<miss(best)?one:best);
  if(miss(view)>.05)throw noPicture(node.path,`No picture of ${node.itemId} at this angle`);
  return {itemId:node.itemId,name:view[0]?`${node.itemId}-${view[0]}`:node.itemId,view,at:node.at};
 });
}
let catalogPromise;
function catalogFor() {
 return catalogPromise??=fetch(new URL(`${FOLDER}catalog.json?v=932ce1d1739224e1`,import.meta.url),{signal:AbortSignal.timeout(20000)})
  .then(r=>{if(!r.ok)throw Error('Weapon pictures unavailable');return r.json();}).catch(e=>{catalogPromise=null;throw e;});
}
// A stalled or failed picture is asked for again.
const TRIES=3,STALLED_MS=8000,images=new Map();let pixels=0;
async function pixelsOf(blob,width,height) {
 const bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
 if(bitmap.width!==width||bitmap.height!==height)throw Error('Unexpected picture size');
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(bitmap,0,0);bitmap.close();
 return context.getImageData(0,0,width,height).data;
}
async function loadOnce(url,width,height) {
 const response=await fetch(url,{signal:AbortSignal.timeout(STALLED_MS)});if(!response.ok)throw Error('Picture unavailable');
 const file=await response.arrayBuffer(),first=new DataView(file).getUint32(4,true)+8; // a WebP states its own length
 const [colour,deep]=await Promise.all([file.slice(0,first),file.slice(first)].map(part=>pixelsOf(new Blob([part],{type:'image/webp'}),width,height)));
 // shortcut: a browser that scrambles canvas reading (Firefox's strict fingerprint protection) shows a scrambled gun; draw by average depth if a player reports it.
 return {colour,depth:Uint8Array.from({length:width*height},(_,i)=>deep[i*4])};
}
async function load(url,width,height) {
 for(let tries=1;;tries++)try{return await loadOnce(url,width,height);}catch(error){
  if(tries===TRIES)throw error;
  await new Promise(resolve=>setTimeout(resolve,500*tries));
 }
}
function imageFor(catalog,{name,view:[,,,width,height]}) {
 if(!images.has(name)) {
  const url=new URL(`${FOLDER}${name}.webp?v=${catalog.client}`,import.meta.url),entry={pixels:0,promise:null};
  entry.promise=load(url,width,height).then(image=>{
   entry.pixels=width*height;pixels+=entry.pixels;
   for(const [key,old] of images){if(pixels<=16e6)break;if(key!==name&&old.pixels){images.delete(key);pixels-=old.pixels;}}
   return image;
  }).catch(e=>{images.delete(name);throw e;});images.set(name,entry);
 }
 const entry=images.get(name);images.delete(name);images.set(name,entry);return entry.promise;
}
/** Lays the parts over each other by depth: two layers per pixel, so a soft edge or glass shows what is behind it. */
export function layer(parts,width,height) {
 const n=width*height,near=new Float32Array(n).fill(-1e9),far=new Float32Array(n).fill(-1e9),front=new Float32Array(n*4),back=new Float32Array(n*4);
 const under=(to,o,r,g,b,a)=>{const k=(1-to[o+3])*a;to[o]+=r*k;to[o+1]+=g*k;to[o+2]+=b*k;to[o+3]+=k;};
 const set=(to,o,r,g,b,a)=>{to[o]=r*a;to[o+1]=g*a;to[o+2]=b*a;to[o+3]=a;};
 const move=(from,to,o)=>{for(let k=0;k<4;k++)to[o+k]=from[o+k]+to[o+k]*(1-from[o+3]);};
 for(const {colour,depth,left,top,w,h,base,step} of parts)for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
  const s=(y*w+x)*4,a=colour[s+3]/255;if(!a)continue;
  const p=(y+top)*width+x+left,o=p*4,z=base+depth[s/4]*step,r=colour[s],g=colour[s+1],b=colour[s+2];
  if(z>near[p]) {move(front,back,o);far[p]=near[p];set(front,o,r,g,b,a);near[p]=z;}
  else if(z>far[p]) {const k=1-a;back[o]=r*a+back[o]*k;back[o+1]=g*a+back[o+1]*k;back[o+2]=b*a+back[o+2]*k;back[o+3]=a+back[o+3]*k;far[p]=z;}
  else under(back,o,r,g,b,a);
 }
 const out=new Uint8ClampedArray(n*4);
 for(let p=0,o=0;p<n;p++,o+=4) {
  const k=1-front[o+3],a=front[o+3]+back[o+3]*k;if(!a)continue;
  const light=shade(near,p,width)/a;
  out[o]=(front[o]+back[o]*k)*light;out[o+1]=(front[o+1]+back[o+1]*k)*light;out[o+2]=(front[o+2]+back[o+2]*k)*light;out[o+3]=a*255;
 }
 return out;
}
/** Contact shadow: what stands nearer above or beside a pixel takes some of its light, so parts sit in each other. */
const REACH=[3,7,13],WEIGHT=[.10,.08,.06]; // no arrays made per pixel: this runs millions of times
function shade(near,p,width) {
 let dark=0;const z=near[p]+.25,end=near.length;
 for(let i=0;i<3;i++) {
  const step=REACH[i],up=p-step*width,left=p-step,right=p+step;
  if(up>=0&&near[up]>z)dark+=WEIGHT[i]*Math.min(1,near[up]-z+.25);
  if(left>=0&&near[left]>z)dark+=WEIGHT[i]*Math.min(1,near[left]-z+.25);
  if(right<end&&near[right]>z)dark+=WEIGHT[i]*Math.min(1,near[right]-z+.25);
 }
 return 1-Math.min(.45,dark);
}
/** The build's picture without the parts that have none (`undrawn`) or whose picture did not load (`missing` counts those);
 * the gun itself is never left out. */
export async function composeWeapon(weaponId,mounted) {
 const catalog=await catalogFor();
 if(!catalog.items[weaponId])throw Error('No picture of this gun');
 const {parts:all,undrawn}=drawableParts(catalog,weaponId,mounted),parts=all.filter(part=>part.view.length>1);
 const settled=await Promise.allSettled(parts.map(part=>imageFor(catalog,part)));
 const failed=settled.filter(one=>!one.value);
 if(!settled[0]?.value)throw settled[0]?.reason??Error('No picture of this gun');
 const placed=parts.flatMap(({view:[,left,top,w,h,base,step],at},i)=>settled[i].value?[{...settled[i].value,w,h,step,
  left:Math.round(-at[1]*catalog.scale)+left,top:Math.round(-at[2]*catalog.scale)+top,base:base+at[0]}]:[]);
 const left=Math.min(...placed.map(p=>p.left)),top=Math.min(...placed.map(p=>p.top));
 const width=Math.max(...placed.map(p=>p.left+p.w))-left,height=Math.max(...placed.map(p=>p.top+p.h))-top;
 const image=new ImageData(layer(placed.map(p=>({...p,left:p.left-left,top:p.top-top})),width,height),width,height);
 const padding=Math.max(12,Math.ceil(Math.max(width,height)*.04)),canvas=document.createElement('canvas');
 canvas.width=width+padding*2;canvas.height=height+padding*2;
 const context=canvas.getContext('2d');if(!context)throw Error('Canvas unavailable');context.putImageData(image,padding,padding);
 return {canvas,undrawn,missing:failed.length};
}
export function createWeaponImage({canvas,fallback,caption,name:nameOf}) {
 let serial=0,key=null,last=null;
 async function update(model,referenceUrl,weaponName,{retry=false}={}) {
  if(!model)return;
  const mounted=model.build.mounted;
  const next=JSON.stringify([model.stats.weaponId,model.stats.mode,mounted.map(m=>[m.slotPath,m.itemId,m.socketId,m.hostItemId]).sort()]);
  last=[model,referenceUrl,weaponName];if(next===key&&!retry)return;key=next;const current=++serial;
  canvas.hidden=true;canvas.dataset.status='loading';delete canvas.dataset.assemblyKey;
  fallback.hidden=true;fallback.alt=`${weaponName} base reference`;if(fallback.src!==referenceUrl)fallback.src=referenceUrl;
  caption.textContent='';caption.title='';canvas.parentElement.classList.add('assembly-loading');
  caption.tabIndex=-1;caption.removeAttribute('role');
  try {
   const {canvas:result,undrawn,missing}=await composeWeapon(model.stats.itemId,mounted);if(current!==serial)return;
   canvas.width=result.width;canvas.height=result.height;canvas.getContext('2d').drawImage(result,0,0);
   canvas.hidden=false;fallback.hidden=true;canvas.dataset.status=missing?'partial':'ready';canvas.dataset.assemblyKey=next;
   canvas.setAttribute('aria-label',`${weaponName} current attachment configuration`);
   if(undrawn.length)caption.textContent=t('Not shown: {parts}.',{parts:undrawn.map(m=>nameOf(m.itemId)).join(', ')});
  }catch(error) {
   if(current!==serial)return;canvas.dataset.status='fallback';fallback.hidden=false;caption.textContent=t('Picture of the stock gun. Click to try again.');caption.title=error.message;
   caption.tabIndex=0;caption.setAttribute('role','button');
  }finally{if(current===serial)canvas.parentElement.classList.remove('assembly-loading');}
 }
 caption.onclick=()=>{if(last&&canvas.dataset.status==='fallback')update(...last,{retry:true});};
 caption.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();caption.click();}};
 return update;
}
