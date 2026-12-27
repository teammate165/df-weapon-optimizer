// Module worker that runs one WASM solve (builder/wasm-solver.mjs solveWasm).
// It blocks for the whole search; the page stops it by terminating this worker.
import {handleWorkerMessage} from './wasm-solver.mjs?v=61a042b1777462b2';

self.onmessage = ({data}) => handleWorkerMessage(data, message => self.postMessage(message));
