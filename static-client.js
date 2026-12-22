// Dedicated module workers require only ordinary static hosting and messages.
// Exact searches (Lowest Recoil and Custom) run the Rust solver as WebAssembly (static-worker.js rust-solve); this names the
// reason a request cannot, which the search then reports as its error.
export function wasmRoute(request){
 if(typeof WebAssembly!=='object')return 'WebAssembly is unavailable in this browser';
 if(!['recoil','custom'].includes(request.preset??'recoil'))return 'Only Lowest Recoil and Custom run on WebAssembly';
 if(request.search_method!=='exact_ordinary_staged')return 'Only the exact search runs on WebAssembly';
 return null;
}
export function createStaticClient(){
 const pending=new Map(),workers=new Set(),stops=new Map();
 let serial=0,primary,optimizing=false;
 const abortError=()=>new DOMException('Search cancelled.','AbortError');
 const retire=(worker,error)=>{
  for(const [id,task]of pending)if(task.worker===worker){pending.delete(id);task.reject(error);}
  worker.terminate();workers.delete(worker);if(primary===worker)primary=null;
 };
 const spawn=()=>{
  const worker=new Worker(new URL('./static-worker.js?v=bc15550af9472673',import.meta.url),{type:'module'});workers.add(worker);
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
 const optimizeWasm=async({run_id:runId=crypto.randomUUID(),...request},{onProgress})=>{
  if(optimizing)throw Error('A search is already running.');
  optimizing=true;
  const worker=main();
  stops.set(runId,()=>worker.postMessage({action:'rust-stop',runId}));
  try{return await send(worker,'rust-solve',request,{onProgress,runId});}
  finally{stops.delete(runId);optimizing=false;}
 };
 const client=async(action,request,{signal,onProgress}={})=>{
  if(action==='dispose'){abort();return;}
  const exact=action==='optimize'&&['exact_ordinary','exact_ordinary_staged'].includes(request.search_method);
  signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true});
  try{
   if(exact){
    const reason=wasmRoute({...request,search_method:'exact_ordinary_staged'});
    if(reason)throw Error(reason);
    return await optimizeWasm(request,{onProgress});
   }
   return action==='optimize'?await optimize(request,{signal,onProgress}):await send(main(),action,request,{onProgress});
  }finally{signal?.removeEventListener('abort',abort);}
 };
 // Stop: a WebAssembly run ends with its best rows as Best found; anything else is cancelled.
 client.stop=async runId=>{
  const stop=stops.get(runId);
  if(stop){stop();return true;}
  abort();
  return false;
 };
 client.capabilities={};
 return client;
}
