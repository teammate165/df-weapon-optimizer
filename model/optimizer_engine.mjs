// Search-method dispatch for the non-exact engines. Exact ordinary requests are
// routed to the partitioned pool by the hosts (tools/builder_bridge.mjs,
// builder/static-client.js) before reaching this function.
import {generateAnytime} from './anytime_optimizer.mjs?v=caf98cfb2d5d8337';
import {generatePasses} from './pass_optimizer.mjs?v=caf98cfb2d5d8337';

// A missing method keeps the documented programmatic fallback (Anytime).
const engines={coordinate_passes:generatePasses,anytime:generateAnytime};

export function generate(input,runtime){
  const method=input.request.search_method??'anytime';
  const engine=Object.hasOwn(engines,method)?engines[method]:null;
  if(!engine)throw Error(['exact_ordinary','exact_ordinary_staged'].includes(method)
    ?`Search method ${method} must run on the Exact ordinary pool`
    :`Unknown search method: ${method}`);
  return engine(input,runtime);
}
