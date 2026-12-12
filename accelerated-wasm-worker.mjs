// Module worker that runs one Accelerated WebAssembly solve (builder/accelerated-wasm.mjs solveAcceleratedWasm).
// It blocks for the whole search; the page stops it by terminating this worker.
import {handleWorkerMessage} from './accelerated-wasm.mjs?v=21eb9293a971b3f8';

self.onmessage = ({data}) => handleWorkerMessage(data, message => self.postMessage(message));
