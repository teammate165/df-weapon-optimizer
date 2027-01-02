import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSavedBuildStore,RECOIL_SCORING,savedScoringNote} from '../builder/saved-builds.js';

class BrowserCookies{
 data=new Map([['unrelated','keep']]);
 block=false;
 writes=0;
 failAt=Infinity;
 limit=Infinity;
 get cookie(){return [...this.data].map(([k,v])=>`${k}=${v}`).join('; ');}
 set cookie(text){
  this.writes++;
  const [pair,...flags]=text.split('; '),at=pair.indexOf('='),key=pair.slice(0,at),value=pair.slice(at+1);
  if(flags.includes('Max-Age=0')){this.data.delete(key);return;}
  if(this.block||this.writes===this.failAt||pair.length>4096)return;
  this.data.set(key,value);
  while(this.data.size>this.limit)this.data.delete(this.data.keys().next().value);
 }
}
const build={weapon_id:'18010000001',mode:'sol',config:[{slotPath:'1',itemId:'13030000109'}],tunes:{'1':Object.fromEntries(Array.from({length:45},(_,i)=>[`authoring:part:13030000109:tune:${'dimension'.repeat(5)}:${i}`,i*.2]))},shot_count:32,locked_slots:['1']};
const doc=new BrowserCookies(),store=createSavedBuildStore({document:doc});
const saved=store.save(build,'M4 / ทดสอบ <saved>');
assert.equal(doc.data.size,2,'one cookie per build');
assert(!/[\s",;\\\x80-\uffff]/.test([...doc.data.values()].join('')),'only characters a cookie may hold');
assert.deepEqual(createSavedBuildStore({document:doc}).read(saved.id).build,build);
assert.equal(store.read(saved.id).name,'M4 / ทดสอบ <saved>');
// Saves from before the 2026-12-21 rename name the Rust solver 'accelerated'.
assert.equal(store.read(store.save({...build,preset:'recoil',search_method:'accelerated'},'Old').id).build.search_method,'accelerated');
const oldUsage=store.usage();
const simpler={...build,tunes:{'1':{weight:.4}}};
store.save(simpler,'Replaced',saved.id);
assert.deepEqual(store.read(saved.id).build,simpler);
assert(store.usage()<oldUsage,'replacement must release the old copy');
doc.block=true;
assert.throws(()=>store.save(build,'Failed replacement',saved.id),/could not save/);
assert.equal(store.read(saved.id).name,'Replaced');
doc.block=false;
doc.failAt=doc.writes+1;
assert.throws(()=>store.save(build,'Partial write',saved.id),/could not save/);
assert.equal(store.read(saved.id).name,'Replaced');
doc.failAt=Infinity;
let count=store.list().length;
for(let i=0;i<20;i++){
 try{store.save(build,`Extra ${i}`);count++;}
 catch(error){assert.match(error.message,/storage is full/);break;}
}
assert.equal(store.list().length,count);
assert(store.usage()<=store.capacity);
assert.equal(doc.data.get('unrelated'),'keep');
store.remove(saved.id);
assert(!store.list().some(row=>row.id===saved.id));
const corrupt=store.list()[0];
const cookie=[...doc.data.keys()].find(key=>key.includes(corrupt.id));
doc.data.set(cookie,doc.data.get(cookie).slice(0,-9));
assert(store.list().find(row=>row.id===corrupt.id).error);
assert.throws(()=>store.read(corrupt.id),/incomplete or unreadable/);
store.remove(corrupt.id);
assert(!store.list().some(row=>row.id===corrupt.id));
assert.throws(()=>store.save({...build,tunes:{'1':{bad:NaN}}},'Bad'),/Invalid saved calibration/);
const limited=new BrowserCookies();limited.data.clear();
const limitedStore=createSavedBuildStore({document:limited});
const previous=limitedStore.save(simpler,'Keep me');limited.limit=limited.data.size;
assert.throws(()=>limitedStore.save(simpler,'Would evict'),/could not save/);
assert.equal(limitedStore.read(previous.id).name,'Keep me');
assert.equal(limitedStore.list().length,1);
// Builds produced by either search method must save and reload with their objective.
const optimizerDoc=new BrowserCookies(),optimizerStore=createSavedBuildStore({document:optimizerDoc});
const exactBuild={...simpler,preset:'recoil',weights:{pattern:.4,camera:.2,kick:.4},search_method:'exact_ordinary_staged'};
assert.equal(optimizerStore.read(optimizerStore.save(exactBuild,'Exact result').id).build.search_method,'exact_ordinary_staged');
const passBuild={...simpler,preset:'agility',objective_weights:{handling:.5,accuracy:.3,recoil:.2},search_method:'coordinate_passes',passes:12};
assert.equal(optimizerStore.read(optimizerStore.save(passBuild,'Pass result').id).build.passes,12);
assert.throws(()=>optimizerStore.save({...passBuild,passes:0},'Bad passes'),/Invalid coordinate pass settings/);
assert.throws(()=>optimizerStore.save({...exactBuild,search_method:'unknown'},'Bad method'),/Invalid search method/);
// Lowest Recoil saves carry the scoring they were made under (perceived recoil, 2026-12-21); an older save (none, or
// the 2026-12-07 kick score) loads with a one-time note. Highest Agility saves below.
assert.equal(RECOIL_SCORING,'perceived-v9');
const stamped=optimizerStore.read(optimizerStore.save(exactBuild,'Stamped').id).build;
assert.equal(stamped.recoil_scoring,'perceived-v9');
assert.equal(savedScoringNote(stamped),'');
const {recoil_scoring:_,...older}=stamped;
// Its saved weights load as saved (often kick only), so the note must not claim the new mix applies.
assert.match(savedScoringNote(older),/saved under an earlier Low Recoil scoring; its saved weights load as saved \(the new default is pattern 65, camera shake 25, kick 10\)/);
assert.match(savedScoringNote({...stamped,recoil_scoring:'kick-felt-v1'}),/earlier Low Recoil scoring/);
// A Highest Agility save (removed 2026-12-21) still loads, shown as from the removed preset, not rescored.
assert.equal(optimizerStore.read(optimizerStore.save(passBuild,'Agility').id).build.recoil_scoring,undefined);
assert.match(savedScoringNote({...passBuild}),/Saved with Highest Agility, which was removed; not rescored\./);
assert.equal(savedScoringNote(simpler),'');
// An in-game code is kept with its save, and goes when the build is replaced.
const coded=optimizerStore.save(exactBuild,'Coded'),code={region:'global',text:'AN-94 Assault Rifle-Operations-6M6JFB407BHG7VECLTQNF'};
optimizerStore.addCode(coded,code);
assert.deepEqual(optimizerStore.read(coded.id),{...coded,code});
optimizerStore.addCode({...coded,updated_at:'2020-01-01T00:00:00.000Z'},{...code,text:'late'});
assert.equal(optimizerStore.read(coded.id).code.text,code.text,'a code made for an older copy is dropped');
// A code saved before 2027-01-02 had each part's two sliders swapped: it is dropped, the build stays.
const codedKey=`dfw_s2_${coded.id}`,codedCookie=optimizerDoc.cookie.split('; ').find(pair=>pair.startsWith(codedKey));
assert(codedCookie.includes("'g':["));
optimizerDoc.cookie=`${codedCookie.replace("'g':[","'c':[")}; Path=/`;
assert.deepEqual(optimizerStore.read(coded.id),coded);
assert.equal(optimizerStore.save(simpler,'Coded',coded.id).code,undefined);
// Saves the released site wrote before 2026-12-29 load unchanged, and take less room once converted.
const v1=JSON.parse(readFileSync(new URL('./fixtures/saved_builds_v1.json',import.meta.url),'utf8'));
const oldCookies=()=>{const jar=new BrowserCookies();for(const [key,value] of Object.entries(v1.cookies))jar.data.set(key,value);return jar;};
const plain=rows=>rows.map(({name,updated_at,build})=>JSON.parse(JSON.stringify({name,updated_at,build}))).sort((a,b)=>a.name<b.name?-1:1);
const oldSize=Object.entries(v1.cookies).reduce((sum,[key,value])=>sum+key.length+value.length+2,0);
const converted=oldCookies(),convertedStore=createSavedBuildStore({document:converted});
assert.deepEqual(plain(convertedStore.list()),plain(v1.saves));
assert(![...converted.data.keys()].some(key=>key.startsWith('dfw_saved_v1_')),'the old copies are gone');
assert(convertedStore.usage()<oldSize/2,`${convertedStore.usage()} of ${oldSize} bytes`);
console.log(`old saves: ${oldSize} bytes, converted: ${convertedStore.usage()}`);
assert.deepEqual(plain(createSavedBuildStore({document:converted}).list()),plain(v1.saves),'a second visit changes nothing');
// Where the browser refuses the new cookies, the old ones stay and load, and can still be deleted.
const refused=oldCookies();refused.block=true;
const refusedStore=createSavedBuildStore({document:refused});
assert.deepEqual(plain(refusedStore.list()),plain(v1.saves));
refused.block=false;
const replaced=refusedStore.save(simpler,'New copy',refusedStore.list()[0].id);
assert.equal(refusedStore.read(replaced.id).name,'New copy');
assert.equal(refusedStore.list().length,v1.saves.length);
refusedStore.remove(refusedStore.list().at(-1).id);
assert.equal(refusedStore.list().length,v1.saves.length-1);
// Stopped between writing the new copy and deleting the old one: the next visit finishes.
const halfway=oldCookies(),erased=Object.getOwnPropertyDescriptor(BrowserCookies.prototype,'cookie');
Object.defineProperty(halfway,'cookie',{configurable:true,get(){return erased.get.call(this);},set(text){if(!text.includes('Max-Age=0'))erased.set.call(this,text);}});
createSavedBuildStore({document:halfway});delete halfway.cookie;
assert.deepEqual(plain(createSavedBuildStore({document:halfway}).list()),plain(v1.saves));
// An old save with a missing piece stays listed as unreadable, untouched.
const broken=oldCookies();broken.data.delete([...broken.data.keys()].find(key=>key.endsWith('_0')));
const brokenStore=createSavedBuildStore({document:broken});
assert.equal(brokenStore.list().filter(row=>row.error).length,1);
brokenStore.remove(brokenStore.list().find(row=>row.error).id);
assert.equal(brokenStore.list().length,v1.saves.length-1);
console.log('Saved builds passed: reload, Unicode, old saves, overwrite, blocked/partial/evicting writes, capacity, corruption, deletion and both search methods.');
