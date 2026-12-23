// In-game build sharing codes: the Worker decodes a code with DeltaForceAPI GetWeaponBuild; this turns the
// decoded tree of API ids into a Workshop build with data/deltaforceapi_map.json (tools/build_deltaforceapi_map.py).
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

export async function decodeBuildCode(code,{fetchImpl=fetch,mapUrl}={}){
 const [response,map]=await Promise.all([
  fetchImpl(`${DFAPI_WORKER}/build`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})}),
  fetchImpl(mapUrl).then(r=>{if(!r.ok)throw Error('Could not load the build-code map.');return r.json();})]);
 const body=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(body.error??`The build code could not be decoded (${response.status}).`);
 return buildFromApiConfig(body.weaponBuildConfig,map);
}
