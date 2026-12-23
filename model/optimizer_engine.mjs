// Search-method dispatch for the non-exact engines. Exact requests are routed to the
// Rust solver by the hosts (tools/builder_bridge.mjs natively, builder/static-client.js
// as WebAssembly) before reaching this function.
import {generatePasses} from './pass_optimizer.mjs?v=f446d7bd4ce8abcc';

// A missing method runs Coordinate passes, the only non-exact engine.
const engines={coordinate_passes:generatePasses};

export function generate(input,runtime){
  const method=input.request.search_method??'coordinate_passes';
  const engine=Object.hasOwn(engines,method)?engines[method]:null;
  if(!engine)throw Error(['exact_ordinary','exact_ordinary_staged'].includes(method)
    ?`Search method ${method} must run on the Rust solver`
    :`Unknown search method: ${method}`);
  return engine(input,runtime);
}
