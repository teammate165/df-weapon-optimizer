// Node host for builder/wasm-solver-worker.mjs's message protocol (tests only): the browser runs the same
// runWasm in a module Worker.
import {parentPort} from 'node:worker_threads';
import {handleWorkerMessage} from '../../builder/wasm-solver.mjs';

parentPort.on('message', data => handleWorkerMessage(data, message => parentPort.postMessage(message)));
