import {executeModel} from './model/builder_model.mjs?v=45848ed07f39300c';
import * as curves from './runtime/curves.mjs?v=45848ed07f39300c';
import * as kernel from './runtime/kernel.mjs?v=45848ed07f39300c';
import {t as calculate} from './runtime/attributes.mjs?v=45848ed07f39300c';
import {sharedExactIncumbents} from './model/exact_ordinary_incumbents.mjs?v=45848ed07f39300c';
import {DFAPI_WORKER} from './build-code.js?v=45848ed07f39300c';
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
  const data=await loadJSON('./data/catalog.json?v=45848ed07f39300c');
  try {
    const response=await fetch(`${DFAPI_WORKER}/prices.json?v=45848ed07f39300c`,{signal:AbortSignal.timeout(5000)});
    if(!response.ok)return data;
    const {updated_at,prices}=await response.json();
    for(const weapon of data.weapons)if(Number.isFinite(prices[weapon.id]))weapon.price=prices[weapon.id];
    for(const id of Object.keys(data.prices))if(Number.isFinite(prices[id]))data.prices[id]=prices[id];
    data.provenance.price_sources=[{type:'live',currency:'Koen',updated_at,source:'DeltaForceAPI Garena auction priceReference'},...data.provenance.price_sources];
  } catch {}
  return data;
}
const packs=new Map();
let ordinaryCoordinator;
// Lowest Recoil Exact as WebAssembly (accelerated-wasm.mjs): the module compiles once per worker; a failed load stays
// failed, so later searches fall back to Node at once. `acceleratedStop` stops the running solve; a stop that arrives
// before its solve starts (still loading) is kept in `stoppedRuns` by run id and applied when it starts.
let acceleratedModule,acceleratedStop;
const stoppedRuns=new Set();
async function acceleratedSolve(input,runId){
  const controller=new AbortController();
  controller.runId=runId;
  if(stoppedRuns.delete(runId))controller.abort();
  acceleratedStop=controller;
  try{
    const {request,pack,shop,prices,provenance,onProgress}=input;
    const [wasm,core,{buildAcceleratedModel},{defaultRecoilWeights},{ignoredStatLimits}]=await Promise.all([
      import('./accelerated-wasm.mjs?v=45848ed07f39300c'),import('./model/accelerated_core.mjs?v=45848ed07f39300c'),import('./model/accelerated_model.mjs?v=45848ed07f39300c'),
      import('./optimizer_weights.mjs?v=45848ed07f39300c'),import('./model/detailed_stat_values.mjs?v=45848ed07f39300c')]);
    acceleratedModule??=wasm.compileAcceleratedWasm(new URL('./accelerated.wasm?v=45848ed07f39300c',import.meta.url))
      .catch(error=>{throw Error(`WebAssembly did not load: ${error.message}`);});
    const module=await acceleratedModule;
    const {mode}=request;
    const {weights,constraints,budget}=core.workshopConstraints(request,defaultRecoilWeights);
    const {solverRequest,patternConstraint,limits,minimums}=core.prepareSolve({pack,mode,weights,request:constraints,modules});
    // The runtime hash is the export's release version (?v=, a hash of every JS file and accelerated.wasm); an
    // unversioned local copy falls back to the data version.
    const dataVersion=provenance?.data_version??null;
    const runtimeHash=new URL(import.meta.url).searchParams.get('v')??dataVersion;
    const model=buildAcceleratedModel({pack,shop,prices,mode,modules,request:constraints,stamp:{runtimeHash,dataVersion}});
    const out=await wasm.solveAcceleratedWasm({module,model,solverRequest,seconds:request.time_limit_seconds??30,hookMs:250,
        signal:controller.signal,onProgress:line=>onProgress(core.workshopProgress(line.hook))});
    if(out.stopped)out.ignored_stat_limits=ignoredStatLimits(pack,limits);
    core.checkResult(out,{pack,mode,weights,modules,shop,prices,limits,minimums,patternConstraint});
    if(out.exit===1){
      const bad=out.results.find(row=>row.replay!=='identical');
      throw Error(`WebAssembly result failed native replay: ${bad?.label} ${JSON.stringify(bad?.replay)}`);
    }
    const result=core.workshopResult(out,{request,pack,modules,weights,budget});
    result.search_method=request.search_method;
    result.solver.engine='wasm';
    return result;
  }finally{if(acceleratedStop===controller)acceleratedStop=undefined;}
}
// Serial execution bounds memory and preserves the local backend's arithmetic.
let queue=Promise.resolve();
self.onmessage=({data})=>{
  // Outside the queue: the solve it stops is holding the queue.
  if(data.action==='accelerated-stop'){
    if(acceleratedStop&&acceleratedStop.runId===data.runId)acceleratedStop.abort();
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
    if(!packs.has(request.weapon_id))packs.set(request.weapon_id,await loadJSON(`./data/weapons/${request.weapon_id}.json?v=45848ed07f39300c`));
    const ordinarySearch=['exact-ordinary-plan','exact-ordinary-shard','exact-ordinary-merge','exact-ordinary-start','exact-ordinary-advance','exact-ordinary-gpu-starts','exact-ordinary-tail-plan','exact-ordinary-tail-merge'].includes(action);
    if(ordinarySearch&&request.mode==='bd')request.budgets=[catalog.shop.weapons[request.weapon_id].gunsmithLimit];
    const searching=action==='optimize'||action==='accelerated-solve';
    if(searching&&request.mode==='bd')request.budgets=[catalog.shop.weapons[request.weapon_id].gunsmithLimit];
    const allowLegacy=request.allow_legacy===true;delete request.allow_legacy;
    const input={action,request,pack:allowLegacy?packs.get(request.weapon_id):withoutLegacy(packs.get(request.weapon_id)),shop:catalog.shop,prices:catalog.prices,provenance:catalog.provenance,onProgress:progress=>self.postMessage({id,progress})};
    let result;
    if(ordinarySearch){
      input.portableLegacyNorm=true;
      const exact=await import('./model/exact_ordinary.mjs?v=45848ed07f39300c');
      if(action==='exact-ordinary-plan')result=exact.planExactOrdinaryPartitions(input,modules,{
        workers:data.workerCount,jobs:data.jobCount,staged:request.search_method==='exact_ordinary_staged'});
      else if(action==='exact-ordinary-tail-plan')result=exact.planExactOrdinaryTail(input,modules,data.partition,data.helpers);
      else if(action==='exact-ordinary-tail-merge')result=exact.combineExactOrdinaryTail(
        input,modules,data.partition,data.children,data.outputs,data.phase);
      else if(action==='exact-ordinary-gpu-starts'){
        if(!navigator.gpu)result={byPartition:new Map(),report:{status:'fallback',candidates:0,shortlisted:0,reason:'Hardware acceleration is unavailable'}};
        else{
          const [{rankGpuStarts},{openGpuPatternScorer}]=await Promise.all([
            import('./model/ordinary_gpu_rank.mjs?v=45848ed07f39300c'),import('./model/ordinary_gpu_pattern.mjs?v=45848ed07f39300c')]);
          result=await rankGpuStarts(input,modules,data.plan,data.deadline,()=>openGpuPatternScorer(navigator.gpu));
        }
      }
      else if(action==='exact-ordinary-shard')result=exact.solveExactOrdinary(input,modules,{
        partition:data.partition,phase:data.phase,collectArchive:true,deadlineEpochMs:data.deadline,rankedStarts:data.rankedStarts,
        sharedIncumbents:data.incumbentBuffer?sharedExactIncumbents(data.incumbentBuffer):undefined});
      else{
        if(action==='exact-ordinary-start'){
          ordinaryCoordinator=exact.createExactOrdinaryCoordinator(data.plan,input,modules);
          result=ordinaryCoordinator.current();
        }else if(action==='exact-ordinary-advance'){
          if(!ordinaryCoordinator)throw Error('No staged exact ordinary search is running');
          result=ordinaryCoordinator.accept(data.outputs);
        }else{
          result=exact.combineExactOrdinaryShards(data.plan,data.outputs,input,modules);
        }
        const final=action==='exact-ordinary-merge'?result:result.result;
        if(final&&action!=='exact-ordinary-merge')ordinaryCoordinator=undefined;
        for(const row of (final?.results??[]).filter(row=>row.status==='best_found')){
          const replay=await executeModel({...input,action:'evaluate',request:{...request,config:row.config,tunes:row.tunes}},modules);
          if(replay.cost!==row.cost||replay.missing.length||
             JSON.stringify(replay.build.config)!==JSON.stringify(row.config)||
             Object.entries(row.tunes).some(([path,tunes])=>Object.entries(tunes).some(([id,value])=>replay.tunes[path]?.[id]!==value))){
            throw Error('Exact ordinary build failed native replay.');
          }
        }
      }
    }else if(action==='accelerated-solve')result=await acceleratedSolve(input,data.runId);
    else result=await executeModel(input,modules);
    self.postMessage({id,result});
  }catch(error){self.postMessage({id,error:error.message});}
});};
