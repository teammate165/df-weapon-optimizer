import {defaultRecoilWeights,validateWeights} from './optimizer_weights.mjs?v=76aede3cc1ba5ac6';
import {MAX_CUSTOM_ENTRIES} from './custom-objective.js?v=76aede3cc1ba5ac6';
// One cookie per build, dfw_s2_<8 hex digits>. Saves from before 2026-12-29 (v1: base64 JSON in chunks, named by a second
// cookie) are converted when the store opens; one that cannot be converted stays as it is.
const PREFIX='dfw_s2_',OLD_PREFIX='dfw_saved_v1_';
const MAX_COOKIE=4000,MAX_STORAGE=32000,MAX_BUILDS=100;
const YEAR=365*24*60*60;
// The Lowest Recoil scoring a save was made under: perceived recoil, pattern, camera shake and kick (2026-12-21);
// v3: single/burst recoil (2026-12-22); v4: steeper kick above 0.5, fire rate in pattern and kick (2026-12-25);
// v5: the steeper kick removed (2026-12-26); v6: sideways kick counts double (2026-12-27);
// v7: sudden drops in climb count (2026-12-28); v8: the steady upward kick counts as climb, sideways weight 6; v9: sideways weight 8, kick 10 (2026-12-30).
// Back to v7 since 2027-01-02 (user), so v7 saves are current again.
export const RECOIL_SCORING='perceived-v7';
// A one-time note for a Lowest Recoil save made before the current scoring (its weights load as saved), or for a
// Highest Agility save (removed 2026-12-21: its build loads, its objective does not).
export function savedScoringNote(build){
 if(build?.preset==='agility')return ' Saved with Highest Agility, which was removed; not rescored.';
 return build?.preset==='recoil'&&build.recoil_scoring!==RECOIL_SCORING
  ?' This build was saved under an earlier Low Recoil scoring; its saved weights load as saved (the new default is pattern 60, camera shake 25, kick 15).':'';
}

// JSON in characters a cookie may hold: quotes become ' and commas !, the rest is percent-encoded where needed.
const toCookie=value=>JSON.stringify(value).replace(/[^\w\-.:/{}[\]",]/gu,c=>"!'()*~".includes(c)?`%${c.charCodeAt(0).toString(16)}`:encodeURIComponent(c)).replaceAll('"',"'").replaceAll(',','!');
const fromCookie=text=>JSON.parse(decodeURIComponent(text.replaceAll("'",'"').replaceAll('!',',')));
// Item ids as numbers save their quotes.
const packId=id=>String(Number(id))===id?Number(id):id;
const tunePrefix=item=>`authoring:part:${item}:tune:`;
const OPTIONS={p:'preset',k:'recoil_scoring',w:'weights',a:'objective_weights',f:'firing',j:'objective',r:'all_round',s:'search_method',n:'passes'};
function pack({name,updated_at,build,code}){
 const items=Object.fromEntries(build.config.map(c=>[c.slotPath,c.itemId]));
 // A calibration id repeats its part's id: '-' stands for that prefix, '=' marks an id kept whole.
 const tunes=Object.entries(build.tunes).map(([slot,values])=>[slot,...Object.entries(values).flatMap(([id,value])=>{
  const prefix=tunePrefix(items[slot]);return [id.startsWith(prefix)?`-${id.slice(prefix.length)}`:`=${id}`,value];})]);
 const options=Object.entries(OPTIONS).filter(([,key])=>build[key]!==undefined).map(([short,key])=>[short,build[key]]);
 if(code)options.push(['g',[code.region,code.text]]);
 return toCookie([name,Date.parse(updated_at),packId(build.weapon_id),build.mode,build.shot_count,build.config.flatMap(c=>[c.slotPath,packId(c.itemId)]),tunes,build.locked_slots,Object.fromEntries(options)]);
}
function unpack(text){
 const [name,updated,weapon,mode,shot_count,parts,tunes,locked_slots,{g:code,c:_swapped,...options}]=fromCookie(text);  // `c`: codes from before 2027-01-02, sliders swapped
 if(typeof name!=='string'||!name.trim()||name.length>80)throw Error();
 const config=Array.from({length:parts.length/2},(_,i)=>({slotPath:parts[2*i],itemId:String(parts[2*i+1])})),items=Object.fromEntries(config.map(c=>[c.slotPath,c.itemId]));
 const build={weapon_id:String(weapon),mode,config,tunes:Object.fromEntries(tunes.map(([slot,...values])=>[slot,Object.fromEntries(Array.from({length:values.length/2},(_,i)=>{
   const id=values[2*i];return [(id[0]==='-'?tunePrefix(items[slot]):'')+id.slice(1),values[2*i+1]];}))])),
  shot_count,locked_slots,...Object.fromEntries(Object.entries(options).map(([short,value])=>[OPTIONS[short],value]))};
 validate(build);
 return {name,updated_at:new Date(updated).toISOString(),build,...(code?{code:{region:String(code[0]),text:String(code[1])}}:{})};
}
function decode(value){
 const raw=atob(value.replaceAll('-','+').replaceAll('_','/'));
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(raw,c=>c.charCodeAt(0))));
}
function validate(build){
 if(!build||typeof build.weapon_id!=='string'||!['bd','sol','mp'].includes(build.mode)||!Array.isArray(build.config)||!build.tunes||typeof build.tunes!=='object'||Array.isArray(build.tunes))throw Error('Invalid saved build');
 if(build.config.some(c=>!c||typeof c.slotPath!=='string'||typeof c.itemId!=='string')||new Set(build.config.map(c=>c.slotPath)).size!==build.config.length)throw Error('Invalid saved attachments');
 if(Object.values(build.tunes).some(v=>!v||typeof v!=='object'||Array.isArray(v)||Object.values(v).some(x=>!Number.isFinite(x))))throw Error('Invalid saved calibration');
 if(!Number.isInteger(build.shot_count)||build.shot_count<2||build.shot_count>200||!Array.isArray(build.locked_slots)||build.locked_slots.some(x=>typeof x!=='string'))throw Error('Invalid saved build settings');
 if(build.preset!==undefined&&!['recoil','agility','custom'].includes(build.preset))throw Error('Invalid saved preset');
 if(build.preset==='custom'&&(!Array.isArray(build.objective)||build.objective.length<1||build.objective.length>MAX_CUSTOM_ENTRIES
  ||build.objective.some(t=>typeof t?.stat!=='string'||!['lower','higher'].includes(t.direction))
  ||new Set(build.objective.map(t=>t.stat)).size!==build.objective.length))throw Error('Invalid saved priority list');
 // 'anytime', 'exact_ordinary' and 'accelerated' (the Rust solver before 2026-12-21) are accepted from older saves and load as current methods.
 if(build.search_method!==undefined&&!['anytime','exact_ordinary','exact_ordinary_staged','coordinate_passes','rust','accelerated'].includes(build.search_method))throw Error('Invalid search method');
 if(build.search_method==='coordinate_passes'&&(!Number.isInteger(build.passes)||build.passes<1||build.passes>20))throw Error('Invalid coordinate pass settings');
 if(build.weights!==undefined)validateWeights(build.weights,defaultRecoilWeights);
 // Highest Agility's weights (preset removed 2026-12-21; older saves still carry them).
 if(build.objective_weights!==undefined)validateWeights(build.objective_weights,{handling:0,accuracy:0,recoil:0});
}

// The complete save/read/delete interface hides the cookie format and rollback.
export function createSavedBuildStore({document:doc=globalThis.document,secure=globalThis.location?.protocol==='https:'}={}){
 const jar=()=>new Map(doc.cookie.split(/;\s*/).filter(Boolean).map(pair=>{const at=pair.indexOf('=');return[pair.slice(0,at),pair.slice(at+1)];}));
 const write=(key,value,age=YEAR)=>{doc.cookie=`${key}=${value}; Path=/; Max-Age=${age}; SameSite=Strict${secure?'; Secure':''}`;};
 const erase=key=>write(key,'',0);
 // Old ids have 32 digits.
 const isOld=id=>/^[a-f0-9]{32}$/.test(id);
 const checkId=id=>{if(typeof id!=='string'||!/^([a-f0-9]{8}|[a-f0-9]{32})$/.test(id))throw Error('Invalid saved build ID');};
 const owned=()=>[...jar()].filter(([key])=>key.startsWith(PREFIX)||key.startsWith(OLD_PREFIX));
 const usage=()=>owned().reduce((sum,[key,value])=>sum+key.length+value.length+2,0);
 function readOld(id){
  const cookies=jar(),meta=decode(cookies.get(`${OLD_PREFIX}${id}_meta`)??'');
  if(!meta||!isOld(meta.r)||!Number.isInteger(meta.n)||meta.n<1||meta.n>4)throw Error();
  const chunks=Array.from({length:meta.n},(_,i)=>cookies.get(`${OLD_PREFIX}${id}_${meta.r}_${i}`));
  if(chunks.some(x=>!x))throw Error();
  const p=decode(chunks.join(''));
  if(p.v!==1||p.i!==id||typeof p.n!=='string'||!p.n.trim()||p.n.length>80||typeof p.u!=='string')throw Error();
  const build={weapon_id:p.w,mode:p.m,config:p.c.map(([slotPath,itemId])=>({slotPath,itemId})),tunes:Object.fromEntries(p.t.map(([slot,values])=>[slot,Object.fromEntries(values)])),shot_count:p.s,locked_slots:p.l,
   ...(p.o?{preset:p.o.p,...(p.o.k?{recoil_scoring:p.o.k}:{}),...(p.o.w?{weights:p.o.w}:{}),...(p.o.a?{objective_weights:p.o.a}:{}),...(p.o.f?{firing:p.o.f}:{}),...(p.o.j?{objective:p.o.j}:{}),...(p.o.r?{all_round:true}:{}),...(p.o.s?{search_method:p.o.s,...(p.o.n===undefined?{}:{passes:p.o.n})}:{})}:{})};
  validate(build);
  return {name:p.n,updated_at:p.u,build};
 }
 function read(id){
  checkId(id);
  try{return {id,...(isOld(id)?readOld(id):unpack(jar().get(PREFIX+id)??''))};}
  catch{throw Error('This saved build is incomplete or unreadable. You can delete it and save a new copy.');}
 }
 function list(){
  return owned().filter(([key])=>key.startsWith(PREFIX)||key.endsWith('_meta')).map(([key])=>{
   const id=key.startsWith(PREFIX)?key.slice(PREFIX.length):key.slice(OLD_PREFIX.length,-5);
   try{return read(id);}catch(error){return{id,name:'Unreadable saved build',error:error.message};}
  }).sort((a,b)=>(b.updated_at??'').localeCompare(a.updated_at??''));
 }
 // Writing a cookie replaces it whole or not at all. A browser may drop other cookies to make room: put them back.
 function store(id,text){
  const key=PREFIX+id,before=owned(),old=jar().get(key);
  write(key,text);
  const kept=jar();
  if(kept.get(key)===text&&before.every(([other,value])=>other===key||kept.get(other)===value))return;
  if(old===undefined)erase(key);
  for(const [other,value] of before)if(jar().get(other)!==value)write(other,value);
  throw Error('The browser could not save these cookies. Check cookie settings or free storage; the previous build was kept.');
 }
 function save(build,name,id=crypto.randomUUID().slice(0,8)){
  validate(build);name=String(name).trim();
  if(!name||name.length>80)throw Error('Use a build name between 1 and 80 characters');
  checkId(id);
  // Replacing a save still in the old format: the new copy first, then the old one goes.
  if(isOld(id)){const fresh=save(build,name);remove(id);return fresh;}
  const {recoil_scoring:_,...rest}=build;
  put(id,pack({name,updated_at:new Date().toISOString(),build:{...rest,...(build.preset==='recoil'?{recoil_scoring:RECOIL_SCORING}:{})}}));
  return read(id);
 }
 function put(id,text){
  if(PREFIX.length+id.length+text.length>MAX_COOKIE)throw Error('This build is too large for cookie storage. Download the JSON instead.');
  const old=jar().get(PREFIX+id),room=old===undefined?PREFIX.length+id.length+2:-old.length;
  if(usage()+room+text.length>MAX_STORAGE||old===undefined&&owned().length>=MAX_BUILDS)throw Error('Cookie storage is full. Delete a saved build or download the JSON instead.');
  store(id,text);
 }
 /** Keeps an in-game code with a save, unless that save was replaced since. */
 function addCode({id,updated_at},code){
  const {id:_,error,...saved}=read(id);
  if(saved.updated_at===updated_at)put(id,pack({...saved,code}));
 }
 function remove(id){
  checkId(id);
  const mine=()=>owned().filter(([key])=>isOld(id)?key.startsWith(`${OLD_PREFIX}${id}_`):key===PREFIX+id);
  for(const [key] of mine())erase(key);
  if(mine().length)throw Error('The browser could not delete this saved build');
 }
 // The old copy goes only once the new one reads back the same.
 for(const {id,error,...saved} of list())if(isOld(id)&&!error)try{
  const text=pack(saved),fresh=id.slice(0,8);
  if(PREFIX.length+8+text.length>MAX_COOKIE||JSON.stringify(unpack(text))!==JSON.stringify(saved))continue;
  // Another build already has this short id, unless an earlier conversion stopped halfway.
  const taken=jar().get(PREFIX+fresh);
  if(taken!==undefined&&taken!==text)continue;
  if(taken===undefined)store(fresh,text);
  remove(id);
 }catch{/* The old copy still loads. */}
 return {list,read,save,addCode,remove,usage,capacity:MAX_STORAGE};
}
