import {executeModel} from './model/builder_model.mjs';
import * as curves from './runtime/curves.mjs';
import * as kernel from './runtime/kernel.mjs';
import {t as calculate} from './runtime/attributes.mjs';
import {DFAPI_WORKER} from './build-code.js';
const modules={curves,kernel,calculate};
async function loadJSON(path) {
  const response=await fetch(new URL(path,import.meta.url));
  if(!response.ok)throw Error(`Could not load ${path} (${response.status})`);
  return response.json();
}
let catalog;
// Legacy attachments (pack.legacyItemIds, seasonal parts gone from the game) are offered only when a request asks;
// tools/sync_dfttk_database.py without_legacy is the server's copy of this.
const currentPacks=new WeakMap();
function withoutLegacy(pack){
  if(!pack.legacyItemIds?.length)return pack;
  if(!currentPacks.has(pack)){
    const legacy=new Set(pack.legacyItemIds);
    const socketProviders=Object.fromEntries(Object.entries(pack.assembly.socketProviders).map(([host,provider])=>[host,
      {...provider,sockets:provider.sockets.map(s=>({...s,optionItemIds:s.optionItemIds.filter(id=>!legacy.has(id))}))}]));
    currentPacks.set(pack,{...pack,assembly:{...pack.assembly,socketProviders}});
  }
  return currentPacks.get(pack);
}
// Operations prices refresh daily (Garena auction priceReference) through the Worker; the export's prices stay as
// the fallback for any item it lacks or when it can't be reached.
async function loadCatalog() {
  const data=await loadJSON('./data/catalog.json');
  try {
    const response=await fetch(`${DFAPI_WORKER}/prices.json`,{signal:AbortSignal.timeout(5000)});
    if(!response.ok)return data;
    const {updated_at,prices}=await response.json();
    for(const weapon of data.weapons){const price=prices[weapon.baseId??weapon.id];if(Number.isFinite(price))weapon.price=price;}
    for(const id of Object.keys(data.prices))if(Number.isFinite(prices[id]))data.prices[id]=prices[id];
    data.provenance.price_sources=[{type:'live',currency:'Koen',updated_at,source:'DeltaForceAPI Garena auction priceReference'},...data.provenance.price_sources];
  } catch {}
  return data;
}
const packs=new Map();
// Lowest Recoil and Custom exact searches as WebAssembly (wasm-solver.mjs): the module compiles once per worker; a failed load stays
// failed, so later searches fail at once. `rustStop` stops the running solve; a stop that arrives
// before its solve starts (still loading) is kept in `stoppedRuns` by run id and applied when it starts.
let rustModule,rustStop;
const stoppedRuns=new Set();
async function rustSolve(input,runId){
  const controller=new AbortController();
  controller.runId=runId;
  if(stoppedRuns.delete(runId))controller.abort();
  rustStop=controller;
  try{
    const {request,pack,shop,prices,provenance,onProgress}=input;
    const [wasm,core,{buildRustModel},{defaultRecoilWeights},{ignoredStatLimits}]=await Promise.all([
      import('./wasm-solver.mjs'),import('./model/rust_core.mjs'),import('./model/rust_model.mjs'),
      import('./optimizer_weights.mjs'),import('./model/detailed_stat_values.mjs')]);
    rustModule??=wasm.compileWasm(new URL('./solver.wasm',import.meta.url))
      .catch(error=>{throw Error(`WebAssembly did not load: ${error.message}`);});
    const module=await rustModule;
    const {mode}=request;
    const {weights,constraints,budget}=core.workshopConstraints(request,defaultRecoilWeights);
    const {solverRequest,patternConstraint,limits,minimums,objective,stock}=core.prepareSolve({pack,mode,weights,request:constraints,modules});
    // The runtime hash is the export's release version (?v=, a hash of every JS file and solver.wasm); an
    // unversioned local copy falls back to the data version.
    const dataVersion=provenance?.data_version??null;
    const runtimeHash=new URL(import.meta.url).searchParams.get('v')??dataVersion;
    const model=buildRustModel({pack,shop,prices,mode,modules,request:constraints,stamp:{runtimeHash,dataVersion}});
    const seconds=request.time_limit_seconds??30,started=performance.now();
    const out=await wasm.solveWasm({module,model,solverRequest:request.quick_build===true?core.firstRequest(solverRequest):solverRequest,seconds,hookMs:250,
        signal:controller.signal,onProgress:line=>onProgress(core.workshopProgress(line.hook))});
    if(out.stopped)out.ignored_stat_limits=ignoredStatLimits(pack,limits);
    core.checkResult(out,{pack,mode,weights,modules,shop,prices,limits,minimums,patternConstraint,objective,stock});
    if(request.quick_build===true)await core.addQuickBuild(out,{pack,mode,weights,modules,shop,prices,solverRequest,limits,minimums,patternConstraint,
      signal:controller.signal,seconds:seconds>0?seconds-(performance.now()-started)/1e3||-1:0,
      solve:(solverRequest,seconds)=>wasm.solveWasm({module,model,solverRequest,seconds,hookMs:250,signal:controller.signal,
        onProgress:line=>onProgress(core.workshopProgress({...line.hook,ph:'quick'}))})});
    if(out.exit===1){
      const bad=out.results.find(row=>row.replay!=='identical');
      throw Error(`WebAssembly result failed native replay: ${bad?.label} ${JSON.stringify(bad?.replay)}`);
    }
    const result=core.workshopResult(out,{request,pack,modules,weights,budget});
    result.search_method=request.search_method;
    result.solver.engine='wasm';
    return result;
  }finally{if(rustStop===controller)rustStop=undefined;}
}
// Serial execution bounds memory and preserves the local backend's arithmetic.
let queue=Promise.resolve();
self.onmessage=({data})=>{
  // Outside the queue: the solve it stops is holding the queue.
  if(data.action==='rust-stop'){
    if(rustStop&&rustStop.runId===data.runId)rustStop.abort();
    else stoppedRuns.add(data.runId);
    return;
  }
  queue=queue.then(async()=>{
  const {id,action,request}=data;
  try {
    catalog??=await loadCatalog();
    if(action==='catalog'){self.postMessage({id,result:catalog});return;}
    if(!catalog.weapons.some(w=>w.id===request.weapon_id))throw Error('Unknown weapon');
    if(!['bd','mp','sol'].includes(request.mode))throw Error('Unknown mode');
    if(!Number.isInteger(request.shot_count??20)||(request.shot_count??20)<2||(request.shot_count??20)>200)throw Error('Shot count must be 2–200');
    if(!packs.has(request.weapon_id))packs.set(request.weapon_id,await loadJSON(`./data/weapons/${request.weapon_id}.json`));
    const searching=action==='optimize'||action==='rust-solve';
    if(searching&&request.mode==='bd')request.budgets=[catalog.shop.weapons[request.weapon_id].gunsmithLimit];
    const allowLegacy=request.allow_legacy===true;delete request.allow_legacy;
    const input={action,request,pack:allowLegacy?packs.get(request.weapon_id):withoutLegacy(packs.get(request.weapon_id)),shop:catalog.shop,prices:catalog.prices,provenance:catalog.provenance,onProgress:progress=>self.postMessage({id,progress})};
    let result;
    if(action==='rust-solve')result=await rustSolve(input,data.runId);
    else result=await executeModel(input,modules);
    self.postMessage({id,result});
  }catch(error){self.postMessage({id,error:error.message});}
});};
