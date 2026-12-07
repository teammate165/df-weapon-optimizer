// Search-method dispatch for the non-exact engines. Exact ordinary requests are
// routed to the partitioned pool by the hosts (tools/builder_bridge.mjs,
// builder/static-client.js) before reaching this function.
import {generatePasses} from './pass_optimizer.mjs?v=49a4e1ba19ef1cbc';

// A missing method runs Coordinate passes, the only non-exact engine.
const engines={coordinate_passes:generatePasses};

export function generate(input,runtime){
  const method=input.request.search_method??'coordinate_passes';
  const engine=Object.hasOwn(engines,method)?engines[method]:null;
  if(!engine)throw Error(['exact_ordinary','exact_ordinary_staged'].includes(method)
    ?`Search method ${method} must run on the Exact ordinary pool`
    :`Unknown search method: ${method}`);
  return engine(input,runtime);
}
