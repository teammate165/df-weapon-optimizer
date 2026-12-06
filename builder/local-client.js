// Streaming progress also lets the local server detect a cancelled request and
// stop its exhaustive Node subprocess instead of leaving it running indefinitely.
export function createLocalClient(){
 const client=async(action,payload,{signal,onProgress}={})=>{
  if(action==='catalog'){
   const response=await fetch('/api/catalog',{signal});
   if(!response.ok)throw Error('Catalog unavailable');
   return response.json();
  }
  const response=await fetch(`/api/${action}`,{method:'POST',headers:{'Content-Type':'application/json',...(action==='optimize'?{'X-Progress-Stream':'1'}:{})},body:JSON.stringify(payload),signal});
  if(!response.headers.get('Content-Type')?.includes('application/x-ndjson')){
   const body=await response.json();if(!response.ok)throw Error(body.error??'Request failed');return body;
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result;
  const consume=line=>{if(!line.trim())return;const event=JSON.parse(line);if(event.error)throw Error(event.error);if(event.progress)onProgress?.(event.progress);if(event.result)result=event.result;};
  try{
   for(;;){const {done,value}=await reader.read();if(done){buffer+=decoder.decode();break;}buffer+=decoder.decode(value,{stream:true});let end;while((end=buffer.indexOf('\n'))>=0){consume(buffer.slice(0,end));buffer=buffer.slice(end+1);}}
   consume(buffer);if(!result)throw Error('The search ended without a result. Try again.');return result;
  }finally{reader.releaseLock();}
 };
 // Accelerated (local): the Rust solver beside this server. POST /api/stop asks a run to stop with Best found rows.
 client.capabilities={defaultTimeLimit:'0',acceleratedSolver:true,hardwareAcceleration:
  new URLSearchParams(globalThis.location?.search).get('webgpu')!=='0'};
 client.stop=async runId=>{
  const response=await fetch('/api/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({run_id:runId})});
  if(!response.ok)throw Error((await response.json()).error??'Stop failed');
  return response.json();
 };
 return client;
}
