// In-game build sharing codes: the Worker decodes and makes codes with DeltaForceAPI GetWeaponBuild; this turns
// its tree of API ids into a Workshop build, and a Workshop build into that tree, with data/deltaforceapi_map.json (tools/build_deltaforceapi_map.py).
export const DFAPI_WORKER='https://dfwo-api.nguyentuan41221.workers.dev';  // cloudflare/deploy.mjs

// Mode labels are localized; match the words each language uses (accents removed, lower case). An unknown label
// leaves the mode to the user.
const MODE_WORDS={sol:['operation','extraction','chien dich','thoat hiem','烽火'],mp:['warfare','chien truong','全面'],bd:['detonation','kich no','爆破']};
const plain=text=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase();

// "<weapon>-<mode label>-<code>" as the game copies it, or the bare code. Weapon names can hold hyphens (AN-94).
export function parseBuildCode(text){
 const parts=String(text??'').trim().split('-').map(s=>s.trim()),code=parts.pop().toUpperCase();
 if(!/^[A-Z0-9]{10,40}$/.test(code))throw Error('Paste the build code as the game copies it.');
 const label=parts.length>=2?parts.at(-1):null,words=label&&plain(label);
 const mode=words?Object.keys(MODE_WORDS).find(m=>MODE_WORDS[m].some(w=>words.includes(w)))??null:null;
 return {code,label,mode};
}

export function buildFromApiConfig(root,map){
 const weapon_id=map.items[root?.itemId];
 if(!weapon_id)throw Error('This code is for a weapon the Workshop does not have.');
 const config=[],tunes={},missing=[];
 const walk=(node,host,path)=>{
  for(const guest of node.guests??[]){
   const socket=map.sockets[host]?.[guest.socketId]??map.socketsAny[guest.socketId];
   const itemId=map.items[guest.itemId];
   const builtIn=guest.itemId in map.internal||map.builtInSockets[host]?.includes(socket);
   if(socket===undefined||!itemId&&!builtIn){missing.push(`attachment ${itemId??guest.itemId} in slot ${path?path+'/':''}${socket??guest.socketId}`);continue;}
   const slotPath=path?`${path}/${socket}`:String(socket);
   if(itemId){
    config.push({slotPath,itemId});
    for(const t of guest.tunes??[]){
     const key=map.tunes[itemId]?.[t.tuneId];
     if(key)(tunes[slotPath]??={})[key]=t.value??0;else missing.push(`a calibration of ${itemId}`);
    }
   }
   walk(guest,itemId,slotPath);  // An internal part (bundled handguard) adds no config but carries attachments.
  }
 };
 walk(root,weapon_id,'');
 if(missing.length)throw Error(`This code has parts the Workshop cannot place: ${missing.join(', ')}.`);
 return {weapon_id,config,tunes};
}

async function askWorker(body,fetchImpl){
 const response=await fetchImpl(`${DFAPI_WORKER}/build`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const answer=await response.json().catch(()=>({}));
 if(!response.ok)throw answer.error?Error(answer.error):Error('The build service is unavailable; try again later.');
 return answer;
}
const loadMap=(mapUrl,fetchImpl)=>fetchImpl(mapUrl).then(r=>{if(!r.ok)throw Error('Could not load the build-code map.');return r.json();});

export async function decodeBuildCode(code,{fetchImpl=fetch,mapUrl}={}){
 const [body,map]=await Promise.all([askWorker({code},fetchImpl),loadMap(mapUrl,fetchImpl)]);
 return buildFromApiConfig(body.weaponBuildConfig,map);
}

// A calibration id ends with the slider's place in the game's own list of that part.
const sliderPlace=key=>Number(key.slice(key.lastIndexOf(':')+1));
const flip=object=>Object.fromEntries(Object.entries(object??{}).map(([key,value])=>[value,key]));

/** The API's tree for an evaluated build. A built-in part (bundled handguard) needs an API id only to carry attachments: `builtIn`
 * holds those known, by slot path, and `waiting` lists the attachments whose host has none yet. */
export function toApiConfig(weapon_id,mounted,tunes,map,builtIn={}){
 const api=flip(map.items),anySocket=flip(map.socketsAny),root={itemId:api[weapon_id],guests:[]},nodes={'':root},waiting=[];
 if(!root.itemId)throw Error('DeltaForceAPI could not make a code for this build.');
 for(const part of [...mounted].sort((a,b)=>a.slotPath.split('/').length-b.slotPath.split('/').length)){
  const chosen=part.source==='equipped',itemId=chosen?api[part.itemId]:builtIn[part.slotPath];
  const host=nodes[part.slotPath.split('/').slice(0,-1).join('/')],socketId=flip(map.sockets[part.hostItemId])[part.socketId]??anySocket[part.socketId];
  if(chosen&&(!itemId||!socketId))throw Error('DeltaForceAPI could not make a code for this build.');
  // The API adds the built-in magazine itself but refuses some (M4A1) as hidden when sent back. It needs the other built-in parts: without the stock barrel it fails.
  if(!chosen&&part.socketId===5&&!mounted.some(p=>p.source==='equipped'&&p.slotPath.startsWith(part.slotPath+'/')))continue;
  if(!host||!itemId||!socketId){if(chosen)waiting.push(part.slotPath);continue;}
  const values=tunes[part.slotPath]??{};
  const node={itemId,socketId,tunes:chosen?Object.entries(map.tunes[part.itemId]??{}).filter(([,key])=>key in values)
   // The game gives the values to the sliders by place, whatever their ids: in the API's order each pair came out swapped (2027-01-02).
   .sort(([,a],[,b])=>sliderPlace(a)-sliderPlace(b)).map(([tuneId,key])=>({tuneId,value:values[key]})):[],guests:[]};
  host.guests.push(node);nodes[part.slotPath]=node;
 }
 return {config:root,waiting};
}

/** The nodes of the API's tree by slot path. */
function nodesByPath(root,weapon_id,mounted,map){
 const itemAt=Object.fromEntries(mounted.map(part=>[part.slotPath,part.itemId])),nodes={};
 const walk=(node,host,path)=>{for(const guest of node.guests??[]){
  const socket=map.sockets[host]?.[guest.socketId]??map.socketsAny[guest.socketId]??guest.socketId,slotPath=path?`${path}/${socket}`:String(socket);
  nodes[slotPath]=guest;walk(guest,itemAt[slotPath],slotPath);
 }};
 walk(root,weapon_id,'');
 return nodes;
}

/** Makes a code for one server ('garena' or 'global') from an evaluated build. The API adds the built-in parts itself, so the first
 * answer names those that carry attachments and the next request hangs the attachments on them. */
export async function createBuildCode({weapon_id,mounted,tunes},region,{fetchImpl=fetch,mapUrl}={}){
 const map=await loadMap(mapUrl,fetchImpl);
 let made=toApiConfig(weapon_id,mounted,tunes,map),answer,nodes;
 for(;;){
  answer=await askWorker({config:made.config,region},fetchImpl);
  nodes=nodesByPath(answer.weaponBuildConfig??{},weapon_id,mounted,map);
  if(!made.waiting.length)break;
  const next=toApiConfig(weapon_id,mounted,tunes,map,Object.fromEntries(Object.entries(nodes).map(([path,node])=>[path,node.itemId])));
  if(next.waiting.length>=made.waiting.length)throw Error("DeltaForceAPI cannot include the attachments on this gun's built-in parts, so there is no code.");
  made=next;
 }
 // Never hand out a code for another build: every attachment and calibration must come back, and no other attachment.
 const itemAt=Object.fromEntries(mounted.map(part=>[part.slotPath,part.itemId]));
 const same=answer.sharingCode&&mounted.every(part=>{
  if(part.source!=='equipped')return true;
  const node=nodes[part.slotPath],got=Object.fromEntries((node?.tunes??[]).map(tune=>[map.tunes[part.itemId]?.[tune.tuneId],tune.value??0]));
  return map.items[node?.itemId]===part.itemId&&Object.entries(tunes[part.slotPath]??{}).every(([key,value])=>Math.abs((got[key]??0)-value)<1e-3);
 })&&Object.entries(nodes).every(([path,node])=>!map.items[node.itemId]||map.items[node.itemId]===itemAt[path]);
 if(!same)throw Error('The code that came back does not match this build, so it is not shown.');
 return answer.sharingCode;
}
