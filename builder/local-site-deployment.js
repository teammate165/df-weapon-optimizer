// The live site's client plus the Rust solver beside tools/builder_server.py: what the live site does, with
// Rust (local) added. Written as deployment.js by `build_github_pages.py --local`; never shipped live.
import {createStaticClient} from './static-client.js';
import {createLocalClient} from './local-client.js';

export function createClient(){
 const site=createStaticClient(),local=createLocalClient(),localRuns=new Set();
 const client=(action,request,options)=>{
  if(action!=='optimize'||request?.search_method!=='rust')return site(action,request,options);
  if(request.run_id)localRuns.add(request.run_id);
  return local(action,request,options);
 };
 client.stop=runId=>localRuns.has(runId)?local.stop(runId):site.stop(runId);
 client.capabilities={...site.capabilities,rustSolver:true};
 return client;
}
