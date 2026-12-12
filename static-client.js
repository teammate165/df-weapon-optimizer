import {exactOrdinaryProgress, exactOrdinaryShardProgress} from './model/exact_ordinary_progress.mjs?v=21eb9293a971b3f8';
import {createExactOrdinaryPhase} from './model/exact_ordinary_phase.mjs?v=21eb9293a971b3f8';

// Dedicated module workers require only ordinary static hosting and messages.
export function searchWorkerCount({hardwareConcurrency=globalThis.navigator?.hardwareConcurrency,deviceMemory=globalThis.navigator?.deviceMemory}={}){
 const cores=Number.isFinite(hardwareConcurrency)?Math.max(1,Math.floor(hardwareConcurrency)):2;
 return Math.max(1,Math.min(Number.isFinite(deviceMemory)&&deviceMemory<=4?2:8,cores-1));
}
// Lowest Recoil Exact runs the Accelerated solver as WebAssembly (static-worker.js accelerated-solve) unless this
// names a reason not to; the search then runs on Node Exact ordinary and the result says why (solver.engine_reason).
export function wasmRoute(request,{engine}={}){
 if(engine==='node')return 'engine=node forces Node Exact ordinary';
 if(typeof WebAssembly!=='object')return 'WebAssembly is unavailable in this browser';
 if((request.preset??'recoil')!=='recoil')return 'Only Lowest Recoil runs on WebAssembly';
 if(request.search_method!=='exact_ordinary_staged')return 'Only the exact search runs on WebAssembly';
 return null;
}
export function createStaticClient({workerCount=searchWorkerCount(),
 engine=new URLSearchParams(globalThis.location?.search).get('engine'),
 exactOrdinary=true,
 exactOrdinaryJobs=Number(new URLSearchParams(globalThis.location?.search).get('exact-jobs'))||32,
 exactOrdinaryTailDelayMs=3000,
 shareExactIncumbents=true,
 gpuStarts=new URLSearchParams(globalThis.location?.search).get('webgpu')==='1'}={}) {
 const count=Math.max(1,Math.min(8,Math.floor(workerCount)||1)),pending=new Map(),workers=new Set(),stops=new Map();
 let serial=0,primary,optimizing=false;
 const abortError=()=>new DOMException('Search cancelled.','AbortError');
 const retire=(worker,error)=>{
  for(const [id,task]of pending)if(task.worker===worker){pending.delete(id);task.reject(error);}
  worker.terminate();workers.delete(worker);if(primary===worker)primary=null;
 };
 const spawn=()=>{
  const worker=new Worker(new URL('./static-worker.js?v=21eb9293a971b3f8',import.meta.url),{type:'module'});workers.add(worker);
  worker.onmessage=({data})=>{
   const task=pending.get(data.id);if(!task||task.worker!==worker)return;
   if(data.progress){task.onProgress?.(data.progress);return;}
   pending.delete(data.id);if(data.error)task.reject(new Error(data.error));else task.resolve(data.result);
  };
  const fail=event=>{
   const error=new Error(event.message||'Calculation worker failed. Try again.');
   retire(worker,error);
  };
  worker.onerror=fail;worker.onmessageerror=fail;return worker;
 };
 const main=()=>primary??=spawn();
 const send=(worker,action,request,{onProgress,...extra}={})=>new Promise((resolve,reject)=>{
  const id=++serial;pending.set(id,{worker,resolve,reject,onProgress});
  try{worker.postMessage({id,action,request,...extra});}catch(error){pending.delete(id);reject(error);}
 });
 const abort=()=>{
  for(const worker of workers)worker.terminate();workers.clear();primary=null;
  for(const task of pending.values())task.reject(abortError());pending.clear();
 };
 // Coordinate passes (the only non-exact engine) runs in one worker.
 const optimize=async(request,{onProgress})=>{
  if(optimizing)throw Error('A search is already running.');
  optimizing=true;
  try{return await send(main(),'optimize',request,{onProgress});}
  finally{optimizing=false;}
 };
 // WebAssembly runs in the primary worker (which caches the compiled module) and stops through its run id.
 // `run.stopped` records a stop, so a failure after it is never turned into a Node search.
 const optimizeWasm=async({run_id:runId=crypto.randomUUID(),...request},{onProgress},run)=>{
  if(optimizing)throw Error('A search is already running.');
  optimizing=true;
  const worker=main();
  stops.set(runId,()=>{run.stopped=true;worker.postMessage({action:'accelerated-stop',runId});});
  try{return await send(worker,'accelerated-solve',request,{onProgress,runId});}
  finally{stops.delete(runId);optimizing=false;}
 };
 const optimizeOrdinary=async(request,{signal,onProgress})=>{
  if(optimizing)throw Error('A search is already running.');
  optimizing=true;
  const pool=[],started=performance.now();
  const duration=(request.time_limit_seconds??30)*1000,end=duration===0?Infinity:Date.now()+duration;
  const deadline=end-Math.min(1500,Math.floor(duration/10));
  let timer,coordinator;
  try{
   const workerCount=Math.min(4,count);
   const jobCount=Number.isSafeInteger(exactOrdinaryJobs)?Math.max(workerCount,Math.min(128,exactOrdinaryJobs)):workerCount;
   const plan=await send(main(),'exact-ordinary-plan',request,{workerCount,jobCount});
   signal?.throwIfAborted();
   const staged=request.search_method==='exact_ordinary_staged';
   let gpuReport, rankedStarts;
   if(staged&&(request.hardware_acceleration??gpuStarts)){
    // rankGpuStarts bounds its own sampling and GPU wait; this also covers worker and module startup.
    const timeout=Math.min(7000,(deadline-Date.now())/4);
    gpuReport={status:'skipped',candidates:0,shortlisted:0,reason:'Insufficient search time'};
    if(timeout>=150){
     let gpuWorker,gpuTimer;
     try{
      gpuWorker=spawn();
      const result=await Promise.race([
       send(gpuWorker,'exact-ordinary-gpu-starts',request,{plan,deadline}),
       new Promise((_,reject)=>{gpuTimer=setTimeout(()=>reject(Error('Hardware-accelerated shortlist timed out')),timeout);}),
      ]);
      rankedStarts=result.byPartition;
      gpuReport=result.report;
     }catch(error){
      signal?.throwIfAborted();
      gpuReport={status:'fallback',candidates:0,shortlisted:0,reason:error.message};
     }finally{
      clearTimeout(gpuTimer);
      if(workers.has(gpuWorker))retire(gpuWorker,abortError());
     }
    }
   }
   const runPass=async phase=>{
   if(phase&&Date.now()>=deadline)return [];
   const latest=new Map(),outputs=[],errors=[];
   const sharedPhase=shareExactIncumbents&&phase?createExactOrdinaryPhase(phase,Infinity,()=>Infinity):null;
   const incumbentBuffer=sharedPhase&&globalThis.crossOriginIsolated&&typeof SharedArrayBuffer==='function'
    ?new SharedArrayBuffer(BigUint64Array.BYTES_PER_ELEMENT):undefined;
   let activeWorkers=0;
   let activeHelpers=0,tailTimer,planningTail=false;
   const inFlight=new Set(),queuedHelpers=new Set();
   const freeSlots=()=>workerCount-activeWorkers-activeHelpers;
   const canAssist=Boolean(phase)&&workerCount>=2;
   const phaseStart=performance.now();
   const publish=()=>{
    if(!onProgress)return;
    const progress=exactOrdinaryProgress(plan,latest,phase,performance.now()-phaseStart);
    const tail=progress.partitions-progress.closed_partitions===1
     ?[...inFlight].find(job=>!job.tailHelper):undefined;
    const liveHelpers=tail?[...inFlight].filter(job=>job.tailHelper&&job.rootId===tail.rootId):[];
    onProgress({...progress,workers:canAssist?workerCount:Math.min(workerCount,plan.length),
     active_workers:activeWorkers+activeHelpers,active_helpers:activeHelpers,gpu_starts:gpuReport,
     tail_partition:tail?{id:tail.rootId,elapsed_ms:performance.now()-tail.dispatchedAt,
      helpers:liveHelpers.length,helper_nodes:liveHelpers.reduce((sum,job)=>sum+(job.progress?.tree_nodes??0),0),
      ...tail.progress}:undefined});
   };
   publish();
   let cursor=0;
   const scheduleTail=()=>{
    if(!canAssist||cursor<plan.length||!inFlight.size||signal?.aborted||Date.now()>=deadline){
     clearTimeout(tailTimer);tailTimer=undefined;return;
    }
    while(freeSlots()>0&&queuedHelpers.size)queuedHelpers.values().next().value.start();
    const parent=[...inFlight].find(job=>!job.attempted);
    if(!parent||freeSlots()<=0||planningTail||Date.now()+exactOrdinaryTailDelayMs+2000>=deadline){
     clearTimeout(tailTimer);tailTimer=undefined;return;
    }
    if(!tailTimer)tailTimer=setTimeout(async()=>{
     tailTimer=undefined;
     const remaining=[...inFlight].find(job=>!job.attempted);
     if(!remaining||freeSlots()<=0||signal?.aborted||Date.now()>=deadline)return;
     planningTail=true;
     try{await remaining.prepare(Math.max(2,freeSlots()));}
     finally{planningTail=false;scheduleTail();}
    },exactOrdinaryTailDelayMs);
   };
   const runShard=async(owner,partition,shardPhase,buffer,{rootId=partition.id,tailDepth=0,onProgress}={})=>{
     const tailHelper=tailDepth>0;
     const dispatchedAt=performance.now();
     let finished=false;
     let resolveAssisted;
     const assisted=new Promise(resolve=>{resolveAssisted=resolve;});
     const helperWorkers=new Set(),waiting=new Set();
     const stopHelpers=()=>{
      for(const job of waiting){
       queuedHelpers.delete(job);job.reject(abortError());
      }
      waiting.clear();
      for(const worker of helperWorkers){
       helperWorkers.delete(worker);activeHelpers--;
       if(workers.has(worker))retire(worker,abortError());
      }
     };
     const last={
      rootId,tailHelper,partition,dispatchedAt,
      attempted:false,
      async prepare(helpers){
       if(finished||signal?.aborted)return;
       last.attempted=true;
       try{
        const children=await send(coordinator,'exact-ordinary-tail-plan',request,{partition,helpers});
        if(finished||signal?.aborted||Date.now()>=deadline||children.length<2)return;
        const helperPhase={...phase,incumbent:sharedPhase?.best()??phase.incumbent};
        // The parent can be cancelled only if helpers prove the whole domain
        // using witnesses they retain. Isolate their live cutoffs from it.
        const helperBuffer=incumbentBuffer?new SharedArrayBuffer(BigUint64Array.BYTES_PER_ELEMENT):undefined;
        const reports=children.map(child=>new Promise((resolve,reject)=>{
         const job={reject,async start(){
          queuedHelpers.delete(job);waiting.delete(job);
          let worker;
          try{
           worker=spawn();helperWorkers.add(worker);
           activeHelpers++;publish();
           resolve(await runShard(worker,child,helperPhase,helperBuffer,{rootId,tailDepth:tailDepth+1}));
          }catch(error){reject(error);}
          finally{
           if(helperWorkers.delete(worker))activeHelpers--;
           if(workers.has(worker))retire(worker,abortError());
           if(!finished)publish();
           scheduleTail();
          }
         }};
         waiting.add(job);queuedHelpers.add(job);
        }));
        Promise.all(reports).then(async outputs=>{
         if(finished||signal?.aborted)return;
         const result=await send(coordinator,'exact-ordinary-tail-merge',request,{
          partition,children,outputs,phase:phase.kind});
         if(result&&!finished)resolveAssisted(result);
        }).catch(()=>{stopHelpers();scheduleTail();});
       }catch{
        // The original search remains active and can still close the partition.
        stopHelpers();
       }
      },
     };
     inFlight.add(last);scheduleTail();
     try{
      const original=send(owner,'exact-ordinary-shard',request,{
       partition,deadline,phase:shardPhase,incumbentBuffer:buffer,tailHelper,tailDepth,
       rankedStarts:!tailHelper&&phase?.kind==='maximum'?rankedStarts?.get(partition.id):undefined,
       onProgress:p=>{last.progress=p;if(onProgress)onProgress(p);else publish();}});
      const result=await (canAssist?Promise.race([original,assisted]):original);
      if(result.solver.mount_pruning?.tail_jobs){
       result.solver.elapsed_ms=performance.now()-dispatchedAt;
       if(workers.has(owner))retire(owner,abortError());
      }
      return result;
     }finally{
      finished=true;
      stopHelpers();
      inFlight.delete(last);
     }
   };
   const jobs=Array.from({length:Math.min(workerCount,plan.length)},(_,index)=>Promise.resolve().then(async()=>{
    while(cursor<plan.length&&!signal?.aborted&&Date.now()<end){
     const partition=plan[cursor++];
     activeWorkers++;
     try{
      if(!workers.has(pool[index]))pool[index]=spawn();
      const shardPhase=sharedPhase?{...phase,incumbent:sharedPhase.best()}:phase;
      const result=await runShard(pool[index],partition,shardPhase,incumbentBuffer,{onProgress:p=>{
       latest.set(partition.id,p);publish();
      }});
      outputs.push(result);
      if(sharedPhase)for(const row of result.price_archive)sharedPhase.observe(row);
      latest.set(partition.id,exactOrdinaryShardProgress(result));
     }catch(error){errors.push(error);}
     finally{
      activeWorkers--;
      scheduleTail();
      publish();
     }
    }
   }));
   const completed=Promise.allSettled(jobs);
   const settled=await (Number.isFinite(end)?Promise.race([completed,new Promise(resolve=>{
    timer=setTimeout(()=>resolve(null),Math.max(0,end-Date.now()));
   })]):completed);
   clearTimeout(timer);
   clearTimeout(tailTimer);
   signal?.throwIfAborted();
   if(settled&&!outputs.length&&errors.length&&(!phase||phase.kind==='maximum'))throw errors[0];
   if(!settled)for(const worker of pool)if(workers.has(worker))retire(worker,Error('Exact ordinary worker reached its deadline.'));
   return outputs;
   };
   let result;
   if(staged){
    coordinator=spawn();
    let next=await send(coordinator,'exact-ordinary-start',request,{plan});
    while(next.phase){
     const outputs=await runPass(next.phase);
     next=await send(coordinator,'exact-ordinary-advance',request,{outputs});
    }
    result=next.result;
   }else{
    const outputs=await runPass();
    result=await send(main(),'exact-ordinary-merge',request,{plan,outputs});
   }
   result.solver.elapsed_ms=performance.now()-started;
   result.solver.workers=pool.length;
   result.solver.partition_count=plan.length;
   for(const pass of result.solver.phases??[]){
    pass.workers=pool.length;
    pass.partition_count=plan.length;
   }
   if(gpuReport)result.solver.gpu_starts=gpuReport;
   return result;
  }finally{
   clearTimeout(timer);
   if(workers.has(coordinator))retire(coordinator,abortError());
   for(const worker of pool)if(workers.has(worker))retire(worker,abortError());
   optimizing=false;
  }
 };
 const client=async(action,request,{signal,onProgress}={})=>{
  if(action==='dispose'){abort();return;}
  const exact=action==='optimize'&&exactOrdinary&&['exact_ordinary','exact_ordinary_staged'].includes(request.search_method);
  signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true});
  try{
   if(exact){
    let reason=wasmRoute(request,{engine});
    const {run_id:_,...ordinary}=request;
    if(reason===null){
     const run={stopped:false},started=Date.now();
     try{return await optimizeWasm(request,{onProgress},run);}
     catch(error){
      if(signal?.aborted||error.name==='AbortError')throw error;
      if(run.stopped)throw abortError();
      reason=error.message;
     }
     // The fallback gets only the time left of the request's limit (0: none).
     const limit=request.time_limit_seconds??30;
     if(limit>0){
      const left=limit-(Date.now()-started)/1000;
      if(left<1)throw Error(`${reason} (no search time left for the Node solver)`);
      ordinary.time_limit_seconds=Math.floor(left);
     }
    }
    const result=await optimizeOrdinary(ordinary,{signal,onProgress});
    result.solver.engine='node';
    if(reason)result.solver.engine_reason=reason;
    return result;
   }
   return action==='optimize'?await optimize(request,{signal,onProgress}):await send(main(),action,request,{onProgress});
  }finally{signal?.removeEventListener('abort',abort);}
 };
 // Stop: a WebAssembly run ends with its best rows as Best found; a Node run has no graceful stop and is cancelled.
 client.stop=async runId=>{
  const stop=stops.get(runId);
  if(stop){stop();return true;}
  abort();
  return false;
 };
 client.capabilities={hardwareAcceleration:gpuStarts,exactStop:engine!=='node'&&typeof WebAssembly==='object',
  // Hardware acceleration ranks Node Exact ordinary starts; a WebAssembly search never reads it.
  runsOnWasm:request=>wasmRoute(request,{engine})===null};
 return client;
}
