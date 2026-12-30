// Module worker that runs one WASM solve (builder/wasm-solver.mjs solveWasm).
// It blocks for the whole search; the page stops it by terminating this worker.
import {handleWorkerMessage} from './wasm-solver.mjs?v=7386909f8bbf0ef6';

self.onmessage = ({data}) => handleWorkerMessage(data, message => self.postMessage(message));
