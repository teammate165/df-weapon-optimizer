// Module worker that runs one Accelerated WebAssembly solve (builder/accelerated-wasm.mjs solveAcceleratedWasm).
// It blocks for the whole search; the page stops it by terminating this worker.
import {handleWorkerMessage} from './accelerated-wasm.mjs?v=d61ab396fbd1b914';

self.onmessage = ({data}) => handleWorkerMessage(data, message => self.postMessage(message));
