import {exactBetaEligible, runExactBeta} from './exact-beta-client.js?v=4c87df6972dd4511';
import {exactOrdinaryProgress, exactOrdinaryShardProgress} from './model/exact_ordinary_progress.mjs?v=4c87df6972dd4511';
import {createExactOrdinaryPhase} from './model/exact_ordinary_phase.mjs?v=4c87df6972dd4511';

﻿// Dedicated module workers require only ordinary static hosting and messages.
export function searchWorkerCount({hardwareConcurrency=globalThis.navigator?.hardwareConcurrency,deviceMemory=globalThis.navigator?.deviceMemory}={}){
 const cores=Number.isFinite(hardwareConcurrency)?Math.max(1,Math.floor(hardwareConcurrency)):2;
 return Math.max(1,Math.min(Number.isFinite(deviceMemory)&&deviceMemory<=4?2:8,cores-1));
}
function calibrationCoordinator(count){
 const ports=[],rounds=new Map();
 const finish=round=>{
  clearTimeout(round.timer);round.closed=true;
  const entries=[...round.entries].sort(([a],[b])=>a-b);
  if(entries.length<2){
   for(const [index] of entries)ports[index].postMessage({key:round.key,result:null});
   round.entries.clear();return;
  }
  const seeds=new Map();
  for(let rank=0;rank<16;rank++)for(const [,rows] of entries){
   const row=rows[rank];
   if(row&&!seeds.has(row.signature))seeds.set(row.signature,row);
  }
  const assignments=entries.map(()=>[]),owners=new Map();
  for(const seed of seeds.values()){
   const configuration=seed.key;
   if(!owners.has(configuration))owners.set(configuration,owners.size%entries.length);
   assignments[owners.get(configuration)].push(seed);
  }
  const signatures=[...seeds.keys()];
  entries.forEach(([index],i)=>ports[index].postMessage({key:round.key,result:{signatures,owned:assignments[i]}}));
  round.entries.clear();
 };
 return {
  connect(index){
   const {port1,port2}=new MessageChannel();ports[index]=port1;
   port1.onmessage=({data:{budgetIndex,round:phase,waitMs,seeds}})=>{
    const key=budgetIndex+':'+phase;
    let round=rounds.get(key);
    if(!round){
     round={key,entries:new Map(),closed:false};
     round.timer=setTimeout(()=>finish(round),Math.max(0,Math.min(50,waitMs-5)));
     rounds.set(key,round);
    }
    if(round.closed){port1.postMessage({key,result:null});return;}
    round.entries.set(index,seeds);
    if(round.entries.size===count)finish(round);
   };
   return port2;
  },
  close(){
   for(const round of rounds.values())clearTimeout(round.timer);
   for(const port of ports)port.close();
  }
 };
}
export function createStaticClient({workerCount=searchWorkerCount(),
 exactBeta=new URLSearchParams(globalThis.location?.search).get('exact-beta')==='1',
 exactOrdinary=true,
 exactOrdinaryJobs=Number(new URLSearchParams(globalThis.location?.search).get('exact-jobs'))||32,
 exactOrdinaryTailDelayMs=3000,
 shareExactIncumbents=true,
 gpuStarts=new URLSearchParams(globalThis.location?.search).get('webgpu')!=='0'}={}) {
 const count=Math.max(1,Math.min(8,Math.floor(workerCount)||1)),pending=new Map(),workers=new Set();
 let serial=0,primary,optimizing=false,exactSearch;
 const abortError=()=>new DOMException('Search cancelled.','AbortError');
 const retire=(worker,error)=>{
  for(const [id,task]of pending)if(task.worker===worker){pending.delete(id);task.reject(error);}
  worker.terminate();workers.delete(worker);if(primary===worker)primary=null;
 };
 const spawn=()=>{
  const worker=new Worker(new URL('./static-worker.js?v=4c87df6972dd4511',import.meta.url),{type:'module'});workers.add(worker);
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
  try{worker.postMessage({id,action,request,...extra},extra.calibrationPort?[extra.calibrationPort]:[]);}catch(error){pending.delete(id);reject(error);}
 });
 const abort=()=>{
  for(const worker of workers)worker.terminate();workers.clear();primary=null;
  for(const task of pending.values())task.reject(abortError());pending.clear();
 };
 const optimize=async(request,{signal,onProgress})=>{
  if(optimizing)throw Error('A search is already running.');
  if(request.search_method==='coordinate_passes'){
   optimizing=true;
   try{return await send(main(),'optimize',request,{onProgress});}
   finally{optimizing=false;}
  }
  optimizing=true;const pool=[],started=performance.now();
  let coordinator;
  try{
   pool.push(main());for(let i=1;i<count;i++){try{pool.push(spawn());}catch{break;}}
   const prepared=await Promise.allSettled(pool.map(worker=>send(worker,'prepare-search',request)));
   signal?.throwIfAborted();const ready=pool.filter((_,i)=>prepared[i].status==='fulfilled');
   if(!ready.length)throw prepared[0].reason;
   const preparedAt=performance.now();
   const seconds=request.time_limit_seconds??(request.passes===undefined?30:Math.max(1,2*request.passes)),deadline=seconds===0?undefined:Date.now()+seconds*1000,latest=new Map();
   const progress=(index,p)=>{
    latest.set(index,p);const lead=latest.get(0)??p,events=[...latest.values()],sum=key=>events.reduce((n,e)=>n+(e[key]??0),0);
    const elapsed=performance.now()-started,losses=events.map(e=>e.best_complete_loss).filter(Number.isFinite);
    onProgress?.({...lead,...Object.fromEntries(['evaluated','ordinary_retained','candidates','tree_nodes','pruned_branches','invalid','source_errors','calibration_evaluations','evaluation_attempts','cache_hits'].map(key=>[key,sum(key)])),best_loss:losses.length?Math.min(...losses):null,workers:ready.length,elapsed_ms:elapsed,scored_per_second:sum('evaluated')/Math.max(.001,elapsed/1000),worker_progress:[...latest].map(([worker,p])=>({worker,...p}))});
   };
   const offset=Number.isInteger(request.search_variant_offset)&&request.search_variant_offset>=0?request.search_variant_offset:0;
   if(ready.length>1&&seconds>0&&typeof MessageChannel==='function')coordinator=calibrationCoordinator(ready.length);
   const settled=await Promise.allSettled(ready.map((worker,index)=>send(worker,'optimize',request,{
    search:{variant:index+offset,deadline,collect:true,index,count:seconds>0?ready.length:1},
    ...(coordinator?{calibrationPort:coordinator.connect(index)}:{}),onProgress:p=>progress(index,p)
   })));
   signal?.throwIfAborted();const outputs=settled.filter(r=>r.status==='fulfilled').map(r=>r.value);
   if(!outputs.length)throw settled[0].reason;
   const computeEnded=performance.now();
   const result=await send(main(),'merge-search',request,{outputs});
   result.solver.elapsed_ms=performance.now()-started;
   Object.assign(result.solver.parallel,{requested_workers:count,failed_workers:count-outputs.length,compute_budget_seconds:seconds,prepare_ms:preparedAt-started,compute_wall_ms:computeEnded-preparedAt,merge_ms:performance.now()-computeEnded,worker_reports:outputs.map(o=>o.attachment_gate.budgets)});
   return result;
  }finally{
   coordinator?.close();
   for(const worker of pool)if(worker!==primary){worker.terminate();workers.delete(worker);}
   optimizing=false;
  }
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
    const timeout=Math.min(2500,(deadline-Date.now())/4);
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
  let fallbackDeadline;
  if(action==='dispose'){exactSearch?.abort();abort();return;}
  if(action==='optimize'&&exactSearch)throw Error('A search is already running.');
  const sharedExact=action==='optimize'&&exactOrdinary&&['exact_ordinary','exact_ordinary_staged'].includes(request.search_method);
  if(action==='optimize'&&!sharedExact&&request.search_method!=='coordinate_passes'&&exactBeta&&request.time_limit_seconds===300){
   fallbackDeadline=performance.now()+300000;
   if(exactBetaEligible(request)){
    if(optimizing)throw Error('A search is already running.');
    const run=new AbortController();
    exactSearch=run;
    const cancel=()=>run.abort(signal.reason);
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted)cancel();
    const stopReplay=()=>abort();
    run.signal.addEventListener('abort',stopReplay,{once:true});
    try{
     return await runExactBeta(async(payload,replaySignal)=>{
      replaySignal.throwIfAborted();
      replaySignal.addEventListener('abort',abort,{once:true});
      try{return await send(main(),'evaluate',payload);}
      finally{replaySignal.removeEventListener('abort',abort);}
     },request,{signal:run.signal,onProgress});
    }catch(error){
     run.signal.throwIfAborted();
     const remaining=Math.floor((fallbackDeadline-performance.now())/1000)-2;
     if(remaining<1)throw error;
     request={...request,time_limit_seconds:Math.min(120,remaining)};
     onProgress?.({phase:'Using anytime fallback'});
    }finally{
     exactSearch=undefined;
     run.signal.removeEventListener('abort',stopReplay);
     signal?.removeEventListener('abort',cancel);
    }
   }else{
    request={...request,time_limit_seconds:120};
    onProgress?.({phase:'Using anytime fallback'});
   }
  }
  if(fallbackDeadline){
   const deadlineSignal=AbortSignal.timeout(Math.max(1,Math.floor(fallbackDeadline-performance.now())));
   signal=signal?AbortSignal.any([signal,deadlineSignal]):deadlineSignal;
  }
  signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true});
  try{return sharedExact?await optimizeOrdinary(request,{signal,onProgress}):
   action==='optimize'?await optimize(request,{signal,onProgress}):await send(main(),action,request,{onProgress});}
  finally{signal?.removeEventListener('abort',abort);}
 };
 client.capabilities={exactBeta,exactOrdinaryLabel:exactOrdinary?'Exact ordinary search (preview)':null,hardwareAcceleration:gpuStarts};
 client.exactBeta=exactBeta;
 client.exactOrdinary=exactOrdinary;
 return client;
}
